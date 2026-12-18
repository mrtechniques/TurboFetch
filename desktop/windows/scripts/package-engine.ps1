$ErrorActionPreference = "Stop"
$desktop = Split-Path -Parent $PSScriptRoot
$repo = Resolve-Path (Join-Path $desktop "..\..")
$venvPython = Join-Path $repo ".venv\Scripts\python.exe"
$python = if (Test-Path $venvPython) { $venvPython } else { "python" }
$requirements = Join-Path $repo "engine\turbofetch_core\requirements.txt"
$entryPoint = Join-Path $desktop "python-engine\engine_entry.py"
$distDir = Join-Path $desktop "python-engine\dist"
$workDir = Join-Path $desktop "build\pyinstaller"
$specDir = Join-Path $desktop "python-engine"
$executable = Join-Path $distDir "turbofetch-engine.exe"

if (-not (Test-Path $entryPoint)) {
    throw "Engine entry point not found: $entryPoint"
}

foreach ($pathToClean in @($distDir, $workDir)) {
    if (Test-Path $pathToClean) {
        Remove-Item -Recurse -Force $pathToClean
    }
}
New-Item -ItemType Directory -Force -Path $distDir | Out-Null
New-Item -ItemType Directory -Force -Path $workDir | Out-Null

Write-Host "Installing engine and PyInstaller dependencies..."
& $python -m pip install -r $requirements pyinstaller
if ($LASTEXITCODE -ne 0) {
    throw "Failed to install Python engine dependencies (exit code $LASTEXITCODE)."
}

Write-Host "Packaging TurboFetch engine with PyInstaller..."
& $python -m PyInstaller --onefile --noconsole --noconfirm --clean `
  --name turbofetch-engine `
  --paths (Join-Path $repo "engine") `
  --collect-all turbofetch_core `
  --distpath $distDir `
  --workpath $workDir `
  --specpath $specDir `
  $entryPoint
if ($LASTEXITCODE -ne 0) {
    throw "PyInstaller failed (exit code $LASTEXITCODE)."
}

if (-not (Test-Path $executable)) {
    throw "PyInstaller did not create the expected executable: $executable"
}

Write-Host "Engine packaged successfully:"
Write-Host $executable
