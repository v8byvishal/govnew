# GovClaim Studio 1.2.2 — Railway Final-Bill, Discount-Control and Annexure Correction

Date: 2026-12-24. Railway only; CGHS printed bills and calculations are
completely unchanged (verified with identical-data CGHS twins).

## 1. Printed discount breakdown removed

The PDF no longer prints the combined/gross/discount rupee lines under
DRGU100. The DRGU100 description itself carries one concise line
directly below it, generated from the bill's saved settings:

- equal rates: `Discount 10% Applied`
- different rates: `Discount Applied: Pharmacy 10%, Consumables 5%`

The discount is still calculated and included in DRGU100 — only its
detailed calculation is hidden from the hospital bill.

## 2. Adjustable per-category discount settings (saved with the bill)

The Pharmacy & Consumables section (Railway only) gains two editable
controls, **Pharmacy Discount (%)** and **Consumables Discount (%)**,
both defaulting to 10. They are stored on the bill object
(`pharmDisc`/`consDisc`, saved with every bill save; bills saved by
older versions default to 10/10), clamped to 0–100, two-decimal values
allowed.

Per category, in integer cents from original undiscounted source
amounts (round-half-up):

- Pharmacy Net = Pharmacy Gross − round(Pharmacy Gross × p%)
- Consumables Net = Consumables Gross − round(Consumables Gross × c%)
- DRGU100 = Pharmacy Net + Consumables Net

Everything is derived from source items at render time, so save,
reopen, revision and PDF regeneration can never double-apply a
discount, and the same saved bill always reproduces the same amounts.

Internal review (app only, never printed): Pharmacy/Consumables/
Combined grosses, each category's discount amount, and the DRGU100 net
are shown in the Pharmacy & Consumables card and in the bill paper's
“Internal review (not printed)” line. Original source rates are
preserved everywhere.

## 3. Other Items become main-bill rows (blank Package Code)

Entries with no official code (the former separate `OTHER ITEMS`
annexure) are now normal rows in the Railway main bill table with the
Package Code column left blank — no code is invented and source
identifiers inside descriptions (e.g. `(289183)`) stay plain text.
Description, rate, quantity and amount are preserved, counted once in
the total and in Amount-in-Words. The separate heading/subtotal is
gone for Railway. (CGHS keeps its previous annexure behaviour.)

19-page reference reconciliation (fixture
`tests/fixtures/synthetic_railway_19.json`): previous main total
₹27,72,013.04 + the four entries ₹207.00 + ₹900.00 + ₹781.25
(₹3,125.00 × 0.25) + ₹360.00 = ₹2,248.25 → corrected total
**₹27,74,261.29**, words verified.

## 4. One continuous PHARMACY BREAKUP annexure (Railway)

Pharmacy rows are immediately followed by Consumables rows in a single
table under the single `PHARMACY BREAKUP` heading — no
`CONSUMABLES BREAKUP` heading, no separate table/page, no printed
category badges. Each category keeps its previous merge behaviour, and
the annexure total is the combined original source total. Internal
category identity (badges/filter) remains in the application only.
CGHS keeps its two separate annexures.

## Verification

- Generated-PDF assertions (16-point checklist): no breakdown lines;
  DRGU100 shows actual selected %; changing either % updates DRGU100
  (10/5 → ₹11,375.00 on the small fixture); source rates intact;
  discount applied once incl. JSON-reopen; all four Other Items in the
  main bill with blank code (positionally asserted), ₹2,248.25 counted
  once (total ₹27,74,261.29 + correct words); OTHER ITEMS and
  CONSUMABLES BREAKUP headings absent for Railway; one continuous
  annexure; no CNSU100; CGHS twins byte-for-behaviour identical
  (separate rows/annexures, Other Items annexure, no discount text).
- DOM runtime (20 checks): controls present at 10/10, editing
  Consumables to 5% persists on bill state and updates the paper
  (DRGU100 ₹11,375.00), restoring 10% reproduces ₹11,250.00, other item
  appears in the Railway paper main bill; legacy 26-check UI suite
  still passes.
- Visual inspection of generated pages:
  `docs/visual-regression-1.2.2/` (main bill + annexure + asymmetric
  sample PDF).
- Full test suite + `--selftest`; packaged EXE via Windows CI
  (branch + tag, lifecycle smoke included).

## Release v1.2.2

- https://github.com/v8byvishal/govnew/releases/tag/v1.2.2
- EXE: 11,405,044 bytes, SHA-256 `3bbdaf9593c8c9922899cf16993c1374089ee4ce0c0215ec934547fc6c37ee89`
- ZIP: 11,666,018 bytes, SHA-256 `10aedcd882d6225a8bb0d6ee6617cf9247b201329468b561a3245fcba529f678`
- Tag CI run 51800508629 passed (packaged EXE smoke + lifecycle).
- Sample corrected Railway PDF + page renders: `docs/visual-regression-1.2.2/`.
