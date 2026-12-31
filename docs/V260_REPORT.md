# GovClaim Studio v2.6.0 — Railway Hospital Original Format: intelligent duplicate review & bill data correction

Focused correction release on top of v2.5.0. **No redesign**: the document-first
Hospital Original Format editor, Standard Format, editable working bill,
discount settings, combined DRGU100, CC002/CC003 handling, the optional
1,626-code rule, Saved Bills/revisions and Undo/recovery are all preserved.
CGHS is untouched.

## Source-evidence note (please read first)

The reference six-page bill `BPLIP47198_MR._R.P_SAHU_BPL-ICR-33941_15-12-2026.pdf`
was **not present** in the workspace or in the connected Google Drive at
development time (exhaustive name/full-text searches: 0 hits; only 5 PDFs exist
in that Drive, none of them the Sahu bill). All Sahu-specific behaviour was
therefore implemented and tested against a fixture reconstructed from the
mandate-stated values (candidate names/item codes/combined quantities,
ROZAVEL F rates ₹27.94 ×5 / ₹27.93 ×10, PSA LB143 ₹720, IRON
LB068+LB075+LB126 = ₹810, section identifiers). Consumable unit rates in the
fixture are illustrative. **Please upload/share the actual Sahu PDF so the
correction can be verified on the real bill** — no claim of on-bill
verification is made here. For the section-identifier mechanism (§6 below),
the same hospital's bill format was inspected on another Apollo Sage bill
already in Drive (different patient; used only as format evidence).

## What changed

### 1. Intelligent duplicate review (whole bill, never automatic)
New `hospPharmReview()` in `index.html`. Pharmacy/consumables entries are
grouped across the **entire bill** (all source pages) within their billing
category and compared by complete normalized description (strength /
formulation / brand are part of the identity), unit rate, HSN and adjustment
%. Item code and PMIS identifiers are compared separately:

- Identical name + rate + HSN + discount + same item code ⇒ **merge candidate**
  (different PMIS identifiers may be preserved together in the merged record).
- Different item codes with otherwise identical identity ⇒ kept separate,
  conflict explained ("different item codes").
- Same name but different rates / HSNs / discounts ⇒ kept separate, conflict
  explained with the differing values. Rates are **never averaged**.

Investigation prompts keep the existing exact-code/same-rate/same-discount/
same-description rule. The prompt now opens with
**"Duplicate entries detected — Review and Merge?"** and, per group, lists
every original entry (name, quantity, rate, source amount, HSN, PMIS, source
page) plus the **proposed combined quantity and amount**, with
**Merge Selected / Keep Separate / Cancel**. Conflicts (including the
ROZAVEL different-rate pair) are shown inside the application with the reason
and carry **no merge button**. Review appears only when real candidates or
conflicts are detected.

### 2. Mandate candidates
Detected as review candidates in the fixture (combined quantities verified):
VENFLON I.V. CANNULA 20G (10), TEGADERM (8), MALIDENS I.V. 100ML (2),
NITRILE EXAM GLOVES 50S (4), KARE JET SYRINGE 10ML (8), IVSET TRANSFLOW (4),
S-PANORIYA INJ (8), MICRO POLYSYTE TRIO (3), Prostatic Specific Antigen
LB143 ×2 (investigation rule). Candidates only — merging happens solely on
explicit **Merge Selected**.

### 3. Different source rates stay separate
`ROZAVEL F 10/160MG TAB` (code 101273) at ₹27.94 ×5 and ₹27.93 ×10 remains
two entries in app, totals and PDF; the prompt explains "different source
rates (₹27.94 / ₹27.93) — kept separate, never averaged". Different-HSN and
different-item-code pairs are likewise flagged and kept separate (tested).

### 4. Approved merges preserve position and identity
A confirmed merge lands at the **first original source position**; quantities
and source amounts are added exactly; all PMIS identifiers (`pmisList`), HSNs
and item codes (`pcodes`) and every original source record are preserved;
document order is the original order (no alphabetical sorting); **Undo Merge**
restores the separate entries. Pharmacy/consumables gross, DRGU100 net and the
bill total are byte-identical before/after any confirmed merge (no discount
re-application during merging) — asserted in tests.

### 5. Combined package codes
`IRON PROFILE — LB068+LB075+LB126` is recognized as one entry carrying all
three codes; claim = 225 + 270 + 315 = **₹810.00 once** (never 3 × 810, never
three payable rows), shown once in workspace and PDF.

### 6. Section identifiers
Capture is unchanged and faithful (per-section `deptCode` from the source
header; nothing invented). Display rule (workspace + hospital PDF): a code
captured for **several different sections** is a bill-level print constant,
not a section identifier — it is displayed only on Pharmacy sections, never
attached to every section. Codes unique to one section are shown exactly as
captured. Captured values remain intact internally (audit/original snapshots
unchanged). Verified in fixture PDF: `IP PHARMACY (999311)` kept,
`INVESTIGATIONS (222222)` kept, `(999311)` suppressed on Consultation /
Room Rent / Consumables, none invented for Profile.

> Format evidence: Apollo Sage bills print `(999311)` after every department
> in both the page-1 summary and detail headers (verified on another Apollo
> bill in Drive). That is why the same constant appeared on every generated
> section. If the Sahu source carries distinct per-section codes, they are
> preserved and displayed as captured.

### 7. Financial reconciliation — unchanged
Original ₹68,871.03 · Pharmacy Gross ₹30,631.03 · 10% discount ·
DRGU100 ₹27,567.93 · other sections ₹31,443.00 · Final ₹59,010.93.
No calculation was altered; merges cannot change any total (fixture:
Standard = Hospital = Candidates-Merged = ₹22,268.20; pharmacy gross,
consumables gross and DRGU100 identical across variants).

## Regression results (v2.6.0)

| Suite | Result |
|---|---|
| Python unittest (`tests/`) | **197 OK** |
| `hospital260_test.js` (new) | **38/38 PASS** (candidates, ROZAVEL, HSN/item-code conflicts, merge position/PMIS, Undo, PSA, IRON, prompt content, prompt wording, §6 display rule, parse-level identifier fidelity) |
| `hospital250_test.js` | PASS (prompt-wording assertions updated to the 2.6.0 mandate text) |
| `pharm200_test.js`, `portal230_test.js`, `parser170_test.js`, `pdf_test.js` | PASS |
| jsdom `uitest260` (new) | **23/23 PASS** (prompt end-to-end, VENFLON merge, Undo, save + reopen persistence, ROZAVEL separation) |
| jsdom `uitest250` / `230` / `220` / `190` / `170` | 35/35 · 24/24 · 20/20 · 29/29 · 19/19 PASS |
| jsdom `uitest180` | 26/27 — one **pre-existing** stale assertion ("rev 1" expectation; the suite saves repeatedly). Verified identical failure on the pristine v2.5.0 tag via a separate worktree — **not** a v2.6.0 regression |
| `app.py --selftest` | exit 0 |
| CRLF simulation (hospital260 harness on CRLF-converted `index.html`) | PASS |

Sample PDFs (`docs/V260_SAMPLE/`, fixture-based; totals all ₹22,268.20):

| File | SHA-256 |
|---|---|
| `Railway_Standard_Format_Sample.pdf` (56,036 B) | `06421fe94d5c7762d70267de4cb2b5901ab16f1a6a1bc6d1bf722e0445cffc94` |
| `Railway_Hospital_Original_Format_Sample.pdf` (114,288 B) | `16bf9d92d9aed5afb7a1af993dcc69f08256ecdd2071fb19ae5d80a921f5b800` |
| `Railway_Hospital_Candidates_Merged_Sample.pdf` (99,845 B) | `8d6981ce2f664bf6d1bd07a8e5396875f678408c87d81e4d171de38e5c3313a2` |

## Release

Code commit `0382f3d`; this report updated with release hashes in the following docs commit.

- Windows EXE: https://github.com/v8byvishal/govnew/releases/tag/v2.6.0
- `GovClaim Studio.exe` — 11,568,053 bytes, SHA-256 `31ccc6f932c990d723af2f56c2a2961f5b3248b0caa5f62bb7844490906404e9`
- `GovClaim-Studio-2.6.0-windows.zip` — 11,834,566 bytes, SHA-256 `cd07845bf30da32665359b28353973a7178f0a18581aeb01c53d6e182beb63e9`
- `SHA256SUMS.txt` (356 bytes) included in the release assets. Verify any download against it.
- Branch CI `52773101541` and tag CI `52773106180`: both **success** (packaged-EXE verified, self-test, smoke launch).

Known limitation: verification against the actual six-page Sahu bill awaits
the source PDF (see note at top). Headless-browser screenshots remain
unavailable in the sandbox; verification used jsdom suites, Node harnesses,
PyMuPDF renders and CI packaged-EXE greps.
