# GovClaim Studio 1.2.0 — Railway Billing Intelligence

Date: 2026-12-24. Targeted Railway enhancement; CGHS calculations,
layout, workbooks, saved bills and security untouched.

## 1. Unified Pharmacy + Consumables processing

Upload already parsed both categories from one bill; 1.2.0 makes the
unified handling explicit and safe:

- Every source item keeps its original name, rate, quantity, amount,
  department and source document (`src` line + page recorded at parse).
- The **Pharmacy & Consumables** section lists all entries with badges
  (`Pharmacy` / amber `Consumable`) and an All/Pharmacy/Consumables
  filter. Badges are internal only — never printed.
- Manual missing-item adds are duplicate-guarded (same department +
  name + quantity + rate → refused with an explanation), and
  re-uploading the same document replaces bill state instead of
  appending, so document processing can never double-add.
- Accounting stays separate: DRGU100 (pharmacy, Railway-net) and
  CNSU100 (consumables, full) with separate annexures; annexure amounts
  are never re-added to the main total.

## 2. Railway Pharmacy exactly-10% discount

Integer-cent arithmetic (half-up to the nearest cent), derived from the
original pharmacy source items on every render — never stored, so
save/reopen/revise can never apply it twice:

- Gross = Σ pharmacy item amounts (cents)
- Discount = floor(gross/10 + 0.5) cents (10%, half-up)
- DRGU100 (Railway) = Gross − Discount; CNSU100 unchanged
- Annexure summary (internal preview and PDF): `Pharmacy Gross Total`,
  `Less: Railway Pharmacy Discount (10%)`, `Net Payable (amount in
  DRGU100)`. Item-level source rates are preserved verbatim.
- Gated on `scheme == 'Railway'` in both the screen bill (`pharmMoney`)
  and the PDF engine (`railwayPharmCents`). Identical inputs under CGHS
  produce the undiscounted amount with no discount text (tested).
- Worked example from the fixture: gross ₹10,000.00 → discount
  ₹1,000.00 → DRGU100 ₹9,000.00; CNSU100 ₹2,500.00; bill total ₹11,850.00.

## 3. Intelligent CGHS code extraction

`extractPackageCodes()` in `index.html` (marked CODEEXTRACT block),
applied at parse time (alias column + name) and in CGHS portal paste:

- Combined: `CGHS-LB068+LB075+LB126-2025` → LB068, LB075, LB126 (also
  RI066+RI070, LB269+LB270); each code becomes its own row and is
  validated independently against the official catalogue downstream.
- Code at end: `... BIOPSY/ASPIRATION OF CYST - NS039 (CGHS - PACKAGE)`
  → NS039 with the description preserved (code token stripped from the
  display name, original kept as `srcName`).
- Code before description, bare tokens, any case. Only clear
  `AA###`/`AAA###`(U#) pattern tokens are returned — no fabrication;
  unknown codes flow into the existing Unverified/Missing handling.

## 4. CC002 oxygen / CC003 ventilator

`ccConcept()` recognises source lines before generic item handling:

- **CC002** (hourly): Full Day = 24 h, Half Day = 12 h (separate source
  lines sum: 24 + 12 = 36), explicit `N hours` used as-is with no
  re-multiplication; otherwise hours derive from billed amount ÷
  official selected-ward CC002 rate. Consecutive exact-duplicate source
  lines are counted once. Ward rate always from the workbook.
- **CC003**: quantity **1** per source event whether Full Day, Half
  Day or Per Day — never converted to hours, never factored. Ventilator
  lines are recognised before oxygen so the two never confuse.

## 5. Smart Search editable suggestions + approved mappings

- Catalogue hits are labelled **Official Workbook Match** with
  confidence, evidence and all three ward rates; mapping hits are
  **Approved Name Mapping**; anything else **Unverified Suggestion**.
- Every code hit renders editable Code / Description / selected-ward
  Rate / Quantity fields plus **Add to Bill** (nothing auto-inserts).
  Edited rates are stored as labelled manual overrides (`manualRate`,
  flagged on screen and in the row); edited descriptions use
  `descOverride`; the row keeps `srcNote` with the original
  code/description/rate, source, status and approver
  (**Vishal Chauhan Admin**) — preserved through saves/revisions, with
  the existing Undo (↶ Back) covering the add itself.
- *Remember Approved Mapping for This Name* stores name, original
  description, code, optional manual-rate override (separate column,
  never presented as an official rate), source and approval history
  (schema migration adds the columns additively). Future searches
  surface the mapping with official rates still read from the workbook;
  unknown codes keep `[null]` rates — nothing is invented.
- Example verified end-to-end (DOM runtime): search “Plasma Exchange”
  → NU117 (17,100 / 18,000 / 18,900), edit rate to 16,500 + remember →
  row added with manual override + correction history, mapping saved.

## Verification

- Suite: **102 tests OK** (new: Railway discount PDF positions +
  CGHS protection + reopen-no-double-discount, extraction/CC node
  harness, Smart Search mapping round-trips, save/reopen data shape,
  UI invariants). `--selftest` 50/50.
- DOM runtime (live server): badges/filter pass; Railway paper shows
  DRGU100 ₹9,000.00 / CNSU100 ₹2,500.00 / total ₹11,850.00 with the
  Gross/Discount/Net explanation; CGHS twin shows ₹10,000.00 with no
  discount text; editable Smart Search add flow passes.
- Legacy Railway fixture total updated 4,35,925.00 → 4,35,125.00
  (exactly the ₹800 discount on its ₹8,000 pharmacy gross).
- Packaged Windows EXE: CI branch + tag builds with the lifecycle
  smoke (see release notes). Screenshot capture in CI remains
  best-effort (see LIFECYCLE_TEST_REPORT_1.1.0.md).

## Release v1.2.0

- https://github.com/v8byvishal/govnew/releases/tag/v1.2.0
- EXE: 11,404,252 bytes, SHA-256 `56399c48db17e1af39552dfe7c7a6dd0af061e722f80e78fc9f80309b88353eb`
- ZIP: 11,664,697 bytes, SHA-256 `d5b0c07f7f1accfffa2d82c83a11fd54270826c0b1ccbb24b06a7e3fe91ce9b2`
- Tag CI run 51794660406 passed (packaged EXE smoke + lifecycle).
