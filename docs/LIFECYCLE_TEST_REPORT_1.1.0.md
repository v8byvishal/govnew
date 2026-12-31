# GovClaim Studio 1.1.0 — Application Lifecycle Test Report

Date: 2026-12-24. Environment: live server (source build) + jsdom DOM
runtime + Windows CI packaged EXE. Billing engine untouched.

## Root cause (confirmed by inspection)

The EXE is the Python HTTP server (`serve_forever()`). Closing the
browser tab never notified the server, so the process, port, SQLite WAL
and `_MEIPASS` extraction stayed alive and locked the install folder.
There was no shutdown endpoint and no client tracking.

## Fix

- `ClientRegistry` (app.py): pages heartbeat every 5 s
  (`POST /api/heartbeat`); `pagehide` sends a `gone` beacon; a watchdog
  thread exits the server 3 s after the last page disappears (reloads
  re-register in <1 s and cancel). No client ever seen → no auto-exit
  (automation/CI mode safe).
- `POST /api/shutdown`: graceful stop — response flush, HTTP server
  shutdown, `store.close()` runs `PRAGMA wal_checkpoint(TRUNCATE)`,
  `server.json` removed, port released, process exits.
- **Exit Application** button (header + Data & Backup): confirms in
  English when there are unsaved changes, then calls the endpoint and
  shows a "closed" page. `beforeunload` also warns on unsaved changes.
- Windows Job Object (`KILL_ON_JOB_CLOSE`, best-effort) so no child
  process can outlive the app. `--no-autoshutdown` opts out only for
  automation (CI screenshots).

## Measured results (live server, this machine)

| Scenario | Result |
|---|---|
| Start, heartbeat, `POST /api/shutdown` | process exited, port free, `server.json` removed, DB intact |
| Heartbeat then `gone:true` (last tab close) | server auto-exited (~3 s grace), port free |
| No browser client (--no-browser) | server stays up (CI mode) — no false exit |
| Repeated start/stop ×3 (warm) | healthy in 0.20 s each time; shutdown→exit 0.52 s |
| `server.json` while running | present with pid/port/url; removed on exit |

## Automated regression coverage (tests/test_lifecycle.py, 13 tests)

- Registry: no-exit before any client; heartbeat/gone/grace semantics;
  stale pruning; empty clientId ignored.
- Real HTTP via `serve()`: heartbeat → shutdown → serve() returns,
  port refuses connections, runtime file gone, database preserved.
- Auto-exit: page connected → stays up; last page gone → exits.
- UI invariants: Exit button, heartbeat/pagehide/beforeunload wiring,
  section navigation, preview elements, golden defaults, no
  `window.print`.

Full suite: **87 tests OK**; `--selftest` 50/50 OK.

## Packaged EXE (Windows CI)

The CI smoke step launches the actual EXE and now verifies, in order:
health → workbooks → served `billpdf.js` (no `root.jspdf`, has
`globalThis.jspdf` + `layoutFor`) → served page (Exit Application, Live
Paper Preview, section navigation, English PDF failure message, no
Hinglish) → heartbeat → `/api/shutdown` → process exits (Wait-Process)
→ port 18766 refuses connections → `server.json` gone → database still
present → relaunch → healthy again. See the run linked from PR #1 /
release v1.1.0 for the recorded pass.

## Data safety

Shutdown never touches `GovClaim Studio_Data` contents other than
removing `server.json` and checkpointing the WAL. Saved bills,
revisions, workbooks, settings, documents and backups are preserved;
the install folder contains no open handles after exit, so it can be
moved/deleted normally in File Explorer.

## Release v1.1.0

- https://github.com/v8byvishal/govnew/releases/tag/v1.1.0
- EXE: 11,399,702 bytes, SHA-256 `e8787af7be700546483f34e03e7c21031fcc438c1d59e8cba893bf0161e0d186`
- ZIP: 11,660,426 bytes, SHA-256 `312f14134c7b1d590495a4652abc44fe7d62a30f61a4774c8fd50e4853947aeb`
- Tag CI run 51768288924 passed every step, including the packaged-EXE
  lifecycle verification (heartbeat → shutdown → process exit → port
  released → restart healthy).
- Interface screenshots: the CI capture step (headless Chrome/Edge
  against the packaged EXE) is best-effort and produced no files on
  this runner despite several configurations; the release notes state
  this honestly. The preview/UI were instead runtime-verified in a
  DOM (26 checks: every section renders, A4 sheet + printable area +
  4 drag handles + annexure sheet present, numeric and drag margin
  changes update state/labels, reset restores golden margins,
  landscape swap) and the preview↔PDF geometry match is asserted
  numerically in the test suite (layoutFor unit checks + printed
  position checks). Open the packaged EXE → PDF Layout Settings to
  see the live sheet.
