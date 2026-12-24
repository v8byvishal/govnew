# Building GovClaim Studio.exe for Windows

## Prerequisites (BUILD machine only)
- Windows 10/11, Python 3.10+, internet access once (to install
  PyInstaller). End users need **none** of this.

## One command
```bat
build_windows.bat
```
This runs, in order:
1. `python tools\build_rates.py` — regenerates `resources\rates.json`
   from the three ward workbooks and verifies every rate/description
   against the table embedded in `index.html` (fails loudly on drift).
2. `python tools\make_icon.py` — generates `resources\icon.ico`.
3. `pyinstaller --noconfirm GovClaimStudio.spec` — one-file EXE
   (stdlib-only: no numpy/pandas/tkinter; UPX off to avoid AV false positives).
4. `dist\GovClaim Studio.exe --selftest` — packaged-binary verification
   (21 checks: offline UI/worker serving, settings, claim save/reopen,
   workbook rates, unlisted flags, document privacy, backup/restore,
   folder layout). Must exit 0.
5. `python tools\make_release.py` — assembles
   `release\GovClaim Studio\` (EXE + empty data-folder skeleton +
   guides + `VERSION.txt` + `SHA256SUMS.txt`) and
   `release\GovClaim-Studio-1.0.0-windows.zip`.

## Data folder behaviour of the packaged app
On first run the EXE creates `GovClaim Studio_Data/` **beside the EXE**
(`Database`, `RateCatalogues`, `Documents`, `Backups`, `RAG`,
`Logs`, `Configuration`), seeds the three workbooks from the bundled
copies (never overwriting user copies), migrates a legacy `claims.db`
if present, and builds the search indexes. Updating = replacing the
EXE only. The PyInstaller temp extraction folder is never used for data.

## CI
`.github/workflows/build-windows.yml` repeats the same steps on
`windows-latest` for every push/tag/manual run, uploads the ZIP as a
build artifact, and attaches it to a GitHub Release on `v*` tags.

## Optional installer
The portable ZIP is sufficient (no admin rights, no registry). If an
installer is ever wanted, wrap the same release folder with Inno
Setup/NSIS pointing at `GovClaim Studio.exe`, preserving any existing
`GovClaim Studio_Data` on upgrade — it is not required for use.
