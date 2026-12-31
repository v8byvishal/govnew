# GovClaim Studio v2.6.1 — final bug-fix & hospital data-integrity release

Focused integrity release on top of v2.6.0. Three critical defects are fixed,
hospital source fidelity is improved, portal pipe-delimited rows are handled,
and the packaged Windows EXE is rebuilt. **No verified rule changed**: the
three ward workbooks (1,626 payable codes), optional Railway 100/50/25 rule,
Railway pharmacy/consumables discounts, DRGU100, CC002 24h/12h, CC003 once
per bill, CGHS import/editing, Saved Bills/revisions, Excel Bill Register,
Owner Admin, backup/restore and server lifecycle are all preserved.

## Source-evidence note (please read first)

The reference six-page bill `BPLIP47198_MR._R.P_SAHU_BPL-ICR-33941_15-12-2026.pdf`
was **still not present** in the workspace or the connected Google Drive at
development time (searched exhaustively in the v2.6.0 phase: 0 hits). The
fixes were therefore implemented and regression-tested against fixtures
reconstructed from the mandate-stated values, plus the hospital-format
evidence already on file. **Please upload/share the actual Sahu PDF so the
correction can be verified on the real bill** — no claim of on-bill
verification is made here. The sample PDFs in `docs/V261_SAMPLE/` are
GovClaim outputs generated from fixtures, not scans of any real bill.

## The three defects — fixed

### 1. Extracted quantity is never overwritten

The parser previously contained `if(i.rate)i.qty=+(i.amt/i.rate).toFixed(2)` —
deriving quantity back from amount/rate and silently discarding the
hospital-printed quantity whenever a discount was present (e.g. qty 10 ×
₹100 − 10% = ₹900 became qty 9). That line is **removed**. The extracted
quantity is preserved exactly as printed (`srcQty` recorded separately),
pharmacy merging and claims use the original quantity, and
`rate × qty × (1 − discount%)` is validated against the source amount
(tolerance ₹1.01): a mismatch raises a per-entry review flag
("Source amount differs from rate x qty … — please verify") instead of
changing any value. A blank quantity is derived from amount/rate only when
the source cell is empty, and is then flagged (`qtyDerived`) for review.
Verified at 0%, 5%, 10%, 25% and 100% source discounts: quantity 10 stays 10.

### 2. A missing ward rate never silently becomes a ₹0 claim

`hospSummary` now resolves each entry's rate **only** from a real
selected-ward workbook rate (catalogue/custom/snapshot or an approved row
rate) or an explicitly approved manual rate. When no rate exists the entry
is listed in `unresolved[]`, its original hospital amount is preserved, and
the row is marked **"Ward Rate Unavailable — Review Required"** in the
workspace (banner + per-row warning) and in the hospital PDF (amount cell
text plus a closing note). ₹0 is never presented as successfully processed.
Combined codes are checked **per component** (e.g. LB068 priced at ₹225 +
ZZ999 unresolved → only the ZZ999 component is flagged; an approved manual
rate of ₹100 prices that component at ₹100, total ₹325). Resolution paths,
all explicit user actions in the row editor:

- enter an **approved manual rate** (positive value, audited), or
- tick **"Use Hospital Bill Amount"** (explicit confirmation; the source
  amount is then used as the approved rate basis and audited), or
- correct the code via **Smart Search** (guidance only — it never assigns a
  code automatically).

Manual rate and "use bill amount" are mutually exclusive (each clears the
other) and both are stored on the entry, surviving save/reopen. The official
ward rate always wins over a manual rate when one exists.

### 3. Different adjustment factors for the same code stay independent

Rate/adjustment lookup was keyed by package code alone, so two rows of the
same code (e.g. LB143 at 50% and at 25%) collapsed to the first row's factor.
Derived coded rows are now keyed by **stable source-row identity** (entry
`_uid` + per-entry factor `hospF`, with `srcUids` traceability back to every
source row), and `hospSummary` prices each derived entry with its own
factor. Editing one row can no longer change its sibling's factor;
re-derivation cannot collapse them; legacy bills saved by older versions
migrate by code on load (first factor wins) so nothing breaks. Verified:
LB143 50% → ₹360.00 and LB143 25% → ₹180.00 on ₹720, independent through a
quantity edit (only the edited row reprices), save/reopen, and PDF — screen
total and PDF total agree because the PDF now consumes the application's
own per-entry claims (`hospClaims`) instead of recomputing them.

## Hospital Original Format — source fidelity

- **Sub-department subtotals**: uncoded sub-departments (e.g. "Bio-Chemistry"
  under a department) captured during parsing are shown as their own
  headings in the workspace and PDF, in original section order.
- **Original serial numbers** print as the `SL` column in the hospital PDF
  (previously renumbered from 1 per section).
- The PDF is built from the same structured data the workspace edits (no
  image overlay); section-specific tables, item codes, descriptions,
  HSN/PMIS placement and section totals are retained; Patient Payable
  remains excluded; output stays labelled an edited working copy.
- All v2.6.0 identity rules are unchanged: merged entries keep first source
  position with every PMIS/HSN/source record, nothing is averaged
  (ROZAVEL F ₹27.94 ×5 / ₹27.93 ×10 stay separate), Undo restores exact
  originals, and the §6 section-identifier display rule is untouched.

## CGHS portal parser — pipe-delimited rows

The paste parser now also accepts literal Markdown-style pipe-delimited
rows (`| CGHS Code | … |`), in addition to the previously supported
tab/mixed/space layouts: table separator rows (`|---|---|`) are dropped
safely and `|` is never mistaken for part of a package code. Header mapping,
glued-serial splitting and token scanning are reused unchanged, so OP100R,
IMOP09U100, WC001, RP001, CN002, DRGU100 and combined codes import with
their actual portal values, and the CGHS adjustment % is still applied
exactly once. Verified against the pipe fixtures plus the existing
tab/space regression suites.

## Financial reconciliation

- Mandate reconciliation targets are **unchanged**: Original ₹68,871.03 ·
  Pharmacy Gross ₹30,631.03 · 10% discount · DRGU100 ₹27,567.93 · other
  ₹31,443.00 · Final ₹59,010.93 (real-bill values remain unverified until
  the source PDF is supplied — see note at top).
- v2.6.1 fixture (missing-rate + same-code-factor scenario): app total =
  PDF total in both variants — **₹21,368.20** with one unresolved entry
  ("Ward Rate Unavailable — Review Required" printed, no ₹0 claim), and
  **₹21,868.20** after the approved ₹500 manual rate (difference exactly
  ₹500.00). LB143 factors ₹360.00 (50%) / ₹180.00 (25%) appear independently
  in the PDF.

## Regression results (v2.6.1)

| Suite | Result |
|---|---|
| Python unittest (`tests/`) | **204 OK** (incl. new `test_v261.py` integrity invariants) |
| `hospital261_test.js` (new) | **37/37 PASS** (qty preserved at 0/5/10/25/100% discounts; mismatch flags; blank-qty derivation flag; missing-rate unresolved/manual/bill-amount/combined-component paths; LB143 50%/25% independence incl. edit + legacy migration; portal pipe + Markdown tables; space/tab rows unchanged) |
| `hospital261_pdf.js` (new) | PASS (app total = PDF total, unresolved ₹21,368.20 / approved ₹21,868.20; warning text present only when unresolved) |
| `hospital260_test.js` / `hospital260_pdf.js` | PASS (38 checks; totals 2226820 / pharm 181900 / cons 747900 / DRGU100 836820; ROZAVEL still 2 rows) |
| `hospital250_test.js` | PASS |
| `pharm200_test.js`, `parser170_test.js`, `pdf_test.js`, `portal230_test.js` | PASS |
| jsdom `uitest261` (new) | **18/18 PASS** (unresolved banner/row warning; editor approval flow +₹500 clears the warning; sibling-factor invariance on edit; Undo restore; pipe-delimited OP100R import; save + reopen persistence of `manualRate` and `hospF`) |
| jsdom `uitest260` / `250` / `230` / `220` / `190` / `170` / `180` | 23/23 · 35/35 · 24/24 · 20/20 · 29/29 · 19/19 · **27/27** PASS (uitest180 on a fresh data dir; its one historical failure came from reused-state assumptions) |
| `app.py --selftest` | exit 0 |
| CRLF simulation (selftest on CRLF-converted sources) | PASS |

Sample PDFs (`docs/V261_SAMPLE/`, fixture-based):

| File | SHA-256 |
|---|---|
| `Railway_Standard_Format_Sample.pdf` (58,778 B) | `3d3219b913da58eb6a98698c1b3d1f4b8c397a144a589c064c06991ff2da94e7` |
| `Railway_Hospital_Original_Format_Sample.pdf` (118,699 B) | `afa7b8b735c71e776a73d3857b71d5ba42ff445ccd3e6d496e6cc09bad7536be` |
| `Railway_Hospital_Rate_Approved_Sample.pdf` (115,997 B) | `d6baa3ea0e3ea54625ee821d9b1d3ad747cde23a08e7eec4e532813be7c3802f` |

## Release

Code commit `326c9a4`, tag `v2.6.1`; this section completed with the
packaged-EXE hashes in the following docs commit.

- Windows EXE: https://github.com/v8byvishal/govnew/releases/tag/v2.6.1
- `GovClaim.Studio.exe` — 11,572,635 bytes, SHA-256 `8992eed45f3a055ce141c991aefaea0513d3078a17ccf1ea61b5780fc1192aec`
- `GovClaim-Studio-2.6.1-windows.zip` — 11,839,830 bytes, SHA-256 `ab0c3836d87503517f7e67d15dee39974950ee727ac51a3c0942868f0239c915`
- `SHA256SUMS.txt` included in the release assets. Verify any download against it.
- Branch CI `52943304849` and tag CI `52943306406`: both **success** (packaged-EXE verified, self-test, smoke launch).

Known limitations: verification against the actual six-page Sahu bill awaits
the source PDF (see note at top). Headless-browser screenshots remain
unavailable in the sandbox; verification used jsdom suites, Node harnesses,
PDF text extraction and CI packaged-EXE checks. One incidental fix rode
along: the CGHS annexure "Discount (%)" column was widened (15→19 mm) so the
header no longer wraps on bills that embed the DejaVu font.
