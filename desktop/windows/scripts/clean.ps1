$ErrorActionPreference = "Stop"
$desktop = Split-Path -Parent $PSScriptRoot
Remove-Item -Recurse -Force (Join-Path $desktop "dist") -ErrorAction SilentlyContinue
Remove-Item -Recurse -Force (Join-Path $desktop "build") -ErrorAction SilentlyContinue
Remove-Item -Recurse -Force (Join-Path $desktop "python-engine\dist") -ErrorAction SilentlyContinue
