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
function Call([string]$method, [string]$url, $auth, $bodyObj) {
  $params = @{ Uri = $url; Method = $method; Headers = $auth; UseBasicParsing = $true; TimeoutSec = 40 }
  if ($bodyObj -ne $null) { $params.ContentType = "application/json"; $params.Body = ($bodyObj | ConvertTo-Json -Compress) }
  try {
    $r = Invoke-WebRequest @params
    return [pscustomobject]@{ status = [int]$r.StatusCode; json = ($r.Content | ConvertFrom-Json); raw = $r.Content }
  } catch {
    $resp = $_.Exception.Response
    if ($resp) {
      $sr = New-Object System.IO.StreamReader($resp.GetResponseStream())
      return [pscustomobject]@{ status = [int]$resp.StatusCode; json = $null; raw = $sr.ReadToEnd() }
    }
    return [pscustomobject]@{ status = -1; json = $null; raw = $_.Exception.Message }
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
$merchantId = "mch_price_$run"
$rawKey = "igp_live_" + (New-Hex 24)
$keyHash = Sha256Hex $rawKey
$keyLast4 = $rawKey.Substring($rawKey.Length - 4)
$keyId = "key_price_$run"
$orderId = "pricecheck-$run"
$paymentId = $null

try {
  $merchant = @{
    id = $merchantId; email = "price+$run@ignispayments.in"; passwordHash = "selftest";
    name = "Price Test"; webhookSecret = "whsec_price_$run"; feeMode = "payer";
    emailVerified = $true; createdAt = (Get-Date).ToUniversalTime().ToString("o")
  } | ConvertTo-Json -Compress
  Invoke-RestMethod -Uri "$rest/Merchant" -Method Post -Headers $svcHeaders -Body $merchant | Out-Null
  $keyBody = @{
    id = $keyId; merchantId = $merchantId; label = "selftest"; keyHash = $keyHash;
    keyLast4 = $keyLast4; revoked = $false; createdAt = (Get-Date).ToUniversalTime().ToString("o")
  } | ConvertTo-Json -Compress
  Invoke-RestMethod -Uri "$rest/ApiKey" -Method Post -Headers $svcHeaders -Body $keyBody | Out-Null

  $auth = @{ Authorization = "Bearer $rawKey" }

  Write-Output "=== exchange-rates (all coins) ==="
  $er = Call "GET" "$base/api/v1/exchange-rates" $auth $null
  Write-Output ("HTTP {0}" -f $er.status)
  if ($er.json) {
    $er.json.rates.PSObject.Properties | ForEach-Object {
      $v = [double]$_.Value
      $flag = if ($v -gt 0) { "OK" } else { "ZERO!!" }
      Write-Output ("  {0,-12} {1,-14} {2}" -f $_.Name, $_.Value, $flag)
    }
  } else { Write-Output $er.raw }

  Write-Output "=== estimate 10 USD in BTC ==="
  $est = Call "GET" "$base/api/v1/estimate?amount=10&currency_to=BTC" $auth $null
  Write-Output ("HTTP {0} pay_amount={1} coin_price_usd={2} total_usd={3}" -f $est.status, $est.json.pay_amount, $est.json.coin_price_usd, $est.json.total_usd)

  Write-Output "=== min-amount for ETH ==="
  $min = Call "GET" "$base/api/v1/min-amount?currency_to=ETH" $auth $null
  Write-Output ("HTTP {0} min_amount_coin={1} coin_price_usd={2}" -f $min.status, $min.json.min_amount_coin, $min.json.coin_price_usd)

  Write-Output "=== create a real BTC invoice (5 USD) ==="
  $pay = Call "POST" "$base/api/v1/payment" $auth @{
    amount = "5"; currency = "BTC"; order_id = $orderId;
    refund_address = "0x000000000000000000000000000000000000dEaD"
  }
  Write-Output ("HTTP {0}" -f $pay.status)
  if ($pay.json) {
    $paymentId = $pay.json.payment_id
    Write-Output ("  payment_id={0}" -f $pay.json.payment_id)
    Write-Output ("  status={0}" -f $pay.json.status)
    Write-Output ("  address={0}" -f $pay.json.address)
    Write-Output ("  amount={0} {1}" -f $pay.json.amount, $pay.json.currency)
    Write-Output ("  currency_id={0} network={1}" -f $pay.json.currency_id, $pay.json.network)
    Write-Output ("  checkout_url={0}" -f $pay.json.checkout_url)
    Write-Output ("  refund_address={0}" -f $pay.json.refund_address)
    Write-Output ("  base_amount={0} swap_fee={1} network_fee={2} net_amount={3}" -f $pay.json.base_amount, $pay.json.swap_fee, $pay.json.network_fee, $pay.json.net_amount)
  } else { Write-Output $pay.raw }
}
finally {
  if ($paymentId) { try { Invoke-RestMethod -Uri "$rest/Payment?id=eq.$paymentId" -Method Delete -Headers $svcHeaders | Out-Null } catch { } }
  try { Invoke-RestMethod -Uri "$rest/WebhookDelivery?merchantId=eq.$merchantId" -Method Delete -Headers $svcHeaders | Out-Null } catch { }
  try { Invoke-RestMethod -Uri "$rest/ApiKey?id=eq.$keyId" -Method Delete -Headers $svcHeaders | Out-Null } catch { }
  try { Invoke-RestMethod -Uri "$rest/Merchant?id=eq.$merchantId" -Method Delete -Headers $svcHeaders | Out-Null } catch { }
  Write-Output "cleanup: temp merchant/key/payment removed"
}