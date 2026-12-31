# GovClaim Studio 1.0.3 — Saved Bills Test Report

Date: 2026-12-24. Feature: complete Saved Bills management with recycle bin.

## What is provided

- **Saved Bills** panel: Active / Recycle Bin tabs; search by patient name,
  bill number and IP/BPLIP (indexed, `LIKE` escaped). Each bill shows Bill
  Number, Patient Name, IP/BPLIP, Scheme, Ward, Bill Date, Total Amount,
  Saved Date and Revision Number.
- Per-bill actions: **View Bill** (read-only preview on paper), **Reopen**,
  **Edit**, **Previous Revisions** (list with dates/totals), **Restore This
  Revision** (restores as a *new* latest revision — history never rewritten),
  **Delete** (to Recycle Bin, with confirmation), **Restore** from bin, and
  **Permanent Delete** (Owner Admin password + typing the exact Bill No).
- Every save is a new revision; nothing is silently overwritten.
- Deleting/permanently deleting one bill never touches another bill, and
  source PDFs in `Documents/` are retained (claim rows only are removed).
- Deletion/restore/permanent-delete events are written to the audit log.

## Verification (`tests/test_v103.py`, 25 tests; full suite 67 tests OK)

- Save → find by name, bill number and IP → reopen data identical.
- Edit + save again → revision increments; earlier revision still listed.
- Restore earlier revision → new revision with the old content; history
  chain intact (a mistaken restore can itself be undone).
- Delete → bill leaves Active, appears in Recycle Bin; Restore → back.
- Permanent delete without/with wrong Owner Admin password → rejected;
  with correct password + typed bill number → rows removed, sibling bill
  and its document untouched.
- Search with `%`/`_` characters cannot widen results (escaped LIKE).
- Bills survive across store reopen (same data folder) — equivalent to
  app close/restart and EXE replacement, since only the EXE is replaced.
