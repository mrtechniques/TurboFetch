# -*- mode: python ; coding: utf-8 -*-
from pathlib import Path

repo_root = Path(SPECPATH).resolve().parents[2]
engine_root = repo_root / "engine"

a = Analysis(
    [str(engine_root / "turbofetch_core" / "ipc_server.py")],
    pathex=[str(repo_root)],
    binaries=[],
    datas=[],
    hiddenimports=["turbofetch_core"],
    noarchive=False,
)
pyz = PYZ(a.pure)
exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    [],
    name="turbofetch-engine",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    console=False,
)
