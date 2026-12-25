# GovClaim Studio 1.1.0 — Performance Report

Date: 2026-12-24. The 1.1.0 changes are UI/lifecycle only; no billing
work moved, no new reloads introduced.

## Measured (live server on this machine, source build)

| Operation | Result |
|---|---|
| Warm start → `/api/health` OK (indexes built) | 0.20 s (×3 restarts) |
| `/api/shutdown` → process exit | 0.52 s |
| Repeated start/stop ×3 | stable, no port/handle leaks |
| Cold first run (RAG index build ~2.6k codes) | a few seconds once; indexes persist in the data folder afterwards |

Packaged EXE adds PyInstaller one-file extraction overhead (CI polls
health for up to 30 s; normally a few seconds).

## What changed for responsiveness

- Section navigation re-renders only the header/rail/aside/section
  regions via the existing `draw()`; the rate catalogue stays cached
  server-side (`App` construction + `store` catalogue cache) and is
  never re-read from the workbooks per navigation.
- The live paper preview repaints only its own container during drags;
  the full `draw()` runs once on drag release.
- Heartbeat is a tiny JSON POST every 5 s per open page — negligible
  next to normal API calls; it replaces the previous behaviour (server
  running forever) with a bounded lifetime.
- PDF generation remains client-side (bundled jsPDF) with the existing
  "Generating PDF…" note; duplicate clicks simply regenerate locally —
  no server job queue exists to block.

## Behaviour preserved

- No page reloads added anywhere; SPA state (both schemes' bills,
  undo history, loaded documents) survives section navigation.
- RAG/Smart Search still runs against the local index; rebuild is an
  explicit button in Data & Backup.
- Saved Bills search still queries the server with the search text
  (debounced by user action, unchanged from before).

## Notes

- Background work in this app is intentionally minimal: PDF writing is
  in the browser, backups are synchronous user-triggered operations,
  and the only long-running loop is the 1 s lifecycle watchdog
  (in-memory checks only).
- If a hospital bill is very large, upload parsing remains the main
  cost (offline PDF.js in the browser) — unchanged in 1.1.0.
