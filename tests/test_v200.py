# -*- coding: utf-8 -*-
"""v2.0.0 Pharmacy source-data preservation / hospital-format PDF /
authoritative merge regression tests.

Covers: extraction preserves Serial No., Item Code, HSN, PMIS, Qty,
Rate, Discount % and Amount (never invented when absent); ONE
authoritative merge (index.mergePharmList) drives screen, saved bill
and PDF (both createPdf call sites pass mergedLists; the old
hard-coded merge:false View-PDF path is gone); merged rows retain
every source identifier; merging never changes a subtotal; the PDF
pharmacy section uses the hospital layout (dept heading with code,
Item Code column, HSN/PMIS line under the name) with no internal
counters/warnings; identifiers survive a real store save/reopen.
Node-backed checks replicate the documented hospital layout (the
actual 45953 PDFs were not in the workspace/Drive when written).
"""
import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
PDFJS = (ROOT / "billpdf.js").read_text(encoding="utf-8")
NODE = shutil.which("node")


def run_node(args, timeout=300):
    return subprocess.run([NODE] + args, cwd=str(ROOT), capture_output=True,
                          text=True, timeout=timeout)


class Pharm200StaticTests(unittest.TestCase):
    def test_version_200_everywhere(self):
        # version strings track the current release (2.2.0)
        self.assertIn('VERSION = "2.8.1"', (ROOT / "app.py").read_text(encoding="utf-8"))
        self.assertIn("const APP_VERSION='2.8.1'", HTML)
        self.assertIn('default="2.8.1"', (ROOT / "tools/make_release.py").read_text(encoding="utf-8"))
        wf = (ROOT / ".github/workflows/build-windows.yml").read_text(encoding="utf-8")
        self.assertIn("GovClaim-Studio-2.8.1-windows.zip", wf)
        self.assertNotIn("GovClaim-Studio-2.1.0-windows.zip", wf)

    def test_one_authoritative_merge_both_pdf_paths(self):
        self.assertIn("function mergePharmList(", HTML)
        self.assertIn("function authoritativeMerged(", HTML)
        # both Save PDF and View PDF pass the app-computed merged lists
        # (2.8.0: via the shared hospPdfInputFull builder used by both paths)
        self.assertEqual(HTML.count("mergedLists:authoritativeMerged("), 1)
        self.assertIn("function hospPdfInputFull(", HTML)
        self.assertIn("const pdfInput=hospPdfInputFull(", HTML)
        self.assertIn("const pdfInput2=hospPdfInputFull(", HTML)
        # the v1.9.0 defect (View PDF forced unmerged rows) is gone
        self.assertNotIn("merge:false", HTML)
        # merge toggle persisted with the bill and restored on reopen
        self.assertEqual(HTML.count(",mergeOn:merge}"), 2)
        self.assertIn("j.data.mergeOn==='boolean'", HTML)

    def test_extractor_preserves_identifiers(self):
        for frag in ("serial:s0.s.trim()", "pcode:s1.s.trim()",
                     "deptCode", "discPct", "i.pmis=pmM[0].toUpperCase()",
                     "i.hsn=hsM[1]"):
            self.assertIn(frag, HTML)
        # identifiers are searched BEFORE HSN/PMIS text is stripped
        self.assertLess(HTML.index("i.pmis=pmM[0]"),
                        HTML.index("i.name=i.name.replace(/\\(\\s*HSN"))

    def test_hospital_pdf_renderer(self):
        self.assertIn("pharmAnnexTable", PDFJS)
        self.assertIn("'Particulars / Item Name'", PDFJS)
        self.assertIn("'Item Code'", PDFJS)
        self.assertIn("'Discount (%)'", PDFJS)
        self.assertIn("HSN: ", PDFJS)
        self.assertIn("input.mergedLists", PDFJS)
        self.assertNotIn("Different Source Rates", PDFJS)


@unittest.skipUnless(NODE, "node not available")
class Pharm200NodeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp(prefix="govclaim-pharm200-"))
        cls.items_json = cls.tmp / "items.json"
        r = run_node(["tests/pharm200_test.js", str(cls.items_json)])
        cls.harness = r
        cls.payload = json.loads(cls.items_json.read_text(encoding="utf-8")) \
            if cls.items_json.exists() else None

    def test_harness_all_checks_pass(self):
        self.assertEqual(self.harness.returncode, 0, self.harness.stdout[-2000:])
        self.assertIn("ALL PHARM200 CHECKS OK", self.harness.stdout)

    def test_sample_pdf_hospital_format(self):
        self.assertIsNotNone(self.payload, "pharm200_test.js produced no items JSON")
        out_pdf = self.tmp / "sample.pdf"
        r = run_node(["tests/pharm200_pdf.js", str(self.items_json), str(out_pdf)])
        self.assertEqual(r.returncode, 0, (r.stdout + r.stderr)[-2000:])
        from pypdf import PdfReader
        text = "\n".join((p.extract_text() or "") for p in PdfReader(str(out_pdf)).pages)
        flat = " ".join(text.split())
        # hospital heading + columns
        self.assertIn("IP Pharmacy (999311)", flat)
        self.assertIn("Item Code", flat)
        self.assertIn("Particulars / Item Name", flat)
        self.assertIn("Discount (%)", flat)
        # identifiers printed; merged KARE row shows every PMIS + HSN
        self.assertIn("100438", flat)
        self.assertIn("HSN: 90183100", flat)
        for pm in ("PMIS404986568", "PMIS404989612", "PMIS404990357"):
            self.assertIn(pm, flat)
        # merged presentation only: source-only amounts absent
        self.assertIn("282.45", flat)
        self.assertNotIn("121.05", flat)
        self.assertIn("1,552.45", flat)  # pharmacy subtotal unchanged by merging
        # 2.1.0: original source order (KARE first occurrence leads) with
        # fresh sequential serials; old source serial 8 not displayed.
        self.assertIn("1 100438 KARE JET", flat)
        self.assertIn("6 400001 CETIRIZINE", flat)
        self.assertNotIn("8 400001", flat)
        self.assertLess(flat.index("KARE JET"), flat.index("CETIRIZINE"))
        # different rates remain two rows; different HSNs remain two rows
        self.assertIn("100.00", flat)
        self.assertIn("120.00", flat)
        self.assertIn("30049000", flat)
        self.assertIn("30049010", flat)
        # consumables hospital heading
        self.assertIn("IP Consumables (999312)", flat)
        # no internal/debug artefacts in the PDF
        self.assertNotIn("Different Source Rates", flat)
        self.assertNotIn("(3 times)", flat)
        self.assertNotIn("after merge", flat)


class Pharm200PersistenceTests(unittest.TestCase):
    def test_identifiers_survive_store_save_reopen(self):
        import sys
        sys.path.insert(0, str(ROOT))
        from govclaim_store import Store
        tmp = Path(tempfile.mkdtemp(prefix="govclaim-pharm200-store-"))
        data_dir = tmp / "GovClaim Studio_Data"
        store = Store(tmp, data_dir=data_dir)
        item = {"dept": "IP Pharmacy", "deptCode": "999311", "serial": "1",
                "pcode": "100438", "name": "KARE JET SYRINGE 21G WITH NEEDLE 10ML SS-6099 (ROMSON)",
                "srcName": "KARE JET SYRINGE 21G WITH NEEDLE 10ML SS-6099 (ROMSON)",
                "hsn": "90183100", "pmis": "PMIS404986568", "discPct": 5,
                "qty": 3, "rate": 40.35, "amt": 121.05, "pg": 1}
        obj = {"scheme": "CGHS", "bill": "BPLIP45953", "name": "Mr Jayant Rao Deo",
               "ip": "BPL-ICR-33164", "ward": 0, "total": 121.05,
               "data": {"p": {"bill": "BPLIP45953"}, "rows": [],
                        "items": [item], "ex": [], "mergeOn": True}}
        store.save_claim(obj)
        rows = store.list_claims("BPLIP45953")
        self.assertTrue(rows)
        got = store.get_claim(rows[0]["id"])
        back = got["data"]["items"][0]
        for k in ("serial", "pcode", "hsn", "pmis", "discPct", "qty", "rate", "amt", "deptCode", "pg"):
            self.assertEqual(back.get(k), item[k], k)
        self.assertTrue(got["data"]["mergeOn"])
        store.close()


if __name__ == "__main__":
    unittest.main()
