# -*- coding: utf-8 -*-
"""2.2.0 CGHS items-without-package-code management.

Static guards (panel present, CGHS-only gating, Railway untouched,
no invented codes), PDF variant behaviour through the real billpdf.js
(Rashmi Tiwari regression figures: main 4,057.50 default; Other Items
subtotal 1,150.00; moved-to-main 4,407.50 counted once; excluded/
removed omitted), and store persistence (add/edit/remove/undo/
placement/orig survive save + reopen; revision on change).
Interactive panel flows are covered by /tmp/jsdomtest/uitest220.mjs.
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


class CodelessStaticTests(unittest.TestCase):
    def test_panel_present_and_cghs_gated(self):
        for frag in ("function codelessPanelHtml(d)", "function syncCodelessRows(d)",
                     "Items without CGHS Code", "+ Add Other Item", "Undo Remove",
                     "Include in Main Bill", "Exclude from Final Claim",
                     "Other Items section", "Save Changes"):
            self.assertIn(frag, HTML)
        # panel replaces the read-only table for CGHS only; Railway keeps
        # the pre-existing annexTbl path untouched
        self.assertIn("s=='CGHS'?codelessPanelHtml(d)", HTML)
        self.assertIn("s=='Railway'||(!i.rm&&i.place!=='main'&&i.place!=='exclude')", HTML)

    def test_no_code_invention(self):
        # verified-code assignment requires a catalogue hit
        self.assertIn("if(R[vc]||CR[vc])", HTML)
        self.assertIn("no code was assigned", HTML)
        # codeless rows render a blank code, never an editable code input
        self.assertIn("r.codeless?'<span class=\"x\"", HTML)

    def test_billpdf_railway_untouched(self):
        self.assertIn("scheme === 'Railway' || (!i.rm && i.place !== 'main' && i.place !== 'exclude')", PDFJS)

    def test_version_220_everywhere(self):
        self.assertIn('VERSION = "2.8.1"', (ROOT / "app.py").read_text(encoding="utf-8"))
        self.assertIn("const APP_VERSION='2.8.1'", HTML)
        self.assertIn('default="2.8.1"', (ROOT / "tools/make_release.py").read_text(encoding="utf-8"))
        wf = (ROOT / ".github/workflows/build-windows.yml").read_text(encoding="utf-8")
        self.assertIn("GovClaim-Studio-2.8.1-windows.zip", wf)
        self.assertNotIn("GovClaim-Studio-2.1.0-windows.zip", wf)


@unittest.skipUnless(NODE, "node not available")
class CodelessPdfTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp(prefix="govclaim-other220-"))
        r = run_node(["tests/other_items_pdf.js", str(cls.tmp)])
        assert r.returncode == 0, (r.stdout + r.stderr)[-2000:]
        from pypdf import PdfReader
        cls.texts = {}
        for name in ("default", "main", "exclude", "removed"):
            p = cls.tmp / f"other_items_{name}.pdf"
            cls.texts[name] = " ".join(
                "\n".join((pg.extract_text() or "") for pg in PdfReader(str(p)).pages).split())

    def test_default_preserves_main_total_and_other_subtotal(self):
        t = self.texts["default"]
        self.assertIn("TOTAL 4,057.50", t)
        self.assertIn("Four Thousand Fifty Seven Rupees and Fifty Paise Only", t)
        self.assertIn("OTHER ITEMS", t)
        self.assertIn("Emergency Consultation 350.00 1 RS 350.00", t)
        self.assertIn("Daycare Charges 800.00 1 RS 800.00", t)
        self.assertIn("1,150.00", t)  # separate Other Items subtotal, not in main total

    def test_main_placement_counted_once(self):
        t = self.texts["main"]
        self.assertIn("TOTAL 4,407.50", t)
        self.assertIn("Four Thousand Four Hundred Seven Rupees and Fifty Paise Only", t)
        # exactly one Emergency Consultation occurrence (main table only)
        self.assertEqual(t.count("Emergency Consultation"), 1)
        self.assertIn("Daycare Charges 800.00 1 RS 800.00", t)
        self.assertNotIn("1,150.00", t)

    def test_exclude_and_remove_omit_from_pdf(self):
        self.assertNotIn("Daycare Charges", self.texts["exclude"])
        self.assertIn("TOTAL 4,057.50", self.texts["exclude"])
        self.assertNotIn("Emergency Consultation", self.texts["removed"])
        self.assertIn("TOTAL 4,057.50", self.texts["removed"])


class CodelessPersistenceTests(unittest.TestCase):
    def test_operations_survive_save_reopen_and_revision(self):
        import sys
        sys.path.insert(0, str(ROOT))
        from govclaim_store import Store
        tmp = Path(tempfile.mkdtemp(prefix="govclaim-other220-store-"))
        store = Store(tmp, data_dir=tmp / "GovClaim Studio_Data")
        items = [
            {"dept": "IP Emergency", "name": "Emergency Consultation (edited)", "qty": 2,
             "rate": 350, "amt": 700, "code": "", "place": "main", "oid": "oc-emerg",
             "note": "OPD slip", "orig": {"name": "Emergency Consultation", "rate": 350, "qty": 1, "amt": 350}},
            {"dept": "IP Daycare", "name": "Daycare Charges", "qty": 1, "rate": 800,
             "amt": 800, "code": "", "place": "other", "oid": "oc-day"},
            {"dept": "Other Items", "name": "Manual dressing charge", "qty": 1, "rate": 120.5,
             "amt": 120.5, "code": "", "place": "other", "added": 1, "oid": "oc-new"},
            {"dept": "IP Emergency", "name": "Removed item", "qty": 1, "rate": 10,
             "amt": 10, "code": "", "rm": 1, "oid": "oc-rm"},
        ]
        data = {"p": {"bill": "BPLEP15581", "name": "Mrs Rashmi Tiwari"}, "rows": [
            {"code": "", "qty": 2, "f": 1, "manualRate": 350,
             "descOverride": "Emergency Consultation (edited)", "codeless": 1, "oid": "oc-emerg"},
        ], "items": items, "ex": [], "mergeOn": True}
        obj = {"scheme": "CGHS", "bill": "BPLEP15581", "name": "Mrs Rashmi Tiwari",
               "ip": "BPL-ECR-157", "ward": 0, "total": 4757.5, "data": data}
        store.save_claim(obj)
        cid = store.list_claims("BPLEP15581")[0]["id"]
        got = store.get_claim(cid)["data"]
        self.assertEqual(got["items"][0]["place"], "main")
        self.assertEqual(got["items"][0]["orig"]["name"], "Emergency Consultation")
        self.assertEqual(got["items"][0]["oid"], "oc-emerg")
        self.assertEqual(got["items"][2]["added"], 1)
        self.assertEqual(got["items"][3]["rm"], 1)
        self.assertEqual(got["rows"][0]["oid"], "oc-emerg")
        # revise: move daycare to main -> new revision, rev1 preserved
        got["items"][1]["place"] = "main"
        obj2 = dict(obj); obj2["data"] = got
        store.save_claim(obj2)
        revs = store.claim_revisions("CGHS", "BPLEP15581")
        self.assertEqual(len(revs), 2)
        store.close()


if __name__ == "__main__":
    unittest.main()
