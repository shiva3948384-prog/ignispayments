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

$envs = @{}
Get-Content .env | ForEach-Object {
  if ($_ -match '^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$') { $envs[$matches[1]] = $matches[2].Trim().Trim('"').Trim("'") }
}
$base = "https://ignispayments.in"
$rest = $envs['SUPABASE_URL'].TrimEnd('/') + "/rest/v1"
$svc = $envs['SUPABASE_SERVICE_ROLE_KEY']
$svcHeaders = @{ apikey = $svc; Authorization = "Bearer $svc"; "Content-Type" = "application/json"; Prefer = "return=representation" }

$run = New-Hex 5
$merchantId = "mch_fee_$run"
$keyId = "key_fee_$run"
$rawKey = "igp_live_" + (New-Hex 24)
$keyHash = Sha256Hex $rawKey
$keyLast4 = $rawKey.Substring($rawKey.Length - 4)

try {
  $merchant = @{
    id = $merchantId; email = "fee+$run@ignispayments.in"; passwordHash = "selftest";
    name = "Fee Test"; webhookSecret = "whsec_fee_$run"; feeMode = "payer";
    emailVerified = $true; createdAt = (Get-Date).ToUniversalTime().ToString("o")
  } | ConvertTo-Json -Compress
  Invoke-RestMethod -Uri "$rest/Merchant" -Method Post -Headers $svcHeaders -Body $merchant | Out-Null
  $keyBody = @{
    id = $keyId; merchantId = $merchantId; label = "selftest"; keyHash = $keyHash;
    keyLast4 = $keyLast4; revoked = $false; createdAt = (Get-Date).ToUniversalTime().ToString("o")
  } | ConvertTo-Json -Compress
  Invoke-RestMethod -Uri "$rest/ApiKey" -Method Post -Headers $svcHeaders -Body $keyBody | Out-Null

  $auth = @{ Authorization = "Bearer $rawKey" }

  Write-Output "=== estimate 10 USD in BTC ==="
  $btc = Invoke-RestMethod -Uri "$base/api/v1/estimate?amount=10&currency_to=BTC" -Headers $auth
  Write-Output ("gas_fee_usd={0} swap_fee_usd={1} swap_fee_bps={2} total_usd={3}" -f $btc.gas_fee_usd, $btc.swap_fee_usd, $btc.swap_fee_bps, $btc.total_usd)
  Write-Output ("  gas(coin)={0} swap(coin)={1} total(coin)={2}" -f $btc.gas_fee, $btc.swap_fee, $btc.pay_amount)

  Write-Output "=== estimate 10 USD in USDT.BEP20 ==="
  $usdt = Invoke-RestMethod -Uri "$base/api/v1/estimate?amount=10&currency_to=USDT.BEP20" -Headers $auth
  Write-Output ("gas_fee_usd={0} swap_fee_usd={1} swap_fee_bps={2} total_usd={3}" -f $usdt.gas_fee_usd, $usdt.swap_fee_usd, $usdt.swap_fee_bps, $usdt.total_usd)

  Write-Output "=== assertions ==="
  Write-Output ("BTC gas is 0.01:        {0}" -f ($btc.gas_fee_usd -eq "0.01"))
  Write-Output ("BTC swap is 0.05 (0.5%):{0}" -f ($btc.swap_fee_usd -eq "0.05"))
  Write-Output ("swap_fee_bps is 50:     {0}" -f ($btc.swap_fee_bps -eq 50))
  Write-Output ("USDT gas is 0.01:       {0}" -f ($usdt.gas_fee_usd -eq "0.01"))
  Write-Output ("USDT swap is 0:         {0}" -f ($usdt.swap_fee_usd -eq "0"))

  Write-Output "=== demo invoice total ==="
  $loc = curl.exe -s -o NUL -w "%{redirect_url}" "$base/demo"
  $demoid = ($loc -split "/pay/")[1]
  $dj = curl.exe -s "$base/api/pay/$demoid" | ConvertFrom-Json
  Write-Output ("demo status={0} amount={1} {2}" -f $dj.status, $dj.amount, $dj.currency)
  $demoAmt = [decimal]0
  try { $demoAmt = [decimal]$dj.amount } catch { }
  Write-Output ("demo is exactly 0.10: {0}" -f ($demoAmt -eq [decimal]0.10))
}
finally {
  try { Invoke-RestMethod -Uri "$rest/ApiKey?id=eq.$keyId" -Method Delete -Headers $svcHeaders | Out-Null } catch { }
  try { Invoke-RestMethod -Uri "$rest/Merchant?id=eq.$merchantId" -Method Delete -Headers $svcHeaders | Out-Null } catch { }
  Write-Output "cleanup done"
}