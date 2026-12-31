# GovClaim Studio 1.0.3 — Performance & Data-Safety Report

Date: 2026-12-24. Measurements on the development machine (SQLite WAL).

## Measured results

| Operation | Result |
|---|---|
| Save 300 bills (new store) | 1.17 s total |
| Saved Bills search by patient name (300 bills) | ~1 ms, exact hit |
| Saved Bills search by IP/BPLIP | ~1 ms, exact hit |
| Official catalogue (2,594 codes) load | built once, then served from memory cache |
| PDF generation (all fixtures, all breakup modes) | in the 67-test suite, seconds |

## Design points

- SQLite **WAL** mode + indexes on `(scheme, bill, rev)`, `deleted_at`,
  `bill_date`; Saved Bills search is indexed and `LIKE`-escaped.
- The official catalogue is cached in memory after first build — no
  full-catalogue reload per action.
- Large work shows progress instead of freezing: PDF upload reports
  progress every 10 pages; backup, index rebuild and restore show status
  notes; PDF export runs in the browser generator without blocking the
  backend.
- Temporary files live only in `Cache/Temp` and are cleaned safely on
  startup; cleanup never touches `Documents/`. No large blobs are stored
  in the database (documents stay as files).
- Single backend process; start/stop is the EXE lifecycle, all state is
  committed to disk continuously, so close/restart loses nothing.

## Data safety

- Every save is a new revision; restore creates a new revision (history is
  append-only), so mistakes are reversible.
- Complete bill state is preserved: patient info, extracted lines and
  corrections, source rows with original rates, merged quantities/amounts,
  print settings, scheme/ward, document id.
- Backups are dated ZIPs with SHA-256 manifest; restore verifies checksums
  and DB integrity, takes an automatic pre-restore backup, and is
  Owner-Admin gated. Restore is covered by tests with a realistic
  multi-bill CGHS + Railway database.
- Recycle bin is a soft delete (`deleted_at`); permanent deletion removes
  only that bill's claim rows and demands Owner Admin + typed Bill No.

## Verification

`tests/test_v103.py` performance tests (bulk save + timed search, WAL mode,
cache-only cleanup that preserves documents, repeated open/close of the
store without data loss) pass within the 67-test suite; `--selftest`
50 checks OK.
