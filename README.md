# GovClaim Studio

A self-contained Windows application for preparing **CGHS** and
**Railway** hospital-claim bills from hospital PDFs — one EXE, works
fully offline, no Python/Node/Docker to install.

```
GovClaim Studio.exe            <- double-click to run
GovClaim Studio_Data/          <- created on first run; all data lives here
  Database/ RateCatalogues/ Documents/ Backups/ RAG/ Logs/ Configuration/
```

The interface and workflows are the original HTML application's,
preserved unchanged (Railway 100/50/25% procedure rule, ward rate
selection, Patient Payable kept internal and excluded from all print
output, revision-saving). Added: local bundling of PDF.js (no CDN),
a persistent data folder next to the EXE, backup/restore, and Smart
Search — local hybrid retrieval (workbook catalogue + SQLite FTS5/BM25
+ lexical similarity + approved mappings + current-bill pages) that
suggests with evidence but never touches money. Rates always come from
the three ward workbooks in `RateCatalogues/`.

## For users
See **USER_GUIDE.md**. Update rule: replacing the EXE never touches
`GovClaim Studio_Data`. Verify an install with
`GovClaim Studio.exe --selftest`.

## Building the Windows EXE (build machine only)
Requires Python 3.10+ and internet for PyInstaller (build time only;
end users need nothing):

```bat
build_windows.bat
```

This verifies workbook rates against the embedded table, runs the
tests, builds `dist\GovClaim Studio.exe` (PyInstaller one-file,
stdlib-only runtime: `app.py`, `govclaim_store.py`, `govclaim_rag.py`,
`xlsx_rates.py`), runs the packaged EXE's `--selftest`, and assembles
`release\GovClaim-Studio-1.0.0-windows.zip` with guides and SHA-256
checksums via `tools/make_release.py`. CI does the same on
`windows-latest` (`.github/workflows/build-windows.yml`).

## Developing / testing (any OS)
```bash
python tools/build_rates.py           # regenerate resources/rates.json + verify vs index.html
python -m unittest discover -s tests  # 18 regression tests
python app.py --selftest              # 21 end-to-end checks on a scratch data folder
python app.py                         # run from source (creates ./GovClaim Studio_Data)
```

## Layout
| File | Purpose |
|---|---|
| `index.html` | The original single-file UI (now with local PDF.js + Smart Search/Data panels) |
| `app.py` | Localhost server + launcher + `--selftest` |
| `govclaim_store.py` | Data folder, SQLite schema/migrations, backup/restore |
| `govclaim_rag.py` | Offline hybrid retrieval (FTS5/BM25 + lexical) |
| `xlsx_rates.py` | Dependency-free workbook reader (authoritative rates) |
| `resources/` | PDF.js (Apache-2.0), ward workbooks, `rates.json`, knowledge docs |
| `GovClaimStudio.spec`, `build_windows.bat` | Windows packaging |
| `tools/` | Rate generation/verification, release assembly, icon |
| `docs/` | RAG architecture, backup/restore, build & test reports |

## Docs
- `USER_GUIDE.md` — end-user guide (also shipped in the release ZIP)
- `docs/RAG_ARCHITECTURE.md` — Smart Search design & privacy
- `docs/BACKUP_AND_RESTORE.md` — backup/restore operations
- `docs/BUILD_AND_TEST_REPORT.md` — measured sizes and test evidence
