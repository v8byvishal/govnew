"""Generate resources/rates.json from the three authoritative ward workbooks
and verify it against the rates embedded in index.html (const R).

Run before packaging:  python tools/build_rates.py [--check]
Falls back to nothing invented: a mismatch is reported, numbers are never guessed.
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from xlsx_rates import merged_catalogue  # noqa: E402


def embedded_rates():
    text = (ROOT / "index.html").read_text(encoding="utf-8")
    m = re.search(r"const R=(\{.*?\});\n", text, re.S)
    if not m:
        raise SystemExit("embedded rate table (const R) not found in index.html")
    return json.loads(m.group(1))


def main():
    check_only = "--check" in sys.argv
    catalogue = merged_catalogue(ROOT)
    embedded = embedded_rates()

    problems = []
    for code, rates in embedded.items():
        entry = catalogue.get(code)
        if entry is None:
            problems.append(f"{code}: in index.html but missing from workbooks")
            continue
        for ward in range(3):
            want = entry["rates"][ward]
            got = rates[ward + 1]
            if want is None and got == 0:
                continue  # workbook "Unlisted" is represented as 0 in the UI table
            if want is None or abs(want - got) > 0.01:
                problems.append(f"{code} ward{ward}: workbook={want} index.html={got}")
        if entry["desc"] != rates[0]:
            problems.append(f"{code}: description differs workbook vs index.html")
    only_in_wb = sorted(set(catalogue) - set(embedded))
    unlisted = [c for c, e in catalogue.items() if e["unlisted"]]
    rate_text_codes = [c for c, e in catalogue.items()
                       if any(t for t in e.get("rateTexts", []))]

    report = {
        "workbookCodes": len(catalogue),
        "embeddedCodes": len(embedded),
        "onlyInWorkbooks": only_in_wb,
        "onlyInWorkbooksCount": len(only_in_wb),
        "unlistedCodes": unlisted,
        "unlistedCount": len(unlisted),
        "rateTextCodes": rate_text_codes,
        "rateTextCount": len(rate_text_codes),
        "mismatches": problems,
    }
    print(json.dumps(report, indent=2))
    if problems:
        print("RATE VERIFICATION FAILED", file=sys.stderr)
        return 1
    if not check_only:
        out = ROOT / "resources" / "rates.json"
        out.parent.mkdir(parents=True, exist_ok=True)
        payload = {
            "generatedFrom": [
                "Cghs_Rate_GENERAL_WARD.xlsx",
                "CGHS_SEMI_PRIVATE_WARD.xlsx",
                "CGHS_PRIVATE_WARD.xlsx",
            ],
            "note": "Authoritative rates come from these workbooks. index.html embeds the same table for deterministic in-browser lookup; this file feeds the local catalogue search index and is verified against index.html by tools/build_rates.py.",
            "codes": catalogue,
        }
        out.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        print(f"wrote {out} ({out.stat().st_size} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
