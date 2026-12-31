# GovClaim Studio - PyInstaller specification (one-file Windows EXE).
# Build on a Windows machine:  pyinstaller --noconfirm GovClaimStudio.spec
# Or simply run build_windows.bat, which does everything.
import glob, os

datas = [
    ("index.html", "."),
    ("billpdf.js", "."),
    ("resources/pdf/pdf.min.js", "resources/pdf"),
    ("resources/pdf/pdf.worker.min.js", "resources/pdf"),
    ("resources/pdfgen/jspdf.umd.min.js", "resources/pdfgen"),
    ("resources/pdfgen/jspdf.plugin.autotable.min.js", "resources/pdfgen"),
    ("resources/fonts/DejaVuSans.ttf", "resources/fonts"),
    ("resources/fonts/DejaVuSans-Bold.ttf", "resources/fonts"),
    ("resources/rates.json", "resources"),
    ("resources/CGHS_Procedure_Codes_Gen_Semi_Private.xlsx", "resources"),
]
for f in glob.glob("resources/RateCatalogues/*.xlsx"):
    datas.append((f, "resources/RateCatalogues"))
for f in glob.glob("resources/knowledge/*.md"):
    datas.append((f, "resources/knowledge"))
icon = "resources/icon.ico" if os.path.exists("resources/icon.ico") else None

a = Analysis(
    ["app.py"],
    pathex=[],
    binaries=[],
    datas=datas,
    hiddenimports=["sqlite3", "xml.etree.ElementTree", "zipfile"],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=["tkinter", "numpy", "pandas", "matplotlib", "PyQt5", "PyQt6", "PySide2", "PySide6"],
    noarchive=False,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    [],
    name="GovClaim Studio",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,  # UPX-compressed binaries attract antivirus false positives.
    console=False,  # windowed app; logs go to GovClaim Studio_Data/Logs/app.log
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
    icon=icon,
)
