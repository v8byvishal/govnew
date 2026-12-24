# GovClaim Studio — User Guide

GovClaim Studio is a self-contained Windows application for preparing
CGHS and Railway hospital-claim bills. Double-click
**`GovClaim Studio.exe`** — that is all. No Python, Node.js, Docker or
internet connection is needed, and no installation or administrator
rights are required.

## Folder layout

```
GovClaim Studio/
  GovClaim Studio.exe
  GovClaim Studio_Data/        <- your data lives here, next to the EXE
    Database/                  all saved CGHS & Railway bills + revisions
    RateCatalogues/            the three CGHS ward workbooks (authoritative rates;
                               included in the ZIP and re-seeded if the folder is fresh)
    Documents/                 original uploaded hospital-bill PDFs
    Backups/                   backup ZIP files made by the app
    RAG/                       local search indexes (RAG/Sources = your extra docs)
    Logs/                      app.log
    Configuration/             exported settings copy
```

**Update rule:** replacing/updating the EXE never touches
`GovClaim Studio_Data`. To move the app, copy the EXE and the data
folder together. The exact data-folder path is shown in the app under
**Data & Backup**.

## Everyday workflow

1. Double-click the EXE. The interface opens in your default browser,
   served only on this computer (`127.0.0.1`). Close the browser tab
   and the app window to stop; data is saved on disk continuously.
2. **Hospital bill upload** — choose the hospital PDF. Patient details,
   items and department totals are read automatically (offline, bundled
   PDF.js). The original PDF is archived in `Documents/`.
3. Choose the ward: **General / Semi Private / Private** — rates always
   come from the ward workbooks.
4. Toggle **CGHS** / **Railway** at the top.
   - *Railway:* with **Auto 100/50/25%** on, procedure rows are ordered
     by CGHS rate — highest at 100%, next at 50%, the rest at 25%
     (quantity-based, exactly as before). Fix a row's % manually to
     override that row.
   - *CGHS:* paste portal text in the CGHS panel to load codes, or add
     codes manually with **Code + Qty**.
5. Check the flagged lines: red hospital-rate differences, edited rows
   (blue, with the previous value shown), and the *milaan*
   reconciliation against hospital department totals.
6. **Patient Payable** items stay visible for reconciliation inside the
   app, are **never** added to the claim total, and **never** appear in
   printed bills or generated PDFs.
7. Missing pharmacy/consumable items: use the search box (finds them in
   the current bill), or add them manually (they are highlighted).
8. Click **Save**. Every save is a new revision; old revisions are kept.
   Reopen any bill later from **Saved bills**.
9. **Print settings** (paper, orientation, margins, font, annexure on/off),
   then **Print / PDF**.

## Smart Search (offline)

**Smart Search** button in the header. Type a code, a medicine/item name
(with brand/strength), or a question about the app. Results show:

- **Catalogue matches** — code, description and ward rates copied
  verbatim from the workbooks (with workbook + row evidence). Click
  *Bill me jodein* only after verifying. US001–US004 are flagged
  **Unlisted** (no CGHS rate exists — never invent one).
- **Your approved mappings** — decisions you explicitly remembered.
- **Current bill pages** — only this bill's own pages, with page numbers.
- **Help references** — workflow and safety explanations.

Smart Search never changes a bill by itself, never merges rates, and
never looks at another patient's documents. See `RAG_ARCHITECTURE.md`.

To add your own approved reference documents (internal instructions,
saved notes): copy `.md`, `.txt` or `.csv` files into
`GovClaim Studio_Data/RAG/Sources/` and click **Search index dobara
banayein** in Data & Backup.

## Backup and restore

In **Data & Backup**: the data-folder path, bill/revision counts and
sizes are shown. **Backup banayein** creates a dated ZIP in `Backups/`
(database, settings, workbooks, documents) with a SHA-256 manifest.
**Restore karein** first verifies checksums and database integrity,
automatically makes a pre-restore backup, and only then restores — so a
restore can itself be undone. Full details: `BACKUP_AND_RESTORE.md`.

Tip: also copy the whole `GovClaim Studio_Data` folder to another drive
now and then. It is the complete application state.

## Troubleshooting

- *Browser didn't open:* the app log (`Logs/app.log`) shows the local
  address; paste it into the browser. The app only listens on this
  computer, never on the network.
- *“Code rate list me nahi”:* the code is not in the rate table. Check
  spelling, or add the item manually as pharmacy/consumable.
- *Milaan difference:* a department line was missed at upload, or a
  Patient Payable line is mixed in — the panel shows the exact gap.
- *Self-check:* run `GovClaim Studio.exe --selftest` from a command
  prompt to verify the installation end-to-end (exit code 0 = healthy).

## Privacy

Everything runs offline on this computer. Patient documents, rates and
search indexes stay in `GovClaim Studio_Data`. Nothing is transmitted to
any cloud service, and there is no account or licence server.
