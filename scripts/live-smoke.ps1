$ErrorActionPreference = "SilentlyContinue"

$envs = @{}
Get-Content .env | ForEach-Object {
  if ($_ -match '^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$') {
    $envs[$matches[1]] = $matches[2].Trim().Trim('"').Trim("'")
  }
}
$url = $envs['SUPABASE_URL'].TrimEnd('/')
$key = $envs['SUPABASE_SERVICE_ROLE_KEY']

Write-Output "1) Supabase column refundAddress:"
try {
  $r = Invoke-WebRequest -Uri "$url/rest/v1/Payment?select=id,refundAddress&limit=1" -Headers @{ apikey = $key; Authorization = "Bearer $key" } -UseBasicParsing -TimeoutSec 30
  Write-Output "   HTTP $($r.StatusCode) - column exists"
} catch {
  Write-Output "   ERR $($_.Exception.Message)"
}

Write-Output "2) Live /api/v1/status:"
$s = curl.exe -s -o NUL -w "%{http_code}" https://ignispayments.in/api/v1/status
Write-Output "   HTTP $s"

Write-Output "3) /demo -> pay id:"
$out = curl.exe -s -o NUL -w "%{http_code}|%{redirect_url}" https://ignispayments.in/demo
$parts = $out -split '\|'
$loc = $parts[1]
$id = ($loc -split '/pay/')[1]
Write-Output "   $($parts[0]) -> $loc"

Write-Output "4) Public status includes refund_address:"
$j = curl.exe -s "https://ignispayments.in/api/pay/$id" | ConvertFrom-Json
Write-Output "   status=$($j.status) refund_address=$($j.refund_address)"

Write-Output "5) POST invalid refund address -> expect 400:"
$body = '{"address":"nope"}'
$bad = curl.exe -s -X POST "https://ignispayments.in/api/pay/$id/refund-address" -H "Content-Type: application/json" -d $body -w "|%{http_code}"
Write-Output "   $bad"

Write-Output "6) POST valid refund address -> expect 200:"
$body2 = '{"address":"0x000000000000000000000000000000000000dEaD"}'
$good = curl.exe -s -X POST "https://ignispayments.in/api/pay/$id/refund-address" -H "Content-Type: application/json" -d $body2 -w "|%{http_code}"
Write-Output "   $good"
$j2 = curl.exe -s "https://ignispayments.in/api/pay/$id" | ConvertFrom-Json
Write-Output "   now refund_address=$($j2.refund_address)"