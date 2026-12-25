# GovClaim Studio workflow

## Uploading a hospital bill
Click Hospital bill upload and choose the hospital PDF. The bill is read
locally in the application (bundled PDF.js); nothing is sent to the cloud.
Patient details, items and department totals are filled in. A copy of the
original PDF is kept in GovClaim Studio_Data/Documents for traceability.

## CGHS bills
Select the ward (General, Semi Private, Private) before checking totals.
Rates always come from the three ward workbooks in
GovClaim Studio_Data/RateCatalogues (also embedded in the app for the
deterministic lookup). If a hospital rate differs from the CGHS rate, the
line is flagged for checking; the CGHS workbook rate is used.

## Railway bills and the 100/50/25% rule
For Railway, procedure rows are ordered by their CGHS rate. With
"Auto 100/50/25%" on, the highest-rate procedure is paid at 100%, the
next at 50% and the remaining procedures at 25%. Quantities and the
printed quantity (qty x factor) follow this rule exactly. Turning Auto
off, or fixing a row's percentage manually, stops the automatic factor
for that row. Consultations, ward/room charges and investigations are
not procedure rows for this rule.

## Patient Payable
Items under the "Patient Payable" section of the hospital bill are kept
visible inside the app for the hospital-summary reconciliation, but they
are not added to the claim total and never appear in printed bills or
generated claim PDFs.

## Pharmacy and consumables
With Medicine merge on, pharmacy items sharing the exact same normalized
full name merge even at different source rates: quantities and amounts
add up (paise-integer arithmetic), the shown rate is the weighted average
(total amount / total quantity), and rows whose effective source unit
rates differ are highlighted and labelled Different Source Rates with an
Inspect source rates breakdown. Different strengths, formulations or
brands are different names and never merge automatically — similar names
are flagged for manual checking only. Patient Payable items are never
merged into claim totals and never printed.

## Saving, revisions and reopening
Save stores a new revision every time; older revisions are never
overwritten, and the complete bill state (patient details, extracted
lines, source rows, manual corrections, print settings, scheme/ward,
document id) is kept. Saved Bills supports search by patient name,
bill number and IP/BPLIP, View (read-only preview), Reopen, Edit,
Previous Revisions (view or restore an earlier revision as a new latest
revision), and Delete to the Recycle Bin with restore. Permanent
deletion needs the Owner Admin password and removes only that bill's
records — source PDFs in Documents/ are retained.

## Owner security, custom codes and code review
Owner identity is fixed: Vishal Chauhan Admin. Set the Owner Admin
password once in Data & Backup (first run); it is stored as a salted
PBKDF2 hash and gates only permanent deletion, custom-code changes and
backup restore. Forgotten password: run
`GovClaim Studio.exe --reset-owner-password` beside the EXE.
Custom Codes are Owner Admin entries outside the official workbooks,
always labelled as custom, searchable, deactivatable, and snapshotted
into saved bills. Code Review shows each entered code, its source
description, official-catalogue status and the selected ward rate;
missing codes may become custom codes or stay unresolved — official
rates are never fabricated and workbooks are never modified.

## Save PDF and Print

- **Save PDF** (header): generates a real PDF offline inside the app and opens a Save As
  dialog. It never opens the Print dialog, and generated PDFs contain no browser headers,
  footers, URLs or app branding — only bill content and page numbers. Suggested filename:
  `BPLIP/IP-ID_PATIENT_NAME_BILL-NUMBER_DD-MM-YYYY.pdf`, taken from the saved bill values
  (user-editable in the Save As dialog).
- **Print / PDF** (header): the browser print workflow for paper output.
- Pharmacy breakups (and other annexures) are placed by **Breakup position** in Print
  settings: *Separate page (default)*, *After main bill*, or *Immediately after the
  DRGU100 row*. The choice is respected by both Save PDF and Print. Internal processing
  counters (line counts / merge counts) stay on screen only and never appear on a printed
  page or generated PDF. Patient Payable likewise stays on screen only.

## Print / PDF
Print settings control paper, orientation, margins and font size.
Annexure printing can be switched off there. Patient Payable content is
excluded from print output by design, regardless of settings.

## Backup and restore
Data & Backup shows the exact data folder location. "Backup banayein"
writes a dated ZIP (database, settings, workbooks, documents) into
Backups/ with a SHA-256 manifest. Restoring first makes an automatic
pre-restore backup, verifies checksums and database integrity, and only
then replaces data. Keep a copy of GovClaim Studio_Data outside the
application folder as an extra safeguard.
