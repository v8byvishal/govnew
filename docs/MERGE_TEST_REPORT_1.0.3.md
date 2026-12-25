# GovClaim Studio 1.0.3 — Smart Medicine Merging Test Report

> **Superseded in 1.0.4 (owner correction):** different-rate same-name
> medicines now stay **separate by default**; merging across rates requires
> explicit user approval (`Merge Manually`), and no internal labels appear
> in PDFs. See `docs/PDF_LAYOUT_CORRECTION_1.0.4.md`. The text below is the
> historical 1.0.3 behaviour.

Date: 2026-12-24. Feature: same-name pharmacy merging is allowed even when
source unit rates differ (this supersedes the older no-merge-on-different-
rates rule for pharmacy items only; CGHS catalogue/official rules unchanged).

## Rule implemented

- Automatic merging requires the **exact same normalized full medicine
  name**. Different strengths, formulations, dosage forms or brands are
  different names and never merge; similar names produce a manual-check
  note only.
- Quantities and amounts are summed with paise-integer (`cents`) arithmetic,
  so the merged amount equals the source sum **exactly** (no float drift).
- Display rate = weighted average = total amount ÷ total quantity.
- When effective source unit rates differ, the row is highlighted amber and
  labelled **Different Source Rates** (`— Different Source Rates` in PDFs),
  with screen-side *Inspect source rates* showing every source
  rate/qty/amount row.
- Non-pharmacy rows still merge only on name + same rate.
- Undo and revision history are preserved (original rows stay in the bill).

## Test fixture `synthetic_merge`

| Source rows | Result |
|---|---|
| MEDICINE A ₹100×5 + ₹120×3 (same name, different rates) | **107.50 × 8 = 860.00**, highlighted, inspected sources kept |
| MEDICINE A 100MG CAPSULE ₹100×1 | kept separate (different name) |
| MEDICINE A 250MG TAB ₹100×2 | kept separate (different name) |
| MEDICINE B ₹50×2 + ₹50×2 (same rate) | merged cleanly 50.00 × 4 = 200.00, no warning |
| OWN001 (Owner Admin custom code) ₹1,000×2 | snapshotted custom rate used |

Pharmacy total ₹1,360.00; grand claim total ₹3,710.00 — identical with
merge on and merge off (merging never changes money). Verified in the
on-screen annexure, the generated PDF (amber row seen visually) and the
Node unit harness (`tests/pdf_test.js` smart-merge checks). All pass as
part of the 67-test suite.

## Acceptance examples from the requirement

- ₹100×5 + ₹120×3 → ₹107.50×8 = ₹860.00 ✔ (above)
- Effective (not total) unit rates are compared: ₹100×2 + ₹50×4 merges
  without a warning because both effective rates are equal.
