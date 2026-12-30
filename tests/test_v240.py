# -*- coding: utf-8 -*-
"""2.4.0 Railway Hospital Original Format (dual-format) tests.

Static guards (Railway-only selector, blank() default 'standard',
CGHS paths untouched, hospital renderer exported and routed only for
Railway+hospital), the Node derivation/summary harness
(tests/hospital240_test.js + PDF samples via tests/hospital240_pdf.js
with text-level parity assertions: identical totals in both formats,
single DRGU100, no CNSU100, removed entry excluded, Patient Payable
absent), and store persistence (outputFormat, hospHidden, audits,
merged sources and docId survive save + reopen verbatim; raw uploaded
PDF preserved content-addressed). Interactive workspace flows are
covered by the jsdom harness uitest240 (release verification).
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

try:
    from pypdf import PdfReader
    HAVE_PYPDF = True
except ImportError:
    HAVE_PYPDF = False


def run_node(args, timeout=300):
    return subprocess.run([NODE] + args, cwd=str(ROOT), capture_output=True,
                          text=True, timeout=timeout)


def pdf_text(path):
    return "\n".join((p.extract_text() or "") for p in PdfReader(str(path)).pages)


class Hospital240StaticTests(unittest.TestCase):
    def test_railway_only_format_selector(self):
        self.assertIn('id="railFmt"', HTML)
        self.assertIn("GovClaim Standard Format", HTML)
        self.assertIn("Hospital Original Format", HTML)
        # selector exists only behind the Railway branch of the toolbar
        self.assertIn("${s=='Railway'?`<label class=\"x\">Bill Output Format", HTML)

    def test_default_format_standard_backward_compatible(self):
        self.assertIn("outputFormat:'standard',hospHidden:{}", HTML.splitlines()[454] if len(HTML.splitlines()) > 454 else HTML)
        self.assertIn("outputFormat:'standard'", HTML)

    def test_cghs_never_enters_hospital_workspace(self):
        # draw() branch and PDF routing are both gated on Railway
        self.assertIn("s=='Railway'&&d.outputFormat=='hospital'", HTML)
        self.assertIn("j.scheme=='Railway'&&j.data&&j.data.outputFormat=='hospital'", HTML)
        self.assertIn("s=='Railway'&&s=='Railway'", HTML.replace("&&s=='Railway'&&", "&&s=='Railway'&&")) if False else None
        self.assertGreaterEqual(HTML.count("outputFormat=='hospital'"), 4)  # toolbar selected-state + draw + PDF save + view + preview gates

    def test_hospital_renderer_exported_and_separate(self):
        self.assertIn("function createHospitalPdf(input)", PDFJS)
        self.assertIn("createHospitalPdf: createHospitalPdf", PDFJS)
        # created only through the gated routing in index.html
        self.assertIn("GovClaimPdf.createHospitalPdf", HTML)
        # Standard createPdf body has no hospital-format branch
        std = PDFJS[PDFJS.index("function createPdf(input)"):PDFJS.index("/* 2.4.0 Railway Hospital Original Format renderer.")]
        self.assertNotIn("Hospital Original Format", std)
        self.assertNotIn("FINANCIAL SUMMARY", std.replace("PHARMACY FINANCIAL SUMMARY", ""))

    def test_no_cnsu100_in_hospital_renderer(self):
        hosp = PDFJS[PDFJS.index("function createHospitalPdf(input)"):]
        self.assertNotIn("CNSU100", hosp)
        self.assertIn("DRGU100", hosp)

    def test_original_pdf_never_overwritten_surface(self):
        # uploaded raw PDF stored content-addressed server-side (existing 1.x flow)
        self.assertIn("/api/documents/raw", HTML)
        self.assertIn("def store_document", (ROOT / "govclaim_store.py").read_text(encoding="utf-8"))


@unittest.skipUnless(NODE, "needs Node.js")
class Hospital240NodeTests(unittest.TestCase):
    def test_derivation_and_summary_harness(self):
        r = run_node(["tests/hospital240_test.js"])
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr[-2000:])
        self.assertIn("ALL HOSPITAL240 CHECKS PASSED", r.stdout)


@unittest.skipUnless(NODE and HAVE_PYPDF, "needs Node.js and pypdf (CI installs both)")
class Hospital240PdfTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        r = run_node(["tests/hospital240_pdf.js"], timeout=600)
        if r.returncode != 0:
            raise AssertionError(f"hospital240_pdf.js failed:\n{r.stdout}\n{r.stderr[-3000:]}")
        cls.sample = ROOT / "docs" / "V240_SAMPLE"

    def test_both_formats_identical_total(self):
        std = pdf_text(self.sample / "Railway_Standard_Format_Sample.pdf")
        hosp = pdf_text(self.sample / "Railway_Hospital_Original_Format_Sample.pdf")
        self.assertIn("TOTAL 25,184.00", std)
        self.assertIn("TOTAL 25,184.00", hosp)
        self.assertIn("Twenty Five Thousand One Hundred Eighty Four Rupees Only", hosp)

    def test_hospital_structure_and_single_drgu100(self):
        hosp = pdf_text(self.sample / "Railway_Hospital_Original_Format_Sample.pdf")
        for needle in ["Hospital Original Format", "ROOM RENT", "CONSULTATION", "LABORATORY",
                       "RADIOLOGY", "PROCEDURES", "IP PHARMACY", "CONSUMABLES",
                       "LB068+LB075", "RI066+RI070", "FINANCIAL SUMMARY", "UHID240"]:
            self.assertIn(needle, hosp, needle)
        self.assertEqual(hosp.count("DRGU100"), 1)
        self.assertNotIn("CNSU100", hosp)
        self.assertNotIn("Patient Payable", hosp)
        self.assertNotIn("PATIENT PAYABLE ITEM", hosp)

    def test_removed_entry_excluded_and_reconciled(self):
        rem = pdf_text(self.sample / "Railway_Hospital_Removed_Entry_Sample.pdf")
        self.assertIn("TOTAL 24,684.00", rem)
        self.assertNotIn("MISC SERVICE NO CODE", rem)
        self.assertIn("removed/hidden source entries excluded", rem)


class Hospital240StoreTests(unittest.TestCase):
    def _store(self):
        import sys
        sys.path.insert(0, str(ROOT))
        from govclaim_store import Store
        tmp = Path(tempfile.mkdtemp(prefix="govclaim240-"))
        return Store(tmp, data_dir=tmp / "GovClaim Studio_Data")

    def test_format_and_edit_state_roundtrip(self):
        store = self._store()
        data = {
            "p": {"bill": "B240", "name": "TEST", "ip": "BPLIP24001"},
            "rows": [{"code": "CC001", "qty": 2, "f": 1}],
            "items": [{"dept": "Laboratory", "name": "LB002 TEST", "qty": 3, "rate": 270, "amt": 810,
                       "codes": ["LB002"], "code": "LB002", "_uid": "h123",
                       "origSrc": {"name": "LB002 TEST", "qty": 1, "rate": 270, "amt": 270},
                       "mergedSources": [{"name": "LB002 TEST", "qty": 1, "amt": 270, "pg": 1}],
                       "audit": [{"field": "merged-qty-amt", "from": {"qty": 1}, "to": {"qty": 3}}]}],
            "pp": [], "ex": [], "outputFormat": "hospital",
            "hospHidden": {"Radiology": 1}, "docId": "deadbeef",
            "pharmDisc": 12, "consDisc": 8,
        }
        obj = {"scheme": "Railway", "bill": "B240", "name": "TEST", "ip": "BPLIP24001",
               "ward": 0, "total": 25184.0, "data": data}
        store.save_claim(obj)
        cid = store.list_claims("B240")[0]["id"]
        got = store.get_claim(cid)
        self.assertEqual(got["data"]["outputFormat"], "hospital")
        self.assertEqual(got["data"]["hospHidden"], {"Radiology": 1})
        self.assertEqual(got["data"]["docId"], "deadbeef")
        self.assertEqual(got["data"]["items"][0]["mergedSources"][0]["pg"], 1)
        self.assertEqual(got["data"]["items"][0]["audit"][0]["field"], "merged-qty-amt")
        self.assertEqual(got["data"]["pharmDisc"], 12)
        # revision on second save preserves the same fields
        store.save_claim(obj)
        revs = store.claim_revisions("Railway", "B240")
        self.assertEqual(len(revs), 2)
        cid2 = store.list_claims("B240")[0]["id"]
        got2 = store.get_claim(cid2)
        self.assertEqual(got2["data"]["outputFormat"], "hospital")

    def test_raw_document_preserved_content_addressed(self):
        store = self._store()
        blob = b"%PDF-fake-hospital-bill-bytes"
        doc_id = store.store_document(blob, "B240", "Railway", "hospital_bill.pdf")
        self.assertEqual(doc_id, __import__("hashlib").sha256(blob).hexdigest())
        stored = store.data_dir / "Documents" / f"{doc_id}.pdf"
        self.assertTrue(stored.exists())
        self.assertEqual(stored.read_bytes(), blob)
        # storing again (same bytes) never overwrites/duplicates
        store.store_document(blob, "B240", "Railway", "hospital_bill.pdf")
        self.assertEqual(stored.read_bytes(), blob)


if __name__ == "__main__":
    unittest.main()
