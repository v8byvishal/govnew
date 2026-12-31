# GovClaim Studio 1.1.0 — UI Component Map & Lifecycle Diagnosis

Date: 2026-12-24. Scope: UX/lifecycle only; billing engine unchanged.

## 1. Current architecture (inspected)

- `app.py` — `ThreadingHTTPServer` on 127.0.0.1 (preferred port 18765),
  serves `index.html` (single-page app), static PDF assets, JSON APIs.
  `serve()` blocks in `serve_forever()`; `main()` opens the default browser.
- `index.html` — the whole UI is rendered by JavaScript `draw()`:
  - `<header>` re-rendered with **every tool**: scheme toggle, bill upload,
    ward select, panel buttons (Manual details, Medicine merge, Auto
    100/50/25, Back, Save, Saved Bills, Custom Codes, Code Review, Smart
    Search, Data & Backup, PDF settings, Save PDF) + status note.
  - `<aside>` (290px left column) shows ONE contextual panel at a time
    selected by `pan` (patient details / PDF settings / saved bills /
    custom codes / code review / smart search / data & backup), plus
    always-visible Code+Qty entry, missing pharmacy/consumable entry and
    reconciliation boxes.
  - `<section>` (right column) always shows the bill paper + annexures.
- Layout settings `st` = {top,right,bottom,left,paper,orient,font,annex,
  hl,breakPos} persisted via `/api/settings`. Margin/paper/orient inputs
  exist in the PDF-settings panel, but **no paper is shown** while editing.
- `billpdf.js` — direct PDF engine. It accepts `settings` and honours
  paper size/orientation, but the geometry is fixed golden-A4 constants
  (`L=12*sx, Rr=199*sx, TOP=44.2*sy, BOTLIM=228*sy`): the user's margin
  values are read into `M` and then never used. Changing margins had
  **no effect** on the PDF, and there was no preview to notice with.

## 2. Why everything is crowded at the top

`draw()` rebuilds the header from one long template containing every
button regardless of the current task, because the header doubles as the
only navigation (`pb()` panel buttons) and the only action bar (`b()`
buttons). There is no section concept beyond the `pan` enum, so tools for
all features render simultaneously and the note text competes with them.

## 3. Hard-to-discover features

- Margin/page settings hide behind the small "PDF settings" header button;
  the panel replaces Patient details in the aside, so editing layout
  interrupts bill entry.
- Pharmacy/consumable manual entry is an unlabelled box stack ("Missing
  pharmacy / consumable") always visible in the aside, unrelated to the
  pharmacy annexure actually produced in the PDF.
- Code Review depends on the *current* bill but looks like a global tool.
- Data & Backup (owner password, backups, restore) is one of eleven equal
  header buttons — easy to miss, and Exit does not exist at all.

## 4. Why the process stays alive after closing (root cause)

The shell is browser-based: the EXE *is* the Python HTTP server
(`serve_forever()` in the main thread). Closing the browser tab/window
only closes the web page — nothing notifies the server, so
`serve_forever()` never returns, the port stays bound, SQLite WAL files
stay openable-only-by-us, and Windows keeps the installation folder
locked (running executable + `_MEIPASS` extraction dir + open DB files).
There is no `/api/shutdown` endpoint, no client tracking, and `serve()`'s
`server_close()` is unreachable in normal use. Task Manager "End Task" was
the only exit path — exactly the reported symptom.

## 5. Corrections implemented in 1.1.0

1. **Section navigation** (left rail): Dashboard/Home, New Bill, Saved
   Bills, Pharmacy & Consumables, Rate Catalogue (existing Code Review),
   Custom Codes, Smart Search, Data & Backup, Settings. Header keeps only
   identity, current section, fixed Owner, server status, live note and
   Exit Application. Bill actions move to a contextual toolbar that only
   exists in New Bill. Existing panels/IDs/handlers are reused unchanged.
2. **Live paper preview**: `billpdf.js` gains a pure `layoutFor(settings)`
   used by BOTH the PDF renderer and the on-screen A4 preview (single
   source of geometry). Margins now actually drive L/R/TOP/BOTLIM/column
   widths/footer in the PDF; unset margins reproduce the golden layout
   exactly. Preview draws paper boundary, printable area, patient block,
   table, TOTAL box, signature, footer, annexure sheets, and supports
   numeric input + dragging margin boundaries, A4/Letter/Legal,
   portrait/landscape, Reset to Default, Save Layout Settings.
   A one-time migration replaces the old stored default 12/12/12/12
   (previously ignored by the engine) with golden-equivalent margins
   (left 12, right 11, top 44.2, bottom 69 on A4) so existing users'
   PDFs do not shift.
3. **Reliable lifecycle**: client heartbeat registry (POST
   `/api/heartbeat`), pagehide beacon when the last tab closes, 6-second
   grace for reloads, watchdog backstop, explicit POST `/api/shutdown`,
   graceful `server.shutdown()` → store close (WAL checkpoint) →
   `server_close()` → process exit, `server.json` runtime file written/
   removed, Windows Job Object (`KILL_ON_JOB_CLOSE`, best-effort) so no
   child process can outlive the app, unsaved-changes confirmations in
   English (Exit button + `beforeunload`). Data folder is never touched
   by shutdown. CI smoke now verifies: shutdown endpoint → process exits
   → port released → data folder intact → restart healthy.
4. **Performance**: no reloads added; catalogue stays server-cached;
   preview repaints only its container during drags; PDF generation
   remains client-side with the existing busy note. See
   PERFORMANCE_1.1.0.md.
