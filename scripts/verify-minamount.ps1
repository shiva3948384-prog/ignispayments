$ErrorActionPreference = "Stop"

function New-Hex([int]$bytes) {
  $buf = New-Object byte[] $bytes
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($buf); $rng.Dispose()
  return (($buf | ForEach-Object { $_.ToString('x2') }) -join '')
}
function Sha256Hex([string]$text) {
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try {
    $h = $sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($text))
    return (($h | ForEach-Object { $_.ToString('x2') }) -join '')
  } finally { $sha.Dispose() }
}
function Get-WithAuth([string]$url, $auth) {
  try {
    $r = Invoke-WebRequest -Uri $url -Headers $auth -UseBasicParsing -TimeoutSec 40
    return [pscustomobject]@{ status = [int]$r.StatusCode; body = $r.Content }
  } catch {
    $resp = $_.Exception.Response
    if ($resp) {
      $sr = New-Object System.IO.StreamReader($resp.GetResponseStream())
      return [pscustomobject]@{ status = [int]$resp.StatusCode; body = $sr.ReadToEnd() }
    }
    return [pscustomobject]@{ status = -1; body = $_.Exception.Message }
  }
}

$envs = @{}
Get-Content .env | ForEach-Object {
  if ($_ -match '^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$') { $envs[$matches[1]] = $matches[2].Trim().Trim('"').Trim("'") }
}
$base = "https://ignispayments.in"
$rest = $envs['SUPABASE_URL'].TrimEnd('/') + "/rest/v1"
$svc = $envs['SUPABASE_SERVICE_ROLE_KEY']
$svcHeaders = @{ apikey = $svc; Authorization = "Bearer $svc"; "Content-Type" = "application/json"; Prefer = "return=representation" }

$run = New-Hex 5
$merchantId = "mch_minamt_$run"
$rawKey = "igp_live_" + (New-Hex 24)
$keyHash = Sha256Hex $rawKey
$keyLast4 = $rawKey.Substring($rawKey.Length - 4)
$keyId = "key_minamt_$run"

try {
  $merchant = @{
    id = $merchantId; email = "minamt+$run@ignispayments.in"; passwordHash = "selftest";
    name = "Min Amount Test"; webhookSecret = "whsec_minamt_$run"; feeMode = "payer";
    emailVerified = $true; createdAt = (Get-Date).ToUniversalTime().ToString("o")
  } | ConvertTo-Json -Compress
  Invoke-RestMethod -Uri "$rest/Merchant" -Method Post -Headers $svcHeaders -Body $merchant | Out-Null
  $keyBody = @{
    id = $keyId; merchantId = $merchantId; label = "selftest"; keyHash = $keyHash;
    keyLast4 = $keyLast4; revoked = $false; createdAt = (Get-Date).ToUniversalTime().ToString("o")
  } | ConvertTo-Json -Compress
  Invoke-RestMethod -Uri "$rest/ApiKey" -Method Post -Headers $svcHeaders -Body $keyBody | Out-Null

  $auth = @{ Authorization = "Bearer $rawKey" }

  foreach ($coin in @("", "BTC", "ETH", "USDT.TRC20", "USDT.BEP20", "SOL", "DOGE")) {
    if ($coin -eq "") {
      $u = "$base/api/v1/min-amount"
      $label = "global"
    } else {
      $u = "$base/api/v1/min-amount?currency_to=$coin"
      $label = $coin
    }
    $res = Get-WithAuth $u $auth
    Write-Output ("=== {0}: HTTP {1} ===" -f $label, $res.status)
    Write-Output $res.body
    Write-Output ""
  }
}
finally {
  try { Invoke-RestMethod -Uri "$rest/ApiKey?id=eq.$keyId" -Method Delete -Headers $svcHeaders | Out-Null } catch { }
  try { Invoke-RestMethod -Uri "$rest/Merchant?id=eq.$merchantId" -Method Delete -Headers $svcHeaders | Out-Null } catch { }
  Write-Output "cleanup: temp merchant + key removed"
}