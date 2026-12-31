# GovClaim Studio v1.8.0 — Final Bill Workflow, Portal Preservation, Auto-Reset, Saved Bills & Finance Excel Register

Branch: `arena/c71cb9ca-govnew` (PR #1) · Base: v1.7.0 (`40f841d`) · Release: **v1.8.0**

Existing billing calculations are unchanged. This release completes the working process around
them: CGHS source preservation, blank-particulars handling, staged finalize + auto-reset for
both schemes, scheme-separated Saved Bills, and the automatic Finance Excel Bill Register.

## Part 1 — CGHS hospital entries preserved when portal data is pasted

- Portal **Load into Bill** now *appends* and reconciles instead of overwriting: hospital-extracted
  rows (e.g. WC001, CN002) and pharmacy source lines stay in the bill with provenance
  (hospital extraction / portal import / manual correction remain distinct row types).
- **Reconciliation** (`reconcilePortalLoad`): each portal row is matched FIFO to an unmatched
  hospital-extracted row of the same code (extraction rows only — manual/fixed rows untouched).
  Matched (qty + amount equal): portal row carries the claim, hospital row is kept visible but
  *held out* of totals/PDF (`holdout`). Conflict (qty/amount differ): both records kept, the
  **Source reconciliation** panel shows both values with **Use Portal / Use Hospital** buttons;
  toggling swaps which record is held out. Nothing is deleted, nothing double-counts
  (screen `paper()` and `billpdf.js` both exclude holdout rows). Repeated portal rows remain
  separate; portal Final Totals are never re-adjusted.
- Uploading a *new* hospital PDF also preserves previously pasted portal rows/batches
  (restored after extraction and reconciled the same way).

## Part 1 §2 — Raw portal source preserved

- The paste textarea is **no longer cleared** after loading; its text is tracked live
  (`portalText`) so redraws/section switches never lose it, and each load appends a batch
  (`portalBatches`: id, timestamp, exact text, row count) saved inside the bill JSON.
- Reopening a bill restores the textarea text and batches. **Clear Portal Source** (with
  confirmation) clears only the raw text/batches — imported rows stay. Finalizing a bill
  (Save/Save PDF) clears the workspace including raw text, per spec.

## Part 2 — Unknown particulars: blank, editable, never invented

- Portal/manual rows with no catalogue or source description now render an **empty Particulars
  input** (placeholder) plus an app-only `Description Required` badge — previously the code
  itself was printed as the description. Legacy bills whose description was the invented
  `CODE (Type)` form are sanitized to blank on display/PDF.
- Typing a particular stores it as the row's manual description (with `editHistory` entry
  `descFrom/descTo`, undoable via the existing correction undo), saves with the bill/revision,
  and prints in the PDF. The original portal source text is untouched. Changing the Package
  Code refreshes the official description only on an exact catalogue match; a manually typed
  particular is kept. Rates are never fabricated; saving is not blocked by a missing
  description (financial values are preserved verbatim).

## Part 3 — Finalize (Save / Save PDF) then auto-reset, both schemes

**Save:** bill-number validation → server write (`POST /api/claims`, revision) → only on
confirmed success: workspace resets (`resetAfterFinalize`) and the exact message
`Bill saved successfully. A new bill is ready.` appears. Failures show an English error and
keep the bill intact.

**Save PDF (staged transaction):** generate PDF bytes with the bundled engine → write file via
the OS save picker (`showSaveFilePicker`; cancel aborts everything — no DB write, no reset) →
`POST /api/finalize-pdf` stores the bill revision, archives the PDF atomically under
`GovClaim Studio_Data/BillPDFs/<Scheme>_<Bill>_rev<N>.pdf` (temp file + replace, header/size
verified), records the chosen PDF path on the claim (`pdf_path`/`pdf_rel`), links the upload-log
entry, and refreshes the Excel register. Any failure rolls the archive back and keeps the bill
for retry. A `finalizing` guard prevents duplicate submissions. No browser Print dialog is used
ever. Reset clears patient/bill/DOA/DOD/date fields, uploaded PDF state, portal text+batches,
rows/items/pharmacy/other items, manual entries, removed-items and undo history — while
preserving Owner Admin session, ward preference, merge/layout settings, custom codes, mappings,
saved bills, revisions, backups and the Data Folder.

## Part 4 — Saved Bills: CGHS and Railway separated

Tabs **CGHS Bills | Railway Bills | Recycle Bin** (never mixed). Server-side filtered paging
(`claims_page`: scheme, text search over bill/name/IP, bill-date range with dd/mm/yyyy
normalization, amount range, offset/limit + total count — latest revision per bill). Each row
shows Bill Number, Patient, IP/BPLIP, Bill Date, Scheme, Ward, Final Amount, Saved Date,
Revision count, Status (Finalized/Revised/Deleted) and PDF path when present, with **View Bill,
Open Bill, Edit / Revise, View PDF** (regenerated from stored data), **Revision History**,
**Delete**, and in the Recycle Bin **Recover Deleted Bill / Permanent Delete**. Reopening
restores patient, scheme, ward, rows, pharmacy/consumables, portal batches/reconciliation and
discount settings; saving creates a new revision under the stable `uid = scheme:bill` — history
is never rewritten.

## Part 5 — Automatic Excel Bill Register (`GovClaim Studio_Data/Reports/GovClaim_Complete_Bill_Register.xlsx`)

Generated from the database by a dependency-free XLSX writer (`bill_register.py`, stdlib zip/XML —
no new runtime dependencies, no EXE bloat) and refreshed atomically after every finalization
and on demand; regenerable any time from the DB (derived report — the DB stays authoritative).

Sheets: **Executive Summary** (finalized totals by scheme, month-wise and year-wise counts +
amounts, upload-attempt vs finalized-link counts), **CGHS Bills**, **Railway Bills** (same
columns plus the combined **DRGU100 amount** and pharmacy/consumables discount settings; no
artificial CNSU100 row), **All Bills** (chronological, scheme column), **Upload and Processing
Log** (per-attempt audit: source filename, scheme, timestamp, status, finalization link, unique
bill ID, related PDF). Upload attempts are logged by **source-file SHA-256** at upload time;
retries are separate attempts sharing one hash, and only the latest attempt links to the
finalized bill — unique finalized bills and upload attempts are reported separately, revisions
never inflate unique counts. Formatting: frozen header rows, AutoFilter, tuned column widths,
Indian currency number format (`₹ #,##0.00`), `dd-mmm-yyyy` dates, sheet protection against
accidental edits (no password). UI: **Download Bill Register (Excel)**, **Export CGHS Bills**,
**Export Railway Bills**, and **Export Date Range** from the Dashboard and Saved Bills.

## Part 6 — Dashboard finance statistics

New Finance card fed by `GET /api/stats` (authoritative DB only): hospital upload attempts
(total / finalized-linked / pending), finalized unique bills, CGHS and Railway counts + claim
totals, deleted count, last-6-months monthly activity table, recent bills — plus the register
download actions.

## Part 8 §18 — Server health honesty

The heartbeat now drives a real `serverOk` state: when the backend stops, the header shows
`Server stopped — Application is closed. Please reopen GovClaim Studio.` banner, Save/Save PDF
refuse to run with an explanatory message, and the state recovers automatically if the server
returns. A stale browser page can no longer masquerade as a working session. (The auto-exit
watchdog that stops the server when the last tab closes is unchanged.)

## Schema migration (v3 → v4, additive only)

- `claims` gains `pdf_path`, `pdf_rel`, `uid` (backfilled `scheme:bill`); nothing dropped/rewritten.
- New `upload_log` table (+indexes); new `Reports/` and `BillPDFs/` data folders.
- Verified by `Migration180Tests`: a hand-built v3 database upgrades with rows intact.
  Backup/restore and the app selftest pass unchanged; existing Data Folders need no action.

## Verification (executed)

| Suite | Result |
|---|---|
| Python unit/integration | **143 tests OK** (128 carried + 15 new: migration, register store, filtered paging, workbook openpyxl validation, finalize-pdf endpoint staging/rejection, UI invariants) |
| Workbook validation | openpyxl loads the generated register: 5 sheets, KPI totals, CGHS/Railway isolation, revision dedupe, ₹ format, freeze/filter/protection; regeneration after file loss verified. Sample: `docs/V180_REGISTER_SAMPLE/GovClaim_Complete_Bill_Register.xlsx` (SHA-256 `2df290d9…6202`, generated from the live test DB: CGHS H180 ₹15,934.56, Railway R180 ₹45,315.00) |
| Browser workflow (`uitest180`, real server) | **27/27 OK**: hospital WC001/CN002 + pharmacy preserved through portal paste; matched/conflict reconciliation + Use-Hospital toggle with exact totals (₹15,584.56 → ₹15,934.56); ZZ999 blank particulars → manual entry saved; Save → stored rev1 + workspace reset; reopen restores batches/recon/raw text; Clear Portal Source keeps rows; **cancelled Save PDF preserves bill**; successful Save PDF archives PDF + records path + resets; failed validation preserves; Saved tabs strictly separated; dashboard stats; register download returns XLSX |
| PDF layer | New holdout/blank scenario: PDF total ₹7,684.56 (holdout excluded), manual particular printed, no `Description Required` in PDF |
| Legacy browser harnesses | `uitest12` Railway ALL OK · `uitest15` CGHS portal ALL OK (its one old expectation — textarea cleared — updated to the mandated PRESERVED behaviour) · `uitest16` proc-rule ALL OK · `uitest170` 19/19 OK |
| Windows CI | Packaged-EXE build + smoke lifecycle + packaged-UI greps (v1.8.0, register/portal/reset strings) + register-download PK check — see release checks |

Two harness bugs were found and fixed during testing (object-shorthand typo in reconciliation;
template interpolation inside a single-quoted string for the textarea) — both now covered by
`uitest180`. Known limitation: UI screenshots require a browser; the sandbox has jsdom only, so
workflow evidence is DOM-level assertions plus the sample register, while CI captures interface
screenshots from the packaged EXE.

## Release artifacts (v1.8.0)

- `GovClaim.Studio.exe` — 11,541,182 bytes, SHA-256 `adc8dc2fffb5ff24b83c867d9270878c363585477ca76bafe104b044b6dbe4a9`
- `GovClaim-Studio-1.8.0-windows.zip` — 11,803,343 bytes, SHA-256 `7d5bce13609d7443cca93b3fee1d21db1cbc7b777394158807be484e4b561693`
- GitHub Release: https://github.com/v8byvishal/govnew/releases/tag/v1.8.0
