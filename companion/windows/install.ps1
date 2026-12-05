param(
  [switch]$NoStartup,
  [switch]$NoLaunch
)

$ErrorActionPreference = 'Stop'
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$SourceExe = Join-Path $ScriptDir 'AICockpitCompanion.exe'
if (-not (Test-Path $SourceExe)) {
  $SourceExe = Join-Path $ScriptDir 'build\AICockpitCompanion.exe'
}
if (-not (Test-Path $SourceExe)) {
  throw 'Khong tim thay AICockpitCompanion.exe de cai dat.'
}

$InstallDir = Join-Path $env:LOCALAPPDATA 'AICockpitCompanion'
New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null

Get-Process -Name 'AICockpitCompanion' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 300

$TargetExe = Join-Path $InstallDir 'AICockpitCompanion.exe'
Copy-Item -Path $SourceExe -Destination $TargetExe -Force

$UninstallScript = Join-Path $ScriptDir 'uninstall.ps1'
if (Test-Path $UninstallScript) {
  Copy-Item -Path $UninstallScript -Destination (Join-Path $InstallDir 'uninstall.ps1') -Force
}

$StartMenuDir = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
$ShortcutPath = Join-Path $StartMenuDir 'AI Cockpit Companion.lnk'
$WshShell = New-Object -ComObject WScript.Shell
$Shortcut = $WshShell.CreateShortcut($ShortcutPath)
$Shortcut.TargetPath = $TargetExe
$Shortcut.WorkingDirectory = $InstallDir
$Shortcut.Description = 'AI Cockpit Companion Tray Agent'
$Shortcut.Save()

if (-not $NoStartup) {
  $RunKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
  New-Item -Path $RunKey -Force | Out-Null
  Set-ItemProperty -Path $RunKey -Name 'AICockpitCompanion' -Value "`"$TargetExe`" --minimized"
}

$UninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\AICockpitCompanion'
New-Item -Path $UninstallKey -Force | Out-Null
Set-ItemProperty -Path $UninstallKey -Name 'DisplayName' -Value 'AI Cockpit Companion'
Set-ItemProperty -Path $UninstallKey -Name 'DisplayVersion' -Value '1.0.1'
Set-ItemProperty -Path $UninstallKey -Name 'Publisher' -Value 'AI Cockpit'
Set-ItemProperty -Path $UninstallKey -Name 'InstallLocation' -Value $InstallDir
Set-ItemProperty -Path $UninstallKey -Name 'UninstallString' -Value "powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$InstallDir\uninstall.ps1`""
Set-ItemProperty -Path $UninstallKey -Name 'NoModify' -Value 1 -Type DWord
Set-ItemProperty -Path $UninstallKey -Name 'NoRepair' -Value 1 -Type DWord

Write-Output "Da cai dat AI Cockpit Companion tai $InstallDir"

if (-not $NoLaunch) {
  Start-Process -FilePath $TargetExe
}
