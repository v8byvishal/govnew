# GovClaim Studio 1.0.3 — Data Migration Report

Date: 2026-12-24. Scope: existing v1.0.x data upgraded in place; no user
record is overwritten, renamed or dropped.

## Schema upgrade (v2 → v3, additive only)

The SQLite store migrates on first launch of 1.0.3:

- Existing tables (`claims`, `sessions`, `documents`, `mappings`,
  `settings`) are kept untouched. New tables are added:
  `audit`, `custom_codes`, `admin_security`.
- `claims` gains `bill_date` (backfilled from each bill's JSON `billDate`),
  `deleted_at` (recycle bin), `deleted_reason`, `deleted_by`.
- Indexes: `(scheme, bill, rev)`, `(deleted_at)`, `(bill_date)`, and
  name/IP/bill lookups used by Saved Bills search.
- WAL journal mode is enabled (`PRAGMA journal_mode=WAL`), verified live.
- A `schema_version` marker records the migration; re-running is a no-op.

## Compatibility guarantees

- v1.0.0–v1.0.2 saved bills reopen exactly as before (same `data` JSON).
- Saving an opened bill always creates a **new revision**; the previous
  revision row is never modified.
- Replacing only the EXE leaves `GovClaim Studio_Data` untouched; the data
  folder keeps its v1.0.x layout, plus `Cache/Temp`.
- Restore is Owner-Admin gated, checksum-verified and preceded by an
  automatic pre-restore backup.

## Verification

`tests/test_v103.py::MigrationTests` builds a genuine v2 database
(old schema SQL + sample CGHS and Railway claims), opens it with the 1.0.3
store and asserts: schema v3, all prior rows intact, `bill_date` backfilled,
indexes present, recycle columns present, and a new save produces revision
`max+1` without touching older rows. Result: **pass** (part of the 67-test
suite, all green; built-in `--selftest` 50 checks OK).
