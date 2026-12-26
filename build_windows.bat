@echo off
rem GovClaim Studio - one-command Windows build (build machine only needs Python once).
rem End users need nothing: they just double-click GovClaim Studio.exe.
setlocal
cd /d "%~dp0"
where python >nul 2>nul || (echo Python 3.10+ is required on the BUILD machine only. & exit /b 1)
python tools\build_rates.py || exit /b 1
python tools\make_icon.py
python -c "import PyInstaller" >nul 2>nul || python -m pip install pyinstaller || exit /b 1
pyinstaller --noconfirm GovClaimStudio.spec || exit /b 1
if not exist "dist\GovClaim Studio.exe" (echo EXE missing after build. & exit /b 1)
echo --- Running built-in verification on the packaged EXE ---
"dist\GovClaim Studio.exe" --selftest || exit /b 1
python tools\make_release.py || exit /b 1
echo.
echo DONE: release\GovClaim-Studio-1.3.0-windows.zip  (EXE + GovClaim Studio_Data skeleton with the three ward workbooks seeded + guides + checksums)
endlocal
