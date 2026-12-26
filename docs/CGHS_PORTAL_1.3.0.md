# GovClaim Studio 1.3.0 — CGHS Portal Paste Data Fidelity Correction

Date: 2026-12-24. CGHS only. Railway processing, calculations and PDF
workflow are untouched (gated to `scheme === 'CGHS'` everywhere; the
Railway DOM/PDF suites pass unchanged).

Note on test data: the two screenshots and the 65-row dataset file did
not arrive as accessible files in the workspace or Drive, so testing
uses the verbatim rows from the correction message (CC001 ×2 of the
×4 pattern shown, CC011 50%/25%, GP009 25%) plus a generated 65-row
stress paste and a second batch with different codes/percentages —
all asserted field-for-field in the Node harness (`tests/pdf_test.js`)
and the live DOM runtime.

## Root cause of the empty-bill bug

The old `load` handler scanned the paste with a code regex, kept only
codes present in the catalogue, and called the merging `add()` helper
(which combines same-code rows and prices from the workbook). It then
reported “N codes loaded” from the detected-code count — regardless of
what actually reached the bill (₹0.00 total in the screenshot).

## New flow (Parse → Preview → Confirm → Bill)

1. **Parser** (`parsePortalPaste`, pure functions between
   `PORTALPARSE_START/END` markers): header-aware for tab-separated
   pastes (headers matched by name — Package Code, Package Type,
   Procedure Cost, Stratification Cost, Quantity, Package Cost,
   Adj Factor, Total Amount; serial number ignored), with a
   pattern scanner for space-separated pastes. Handles ₹/Rs, Indian
   grouping (`1,23,456.50`), `Not Available`, decimal quantities,
   percentages (and bare fractions), repeated headers mid-paste, and
   multiple batches. Source order preserved.
2. **Validation**: hard rejects (no package code, missing quantity /
   procedure cost / total) are listed with line number, raw text and
   reason. Review flags: unknown catalogue code, missing/>100%
   adjustment, missing package cost, and total/package-cost mismatches
   against Procedure Cost × Quantity × Adjustment (portal values are
   always retained).
3. **Preview panel**: Imported rows / Unique package codes / Rows
   needing review / Rejected rows counts, a full field table
   (code, type, procedure cost, stratification, qty, package cost,
   adj factor, total, status) and per-row reasons. Nothing enters the
   bill before confirmation.
4. **Confirm** (`Add N Rows to Bill`): rows are pushed directly (no
   `add()` merging), each with `manualRate = Procedure Cost`,
   `f = adjPct/100` and `portal` metadata (type, stratification,
   procedure/package costs, adj %, final total, source line) saved
   with the bill. Repeated codes stay separate; different adjustment
   factors stay distinguishable. Status messages now report rows
   actually added.
5. **Bill & PDF (CGHS portal bills)**: Rate = Procedure Cost,
   Qty = portal quantity verbatim, new **Adjustment (%)** screen
   column / **ADJ%** PDF column (replacing the currency column only
   for portal rows — non-portal bills keep the golden RS column),
   Total Amount = portal final amount (authoritative; never
   re-adjusted, never re-priced from the workbook). Source order is
   retained (rank sort skipped for portal bills). Total = decimal-safe
   sum of portal finals + other valid entries; amount-in-words from
   that total.
6. Manual **Code + Qty** entry is unchanged (workbook rate lookup);
   Pharmacy / Patient Payable handling unchanged.

## Verification

- Node harness: verbatim sample (5 rows + 1 rejected garbage line),
  space-separated variant, second batch (LB068 75% ₹15,000.00;
  RI066 qty 0.5 ₹1,250.25), 65-row stress (65 identified, 17 separate
  CC001 rows, zero spurious issues), scalar helpers.
- Generated PDF (fixture `synthetic_cghs_portal.json`): ADJ% header,
  100%/50%/25% values, both CC001 rows separate, source order,
  TOTAL ₹79,132.50 with correct words, double-adjusted total absent.
  Sample + render in `docs/visual-regression-1.3.0/`.
- DOM runtime (16 checks): counts 6/4/1/1 with exact rejection,
  nothing added pre-confirm, repeats/factors/fields preserved, no
  double adjustment, bill populated (₹79,532.50), second batch
  appends (₹95,782.75), Railway paper unaffected, portal data survives
  save-shape JSON round-trip.
- Full suite OK (incl. legacy CGHS golden-layout tests proving
  non-portal CGHS unchanged), selftest, both legacy DOM suites,
  packaged-EXE Windows CI (branch + tag, lifecycle smoke).

## Release v1.3.0

- https://github.com/v8byvishal/govnew/releases/tag/v1.3.0
- EXE: 11,408,782 bytes, SHA-256 `8ffbd1745668656a7605a49974208b411205191ffa29328a6e8dd8cd04f1d382`
- ZIP: 11,669,812 bytes, SHA-256 `1083592cfaa369489912a6ae7bba141b5c114e7fbeeedbad2ab1d5ef4aad25f2`
- Tag CI run 51945439759 passed (packaged EXE smoke + lifecycle).
- Sample CGHS portal PDF + render: `docs/visual-regression-1.3.0/`.
