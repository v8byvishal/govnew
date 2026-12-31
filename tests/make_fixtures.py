"""Build PDF regression fixtures.

reference_bill.json is reconstructed from the values stated by the user for
the uploaded GovClaim Studio.pdf (main total 193361.58, pharmacy breakup
111802.08, 53 merged entries, BPLIP44061 / Mr Santosh Kumar Sharma / 33538 /
05-12-2026) using real workbook codes/rates, because the uploaded PDF file
itself was not present in the development workspace. Re-run against the
original PDF's exact line items if it is re-uploaded.
"""
import json, re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
R = json.loads(re.search(r"const R=(\{.*?\});\n", (ROOT / "index.html").read_text(), re.S).group(1))
SETTINGS = {"paper": "A4", "orient": "portrait", "top": 12, "right": 12, "bottom": 12, "left": 12, "font": 11}

def pharmacy_raw():
    items = []
    for i in range(1, 54):
        name = f"PHARMACY ITEM {i:02d}"
        if i <= 52:
            rate, amt = 2000.0, 2000.0
        else:
            rate, amt = 7802.08, 7802.08
        if i <= 7:  # split into two raw lines -> merge collapses 60 raw to 53
            items.append({"dept": "IP Pharmacy", "name": name, "rate": rate, "qty": 0.4, "amt": round(amt * 0.4, 2), "code": ""})
            items.append({"dept": "IP Pharmacy", "name": name, "rate": rate, "qty": 0.6, "amt": round(amt * 0.6, 2), "code": ""})
        else:
            items.append({"dept": "IP Pharmacy", "name": name, "rate": rate, "qty": 1, "amt": amt, "code": ""})
    return items

reference = {
    "label": "reference (reconstructed from stated totals)",
    "scheme": "CGHS", "ward": 0, "merge": True,
    "settings": SETTINGS,
    "data": {
        "p": {"bill": "33538", "ip": "BPLIP44061", "name": "Mr Santosh Kumar Sharma",
              "date": "05/12/2026", "age": "52Y/ 0M", "sex": "Male",
              "doa": "01/12/2026 10:00 AM", "dod": "05/12/2026 12:00 PM"},
        "rows": [
            {"code": "CC001", "qty": 5, "f": 1}, {"code": "WC001", "qty": 8, "f": 1},
            {"code": "CN002", "qty": 3, "f": 1}, {"code": "TMH352", "qty": 1, "f": 1},
            {"code": "LB002", "qty": 0.5, "f": 1}, {"code": "LB213", "qty": 5, "f": 1},
        ],
        "items": pharmacy_raw() + [
            {"dept": "Radiology", "name": "OTHER NO CODE ITEM", "rate": 500, "qty": 1, "amt": 500, "code": ""}],
        "ex": [],
        "pp": [{"dept": "Patient Payable", "name": "PP-SECRET-ITEM", "rate": 999, "qty": 1, "amt": 999, "code": "", "pp": 1}],
        "off": {}, "hr": {}, "auto": True, "sum": {}, "lines": [], "docId": "",
    },
    "expected": {"total": 193361.58, "pharmacyTotal": 111802.08, "mergedPharmacy": 53, "rawPharmacy": 60},
}

small = {
    "label": "synthetic small (placement modes)",
    "scheme": "CGHS", "ward": 1, "merge": True, "settings": SETTINGS,
    "data": {
        "p": {"bill": "SYN-1", "ip": "TESTIP99", "name": "Mrs Test Pharmacist",
              "date": "01/01/2026", "age": "30Y/ 0M", "sex": "Female",
              "doa": "31/12/2025 09:00 AM", "dod": "01/01/2026 11:00 AM"},
        "rows": [{"code": "CN001", "qty": 2, "f": 1}, {"code": "LB001", "qty": 1, "f": 1}],
        "items": [
            {"dept": "IP Pharmacy", "name": "SMALL PHARM A", "rate": 100, "qty": 1, "amt": 100, "code": ""},
            {"dept": "IP Pharmacy", "name": "SMALL PHARM B", "rate": 200, "qty": 1, "amt": 200, "code": ""},
            {"dept": "IP Pharmacy", "name": "SMALL PHARM C", "rate": 150, "qty": 1, "amt": 150, "code": ""},
            {"dept": "Ward Consumables", "name": "SMALL CONS A", "rate": 70, "qty": 1, "amt": 70, "code": ""},
            {"dept": "Ward Consumables", "name": "SMALL CONS B", "rate": 50, "qty": 1, "amt": 50, "code": ""},
        ],
        "ex": [],
        "pp": [{"dept": "Patient Payable", "name": "PP-SECRET-ITEM", "rate": 10, "qty": 1, "amt": 10, "code": "", "pp": 1}],
        "off": {}, "hr": {}, "auto": True, "sum": {}, "lines": [], "docId": "",
    },
    "expected": {"total": 1360.0, "pharmacyTotal": 450.0, "mergedPharmacy": 3},
}

# Railway synthetic: long descriptions + 100/50/25 procedure factors + big annexure
PROC_RE = re.compile(r"^LB|RI|CN|WC|PT|CI")
def is_proc(c):
    return c in R and not any(re.match(p, c) for p in [r"^(LB|RI|CN|WC|PT|CI)", r"^CC00[1-4]$", r"^CC012$"])
long_codes = [c for c, v in R.items() if is_proc(c) and v[1] > 0 and len(v[0]) > 120]
long_codes.sort(key=lambda c: -R[c][1])
rail_rows_spec = [("WC001", 4), ("CN002", 2)] + [(c, 1) for c in long_codes[:4]]
rail_rows = [{"code": c, "qty": q, "f": 1} for c, q in rail_rows_spec]
# expected total replicating the Railway rule at ward 0
proc = [r for r in rail_rows if is_proc(r["code"])]
proc_sorted = sorted(proc, key=lambda r: -R[r["code"]][1])
factors = {}
for i, r in enumerate(proc_sorted):
    factors[id(r)] = 1 if i == 0 else 0.5 if i == 1 else 0.25
rail_total = sum(R[r["code"]][1] * r["qty"] * factors.get(id(r), 1) for r in rail_rows)
rail_items = [{"dept": "IP Pharmacy", "name": f"RAILWAY PHARM ITEM {i:02d} WITH A FAIRLY LONG DESCRIPTION FOR WRAPPING TEST",
               "rate": 100, "qty": 1, "amt": 100, "code": ""} for i in range(1, 81)]
rail_total += 8000.0
railway = {
    "label": "synthetic railway multi-page",
    "scheme": "Railway", "ward": 0, "merge": True, "settings": SETTINGS,
    "data": {
        "p": {"bill": "RAIL-9", "ip": "RIP123", "name": "Mr Longdescription Patient", "date": "02/02/2026",
              "age": "60Y/ 3M", "sex": "Male", "doa": "01/02/2026 08:00 AM", "dod": "02/02/2026 10:00 AM"},
        "rows": rail_rows, "items": rail_items, "ex": [],
        "pp": [{"dept": "Patient Payable", "name": "PP-SECRET-ITEM", "rate": 10, "qty": 1, "amt": 10, "code": "", "pp": 1}],
        "off": {}, "hr": {}, "auto": True, "sum": {}, "lines": [], "docId": "",
    },
    "expected": {"total": round(rail_total, 2), "pharmacyTotal": 8000.0, "mergedPharmacy": 80,
                 "factors": {r["code"]: factors.get(id(r), 1) for r in rail_rows}},
}

# Medicine merge rules (1.0.4): same normalized name with DIFFERENT source
# rates stays SEPARATE by default (MEDICINE A, MALIDENS); same-rate rows
# merge; different strengths/formulations stay separate; a consumables row
# exercises the separate CONSUMABLES BREAKUP section. Also carries an
# owner custom-code row snapshot (rates frozen at save time).
merge_items = [
    {"dept": "IP Pharmacy", "name": "MEDICINE A", "rate": 100, "qty": 5, "amt": 500, "code": ""},
    {"dept": "IP Pharmacy", "name": "Medicine A", "rate": 120, "qty": 3, "amt": 360, "code": ""},
    {"dept": "IP Pharmacy", "name": "MEDICINE A 250MG TAB", "rate": 100, "qty": 2, "amt": 200, "code": ""},
    {"dept": "IP Pharmacy", "name": "MEDICINE A 100MG CAPSULE", "rate": 100, "qty": 1, "amt": 100, "code": ""},
    {"dept": "IP Pharmacy", "name": "MEDICINE B", "rate": 50, "qty": 2, "amt": 100, "code": ""},
    {"dept": "IP Pharmacy", "name": "MEDICINE B", "rate": 50, "qty": 2, "amt": 100, "code": ""},
    {"dept": "IP Pharmacy", "name": "MALIDENS I.V. 100ML", "rate": 780.80, "qty": 9, "amt": 7027.20, "code": ""},
    {"dept": "IP Pharmacy", "name": "MALIDENS I.V. 100ML", "rate": 819.84, "qty": 6, "amt": 4919.04, "code": ""},
]
merge_consumables = [
    {"dept": "Ward Consumables", "name": "COTTON WOOL 100G", "rate": 50, "qty": 2, "amt": 100, "code": ""},
]
synthetic_merge = {
    "label": "different-rate medicines kept separate + custom snapshot + consumables section",
    "scheme": "CGHS", "ward": 0, "merge": True, "settings": SETTINGS,
    "data": {
        "p": {"bill": "MERGE-1", "ip": "MERGEIP1", "name": "Mr Merge Test",
              "date": "03/02/2026", "age": "40Y/ 0M", "sex": "Male",
              "doa": "01/02/2026 09:00 AM", "dod": "03/02/2026 10:00 AM"},
        "rows": [{"code": "CN001", "qty": 1, "f": 1},
                 {"code": "OWN001", "qty": 2, "f": 1,
                  "customSnapshot": {"description": "Owner added procedure", "rates": [1000, 1100, 1200]}}],
        "items": merge_items + merge_consumables, "ex": [],
        "pp": [{"dept": "Patient Payable", "name": "PP-SECRET-ITEM", "rate": 10, "qty": 1, "amt": 10, "code": "", "pp": 1}],
        "off": {}, "hr": {}, "auto": True, "sum": {}, "lines": [], "manualMerges": {}, "docId": "",
    },
    "expected": {"total": 15756.24, "pharmacyTotal": 13306.24, "mergedPharmacy": 7, "rawPharmacy": 8, "consumableTotal": 100.0},
}

for name, fx in [("reference_bill", reference), ("synthetic_small", small), ("synthetic_railway", railway), ("synthetic_merge", synthetic_merge)]:
    out = ROOT / "tests" / "fixtures" / f"{name}.json"
    out.write_text(json.dumps(fx, indent=1))
    print(out, "expected total", fx["expected"]["total"])
