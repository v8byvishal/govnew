# Backup & Restore — GovClaim Studio

## Where everything lives
`GovClaim Studio_Data/` next to `GovClaim Studio.exe`:

- `Database/govclaim.db` — all CGHS & Railway bills, every revision,
  settings, audit trail, approved mappings, document registry
- `RateCatalogues/` — the three authoritative ward workbooks
- `Documents/` — original uploaded hospital-bill PDFs
- `Configuration/settings.json` — exported settings copy
- `RAG/` — search indexes (rebuildable) + `RAG/Sources/` your docs
- `Backups/`, `Logs/`

Replacing the EXE never deletes this folder. Database migrations are
additive (schema v1 → v2 kept the original tables/columns and adds
audit/mappings/documents), so older records survive updates.

## Create a backup
**Data & Backup → Backup banayein.** Creates
`Backups/govclaim-backup-<timestamp>.zip` containing a consistent
SQLite snapshot (taken via the backup API while the app runs), settings,
workbooks, documents and source knowledge files, plus `manifest.json`
with the SHA-256 and size of every file and the claim-row count.

## Restore a backup
**Data & Backup → Restore karein** on the chosen ZIP:
1. The archive is test-read; every manifest checksum is verified.
   Any mismatch/corruption aborts before anything changes.
2. The embedded database passes `PRAGMA integrity_check` and a schema check.
3. An automatic **pre-restore backup** is created (so the restore can be undone).
4. Database, settings and any missing documents are restored; search
   indexes are rebuilt against the restored data.

Restoring only accepts ZIPs inside the app's own `Backups/` folder.

## Manual copy (full-folder backup)
Simply copy the whole `GovClaim Studio_Data` folder anywhere (another
drive/cloud folder of your choice). To move to a new computer: copy the
EXE and the data folder together, or drop the data folder next to a
fresh EXE. No administrator rights or registry entries are involved.

## Verify an installation
Run `GovClaim Studio.exe --selftest` — it exercises settings, saving a
claim, reopening it, catalogue search, document privacy scoping and a
full backup → modify → restore cycle against a scratch data folder,
exiting 0 only if everything passes.

## Legacy data
The original `app.py` stored data in `claims.db`. If such a file sits
next to the EXE/source on first run, it is copied into
`Database/govclaim.db` automatically (the legacy file is left untouched).
