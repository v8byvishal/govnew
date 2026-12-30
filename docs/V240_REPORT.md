# GovClaim Studio v2.4.0 — Railway Hospital Original Format (dual output)

## What shipped

Railway bills now have **two output formats** behind a visible
**Bill Output Format** selector in the Railway New Bill toolbar
(`GovClaim Standard Format` / `Hospital Original Format`). The
Standard format is byte-for-byte the existing layout and engine.
The Hospital Original Format — Railway only — presents the uploaded
hospital bill as a **fully editable working copy in its original
section structure**, and generates the final PDF rebuilt from that
structured data (never an overlay on the original PDF). CGHS is
completely unaffected: the selector, workspace, renderer routing and
all new bill fields exist only for Railway, and every pre-existing
CGHS path is untouched.

## Phase 1 findings (actual files inspected)

- The only hospital-bill PDF in the repository
  (`BPLIP44061_MR._SANTOSH_KUMAR_SHARMA_33538_05-12-2026.pdf`) is a
  **GovClaim-generated CGHS Final Bill** (metadata Producer
  `CGHS Billing Suite Pro v4.2`), i.e. the golden Standard-layout
  reference — not a raw department-wise hospital bill. All
  `docs/V*_SAMPLE/` PDFs are likewise GovClaim outputs.
- No raw department-wise Railway hospital bill specimen exists in
  the repo, so Hospital-format verification uses the existing
  structured extractor (`parse()`: department sections with
  serial/item code/description/HSN/PMIS/quantity/rate/discount %/
  amount/Patient Payable flag/page references) plus clearly-labelled
  synthetic hospital-structure fixtures. **No real-hospital-PDF
  verification is claimed until a specimen is supplied.**
- The untouched original PDF was already preserved server-side on
  upload (`POST /api/documents/raw` → content-addressed
  `Documents/<sha256>.pdf`); the workspace only edits the structured
  working copy.

## Implementation

- **Shared derivation**: `deriveCodedRows()` reproduces the exact
  upload-time Railway derivation (Room Rent→CC001/WC001, Consultation
  coded rows, combined-code splitting, CC002 Full Day 24h / Half Day
  12h / explicit hours, CC003 exactly once, half-day procedure 0.5,
  hospital-rate mismatch flags). Upload itself is unchanged; the
  hospital workspace re-derives through the same function after every
  edit, so both formats always render the same coded rows.
- **Workspace** (`hospitalWorkspaceHtml`): original section order +
  section navigation; financial summary (original hospital total vs
  revised claim total with difference, pharmacy/consumables gross →
  discounts → single combined DRGU100 net, no CNSU100 main entry,
  Patient Payable held count); per-entry Select → editor (description,
  code(s), quantity, rate, discount %, amount override where
  supported, section, Save/Remove/Restore/Merge/Split/Restore
  Original/View Original Page) shown only on selection; status badges
  with explanations (Original Source Entry, Corrected Entry, Merged
  Entry, Removed Entry, Manually Added Entry, Needs Review);
  section hide/restore; add entry per section; removed entries listed
  and retained; global **Undo Last Hospital Edit**; every change
  audit-logged (`field: from → to`) with original source values kept
  under *Inspect source evidence* (`origSrc`, source line, HSN/PMIS/
  serial/page preserved).
- **Investigation merging**: combined strings are split by the
  existing verified extractor; merging is offered only for identical
  code + source rate + discount + normalized description in the same
  section, kept at the first occurrence with quantities/amounts
  summed exactly and sources stored (`mergedSources`); different
  rates/discounts/descriptions are flagged **Needs Review** and kept
  separate (never averaged/overwritten); Undo Merge restores the
  separate entries. Pharmacy merging is unchanged (existing
  authoritative merge engine drives the PDF in both formats).
- **Hospital PDF** (`billpdf.js createHospitalPdf`, Railway-only):
  hospital header/patient block (Bill No, name, DOA/DOD, date, age/sex,
  IP/BPLIP and UHID when present), original sections with
  Particulars/Code(s)/Qty/Rate/Disc %/Source Amt/Claim Amt and section
  subtotals, manually-added package-code section when applicable,
  Financial Summary with coded/other claim subtotal, pharmacy and
  consumables gross/discount/net lines, single **DRGU100** line,
  explicit reconciliation line if allocation rounding ever differs,
  bordered TOTAL (computed exactly as the Standard engine computes
  it), amount in words, credit/signatory block, the *Edited Working
  Copy* identification note, and standard `Page N of M` footers.
  No signatures, stamps, barcodes or approvals are invented; the
  signatory line defaults exactly as the Standard format does.
- **Parity by construction**: the hospital total is computed with the
  Standard engine's own rules (coded rows + Standard-predicate
  codeless source rows + single combined DRGU100), and per-entry
  claim amounts allocate the stored coded rows back to their source
  entries. Removed/hidden entries are excluded in **both** formats
  (they are edits to the shared working bill, reversible via Restore).
  One legacy behaviour is preserved identically in both formats: a
  code-less CC002/CC003 source line (no extracted code token) is
  billed by the Standard engine both as the derived CC002/CC003 row
  and as a codeless source row; the hospital format mirrors this
  exactly so totals can never diverge by format.
- **Persistence**: `outputFormat` (default `'standard'`) and
  `hospHidden` ride in the bill JSON, which the store already saves
  verbatim per revision; original source PDF (content-addressed),
  structured bill, audits, merged sources, removed rows, discount
  settings and revision history all persist and reopen exactly.
  Hospital undo state is cleared on upload/open/reset.

## Financial reconciliation (sample bill B240, General ward)

| Component | Amount |
|---|---|
| CC001 (ICU room rent derived) 5,400.00 × 2 | ₹10,800.00 |
| CN002 consultation | ₹350.00 |
| LB068+LB075+LB126 (combined string) | ₹810.00 |
| LB002 × 2 (219.00 workbook rate) | ₹438.00 |
| RI066+RI070 (combined string) | ₹7,246.00 |
| CC002 Full Day = 24h × 90.00 | ₹2,160.00 |
| CC003 ventilator (2 source events → once) | ₹2,700.00 |
| Codeless other item | ₹500.00 |
| DRGU100: pharmacy ₹100.00 + consumables ₹100.00, −10% each → net | ₹180.00 |
| **TOTAL (both formats)** | **₹25,184.00** |
| Hospital format with the ₹500.00 entry removed | ₹24,684.00 |

Merge reconciliation (jsdom suite): editing the first LB002 entry to
qty 3 (+₹438.00 → ₹25,622.00), then merging the identical pair keeps
the total at ₹25,622.00 with one entry of qty 4 at the first
occurrence; Undo Merge restores both entries at the same total.

## Investigation-code verification (real extractor, run 2026-12-24)

| Source text | Extracted codes |
|---|---|
| `CGHS-LB068+LB075+LB126-2025 CBC Panel` | LB068, LB075, LB126 (all in catalogue) |
| `CGHS-RI066+RI070-2025 XRAY CHEST` | RI066, RI070 (all in catalogue) |
| `Neuro Surgery NS039 (CGHS - PACKAGE)` | NS039 (in catalogue) |
| `LB002 COMPLETE BLOOD COUNT` | LB002 |
| `HSN 300490 TAB PARACETAMOL PMIS-001` | *(none — HSN/PMIS never mistaken for codes)* |
| `SL 12 Investigation RI034 MRI BRAIN` | RI034 (serial not a code) |

## Database migration report

**None required.** Bill data (including `outputFormat`, `hospHidden`,
per-entry `_uid`/`origSrc`/`audit`/`mergedSources`/`hospRm`) is stored
as verbatim JSON per revision in the existing `claims.data` column;
the original uploaded PDF already lives in the existing
content-addressed `documents` table. Old saved bills reopen with the
default `'standard'` format. Verified by store round-trip tests
(format, hidden sections, audits, merged sources, docId and discount
settings survive save/reopen/revision).

## Verification performed

- Python: **194 tests OK** (182 existing + 12 new v2.4.0: static
  Railway-only guards, Node harness, PDF text parity, store
  round-trip, raw-document preservation).
- Node: `tests/hospital240_test.js` 27/27 (derivation, summary parity
  vs Standard rows-based total incl. codeless CC edge, duplicate
  conflict detection, workspace rendering); existing
  `portal230_test.js`, `parser170_test.js`, `pharm200_test.js`,
  `pdf_test.js` green.
- jsdom interactive (`uitest240`, 27/27): selector present for
  Railway / absent for CGHS, format switch preserves totals (₹25,184
  → edits → ₹25,622 → merge/split unchanged → remove/restore →
  add entry ₹25,822 → hide Radiology ₹18,576 → Undo → Standard and
  Hospital totals identical ₹25,822), save in Hospital format and
  reopen restores format + exact state. Legacy suites re-run green:
  uitest230 24/24, uitest220 20/20, uitest190 29/29, uitest180 27 OK,
  uitest170 19 OK.
- PDF text assertions: both formats TOTAL ₹25,184.00; hospital PDF has
  exactly one DRGU100, no CNSU100, no Patient Payable content;
  removed-entry PDF ₹24,684.00 with the entry absent and an explicit
  excluded-entries reconciliation line. Sample PDFs + page renders in
  `docs/V240_SAMPLE/`.
- CRLF simulation (index/billpdf/app/store converted to CRLF in a
  copy): v2.4.0 + v2.3.0 Python tests and Node harness pass.
- `app.py --selftest` exit 0 (all checks ok).

## Honest limitations

- **No live UI screenshots**: this sandbox's headless Chromium cannot
  launch (missing system library `libnspr4.so`), so browser
  screenshots could not be captured here. Visual evidence provided is
  rendered pages of the actual generated PDFs (`docs/V240_SAMPLE/*_render_p*.png`),
  labelled as such. The interactive behaviour is verified end-to-end
  by the jsdom suite instead.
- **Windows EXE**: built and packaged-UI-grepped by the Windows CI
  job (new greps for the selector, workspace and hospital renderer);
  the EXE itself cannot be executed in this Linux sandbox. A
  hands-on check on Windows is recommended.
- **No raw hospital specimen** was available (see Phase 1): a real
  department-wise Railway hospital PDF should be run through upload →
  Hospital Original Format → Save PDF before relying on extraction
  of an unfamiliar hospital layout. Scanned PDFs without a text layer
  yield no extracted entries (never invented) — correct them via the
  workspace *Add Entry* controls.
- Pre-existing pending items unchanged: pharmacy `45953.pdf`
  verification and the Rashmi Tiwari bill (files still absent).

## Release artefacts

Filled in after the tagged CI build (see commit history / GitHub
release `v2.4.0`): EXE/ZIP sizes and SHA-256 checksums are recorded
in `docs/V240_REPORT.md` appendices below once verified from the
release assets.

### v2.4.0 release artefacts (verified from GitHub)

- Release: https://github.com/v8byvishal/govnew/releases/tag/v2.4.0
- `GovClaim.Studio.exe` — 11,565,715 bytes, SHA-256 `86701a6e124559820651eb0ba23f1af6ca67e7d4cfda12bc14dc2e1379834521`
- `GovClaim-Studio-2.4.0-windows.zip` — 11,832,091 bytes, SHA-256 `97fa5fc9b79387534e797cfaa9bbf9120dc4494fe666d006950e08a2d2984785`
- `SHA256SUMS.txt` — 356 bytes, SHA-256 `9b38ada4852a6bc409f512282389e4dfdc774acedf0406e0fb8789450e289a80`
- Branch CI `52761153959` success; tag CI `52761604651` success (Windows
  build includes the packaged-UI greps for the Bill Output Format
  selector, Hospital Original workspace and `createHospitalPdf`).
  Direct download: https://github.com/v8byvishal/govnew/releases/download/v2.4.0/GovClaim-Studio-2.4.0-windows.zip
