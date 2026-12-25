# GovClaim Studio 1.0.4 — Final PDF Layout Correction Report

Date: 2026-12-24. Corrects the generated-bill layout to the hospital
reference format (`BPLIP44061_MR._SANTOSH_KUMAR_SHARMA_33538_05-12-2026.pdf`,
6 pages, inspected by the owner) and to the owner's explicit layout rules.

Note: the reference PDF was not reachable inside the sandbox (searched the
workspace and the connected Google Drive — it is not present there), so the
layout was implemented exactly to the owner's enumerated structural spec
and verified by rendering every generated test page. If the file is later
attached, a page-by-page diff can be run against it.

## Layout (all in the bundled PDF generator, `billpdf.js`)

1. Centered `Final - Bill`; Bill No/Date, Patient Name/Age-Sex and DOA/DOD
   in one balanced info block.
2. **First horizontal divider immediately below the patient info**; the
   complete main bill table directly underneath. Headings:
   `Package Code | Particulars | Rate (₹) | Qty | Total Amount (₹)`,
   repeated on every following page.
3. **Second divider immediately after the main bill**, then clear total,
   Amount in Words, Credit details + hospital name, and Authorised
   Signatory with a signature line.
4. After the main bill: separate **PHARMACY BREAKUP** and
   **CONSUMABLES BREAKUP** sections, each with its own heading/table.
   DRGU100/CNSU100 summary rows stay linked; annexure totals are never
   added a second time. Breakup position stays user-selectable
   (separate page default / after main bill / after DRGU100 row).
5. Black typography, grey header row, A4 portrait, balanced margins,
   right-aligned money, no overlapping rows, no blank pages.
6. Custom footer on every page, generated from the actual bill:
   `Page 1 of 3 - BPL-ICR-33538 - BPLIP 44061` (numeric bill numbers get
   the `<IP-prefix>-ICR-` form automatically; identifiers are never
   hardcoded).

## Different-rate medicines (supersedes the 1.0.3 merge report)

- Same normalized name + **different** source rates: entries stay
  **separate by default**, on screen and in the PDF, with original
  rates/qtys/amounts (e.g. MALIDENS I.V. 100ML ₹780.80×9 and ₹819.84×6
  as two rows).
- The on-screen annexure shows a review note with **Merge Manually** /
  **Keep Separate**; manual merge requires an explicit confirmation
  showing every source row and the weighted result, and is recorded in
  the bill (`manualMerges`) so it survives save/reopen/revision.
- **No internal labels in the PDF**: no `Different Source Rates`, no
  amber warning rows, no custom/unverified badges, no line counters.
  Merging (manual or same-rate) never changes any total.

## Headers/footers and the Print button

- The **Print / PDF button and `window.print()` path are removed** from
  the UI; **Save PDF** is the only output action. It generates the PDF
  in the bundled jsPDF generator and opens the system Save As dialog
  (`showSaveFilePicker`, fallback: browser download), then reports the
  saved filename/location. No browser Print dialog is ever opened.
- Because the file is written by the generator — not by browser
  printing — PDFs cannot contain browser date/time, page title,
  `127.0.0.1:<port>`, app branding or debug metadata. Document
  properties are also cleared. Tests assert absence of all of these in
  every generated fixture PDF.
- Filename pattern preserved and verified exactly:
  `BPLIP44061_MR._SANTOSH_KUMAR_SHARMA_33538_05-12-2026.pdf`
  (components from the actual bill, Windows-invalid characters removed).

## Verification (2026-12-24)

- Full suite: **70 tests OK** (PDF output tests generate real PDFs via
  Node and assert on extracted text: layout order, dynamic footer on
  every page, separate MALIDENS rows, no label/browser artifacts, no
  Patient Payable/counters, totals unchanged in every merge mode).
- Every generated test page was rendered to an image and inspected
  (reference-bill fixture 3 pages, merge fixture 2 pages, manual-merge
  variant, small 1-page bill).
- CGHS/Railway calculations, catalogues, Saved Bills, revisions,
  Custom Codes, Owner Admin security, data folder and offline RAG are
  unchanged; v1.0.x data needs no migration for this release.

## Published 1.0.4 release (measured)

- ZIP `GovClaim-Studio-1.0.4-windows.zip`: 11,551,229 bytes,
  SHA-256 `41ed0df51a8b26746f5232f21c0f80722948deffc6d991eb7fd3378072743f79`
- EXE inside ZIP: 11,291,617 bytes,
  SHA-256 `a249df9c084f6f03ba691567dcac8916281698f50138f2f15059ca0897b72559`
- Download: https://github.com/v8byvishal/govnew/releases/tag/v1.0.4
- CI: branch run 51753384635 success; tag run 51753560830 success
  (70 regression tests, PyInstaller build, packaged selftest, smoke launch).
