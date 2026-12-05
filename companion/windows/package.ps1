$ErrorActionPreference = 'Stop'

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
& (Join-Path $Root 'build.ps1')

$BuildExe = Join-Path $Root 'build\AICockpitCompanion.exe'
$SelfTestProc = Start-Process -FilePath $BuildExe -ArgumentList '--self-test' -Wait -PassThru -NoNewWindow
if ($SelfTestProc.ExitCode -ne 0) {
  throw "Self-test that bai (exit=$($SelfTestProc.ExitCode))."
}

$DistDir = Join-Path $Root 'dist'
$StageDir = Join-Path $DistDir 'stage'
Remove-Item -Path $StageDir -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Path $StageDir -Force | Out-Null

Copy-Item -Path $BuildExe -Destination (Join-Path $StageDir 'AICockpitCompanion.exe') -Force
Copy-Item -Path (Join-Path $Root 'install.ps1') -Destination (Join-Path $StageDir 'install.ps1') -Force
Copy-Item -Path (Join-Path $Root 'uninstall.ps1') -Destination (Join-Path $StageDir 'uninstall.ps1') -Force
Copy-Item -Path (Join-Path $Root 'README.md') -Destination (Join-Path $StageDir 'README.md') -Force

$ZipPath = Join-Path $DistDir 'AI-Cockpit-Companion-Windows-x64.zip'
Remove-Item -Path $ZipPath -Force -ErrorAction SilentlyContinue
Compress-Archive -Path (Join-Path $StageDir '*') -DestinationPath $ZipPath -CompressionLevel Optimal
Remove-Item -Path $StageDir -Recurse -Force

$Hash = (Get-FileHash -Path $ZipPath -Algorithm SHA256).Hash.ToLowerInvariant()
$SumFile = Join-Path $DistDir 'SHA256SUMS.txt'
Set-Content -Path $SumFile -Value "$Hash  AI-Cockpit-Companion-Windows-x64.zip" -Encoding ASCII

Write-Output "Packaged: $ZipPath"
Write-Output "SHA256: $Hash"
