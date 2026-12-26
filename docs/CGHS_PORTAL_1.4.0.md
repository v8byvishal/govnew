# GovClaim Studio 1.4.0 — CGHS Portal Import Correction + Sticky Patient Panel

Released 2026-12-26. CGHS-only fix; Railway behaviour is unchanged.

## Defect fixed (reported on 1.3.0)
Pasting portal rows copied from the browser failed for every row:

```
Rejected line 1: Package Code not found — 1. WC001 Medical ₹ 1,500.00 Not Available 7 ₹ 10,500.00 100% ₹ 10,500.00
```
Bill stayed ₹0.00. Root causes in the 1.3.0 parser:
1. Serial check `/^\d+$/` missed `1.`/`1)`, so the dotted serial was taken as the Package Code.
2. Browser copies space the rupee from the amount (`₹ 1,500.00`), breaking right-side token parsing.
3. Code pattern allowed only 1–3 letters, rejecting `DRGU100`/`CNSU100`.
4. Design flaw: codes absent from the workbook were treated as bad rows.

## Parser rewrite (root-cause fix, not a message workaround)
- Serials `1`, `1.`, `1)`, glued `12.CN002` stripped before code extraction; the code is the first package-code token (`WC001`, `DRGU100`, `RP001`, …).
- Lone `₹`/`Rs` glued to the following amount; Indian formatting (`5,96,177.65`) parsed exactly (decimal-safe).
- Tab-separated clipboard and browser-rendered spaced copies both supported; header-driven parsing when headers are present (`No.`/`S. No.`, `Quantity`/`Qty`, `Adj Factor`/`Adjustment Factor`, `Total Amount`/`Final Amount`), structured token fallback otherwise; repeated headers/batches handled.
- Each row stored as a structured source record: `source_serial_number, package_code, package_type, procedure_cost, stratification_cost, quantity, package_cost, adjustment_factor, final_total_amount, source_row_text, catalogue_match_status, source_batch_identifier`.
- A row is rejected **only** when code, quantity, procedure cost or final total is missing/unparseable, with the exact reason. **Catalogue absence is never a rejection**: portal codes not in the workbook import verbatim and are flagged `Portal Source — Catalogue Match Unverified` (no fabricated description/rate; the catalogue is used only for optional description lookup).
- Legacy 1.3.0 saved portal rows (camelCase) still render via back-compatible readers in screen and PDF.

## Workflow / screen
Paste → Parse & Preview (serial, all nine fields, raw source row expandable per row) → review counts (Imported / Unique / Needing review / Rejected) → **Add N Rows to Bill** → verify → Save. Status never claims success before rows are in the bill. Imported amount = portal Final Total Amount exactly (no double adjustment, no workbook substitution); Rate = Procedure Cost; Adjustment Factor shown in its own column; repeated codes stay separate in source order (CC001 ×4, CC011 @50% and @25%).

## Sticky three-area layout
Viewport-height flex column: fixed header; left `#rail`, Patient Details `aside`, and bill `section` each `overflow-y:auto` with `min-height:0` — Patient Details stays visible while the bill scrolls independently; no page-level scrollbar; responsive at smaller window sizes; visual identity preserved.

## Verification (this release)
- Node adversarial suite on the user's exact failing lines (WC001 spaced ₹, CC011 50%/25%, DRGU100, CNSU100, RP001 ₹5,96,177.65, LB042 qty 0.25, glued `12.CN002`) — 8/8 parsed, 0 rejected, batch id stamped; TSV/header regressions pass.
- 65-row sample bill PDF (5 pages): CC001 ×17 @₹37,800, CC011 @50%/@25%, GP009 @25%; grand total ₹6,99,120.00 with matching amount in words — `docs/visual-regression-1.4.0/`.
- jsdom DOM flows: failed-format batch parses 6 imported / 5 unique / 0 rejected, unverified codes flagged-not-rejected, raw source inspectable, snake_case model verified field-by-field, bill total ₹6,59,852.65 = sum of portal finals; sticky layout computed styles (`overflow-y:auto` ×3, header sticky) + independent scrollTop on section vs aside; Railway paper unaffected; legacy saved-bill JSON shape compatible.
- Python suite: 49 tests OK (incl. 65-row + legacy-camelCase PDF tests); `app.py --selftest` OK; packaged EXE CI smoke launched on Windows.
- Note: jsdom has no layout engine, so sticky behaviour is asserted via computed CSS + independent scroll containers in the DOM harness; the packaged EXE is smoke-tested on Windows CI.

## Preservation
Railway combined DRGU100 + adjustable discounts, CC002-hours/CC003-per-event, official workbooks, manual Code+Qty lookup, Custom Codes, Smart Search, Saved Bills/revisions, Pharmacy/Consumables, PDF layout, Owner Admin security, Persistent Data Folder, backup/restore and offline operation are unchanged. v1.2.2 remains the valid Railway release until v1.4.0's EXE is verified in production use.

## Release artifacts
- EXE `GovClaim.Studio.exe`: 11,410,235 bytes, SHA-256 `899f4aabfd8d65d47df2840eecee598abf5b1ba725499f99b2258d606eb8534a`.
- ZIP `GovClaim-Studio-1.4.0-windows.zip`: 11,671,375 bytes, SHA-256 `17ba8036c58b6162a633c93bd897a90498d1c69c2a9ee8802e11d25ab188b3e0`.
- Branch CI `51947271468`, tag CI `51947505022` — success (incl. packaged EXE smoke launch on Windows).
