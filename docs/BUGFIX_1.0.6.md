# GovClaim Studio 1.0.6 — Save PDF `root is not defined` Fix + English UI

Date: 2026-12-24.

## 1. Root cause of `PDF nahi bana: root is not defined`

`billpdf.js` is a UMD module:

```js
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GovClaimPdf = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  ...
  var JsPDF = input.jsPDF || (root.jspdf && root.jspdf.jsPDF) || ...  // BUG
```

The factory function is passed as an **argument** to the IIFE, so it is
created in the outer (global) scope — the wrapper's `root` parameter is
**not** in its scope. Inside the factory, `root` is a free variable.
ReferenceError is only thrown when that expression is actually evaluated:

- Node test harness: always passed `input.jsPDF` explicitly → short-circuit,
  bug invisible. This is why tests passed while the browser failed.
- Browser (packaged EXE): `input.jsPDF` is undefined → evaluates
  `root.jspdf` → `ReferenceError: root is not defined`. Reproduced exactly
  in Node before fixing (same error, same path).

## Fix (no global shim)

jsPDF is now resolved from the actual global object, in order:
explicit `input.jsPDF` → `globalThis.jspdf` (where the bundled UMD build
attaches `window.jspdf` in the browser) → `window.jspdf` → `self.jspdf`.
The UMD wrapper's own `root` parameter (correctly scoped there) is unchanged.

Hardening of the Save PDF handler in `index.html`:

- Font loading is now optional (failure logs a console warning and falls
  back to the built-in PDF font instead of aborting generation).
- Failures log `console.warn('Save PDF failed:', name, message)` — error
  diagnostics only, never patient/bill data — and show the English failure
  note. The success note is only set after the file is actually written
  by `savePdf` (Save As picker / download), so no false success is shown.
- No Print dialog / `window.print()` anywhere (already the case; re-verified).

Regression coverage:

- `tests/pdf_test.js` now generates a PDF through the **browser path**
  (`globalThis.jspdf`, no `input.jsPDF`) and asserts a real `%PDF` output —
  this exact test fails with the old code (`ReferenceError`) and passes now.
- Python tests assert `root.jspdf` is absent and `globalThis.jspdf` present
  in `billpdf.js`, and that the browser-path PDF contains the golden-layout
  bill (PACKAGE CODE table, TOTAL box, RS column, MALIDENS rows).
- Windows CI smoke step now launches the packaged EXE and verifies the
  **served** `billpdf.js`/index contain the fix and English strings.

## 2. English-only interface

All application-authored user-facing text in `index.html` was translated
to professional English (notes, confirms, prompts, buttons, headings,
placeholders, hints — PDF generation/saved/cancelled/failed, backup,
restore, custom codes, owner password, saved bills/recycle bin, search,
manual merge review, reconciliation). Patient names, medicine names,
source descriptions, codes and uploaded-document content are untouched.

A central catalogue now holds the main operational strings and is used by
the handlers:

```js
const UI = { pdfGenerating, pdfSaved, pdfCancelled, pdfFailed, backupCreating,
             backupCreated, restoreCreating, restoreDone };
```
e.g. `UI.pdfFailed = 'PDF generation failed. Please check the application logs.'`

Regression test asserts the catalogue exists and that a list of Hinglish
phrases (`nahi bana`, `ho gaya`, `karein`, `banayein`, `dabayein`,
`Dhundein`, `jodein`, `Padh raha`, `galat hai`, `dobara`, …) does not
reappear in `index.html`.

## 3. Reference bill format

Unchanged from 1.0.5 (measured golden template: 44.2mm top edge, patient
block, both dividers, 6-column PACKAGE CODE table with RS currency column,
bordered TOTAL box, italic words, credit/signature geometry, dynamic
footer; separate PHARMACY/CONSUMABLES breakups; different-rate medicines
separate; no browser/app metadata). The 1.0.5 failure to see it was the
`root` crash above — with Save PDF fixed, the generated file is the
golden-layout bill (browser-path test PDF rendered and inspected).

## Verification (2026-12-24)

- Full suite: **73 tests OK** (incl. browser-path PDF generation).
- `--selftest`: 50 checks OK.
- Live server: served `billpdf.js` has no `root.jspdf` and contains
  `globalThis.jspdf`; served page contains the English PDF-failure message
  and zero Hinglish tokens.
- Packaged Windows EXE: built by CI; smoke-launch now also fetches the
  served assets from the running EXE and asserts the fix + English UI.
  (A scripted mouse click-through of the Save As dialog is not automatable
  in CI; the browser-path generation test exercises the identical JS
  resolution and file-writing code used by the EXE's browser UI.)
- CGHS/Railway calculations, catalogues, saved bills/revisions, data
  folder and RAG unchanged.

## Release

- v1.0.6 published: https://github.com/v8byvishal/govnew/releases/tag/v1.0.6
- EXE: 11,290,946 bytes, SHA-256 `3133193682ddcf8da80854d9ad74fb2dce124868d74d229e4e861213ac131518`
- ZIP: 11,549,928 bytes, SHA-256 `832008f2a10b8f978fe84868359adb4343ace5f012c7aedcab69b506cfb84046`
- Tag CI run 51762168680 and branch CI run 51762164435 both passed,
  including the packaged-EXE smoke launch verifying the served
  billpdf.js (no `root.jspdf`, has `globalThis.jspdf`) and English UI.
- Note: the first v1.0.6 tag build's release step uploaded only the ZIP
  (the EXE file itself was missing from the attach command); fixed in
  the workflow and the release rebuilt (tag force-moved, no code change).
  The golden-layout comparisons from 1.0.5 in
  `docs/visual-regression/` remain valid for 1.0.6 (PDF layout code
  unchanged in this release; only the jsPDF resolution and UI strings
  changed).
