# GovClaim Studio v2.8.1 — Report

**Theme:** final hospital-format reconciliation against the original hospital
bills (the R.P. Sahu reconciliation targets and the 44061 baseline), with
source-data corrections. The v2.8.0 Letter HIS layout is preserved exactly —
no redesign, no new screens, no new calculations beyond the single-rounding
final below.

## Source-data note (verification limits)

The 160-page `44061.pdf` master and the generated R.P. Sahu PDF were searched
in the connected Drive library (name, full-text and subfolder searches,
2026-12-31). They are **not present there**: the only `44061` file is the
6-page Final Bill (31,437 bytes), and `Sahu` returns no files. The Sahu
figures in the task brief are therefore treated as **acceptance targets**:
v2.8.1 is verified against synthetic fixtures that reproduce every target
exactly (below), and against the 95-page specimen bill (`39538.pdf`, kept out
of the repository). If the Sahu generated PDF / 160-page master are uploaded,
they can be diffed directly against `docs/V281_SAMPLE/` output.

## What changed

### 1. One authoritative final (double-rounding defect fixed)
`hospFinSummary(exactGrossC, discC)` (in both `billpdf.js` and `index.html`)
computes, in integer paise: exact gross → rounded gross (nearest rupee,
**once**) → Rounding Off → final = rounded − discount. Page-2 Service Amount,
Rounding Off, Total Discount, Service Amount After Discount, Grand Total, the
Payer Payable fallback (Rev ≥ 2), amount-in-words, the workspace TOTAL and
the saved-bill total all consume this one `fin` object. The old
`59,010.93`-in-Grand-Total defect (exact total printed while p.2 showed the
rounded figure) is gone; the exact net total stays available internally as
`acceptedNetC`/`totalC`.

Sahu targets verified exactly: exact **62,074.03**, Rounding Off **−0.03**,
rounded Service Amount **62,074.00**, pharmacy gross **30,631.03** (51
separate medicine entries, never auto-merged at PDF time), discount
**3,063.10** (10%), net pharmacy **27,567.93**, other sections **31,443.00**,
final / Grand Total **59,010.90**. The 44061 baseline fixture now prints
Grand Total **₹33,49,069.00** (exact 33,49,068.56 + Rounding Off +0.44);
Authorization **₹32,50,901.00** and Payer Payable **₹32,50,902.00** remain
preserved independently of the computed final.

### 2. Authorization vs Payer Payable — warn, audit, never adjust
When captured Authorization Amount ≠ captured Payer Payable Total, the
workspace shows `Authorization Amount and Payer Payable differ by ₹1.00 —
Review Source.` and one audit record (`finAudit`, de-duplicated by value
pair) is stored with the bill. Neither value is changed; the To Pay /
Refunded / Net Payable split still derives from Authorization.

### 3. Pharmacy identifiers and Date/Time (source-faithful)
Parsing now captures the **additional identifier** (`PMIN…`) beside PMIS and
the per-row **Date/Time** when the source carries them (OT Pharmacy rows),
and never invents them (IP Pharmacy rows carry none). Merges/splits preserve
every identifier and Date/Time per source record (`pmisList`/`pminList`,
audit snapshots). Display normalizes **display-only** via `pmisDispOf`:
`PMISPMIS405013176` prints once as `PMIS405013176`, bare digits gain the
prefix, `PMIN…` and other prefixes print exactly; **stored raw values are
untouched**. Pharmacy detail pages gain Date/Time columns only when a source
row has them and the new **Pharmacy Date/Time** Format toggle (`show.pmisDt`,
default on) allows it.

### 4. Page-1 source-data fidelity
Optional labels (Guardian, PAN, Sex, Address additions, Doctor block items,
Date/Time, Reference No/GSTIN strip) print **only when the source has a
value** — no blank `Date Time:` line. Long bed numbers (`637C(Semi Private)`)
wrap instead of clipping; the **Cell No** is captured separately from the
address (no longer discarded) and printed with the address. Present values
always print (Age includes Sex only when present).

## Verification
- `tests/hospital281_pdf.js` — Sahu-target renderer checks (fin, PMIS/PMIN,
  Date/Time columns on/off, Rev 1/Rev 2 payer totals, labelled-omission,
  long Bed wrap): **ALL PASSED**
- `tests/hospital281_test.js` — parser/summary preservation (long Bed, Cell,
  PMIN/Date-Time capture, fin summary, discrepancy audit de-dupe, merge
  preservation): **ALL PASSED**
- jsdom UI: `uitest281` (workspace fin totals, warning + audit, Format
  Settings interacted with real clicks — margin/font/spacing edits, pmisDt
  toggle, dept hide/order, reset, save, live-preview refresh, amounts
  unchanged, save persistence with final total 59010.90):
  **ALL UITEST281 CHECKS PASSED**; `uitest280`, `uitest280d`, `uitest270`
  also pass.
- Regression: Python **218 tests OK**; node suites hospital250/260/261/270,
  hospital280 (test/pdf/fixture, pins updated for the corrected Grand Total
  and single-PMIS display), pharm200, portal230, parser170 — all pass.
- Sample: `docs/V281_SAMPLE/Railway_Hospital_2.8.1_Reconciliation_Targets_Sample.pdf`
  (9 pp, synthetic/anonymized; visually inspected p.1/p.2/pharmacy/Bed pages).

## Release (v2.8.1 published)
Windows CI tag run `52980100125` and branch run `52980097321` both succeeded
(packaged-EXE self-test, smoke test and lifecycle passed on the runner).
GitHub Release `v2.8.1` assets:

| Asset | Bytes | SHA-256 |
| --- | --- | --- |
| GovClaim-Studio-2.8.1-windows.zip | 11,853,879 | `cdf7d1d3ff12da6c59e3a42ab64b1befd957f1e8ed0ad74ea897bc14ccebe073` |
| GovClaim.Studio.exe | 11,586,643 | `5a0a257bae5d6a971981d16f6e295916209214f4dd6f696ef1ea127c52a626b8` |
| SHA256SUMS.txt | 356 | (in release; verify checksums there) |

Note: the packaged EXE runtime on a real Windows desktop still benefits from
user confirmation; verification above is CI evidence only.
