# GovClaim Studio 1.6.0 — Optional Railway Procedure 100/50/25 Rule (supplied workbook)

Released 2026-12-26. Railway-only; CGHS unchanged. Inactive by default; runs only on explicit click + confirm.

## Workbook integration report
- Source: `CGHS_Procedure_Codes_Gen_Semi_Private.xlsx`, downloaded from the user's Google Drive (file id `1kNYwxOI2yc_wMwJ-lPLjHM91EddhIWyK`, 100,173 bytes).
- **SHA-256 verified: `f8cb046429b5aea0cd81b658d576844295b816c79ba47879bf87b8aea0c024f7`** — matches the supplied checksum exactly.
- Located at `resources/CGHS_Procedure_Codes_Gen_Semi_Private.xlsx`, bundled read-only inside the EXE (PyInstaller datas) and read at runtime by a stdlib-only parser in `app.py` (`load_proc_workbook`, served at `GET /api/proc-codes`). The workbook is never modified and is not exposed as an editable catalogue.
- Sheets: `Procedures` (title row + header `S.No. | CGHS Code | Procedure Name | Speciality | General Ward (₹) | Semi-Private Ward (₹) | Private Ward (₹) | Remarks`), `Therapy` (same layout), `Notes`.
- Counts verified by the application's own loader: **Procedures 1,580 · Therapy 46 · total unique 1,626 · duplicates 0 · overlap between sheets 0**. All 1,626×3 ward rates are numeric and > 0 in this workbook (loader still maps blank/text rates to review).
- Notes sheet (bundled verbatim): Procedures = surgery/procedures incl. PICC/intubation; Therapy = chemo/radiotherapy/physio etc.; **not included («Shamil nahi»)**: Consultation, Lab, Radiology and other investigations, Implants, device-cost codes (CP023–CP025, OP077), Blood components, Ward/ICU/Ventilator charges, Health check-up, Unlisted codes. Source files listed: the three official CGHS ward workbooks.

## Code eligibility report (exact normalized matching; workbook membership only)
- Eligible (in workbook): **CC011, EP092, NS039** verified present with rates CC011 ₹4,500/4,500/4,500; EP092 ₹12,060/12,060/12,060; NS039 ₹36,765/38,700/40,635 (General/Semi-Private/Private).
- Not eligible (absent, verified): CC001, WC001, CN002, CC002, CC003, LB068, LB075, LB126, RI066, RI070, CP023, CP024, CP025, OP077, DRGU100, CNSU100. These keep their original treatment; CC002/CC003 are additionally hard-excluded in code.
- Existing hospital adjustments: rows carrying an explicit factor (`fix`) are **Preserved** (100/50/25 kept exactly, shown in the Existing % column, never reassigned); a `fix` factor outside {100, 50, 25} is **Needs Review** and untouched. Workbook rate missing/non-numeric for the selected ward → **Needs Review**, nothing invented.
- Pharmacy/Consumables/DRGU100/CNSU100 are structurally excluded (not workbook codes; pharmacy lives in items, not priced rows here) and the adjustable pharmacy discounts are untouched.

## Rule behaviour
Preview aggregates quantity per distinct eligible code over its unadjusted rows only, Priority Amount = selected-ward workbook rate × aggregated qty, ranks distinct amounts descending (equal amounts share a tier): highest 100%, next 50%, remaining 25%. Apply sets that single factor (`fix=true`) on the code's unadjusted rows — repeated rows stay separate with one consistent factor; no second deduction is layered on. Cancel changes nothing; **Back (↶)** undoes an apply via the existing history snapshot. Ward defaults to the bill's selected ward; the preview selector offers exactly General / Semi-Private / Private.

## Three-ward test report
- Loader: all three columns read for all 1,626 codes (spot-checked above); Excel header text decides column mapping (order-independent).
- DOM flow at Semi-Private: AG001 ₹47,700×1 → 100%, NS039 ₹38,700×1 → 50%, CC011 ₹4,500×agg2 → 25% (both rows), EP092 preserved 50%, CC001/LB068 not-in-workbook, CC002 excluded.
- Ward switch Semi→General in the preview recomputes NS039 to ₹36,765 (tiers unchanged for that bill).
- Before/after sample bills (`docs/visual-regression-1.6.0/`): before total ₹1,46,880.00 → after ₹1,20,780.00 (NS039 ₹19,350.00 at 50%; EP092 ₹6,030.00 preserved in both; amount-in-words matches).

## Regression results
- Python: **118 tests OK** (new `tests/test_proc_workbook.py` 8 tests incl. SHA-256/counts/membership; before/after PDF test in `test_pdf_output.py`).
- DOM: new 24-check flow ALL OK; legacy Railway harness ALL OK; CGHS portal harness ALL OK; CGHS shows no procedure-rule button and its rows are untouched.
- Packaged EXE: Windows CI smoke launch (tag CI) — the workbook is bundled via PyInstaller datas (`resources/CGHS_Procedure_Codes_Gen_Semi_Private.xlsx`).

## Release artifacts
- EXE `GovClaim.Studio.exe`: 11,513,487 bytes, SHA-256 `2ed1caf2633881d2571d5639b3e48e2ae04feee82d0167fbce26e7e015e48b70`.
- ZIP `GovClaim-Studio-1.6.0-windows.zip`: 11,775,289 bytes, SHA-256 `7bdfd64f79712028599310fa1740fe02d69058f8c29155488dd022109f1571fe`.
- Branch CI `51952588225`, tag CI `51952806266` — success (incl. packaged EXE smoke launch on Windows).
