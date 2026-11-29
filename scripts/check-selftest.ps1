$ErrorActionPreference = "Stop"
$envs = @{}
Get-Content .env | ForEach-Object {
  if ($_ -match '^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$') {
    $envs[$matches[1]] = $matches[2].Trim().Trim('"').Trim("'")
  }
}
$rest = $envs['SUPABASE_URL'].TrimEnd('/') + "/rest/v1"
$svc = $envs['SUPABASE_SERVICE_ROLE_KEY']
$h = @{ apikey = $svc; Authorization = "Bearer $svc" }

$m = Invoke-RestMethod -Uri "$rest/Merchant?select=id,email&email=like.selftest*" -Headers $h
Write-Output ("selftest merchants remaining: {0}" -f ($m | Measure-Object).Count)
$m | ForEach-Object { Write-Output ("  {0} {1}" -f $_.id, $_.email) }

$p = Invoke-RestMethod -Uri "$rest/Payment?select=id,orderId&orderId=like.selftest-*" -Headers $h
Write-Output ("selftest payments remaining: {0}" -f ($p | Measure-Object).Count)
$p | ForEach-Object { Write-Output ("  {0} {1}" -f $_.id, $_.orderId) }