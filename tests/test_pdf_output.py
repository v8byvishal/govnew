"""Generated-PDF regression tests (requirements: real bill PDF review).

Generates PDFs with the bundled generator via Node (tests/pdf_test.js),
then extracts text with pypdf and asserts on the actual PDF content —
totals, placement, exclusions, headings — not just the source HTML.
Skipped cleanly when Node or pypdf is unavailable (CI installs both).
"""
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

try:
    from pypdf import PdfReader
    HAVE_PYPDF = True
except ImportError:
    HAVE_PYPDF = False

NODE = shutil.which("node")


def pages(pdf_path):
    return [(p.extract_text() or "") for p in PdfReader(str(pdf_path)).pages]


@unittest.skipUnless(NODE and HAVE_PYPDF, "needs Node.js and pypdf (CI installs both)")
class PdfOutputTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.out = Path(tempfile.mkdtemp(prefix="govclaim-pdf-test-"))
        result = subprocess.run([NODE, str(ROOT / "tests" / "pdf_test.js"), str(cls.out)],
                                capture_output=True, text=True, timeout=300, cwd=ROOT)
        if result.returncode != 0:
            raise AssertionError(f"pdf_test.js failed:\n{result.stdout}\n{result.stderr[-3000:]}")
        cls.log = result.stdout

    def texts(self, name):
        return pages(self.out / f"{name}.pdf")

    def joined(self, name):
        return "\n".join(self.texts(name))

    def norm(self, text):
        return " ".join(text.split())

    # 1/8/9: no internal counters, no Patient Payable, no browser/app headers
    def test_no_internal_processing_info_in_any_pdf(self):
        for name in ["reference_bill_page", "reference_bill_after", "reference_bill_inline",
                     "reference_bill_page_nomerge", "synthetic_small_page", "synthetic_railway_page"]:
            text = self.joined(name)
            self.assertNotIn("merge ke baad", text, name)
            self.assertNotIn("214 lines", text, name)
            self.assertNotRegex(text, r"\b\d+ lines\b")
            self.assertNotIn("PP-SECRET-ITEM", text, name)
            self.assertNotIn("Patient Payable", text, name)
            self.assertNotIn("GovClaim Studio", text, name)
            for page in self.texts(name):
                lines = [l for l in page.splitlines() if l.strip()]
                if lines:
                    self.assertNotRegex(lines[0], r"^\d{1,2}/\d{1,2}/\d{2,4},?\s+\d{1,2}:\d{2}",
                                        f"browser date/time header in {name}")

    def test_reference_totals_and_counts(self):
        # 5/6/7/12: totals, breakup total, 53 merged, words
        text = self.joined("reference_bill_page")
        self.assertIn("TOTAL AMOUNT: ₹1,93,361.58", text.replace("  ", " ") if "₹1,93,361.58" in text else text)
        self.assertIn("1,93,361.58", text)
        self.assertIn("1,11,802.08", text)                # pharmacy breakup total
        self.assertEqual(text.count("PHARMACY ITEM"), 53)  # merged entries intact
        self.assertIn("In Words-", text)
        self.assertIn("One Lakh Ninety Three Thousand Three Hundred Sixty One Rupees and Fifty Eight Paise Only", text)
        self.assertIn("DRGU100", text)
        self.assertEqual(text.count("DRGU100"), 1)         # linked once, never duplicated

    def test_merge_off_keeps_raw_rows(self):
        text = self.joined("reference_bill_page_nomerge")
        self.assertEqual(text.count("PHARMACY ITEM"), 60)
        self.assertIn("1,93,361.58", text)

    def test_package_code_headings_and_rupee(self):
        # 10/11: headings renamed, currency in headings, amounts numeric-only
        text = self.norm(self.joined("reference_bill_page"))
        self.assertIn("Package Code", text)
        self.assertIn("Rate (₹)", text)
        self.assertIn("Total Amount", text)
        self.assertNotIn("CGHS\nCODE", self.joined("reference_bill_page").upper())
        self.assertNotIn(">CGHS CODE<", text.upper().replace(" ", ""))
        self.assertNotIn("RS 1,93", text)  # amounts carry no RS prefix (₹ is in headings)

    def test_separate_page_placement(self):
        # 2: page mode -> annex heading starts a later page than the total
        pgs = self.texts("reference_bill_page")
        total_page = next(i for i, t in enumerate(pgs) if "TOTAL AMOUNT" in t)
        pharm_page = next(i for i, t in enumerate(pgs) if "PHARMACY ITEM 01" in t)
        self.assertGreater(pharm_page, total_page)
        self.assertIn("IP Pharmacy", pgs[pharm_page])
        # subsequent annex pages repeat the table header
        if len(pgs) > pharm_page + 1:
            self.assertIn("Particulars", pgs[pharm_page + 1])
            self.assertIn("Rate (₹)", pgs[pharm_page + 1])

    def test_inline_placement_after_drgu100_row(self):
        # 2/3: inline -> breakup heading between DRGU100 row and TOTAL
        text = self.joined("reference_bill_inline")
        self.assertLess(text.index("DRGU100"), text.index("IP Pharmacy"))
        self.assertLess(text.index("IP Pharmacy"), text.index("TOTAL AMOUNT"))
        self.assertIn("1,93,361.58", text)
        self.assertEqual(text.count("PHARMACY ITEM"), 53)

    def test_after_placement_small_bill(self):
        # 2: after mode -> breakup heading after the total on the same page (small bill)
        pgs = self.texts("synthetic_small_after")
        self.assertEqual(len(pgs), 1)
        text = pgs[0]
        self.assertLess(text.index("TOTAL AMOUNT"), text.index("SMALL PHARM A"))
        self.assertIn("₹1,360.00", text)
        self.assertIn("CNSU100", text)

    def test_small_page_mode_and_no_double_count(self):
        text = self.joined("synthetic_small_page")
        self.assertIn("₹1,360.00", text)
        self.assertIn("450.00", text)
        pgs = self.texts("synthetic_small_page")
        self.assertEqual(len(pgs), 2)
        self.assertIn("SMALL PHARM A", pgs[1])

    def test_railway_factors_and_multipage_headers(self):
        # 15 + preserved Railway rule in generated PDF
        pgs = self.texts("synthetic_railway_page")
        self.assertGreaterEqual(len(pgs), 3)
        text = "\n".join(pgs)
        self.assertIn("₹4,35,925.00", text)
        self.assertIn("Package Code", self.norm(pgs[0]))
        annex_pages = [t for t in pgs if "RAILWAY PHARM ITEM" in t]
        self.assertGreaterEqual(len(annex_pages), 2)
        for t in annex_pages[1:]:
            self.assertIn("Particulars", t)  # header repeats

    def test_filename_cases_run_in_node_harness(self):
        # 7/14: node harness asserts exact naming incl. fallbacks
        self.assertIn("BPLIP44061_MR_SANTOSH_KUMAR_SHARMA_33538_05-12-2026.pdf", self.log)
        self.assertIn("filename cases OK", self.log)


class PrintPathInvariantTests(unittest.TestCase):
    """Browser Print path (retained as the separate Print button)."""

    @classmethod
    def setUpClass(cls):
        cls.html = (ROOT / "index.html").read_text(encoding="utf-8")
        cls.billpdf = (ROOT / "billpdf.js").read_text(encoding="utf-8")

    def test_counter_is_screen_only(self):
        self.assertIn('<span class="x">: ${n} lines', self.html)  # .x hidden in print
        self.assertIn("@media print{header,aside,#vw,.x{display:none!important}", self.html)

    def test_breakup_position_setting(self):
        self.assertIn('data-st="breakPos"', self.html)
        self.assertIn(".pbk{break-before:page}", self.html)
        self.assertIn("pharmInline()", self.html)
        self.assertIn("breakupPos", self.billpdf)

    def test_no_browser_margin_box_or_rs_in_bill_amounts(self):
        self.assertNotIn("@bottom-left", self.html)
        paper = self.html.split("function paper()")[1].split("function annexTbl")[0]
        self.assertNotIn("RS ${money", paper)
        self.assertIn("Package Code", paper)
        self.assertIn("TOTAL AMOUNT: ₹", paper)
        self.assertIn("<thead>", paper)
        annex = self.html.split("function annexTbl")[1].split("function annexGroups")[0]
        self.assertIn("<thead>", annex)

    def test_save_pdf_is_distinct_from_print(self):
        self.assertIn("${b('pdf','Save PDF')}", self.html)
        self.assertIn("if(id=='pdf')", self.html)
        self.assertIn("GovClaimPdf.createPdf", self.html)
        self.assertIn("showSaveFilePicker", self.billpdf)
        self.assertIn("if(id=='pr')return print();", self.html)
        pdf_handler = self.html.split("if(id=='pdf')")[1].split("if(id=='bk')")[0]
        self.assertNotIn("print(", pdf_handler)

    def test_patient_payable_never_in_generated_pdf_code(self):
        # billpdf.js must never read the Patient Payable array
        self.assertNotIn("d.pp", self.billpdf)
        self.assertNotIn("data.pp", self.billpdf)
        code = "\n".join(l for l in self.billpdf.splitlines() if not l.strip().startswith("//") and not l.strip().startswith("*"))
        self.assertNotIn("Patient Payable", code)


if __name__ == "__main__":
    unittest.main()
