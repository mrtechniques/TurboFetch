$ErrorActionPreference = "Stop"
Set-Location (Split-Path -Parent $PSScriptRoot)
npm test
npm run build
$repo = Resolve-Path (Join-Path (Split-Path -Parent $PSScriptRoot) "..\..")
Set-Location $repo
$env:PYTHONPATH = "engine"
python -m unittest discover -s engine/turbofetch_core/tests -v
