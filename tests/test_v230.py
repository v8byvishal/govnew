# -*- coding: utf-8 -*-
"""2.3.0 CGHS portal code preservation, ward detection/switching, reset.

Static guards (authoritative portal code acceptance, ward helpers,
CGHS-only scheme guards in screen + PDF, Reset Current Bill with the
mandated confirmation text, version plumbing), the Node parser/ward
harness (tests/portal230_test.js: exact OP100R + IMOP09U100 sample,
detection matrix, manual ward repricing from originals), PDF samples
through the real billpdf.js (₹25,690.00 preservation sample; Private
ward-switch sample ₹69,885.00 with OP100R kept at portal rate), and
store persistence (portalOrig/wardCalc/wardDetection/wardManual
survive save + reopen; revision on change).
Interactive ward/reset flows are covered by the jsdom harness
uitest230 (run during release verification, kept outside the repo).
"""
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


def portal_block():
    return HTML[HTML.index("/*PORTALPARSE_START*/"):HTML.index("/*PORTALPARSE_END*/")]


class Portal230StaticTests(unittest.TestCase):
    def test_version_230_everywhere(self):
        self.assertIn('VERSION = "2.4.0"', (ROOT / "app.py").read_text(encoding="utf-8"))
        self.assertIn("const APP_VERSION='2.4.0'", HTML)
        self.assertIn('default="2.4.0"', (ROOT / "tools/make_release.py").read_text(encoding="utf-8"))
        wf = (ROOT / ".github/workflows/build-windows.yml").read_text(encoding="utf-8")
        self.assertIn("GovClaim-Studio-2.4.0-windows.zip", wf)
        self.assertNotIn("GovClaim-Studio-2.2.0-windows.zip", wf)

    def test_portal_code_acceptance_broadened(self):
        blk = portal_block()
        # authoritative-code rule: letter start + a digit somewhere;
        # the old restrictive regex that dropped OP100R is gone
        self.assertIn("/^[A-Z][A-Z0-9_-]{1,19}$/.test(s)&&/[0-9]/.test(s)", blk)
        self.assertNotIn(r"{1,4}\d{2,6}(U\d+)?", blk)
        # serial glued without a dot ("1OP100R") also handled
        self.assertIn(r"/^\d{1,3}[A-Za-z]/", blk)

    def test_ward_helpers_present(self):
        for frag in ("PORTAL_WARD_TOL=1", "function detectCghsWard(rows)",
                     "function applyPortalWardToRows(rows,wardIdx,mode)",
                     "function portalOriginals(r)", "function portalWardRates(code)",
                     "Mixed Ward Evidence", "Portal Rate — Catalogue Match Unavailable",
                     "portalOrig:{code:r.code", "wardDetection={status:det.status",
                     "applyPortalWardToRows(d.rows,w,'manual')"):
            self.assertIn(frag, HTML)
        # manual ward application is CGHS-only (Railway ward behaviour unchanged)
        self.assertIn("if(t.id=='w'){w=+t.value;if(s=='CGHS')", HTML)

    def test_billpdf_wardcalc_cghs_only(self):
        self.assertIn("scheme === 'CGHS' && r.portal && r.wardCalc && r.wardCalc.ward === w", PDFJS)
        self.assertIn("amt = +r.wardCalc.finalAmount", PDFJS)

    def test_reset_current_bill(self):
        self.assertIn("b('resetBill','Reset Current Bill')", HTML)
        self.assertIn("Reset Current Bill?", HTML)
        self.assertIn("This will clear the current patient's bill, uploaded documents "
                      "and unsaved working entries. Previously saved bills will not be "
                      "deleted.", HTML)
        self.assertIn("New Bill workspace is ready.", HTML)
        # never while a save/PDF export is running
        self.assertIn("if(id=='resetBill'){if(finalizing)", HTML)
        # reset only clears the active working copy in memory; no DB/file deletion
        self.assertIn("S[s]=blank();hist=[];hospHist=[];hospSel=null;hospAddDept=null;found=[];dirty=false;curUpload=null;doc=null;", HTML)  # 2.4.0: reset also clears hospital-workspace state


@unittest.skipUnless(NODE, "node not available")
class Portal230NodeTests(unittest.TestCase):
    def test_portal230_harness(self):
        r = run_node(["tests/portal230_test.js"])
        self.assertEqual(r.returncode, 0, (r.stdout + r.stderr)[-3000:])
        self.assertIn("ALL PORTAL230 CHECKS OK", r.stdout)


@unittest.skipUnless(NODE, "node not available")
class Portal230PdfTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp(prefix="govclaim-portal230-"))
        r = run_node(["tests/portal230_pdf.js", str(cls.tmp)])
        assert r.returncode == 0, (r.stdout + r.stderr)[-2000:]
        from pypdf import PdfReader
        cls.texts = {}
        for name in ("Portal_Code_Preservation_Sample", "Ward_Switching_Sample"):
            p = cls.tmp / f"{name}.pdf"
            cls.texts[name] = " ".join(
                "\n".join((pg.extract_text() or "") for pg in PdfReader(str(p)).pages).split())

    def test_exact_sample_both_codes_preserved(self):
        t = self.texts["Portal_Code_Preservation_Sample"]
        self.assertEqual(t.count("OP100R"), 1)
        self.assertEqual(t.count("IMOP09U100"), 1)
        self.assertIn("OP100R 15,300.00 1 100% 15,300.00", t)
        self.assertIn("IMOP09U100 10,390.00 1 100% 10,390.00", t)
        self.assertIn("TOTAL 25,690.00", t)
        self.assertIn("Twenty Five Thousand Six Hundred Ninety Rupees Only", t)

    def test_ward_switching_sample(self):
        t = self.texts["Ward_Switching_Sample"]
        # WC001 repriced to Private workbook rate, adj 50% applied once
        self.assertIn("WC001 Per Day Ward charges 4,500.00 2 50% 4,500.00", t)
        # AG001 at Private rate
        self.assertIn("50,085.00 1 100% 50,085.00", t)
        # OP100R unlisted: portal rate/final kept, never deleted or altered
        self.assertEqual(t.count("OP100R"), 1)
        self.assertIn("OP100R 15,300.00 1 100% 15,300.00", t)
        self.assertIn("TOTAL 69,885.00", t)
        self.assertIn("Sixty Nine Thousand Eight Hundred Eighty Five Rupees Only", t)


class Portal230PersistenceTests(unittest.TestCase):
    def test_ward_state_survives_save_reopen_and_revision(self):
        import sys
        sys.path.insert(0, str(ROOT))
        from govclaim_store import Store
        tmp = Path(tempfile.mkdtemp(prefix="govclaim-portal230-store-"))
        store = Store(tmp, data_dir=tmp / "GovClaim Studio_Data")
        data = {
            "p": {"bill": "SAMPLE230", "name": "Portal Sample", "ip": "SAMPLE"},
            "rows": [{
                "code": "WC001", "qty": 2, "f": 0.5, "fix": True, "manualRate": 1500,
                "portalOrig": {"code": "WC001", "rate": 1500, "qty": 2, "packageCost": 3000,
                               "adjPct": 50, "total": 1500},
                "portal": {"source_serial_number": 1, "package_code": "WC001",
                           "package_type": "Surgical", "procedure_cost": 1500,
                           "stratification_cost": "Not Available", "quantity": 2,
                           "package_cost": 3000, "adjustment_factor": 50,
                           "final_total_amount": 1500, "source_row_text": "",
                           "catalogue_match_status": "Matched",
                           "source_batch_identifier": "B1"},
                "wardCalc": {"ward": 2, "rate": 4500, "matched": True, "matchedRate": 4500,
                             "source": "official", "packageCost": 9000, "finalAmount": 4500,
                             "status": "Matched", "manualOverride": True, "mode": "manual",
                             "origRate": 1500, "origQty": 2, "origAdjPct": 50, "origTotal": 1500},
            }, {
                "code": "OP100R", "qty": 1, "f": 1, "fix": True, "manualRate": 15300,
                "portalOrig": {"code": "OP100R", "rate": 15300, "qty": 1, "packageCost": 15300,
                               "adjPct": 100, "total": 15300},
                "portal": {"source_serial_number": 2, "package_code": "OP100R",
                           "package_type": "Surgical", "procedure_cost": 15300,
                           "stratification_cost": "Not Available", "quantity": 1,
                           "package_cost": 15300, "adjustment_factor": 100,
                           "final_total_amount": 15300, "source_row_text": "",
                           "catalogue_match_status": "Portal Source — Catalogue Match Unverified",
                           "source_batch_identifier": "B1"},
                "wardCalc": {"ward": 2, "rate": 15300, "matched": False, "matchedRate": None,
                             "source": None, "packageCost": 15300, "finalAmount": 15300,
                             "status": "Portal Rate — Catalogue Match Unavailable",
                             "manualOverride": True, "mode": "manual",
                             "origRate": 15300, "origQty": 1, "origAdjPct": 100, "origTotal": 15300},
            }],
            "items": [], "ex": [], "portalText": "raw paste kept",
            "wardDetection": {"status": "detected", "ward": 2,
                               "evidence": [{"code": "WC001", "ward": 2, "portalRate": 4500}],
                               "ambiguous": [], "unmatched": [], "batchId": "B1"},
            "wardManual": {"ward": 2, "applied": 2, "matched": 1, "unmatched": 1},
            "mergeOn": False,
        }
        obj = {"scheme": "CGHS", "bill": "SAMPLE230", "name": "Portal Sample",
               "ip": "SAMPLE", "ward": 2, "total": 19800, "data": data}
        store.save_claim(obj)
        cid = store.list_claims("SAMPLE230")[0]["id"]
        got = store.get_claim(cid)["data"]
        self.assertEqual(got["rows"][0]["wardCalc"]["finalAmount"], 4500)
        self.assertEqual(got["rows"][0]["wardCalc"]["origRate"], 1500)
        self.assertEqual(got["rows"][0]["portal"]["procedure_cost"], 1500)
        self.assertEqual(got["rows"][1]["code"], "OP100R")
        self.assertEqual(got["rows"][1]["wardCalc"]["status"],
                         "Portal Rate — Catalogue Match Unavailable")
        self.assertEqual(got["wardDetection"]["ward"], 2)
        self.assertEqual(got["wardManual"]["matched"], 1)
        # revise (ward back to General values recomputed from originals) -> rev 2 kept, rev 1 intact
        got["rows"][0]["wardCalc"].update({"ward": 0, "rate": 1500, "packageCost": 3000,
                                           "finalAmount": 1500, "matchedRate": 1500})
        obj2 = dict(obj); obj2["data"] = got; obj2["ward"] = 0; obj2["total"] = 16800
        store.save_claim(obj2)
        revs = store.claim_revisions("CGHS", "SAMPLE230")
        self.assertEqual(len(revs), 2)
        store.close()


if __name__ == "__main__":
    unittest.main()
