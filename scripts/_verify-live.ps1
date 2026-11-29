$post = "https://ignispayments.in/blog/nowpayments-vs-ignispayments"
try {
  $r = Invoke-WebRequest -Uri $post -UseBasicParsing -TimeoutSec 40
  $h = $r.Content
  Write-Output ("post status: " + $r.StatusCode)
  $t = [regex]::Match($h, '<title>(.*?)</title>').Groups[1].Value
  Write-Output ("title (" + $t.Length + "): " + $t)
  $d = [regex]::Match($h, '<meta name="description" content="(.*?)"').Groups[1].Value
  Write-Output ("desc (" + $d.Length + "): " + $d)
  $k = [regex]::Match($h, '<meta name="keywords" content="(.*?)"').Groups[1].Value
  Write-Output ("keywords: " + $k)
  Write-Output ("canonical: " + [regex]::Match($h, '<link rel="canonical" href="(.*?)"').Groups[1].Value)
  $img = [regex]::Match($h, '<img[^>]*src="(https://[^"]*nowpayments[^"]*)"[^>]*>').Value
  Write-Output ("cover img: " + $img)
  Write-Output ("has article-cover: " + ($h -match 'article-cover'))
  Write-Output ("h1 present: " + ($h -match '<h1[^>]*class="article-title"'))
  Write-Output ("word-ish chars: " + $h.Length)
} catch { Write-Output ("POST ERR: " + $_.Exception.Message) }

Write-Output "`n--- sitemap ---"
$s = (Invoke-WebRequest -Uri "https://ignispayments.in/sitemap.xml" -UseBasicParsing -TimeoutSec 40).Content
Write-Output ("sitemap has slug: " + ($s -match 'nowpayments-vs-ignispayments'))
Write-Output ("blog urls count: " + ([regex]::Matches($s, '/blog/').Count))

Write-Output "`n--- robots ---"
$rb = (Invoke-WebRequest -Uri "https://ignispayments.in/robots.txt" -UseBasicParsing -TimeoutSec 40).Content
foreach ($bot in @("GPTBot","ClaudeBot","PerplexityBot","OAI-SearchBot","Google-Extended","CCBot")) {
  Write-Output ("  " + $bot + ": " + ($rb -match $bot))
}
Write-Output ("sitemap line: " + ([regex]::Match($rb, 'Sitemap: .*').Value))

Write-Output "`n--- blog index ---"
$bi = (Invoke-WebRequest -Uri "https://ignispayments.in/blog" -UseBasicParsing -TimeoutSec 40).Content
Write-Output ("index lists slug: " + ($bi -match 'nowpayments-vs-ignispayments'))
Write-Output ("index has cover url: " + ($bi -match 'covers/nowpayments-vs-ignispayments.png'))

Write-Output "`n--- css no-crop ---"
$cssHref = [regex]::Match($bi, 'href="(/_next/static/css/[^"]+)"').Groups[1].Value
$c = (Invoke-WebRequest -Uri ("https://ignispayments.in" + $cssHref) -UseBasicParsing -TimeoutSec 40).Content
$idx = $c.IndexOf('.blog-cover img')
Write-Output ("css: " + $cssHref)
if ($idx -ge 0) { Write-Output ("blog-cover img rule: " + $c.Substring($idx, [Math]::Min(140, $c.Length - $idx))) }
Write-Output ("contains scale(1.04): " + ($c -match 'scale\(1\.04\)'))