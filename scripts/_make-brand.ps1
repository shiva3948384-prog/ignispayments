Add-Type -AssemblyName System.Drawing
$ErrorActionPreference = "Stop"

# Single source of truth for the brand: the full IgnisPayments neon badge.
# We never crop this artwork — every icon is the complete badge, only resized,
# so the wordmark, tagline and coin row are always present.
#
# Assets are written to a versioned folder (/brand/v3) because the CDN caches
# /brand/* as immutable. A new version = a new URL, so every returning visitor
# sees the new artwork immediately instead of a year-old cached copy.
$src = "C:\Users\LENOVO\Downloads\Polished IgnisPayments Crypto Badge.png"
$img = [System.Drawing.Bitmap]::FromFile($src)
$pub = Join-Path $PWD "public\brand"
$v3 = Join-Path $pub "v3"
$public = Join-Path $PWD "public"
New-Item -ItemType Directory -Force -Path $v3 | Out-Null

function New-BadgeBitmap {
  param([System.Drawing.Image]$image, [int]$size, [string]$out)
  $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CompositingMode = [System.Drawing.Drawing2D.CompositingMode]::SourceCopy
  $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.Clear([System.Drawing.Color]::Transparent)
  # Draw the whole square source into the whole square target: contain, no crop.
  $g.DrawImage($image, (New-Object System.Drawing.Rectangle(0, 0, $size, $size)))
  $g.Dispose()
  $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
}

function Get-BadgePngBytes {
  param([System.Drawing.Image]$image, [int]$size)
  $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CompositingMode = [System.Drawing.Drawing2D.CompositingMode]::SourceCopy
  $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.Clear([System.Drawing.Color]::Transparent)
  $g.DrawImage($image, (New-Object System.Drawing.Rectangle(0, 0, $size, $size)))
  $g.Dispose()
  $ms = New-Object System.IO.MemoryStream
  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  $bytes = $ms.ToArray()
  $ms.Dispose()
  return ,$bytes
}

function New-MultiFavicon {
  param([System.Drawing.Image]$image, [string]$out)
  $sizes = @(16, 32, 48, 64, 128)
  $frames = @()
  foreach ($s in $sizes) { $frames += ,(Get-BadgePngBytes $image $s) }

  $fs = [System.IO.File]::Create($out)
  $bw = New-Object System.IO.BinaryWriter($fs)
  $bw.Write([UInt16]0)              # reserved
  $bw.Write([UInt16]1)              # type: icon
  $bw.Write([UInt16]$sizes.Count)   # image count
  $offset = 6 + (16 * $sizes.Count)
  for ($i = 0; $i -lt $sizes.Count; $i++) {
    $s = $sizes[$i]
    $data = $frames[$i]
    $dim = if ($s -ge 256) { 0 } else { $s }
    $bw.Write([Byte]$dim)           # width
    $bw.Write([Byte]$dim)           # height
    $bw.Write([Byte]0)              # palette count
    $bw.Write([Byte]0)              # reserved
    $bw.Write([UInt16]1)            # colour planes
    $bw.Write([UInt16]32)           # bits per pixel
    $bw.Write([UInt32]$data.Length) # bytes in resource
    $bw.Write([UInt32]$offset)      # offset
    $offset += $data.Length
  }
  foreach ($data in $frames) { $bw.Write($data) }
  $bw.Flush(); $bw.Close(); $fs.Close()
}

# In-app mark (the exact full badge) + install icons — versioned folder.
New-BadgeBitmap $img 256 (Join-Path $v3 "logo.png")
New-BadgeBitmap $img 192 (Join-Path $v3 "icon-192.png")
New-BadgeBitmap $img 512 (Join-Path $v3 "icon-512.png")
New-BadgeBitmap $img 180 (Join-Path $public "apple-touch-icon-v3.png")
New-MultiFavicon $img (Join-Path $public "favicon-v3.ico")

# Keep the legacy paths current too, so old links, browser auto-requests for
# /favicon.ico and automatic /apple-touch-icon.png lookups never show the old
# flame artwork. Code always points at the versioned URLs above.
New-BadgeBitmap $img 256 (Join-Path $pub "logo-mark.png")
New-BadgeBitmap $img 192 (Join-Path $pub "icon-192.png")
New-BadgeBitmap $img 512 (Join-Path $pub "icon-512.png")
New-BadgeBitmap $img 180 (Join-Path $public "apple-touch-icon.png")
New-MultiFavicon $img (Join-Path $public "favicon.ico")

# Open Graph card 1200x630: the full badge plus a readable wordmark.
$og = New-Object System.Drawing.Bitmap(1200, 630, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$g = [System.Drawing.Graphics]::FromImage($og)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
$g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
$g.Clear([System.Drawing.Color]::FromArgb(247, 244, 254))
$g.DrawImage($img, (New-Object System.Drawing.Rectangle(70, 55, 520, 520)))
$fontName = "Segoe UI"
$white = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(28, 18, 53))
$violet = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(124, 58, 237))
$muted = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(106, 98, 133))
$fTitle = New-Object System.Drawing.Font($fontName, 60, [System.Drawing.FontStyle]::Bold)
$fSub = New-Object System.Drawing.Font($fontName, 28, [System.Drawing.FontStyle]::Regular)
$fSmall = New-Object System.Drawing.Font($fontName, 22, [System.Drawing.FontStyle]::Regular)
$fDomain = New-Object System.Drawing.Font($fontName, 20, [System.Drawing.FontStyle]::Bold)
$g.DrawString("Ignis", $fTitle, $white, 640, 135)
$g.DrawString("Payments", $fTitle, $violet, 640, 212)
$g.DrawString("Crypto Payment Gateway", $fSub, $muted, 645, 305)
$g.DrawString("Accept 18 coins", $fSmall, $white, 645, 356)
$g.DrawString("Settle in USDT-BEP20", $fSmall, $white, 645, 392)
$g.DrawString("ignispayments.in", $fDomain, $violet, 645, 468)
$fTitle.Dispose(); $fSub.Dispose(); $fSmall.Dispose(); $fDomain.Dispose()
$white.Dispose(); $violet.Dispose(); $muted.Dispose()
$g.Dispose()

$codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq "image/jpeg" }
$ep = New-Object System.Drawing.Imaging.EncoderParameters(1)
$ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, 90L)
$og.Save((Join-Path $v3 "og.jpg"), $codec, $ep)
$og.Save((Join-Path $pub "og.jpg"), $codec, $ep)
$og.Dispose()

$img.Dispose()
Write-Output "--- brand assets v3 (full badge, no crop) ---"
Get-ChildItem $v3, (Join-Path $public "favicon-v3.ico"), (Join-Path $public "apple-touch-icon-v3.png") -ErrorAction SilentlyContinue |
  Select-Object Name, Length | Format-Table -AutoSize