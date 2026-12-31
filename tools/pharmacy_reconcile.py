# -*- coding: utf-8 -*-
"""Pharmacy source-to-merged reconciliation report generator (v2.0.0).

Usage:
  python tools/pharmacy_reconcile.py <hospital.pdf> <out.csv> [out.md]
  python tools/pharmacy_reconcile.py --items-json items.json <out.csv> [out.md]

Mode 1 extracts word positions from the hospital PDF (pypdf), then runs
the app's OWN parse()/mergePharmList() (extracted live from index.html,
so the report always reflects production behaviour) via node, and
writes one CSV row per SOURCE pharmacy/consumable entry with its
merged group and final merged quantity/amount, plus a Markdown summary.
Mode 2 takes an items JSON as emitted by tests/pharm200_test.js.
Requires: pypdf (mode 1 only) and node.
"""
import csv
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

BRIDGE_JS = r"""
const fs = require('fs');
const html = fs.readFileSync(process.argv[2], 'utf8').replace(/\r\n/g, '\n');
const grab = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b, i); return html.slice(i, j); };
const R = JSON.parse(html.match(/const R=(\{.*?\});\n/s)[1]);
const CR = {}; for (const c of Object.keys(R)) CR[c] = {};
const codeBlock = grab('/*CODEEXTRACT_START*/', '/*CODEEXTRACT_END*/');
const parseBlock = grab('function parse(pages){', '\nconst UI=');
const isPhLine = html.slice(html.indexOf('const isPh='), html.indexOf('\n', html.indexOf('const isPh=')));
const mergeBlock = grab('const fullKeyG=', 'function annexTbl(');
const api = new Function('R', 'CR', codeBlock + '\n' + isPhLine + '\n' + parseBlock + '\n' + mergeBlock +
  '\nreturn {parse, mergePharmList, isPh, isCn};')(R, CR);
const pages = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
const res = api.parse(pages);
const pharm = res.items.filter(api.isPh), cons = res.items.filter(api.isCn);
const tag = (list, merged) => {
  const idx = new Map();
  merged.forEach((m, gi) => (m.sources || []).forEach(s => idx.set(
    [s.serial, s.pcode, s.name, s.qty, s.rate, s.amt].join('|'), gi)));
  return list.map(i => idx.get([i.serial || '', i.pcode || '', i.name, +i.qty || 0, +i.rate || 0, +i.amt || 0].join('|')));
};
const pharmMerged = api.mergePharmList(pharm, true, {});
const consMerged = api.mergePharmList(cons, false, {});
const out = {
  items: res.items, sum: res.sum,
  pharmMerged, consMerged,
  pharmGroup: tag(pharm, pharmMerged), consGroup: tag(cons, consMerged),
};
fs.writeFileSync(process.argv[4], JSON.stringify(out));
"""


def extract_words(pdf_path):
    from pypdf import PdfReader
    reader = PdfReader(str(pdf_path))
    pages = []
    for page in reader.pages:
        words = []

        def visitor(text, cm, tm, font_dict, font_size, _words=words):
            # One word per text-showing chunk (mirrors pdf.js items, whose
            # x is the chunk start); internal spaces are preserved.
            if not text or not text.strip():
                return
            _words.append({"s": text, "x": round(tm[4], 1), "y": round(tm[5], 1),
                           "h": round(float(font_size or 10), 1)})

        page.extract_text(visitor_text=visitor)
        pages.append(words)
    return pages


def bridge(html_path, words):
    with tempfile.TemporaryDirectory(prefix="pharm-recon-") as td:
        td = Path(td)
        (td / "words.json").write_text(json.dumps(words), encoding="utf-8")
        (td / "bridge.js").write_text(BRIDGE_JS, encoding="utf-8")
        r = subprocess.run([sys.executable, "-c", "import shutil;print(shutil.which('node') or '')"],
                           capture_output=True, text=True)
        node = r.stdout.strip()
        if not node:
            raise SystemExit("node is required for the reconciliation bridge but was not found on PATH")
        r = subprocess.run([node, str(td / "bridge.js"), str(html_path),
                            str(td / "words.json"), str(td / "out.json")],
                           capture_output=True, text=True, timeout=600)
        if r.returncode != 0:
            raise SystemExit("node bridge failed:\n" + (r.stdout + r.stderr)[-3000:])
        return json.loads((td / "out.json").read_text(encoding="utf-8"))


def group_map_from_merged(merged):
    """Map id(item)->group index by matching merged source records."""
    mapping = {}
    for gi, m in enumerate(merged):
        for s in m.get("sources", []):
            key = (s.get("serial", ""), s.get("pcode", ""), s.get("name", ""),
                   float(s.get("qty") or 0), float(s.get("rate") or 0), float(s.get("amt") or 0))
            mapping.setdefault(key, gi)
    return mapping


def build_rows(payload, from_bridge=True):
    items = payload["items"]
    pharm = [i for i in items if re.search(r"pharmacy", i.get("dept") or "", re.I)]
    cons = [i for i in items if re.search(r"consumable", i.get("dept") or "", re.I)]
    pharm_m = payload.get("pharmMerged") or []
    cons_m = payload.get("consMerged") or []
    rows = []
    for label, lst, merged in (("Pharmacy", pharm, pharm_m), ("Consumables", cons, cons_m)):
        gmap = group_map_from_merged(merged)
        for i in lst:
            key = (str(i.get("serial") or ""), str(i.get("pcode") or ""), i.get("name") or "",
                   float(i.get("qty") or 0), float(i.get("rate") or 0), float(i.get("amt") or 0))
            gi = gmap.get(key)
            m = merged[gi] if gi is not None and gi < len(merged) else None
            rows.append({
                "category": label,
                "source_row": i.get("serial") or "",
                "item_code": i.get("pcode") or "",
                "item_name": i.get("name") or "",
                "hsn": i.get("hsn") or "",
                "pmis": i.get("pmis") or "",
                "discount_pct": "" if i.get("discPct") is None else i.get("discPct"),
                "qty": i.get("qty") or 0,
                "rate": i.get("rate") or 0,
                "amount": i.get("amt") or 0,
                "page": i.get("pg") or "",
                "merged_group": ("" if m is None else gi + 1),
                "merged_qty": ("" if m is None else m.get("qty")),
                "merged_rate": ("" if m is None else m.get("rate")),
                "merged_amount": ("" if m is None else m.get("amt")),
                "merged_item_codes": ("" if m is None else ", ".join(m.get("pcodes") or [])),
                "merged_hsns": ("" if m is None else ", ".join(m.get("hsns") or [])),
                "merged_pmis": ("" if m is None else ", ".join(m.get("pmisList") or [])),
            })
    return rows, pharm, cons, pharm_m, cons_m


def main(argv):
    args = [a for a in argv[1:] if not a.startswith("--")]
    items_json = None
    if "--items-json" in argv:
        items_json = argv[argv.index("--items-json") + 1]
    if len(args) < 2:
        print(__doc__)
        return 2
    if items_json:
        payload = json.loads(Path(items_json).read_text(encoding="utf-8"))
    else:
        words = extract_words(Path(args[0]))
        payload = bridge(ROOT / "index.html", words)
    rows, pharm, cons, pharm_m, cons_m = build_rows(payload)
    out_csv = Path(args[1])
    fields = ["category", "source_row", "item_code", "item_name", "hsn", "pmis",
              "discount_pct", "qty", "rate", "amount", "page",
              "merged_group", "merged_qty", "merged_rate", "merged_amount",
              "merged_item_codes", "merged_hsns", "merged_pmis"]
    out_csv.parent.mkdir(parents=True, exist_ok=True)
    with out_csv.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        w.writerows(rows)

    def cents(v):
        return int(round(float(v or 0) * 100))

    src_c = sum(cents(i.get("amt")) for i in pharm)
    mer_c = sum(cents(i.get("amt")) for i in pharm_m)
    lines = [
        "# Pharmacy source-to-merged reconciliation",
        "",
        f"- Source pharmacy entries extracted: {len(pharm)}",
        f"- Merged pharmacy display entries: {len(pharm_m)}",
        f"- Source consumable entries: {len(cons)}; merged: {len(cons_m)}",
        f"- Pharmacy subtotal (source): Rs {src_c / 100:,.2f}",
        f"- Pharmacy subtotal (merged): Rs {mer_c / 100:,.2f}",
        f"- Difference: Rs {(mer_c - src_c) / 100:,.2f}",
        "",
        "Detail: " + str(out_csv),
    ]
    if len(args) > 2:
        Path(args[2]).write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("\n".join(lines))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
