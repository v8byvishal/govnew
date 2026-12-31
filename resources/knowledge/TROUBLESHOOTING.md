# Troubleshooting

## The app window does not open
The application serves its interface on this computer only
(http://127.0.0.1) and opens the default browser. If the browser blocks
the automatic open, copy the local address printed in the log
(GovClaim Studio_Data/Logs/app.log) into the browser address bar.

## A rate shows as missing
The code is not in the embedded rate list used for billing. Check the
code spelling, or add the item manually through the pharmacy /
consumable panel with the correct rate.

## Hospital summary does not tally (milaan)
Expand the reconciliation panel: each department shows the hospital
total and the difference. A difference usually means a department line
was missed during upload or a Patient Payable item was mixed in.

## Restoring after a mistake
Open Data & Backup, choose Restore on the backup from before the
mistake. The app automatically creates a pre-restore backup first, so
the restore itself can be undone by restoring that newer backup.

## Moving to a new computer
Copy the EXE together with the whole GovClaim Studio_Data folder, or
copy only GovClaim Studio_Data into the folder of a fresh EXE. The
folder is self-contained and needs no administrator rights.
