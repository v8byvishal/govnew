# Build & Test Report — GovClaim Studio 1.0.2 (supersedes 1.0.1 below)

> v1.0.1 is a packaging/data-integrity correction only — no workflow or
> calculation changes. Fixes: (1) the three workbooks are now inside the
> distribution ZIP's `GovClaim Studio_Data/RateCatalogues/` (byte-identical,
> SHA-256-verified at assembly) in addition to first-launch seeding, and are
> verified present/readable after first launch and inside backups;
> (2) exact catalogue reconciliation — see `docs/RATE_AUDIT.md`:
> 2,594 data rows/codes per workbook = 2,417 embedded billing codes +
> US001–US004 (Unlisted) + 173 implant `IMP*` codes (130 Unlisted `U100` +
> 43 GST-text rates, preserved verbatim, never converted). The v1.0.0
> catalogue pattern had silently dropped the 173 implant rows from search;
> the original workbooks and the embedded billing table were never altered.

## v1.0.2 — professional bill PDF / print layout (2026-12-25)

Windows CI (branch `arena/c71cb9ca-govnew`): run 51748890442 success — 37 regression
tests (incl. 15 generated-PDF tests: reference bill ₹1,93,361.58 / pharmacy
₹1,11,802.08 / 53 merged entries, plus 2 synthetic bills, all placement modes),
packaged-EXE self-test and smoke launch. Tag build run 51749077251 success.

Measured release assets (GitHub API, verified against SHA256SUMS.txt):

- `GovClaim-Studio-1.0.2-windows.zip` — 11513306 bytes, SHA-256 `231b7e6a65f1c21ccd32a67c42edeaa4c94d532ec60313c02726c1c98c1c985c`
- `GovClaim Studio.exe` (inside ZIP) — 11255730 bytes, SHA-256 `1ab7233ca2d18addbae201c5848a5dda98235e0f27431472a260b9c8e6d59a07`
- Download: https://github.com/v8byvishal/govnew/releases/tag/v1.0.2

PDF/print changes shipped in v1.0.2: direct offline **Save PDF** (Save As dialog,
never the Print dialog; no browser headers/footers or app branding in generated
PDFs); user-selectable pharmacy breakup position (separate page default / after
main bill / immediately after the DRGU100 row) respected by Save PDF and Print;
internal processing counters and Patient Payable excluded from all printed output;
`Package Code | Particulars | Rate (₹) | Qty | Total Amount (₹)` headings with
right-aligned amounts; auto-filename `IP_NAME_BILL_DD-MM-YYYY.pdf`. Billing logic,
Railway 100/50/25% factors and totals are unchanged (verified by the test suite).

## What is verified automatically

### Unit / regression tests (`python -m unittest discover -s tests`)
22 tests, all passing:
- **Rate authority**: the 3 workbooks (2,594 codes incl. row numbers) vs
  the 2,417 rates embedded in `index.html` — every embedded ward rate and
  description identical; workbook-only codes are exactly US001–US004
  (Unlisted) + 173 implant codes; 134 Unlisted in total; 44 text-rate
  cells (incl. OG014's malformed decimals) preserved verbatim.
- **Preserved behaviour invariants** (source-level, exact strings):
  Railway quantity-based 100/50/25% rule (`if i==0:1, i==1:.5, else:.25`
  over rate-descending procedure rows, printed qty = qty × factor);
  deterministic totals from the embedded table; Patient Payable kept
  internal and rendered with the print-hidden class.
- **Store**: revisions never overwrite; legacy `claims.db` migration
  preserves rows/settings; backup → modify → restore round-trip;
  corrupt/tampered/out-of-folder backups rejected.
- **Retrieval**: exact-code and paraphrase catalogue recall (LB001 for
  "urine routine microscopy"), workbook rates verbatim, Unlisted codes
  flagged, every hit `requiresReview` with evidence, current-bill
  document scoping (another docId returns nothing), knowledge hits,
  privacy-clean mappings.

### Packaged-app self-test (`GovClaim Studio.exe --selftest`)
26 end-to-end checks over HTTP against a scratch data folder:
offline serving of the interface and bundled PDF.js worker (no CDN),
settings round-trip, claim save → revision 1 → list → reopen (Patient
Payable preserved internally), catalogue rates from workbooks,
original-PDF storage, document privacy, backup with SHA-256, restore
rolling back post-backup changes, data-folder layout, seeding of the
three ward workbooks under their exact original filenames, readability
of the seeded 2,594-code catalogue, implant/text-rate preservation with
no invented numeric rate, and workbook inclusion inside backups.
Exit code 0 required by `build_windows.bat` and CI.

### JavaScript syntax
`index.html` scripts parse cleanly (Node `vm.Script`).

## Measured sizes (source build, this delivery)
| Item | Size |
|---|---|
| `resources/rates.json` (generated catalogue) | 702 KB |
| PDF.js bundled (`pdf.min.js` + worker) | 1.4 MB |
| RAG index `rag.db` (2,421 codes + help corpus) | 864 KB |
| Fresh claims DB | 49 KB |
| First-run index build | ~0.35 s |
| Catalogue/knowledge query latency | ~10–20 ms each |

## Windows EXE — v1.0.1 (measured from the corrected release)
Rebuilt and re-verified on `windows-latest` after the correction:
22 regression tests → packaged `--selftest` (26 checks) → live smoke
launch (first-run data folder + all three workbooks beside the EXE,
`/api/health` OK) → release assembly with workbooks seeded in the ZIP.

| Artifact | Size | SHA-256 |
|---|---|---|
| `GovClaim Studio.exe` | 11,063,828 bytes (10.6 MiB) | `8b6d5eebf372c98170ace5a5ead3f5fc0973a2e23c83d82b02044588ca1e16f7` |
| `GovClaim-Studio-1.0.1-windows.zip` | 11,322,075 bytes (10.8 MiB) | `9c382317c13067c170d9fa4d3f178aa96ef87d8bdd21043bad4319cd47649698` |

Download: https://github.com/v8byvishal/govnew/releases/download/v1.0.1/GovClaim-Studio-1.0.1-windows.zip
Release page: https://github.com/v8byvishal/govnew/releases/tag/v1.0.1
(The workbooks add ~459 KB vs v1.0.0; both hashes cross-checked against
the release's own `SHA256SUMS.txt`.)

## Windows EXE (measured from the delivered v1.0.0 release)
Built and verified on GitHub Actions `windows-latest` (real Windows
environment): rate verification → 18 regression tests → PyInstaller
one-file build → packaged `--selftest` (21 checks) → live smoke launch
(default data folder created beside the EXE, `/api/health` OK) →
release ZIP assembly. All steps green.

| Artifact | Size | SHA-256 |
|---|---|---|
| `GovClaim Studio.exe` | 11,053,666 bytes (10.5 MiB) | in release `SHA256SUMS.txt` |
| `GovClaim-Studio-1.0.0-windows.zip` | 10,864,260 bytes (10.4 MiB) | `7f2646e6425fea485a475a3a1d24bc61ef2424591dae5118f34c2337f125101f` |

Download: https://github.com/v8byvishal/govnew/releases/download/v1.0.0/GovClaim-Studio-1.0.0-windows.zip
Release page: https://github.com/v8byvishal/govnew/releases/tag/v1.0.0

The Windows CI run caught one real Windows-only bug during development
(SQLite snapshot connections not closed before unlinking the temp DB —
harmless on Linux, fatal on Windows); it is fixed and covered by the
backup/restore regression test.

`build_windows.bat` reproduces the identical build on any Windows PC.

## Manual verification performed during development
- Full HTTP session against the source server (the same code the EXE
  bundles): health, upload simulation, save/reopen, Smart Search
  (catalogue/doc/knowledge/mapping), backup, mutate, restore.
- Legacy-database migration with a fabricated v1 `claims.db`.
- Tamper tests: corrupted ZIP, checksum-mismatched manifest, and
  `../` restore-path escape — all rejected without touching live data.

## Known honest limitations
- The Linux sandbox used for source development has no shared
  `libpython`, so a frozen binary could not be produced there; the
  Windows EXE was instead built and verified in CI on a real Windows
  environment (`windows-latest`), including a live launch smoke test —
  the appropriate environment for this deliverable. `build_windows.bat`
  reproduces the same build on any Windows PC.
- No neural embedding model is bundled (see RAG_ARCHITECTURE.md for the
  measured rationale); retrieval is lexical/hybrid and deterministic.
- PDF text reading relies on the hospital PDF's embedded text layer
  (same as the original app); scanned-image PDFs need the manual
  entry panels, exactly as before.
