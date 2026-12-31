"""Exhaustive v1.7.0 catalogue audit generator (stdlib only).

Independently reads the three official ward workbooks row by row and
produces, under docs/V170_AUDIT/:
  catalogue_general.csv / catalogue_semi_private.csv / catalogue_private.csv
      every code with description, speciality, source row, rate cell
      exactly as stored (numeric, Unlisted, or non-numeric text verbatim)
  code_comparison.json - cross-ward code/description/status comparison,
      bundled-index and embedded-table reconciliation, OG014 deep dive
  OG014_INVESTIGATION.md, SUMMARY.md

Nothing is repaired or invented: missing/Unlisted/non-numeric cells are
reported verbatim. Run: python tools/catalogue_audit.py
"""
import csv
import hashlib
import json
import re
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from xlsx_rates import CODE_RE, _sheet_rows, merged_catalogue, read_workbook, ward_files  # noqa: E402

OUT = ROOT / "docs" / "V170_AUDIT"
EXPECTED_SHA = {
    0: "4b6541d6995f607f3ae217a509fac220f0b15ecbc99be4246c984fb5d91665a4",
    1: "e493be2a5e8c4669b939a436bb06ee1bc810cd0339849eb617848ff4980fee46",
    2: "b95e0e48d0341f171759eaebcbff4d228ebfa27c692b6f8bf16aaccd5bbd3cfa",
}
WARD_NAMES = ["general", "semi_private", "private"]


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def status_of(entry):
    if entry["rate"] is not None:
        return "numeric"
    if entry["rateText"] is None:
        return "unlisted"
    return "non_numeric_text"


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    files = ward_files(ROOT / "resources" / "RateCatalogues")
    per_ward = {}
    summary = {"workbooks": {}, "comparison": {}}
    all_codes = set()
    for ward in range(3):
        path = files[ward]
        digest = sha256(path)
        # Raw scan (duplicates/non-code rows are invisible in a dict).
        seen = Counter()
        skipped = 0
        code_rows = 0
        for _rownum, vals in _sheet_rows(path):
            if len(vals) < 8:
                skipped += 1
                continue
            code = vals[6].strip()
            if not CODE_RE.match(code):
                skipped += 1
                continue
            code_rows += 1
            seen[code] += 1
        book = read_workbook(path)
        per_ward[ward] = book
        all_codes |= set(book)
        statuses = Counter(status_of(book[c]) for c in book)
        summary["workbooks"][WARD_NAMES[ward]] = {
            "file": path.name,
            "sha256": digest,
            "sha256_matches_expected": digest == EXPECTED_SHA[ward],
            "code_rows_scanned": code_rows,
            "unique_codes": len(book),
            "duplicate_codes": {c: n for c, n in seen.items() if n > 1},
            "non_code_rows_skipped": skipped,
            "status_counts": dict(statuses),
            "non_numeric_codes": sorted(c for c in book if status_of(book[c]) == "non_numeric_text"),
            "unlisted_codes_sample": sorted(c for c in book if status_of(book[c]) == "unlisted")[:10],
        }
        csv_path = OUT / f"catalogue_{WARD_NAMES[ward]}.csv"
        with open(csv_path, "w", newline="", encoding="utf-8") as fh:
            w = csv.writer(fh)
            w.writerow(["code", "description", "speciality", "source_row", "rate", "rate_text", "status"])
            for code in sorted(book):
                e = book[code]
                w.writerow([code, e["desc"], e["speciality"], e["sourceRow"],
                            "" if e["rate"] is None else e["rate"],
                            "" if e["rateText"] is None else e["rateText"], status_of(e)])

    # Cross-ward comparison.
    sets = [set(per_ward[w]) for w in range(3)]
    desc_mismatch, spec_mismatch = [], []
    status_mismatch = []
    for code in sorted(all_codes):
        descs = {per_ward[w][code]["desc"] for w in range(3) if code in per_ward[w]}
        if len(descs) > 1:
            desc_mismatch.append(code)
        specs = {per_ward[w][code]["speciality"] for w in range(3) if code in per_ward[w]}
        if len(specs) > 1:
            spec_mismatch.append(code)
        stats = {status_of(per_ward[w][code]) for w in range(3) if code in per_ward[w]}
        if len(stats) > 1:
            status_mismatch.append(code)
    summary["comparison"] = {
        "union_codes": len(all_codes),
        "codes_in_all_three": len(sets[0] & sets[1] & sets[2]),
        "codes_missing_from_a_ward": sorted(all_codes - (sets[0] & sets[1] & sets[2])),
        "description_mismatches_across_wards": desc_mismatch,
        "speciality_mismatches_across_wards": spec_mismatch,
        "status_mismatches_across_wards": status_mismatch,
    }

    # Bundled index + embedded UI table reconciliation.
    bundled = json.loads((ROOT / "resources" / "rates.json").read_text(encoding="utf-8"))["codes"]
    merged = merged_catalogue(ROOT)
    index_problems = []
    for code, entry in bundled.items():
        m = merged.get(code)
        if m is None or m["rates"] != entry["rates"] or m["rateTexts"] != entry["rateTexts"]:
            index_problems.append(code)
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    embedded = json.loads(re.search(r"const R=(\{.*?\});\n", html, re.S).group(1))
    mism = []
    for code, rates in embedded.items():
        e = merged.get(code)
        if e is None:
            mism.append(code)
            continue
        for ward in range(3):
            want = e["rates"][ward]
            if want is None:
                if rates[ward + 1] != 0:
                    mism.append(code)
            elif abs(rates[ward + 1] - want) > 0.005:
                mism.append(code)
    summary["bundled_index"] = {
        "codes": len(bundled),
        "equals_merged_catalogue": not index_problems and set(bundled) == set(merged),
        "problems": index_problems[:20],
    }
    summary["embedded_ui_table"] = {
        "codes": len(embedded),
        "workbook_only_codes": len(set(merged) - set(embedded)),
        "rate_mismatches": sorted(set(mism)),
    }

    # OG014 deep dive: raw cells from every workbook.
    og = {}
    for ward in range(3):
        path = files[ward]
        for rownum, vals in _sheet_rows(path):
            if len(vals) >= 8 and vals[6].strip() == "OG014":
                og[WARD_NAMES[ward]] = {
                    "source_row": rownum,
                    "description": vals[1].strip(),
                    "speciality": vals[2].strip(),
                    "raw_rate_cell": vals[7].strip(),
                }
    summary["og014"] = og

    # Procedure workbook (distinct Railway eligibility source).
    import app as appmod  # noqa: E402
    pw = appmod.load_proc_workbook()
    summary["procedure_workbook"] = {
        "sha256": sha256(ROOT / "resources" / "CGHS_Procedure_Codes_Gen_Semi_Private.xlsx"),
        "available": pw.get("available"),
        "counts": pw.get("counts"),
        "og014_in_procedure_workbook": "OG014" in pw.get("codes", {}),
        "og014_procedure_entry": pw.get("codes", {}).get("OG014"),
    }

    (OUT / "code_comparison.json").write_text(json.dumps(summary, indent=1), encoding="utf-8")

    md = ["# OG014 Investigation (no automatic repair)", ""]
    for ward, name in enumerate(WARD_NAMES):
        o = og[name]
        md.append(f"- **{name}** (`{files[ward].name}`, source row {o['source_row']}): "
                  f"description “{o['description']}”, speciality “{o['speciality']}”, "
                  f"raw rate cell `{o['raw_rate_cell']}`")
    md += ["",
           "Conclusion: the General and Private rate cells contain malformed decimal text",
           "(`23512.5.00` / `25987.5.00`) while Semi-Private is the plain number 24750.00.",
           "The catalogue preserves these cells verbatim as non-numeric (UI rate 0 for those",
           "wards) and never invents a corrected rate. The procedure workbook carries numeric",
           "rates for OG014 in all three wards, but it is a distinct Railway eligibility source",
           "and must not overwrite the official main catalogue. Any correction requires an",
           "official-workbook change by the data owner."]
    (OUT / "OG014_INVESTIGATION.md").write_text("\n".join(md) + "\n", encoding="utf-8")

    lines = ["# Catalogue Audit Summary (v1.7.0)", ""]
    for ward, name in enumerate(WARD_NAMES):
        wb = summary["workbooks"][name]
        lines.append(f"- **{name}** `{wb['file']}` SHA-256 match={wb['sha256_matches_expected']}: "
                     f"{wb['code_rows_scanned']} code rows, {wb['unique_codes']} unique codes, "
                     f"duplicates={len(wb['duplicate_codes'])}, statuses={wb['status_counts']}")
    cmp = summary["comparison"]
    lines.append(f"- Union codes: {cmp['union_codes']}; in all three wards: {cmp['codes_in_all_three']}; "
                 f"missing from a ward: {len(cmp['codes_missing_from_a_ward'])}")
    lines.append(f"- Description mismatches across wards: {cmdlen(cmp['description_mismatches_across_wards'])}; "
                 f"speciality mismatches: {len(cmp['speciality_mismatches_across_wards'])}; "
                 f"status mismatches: {len(cmp['status_mismatches_across_wards'])} {cmp['status_mismatches_across_wards'][:10]}")
    lines.append(f"- Bundled index: {summary['bundled_index']['codes']} codes, equals merged workbooks: "
                 f"{summary['bundled_index']['equals_merged_catalogue']}")
    lines.append(f"- Embedded UI table: {summary['embedded_ui_table']['codes']} codes; "
                 f"workbook-only: {summary['embedded_ui_table']['workbook_only_codes']}; "
                 f"rate mismatches: {len(summary['embedded_ui_table']['rate_mismatches'])}")
    lines.append(f"- Procedure workbook: {summary['procedure_workbook']['counts']}, "
                 f"OG014 present={summary['procedure_workbook']['og014_in_procedure_workbook']}")
    (OUT / "SUMMARY.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("\n".join(lines))
    return 0


def cmdlen(x):
    return len(x)


if __name__ == "__main__":
    sys.exit(main())
