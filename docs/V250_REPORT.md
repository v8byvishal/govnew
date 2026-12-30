# GovClaim Studio v2.5.0 — Railway Hospital Original Format: document-first editor

**Supersedes the v2.4.0 section-grid hospital editor.** The Hospital
Original Format is no longer a set of editable tables: the uploaded
hospital bill opens as one editable hospital-style document (patient
header, original sections in original order, original
Particulars/Code/Qty/Rate/Disc/Amount columns, section totals, single
DRGU100 line, bill TOTAL, amount in words, signatory line). The
untouched original hospital PDF is preserved separately
(content-addressed) and never modified; the editable document is a
working copy rebuilt from the extracted structured data.

## What changed (Railway only — CGHS completely unchanged)

- **Document-first workspace** (`hospitalWorkspaceHtml` rewritten):
  one paper-like document. No section navigation, no per-row Select
  buttons, no status badges, no Source Amount / Claim Amount columns,
  no "Original Source Entry" panels, no permanently visible
  reconciliation grid. Patient Payable is absent from the editable
  bill, the totals and the final PDF.
- **Click an entry in place** → small contextual editor at that
  position: Description, Package Code (Item Code for
  pharmacy/consumables), Quantity, **Save Correction**, **Cancel**,
  **Undo**, Remove Entry, Undo Merge (when merged), View Original
  Page, and a collapsed *Original* source line. Corrected values stay
  at the same document position.
- **Simple toolbar**: Undo, Redo, Merge Selected, + Add Code / Qty,
  Save, Save PDF.
- **Ask-before-merge**: duplicates are never auto-merged. The
  document shows *“Duplicate entries detected. Would you like to
  merge them?”* with affected entries, quantities and source amounts
  and **Merge Selected Entries / Keep Separate / Cancel**.
  Investigations are offered only for the exact same verified code
  with the same source rate, discount and description; conflicting
  entries are flagged and kept separate. Pharmacy/consumables merge
  only for the same full identity (name/strength/formulation/brand)
  at the same source rate — different rates stay separate, no fuzzy
  matching. Confirmed merges land at the first occurrence with exact
  combined quantities/amounts; code/HSN/PMIS and every source record
  are preserved; Undo Merge restores the separate entries.
- **+ Add Code / Qty**: small inline form (Package Code, Quantity,
  Section). Uses the selected-ward corrigendum rate and official
  description; inserts visibly into the chosen section and updates
  totals. Unknown codes warn clearly — no rate is invented — with
  Smart Search available. Undo removes an added entry.
- **Hospital PDF restyled** (`createHospitalPdf`): hospital
  presentation — Particulars / Code / Qty / Rate / Disc % / Amount,
  Section Total rows, discount + single DRGU100 closing lines, TOTAL
  box, words, signatory. The SOURCE AMT / CLAIM AMT technical columns
  and the FINANCIAL SUMMARY grid are gone; confirmed merges only (no
  automatic pharmacy grouping); removed entries and Patient Payable
  absent. Regenerated from corrected structured data — no PDF
  overlay, no invented signatures/stamps/approvals.

## Engine parity (unchanged)

Both Railway formats run the identical derivation
(`deriveCodedRows`) and totals: combined Pharmacy+Consumables
DRGU100 (no CNSU100 main entry), adjustable discounts applied once
each, CC002 Full Day 24h / Half Day 12h, CC003 exactly once, optional
1,626-code 100/50/25 procedure rule with factors preserved across
hospital re-derivation, half-day procedures, codeless Other Items,
Patient Payable excluded. Switching format never changes a total;
the format choice is saved with the bill and restored on reopen
(never auto-converted). Standard and Hospital remain separate choices.

## Verification (all run on this commit)

- Python suite: **197 tests OK** (incl. new `tests/test_v250.py`:
  static guards for the document-first surface and PDF presentation,
  Node harness, PDF text parity, store round-trip preserving
  `outputFormat`/`hospHidden`/`hospKeepSeparate`/audits/merged
  sources/docId, content-addressed original preservation).
- Node harness `tests/hospital250_test.js`: **41/41 checks** —
  derivation (CC002 24, CC003 once, half-day 0.5, combined codes),
  Standard==Hospital totals, DRGU100 net ₹225.00 on the fixture,
  prompt groups (conflict flagged, identical pair offered, same-rate
  pharmacy offered, different-rate pharmacy never grouped),
  confirmed merge at first occurrence with exact total + Undo Merge,
  Keep Separate suppression, catalogue lookup incl. unknown code,
  workspace document structure with no technical columns.
- jsdom `uitest250`: **35/35 checks** — click-in-place editor, inline
  qty correction ₹25,184.00 → ₹25,622.00 (+2 × LB002 ₹219) with audit,
  ask-before-merge → Merge Selected Entries at first occurrence
  (qty 4, total unchanged), Undo Merge, Keep Separate suppresses and
  Merge Selected reopens, Cancel hides without merging, Remove
  (−₹500.00) + toolbar Undo, + Add Code / Qty (LB068 ×2 at ward rate
  ₹225 into Laboratory, undo removes), unknown code warning with no
  invented rate, format switches keep totals identical, Save +
  reopen restores Hospital format with Keep Separate state.
- Legacy jsdom regression: uitest230 **24/24**, uitest220 **20/20**,
  uitest190 **29/29**, uitest180 **27 OK**, uitest170 **19 OK**.
- Node legacy harnesses: portal230, parser170, pharm200, pdf_test —
  all OK. `app.py --selftest` OK. CRLF simulation of index.html /
  billpdf.js parses cleanly.
- PDF samples (`tests/hospital250_pdf.js` → `docs/V250_SAMPLE/`):
  Standard **₹25,184.00** == Hospital **₹25,184.00** == Merged
  **₹25,184.00** (LB002 shown once, qty combined); Removed-entry
  sample **₹24,684.00** (exactly −₹500.00). Hospital PDF: sections in
  order with Section Totals, DRGU100 exactly once, no CNSU100, no
  Patient Payable, no SOURCE AMT / FINANCIAL SUMMARY. Page renders
  included (`*_render_p*.png`, plus `Before_V240_*` for comparison);
  the v2.5.0 hospital PDF is 2 pages vs 3 for the v2.4.0 technical
  presentation on identical data.

Sample SHA-256 (as committed):

- `Railway_Standard_Format_Sample.pdf` — `8329f7ce05becceb23a813a0b8bc02be3f5295b641c4252dc262e968d180320a`
- `Railway_Hospital_Original_Format_Sample.pdf` — `c21f9c46d0576071e8d5e1a748c24f3d8182bcf4f0b6b24f854e4c6cf5475fed`
- `Railway_Hospital_Removed_Entry_Sample.pdf` — `b6c0bbe257658dc082b02b04989b8fde106a5597929f9ff5e7953ec8f0c38e15`
- `Railway_Hospital_Merged_Entries_Sample.pdf` — `e434dc07d2fbeb49f15ad9e6653f3aff3c37ad326c936b75cdec64475064bb1a`

## Financial reconciliation (fixture bill B250)

Coded claim ₹24,504.00 (CC001 ₹10,800.00 + CN002 ₹350.00 +
LB068/LB075/LB126 ₹810.00 + LB002 ₹438.00 + RI066/RI070 ₹7,246.00 +
CC002 ₹2,160.00 + CC003 ₹2,700.00) + codeless Other Items ₹500.00 +
DRGU100 net ₹180.00 = ₹25,184.00 in both formats; pharmacy gross
₹100.00 + consumables gross ₹100.00 less 10% each → DRGU100 net
₹180.00 (single line, no CNSU100). Confirmed merge of the duplicate
LB002 pair: combined qty 2 amount ₹438.00 at first occurrence, bill
total unchanged ₹25,184.00. Removed MISC entry: −₹500.00 exactly.
Patient Payable (₹999.00 fixture entry) excluded from both formats'
hospital outputs and from the PDF.

## Honest limitations

- No raw department-wise Railway hospital PDF specimen exists in
  this repository (only GovClaim-generated outputs), so the document
  preserves the extracted hospital structure (sections, order,
  columns, patient header, totals presentation) rather than a
  pixel-perfect facsimile of a specific hospital's printed layout.
- The three screenshots referenced in the replacement mandate and
  the previously noted files (`45953.pdf`, Rashmi Tiwari bill) were
  not present in the workspace; the replacement was implemented from
  the written specification against the existing extraction engine.
- Headless-browser UI screenshots are unavailable in the sandbox
  (no Chromium system libraries); interactive verification is via
  jsdom (35/35) plus rendered PDF pages. The packaged Windows EXE is
  verified by CI content checks (v2.5.0 UI strings, document-first
  workspace, hospital renderer) as in prior releases.

## Release assets (v2.5.0, tag CI 52765899341 success)

Direct download: https://github.com/v8byvishal/govnew/releases/tag/v2.5.0

- `GovClaim Studio.exe` — 11,567,471 bytes, SHA-256 `f73fb4274e5f2ece70f6b0944e0660563dae204f5e6bc96ec4cf55b674b4aab2`
- `GovClaim-Studio-2.5.0-windows.zip` — 11,834,271 bytes, SHA-256 `51e5944338fd5269fa885ff5227623a85f955fe2b5f7cc1cfc47e0d96b70aacd`
- `SHA256SUMS.txt` — 356 bytes (in the release assets; verify downloads against it)

Code commit `59128bd` (tag `v2.5.0`); branch CI 52765892351 and tag
CI 52765899341 both succeeded, including packaged-EXE content
verification (v2.5.0 UI strings, document-first workspace, hospital
renderer), EXE self-test and smoke launch.
