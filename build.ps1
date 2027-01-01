param([switch]$Test)
$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
  $compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
  if (!(Test-Path $compiler)) { throw 'Requires Windows x64 and .NET Framework 4.8' }
  New-Item -ItemType Directory -Force -Path out | Out-Null
  $clips = [ordered]@{idle=96;left=32;right=32;curl=72;'to-left'=11;'to-right'=14;'to-curl'=11}
  $resources = foreach($clip in $clips.Keys) {
    for($i=0; $i -lt $clips[$clip]; $i++) {
      $file = '{0}/{1:000}.png' -f $clip,$i
      if (!(Test-Path -LiteralPath "assets/$file")) { throw "Missing assets/$file" }
      "/resource:assets\$file,$file"
    }
  }
  $resources | Set-Content -Encoding Ascii out/assets.rsp

  # Store a PNG image inside the ICO. Windows scales it for the taskbar and tray.
  Add-Type -AssemblyName System.Drawing
  $source = [Drawing.Image]::FromFile((Resolve-Path 'assets/idle/000.png').Path)
  $image = New-Object Drawing.Bitmap 128,128
  $graphics = [Drawing.Graphics]::FromImage($image)
  $buffer = New-Object IO.MemoryStream
  try {
    $graphics.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $graphics.DrawImage($source,(New-Object Drawing.Rectangle 0,0,128,128),65,24,168,168,[Drawing.GraphicsUnit]::Pixel)
    $image.Save($buffer,[Drawing.Imaging.ImageFormat]::Png)
    $bytes = [byte[]](0,0,1,0,1,0,128,128,0,0,1,0,32,0) +
      [BitConverter]::GetBytes([int]$buffer.Length) + [BitConverter]::GetBytes([int]22) + $buffer.ToArray()
    [IO.File]::WriteAllBytes((Join-Path $PSScriptRoot 'out/cat.ico'),$bytes)
  } finally {
    $buffer.Dispose()
    $graphics.Dispose()
    $image.Dispose()
    $source.Dispose()
  }

  $common = @('/nologo','/codepage:65001','/optimize+','/platform:x64','/win32icon:out/cat.ico',
    '/r:System.Windows.Forms.dll','/r:System.Drawing.dll','/r:System.Core.dll','@out/assets.rsp','src\*.cs')
  & $compiler /target:winexe /out:out/MuscleCat-3D.exe @common
  if ($LASTEXITCODE) { throw 'Compilation failed' }
  Write-Host "Built out/MuscleCat-3D.exe with $($resources.Count) transparent frames"
  if ($Test) {
    & $compiler /target:exe /main:MuscleCat.Checks /out:out/Checks.exe @common tests\Checks.cs
    if ($LASTEXITCODE) { throw 'Test compilation failed' }
    & .\out\Checks.exe
    if ($LASTEXITCODE) { throw 'Tests failed' }
  }
} finally { Pop-Location }
