$ErrorActionPreference = "Stop"

function Post-Json([string]$url, $obj) {
  $body = $obj | ConvertTo-Json -Compress
  try {
    $r = Invoke-WebRequest -Uri $url -Method Post -ContentType "application/json" -Body $body -UseBasicParsing -TimeoutSec 30
    return [pscustomobject]@{ status = [int]$r.StatusCode; body = $r.Content }
  } catch {
    $resp = $_.Exception.Response
    if ($resp) {
      $sr = New-Object System.IO.StreamReader($resp.GetResponseStream())
      $txt = $sr.ReadToEnd()
      return [pscustomobject]@{ status = [int]$resp.StatusCode; body = $txt }
    }
    return [pscustomobject]@{ status = -1; body = $_.Exception.Message }
  }
}

# Fresh demo invoice
$out = curl.exe -s -o NUL -w "%{redirect_url}" https://ignispayments.in/demo
$id = ($out -split "/pay/")[1]
Write-Output "demo payment id: $id"

Write-Output "--- invalid address -> expect 400 ---"
$bad = Post-Json "https://ignispayments.in/api/pay/$id/refund-address" @{ address = "nope" }
Write-Output ("HTTP {0} {1}" -f $bad.status, $bad.body)

Write-Output "--- valid address -> expect 200 ---"
$good = Post-Json "https://ignispayments.in/api/pay/$id/refund-address" @{ address = "0x000000000000000000000000000000000000dEaD" }
Write-Output ("HTTP {0} {1}" -f $good.status, $good.body)

Write-Output "--- public status reflects saved address ---"
$j = curl.exe -s "https://ignispayments.in/api/pay/$id" | ConvertFrom-Json
Write-Output ("status={0} refund_address={1}" -f $j.status, $j.refund_address)