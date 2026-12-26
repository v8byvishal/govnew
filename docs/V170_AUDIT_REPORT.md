# GovClaim Studio v1.7.0 — Engineering Audit & Improvement Report

Branch: `arena/c71cb9ca-govnew` (PR #1) · Base: v1.6.0 (`50e769f`) · Release: **v1.7.0**

This release is the result of the full 15-phase audit mandate against v1.6.0: source/package
comparison, exhaustive three-workbook catalogue verification, portal-parser root-cause fix,
CGHS ordering/editing verification, catalogue-aware hospital-PDF code extraction, Railway
rule consolidation with source-evidence preservation, CC002/CC003 corrections, pharmacy /
medicine-merge verification, golden-PDF and saved-data lifecycle verification, and a
packaged-Windows-EXE lifecycle check in CI. Working functionality was preserved; every code
change below is a confirmed defect fix with regression tests.

## Phase 1 — Source vs shipped package

- The supplied `GovClaim-Studio-1.6.0-windows.zip` was **not present in the workspace**, so the
  comparison used the published GitHub Release assets (the sandbox cannot reach the
  release-asset CDN; metadata via the GitHub API): `GovClaim.Studio.exe` 11,513,487 bytes and
  the ZIP 11,775,289 bytes — **sizes identical to the v1.6.0 release record**, same tag/assets.
- The v1.6.0 source (and every release since v1.5.0) contains the direct **Load into Bill**
  workflow; the superseded *Portal import preview / Add Rows to Bill* workflow exists nowhere
  in source history for these releases. Conclusion on the reported screenshot: the running
  copy was a stale pre-v1.5.0 EXE/shortcut or a cached browser page — not the v1.6.0 build.
  To make this verifiable in future, the Windows CI now greps the **extracted packaged UI**
  from the built EXE and fails the build unless it contains `APP_VERSION='1.7.0'` and
  `Load into Bill`, and contains neither `Portal import preview`/`Add Rows to Bill` nor the
  removed `Auto 100/50/25%` control.
- The live header now shows the app version (`GovClaim Studio v1.7.0`) so the running build
  can be identified at a glance. No duplicate-server/persistent-data incompatibility was found;
  the on-disk data format is unchanged (see Phase 11).

## Phase 2 — Official catalogue (2,594 codes × 3 ward workbooks)

Independent row-by-row audit (`tools/catalogue_audit.py`, outputs in `docs/V170_AUDIT/`):

| Workbook | SHA-256 | Code rows | Unique | Duplicates | Numeric | Non-numeric text | Unlisted |
|---|---|---|---|---|---|---|---|
| General | matches expected `4b6541d6…` | 2,594 | 2,594 | 0 | 2,416 | 44 | 134 |
| Semi-Private | matches expected `e493be2a…` | 2,594 | 2,594 | 0 | 2,417 | 43 | 134 |
| Private | matches expected `b95e0e48…` | 2,594 | 2,594 | 0 | 2,416 | 44 | 134 |

- Code sets are identical across wards; **0 description mismatches, 0 speciality mismatches**.
- The only cross-ward status mismatch is **OG014** (see below).
- Bundled `resources/rates.json` (2,594 codes) equals the merged workbooks exactly; the
  embedded UI table (2,417 codes) has **0 rate mismatches**; the 177 workbook-only codes
  (US001–US004 + 173 implant `IM*`) are preserved in the catalogue.
- Full per-ward listings: `docs/V170_AUDIT/catalogue_general.csv`,
  `catalogue_semi_private.csv`, `catalogue_private.csv`; machine comparison:
  `code_comparison.json`.
- **OG014 investigation** (`docs/V170_AUDIT/OG014_INVESTIGATION.md`): General cell
  `23512.5.00` and Private cell `25987.5.00` are malformed decimal texts; Semi-Private is the
  plain number 24750.00 (source row 1497 in all three). Preserved verbatim as non-numeric —
  **no automatic repair**. The procedure workbook carries numeric OG014 rates, but it is a
  distinct Railway eligibility source and must not overwrite the official catalogue; any
  correction requires an official-workbook change by the data owner.

## Phase 3 — Procedure workbook (distinct, read-only)

Re-verified byte-for-byte: SHA-256 `f8cb0464…c024f7` (matches the supplied file), Procedures
1,580 + Therapy 46 = **1,626 unique codes, 0 duplicates**, numeric rates in all three ward
columns, Notes sheet unchanged. It remains bundled read-only and is used only by the optional
Railway procedure rule; the original is never modified.

## Phase 4 — CGHS portal parser root fix (critical)

Root cause confirmed in code: a clipboard row carrying the serial in its own cell and the
whole remaining row inside **one combined cell** (only one tab) was passed to the token parser
as multi-word strings, so the row was rejected. The tab branch now flattens cells into the
structural token stream (never assuming one cell = one field); header mapping is used only
for full-width tab rows (≥7 cells). All portal fields, serials and source rows are preserved;
the portal Final Total stays authoritative and is never re-adjusted; catalogue-absent codes
import verbatim (marked for review, nothing fabricated). Direct **Paste → Load into Bill →
Verify → Save** is unchanged — no preview step.

Regression evidence (`tests/parser170_test.js`, also run inside the Python suite):
the 65-row fixture (total ₹6,99,120.00) and 24-row fixture (₹7,27,156.65) rendered as
full-TSV, space-separated, **mixed serial-tab**, serial-joined, and tab-without-header —
**65/65 and 24/24 imported, 0 rejected, codes/serials/order and totals exact in every format**,
plus a 4-letter catalogue code (IMAG01U100), a catalogue-absent code (ZZ999, qty 2 @ 50%
preserved), decimal quantity and serial-joined-to-code rows. Live-page verification in jsdom
(`uitest170`): the same mixed paste loads directly into the bill with no preview modal.

*Caveat carried from v1.5.0:* the fixtures are labelled synthetic reconstructions; the user's
exact 24-row sample files were never found in the workspace/Drive. The parser fix is
format-structural and format-exhaustive, not sample-specific.

## Phase 5 — CGHS ordering & editing

Unchanged and re-verified by the v1.5.0 jsdom harness (`uitest15`, ALL OK on v1.7.0):
CC001 → WC001 → CN002 → adjustment descending (100/50/25/other), stable source order within
groups, repeats stay separate, screen = PDF (same sorter in `billpdf.js`), inline code/qty
edits propagate to amount/total/words/saved bill/revision/PDF with undo, Patient Payable
excluded from totals and PDF.

## Phase 6 — Hospital-PDF code extraction

`extractPackageCodes()` no longer relies on `[A-Z]{2,3}\d{3}`. It now (a) resolves **exact
catalogue keys** (embedded rate table + loaded catalogue), (b) falls back to the exact
catalogue shapes `XX999 / XXX999 / XXXX99(U###)?` (the 2,594 codes contain no other shapes —
so `XYZ9999` is correctly not a code), and (c) re-joins PDF line-break splits (`LB 068`)
**only when the joined form is an exact catalogue key**. Verified: `CGHS-LB068+LB075+LB126-2025`
→ LB068/LB075/LB126; `CGHS-RI066+RI070-2025` → RI066/RI070; descriptive
`… - NS039 (CGHS - PACKAGE)` → NS039 with description kept; 4-letter IMAG01U100/IMCP01
recognised; reference/HSN numbers never mint codes (existing pdf_test cases still pass).

## Phase 7 — Railway rule consolidation + existing-adjustment evidence

- **Removed:** the legacy `Auto 100/50/25%` toggle, its reset-all-factors behaviour
  (`r.fix=false; r.f=1` for every row), the screen catalogue-rate `rule()` assignment, and the
  identical mirror assignment in `billpdf.js`. Stored row factors are now authoritative
  everywhere — a legacy saved bill with `auto:true` renders its stored factors (PDF regression:
  total ₹34,177.50 stored vs ₹48,825.00 old re-ranking; the legacy fixture total changes from
  ₹4,35,125.00 to the stored-factor ₹7,32,800.00, asserted in tests).
- The **only** Railway procedure-adjustment path is the optional, inactive-by-default
  **Apply Procedure 100% / 50% / 25% Rule** (supplied 1,626-code workbook, ward choice,
  distinct-amount tiers with ties shared, repeat quantities aggregated for ranking only,
  full review → confirm → Back/Undo).
- **Source-evidence preservation (new):** because hospital-PDF extraction creates `fix=false`
  rows, the rule now inspects the original source lines for each code — billed amount vs
  rate×qty (ratio 100/50/25%) and source rate vs selected-ward workbook rate (½/¼). A single
  conclusive tier match → **Existing Hospital Adjustment — Preserved** (never re-discounted,
  never stacked); a partial ratio matching no tier (or conflicting evidence) →
  **Existing Adjustment — Needs Review** (never guessed, never applied); combined-code source
  lines are not conclusive per code. Pharmacy/consumables/DRGU100/CNSU100/CC002/CC003 and
  non-workbook codes remain excluded. Verified live in jsdom (NS039 at exactly half the
  workbook rate → Preserved and unchanged after Apply; EP092 at an unmatched 0.8 ratio →
  Needs Review and unchanged). The audit also caught and fixed a tolerance bug (rupee vs
  ratio tolerance) that the first test run exposed.

## Phase 8 — CC002 / CC003

- CC002: Full Day = 24h, Half Day = 12h, explicit hourly quantities used as supplied (never
  re-multiplied), ward rate from the catalogue — `ccConcept` unit checks pass; live-page check
  confirms an explicit 36-hour line stays 36.
- CC003: fixed the aggregation defect — repeated ventilator source lines previously
  accumulated quantity via the shared `add()`. Quantity is now capped at **exactly 1** whenever
  a ventilator charge is present (Full/Half/Per Day), with source references kept internally.
  Verified live (3 adds → one CC003 row, qty 1) and in PDF output (single CC003 line).

## Phase 9 — Railway pharmacy & medicines

Unchanged semantics, re-verified by `uitest12`, `uitest16`, `uitest170` and the PDF suite:
combined Pharmacy+Consumables processing with internal highlighting, exactly one DRGU100 row,
no CNSU100 main row, one continuous PHARMACY BREAKUP, separate pharmacy/consumables discounts
(default 10%/10%, each applied exactly once: DRGU100 = pharmacy gross after pharmacy discount
+ consumables gross after consumables discount), concise `Discount NN% Applied` PDF text under
DRGU100 with no gross/detail leakage, codeless Other Items on the main bill exactly once.
Medicine merge rules unchanged (identical normalized name + same rate auto-merge per setting;
different rates stay separate and flagged in-app only — never `Different Source Rates` in PDF;
manual merge requires explicit confirmation; strengths/forms/brands never fuzzy-merged;
originals and Undo preserved).

## Phase 10 — PDF output

Golden-layout tests all pass (patient block, divider, PACKAGE CODE table, rate/qty/adjustment
alignment, totals, words, credit, signatory, dynamic page numbers; A4 column geometry
asserted in `layoutFor` checks). PDFs contain no browser date/time, app title, localhost,
counters, debug/internal warnings or Patient Payable. PDFs are generated by the bundled engine
directly (no external service); the packaged Windows CI additionally launches the real EXE and
verifies the embedded generator/UI (see Phase 14).

## Phase 11 — Saved bills, revisions, data safety

No storage-format change in v1.7.0: existing Data Folders, saved bills, revisions, recycle
bin, Owner Admin custom codes, backups and migrations remain compatible (store/auth/backup/
migration suites pass within the 128-test Python run). The only persisted-behaviour change is
that the obsolete `auto` flag is now ignored (stored factors rule), which is the safe
interpretation for legacy bills. No patient identifiers were added to logs.

## Phase 12 — UX / lifecycle / performance

English-only UI retained (CI greps the packaged UI for leftover Hinglish strings); sticky
independent Patient Details/main scrolling, live A4 margins and responsive layout unchanged
(`uitest15` sticky checks pass). Startup/shutdown/port-release behaviour is exercised by the
Windows CI smoke lifecycle (heartbeat → graceful `/api/shutdown` → process exit → port free).
No new dependencies were added; no EXE growth from new assets (the same bundled resources).

## Phase 13 — Security

Loopback-only binding, Host/Origin guards, Owner Admin auth, and no-CDN/offline operation are
unchanged and covered by the existing suites. The audit found no new exposure; the parser and
extraction changes are pure client-side functions over user-supplied text.

## Phase 14 — Adversarial verification (executed counts)

| Suite | Result |
|---|---|
| Python unit/integration (`unittest discover`) | **128 tests OK** (was 118 at v1.6.0; +9 audit module, +1 PDF legacy-auto, 2 assertions updated for the mandated auto removal) |
| Parser/extraction node harness (`tests/parser170_test.js`) | 65-row + 24-row × 5 clipboard formats: **all imported, 0 rejected, totals exact**; extraction + CC002/CC003 cases pass |
| PDF generation harness (`tests/pdf_test.js` + `test_pdf_output.py`) | All layouts/totals pass incl. new stored-factor legacy-auto scenario (₹34,177.50) and golden layout |
| Browser harnesses (jsdom, real app server) | `uitest12` Railway ALL OK · `uitest15` CGHS portal ALL OK · `uitest16` proc-rule ALL OK · `uitest170` **19/19 OK** (direct mixed load, extraction, CC003-once, evidence Preserved/Needs Review, no page errors) |
| Catalogue audit (`tools/catalogue_audit.py`) | 2,594×3 verified; hashes match; 0 duplicates/mismatches except documented OG014 |
| Windows CI (packaged EXE) | Build + smoke launch + packaged-UI greps (v1.7.0, Load into Bill present, preview/Auto absent) + heartbeat/shutdown/port-free lifecycle — see release checks |

CI note: the first Windows CI run exposed a Windows-checkout CRLF sensitivity in the new
parser harness (line-anchored regex); fixed by normalising line endings in the harness
(mirroring `pdf_test.js`) and pinning LF via `.gitattributes`. The full suite was then
re-verified against a CRLF-converted checkout (128 OK) before re-release.

Two deliberate test-expectation updates (not weakenings): the legacy-auto assertions in
`test_all.py` were inverted to assert the removal, and the Railway PDF fixture total now
asserts stored factors (₹7,32,800.00) with the old re-ranked total asserted absent.

## Phase 15 — Release

Version bumped to **1.7.0** (`app.py`, `tools/make_release.py`, `build_windows.bat`, workflow
ZIP name + release notes, on-screen header). Data-folder compatibility is preserved (Phase 11);
no migration needed. Artifacts, SHA-256 hashes and CI evidence are recorded below and in the
GitHub Release.

### Release artifacts (v1.7.0)

- `GovClaim.Studio.exe` — 11,513,903 bytes, SHA-256 `4060c16676f286faf4801033977e6d82cb96e2c936c7694d0ef7209b1348ac1f`
- `GovClaim-Studio-1.7.0-windows.zip` — 11,775,523 bytes, SHA-256 `bdd57951a59085f33bc4e7ab7dae02178e6024cd4f411ab90ba8e966ecc60a73`
- GitHub Release: https://github.com/v8byvishal/govnew/releases/tag/v1.7.0

### Known limitations / follow-ups for the data owner

1. **OG014** General/Private rate cells are malformed in the official workbooks; preserved
   verbatim (no invented rate). Correcting them requires an official-workbook fix + rebuild.
2. The exact user-supplied 24-row portal sample and hospital-bill PDFs referenced in earlier
   rounds were not present in the workspace/Drive; parser/extraction fixes were therefore
   verified against format-exhaustive synthetic fixtures and live-page tests rather than those
   exact files. If the originals are supplied, they can be added as fixtures without code change.
3. PDF line-break code splits are re-joined only when the joined token is an exact catalogue
   key; anything else goes to Smart Search / Code Review rather than guessing.
