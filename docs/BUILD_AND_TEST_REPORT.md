# Build & Test Report — GovClaim Studio 1.0.0

## What is verified automatically

### Unit / regression tests (`python -m unittest discover -s tests`)
18 tests, all passing at delivery:
- **Rate authority**: the 3 workbooks (2,421 codes incl. row numbers) vs
  the 2,417 rates embedded in `index.html` — every ward rate and
  description identical; only US001–US004 exist solely in the workbooks
  and are Unlisted (`null` rates, never invented).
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
21 end-to-end checks over HTTP against a scratch data folder:
offline serving of the interface and bundled PDF.js worker (no CDN),
settings round-trip, claim save → revision 1 → list → reopen (Patient
Payable preserved internally), catalogue rates from workbooks,
original-PDF storage, document privacy, backup with SHA-256, restore
rolling back post-backup changes, data-folder layout, and seeding of
the three ward workbooks. Exit code 0 required by `build_windows.bat`
and CI.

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

## Windows EXE
Built on GitHub Actions `windows-latest` (see workflow run linked from
the release). `build_windows.bat` runs the same steps locally:
rate verification → tests → PyInstaller one-file build → packaged
`--selftest` → release ZIP with `SHA256SUMS.txt`. The exact EXE/ZIP
sizes and SHA-256 hashes for the delivered build are recorded in the
release's `VERSION.txt`/`SHA256SUMS.txt` and in the CI job summary,
and are quoted in the delivery message — measured from the actual
Windows artifact, not estimated.

## Manual verification performed during development
- Full HTTP session against the source server (the same code the EXE
  bundles): health, upload simulation, save/reopen, Smart Search
  (catalogue/doc/knowledge/mapping), backup, mutate, restore.
- Legacy-database migration with a fabricated v1 `claims.db`.
- Tamper tests: corrupted ZIP, checksum-mismatched manifest, and
  `../` restore-path escape — all rejected without touching live data.

## Known honest limitations
- The sandbox used for source development is Linux without a shared
  `libpython`, so the frozen binary could not be produced there; the
  Windows binary is therefore built and self-tested in CI on a real
  Windows environment (and by `build_windows.bat` on any Windows PC),
  which is the appropriate environment for this deliverable.
- No neural embedding model is bundled (see RAG_ARCHITECTURE.md for the
  measured rationale); retrieval is lexical/hybrid and deterministic.
- PDF text reading relies on the hospital PDF's embedded text layer
  (same as the original app); scanned-image PDFs need the manual
  entry panels, exactly as before.
