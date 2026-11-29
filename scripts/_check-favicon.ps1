Add-Type -AssemblyName System.Drawing
$b = [System.IO.File]::ReadAllBytes((Join-Path $PWD "public\favicon.ico"))
$n = [BitConverter]::ToUInt16($b, 4)
Write-Output ("frames=" + $n)
for ($i = 0; $i -lt $n; $i++) {
  $o = 6 + 16 * $i
  $w = $b[$o]; $h = $b[$o + 1]
  $len = [BitConverter]::ToUInt32($b, $o + 8)
  $off = [BitConverter]::ToUInt32($b, $o + 12)
  Write-Output ("{0}: {1}x{2} {3} bytes @ {4}" -f $i, $w, $h, $len, $off)
}
$last = $n - 1
$off = [BitConverter]::ToUInt32($b, 6 + 16 * $last + 12)
$len = [BitConverter]::ToUInt32($b, 6 + 16 * $last + 8)
$png = New-Object byte[] $len
[Array]::Copy($b, $off, $png, 0, $len)
$out = Join-Path $env:TEMP "fav-128.png"
[System.IO.File]::WriteAllBytes($out, $png)
Write-Output ("preview=" + $out)