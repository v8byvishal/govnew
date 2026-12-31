# GovClaim Studio — User Guide

GovClaim Studio is a self-contained Windows application for preparing
CGHS and Railway hospital-claim bills. Double-click
**`GovClaim Studio.exe`** — that is all. No Python, Node.js, Docker or
internet connection is needed, and no installation or administrator
rights are required.

## Folder layout

```
GovClaim Studio/
  GovClaim Studio.exe
  GovClaim Studio_Data/        <- your data lives here, next to the EXE
    Database/                  all saved CGHS & Railway bills + revisions
    RateCatalogues/            the three CGHS ward workbooks (authoritative rates;
                               included in the ZIP and re-seeded if the folder is fresh)
    Documents/                 original uploaded hospital-bill PDFs
    Backups/                   backup ZIP files made by the app
    RAG/                       local search indexes (RAG/Sources = your extra docs)
    Logs/                      app.log
    Configuration/             exported settings copy
    Cache/Temp/                disposable working files (auto-cleaned; never documents)
```

**Update rule:** replacing/updating the EXE never touches
`GovClaim Studio_Data`. To move the app, copy the EXE and the data
folder together. The exact data-folder path is shown in the app under
**Data & Backup**.

## Everyday workflow

1. Double-click the EXE. The interface opens in your default browser,
   served only on this computer (`127.0.0.1`). The left navigation rail
   holds the sections: **Dashboard**, **New Bill**, **Saved Bills**,
   **Pharmacy & Consumables**, **Rate Catalogue**, **Custom Codes**,
   **Smart Search**, **Data & Backup** and **PDF Layout Settings**.
   Only the tools for the current section are shown.
   The header shows the real server state (`Server running (local)`
   once the backend is ready). The local server keeps running for
   the whole session — scrolling, switching sections, PDF generation,
   idle time or a delayed health check never stop it. A brief
   interruption shows *Reconnecting…* and recovers automatically;
   only a genuinely lost connection shows *Connection lost* with a
   **Reconnect / Restart Application** button (your current bill is
   preserved). To finish: click **Exit Application** (top-right) —
   it checks for unsaved changes, stops the local server, closes the
   database and unlocks the application folder so the folder can be
   moved or deleted normally. Closing a browser tab alone does not
   stop the server; launching the EXE again simply reopens the same
   running application. Saved data always stays in
   `GovClaim Studio_Data`.
2. **Hospital bill upload** — choose the hospital PDF. Patient details,
   items and department totals are read automatically (offline, bundled
   PDF.js). The original PDF is archived in `Documents/`.
3. Choose the ward: **General / Semi Private / Private** — rates always
   come from the ward workbooks.
4. Toggle **CGHS** / **Railway** in the New Bill toolbar (the toolbar
   above the bill shows only bill tools: scheme, upload, ward,
   medicine merge, save and Save PDF).
   - *Railway:* stored procedure factors are authoritative and are
     never re-ranked or reset automatically. Optionally, you may
     **Apply Procedure 100% / 50% / 25% Rule** applies the tier rule
     using only the codes in the supplied
     procedure workbook (Procedures + Therapy sheets, bundled
     read-only): choose the ward, review each code's priority amount
     and proposed %, then **Apply Selected Adjustments** — or Cancel.
     Codes already carrying an adjustment in the bill are preserved
     untouched, codes not in the workbook (including CC001, LB068,
     CC002 and CC003) are never changed, and Back (↶) undoes an apply.
     This option is Railway-only and never runs automatically. Pharmacy and Consumables from the uploaded bill
     are processed together (see the **Pharmacy & Consumables** section
     with category badges and filter). Pharmacy and Consumables are
     combined into **one DRGU100 entry** (no separate CNSU100 row for
     Railway). The **Railway Discount Settings** (in the New Bill side
     panel and in Pharmacy & Consumables) provide independent
     **Pharmacy Discount (%)** and **Consumables Discount (%)** controls
     (0-100%, both default to 10%, Railway only). Each net is computed
     from the original undiscounted source amounts (integer-cents,
     half-up rounding) and always recalculated from gross, so changing
     a percentage never applies a discount twice; the chosen
     percentages are saved with the bill and every revision. The main
     bill shows only the percentage line beside the single DRGU100
     entry (for example `Discount 10% Applied`, or `Pharmacy Discount
     10% | Consumables Discount 5%`). Beneath the one continuous
     PHARMACY BREAKUP annexure, the PDF prints a **PHARMACY FINANCIAL
     SUMMARY** (Pharmacy Gross, Less Pharmacy Discount, Pharmacy Net,
     Consumables Gross, Less Consumables Discount, Consumables Net,
     Final Combined DRGU100 Net Total) whose final amount always
     equals the DRGU100 amount in the main bill.
     Entries without an official package code appear as normal
     main-bill rows with a blank Package Code (no separate Other Items
     section), and Pharmacy + Consumables form one continuous
     PHARMACY BREAKUP annexure with original source rates. CGHS is
     unchanged (separate undiscounted DRGU100 and CNSU100, separate
     annexures, no discount).
     Oxygen lines map to **CC002** hours (Full Day = 24, Half Day = 12,
     explicit hours unchanged); ventilator lines map to **CC003** at
     quantity 1 per event. Combined codes such as
     `CGHS-LB068+LB075+LB126-2025` are extracted as separate codes.
   - *CGHS:* paste the portal table in the CGHS portal paste panel and
     choose **Load into Bill**: valid rows go straight into the main
     bill (Procedure Cost as Rate, portal Quantity, Adjustment Factor
     column, portal Final Total Amount — never re-adjusted or
     re-priced; repeated codes stay separate). The bill is ordered
     CC001 (ICU), WC001 (Ward Charges), CN002 (Consultation) first,
     then 100%, 50% and 25% adjustment groups, identical on screen and
     in the PDF. Tab-separated pastes, browser copies (including
     `₹ 1,500.00` with a spaced rupee sign), Indian formatting
     (`5,96,177.65`), serials like `1.` and optional headers are
     handled; any row that cannot be loaded is named in a short
     warning. A portal code not in the workbook (DRGU100, CNSU100)
     still loads with its portal values, flagged for review. Portal
     rows can be corrected directly in the bill: edit **Package Code**
     (description refreshes from the catalogue when the code matches;
     portal rate/adjustment stay unchanged) or **Qty** (amount =
     Procedure Cost × new Qty × Adjustment Factor); **Undo correction**
     on the row restores the imported portal values. Or add codes
     manually with **Code + Qty** (official workbook rates). The
     Patient Details panel stays visible while you scroll the bill.
     Pasting portal data never deletes hospital-uploaded entries:
     when the same code exists in both sources, the panel below the
     paste box (**Source reconciliation**) lists the match, or shows
     conflicting quantities/amounts with **Use Portal** / **Use
     Hospital** choices — the unused record is kept in the bill,
     held out of the total, and never double-counted. Your exact
     pasted text is kept in the paste box and saved with the bill as
     source evidence (use **Clear Portal Source** to remove it
     deliberately). If a portal code has no catalogue description,
     its Particulars stay **blank** (marked *Description Required*
     in the app only) — type the procedure name directly into the
     bill; it is saved with the bill and printed in the PDF, while
     the original pasted text is unchanged.
     Patient Details panel stays visible while you scroll the bill.
5. Check the flagged lines: red hospital-rate differences, edited rows
   (blue, with the previous value shown), and the *milaan*
   reconciliation against hospital department totals.
6. **Patient Payable** items stay visible for reconciliation inside the
   app, are **never** added to the claim total, and **never** appear in
   printed bills or generated PDFs.
7. Missing pharmacy/consumable items: use the search box (finds them in
   the current bill), or add them manually (they are highlighted).
8. Click **Save** (or **Save PDF**). The bill is saved first and only
   then does the workspace clear itself and open a fresh New Bill,
   ready for the next patient ("Bill saved successfully. A new bill is
   ready."). If saving or PDF writing fails — or you cancel the PDF
   location chooser — nothing is cleared and you can retry. **Save PDF**
   also writes the PDF file to the location you choose, archives a copy
   in `GovClaim Studio_Data/BillPDFs/`, and records the PDF path with
   the saved bill. Reopening and saving a bill again creates a new
   revision; old revisions are kept. Manage bills any time from
   **Saved Bills**, which now has separate **CGHS Bills** and
   **Railway Bills** tabs (plus the Recycle Bin): search by patient
   name, bill number or IP/BPLIP, filter by bill date and amount, then
   **View Bill**, **Open Bill**, **Edit / Revise**, **View PDF**,
   **Revision History** or move a bill to the Recycle Bin (recover it
   later, or permanently delete it as Owner Admin).

   **Finance Excel Register:** every finalized bill is automatically
   recorded in `GovClaim Studio_Data/Reports/GovClaim_Complete_Bill_Register.xlsx`
   (Executive Summary, CGHS Bills, Railway Bills, All Bills and an
   Upload and Processing Log). Use **Download Bill Register (Excel)**
   on the Dashboard or in Saved Bills to download it (or export one
   scheme / a date range). The register is regenerated from the
   database whenever needed — it is a report, never the database
   itself. The Dashboard also shows upload counts, finalized counts
   and scheme-wise claim totals for Finance.
9. Open **PDF Layout Settings** (left navigation). You will see a live
   A4 paper preview drawn with the same layout engine that writes the
   PDF: adjust the top/right/bottom/left margins by typing values or by
   dragging the dark handles on the sheet, choose page size (A4 /
   Letter / Legal) and orientation, then **Save Layout Settings** (or
   **Reset to Default** for the reference hospital layout: A4 portrait,
   left 12 mm, right 11 mm, top 44.2 mm, bottom 69 mm). Then **Save PDF**
   in New Bill — it writes the complete PDF file directly to the folder
   you choose (no browser Print dialog, no browser headers/footers or
   URLs in the file), saves the bill to the database and then opens a
   fresh New Bill. The file name is generated from the bill itself, e.g.
   `BPLIP44061_MR._SANTOSH_KUMAR_SHARMA_33538_05-12-2026.pdf`.

## Medicine merging

With **Medicine merge** on, pharmacy items merge only when the *exactly
same normalized full name* **and the same source rate** match. A merged
entry always stays at the **first occurrence** of that medicine in the
original hospital bill: quantities and amounts from later duplicates are
added there and the later display rows are removed. The list is never
alphabetically sorted — it keeps the original hospital order, and the
displayed serial numbers are a fresh sequence (1, 2, 3…) matching that
order (continuing across PDF pages). The original hospital serial numbers
are kept internally on each record for audit/traceability. When the
same name appears at different source rates, the entries stay **separate
by default** (on screen and in the PDF, with their original rates) — the
app shows a review note and you may choose **Merge Manually** (after a
confirmation showing the weighted-rate result) or **Keep Separate**.
Manual merges use the weighted average `total amount / total quantity`
with decimal-safe (paise-integer) arithmetic and keep every source row
in the bill history. Different strengths, formulations or dosage forms
are different full names and are never merged (similar names are only
flagged for manual checking). Merging never changes any total, and no
internal review labels ever appear in the generated PDF.

### Pharmacy source data and hospital-format breakup (2.0.0, refined 2.1.0)

When a hospital bill PDF is uploaded, every pharmacy/consumable entry
keeps **all of its original identifiers**: serial number, numeric Item
Code, HSN, PMIS identifier, discount %, quantity, unit rate and amount
(with the source page). Identifiers that are not printed on the hospital
bill stay blank — they are never invented. They are preserved through
normalization, merging, saving, reopening and PDF generation. On a
merged row every source item code, HSN, PMIS reference and serial number
is retained (shown in full in the breakdown; the on-screen breakdown can
be expanded to inspect each source record).

The same single merged presentation is used on screen, in the saved bill
and in the generated PDF — the PDF never prints the unmerged source rows
when merge is on. Rows keep their original hospital order (merged entries
sit at their first occurrence), and both the screen and the PDF show
fresh sequential serial numbers matching that order. Entries with the same name and rate but **different
HSN codes** are not auto-merged.

In the generated PDF the pharmacy section now follows the original
hospital layout: the department heading (for example
**IP Pharmacy (999311)**) with columns **SL. No. | Item Code |
Particulars / Item Name | Qty | Rate | Discount (%) | Amount**. Under
each item name, the HSN/PMIS line is printed in smaller text (for
example `HSN: 90183100 | PMIS: PMIS404986568`). Headers repeat on every
page and the section subtotal is the exact sum of the merged rows.

## Items without CGHS Code (CGHS only, 2.2.0)

Hospital bills sometimes contain services or charges that have no
applicable CGHS package code. Such entries are collected in the
**Items without CGHS Code** panel (below the bill preview). Their
Package Code stays **blank** — the application never invents or
auto-assigns a code.

For each item you can:

- **Edit** — change the Particular/Description, Rate (₹), Quantity and
  Source/Remarks. The Amount recalculates immediately (decimal-safe);
  the original extracted values are preserved and shown under the item.
  If you later verify a genuine catalogue code, type it in the optional
  Verified Package Code field: it is accepted only if it exists in the
  official/custom catalogue, and the item then becomes a normal coded
  main-bill row. Any other text is refused with a note.
- **Remove** (with confirmation) — the item leaves the bill total and
  every PDF, but its source record is retained. **Undo Remove**
  restores it.
- **Choose where it appears** (“Show in”):
  - *Other Items section* (default, unchanged totals): shown in the
    separate OTHER ITEMS annexure with its own subtotal; not added to
    the main total.
  - *Include in Main Bill*: shown as a blank-code row in the main bill
    with its real description, rate and quantity, and counted exactly
    once in the main total and amount-in-words.
  - *Exclude from Final Claim*: kept internally only; it appears in
    neither the PDF nor any total.

**+ Add Other Item** lets you add a codeless charge manually
(description, rate, quantity, auto-calculated amount, source/remarks).

All operations (additions, edits, removals, restorations and placement
choices) are saved with the bill; reopening restores the exact state,
and saving a changed reopened bill creates a new revision. This panel
is **CGHS only** — Railway bills are completely unaffected.

## CGHS portal codes, ward detection and Reset Current Bill (2.3.0)

**Every valid portal package code is kept.** The portal's Package Code
column is authoritative: a code is never rejected for a letter suffix
(such as **OP100R**), extra letters (IMOP09U100), or because it is not
in the official catalogue. If no description is found, the row is
loaded with its exact code, rate, quantity, adjustment and amount and
a blank, editable Particulars — nothing is invented, and no two
different codes are ever merged.

**Automatic ward detection.** When portal data is pasted, each coded
row's Procedure Cost is compared with the matching code's rates in
the three official ward workbooks (General / Semi-Private / Private;
a documented ₹1.00 rounding tolerance is allowed). If all reliable
matches point to one ward, that ward is selected automatically and a
message explains the evidence codes. If codes point to different
wards you will see **Mixed Ward Evidence — Review Required**; if the
rates are equal in every ward or no code matches, the current
selection is kept and you choose manually. Detection never changes
any imported portal value.

**Manual ward switching now reprices portal-imported rows.** Changing
the ward after an import recalculates every portal row found in the
selected workbook as: *workbook rate × original portal quantity ×
original adjustment factor* (the adjustment is applied exactly once,
always from the originals — never from a previously recalculated
amount). Rate, package cost, final amount, bill total, amount in
words, the saved bill and the PDF all update together. Original
portal values (code, rate, quantity, package cost, adjustment,
final amount) stay preserved on the row alongside the current ward
values, and the exact ward state is restored when the bill is
reopened. A code with no workbook rate (for example OP100R) keeps its
portal rate and is marked **Portal Rate — Catalogue Match
Unavailable**; it never blocks other rows from being repriced.

**Reset Current Bill** (New Bill toolbar) prepares a fresh workspace
for a new patient. It always asks for confirmation first — including
a clear warning when the current bill has unsaved changes — and it
never runs while a save or PDF export is in progress. It clears the
current bill's patient details, uploaded-document references,
extracted and portal rows, pharmacy/consumables working data, other
items, manual corrections and undo state. **Previously saved bills,
revisions, the Excel register, backups, custom codes, settings and
the data folder are never deleted** — a saved bill can only be changed
or deleted through Saved Bills management. After resetting you will
see: *New Bill workspace is ready.*

## Owner security, custom codes and code review

The application owner is fixed as **Vishal Chauhan Admin** and cannot be
edited in any setting. On first use, open **Data & Backup** and set an
Owner Admin password (stored only as a salted PBKDF2 hash — never in
plain text, and there is no default password). Ordinary bill work never
asks for it; it is required only for permanent bill deletion, custom-code
changes, and backup restore. If you forget it, close the app and run
`GovClaim Studio.exe --reset-owner-password` from a command prompt next
to the EXE — physical access to your folder is required, and the old
password is never shown.

**Custom Codes** (Owner Admin) lets you add extra codes that are not in
the official ward workbooks, with per-ward rates, unit, source, effective
date and notes. They are always labelled *Owner Admin Custom Code* —
never as official CGHS codes — and can be deactivated without changing
bills saved earlier (saved bills keep their own rate snapshot).

**Code Review** lists every code used in the current bill with its
source description, whether it exists in the official catalogue, the
selected ward and its rate. Missing/unverified codes can be added as a
custom code or left unresolved; rates are never invented, and the
official workbooks are never modified.

## Smart Search (offline)

**Smart Search** section (left navigation). Type a code, a medicine/item name
(with brand/strength), or a question about the app. Results show:

- **Catalogue matches** — code, description and ward rates copied
  verbatim from the workbooks (with workbook + row evidence), each
  labelled *Official Workbook Match*. Code, description, selected
  ward rate and quantity are editable; nothing is added until you
  press **Add to Bill**. An edited rate is recorded as a manual
  override on the row (with the original suggestion preserved), never
  as an official rate. US001–US004 are flagged
  **Unlisted** (no CGHS rate exists — never invent one).
- **Your approved mappings** — decisions you explicitly remembered via
  *Remember Approved Mapping for This Name*. A remembered manual rate
  stays a labelled override and never replaces an official workbook rate.
- **Current bill pages** — only this bill's own pages, with page numbers.
- **Help references** — workflow and safety explanations.

Smart Search never changes a bill by itself, never merges rates, and
never looks at another patient's documents. See `RAG_ARCHITECTURE.md`.

To add your own approved reference documents (internal instructions,
saved notes): copy `.md`, `.txt` or `.csv` files into
`GovClaim Studio_Data/RAG/Sources/` and click **Rebuild search index** in Data & Backup.

## Backup and restore

## Railway Hospital Original Format (2.8.1)

The Hospital Original Format PDF follows the exact hospital HIS
template: a Bill-of-Supply first page (GSTIN/reference line, patient
header block, three-column Service Summary), the financial-summary
second page, then department-wise detail pages in the original order
with the hospital's own column layouts, followed by the DRGU100
summary block and any Profile Breakup. Only values actually present
in the uploaded hospital bill are printed - blank fields stay blank,
nothing is invented. Patient Payable entries never appear in the
claim document (the original PDF is preserved separately).

Railway bills offer **two output formats** with identical
calculations. In **New Bill** (Railway only), the toolbar's
**Bill Output Format** selector chooses:

- **GovClaim Standard Format** — the existing layout, unchanged.
- **Hospital Original Format** — the uploaded hospital bill itself,
  opened as a single editable document in its original section
  order (Consultation, Laboratory/Investigations, Radiology,
  Procedures, IP Pharmacy, Consumables, Other Items and any
  hospital-specific sections), rebuilt from the extracted structured
  data. The untouched original PDF is stored separately and never
  modified; this editable document is a working copy.

Both formats run the same Railway engine — pharmacy + consumables
combined into a single **DRGU100** (no separate CNSU100), adjustable
Pharmacy/Consumables discounts applied once from gross amounts,
CC002 Oxygen (Full Day = 24 hours, Half Day = 12 hours, explicit hours
as supplied), CC003 Ventilator exactly once, and the optional manual
100/50/25 procedure rule — so identical bill data always produces the
identical total in either format. Switching format never changes any
calculation; the choice is saved with the bill and restored on reopen
(a saved Hospital-format bill never silently becomes Standard).
**CGHS is completely unaffected.**

**Editing.** Click any entry in the document and a small editor opens
right there — Description, Package Code (Item Code for
pharmacy/consumables), Quantity, Save Correction, Cancel and Undo.
Corrected values appear at the same position; nothing moves to a
separate panel. The toolbar above the document offers Undo, Redo,
Merge Selected, + Add Code / Qty, Save and Save PDF. Removed entries
and the hospital's *Patient Payable* section never appear in the
edited bill, its totals or the generated PDF. Every change is
audit-logged with the original values preserved (expand *Original*
inside an entry's editor to inspect a source record). Increasing a
quantity above the source quantity and adding a new entry ask for a
reason, which is required — the reason, revision, user and source row
are stored in the entry's audit trail.

**Duplicates are never merged automatically.** The whole bill is
reviewed for duplicate candidates — investigations by exact verified
code, and pharmacy/consumables by complete item identity (full
normalized description including strength/formulation/brand, unit
rate, HSN, adjustment % and item code) across all source pages. When
eligible candidates are found the document asks: *"Duplicate entries found. Would you like to merge them?"* listing every original entry
(quantity, rate, source amount, HSN, all PMIS identifiers, source
page) and the proposed combined quantity and amount, with three
choices — **Merge Selected**, **Keep Separate** and **Cancel**.
Confirmed merges are placed at the first original source position
with quantities and amounts combined exactly; every PMIS identifier,
HSN and source record is preserved and **Undo Merge** restores the
separate entries. Different PMIS identifiers may be preserved
together in an approved merge; differing source rates (for example
₹27.94 ×5 and ₹27.93 ×10 of the same medicine), different HSNs,
different item codes or different discounts are **never** merged or
averaged — they are flagged in the prompt with the reason and kept
separate. Combined package codes (for example IRON Profile
LB068+LB075+LB126) remain a single entry at the catalogue sum.
Section identifiers such as (999311) are shown only where the source
bill actually supports them.

**Quantities, rates and adjustments (2.6.1 integrity rules).** The
quantity extracted from the hospital PDF is never overwritten — if
*rate × quantity × (1 − discount)* does not match the billed amount,
the row is flagged *⚠ verify source amount* and both values are kept
for your review. If a code has no rate in the selected ward's workbook,
the entry is marked **Ward Rate Unavailable — Review Required** (in the
document banner, on the row and in the PDF) instead of being silently
claimed at zero: open the entry to approve a manual rate, confirm
**Use Hospital Source Amount**, or correct the code via Smart Search.
Combined codes are checked component by component. Adjustment factors
belong to each source entry, so the same code at 100%, 50% and 25% on
different rows stays independent after edits, saving and PDF
generation. Sub-department headings (for example Microbiology under
Investigations) and original serial numbers are retained in the
document. CGHS portal paste also accepts pipe-delimited
(Markdown-style) tables.

**Adding a code.** *+ Add Code / Qty* opens a small inline form
(Package Code, Quantity, Section). The selected-ward corrigendum
rate and official description are used when the code is found; the
entry is inserted into the chosen section and totals update. An
unknown code shows a clear warning — no rate is ever invented — and
Smart Search can be used to review suggestions before adding.

**Output.** Save PDF in Hospital Original Format regenerates a
hospital-style document from the corrected structured data: original
sections and entries in order, confirmed merges and added entries,
removed entries and Patient Payable absent, recalculated section and
bill totals, a single DRGU100 line where pharmacy/consumables apply,
amount in words and the authorised-signatory line. It is headed
“Revised Bill - Rev N”; the original uploaded PDF remains available
separately, untouched. No signatures, stamps or approvals are ever
invented.

**Format Settings.** The toolbar's **Format Settings** button opens a
panel beside the document with a live preview (the same renderer as
Save PDF): paper size (Letter/A4/Legal), orientation, margins, page
border, heading/department/table/identifier font sizes, row and
section spacing, display toggles (barcodes, CGHS second line, Doctor,
Start/End dates, Order No., HSN, PMIS, Bed Details), and per-department
show/hide (printed detail pages only — rows and totals are unchanged)
with reordering, Restore Source Sequence and Reset to Hospital
Default. **Save Format** stores the settings with the bill's next
saved revision; **Cancel** discards draft changes. Display settings
never change any amount.

In **Data & Backup**: the data-folder path, bill/revision counts and
sizes are shown. **Create backup** creates a dated ZIP in `Backups/`
(database, settings, workbooks, documents) with a SHA-256 manifest.
**Restore** first verifies checksums and database integrity,
automatically makes a pre-restore backup, and only then restores — so a
restore can itself be undone. Full details: `BACKUP_AND_RESTORE.md`.

Tip: also copy the whole `GovClaim Studio_Data` folder to another drive
now and then. It is the complete application state.

## Troubleshooting

- *Browser didn't open:* the app log (`Logs/app.log`) shows the local
  address; paste it into the browser. The app only listens on this
  computer, never on the network.
- *“Code not in rate list” / unverified code:* open **Code Review**.
  The code is not in the official billing table — verify it, add it as an
  Owner Admin custom code with explicit rates, or leave it unresolved.
  No rate is ever invented.
- *Milaan difference:* a department line was missed at upload, or a
  Patient Payable line is mixed in — the panel shows the exact gap.
- *Self-check:* run `GovClaim Studio.exe --selftest` from a command
  prompt to verify the installation end-to-end (exit code 0 = healthy).

## Privacy

Everything runs offline on this computer. Patient documents, rates and
search indexes stay in `GovClaim Studio_Data`. Nothing is transmitted to
any cloud service, and there is no account or licence server.
