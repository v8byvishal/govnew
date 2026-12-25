# GovClaim Studio 1.0.3 — Build & Test Report

Date: 2026-12-24. Enhances 1.0.2 without changing confirmed CGHS/Railway
calculations, layouts or PDF behaviour.

## Added in 1.0.3

- Saved Bills management: search (name/bill/IP), View Bill preview, Reopen,
  Edit, Previous Revisions, Restore-as-new-revision, Recycle Bin with
  restore, Owner-Admin permanent deletion. See `SAVED_BILLS_TEST_REPORT_1.0.3.md`.
- Smart pharmacy merging: same normalized full name merges across different
  source rates (weighted-average display rate, exact paise sums,
  `Different Source Rates` amber highlight + source inspection); different
  strengths/forms/brands never auto-merge. See `MERGE_TEST_REPORT_1.0.3.md`.
- Fixed owner `Vishal Chauhan Admin` with secure first-run PBKDF2 password,
  lockout and CLI reset. See `SECURITY_REPORT_1.0.3.md`.
- Custom Codes (Owner Admin, ward rates, snapshot into bills) and Code
  Review for missing/unverified codes; official workbooks untouched.
  See `CUSTOM_CODES_REPORT_1.0.3.md`.
- Performance/data-safety hardening: WAL, indexes, catalogue caching,
  Cache/Temp-only cleanup. See `PERFORMANCE_REPORT_1.0.3.md` and
  `DATA_MIGRATION_REPORT_1.0.3.md`.

## Test results (2026-12-24, development machine)

- Full suite: **67 tests OK** (`tests/test_all.py` 22,
  `tests/test_pdf_output.py` 20, `tests/test_v103.py` 25) — includes
  CRLF-tolerant Node harness, smart-merge unit checks, generated-PDF text
  and visual checks.
- Built-in selftest (`app.py --selftest`): **50 checks OK**.
- Live `code_report`: 2,594 official codes, 134 unlisted, 44 text-rate,
  178 needing verification.

## Build

Windows EXE is built by GitHub Actions (`.github/workflows/build-windows.yml`,
PyInstaller `GovClaimStudio.spec`); `tools/make_release.py` assembles
`GovClaim-Studio-1.0.3-windows.zip` with data skeleton (workbooks seeded
byte-identical, SHA-256 asserted) and `SHA256SUMS.txt`.

## Published 1.0.3 release (measured)

- ZIP `GovClaim-Studio-1.0.3-windows.zip`: 11,549,820 bytes,
  SHA-256 `8e613bd043a4816291e03c36845c4b3c31aaa97f887d7b53c0d1daaee1f224e7`
- EXE inside ZIP: 11,290,329 bytes,
  SHA-256 `5d1babd6a2e354049e15c68a4beb689421e4de49453e1ced0799bd66afa4744b`
- Download: https://github.com/v8byvishal/govnew/releases/tag/v1.0.3
- CI: branch run 51751062163 success; tag run 51751260567 success
  (regression tests, PyInstaller build, packaged selftest, smoke launch).
