"""Minimal, dependency-free reader for the three authoritative CGHS workbooks.

The workbooks use inline strings (no sharedStrings.xml), so a small
xml.etree reader is enough and keeps the shipped EXE free of openpyxl.
Rows are returned with their 1-based sheet row number so every catalogue
entry can cite its exact source cell row.
"""
import re
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
CODE_RE = re.compile(r"^[A-Z]{2,3}\d{3}(?:U\d+)?$")
WARDS = ["General", "Semi Private", "Private"]
_FILES = {
    0: "Cghs_Rate_GENERAL_WARD.xlsx",
    1: "CGHS_SEMI_PRIVATE_WARD.xlsx",
    2: "CGHS_PRIVATE_WARD.xlsx",
}


def ward_files(base):
    """Return {ward_index: Path} for the workbook file names we ship/expect."""
    base = Path(base)
    return {i: base / name for i, name in _FILES.items()}


def _sheet_rows(path):
    with zipfile.ZipFile(path) as z:
        root = ET.fromstring(z.read("xl/worksheets/sheet1.xml"))
    out = []
    for r in root.iter(NS + "row"):
        vals = []
        for c in r:
            text = "".join(t.text or "" for t in c.iter(NS + "t"))
            v = c.find(NS + "v")
            if v is not None and v.text:
                text = v.text
            vals.append(text)
        out.append((int(r.get("r", len(out) + 1)), vals))
    return out


def read_workbook(path):
    """Return {code: {desc, speciality, rate(None if Unlisted), sourceRow, sourceFile}}."""
    path = Path(path)
    result = {}
    for rownum, vals in _sheet_rows(path):
        if len(vals) < 8:
            continue
        code = vals[6].strip()
        if not CODE_RE.match(code):
            continue
        raw_rate = vals[7].strip()
        try:
            rate = float(raw_rate)
        except ValueError:
            rate = None  # e.g. "Unlisted.00" for US001-US004
        result[code] = {
            "desc": vals[1].strip(),
            "speciality": vals[2].strip(),
            "rate": rate,
            "sourceRow": rownum,
            "sourceFile": path.name,
        }
    return result


def merged_catalogue(base):
    """Merge the three ward workbooks into {code: entry with rates[3]}.

    A code missing from a workbook, or listed without a numeric rate in
    that workbook, keeps rate=None for that ward -- never invented.
    """
    files = ward_files(base)
    per_ward = {}
    for idx in range(3):
        p = files[idx]
        per_ward[idx] = read_workbook(p) if p.exists() else {}
    codes = sorted(set().union(*[set(w) for w in per_ward.values()])) if per_ward else []
    catalogue = {}
    for code in codes:
        base_entry = next(per_ward[i][code] for i in range(3) if code in per_ward[i])
        rates, source_rows, sources = [], [], []
        for i in range(3):
            e = per_ward[i].get(code)
            rates.append(e["rate"] if e else None)
            source_rows.append(e["sourceRow"] if e else None)
            sources.append(e["sourceFile"] if e else None)
        catalogue[code] = {
            "desc": base_entry["desc"],
            "speciality": base_entry["speciality"],
            "rates": rates,
            "sourceRows": source_rows,
            "sources": sources,
            "unlisted": all(r is None for r in rates),
        }
    return catalogue
