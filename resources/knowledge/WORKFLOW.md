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
With Medicine merge on, pharmacy items merge only when the exact same
normalized full name and the same source rate match. Same name at
different source rates stays separate by default; the user may approve
an explicit Merge Manually (confirmation shows sources and the weighted
result = total amount / total quantity, paise-integer arithmetic) or
Keep Separate. Source rows are always preserved in bill history, totals
never change due to merging, and no internal review labels appear in
generated PDFs. Different strengths, formulations or brands are
different names and never merge automatically — similar names are
flagged for manual checking only. Patient Payable items are never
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

## Save PDF (only output action)

- **Save PDF** (header): generates a real PDF offline inside the app and opens a Save As
  dialog. There is no Print button and no browser Print dialog anywhere;
  generated PDFs are written by the bundled generator, so they contain no
  browser date/time, title, localhost URL, app branding or processing
  metadata — only bill content and the custom footer
  (`Page N of M - BillRef - IPRef`, built from the actual bill). Suggested
  filename: `IP_PATIENT_NAME_BILLNO_DD-MM-YYYY.pdf` (Windows-invalid
  characters sanitized), taken from the saved bill values.
- The bill layout follows the hospital reference format: centered
  `Final - Bill`, patient-info block (Bill No/Date, Name/Age-Sex,
  DOA/DOD), a divider line beneath it, the main bill table directly
  under the divider, a second divider after the main table, then total,
  amount in words, credit/hospital name and authorised signatory line.
  After the main bill come the separate **PHARMACY BREAKUP** and
  **CONSUMABLES BREAKUP** annexures (DRGU100/CNSU100 stay linked to
  them; annexure totals are never added twice). Breakup position
  (PDF settings): *Separate page (default)*, *After main bill*, or
  *Immediately after the DRGU100 row*.
- Internal processing counters (line counts / merge counts) stay on
  screen only and never appear in a generated PDF. Patient Payable
  likewise stays on screen only.

## Backup and restore
Data & Backup shows the exact data folder location. "Backup banayein"
writes a dated ZIP (database, settings, workbooks, documents) into
Backups/ with a SHA-256 manifest. Restoring first makes an automatic
pre-restore backup, verifies checksums and database integrity, and only
then replaces data. Keep a copy of GovClaim Studio_Data outside the
application folder as an extra safeguard.
