param(
  [switch]$KeepData
)

$ErrorActionPreference = 'Stop'

Get-Process -Name 'AICockpitCompanion' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 300

Remove-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'AICockpitCompanion' -ErrorAction SilentlyContinue
Remove-Item -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\AICockpitCompanion' -Recurse -Force -ErrorAction SilentlyContinue

$ShortcutPath = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\AI Cockpit Companion.lnk'
Remove-Item -Path $ShortcutPath -Force -ErrorAction SilentlyContinue

$InstallDir = Join-Path $env:LOCALAPPDATA 'AICockpitCompanion'
if (-not $KeepData) {
  Remove-Item -Path $InstallDir -Recurse -Force -ErrorAction SilentlyContinue
  Write-Output 'Da go cai dat AI Cockpit Companion va xoa toan bo ho so DPAPI cuc bo.'
} else {
  Remove-Item -Path (Join-Path $InstallDir 'AICockpitCompanion.exe') -Force -ErrorAction SilentlyContinue
  Write-Output 'Da go ung dung nhung giu lai thu muc du lieu cuc bo.'
}
