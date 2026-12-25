# GovClaim Studio 1.0.5 — Visual Regression Report (Golden Reference)

Date: 2026-12-24. Golden reference:
`BPLIP44061_MR._SANTOSH_KUMAR_SHARMA_33538_05-12-2026.pdf` (6 pages,
retrieved from the owner's Drive; the file itself is a patient document
and is **not** committed to this repository — `google_drive/` is gitignored).

## Method

1. Rendered all 6 golden pages and measured the actual PDF geometry with
   PyMuPDF (text span boxes: font/size/position; border rules: filled-rect
   coordinates), instead of relying on description.
2. Rewrote the `billpdf.js` layout template to those measurements
   (previous 1.0.4 layout differed mainly in: no RS currency column,
   12mm top margin vs golden 44.2mm, unboxed TOTAL line, grey header fill,
   DejaVu metrics vs golden Helvetica).
3. Generated a golden-structure test bill (`layout_visual.pdf` in the
   Node harness: same patient block as the reference, 130-row main bill,
   pharmacy + consumables annexures), re-measured it with the same
   instruments, and calibrated constants until positions matched.
4. Composed side-by-side page images (golden | GovClaim) — included in
   this repo under `docs/visual-regression/` and attached to the release.

## Measured golden geometry (mm, A4 portrait 210×297) and match

| Element | Golden | GovClaim 1.0.5 |
|---|---|---|
| Content left/right edges | 12.0 / 199.0 | 12.0 / 199.0 |
| Top edge (title box top; continuation header top) | 43.5 / 44.21 | 43.5 / 44.2 |
| Title | Helvetica-Bold 13.5pt, centred; rule 33.3mm wide at y≈51.7 | identical |
| Patient labels / values | 8.4pt regular x=12.0 & 108.7; 9.0pt bold x=33.9 & 126.5; lines y=52.8/57.9/63.0 | identical (±0.1mm) |
| Divider below patient info | y≈74.0, 0.39mm thick, full width | identical |
| Main table start (page 1) | header top 78.75 | 78.8 |
| Columns (Code/Particular/Rate/Qty/RS/Total) | 25.25 / 85.08 / 25.25 / 14.02 / 8.42 / 28.98 | identical |
| Body font / code & total bold | Helvetica 8.6pt; borders 0.21mm black | identical (Helvetica base-14; DejaVu only if content needs Unicode) |
| Single-line row pitch | 7.4mm (header 6.35mm) | 7.4mm (header ≈6.3mm) |
| Repeated headers | every continuation page, no patient block restart | identical |
| Divider after main bill | y≈+3.2mm after last row, 0.39mm | identical |
| TOTAL box | x=110.81..199, double bottom rule, TOTAL 11pt bold left, amount 12pt bold right | identical |
| Amount in words | Helvetica-Oblique 8.6pt | identical |
| Credit / For: hospital | 8.6pt regular left / 9.4pt bold right, same baseline | identical |
| Signature line + label | line x=139..199 at credit+11mm; label 8pt right under line | identical |
| Footer | 6.6pt at y≈268, right-aligned: `Page N of M - BPL-ICR-33538 - BPLIP 44061` | identical text/position, dynamic per bill |

Intentional differences from golden, per owner instruction:
header 1 reads **PACKAGE CODE** (golden: CGHS CODE); after the signatory
the app appends the separate **PHARMACY BREAKUP** / **CONSUMABLES
BREAKUP** annexures (the golden file contains only the main bill);
different-rate medicines stay separate rows (none occur in golden).

## Comparison images

- `docs/visual-regression/compare_p1.png` — page 1 (title, patient block,
  divider, table start).
- `docs/visual-regression/compare_p2.png` — continued main bill with
  repeated header.
- `docs/visual-regression/compare_total.png` — final main-bill page:
  divider, bordered TOTAL box, words, credit, signature line, footer.

## Verification

- Full suite: **71 tests OK** (incl. golden-structure PDF tests: headings,
  RS column on every row, dynamic footer on every page, MALIDENS separate
  rows, no ₹/labels/browser artifacts). Built-in `--selftest` 50 checks OK.
- Live server smoke: served UI has Save PDF only (no Print button, no
  `window.print`), `billpdf.js` 200.
- CGHS/Railway calculations, catalogues, Saved Bills/revisions, Custom
  Codes, Owner Admin security, data folder and RAG unchanged. The PDF
  settings panel still controls paper/orientation/font size/breakup
  position; margins now follow the golden template.

## Published 1.0.5 release (measured)

- ZIP `GovClaim-Studio-1.0.5-windows.zip`: 11,551,815 bytes,
  SHA-256 `b12033091ddcc1be34ae549c5d6f17b312926b5f50979724be59fdd6f48bb696`
- EXE inside ZIP: 11,291,886 bytes,
  SHA-256 `785d0cccfce5e75f2c98d0a9723ba18de25e9397ac324aff7268050ad5486d47`
- Download: https://github.com/v8byvishal/govnew/releases/tag/v1.0.5
- CI: branch run 51755036027 success; tag run 51755191168 success
  (71 regression tests, PyInstaller build, packaged selftest, smoke launch).
- Comparison assets: `compare_p1.png`, `compare_p2.png`,
  `compare_total.png` and the generated
  `GovClaim-Studio-visual-regression-bill-1.0.5.pdf` are in
  `docs/visual-regression/` in this repo (release-asset upload host was
  unreachable from the build sandbox; the same files are attached to
  PR #1 discussion links in the repo).
