$ErrorActionPreference = "Stop"
$envs = @{}
Get-Content .env | ForEach-Object {
  if ($_ -match '^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$') { $envs[$matches[1]] = $matches[2].Trim().Trim('"').Trim("'") }
}
$rest = $envs['SUPABASE_URL'].TrimEnd('/') + "/rest/v1"
$svc = $envs['SUPABASE_SERVICE_ROLE_KEY']
$h = @{ apikey = $svc; Authorization = "Bearer $svc"; "Content-Type" = "application/json"; Prefer = "return=representation" }

$rows = Invoke-RestMethod -Uri "$rest/Setting?key=eq.swap_fee_bps" -Headers $h
Write-Output ("existing swap_fee_bps rows: {0}" -f ($rows | Measure-Object).Count)
$rows | ForEach-Object { Write-Output ("  key={0} value={1}" -f $_.key, $_.value) }

if (($rows | Measure-Object).Count -eq 0) {
  $body = @{ key = "swap_fee_bps"; value = "50" } | ConvertTo-Json -Compress
  Invoke-RestMethod -Uri "$rest/Setting" -Method Post -Headers $h -Body $body | Out-Null
  Write-Output "inserted swap_fee_bps=50"
} else {
  $body = @{ value = "50" } | ConvertTo-Json -Compress
  Invoke-RestMethod -Uri "$rest/Setting?key=eq.swap_fee_bps" -Method Patch -Headers $h -Body $body | Out-Null
  Write-Output "updated swap_fee_bps=50"
}

$verify = Invoke-RestMethod -Uri "$rest/Setting?key=eq.swap_fee_bps" -Headers $h
$verify | ForEach-Object { Write-Output ("verified key={0} value={1}" -f $_.key, $_.value) }