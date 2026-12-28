# GovClaim Studio v2.1.0 — Pharmacy original-sequence merging + sequential serials

Focused correction of the v2.0.0 pharmacy presentation. Nothing outside
the pharmacy merge order / serial numbering changed.

## Root cause

Both merge implementations built the merged list in **first-occurrence
order** (an `order` array) and then immediately destroyed that order with
an alphabetical sort before returning:

- `index.html mergePharmList()` …`.sort((a,b)=>String(a.name).localeCompare(String(b.name)))`
- `billpdf.js groupedMerge()` — same alphabetical sort (fallback path)

Separately, both renderers displayed the **first original source serial**
(`serials[0]`) in the SL. column, so after alphabetical sorting the PDF
showed visible serials jumping around (23, 25, 14, 17, 12, 22, 8, 35…).

## Changes

- **Original source order preserved.** The alphabetical sorts are removed
  from `mergePharmList` (screen/saved/PDF authoritative path) and from
  `groupedMerge` (PDF fallback). A merged entry stays at the position of
  its first occurrence in the hospital bill; quantities and original
  amounts from later duplicates are added there and the later display
  rows disappear. No alphabetical sorting anywhere in the merge paths
  (asserted by tests and by packaged-EXE CI greps).
- **Fresh sequential display serials.** The screen annexure and the PDF
  pharmacy table now number rows 1, 2, 3… in final display order
  (`ri+1` / `idx+1`); numbering naturally continues across PDF pages
  because it is assigned per row of the full list before pagination.
  Original hospital serials remain stored internally on every record
  (`serials[]` / `sources[]`) for audit and traceability.
- Everything else from v2.0.0 is unchanged: identifier preservation
  (serial, Item Code, HSN, PMIS, discount %, qty, rate, amount),
  merged-row retention of all source identifiers, different-HSN guard,
  different-rate separation (in-app flag only), one authoritative merged
  list for screen/saved/reopened/revision/PDF, hospital-format section
  with `IP Pharmacy (999311)` heading, persisted `mergeOn` toggle.
  CGHS portal/calculations, Railway discounts/CC002/CC003/procedure
  rule, DRGU100, Saved Bills/register, lifecycle — untouched.

## Verification

- Python suite **165 OK** (161 prior + 4 new in `tests/test_v210.py`),
  also under full CRLF (Windows checkout) simulation; `parser170_test.js`
  OK; `app.py --selftest` exit 0.
- `tests/pharm200_test.js` now also asserts (2.1.0 checks): merged list
  preserves original source order, KARE JET merged entry sits at index 0
  (its first occurrence, mirroring the mandate example: source
  1:KARE×3, 2:other, 3:KARE×1, 4:other, 5:other → merged 1:KARE×4 …),
  different-rate rows keep source positions, original serials retained
  internally (`1,2,3`).
- Sample PDF regenerated through the real app merge + PDF path
  (`docs/V210_SAMPLE/`, SHA-256 `b1ad06f1…b488`) and text-asserted in
  `tests/test_v210.py`: rows appear in source order with SL. 1–6
  sequential (1 100438 KARE JET … 6 400001 CETIRIZINE), old source
  serial `8 400001` absent, subtotal ₹1,552.45 exact, all PMIS/HSN kept.
- Browser regressions on the real server: uitest190 **29/29**,
  uitest180 **ALL OK (27)**, uitest170 **ALL OK (19)**.
- Fixture reconciliation regenerated in source order:
  `docs/V210_RECONCILIATION_FIXTURE.csv` (merged_group numbering now
  follows display order).

## Required-test status against the actual bill

The uploaded files (`45953.pdf`,
`BPLIP45953_MR._JAYANT_RAO_DEO_BPL-ICR-33164_28-11-2026(2).pdf`) still
did not reach the workspace or the connected Google Drive in this
session (exhaustive filesystem search + Drive name/full-text searches
return nothing; Drive contains only 5 PDFs, none matching). Status per
mandate §8 against the **actual** bill:

1. Original source ordering preserved — implemented; fixture-verified.
   Real-bill run pending file.
2. Duplicates merge at first occurrence — implemented; fixture-verified.
3. No alphabetical sorting — implemented (code + tests + CI greps).
4. Sequential final serials — implemented; fixture-verified in PDF text.
5. Serials continue across pages — by construction (global row index
   assigned before pagination; autoTable only breaks rows across pages).
6–8. Item codes / PMIS / HSN survive — v2.0.0 preservation, fixture +
   store round-trip verified.
9. Same-rate duplicates merge — verified.
10. Different-rate remain separate — verified.
11. No strength/formulation merging — full-name identity (existing tests).
12. Final display = 30 rows — **pending actual file** (fixture: 9→6).
13. All 39 source rows recoverable — `sources[]` + merge-off path;
    pending actual file count.
14. Subtotal ₹22,256.46 before discount — **pending actual file**
    (fixture subtotal exact to the cent).
15. App and PDF identical ordered rows — same authoritative list by
    construction; screen/PDF order now identical.

Also pending the actual original PDF: typography-level reproduction
check against hospital pages 5–7 and the side-by-side
original-vs-generated comparison PDF. `tools/pharmacy_reconcile.py`
runs the identical extraction/merge/reconciliation on the real file the
moment it is present; no code change is expected unless the real
column geometry differs from the parser's documented columns.

**Action needed:** please re-upload `45953.pdf` and the generated
`(2).pdf` so checks 12/14, the page 5–7 layout comparison and the
side-by-side report can be completed against the real bill.

## Release v2.1.0

- Release: https://github.com/v8byvishal/govnew/releases/tag/v2.1.0
- `GovClaim.Studio.exe` — 11,547,562 bytes — SHA-256 `0ed1c1982127ba45d3829210672af0128df497aa5e9b44216bb3f9257427d66a`
- `GovClaim-Studio-2.1.0-windows.zip` — 11,811,065 bytes — SHA-256 `d072f3aec745eba55cfe7d65e5ca24b64edf0f8ede18038d9a23b4fa80335106`
- `SHA256SUMS.txt` — 356 bytes — SHA-256 `1d23fc7953a6a504223dd13c00880d6a685fbc6fb064f7aa5e42b15d10fbeae2`
- Code commit `ae13183`; branch CI `52251733874` success; tag CI `52252157345` success
  (packaged EXE verified: v2.1.0 UI, authoritative merge present, no
  `merge:false`, no alphabetical pharmacy sort in packaged UI/billpdf.js,
  lifecycle smoke checks).
