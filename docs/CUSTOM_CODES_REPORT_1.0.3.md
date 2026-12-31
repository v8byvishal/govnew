# GovClaim Studio 1.0.3 — Custom Codes & Code Review Report

Date: 2026-12-24.

## Custom Codes

Owner-Admin-managed codes that live **outside** the official workbooks:

- Fields: Custom Code, Description/Particular, General / Semi-Private /
  Private rates, Unit, Source/Reference, Effective Date, Notes, active flag.
- Always labelled **Owner Admin Custom Code** in bills, previews and PDFs —
  never presented as an official CGHS code. A code that collides with any
  official workbook code is rejected at creation.
- Searchable and reusable in new bills; ward-specific rates apply.
- Deactivation preserves history: bills saved earlier keep their own
  snapshotted custom rate/description, so old bills never change meaning.
- Missing ward rate → shown as needing manual entry/verification; a rate
  is never invented.

## Code Review (unknown / missing codes)

Lists every code used in the current bill with: entered code, source
description (from the hospital bill), official-catalogue existence,
selected ward, and rate status. Actions per row: **Add as Custom Code**
(Owner Admin) or **Leave Unresolved**. The official workbooks are never
modified.

## Official catalogue status (live count, 1.0.3)

| Metric | Count |
|---|---|
| Official workbook codes | 2,594 |
| Billing-table codes (embedded rates) | 2,417 |
| Unlisted codes (US001–US004 + IMP implants, no official rate) | 134 |
| Text-rate cells kept verbatim (never converted) | 44 |
| Codes needing verification (unlisted + text-rate) | 178 |

## Verification

`tests/test_v103.py` covers: custom-code create/search/use per ward,
collision rejection, edit, deactivate with historical snapshot unchanged,
unauthorized changes rejected, and unknown-code bills showing
*Unverified / Missing Code* with a manual-rate path instead of a fabricated
rate. All pass (67-test suite green).
