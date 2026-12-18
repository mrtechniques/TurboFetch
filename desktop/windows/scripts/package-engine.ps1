$ErrorActionPreference = "Stop"
$desktop = Split-Path -Parent $PSScriptRoot
$repo = Resolve-Path (Join-Path $desktop "..\..")
$venvPython = Join-Path $repo ".venv\Scripts\python.exe"
$python = if (Test-Path $venvPython) { $venvPython } else { "python" }
& $python -m pip install -r (Join-Path $repo "engine\turbofetch_core\requirements.txt") pyinstaller
& $python -m PyInstaller --noconfirm --clean `
  --name turbofetch-engine `
  --paths (Join-Path $repo "engine") `
  --collect-all turbofetch_core `
  --distpath (Join-Path $desktop "python-engine\dist") `
  --workpath (Join-Path $desktop "build\pyinstaller") `
  --specpath (Join-Path $desktop "python-engine") `
  (Join-Path $repo "engine\turbofetch_core\ipc_server.py")
