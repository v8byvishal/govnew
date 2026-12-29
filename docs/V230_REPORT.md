# GovClaim Studio v2.3.0 — portal code loss, ward detection/switching, Reset Current Bill

CGHS-targeted correction. Railway calculations (pharmacy/consumables
discounts, DRGU100, procedure rule, CC002/CC003), pharmacy handling,
portal ordering, saved-bill/database behaviour and PDF layout are
unchanged.

## Part 1 — OP100R root cause and fix

`parsePortalPaste` validated the code token with the old regex
`^[A-Za-z]{1,4}\d{2,6}(U\d+)?$`, which rejects any code with a letter
suffix that is not `U<digits>` — **OP100R** was silently rejected
("Package Code not found") while IMOP09U100 happened to match.

Fix: the portal Package Code column is authoritative. A token in code
position is accepted when it begins with a letter and contains at
least one digit (`/^[A-Z][A-Z0-9_-]{1,19}$/` + digit), in both the
structured tab-separated path (header-mapped Package Code column,
taken verbatim) and the token-scan path. Pure serials (`1`, `1.`)
have no letter and are still never mistaken for codes; serials glued
with a dot (`2.IMOP09U100`) or without a separator (`1OP100R`) are
split correctly. Codes are never merged or deduplicated, and a code
absent from the catalogue keeps its exact portal rate/qty/adjustment/
amount with blank editable particulars (`portalOrig` snapshot added
at import; `portal.*` remains the untouched source record).

## Part 2 — automatic ward detection

On import, each new row's Procedure Cost is compared (exact code
lookup, Decimal-safe cents) with that code's rates in the three ward
workbooks embedded in the app (`R`, custom codes as fallback).
Documented tolerance: **₹1.00** (workbook rates are sometimes shown
rounded to the nearest rupee; the smallest distinct ward-rate gap in
the workbooks is ₹45, so this cannot conflate wards).

- Unique match(es) for one ward only → that ward is selected
  automatically; the note and the sidebar ("CGHS portal ward") name
  the detected ward and the evidence codes. Detection never alters
  imported portal values.
- Codes voting for different wards → `Mixed Ward Evidence — Review
  Required`; current selection retained.
- Equal rates in all wards, a rate matching no ward, an unlisted
  code, or no evidence → no automatic change; current selection
  retained with an explanatory message.

The detection record (`wardDetection`: status, ward, evidence,
ambiguous, unmatched, batch, timestamp) is saved with the bill.

## Part 3 — manual ward switching reprices portal rows

Previously portal rows pinned `manualRate` and the portal final
amount, so the ward dropdown had no effect on them. Now a manual
ward change (CGHS only) materialises `wardCalc` per portal row:

`rate = selected-ward workbook rate` (or the portal rate when the
code has no numeric workbook rate for that ward, status
**Portal Rate — Catalogue Match Unavailable**);
`packageCost = rate × original portal quantity`;
`finalAmount = packageCost × original adjustment factor`
(integer cents, adjustment applied exactly once, always recomputed
from the originals — never from a previous recalculation).

Screen (`paper()`), the saved bill and the PDF (`billpdf.js`, same
stored `wardCalc` for the bill's ward) therefore always agree on
rate, total and amount-in-words. Rows without `wardCalc` (all
pre-2.3.0 bills) render exactly as before. Per-row audit fields:
original code/rate/qty/package cost/adjustment/total (`portalOrig`),
selected ward, matched workbook rate, recalculated package/final
amounts and manual-override status — all persisted in the existing
bill JSON (no schema change) and restored on reopen. Inline portal
qty corrections after a ward change recalculate from the ward rate
(and undo restores them); changing a portal row's code clears its
`wardCalc`. Note, per the mandate's formula, ward repricing always
uses the **original** portal quantity/adjustment.

## Part 4 — Reset Current Bill

New **Reset Current Bill** button in the New Bill toolbar. It always
confirms first with the mandated text (plus an explicit unsaved-
changes warning when applicable), refuses to run while a save/PDF
export is in progress, and on confirmation clears only the active
scheme's working copy in memory: patient details, uploaded-document
references (`curUpload`, PDF doc, `docId`), extracted items, portal
text/batches and rows, manual rows, pharmacy/consumables working
data, other items, corrections, removed/undo state (`hist`), totals
and warnings. It then shows `New Bill workspace is ready.`

Nothing is deleted from the database or the data folder: saved
bills/revisions, the Excel register, backups, workbooks, custom
codes, settings and owner security are untouched — saving a reset
bill's predecessor remains fully reopenable (verified interactively).
The Railway working copy is not affected by a CGHS reset (and vice
versa).

## Verification (mandate Part 6 → evidence)

Node harness `tests/portal230_test.js` (26 checks, ALL OK):
exact two-row sample in TSV/space/joined/glued forms (OP100R +
IMOP09U100 both present, separate, combined ₹25,690.00); catalogue
present/absent codes (LB012, RI066, IMCP01, IMAG01U100, OP100R,
ZZ999); bare serial rejected; detection — General/Semi-Private/
Private unique, two-code Private, equal-rate ambiguity (LB012),
mixed evidence, unknown OP100R, insufficient evidence, ₹1 tolerance;
manual switching General→Private→Semi→General from originals
(WC001 ₹1,500×2@50% → ₹4,500 → ₹3,000 → ₹1,500), adjustment applied
once, decimal quantity, legacy pre-2.3.0 row repricing, unlisted
codes kept with the exact status string.

Interactive browser harness (jsdom, real server + UI) **uitest230
24/24**: exact-sample import through the paste UI (total ₹25,690;
blank editable particulars), auto-detection to Private with dropdown
sync, mixed-evidence retention, manual ward changes updating screen
total/notes/originals, save at Private + reopen restoring ward and
calculations, Reset cancel (bill unchanged, mandated + unsaved
warnings shown), Reset confirm (fresh workspace message, Railway
working data intact), saved bill still listed and reopenable after
reset.

PDF samples through real `billpdf.js` (`tests/portal230_pdf.js`,
asserted in `tests/test_v230.py`):
`docs/V230_SAMPLE/Portal_Code_Preservation_Sample.pdf` (both codes,
TOTAL 25,690.00, words updated) and
`docs/V230_SAMPLE/Ward_Switching_Sample.pdf` (WC001 Private
4,500.00 @50%, AG001 50,085.00, OP100R kept 15,300.00, TOTAL
69,885.00).

Suites: Python **182 OK** (incl. CRLF/Windows-checkout simulation),
`parser170_test.js` OK, `pharm200_test.js` OK, `pdf_test.js` OK,
`--selftest` exit 0; browser regressions uitest230 24/24, uitest220
20/20, uitest190 29/29, uitest180 ALL OK (27), uitest170 ALL OK (19).
Windows CI additionally verifies the packaged EXE (v2.3.0 UI greps:
Reset Current Bill, ward detection/repricing, portal-rate status)
and runs the lifecycle smoke checks; a hands-on run of the packaged
EXE on Windows for the two-row paste remains the final user-side
confirmation.

## Pending upload note

The screenshots referenced in the mandate did not arrive as files in
the workspace this session, so verification uses the exact figures
stated in the mandate text (OP100R ₹15,300.00; IMOP09U100 ₹10,390.00;
qty 1 @ 100% each) rather than the uploaded screenshot/PDF. The
earlier pharmacy `45953.pdf` comparison likewise remains pending
(files absent).

## Release v2.3.0

- Release: https://github.com/v8byvishal/govnew/releases/tag/v2.3.0
- `GovClaim.Studio.exe` — 11,552,035 bytes — SHA-256 `b0835e7892e1b8ceaee017a031cb2a43a3a75020d596c0907f7a2bef7f711eb3`
- `GovClaim-Studio-2.3.0-windows.zip` — 11,817,354 bytes — SHA-256 `999568b47f28d1952b858248625925fd1d338cf1e1f4b5367be8dd6bd9a49d9c`
- `SHA256SUMS.txt` — 356 bytes — SHA-256 `42d85a5028a9b2e1caeb1f6ff83b69aacbf2e214e44c50da15f04c770cf113fb`
- Code commit `4b69831`; branch CI `52508046769` success; tag CI `52508466452` success
  (packaged EXE verified: v2.3.0 UI with Reset Current Bill, ward
  detection/repricing and portal-rate status; lifecycle smoke checks).
