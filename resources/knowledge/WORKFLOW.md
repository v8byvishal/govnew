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
Pharmacy and consumable breakup lines appear in the annexure. The
"Chhuta hua pharmacy / consumable" search looks inside the current
bill only. If an item is genuinely missing, add it manually with its
name, quantity and rate; it is included in the annexure and totals as
entered, and the entry is highlighted for review.

## Saving, revisions and reopening
Save stores a new revision every time; older revisions are never
overwritten. Use Saved bills to reopen the latest revision of any bill.
Closing the app never deletes data: everything lives in
GovClaim Studio_Data next to the EXE.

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
