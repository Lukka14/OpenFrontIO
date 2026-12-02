# Renders the OpenPlus app icons (PWA manifest / iOS home screen) to PNG with
# Windows' built-in drawing library. Run from the repo root:
#   powershell -File scripts/render-openplus-icons.ps1
Add-Type -AssemblyName System.Drawing

$size = 512

function New-RoundedPath([float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath
  if ($r -le 0) { $p.AddRectangle((New-Object System.Drawing.RectangleF($x, $y, $w, $h))); return $p }
  $d = $r * 2
  $p.AddArc($x, $y, $d, $d, 180, 90)
  $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
  $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
  $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
  $p.CloseFigure()
  return $p
}

function Draw-Icon([bool]$rounded, [string]$out) {
  $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'
  $g.TextRenderingHint = 'AntiAliasGridFit'
  $g.Clear([System.Drawing.Color]::Transparent)

  # Tile. The maskable icon fills the square (the OS crops it); the rounded
  # one keeps transparent corners.
  $tile = New-RoundedPath 0 0 $size $size ($(if ($rounded) { 112 } else { 0 }))
  $bg = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
    (New-Object System.Drawing.Point(0, 0)), (New-Object System.Drawing.Point(0, $size)),
    [System.Drawing.Color]::FromArgb(255, 0x1e, 0x29, 0x3b), [System.Drawing.Color]::FromArgb(255, 0x0b, 0x12, 0x20))
  $g.FillPath($bg, $tile)

  $blue = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
    (New-Object System.Drawing.Point(0, 0)), (New-Object System.Drawing.Point($size, $size)),
    [System.Drawing.Color]::FromArgb(255, 0x7d, 0xd3, 0xfc), [System.Drawing.Color]::FromArgb(255, 0x25, 0x63, 0xeb))

  # The "+", inside the maskable safe zone (central 80%).
  $cx = $size / 2; $cy = 210; $arm = 54; $len = 132
  $g.FillRectangle($blue, $cx - $arm, $cy - $len, $arm * 2, $len * 2)
  $g.FillRectangle($blue, $cx - $len, $cy - $arm, $len * 2, $arm * 2)

  # The name, "OPEN" white and "PLUS" blue, fitted to 72% of the width.
  $font = New-Object System.Drawing.Font('Arial Black', 64, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
  $fmt = [System.Drawing.StringFormat]::GenericTypographic
  $wOpen = $g.MeasureString('OPEN', $font, 10000, $fmt).Width
  $wPlus = $g.MeasureString('PLUS', $font, 10000, $fmt).Width
  $total = $wOpen + $wPlus
  $scale = [Math]::Min(1.0, ($size * 0.72) / $total)
  $state = $g.Save()
  $g.TranslateTransform($cx, 372)
  $g.ScaleTransform($scale, 1)
  $g.DrawString('OPEN', $font, [System.Drawing.Brushes]::White, (-$total / 2), 0, $fmt)
  $g.DrawString('PLUS', $font, $blue, (-$total / 2 + $wOpen), 0, $fmt)
  $g.Restore($state)

  $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
}

New-Item -ItemType Directory -Force 'resources/icons' | Out-Null
Draw-Icon $false (Join-Path (Get-Location) 'resources/icons/openplus512_maskable.png')
Draw-Icon $true (Join-Path (Get-Location) 'resources/icons/openplus512_rounded.png')
Write-Output 'wrote resources/icons/openplus512_{maskable,rounded}.png'
