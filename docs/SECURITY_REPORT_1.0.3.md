# GovClaim Studio 1.0.3 — Security Report

Date: 2026-12-24.

## Owner identity

The owner is permanently **Vishal Chauhan Admin**: displayed in the header
and Data & Backup, with no editable field and no setting that can change
it. Settings writes strip owner/password keys, so the identity cannot be
altered through the settings API either.

## Password

- First-run setup only; there is **no default password** and nothing is
  hardcoded — before setup, admin actions simply cannot be authorized.
- Stored as PBKDF2-HMAC-SHA256 with a unique random salt per password
  (310,000 iterations). Plain text is never stored anywhere.
- 5 failed attempts lock admin actions for 15 minutes; a successful unlock
  issues a 15-minute in-memory session token.
- Forgotten password recovery: run `GovClaim Studio.exe
  --reset-owner-password` from a prompt beside the EXE. This requires
  local folder access, never reveals the old password, and is the safe
  path that does not weaken protection.

## What the password gates

Permanent bill deletion, custom-code create/edit/deactivate/delete, and
backup restore. Ordinary bill work (open/save/print/search) never asks
for a password.

## Other protections carried over

Localhost-only server (`127.0.0.1`), JSON-only request bodies, 64 MB cap,
document search restricted to the caller's own bill, audit logging of
security-relevant events.

## Verification

`tests/test_v103.py` security tests: identity immutable via UI/settings,
wrong password rejected, no plain-text password in the database file,
unauthorized custom-code and permanent-delete attempts blocked, lockout
after repeated failures, correct password succeeds. All pass (67-test
suite green; `--selftest` 50 checks OK).
