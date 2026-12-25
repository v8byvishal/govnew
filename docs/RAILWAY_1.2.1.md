# GovClaim Studio 1.2.1 — Railway Combined DRGU100 Correction

Date: 2026-12-24. Supersedes the 1.2.0 pharmacy-only discount model.
Railway only; CGHS unchanged in every particular.

## Correction

1.2.0 discounted Pharmacy alone and kept a separate CNSU100 row. The
required model (confirmed against the user's screenshot) is:

- **One combined gross**: Pharmacy gross + Consumables gross, both from
  original undiscounted source items.
- **One 10% discount** on that combined gross (integer-cent half-up).
- **One main-bill entry**: `DRGU100 — IP Pharmacy / Drug Bill
  (Including Consumables — breakup attached)` carrying the combined net.
  **No CNSU100 row in a Railway main bill** (suppressed in both the
  screen bill and the PDF; CGHS keeps CNSU100 exactly as before).
- Main bill shows: `Combined Pharmacy & Consumables — Railway Discount
  10% Applied` plus the traceability line (Pharmacy Gross · Consumables
  Gross · Combined Gross · Railway Discount (10%) −amount).
- Annexures stay separate and auditable with original rates (plain
  source totals; no per-annexure discount rows, so the discount is
  applied—and shown—exactly once). Category badges remain internal UI
  only.

Derived from source items on every render (nothing stored), so
reopen/revise/regenerate can never double-apply the discount.

## Screenshot reconstruction (acceptance numbers)

The incorrect screenshot showed DRGU100 ₹19,02,229.24 (the 1.2.0
pharmacy-only net) and CNSU100 ₹1,04,734.35. Reconstructing the
pharmacy gross behind that net (₹19,02,229.24 = 90% of
₹21,13,588.04 exactly in cents) and combining:

- Pharmacy Gross: ₹21,13,588.04
- Consumables Gross: ₹1,04,734.35
- Combined Gross: ₹22,18,322.39
- Railway Discount (10%): ₹2,21,832.24
- **Single DRGU100: ₹19,96,490.15** (no CNSU100 row)
- Fixture bill total (with CN001 ₹350.00): ₹19,96,840.15

Fixture: `tests/fixtures/synthetic_railway_combined.json`; generated
sample + page renders in `docs/visual-regression-1.2.1/`
(main bill visually verified: one DRGU100 row, note lines, correct
words; annexures with original totals).

## Unchanged

CGHS (separate undiscounted DRGU100/CNSU100, no combined note — tested
with the identical fixture data), CC002/CC003 rules, code extraction,
Smart Search, saved bills/revisions, custom codes, Owner Admin, PDF
reference layout, data folder/backup, lifecycle.

## Verification

- Suite: PDF tests incl. combined single-DRGU100, screenshot amounts,
  CGHS twin, reopen-no-double-discount; legacy Railway fixture total
  unchanged (pharmacy-only fixture: ₹8,000 gross either way).
- DOM runtime: Railway paper shows DRGU100 ₹11,250.00 combined net on
  the small fixture, no CNSU100 text, correct total; CGHS twin shows
  both rows undiscounted; badges/filter and Smart Search flow intact.
- Packaged EXE: Windows CI branch + tag (lifecycle smoke included).

## Release v1.2.1

- https://github.com/v8byvishal/govnew/releases/tag/v1.2.1
- EXE: 11,404,255 bytes, SHA-256 `2a4af2774e969891a54abc0d7c968a35790be6ce9b4511e840115294ce9e1116`
- ZIP: 11,664,541 bytes, SHA-256 `671553b9498d89bdc9242a4aac2e0d6ba28ab91ebc52d450afdc105829cbfdd3`
- Tag CI run 51797230764 passed (packaged EXE smoke + lifecycle).
- Sample Railway PDF + page renders: `docs/visual-regression-1.2.1/`.
