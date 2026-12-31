# -*- coding: utf-8 -*-
"""2.5.0 Railway Hospital Original Format — document-first editor tests.

Static guards (Railway-only selector, blank() default 'standard', the
document-first workspace replacing the 2.4.0 section grids: clickable
document rows, ask-before-merge prompt, inline add form, Undo/Redo; no
Source/Claim technical tables or status badges in the hospital block;
hospital PDF renderer carries no SOURCE AMT / FINANCIAL SUMMARY),
the Node harness (tests/hospital250_test.js: derivation unchanged,
summary parity, prompt groups, confirmed-merge/undo/keep-separate,
pharmacy same-rate rule, catalogue lookup), PDF samples
(tests/hospital250_pdf.js: Standard == Hospital totals, single
DRGU100, removed entry excluded, confirmed merge at first occurrence
with identical total, Patient Payable absent), and store persistence
(outputFormat, hospHidden, hospKeepSeparate, audits, merged sources
and docId survive save + reopen verbatim; raw uploaded PDF preserved
content-addressed). Interactive flows are covered by the jsdom
harness uitest250 (release verification).
"""
import re
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
PDFJS = (ROOT / "billpdf.js").read_text(encoding="utf-8")
HOSP_BLOCK = HTML[HTML.index("/*HOSP240_START*/"):HTML.index("/*HOSP240_END*/")]
HOSP_PDF = PDFJS[PDFJS.index("function createHospitalPdf(input)"):]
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


class Hospital250StaticTests(unittest.TestCase):
    def test_railway_only_format_selector(self):
        self.assertIn('id="railFmt"', HTML)
        self.assertIn("GovClaim Standard Format", HTML)
        self.assertIn("Hospital Original Format", HTML)
        self.assertIn("${s=='Railway'?`<label class=\"x\">Bill Output Format", HTML)

    def test_default_format_standard_backward_compatible(self):
        self.assertIn("outputFormat:'standard'", HTML)
        self.assertIn("hospHidden:{}", HTML)

    def test_cghs_never_enters_hospital_workspace(self):
        self.assertIn("s=='Railway'&&d.outputFormat=='hospital'", HTML)
        self.assertIn("j.scheme=='Railway'&&j.data&&j.data.outputFormat=='hospital'", HTML)
        self.assertGreaterEqual(HTML.count("outputFormat=='hospital'"), 5)

    def test_document_first_workspace_replaces_grids(self):
        # new document-first surface
        for needle in ["data-hselrow", "hospdoc", "hospbill",
                       "Duplicate entries found. Would you like to merge them?",
                       "Merge Selected</button>", "Keep Separate",
                       "+ Add Code / Qty", "Save Correction",
                       "data-hmergegroup", "data-hkeepsep", "data-haddcode",
                       "id=\"hospUndo\"", "id=\"hospRedo\"", "hospKeepSeparate"]:
            self.assertIn(needle, HOSP_BLOCK, needle)
        # 2.4.0 grid-editor surface is gone from the hospital block
        for gone in ["hospEditorHtml", "Original Source Entry", ">Source Amount<",
                     "Claim Amount", "Section navigation",
                     "haddsave", "hosp-amtov", "hosp-disc"]:
            self.assertNotIn(gone, HOSP_BLOCK, gone)

    def test_hospital_renderer_exported_and_separate(self):
        self.assertIn("function createHospitalPdf(input)", PDFJS)
        self.assertIn("createHospitalPdf: createHospitalPdf", PDFJS)
        self.assertIn("GovClaimPdf.createHospitalPdf", HTML)
        std = PDFJS[PDFJS.index("function createPdf(input)"):PDFJS.index("/* 2.5.0 Railway Hospital Original Format renderer")]
        self.assertNotIn("Hospital Original Format", std)

    def test_hospital_pdf_is_hospital_presentation(self):
        self.assertNotIn("SOURCE AMT", HOSP_PDF)
        self.assertNotIn("CLAIM AMT", HOSP_PDF)
        self.assertNotIn("FINANCIAL SUMMARY", HOSP_PDF)
        self.assertNotIn("CNSU100", HOSP_PDF)
        self.assertIn("Dept Total", HOSP_PDF)
        self.assertIn("Amount (", HOSP_PDF)
        self.assertIn("DRGU100", HOSP_PDF)
        # no automatic pharmacy grouping inside the hospital renderer
        self.assertNotIn("mergedLists", HOSP_PDF)

    def test_version_250_everywhere(self):
        self.assertIn("const APP_VERSION='2.8.1'", HTML)
        self.assertIn('VERSION = "2.8.1"', (ROOT / "app.py").read_text(encoding="utf-8"))
        self.assertIn('default="2.8.1"', (ROOT / "tools/make_release.py").read_text(encoding="utf-8"))
        wf = (ROOT / ".github/workflows/build-windows.yml").read_text(encoding="utf-8")
        self.assertIn("GovClaim-Studio-2.8.1-windows.zip", wf)
        self.assertIn("APP_VERSION='2\\.8\\.1'", wf)

    def test_original_pdf_never_overwritten_surface(self):
        self.assertIn("/api/documents/raw", HTML)
        self.assertIn("def store_document", (ROOT / "govclaim_store.py").read_text(encoding="utf-8"))


@unittest.skipUnless(NODE, "needs Node.js")
class Hospital250NodeTests(unittest.TestCase):
    def test_derivation_prompt_and_summary_harness(self):
        r = run_node(["tests/hospital250_test.js"])
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr[-2000:])
        self.assertIn("ALL HOSPITAL250 CHECKS PASSED", r.stdout)


@unittest.skipUnless(NODE and HAVE_PYPDF, "needs Node.js and pypdf (CI installs both)")
class Hospital250PdfTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        r = run_node(["tests/hospital250_pdf.js"], timeout=600)
        if r.returncode != 0:
            raise AssertionError(f"hospital250_pdf.js failed:\n{r.stdout}\n{r.stderr[-3000:]}")
        cls.sample = ROOT / "docs" / "V250_SAMPLE"

    def test_both_formats_identical_total(self):
        std = pdf_text(self.sample / "Railway_Standard_Format_Sample.pdf")
        hosp = pdf_text(self.sample / "Railway_Hospital_Original_Format_Sample.pdf")
        self.assertIn("TOTAL 25,184.00", std)
        self.assertRegex(re.sub(r"\s+", " ", hosp), r"Grand Total\s*:?\s*25,184\.00")
        self.assertIn("Twenty Five Thousand One Hundred Eighty Four Rupees Only", hosp)

    def test_hospital_document_structure(self):
        hosp = pdf_text(self.sample / "Railway_Hospital_Original_Format_Sample.pdf")
        for needle in ["In Patient Bill - Bill of Supply", "Room Rent", "Consultation", "Laboratory",
                       "Radiology", "Procedures", "IP Pharmacy", "Consumables",
                       "LB068+LB075", "RI066+RI070", "Dept Total", "UHID250"]:
            self.assertIn(needle, hosp, needle)
        self.assertEqual(hosp.count("DRGU100"), 1)
        self.assertNotIn("CNSU100", hosp)
        self.assertNotIn("SOURCE AMT", hosp)
        self.assertNotIn("FINANCIAL SUMMARY", hosp)
        self.assertNotIn("Patient Payable", hosp)
        self.assertNotIn("PATIENT PAYABLE ITEM", hosp)

    def test_confirmed_merge_first_occurrence_same_total(self):
        merged = pdf_text(self.sample / "Railway_Hospital_Merged_Entries_Sample.pdf")
        plain = pdf_text(self.sample / "Railway_Hospital_Original_Format_Sample.pdf")
        self.assertRegex(re.sub(r"\s+", " ", merged), r"Grand Total\s*:?\s*25,184\.00")
        self.assertEqual(re.sub(r"\s+", " ", plain).count("LB002 COMPLETE BLOOD COUNT"), 2)
        self.assertEqual(re.sub(r"\s+", " ", merged).count("LB002 COMPLETE BLOOD COUNT"), 1)

    def test_removed_entry_excluded_and_reconciled(self):
        rem = pdf_text(self.sample / "Railway_Hospital_Removed_Entry_Sample.pdf")
        self.assertRegex(re.sub(r"\s+", " ", rem), r"Grand Total\s*:?\s*24,684\.00")
        self.assertNotIn("MISC SERVICE NO CODE", rem)


class Hospital250StoreTests(unittest.TestCase):
    def _store(self):
        import sys
        sys.path.insert(0, str(ROOT))
        from govclaim_store import Store
        tmp = Path(tempfile.mkdtemp(prefix="govclaim250-"))
        return Store(tmp, data_dir=tmp / "GovClaim Studio_Data")

    def test_format_and_edit_state_roundtrip(self):
        store = self._store()
        data = {
            "p": {"bill": "B250", "name": "TEST", "ip": "BPLIP25001"},
            "rows": [{"code": "CC001", "qty": 2, "f": 1}],
            "items": [{"dept": "Laboratory", "name": "LB002 TEST", "qty": 3, "rate": 270, "amt": 810,
                       "codes": ["LB002"], "code": "LB002", "_uid": "h123",
                       "origSrc": {"name": "LB002 TEST", "qty": 1, "rate": 270, "amt": 270},
                       "mergedSources": [{"name": "LB002 TEST", "qty": 1, "amt": 270, "pg": 1}],
                       "audit": [{"field": "merged-qty-amt", "from": {"qty": 1}, "to": {"qty": 3}}]}],
            "pp": [], "ex": [], "outputFormat": "hospital",
            "hospHidden": {"Radiology": 1}, "hospKeepSeparate": {"Laboratory|LB002|27000||LB002TEST": 1},
            "docId": "deadbeef", "pharmDisc": 12, "consDisc": 8,
        }
        obj = {"scheme": "Railway", "bill": "B250", "name": "TEST", "ip": "BPLIP25001",
               "ward": 0, "total": 25184.0, "data": data}
        store.save_claim(obj)
        cid = store.list_claims("B250")[0]["id"]
        got = store.get_claim(cid)
        self.assertEqual(got["data"]["outputFormat"], "hospital")
        self.assertEqual(got["data"]["hospHidden"], {"Radiology": 1})
        self.assertTrue(got["data"]["hospKeepSeparate"])
        self.assertEqual(got["data"]["docId"], "deadbeef")
        self.assertEqual(got["data"]["items"][0]["mergedSources"][0]["pg"], 1)
        self.assertEqual(got["data"]["items"][0]["audit"][0]["field"], "merged-qty-amt")
        self.assertEqual(got["data"]["pharmDisc"], 12)
        store.save_claim(obj)
        revs = store.claim_revisions("Railway", "B250")
        self.assertEqual(len(revs), 2)
        cid2 = store.list_claims("B250")[0]["id"]
        got2 = store.get_claim(cid2)
        self.assertEqual(got2["data"]["outputFormat"], "hospital")

    def test_raw_document_preserved_content_addressed(self):
        store = self._store()
        blob = b"%PDF-fake-hospital-bill-bytes"
        doc_id = store.store_document(blob, "B250", "Railway", "hospital_bill.pdf")
        self.assertEqual(doc_id, __import__("hashlib").sha256(blob).hexdigest())
        stored = store.data_dir / "Documents" / f"{doc_id}.pdf"
        self.assertTrue(stored.exists())
        self.assertEqual(stored.read_bytes(), blob)
        store.store_document(blob, "B250", "Railway", "hospital_bill.pdf")
        self.assertEqual(stored.read_bytes(), blob)


if __name__ == "__main__":
    unittest.main()
