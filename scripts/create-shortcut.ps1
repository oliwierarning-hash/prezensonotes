# Creates a "PrezensoNotes" shortcut on the current user's desktop.
# Run from the project folder after `npm install` and `npm run build`:
#   powershell -ExecutionPolicy Bypass -File scripts\create-shortcut.ps1
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$electron = Join-Path $root 'node_modules\electron\dist\electron.exe'
if (-not (Test-Path $electron)) { throw "Electron not found. Run 'npm install' in $root first." }
if (-not (Test-Path (Join-Path $root 'dist\main\main\main.js'))) { throw "App not built. Run 'npm run build' in $root first." }

$desktop = [Environment]::GetFolderPath('Desktop')
$link = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $desktop 'PrezensoNotes.lnk'))
$link.TargetPath = $electron
$link.Arguments = "`"$root`""
$link.WorkingDirectory = $root
$link.IconLocation = (Join-Path $root 'assets\icon.ico') + ',0'
$link.Description = 'PrezensoNotes - meeting notes'
$link.Save()
Write-Host "Shortcut created: $(Join-Path $desktop 'PrezensoNotes.lnk')"
