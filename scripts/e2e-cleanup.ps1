# Remove the temporary merchant/key/payment/webhook rows from the live E2E run.
param([Parameter(Mandatory = $true)][string]$MerchantId)

$ErrorActionPreference = "Stop"
$envs = @{}
Get-Content .env | ForEach-Object {
  if ($_ -match '^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$') {
    $envs[$matches[1]] = $matches[2].Trim().Trim('"').Trim("'")
  }
}
$rest = $envs['SUPABASE_URL'].TrimEnd('/') + "/rest/v1"
$svc = $envs['SUPABASE_SERVICE_ROLE_KEY']
$h = @{ apikey = $svc; Authorization = "Bearer $svc"; "Content-Type" = "application/json"; Prefer = "return=representation" }

$tables = @("WebhookDelivery", "Refund", "Payment", "ApiKey", "Merchant")
foreach ($t in $tables) {
  $col = if ($t -eq "Merchant") { "id" } else { "merchantId" }
  try {
    $r = Invoke-RestMethod -Uri "$rest/$t`?$col=eq.$MerchantId" -Method Delete -Headers $h
    Write-Output ("deleted {0}: {1}" -f $t, ($r | Measure-Object).Count)
  } catch {
    Write-Output ("skip {0}: {1}" -f $t, $_.Exception.Message)
  }
}
Write-Output "cleanup done for $MerchantId"