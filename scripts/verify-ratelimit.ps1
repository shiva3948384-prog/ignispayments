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
$merchantId = "mch_rl_$run"
$keyId = "key_rl_$run"
$rawKey = "igp_live_" + (New-Hex 24)
$keyHash = Sha256Hex $rawKey
$keyLast4 = $rawKey.Substring($rawKey.Length - 4)

try {
  $merchant = @{
    id = $merchantId; email = "rl+$run@ignispayments.in"; passwordHash = "selftest";
    name = "Rate Test"; webhookSecret = "whsec_rl_$run"; feeMode = "payer";
    emailVerified = $true; createdAt = (Get-Date).ToUniversalTime().ToString("o")
  } | ConvertTo-Json -Compress
  Invoke-RestMethod -Uri "$rest/Merchant" -Method Post -Headers $svcHeaders -Body $merchant | Out-Null
  $keyBody = @{
    id = $keyId; merchantId = $merchantId; label = "selftest"; keyHash = $keyHash;
    keyLast4 = $keyLast4; revoked = $false; createdAt = (Get-Date).ToUniversalTime().ToString("o")
  } | ConvertTo-Json -Compress
  Invoke-RestMethod -Uri "$rest/ApiKey" -Method Post -Headers $svcHeaders -Body $keyBody | Out-Null

  $auth = @{ Authorization = "Bearer $rawKey" }
  $N = 260
  $counts = @{}
  $sw = [System.Diagnostics.Stopwatch]::StartNew()

  for ($i = 1; $i -le $N; $i++) {
    try {
      $r = Invoke-WebRequest -Uri "$base/api/v1/status" -Headers $auth -UseBasicParsing -TimeoutSec 20
      $code = [int]$r.StatusCode
    } catch {
      $resp = $_.Exception.Response
      $code = if ($resp) { [int]$resp.StatusCode } else { -1 }
    }
    $key = "$code"
    if ($counts.ContainsKey($key)) { $counts[$key]++ } else { $counts[$key] = 1 }
  }
  $sw.Stop()

  Write-Output ("Sent {0} authenticated requests in {1:N1}s" -f $N, $sw.Elapsed.TotalSeconds)
  $counts.GetEnumerator() | Sort-Object Name | ForEach-Object { Write-Output ("  HTTP {0}: {1}" -f $_.Name, $_.Value) }
  $limited = if ($counts.ContainsKey("429")) { $counts["429"] } else { 0 }
  Write-Output ("429 responses: {0}" -f $limited)
  Write-Output ("RESULT: {0}" -f ($(if ($limited -eq 0) { "no rate limiting at 260 req -> limit is above 240" } else { "hit 429 $limited times" })))
}
finally {
  try { Invoke-RestMethod -Uri "$rest/ApiKey?id=eq.$keyId" -Method Delete -Headers $svcHeaders | Out-Null } catch { }
  try { Invoke-RestMethod -Uri "$rest/Merchant?id=eq.$merchantId" -Method Delete -Headers $svcHeaders | Out-Null } catch { }
  Write-Output "cleanup done"
}