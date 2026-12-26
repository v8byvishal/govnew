"""Finance Bill Register (.xlsx) generation — standard library only.

Writes a real Office Open XML workbook (zip of XML parts) with five
sheets: Executive Summary, CGHS Bills, Railway Bills, All Bills and
Upload and Processing Log. The workbook is a *derived report*: the
SQLite database (`govclaim_store`) stays the single source of truth,
and `build_register` can regenerate the file from it at any time.

No third-party dependency is used, so the packaged EXE does not grow.
"""
import datetime as _dt
import io
import zipfile
from xml.sax.saxutils import escape

WARD_NAMES = {0: "General", 1: "Semi-Private", 2: "Private",
              "0": "General", "1": "Semi-Private", "2": "Private"}
EXCEL_EPOCH = _dt.datetime(1899, 12, 30)

# Style indexes (see _styles_xml)
S_DEFAULT, S_TITLE, S_SUBHEAD, S_HEADER, S_MONEY, S_DATE, S_INT, S_LABEL = range(8)


def _excel_serial(value):
    if isinstance(value, _dt.datetime):
        delta = value - EXCEL_EPOCH
    elif isinstance(value, _dt.date):
        delta = _dt.datetime(value.year, value.month, value.day) - EXCEL_EPOCH
    else:
        return None
    return delta.days + delta.seconds / 86400.0


def _col_letter(index):
    letters = ""
    index += 1
    while index:
        index, rem = divmod(index - 1, 26)
        letters = chr(65 + rem) + letters
    return letters


def _cell_xml(ref, value, style):
    sattr = f' s="{style}"' if style else ""
    if value is None or value == "":
        return f'<c r="{ref}"{sattr}/>'
    if isinstance(value, bool):
        return f'<c r="{ref}"{sattr} t="inlineStr"><is><t>{1 if value else 0}</t></is></c>'
    if isinstance(value, (_dt.datetime, _dt.date)):
        serial = _excel_serial(value)
        return f'<c r="{ref}"{sattr}><v>{serial:.6f}</v></c>'
    if isinstance(value, (int, float)):
        return f'<c r="{ref}"{sattr}><v>{value!r}</v></c>'
    return f'<c r="{ref}"{sattr} t="inlineStr"><is><t xml:space="preserve">{escape(str(value))}</t></is></c>'


def _sheet_xml(sheet):
    rows = sheet["rows"]
    widths = sheet.get("widths") or []
    parts = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
             '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
             'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">']
    if widths:
        parts.append("<cols>" + "".join(
            f'<col min="{i + 1}" max="{i + 1}" width="{w}" customWidth="1"/>'
            for i, w in enumerate(widths)) + "</cols>")
    freeze = sheet.get("freeze", 0)
    if freeze:
        parts.append(
            '<sheetViews><sheetView workbookViewId="0">'
            f'<pane ySplit="{freeze}" topLeftCell="A{freeze + 1}" activePane="bottomLeft" state="frozen"/>'
            '<selection pane="bottomLeft" activeCell="A1" sqref="A1"/></sheetView></sheetViews>')
    if sheet.get("protect"):
        parts.append('<sheetProtection sheet="1" objects="1" scenarios="1"/>')
    parts.append("<sheetData>")
    for r_idx, row in enumerate(rows, start=1):
        parts.append(f'<row r="{r_idx}">')
        for c_idx, cell in enumerate(row):
            if isinstance(cell, tuple):
                value, style = cell
            else:
                value, style = cell, S_DEFAULT
            parts.append(_cell_xml(f"{_col_letter(c_idx)}{r_idx}", value, style))
        parts.append("</row>")
    parts.append("</sheetData>")
    filt = sheet.get("filter")
    if filt:
        parts.append(f'<autoFilter ref="{filt}"/>')
    parts.append("</worksheet>")
    return "".join(parts)


def _styles_xml():
    return ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            '<numFmts count="2">'
            '<numFmt numFmtId="164" formatCode="₹ #,##0.00"/>'
            '<numFmt numFmtId="165" formatCode="dd-mmm-yyyy"/>'
            '</numFmts>'
            '<fonts count="3">'
            '<font><sz val="11"/><name val="Calibri"/></font>'
            '<font><b/><sz val="14"/><name val="Calibri"/></font>'
            '<font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font>'
            '</fonts>'
            '<fills count="3">'
            '<fill><patternFill patternType="none"/></fill>'
            '<fill><patternFill patternType="gray125"/></fill>'
            '<fill><patternFill patternType="solid"><fgColor rgb="FF305496"/>'
            '<bgColor indexed="64"/></patternFill></fill>'
            '</fills>'
            '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
            '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
            '<cellXfs count="8">'
            '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
            '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
            '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
            '<xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1">'
            '<alignment horizontal="center" vertical="center" wrapText="1"/></xf>'
            '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
            '<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
            '<xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
            '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
            '</cellXfs>'
            '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
            '</styleSheet>')


def write_workbook(sheets):
    """sheets: [{name, rows, widths, freeze, filter, protect}] -> bytes"""
    buf = io.BytesIO()
    overrides = "".join(
        f'<Override PartName="/xl/worksheets/sheet{i + 1}.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
        for i in range(len(sheets)))
    content_types = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
        f'{overrides}</Types>')
    root_rels = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                 '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                 '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
                 '</Relationships>')
    sheet_tags = "".join(
        f'<sheet name="{escape(s["name"])}" sheetId="{i + 1}" r:id="rId{i + 1}"/>'
        for i, s in enumerate(sheets))
    workbook_xml = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
                    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
                    f'<sheets>{sheet_tags}</sheets></workbook>')
    wb_rels = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
               '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
               + "".join(
                   f'<Relationship Id="rId{i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet{i + 1}.xml"/>'
                   for i in range(len(sheets)))
               + f'<Relationship Id="rId{len(sheets) + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
               '</Relationships>')
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", content_types)
        z.writestr("_rels/.rels", root_rels)
        z.writestr("xl/workbook.xml", workbook_xml)
        z.writestr("xl/_rels/workbook.xml.rels", wb_rels)
        z.writestr("xl/styles.xml", _styles_xml())
        for i, s in enumerate(sheets):
            z.writestr(f"xl/worksheets/sheet{i + 1}.xml", _sheet_xml(s))
    return buf.getvalue()


# --------------------------------------------------------------------------
# Register assembly from store data
# --------------------------------------------------------------------------

def parse_date(value):
    """Best-effort parse of stored date strings into date/datetime."""
    if not value:
        return None
    text = str(value).strip()
    for fmt in ("%d/%m/%Y %I:%M %p", "%d/%m/%Y %H:%M", "%d/%m/%Y",
                "%d-%m-%Y", "%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%d"):
        try:
            parsed = _dt.datetime.strptime(text, fmt)
            return parsed.date() if "%H" not in fmt and "%I" not in fmt else parsed
        except ValueError:
            continue
    return None


def _ward_label(ward):
    return WARD_NAMES.get(ward, "" if ward is None else str(ward))


def _status_of(bill):
    if bill.get("deleted_at"):
        return "Deleted"
    return "Revised" if int(bill.get("rev") or 1) > 1 else "Finalized"


def _filter_bills(bills, scheme=None, date_from=None, date_to=None):
    out = []
    for b in bills:
        if scheme and b.get("scheme") != scheme:
            continue
        bd = parse_date(b.get("bill_date")) or parse_date(b.get("at"))
        if date_from and (bd is None or (bd.date() if isinstance(bd, _dt.datetime) else bd) < date_from):
            continue
        if date_to and (bd is None or (bd.date() if isinstance(bd, _dt.datetime) else bd) > date_to):
            continue
        out.append(b)
    return out


def _bill_row(bill, upload_by_uid, scheme_col=False, railway_extra=False):
    uid = bill.get("uid") or f"{bill.get('scheme')}:{bill.get('bill')}"
    up = upload_by_uid.get(uid) or {}
    row = []
    if scheme_col:
        row.append(bill.get("scheme") or "")
    row += [
        bill.get("bill") or "",
        bill.get("name") or "",
        bill.get("ip") or "",
        (parse_date(bill.get("bill_date")), S_DATE),
        (parse_date(bill.get("doa")), S_DATE),
        (parse_date(bill.get("dod")), S_DATE),
        _ward_label(bill.get("ward")),
        (parse_date(up.get("uploaded_at")), S_DATE),
        (parse_date(bill.get("at")), S_DATE),
        (float(bill.get("total") or 0), S_MONEY),
        (int(bill.get("rev") or 1), S_INT),
        _status_of(bill),
        bill.get("pdf_path") or bill.get("pdf_rel") or "",
    ]
    if railway_extra:
        row += [
            (float(bill.get("drgu100") or 0), S_MONEY),
            (float(bill.get("pharm_disc") or 0), S_INT),
            (float(bill.get("cons_disc") or 0), S_INT),
        ]
    return row


BILL_HEADERS = ["Bill Number", "Patient Name", "IP/BPLIP", "Bill Date", "DOA", "DOD",
                "Ward", "Upload Date", "Finalization Date", "Final Claim Amount",
                "Saved Revision Number", "Status", "PDF File Location"]
RAILWAY_EXTRA_HEADERS = ["DRGU100 Amount", "Pharmacy Discount %", "Consumables Discount %"]
BILL_WIDTHS = [14, 26, 14, 12, 12, 12, 14, 13, 14, 17, 12, 11, 34]
RAILWAY_WIDTHS = BILL_WIDTHS + [15, 13, 14]


def build_register(data, scheme=None, date_from=None, date_to=None, generated_at=None):
    """Return xlsx bytes for the given register slice."""
    bills = _filter_bills(data.get("bills") or [], scheme, date_from, date_to)
    uploads = data.get("uploads") or []
    if scheme:
        uploads = [u for u in uploads if not u.get("scheme") or u.get("scheme") == scheme]
    if date_from or date_to:
        kept = []
        for u in uploads:
            d = parse_date(u.get("uploaded_at"))
            dd = d.date() if isinstance(d, _dt.datetime) else d
            if date_from and (dd is None or dd < date_from):
                continue
            if date_to and (dd is None or dd > date_to):
                continue
            kept.append(u)
        uploads = kept
    upload_by_uid = {}
    for u in uploads:
        if u.get("bill_uid"):
            upload_by_uid[u["bill_uid"]] = u  # latest wins (rows are id-ordered)

    active = [b for b in bills if not b.get("deleted_at")]
    cghs = [b for b in active if b.get("scheme") == "CGHS"]
    rail = [b for b in active if b.get("scheme") == "Railway"]
    sum_cghs = round(sum(float(b["total"] or 0) for b in cghs), 2)
    sum_rail = round(sum(float(b["total"] or 0) for b in rail), 2)
    now = generated_at or _dt.datetime.now()
    scope = ("All schemes" if not scheme else scheme)

    # --- Executive Summary ---
    def _period_rows(keyfn):
        buckets = {}
        for b in active:
            key = keyfn(b)
            if not key:
                continue
            cell = buckets.setdefault(key, {"CGHS": [0, 0.0], "Railway": [0, 0.0]})
            cell[b["scheme"]][0] += 1
            cell[b["scheme"]][1] += float(b["total"] or 0)
        return buckets

    monthly = _period_rows(lambda b: str(b.get("at") or "")[:7] if len(str(b.get("at") or "")) >= 7 else "")
    yearly = _period_rows(lambda b: str(b.get("at") or "")[:4] if len(str(b.get("at") or "")) >= 4 else "")
    summary_rows = [
        [("GovClaim Studio - Complete Bill Register", S_TITLE)],
        [f"Executive Summary ({scope}) - generated {now.strftime('%d-%m-%Y %H:%M')}"],
        [],
        [("Total finalized bills", S_LABEL), (len(active), S_INT)],
        [("Total CGHS bills", S_LABEL), (len(cghs), S_INT)],
        [("Total Railway bills", S_LABEL), (len(rail), S_INT)],
        [("Total CGHS amount", S_LABEL), (sum_cghs, S_MONEY)],
        [("Total Railway amount", S_LABEL), (sum_rail, S_MONEY)],
        [("Combined total amount", S_LABEL), (round(sum_cghs + sum_rail, 2), S_MONEY)],
        [],
        [("Hospital document upload attempts", S_LABEL), (len(uploads), S_INT)],
        [("Uploads linked to finalized bills", S_LABEL),
         (sum(1 for u in uploads if u.get("status") == "finalized"), S_INT)],
        [("Uploads not yet finalized", S_LABEL),
         (sum(1 for u in uploads if u.get("status") != "finalized"), S_INT)],
        [],
        [("Month-wise summary (by finalization date)", S_SUBHEAD)],
        [("Month", S_HEADER), ("CGHS Bills", S_HEADER), ("CGHS Amount", S_HEADER),
         ("Railway Bills", S_HEADER), ("Railway Amount", S_HEADER),
         ("Total Bills", S_HEADER), ("Total Amount", S_HEADER)],
    ]
    for key in sorted(monthly):
        c = monthly[key]
        summary_rows.append([
            key,
            (c["CGHS"][0], S_INT), (round(c["CGHS"][1], 2), S_MONEY),
            (c["Railway"][0], S_INT), (round(c["Railway"][1], 2), S_MONEY),
            (c["CGHS"][0] + c["Railway"][0], S_INT),
            (round(c["CGHS"][1] + c["Railway"][1], 2), S_MONEY)])
    summary_rows += [
        [],
        [("Year-wise summary", S_SUBHEAD)],
        [("Year", S_HEADER), ("CGHS Bills", S_HEADER), ("CGHS Amount", S_HEADER),
         ("Railway Bills", S_HEADER), ("Railway Amount", S_HEADER),
         ("Total Bills", S_HEADER), ("Total Amount", S_HEADER)],
    ]
    for key in sorted(yearly):
        c = yearly[key]
        summary_rows.append([
            key,
            (c["CGHS"][0], S_INT), (round(c["CGHS"][1], 2), S_MONEY),
            (c["Railway"][0], S_INT), (round(c["Railway"][1], 2), S_MONEY),
            (c["CGHS"][0] + c["Railway"][0], S_INT),
            (round(c["CGHS"][1] + c["Railway"][1], 2), S_MONEY)])
    sheets = [{"name": "Executive Summary", "rows": summary_rows,
               "widths": [34, 14, 16, 14, 16, 12, 16], "freeze": 0, "filter": None,
               "protect": False}]

    def data_sheet(name, bill_list, headers, widths, scheme_col=False, railway_extra=False):
        rows = [[(f"GovClaim Studio - {name}", S_TITLE)],
                [f"Generated {now.strftime('%d-%m-%Y %H:%M')}"]]
        hdr = (["Scheme"] if scheme_col else []) + list(headers)
        rows.append([(h, S_HEADER) for h in hdr])
        for b in bill_list:
            rows.append(_bill_row(b, upload_by_uid, scheme_col, railway_extra))
        last_col = _col_letter(len(hdr) - 1)
        return {"name": name, "rows": rows, "widths": widths,
                "freeze": 3, "filter": f"A3:{last_col}{3 + len(bill_list)}",
                "protect": True}

    all_bills_sorted = sorted(bills, key=lambda b: (str(b.get("at") or ""), b.get("id") or 0))
    if scheme in (None, "CGHS"):
        sheets.append(data_sheet("CGHS Bills",
                                 [b for b in all_bills_sorted if b.get("scheme") == "CGHS"],
                                 BILL_HEADERS, BILL_WIDTHS))
    if scheme in (None, "Railway"):
        sheets.append(data_sheet("Railway Bills",
                                 [b for b in all_bills_sorted if b.get("scheme") == "Railway"],
                                 BILL_HEADERS + RAILWAY_EXTRA_HEADERS, RAILWAY_WIDTHS,
                                 railway_extra=True))
    sheets.append(data_sheet("All Bills", all_bills_sorted,
                             BILL_HEADERS, [10] + BILL_WIDTHS, scheme_col=True))

    log_headers = ["Upload ID", "Source Document", "Scheme", "Upload Date & Time",
                   "Processing Status", "Finalization Status", "Unique Bill ID",
                   "Bill Number", "Related Final PDF"]
    log_rows = [[("GovClaim Studio - Upload and Processing Log", S_TITLE)],
                [f"Generated {now.strftime('%d-%m-%Y %H:%M')}"],
                [(h, S_HEADER) for h in log_headers]]
    for u in uploads:
        log_rows.append([
            (int(u.get("id") or 0), S_INT),
            u.get("filename") or "",
            u.get("scheme") or "",
            (parse_date(u.get("uploaded_at")), S_DATE),
            u.get("status") or "",
            "Finalized" if u.get("status") == "finalized" else "Not finalized",
            u.get("bill_uid") or "",
            u.get("bill_number") or "",
            u.get("pdf_rel") or "",
        ])
    sheets.append({"name": "Upload and Processing Log", "rows": log_rows,
                   "widths": [10, 30, 10, 16, 14, 15, 20, 14, 34],
                   "freeze": 3,
                   "filter": f"A3:I{3 + len(uploads)}", "protect": True})
    return write_workbook(sheets)


def register_filename(scheme=None):
    if scheme == "CGHS":
        return "GovClaim_CGHS_Bill_Register.xlsx"
    if scheme == "Railway":
        return "GovClaim_Railway_Bill_Register.xlsx"
    return "GovClaim_Complete_Bill_Register.xlsx"
