# Live end-to-end proof:
#   1) same order_id twice -> same payment_id (idempotent, not 409)
#   2) real payment.cancelled webhook delivered to webhook.site
#   3) X-IgnisPayments-Signature == HMAC-SHA256(webhookSecret, rawBody)
#
# Creates a temporary merchant + API key, then cleans everything up.

$ErrorActionPreference = "Stop"

function New-Hex([int]$bytes) {
  $buf = New-Object byte[] $bytes
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($buf)
  $rng.Dispose()
  return (($buf | ForEach-Object { $_.ToString('x2') }) -join '')
}

function Sha256Hex([string]$text) {
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try {
    $h = $sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($text))
    return (($h | ForEach-Object { $_.ToString('x2') }) -join '')
  } finally { $sha.Dispose() }
}

function HmacSha256Hex([string]$secret, [string]$body) {
  $m = New-Object System.Security.Cryptography.HMACSHA256
  try {
    $m.Key = [Text.Encoding]::UTF8.GetBytes($secret)
    $h = $m.ComputeHash([Text.Encoding]::UTF8.GetBytes($body))
    return (($h | ForEach-Object { $_.ToString('x2') }) -join '')
  } finally { $m.Dispose() }
}

# ---- config ---------------------------------------------------------------
$envs = @{}
Get-Content .env | ForEach-Object {
  if ($_ -match '^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$') {
    $envs[$matches[1]] = $matches[2].Trim().Trim('"').Trim("'")
  }
}
$base = "https://ignispayments.in"
$rest = $envs['SUPABASE_URL'].TrimEnd('/') + "/rest/v1"
$svc = $envs['SUPABASE_SERVICE_ROLE_KEY']
$svcHeaders = @{ apikey = $svc; Authorization = "Bearer $svc"; "Content-Type" = "application/json"; Prefer = "return=representation" }

$run = New-Hex 5
$merchantId = "mch_selftest_$run"
$email = "selftest+$run@ignispayments.in"
$secret = "whsec_selftest_$run"
$rawKey = "igp_live_" + (New-Hex 24)
$keyHash = Sha256Hex $rawKey
$keyLast4 = $rawKey.Substring($rawKey.Length - 4)
$orderId = "selftest-order-$run"

$createdPaymentIds = @()
$createdKeyId = $null
$tokenUuid = $null
$createdToken = $false

try {
  # ---- temp merchant + key ------------------------------------------------
  $merchant = @{
    id = $merchantId; email = $email; passwordHash = "selftest-not-a-real-hash";
    name = "Self Test"; webhookSecret = $secret; feeMode = "payer";
    emailVerified = $true; createdAt = (Get-Date).ToUniversalTime().ToString("o")
  } | ConvertTo-Json -Compress
  Invoke-RestMethod -Uri "$rest/Merchant" -Method Post -Headers $svcHeaders -Body $merchant | Out-Null

  $keyBody = @{
    id = "key_selftest_$run"; merchantId = $merchantId; label = "selftest";
    keyHash = $keyHash; keyLast4 = $keyLast4; revoked = $false;
    createdAt = (Get-Date).ToUniversalTime().ToString("o")
  } | ConvertTo-Json -Compress
  $keyRow = Invoke-RestMethod -Uri "$rest/ApiKey" -Method Post -Headers $svcHeaders -Body $keyBody
  $createdKeyId = $keyRow[0].id

  # ---- public webhook capture --------------------------------------------
  try {
    $token = Invoke-RestMethod -Uri "https://webhook.site/token" -Method Post -TimeoutSec 30
    $tokenUuid = $token.uuid
    $createdToken = $true
  } catch {
    # webhook.site rate-limits token creation; reuse a known test token.
    $tokenUuid = "4e3a49dd-9459-4084-8875-d19e494803a0"
  }
  $callback = "https://webhook.site/$tokenUuid"

  $auth = @{ Authorization = "Bearer $rawKey"; "Content-Type" = "application/json" }
  $createBody = @{ amount = "0.10"; order_id = $orderId; callback_url = $callback } | ConvertTo-Json -Compress

  # ---- 1st create ---------------------------------------------------------
  $p1 = Invoke-RestMethod -Uri "$base/api/v1/payment" -Method Post -Headers $auth -Body $createBody
  $createdPaymentIds += $p1.payment_id

  # ---- 2nd create, same order_id -----------------------------------------
  $status2 = $null
  $p2 = $null
  try {
    $p2 = Invoke-RestMethod -Uri "$base/api/v1/payment" -Method Post -Headers $auth -Body $createBody
    $status2 = 200
  } catch {
    $status2 = [int]$_.Exception.Response.StatusCode
    $r = New-Object System.IO.StreamReader($_.Exception.Response.GetResponseStream())
    $errBody = $r.ReadToEnd()
  }

  # ---- cancel -> fires payment.cancelled ----------------------------------
  $cancel = Invoke-RestMethod -Uri "$base/api/pay/$($p1.payment_id)/cancel" -Method Post

  # ---- wait for webhook.site to receive it --------------------------------
  $captured = $null
  for ($i = 0; $i -lt 20; $i++) {
    Start-Sleep -Seconds 2
    try {
      $reqs = Invoke-RestMethod -Uri "https://webhook.site/token/$tokenUuid/requests?sorting=newest" -TimeoutSec 20
      $hit = $reqs.data | Where-Object { $_.content -and $_.content -match '"event"\s*:\s*"payment\.cancelled"' } | Select-Object -First 1
      if ($hit) { $captured = $hit; break }
    } catch { }
  }

  # ---- checks -------------------------------------------------------------
  Write-Output "=========== LIVE E2E RESULT ==========="
  Write-Output ("merchant: {0}" -f $email)
  Write-Output ("payment_id #1: {0}" -f $p1.payment_id)
  Write-Output ("2nd create HTTP: {0}" -f $status2)
  if ($p2) {
    Write-Output ("payment_id #2: {0}" -f $p2.payment_id)
    Write-Output ("IDEMPOTENT (same id, no 409): {0}" -f ($p2.payment_id -eq $p1.payment_id))
  } else {
    Write-Output "2nd create returned an error (NOT idempotent)."
    Write-Output ("error body: {0}" -f $errBody)
  }
  Write-Output ("cancel: ok={0} status={1}" -f $cancel.ok, $cancel.status)

  if ($captured) {
    $rawBody = [string]$captured.content
    $headers = $captured.headers
    $sigHeader = $null
    foreach ($k in $headers.PSObject.Properties.Name) {
      if ($k.ToLower() -eq "x-ignispayments-signature") {
        $v = $headers.$k
        if ($v -is [array]) { $sigHeader = $v[0] } else { $sigHeader = [string]$v }
      }
    }
    $expected = "sha256=" + (HmacSha256Hex $secret $rawBody)
    Write-Output ("webhook captured: yes")
    Write-Output ("event header present: {0}" -f ($headers.PSObject.Properties.Name -contains "x-ignispayments-event" -or ($headers.PSObject.Properties.Name | Where-Object { $_.ToLower() -eq "x-ignispayments-event" })))
    Write-Output ("signature header: {0}" -f $sigHeader)
    Write-Output ("expected (HMAC-SHA256): {0}" -f $expected)
    Write-Output ("SIGNATURE MATCHES SHA-256: {0}" -f ($sigHeader -eq $expected))
    Write-Output ("signature hex length (after sha256=): {0}" -f (($sigHeader -replace '^sha256=','').Length))
    Write-Output ("raw body: {0}" -f $rawBody)
  } else {
    Write-Output "webhook captured: NO (webhook.site saw no payment.cancelled within 40s)"
  }
  Write-Output "======================================="
}
finally {
  # ---- cleanup ------------------------------------------------------------
  foreach ($payId in $createdPaymentIds) {
    try { Invoke-RestMethod -Uri "$rest/Payment?id=eq.$payId" -Method Delete -Headers $svcHeaders | Out-Null } catch { }
  }
  if ($createdKeyId) { try { Invoke-RestMethod -Uri "$rest/ApiKey?id=eq.$createdKeyId" -Method Delete -Headers $svcHeaders | Out-Null } catch { } }
  try { Invoke-RestMethod -Uri "$rest/Merchant?id=eq.$merchantId" -Method Delete -Headers $svcHeaders | Out-Null } catch { }
  if ($tokenUuid -and $createdToken) { try { Invoke-RestMethod -Uri "https://webhook.site/token/$tokenUuid" -Method Delete -TimeoutSec 20 | Out-Null } catch { } }
  Write-Output "cleanup: temporary merchant/key/payment/webhook removed"
}