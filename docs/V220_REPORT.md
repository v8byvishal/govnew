# GovClaim Studio v2.2.0 — CGHS items without package code: full management

Exclusively CGHS. Railway processing (Other Items, DRGU100, pharmacy/
consumables, discounts, procedure rule, CC002/CC003), CGHS portal
import/calculations/code ordering, pharmacy handling, Saved Bills and
the database are untouched.

## Problem

Codeless extracted items were listed read-only (“Items without CGHS
code: N lines”) with no way to add, edit, remove or place them.

## What was built

A compact **Items without CGHS Code** panel (CGHS only, below the bill
preview; not a sidebar table) over the same item set the Other Items
annexure already used (`!code && !isAn && dept != 'Room Rent'`):

- **+ Add Other Item** — Particular/Description, Rate (₹), Quantity,
  live auto-calculated Amount, Source/Remarks. Package Code stays
  blank; nothing is invented or auto-assigned.
- **Edit** per item — description, rate, quantity, source/remarks with
  immediate decimal-safe amount recalculation. The original extracted
  values are snapshotted on first edit (`orig`) and shown preserved
  under the item (bill revision history also retains them).
  An optional *Verified Package Code* field accepts a code **only** if
  it exists in the official/custom catalogue; anything else is refused
  with a note and the item keeps its blank code. On acceptance the item
  converts to a normal coded main-bill row (via the standard `add()`).
- **Remove** with confirmation; **Undo Remove** restores. Removed items
  are excluded from totals and every PDF; the source record is retained
  in the saved bill.
- **Placement per item** (“Show in”):
  - *Other Items section* (default — pre-2.2.0 behaviour preserved):
    separate OTHER ITEMS annexure subtotal, never added to main total.
  - *Include in Main Bill*: a linked blank-code `rows[]` entry
    (`codeless:1`, stable `oid`, manualRate + descOverride) shows the
    real description/rate/quantity in the main bill and is counted
    exactly once in the total and amount-in-words. Editing qty/rate in
    the main table syncs back to the item (`syncFromRow`); panel edits
    sync to the row (`syncCodelessRows`, also re-run on reopen).
  - *Exclude from Final Claim*: retained internally only.
  Placement status is visible as a badge on each panel row.
- **PDF** (`billpdf.js`): the `otherItems` filter excludes
  `rm`/main/exclude items **for CGHS only** (`scheme === 'Railway' ||`
  guard — Railway blank-code main-row behaviour byte-identical).
  Codeless main rows render with blank Package Code, the item's own
  description/rate/qty via the existing manualRate/descOverride path.
- **Persistence**: all fields (`place`, `rm`, `note`, `orig`, `oid`,
  `added`) ride in the existing bill JSON — no schema change. Save/
  reopen/revision restore the exact state (verified end-to-end).

## Verification (mandate §10 → evidence)

1. Add codeless item — jsdom uitest220 (live amount 241.00 for
   120.50 × 2; blank code; default Other placement). ✔
2–5. Edit description/rate/quantity; live recalc (400 × 2 = 800.00);
   `orig` preserved. ✔
6–7. Remove (confirmation) + Undo Remove. ✔
8. Move to Main Bill — total 4,057.50 → 4,857.50 (+800) with exactly
   one blank-code row; move back restores 4,057.50. ✔
9. Exclude — status shown, total unchanged, item absent from PDF. ✔
10. Save + reopen — byte-identical items/rows/total (jsdom), plus
    Python store round-trip + revision-2 preservation. ✔
11–13. PDF variants via real `billpdf.js`
    (`tests/other_items_pdf.js`, text-asserted in
    `tests/test_cghs_other.py`): default TOTAL **4,057.50** +
    OTHER ITEMS subtotal **1,150.00** (Emergency Consultation 350.00 +
    Daycare Charges 800.00, separate); main-placement TOTAL
    **4,407.50** with updated amount-in-words and the item occurring
    **exactly once**; exclude/remove variants omit the item. ✔
14. Source records recoverable — `rm`/`exclude` items remain in the
    saved bill JSON with `orig` snapshots; Undo restores. ✔
15. Railway untouched — jsdom check (no panel under Railway; legacy
    annex table intact) + scheme-guarded PDF filter + full legacy
    suites green. ✔

Suites: Python **173 OK** (incl. CRLF/Windows-checkout simulation),
`parser170_test.js` OK, `pharm200_test.js` OK, `--selftest` exit 0;
browser: uitest220 **20/20**, uitest190 **29/29**, uitest180 **ALL OK
(27)**, uitest170 **ALL OK (19)**. Sample:
`docs/V220_SAMPLE/Other_Items_Sample.pdf`
(SHA-256 `b6f94e60…95af`).

## Pending: real-bill regression

The uploaded screenshot and `BPLEP15581_MRS._RASHMI_TIWARI_BPL-ECR-157_01-12-2026.pdf`
did not arrive in the workspace/Drive this session, so the §6 figures
are fixture-verified from the mandate's stated amounts (350.00 +
800.00; main 4,057.50) rather than extracted from the real PDF.
Re-upload the bill and the same panel/PDF checks run unchanged against
the extracted rows; the department names of the two items in the real
bill may differ from the fixture's, which does not affect behaviour
(any non-annex department is handled) but should be eyeballed once.

## Release v2.2.0

- Release: https://github.com/v8byvishal/govnew/releases/tag/v2.2.0
- `GovClaim.Studio.exe` — 11,549,657 bytes — SHA-256 `bf5eece5c033b13e08eb75ab7ad1e60cbd68716eaa8ab49ffecdfca188ea1a6a`
- `GovClaim-Studio-2.2.0-windows.zip` — 11,814,288 bytes — SHA-256 `974c7701b29903e10f471d9c0149fafabd12ca1db73ee9c7ad59bb10219d419c`
- `SHA256SUMS.txt` — 356 bytes — SHA-256 `80a0172ffc55a4e7c7988fb0ba3b493f576917ccae10d519c031f69d179d04dc`
- Code commit `0490cc7`; branch CI `52265812203` success; tag CI `52266303253` success
  (packaged EXE verified: v2.2.0 UI with codeless panel + Add Other Item,
  lifecycle smoke checks).
