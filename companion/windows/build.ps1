$ErrorActionPreference = 'Stop'

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$SrcDir = Join-Path $Root 'src'
$BuildDir = Join-Path $Root 'build'
New-Item -ItemType Directory -Path $BuildDir -Force | Out-Null

$CscCandidates = @(
  'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe',
  'C:\Windows\Microsoft.NET\Framework\v4.0.30319\csc.exe'
)
$Csc = $CscCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $Csc) {
  throw 'Khong tim thay trinh bien dich .NET Framework csc.exe.'
}

$OutExe = Join-Path $BuildDir 'AICockpitCompanion.exe'
$Sources = Get-ChildItem -Path $SrcDir -Filter '*.cs' | ForEach-Object { $_.FullName }

& $Csc `
  /nologo `
  /target:winexe `
  /optimize+ `
  /platform:anycpu `
  /out:$OutExe `
  /reference:System.dll `
  /reference:System.Core.dll `
  /reference:System.Drawing.dll `
  /reference:System.Net.Http.dll `
  /reference:System.Security.dll `
  /reference:System.Web.Extensions.dll `
  /reference:System.Windows.Forms.dll `
  $Sources

if ($LASTEXITCODE -ne 0) {
  throw "Bien dich AICockpitCompanion.exe that bai (exit=$LASTEXITCODE)."
}

$SizeKb = [Math]::Round((Get-Item $OutExe).Length / 1024, 1)
Write-Output "Built $OutExe (${SizeKb} KB)"
