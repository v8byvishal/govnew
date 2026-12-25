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
                     "reference_bill_page_nomerge", "synthetic_small_page", "synthetic_railway_page",
                     "synthetic_merge_page", "synthetic_merge_page_nomerge", "synthetic_merge_manual",
                     "synthetic_merge_after", "synthetic_merge_inline", "layout_visual",
                     "synthetic_merge_browserpath"]:
            text = self.joined(name)
            self.assertNotIn("merge ke baad", text, name)
            self.assertNotIn("214 lines", text, name)
            self.assertNotRegex(text, r"\b\d+ lines\b")
            self.assertNotIn("PP-SECRET-ITEM", text, name)
            self.assertNotIn("Patient Payable", text, name)
            self.assertNotIn("GovClaim Studio", text, name)
            self.assertNotIn("127.0.0.1", text, name)
            self.assertNotIn("Different Source Rates", text, name)
            self.assertNotIn("Owner Admin Custom Code", text, name)
            self.assertNotIn("Unverified / Missing Code", text, name)
            self.assertNotRegex(text, r"\d{1,2}/\d{1,2}/\d{2,4},\s+\d{1,2}:\d{2}", name)
            for page in self.texts(name):
                lines = [l for l in page.splitlines() if l.strip()]
                if lines:
                    self.assertNotRegex(lines[0], r"^\d{1,2}/\d{1,2}/\d{2,4},?\s+\d{1,2}:\d{2}",
                                        f"browser date/time header in {name}")

    def test_reference_totals_and_counts(self):
        # 5/6/7/12: totals, breakup total, 53 merged, words
        text = self.joined("reference_bill_page")
        self.assertIn("TOTAL 1,93,361.58", self.norm(text))  # bordered TOTAL box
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

    def test_package_code_headings_and_rs_column(self):
        # Golden headings; currency in its own narrow RS column, never
        # attached inside the numeric amount cell.
        text = self.norm(self.joined("reference_bill_page"))
        self.assertIn("PACKAGE CODE", text)
        self.assertIn("PARTICULAR", text)
        self.assertIn("RATE", text)
        self.assertIn("QTY", text)
        self.assertIn("TOTAL AMT", text)
        self.assertNotIn("CGHS CODE", text)
        self.assertRegex(text, r"\bRS\s+[\d,]+\.\d{2}\b")  # RS column precedes total amt
        self.assertGreaterEqual(text.count(" RS "), 50)
        self.assertNotIn("₹", text)

    def test_separate_page_placement(self):
        # 2: page mode -> annex heading starts a later page than the total
        pgs = self.texts("reference_bill_page")
        total_page = next(i for i, t in enumerate(pgs) if "TOTAL 1,93,361.58" in t)
        pharm_page = next(i for i, t in enumerate(pgs) if "PHARMACY ITEM 01" in t)
        self.assertGreater(pharm_page, total_page)
        self.assertIn("PHARMACY BREAKUP", pgs[pharm_page])
        # subsequent annex pages repeat the table header
        if len(pgs) > pharm_page + 1:
            self.assertIn("PARTICULAR", pgs[pharm_page + 1])
            self.assertIn("RATE", pgs[pharm_page + 1])

    def test_inline_placement_after_drgu100_row(self):
        # 2/3: inline -> breakup heading between DRGU100 row and TOTAL
        text = self.joined("reference_bill_inline")
        self.assertLess(text.index("DRGU100"), text.index("PHARMACY BREAKUP"))
        self.assertLess(text.index("PHARMACY BREAKUP"), text.index("1,93,361.58"))
        self.assertIn("1,93,361.58", text)
        self.assertEqual(text.count("PHARMACY ITEM"), 53)

    def test_after_placement_small_bill(self):
        # 2: after mode -> breakup heading after the total (small bill); with
        # the golden top margin the annexure starts on the next page.
        pgs = self.texts("synthetic_small_after")
        self.assertEqual(len(pgs), 2)
        text = pgs[0]
        self.assertLess(text.index("TOTAL"), text.index("SMALL PHARM A"))
        self.assertIn("1,360.00", text)
        self.assertIn("CNSU100", text)

    def _frag_positions(self, name):
        """(text, x_pt, y_pt) fragments from page 1 using pypdf visitor."""
        frags = []
        def visitor(text, cm, tm, font_dict, font_size):
            if text.strip():
                frags.append((text, tm[4] * cm[0] + tm[5] * cm[2] + cm[4],
                              tm[4] * cm[1] + tm[5] * cm[3] + cm[5]))
        PdfReader(str(self.out / f"{name}.pdf")).pages[0].extract_text(
            visitor_text=visitor)
        return frags

    def test_custom_margins_move_printed_table(self):
        # 1.1.0: settings margins now drive the real PDF geometry (and the
        # live preview uses the same layoutFor). left=25mm/top=20mm must
        # move the table right and the title up vs the golden defaults.
        custom = self._frag_positions("synthetic_margins")
        golden = self._frag_positions("synthetic_merge_browserpath")
        def find(frags, needle):
            for text, x, y in frags:
                if needle in text:
                    return x, y
            return None
        cx, cy = find(custom, "PACKAGE"), find(custom, "Final - Bill")
        gx, gy = find(golden, "PACKAGE"), find(golden, "Final - Bill")
        self.assertTrue(cx and cy and gx and gy, (cx, cy, gx, gy))
        self.assertGreater(cx[0], gx[0] + 20)   # ~13mm further right
        self.assertGreater(cy[1], gy[1] + 40)   # title higher on the page

    def _row_amount(self, name, code, page_index=0):
        """Amount fragment on the same visual row as `code` (fragments)."""
        frags = []
        def visitor(text, cm, tm, font_dict, font_size):
            if text.strip():
                frags.append((text.strip(), tm[4] * cm[0] + tm[5] * cm[2] + cm[4],
                              tm[4] * cm[1] + tm[5] * cm[3] + cm[5]))
        PdfReader(str(self.out / f"{name}.pdf")).pages[page_index].extract_text(
            visitor_text=visitor)
        code_frag = next((f for f in frags if code in f[0]), None)
        self.assertIsNotNone(code_frag, f"{code} not found in {name}")
        same_row = [f[0] for f in frags
                    if abs(f[2] - code_frag[2]) < 4 and f[1] > code_frag[1] + 30]
        return same_row

    def test_railway_combined_single_drgu100(self):
        # 1.2.1: Railway combines Pharmacy+Consumables into ONE DRGU100
        # (10% once on combined gross 12,500 -> net 11,250). No CNSU100 row.
        row = self._row_amount("railway_pharm_page", "DRGU100")
        self.assertIn("11,250.00", row)
        joined = self.joined("railway_pharm_page")
        self.assertNotIn("CNSU100", joined)
        self.assertIn("Including Consumables", joined)
        self.assertIn("Combined Pharmacy & Consumables", joined)
        self.assertIn("Railway Discount 10% Applied", joined)
        self.assertIn("Combined Gross 12,500.00", joined)
        self.assertIn("Railway Discount (10%) -1,250.00", joined)
        # annexures keep original source totals, undiscounted item rates
        self.assertIn("Total 10,000.00", joined)
        self.assertIn("Total 2,500.00", joined)
        self.assertIn("MED A", joined)
        self.assertIn("CONS A", joined)

    def test_railway_reopen_no_double_discount(self):
        # Saved/reopened bill data (JSON round-trip) regenerates identically.
        row = self._row_amount("railway_pharm_reopened", "DRGU100")
        self.assertIn("11,250.00", row)
        self.assertNotIn("10,125.00", self.joined("railway_pharm_reopened"))

    def test_screenshot_reconstruction_combined_amounts(self):
        # Screenshot showed DRGU100 19,02,229.24 (pharmacy-only net under
        # 1.2.0) + CNSU100 1,04,734.35. Reconstructed grosses: pharmacy
        # 21,13,588.04 + consumables 1,04,734.35 = combined 22,18,322.39;
        # one 10% discount (2,21,832.24) -> single DRGU100 19,96,490.15.
        row = self._row_amount("railway_combined_page", "DRGU100")
        self.assertIn("19,96,490.15", row)
        joined = self.joined("railway_combined_page")
        self.assertNotIn("CNSU100", joined)
        self.assertIn("Pharmacy Gross 21,13,588.04", joined)
        self.assertIn("Consumables Gross 1,04,734.35", joined)
        self.assertIn("Combined Gross 22,18,322.39", joined)
        self.assertIn("Railway Discount (10%) -2,21,832.24", joined)
        self.assertIn("19,96,840.15", joined)  # total incl. CN001 350.00
        self.assertIn("Total 21,13,588.04", joined)   # pharmacy annexure gross
        self.assertIn("Total 1,04,734.35", joined)    # consumables annexure gross

    def test_screenshot_amounts_cghs_twin_unchanged(self):
        # Same source data under CGHS: separate undiscounted rows, no note.
        joined = self.joined("cghs_combined_page")
        self.assertIn("21,13,588.04", joined)
        self.assertIn("1,04,734.35", joined)
        self.assertNotIn("Combined Pharmacy & Consumables", joined)
        self.assertNotIn("Railway Discount", joined)

    def test_cghs_no_pharmacy_discount(self):
        # Identical inputs under CGHS: gross amount, no discount anywhere.
        row = self._row_amount("cghs_pharm_page", "DRGU100")
        self.assertIn("10,000.00", row)
        joined = self.joined("cghs_pharm_page")
        self.assertNotIn("Railway Pharmacy Discount", joined)
        self.assertNotIn("Pharmacy Gross Total", joined)
        self.assertNotIn("Combined Pharmacy & Consumables", joined)
        cons_row = self._row_amount("cghs_pharm_page", "CNSU100")
        self.assertIn("2,500.00", cons_row)  # CGHS keeps separate CNSU100

    def test_small_page_mode_and_no_double_count(self):
        text = self.joined("synthetic_small_page")
        self.assertIn("1,360.00", text)
        self.assertIn("450.00", text)
        pgs = self.texts("synthetic_small_page")
        self.assertEqual(len(pgs), 2)
        self.assertIn("SMALL PHARM A", pgs[1])

    def test_railway_factors_and_multipage_headers(self):
        # 15 + preserved Railway rule in generated PDF
        pgs = self.texts("synthetic_railway_page")
        self.assertGreaterEqual(len(pgs), 3)
        text = "\n".join(pgs)
        self.assertIn("4,35,125.00", text)  # 1.2.0: Railway pharmacy 10% discount applied (gross 8,000 -> DRGU100 7,200)
        self.assertIn("PACKAGE CODE", self.norm(pgs[0]))
        annex_pages = [t for t in pgs if "RAILWAY PHARM ITEM" in t]
        self.assertGreaterEqual(len(annex_pages), 2)
        for t in annex_pages[1:]:
            self.assertIn("PARTICULAR", t)  # header repeats

    def test_different_rates_stay_separate_by_default(self):
        # MEDICINE A 100x5 and 120x3 stay as two rows; MALIDENS likewise.
        text = self.norm(self.joined("synthetic_merge_page"))
        self.assertIn("MEDICINE A 100.00 5 RS 500.00", text)
        self.assertIn("Medicine A 120.00 3 RS 360.00", text)
        self.assertIn("MALIDENS I.V. 100ML 780.80 9 RS 7,027.20", text)
        self.assertIn("MALIDENS I.V. 100ML 819.84 6 RS 4,919.04", text)
        self.assertNotIn("107.50", text)
        self.assertNotIn("Different Source Rates", text)
        self.assertIn("TOTAL 15,756.24", text)  # main total incl. custom row + pharmacy + consumables
        self.assertIn("13,306.24", text)      # pharmacy breakup total (not added twice)
        self.assertIn("OWN001", text)
        self.assertIn("Owner added procedure", text)
        self.assertNotIn("Owner Admin Custom Code", text)  # no internal labels in PDF
        self.assertIn("2,000.00", text)

    def test_manual_merge_only_when_user_approved(self):
        # MEDICINE A manually merged -> weighted rate shown, MALIDENS still separate.
        text = self.norm(self.joined("synthetic_merge_manual"))
        self.assertIn("MEDICINE A 107.50 8 RS 860.00", text)
        self.assertNotIn("Different Source Rates", text)
        self.assertIn("MALIDENS I.V. 100ML 780.80 9 RS 7,027.20", text)
        self.assertIn("MALIDENS I.V. 100ML 819.84 6 RS 4,919.04", text)
        self.assertIn("TOTAL 15,756.24", text)  # merging never changes the total

    def test_browser_path_pdf_generates_without_input_jspdf(self):
        # Regression: browser Save PDF resolves jsPDF from the global; the
        # old code referenced an out-of-scope `root` and threw ReferenceError.
        self.assertNotIn("root.jspdf", (ROOT / "billpdf.js").read_text(encoding="utf-8"))
        self.assertIn("globalThis.jspdf", (ROOT / "billpdf.js").read_text(encoding="utf-8"))
        text = self.norm(self.joined("synthetic_merge_browserpath"))
        self.assertIn("PACKAGE CODE", text)
        self.assertIn("TOTAL 15,756.24", text)
        self.assertIn("MALIDENS I.V. 100ML 780.80 9 RS 7,027.20", text)

    def test_pharmacy_and_consumables_are_separate_sections(self):
        text = self.norm(self.joined("synthetic_merge_page"))
        self.assertIn("PHARMACY BREAKUP", text)
        self.assertIn("CONSUMABLES BREAKUP", text)
        # main bill (with DRGU100/CNSU100 summary rows) comes first
        self.assertLess(text.index("TOTAL 15,756.24"), text.index("PHARMACY BREAKUP"))
        self.assertLess(text.index("PHARMACY BREAKUP"), text.index("CONSUMABLES BREAKUP"))
        self.assertEqual(text.count("DRGU100"), 1)
        self.assertEqual(text.count("CNSU100"), 1)
        self.assertIn("COTTON WOOL 100G 50.00 2 RS 100.00", text)

    def test_reference_layout_and_dynamic_footer(self):
        pgs = self.texts("reference_bill_page")
        first = pgs[0]
        self.assertIn("Final - Bill", first)
        self.assertIn("BILL NO- 33538", first)
        self.assertIn("Patient Name:- Mr Santosh Kumar Sharma", first)
        self.assertIn("D.O.A -", first)
        self.assertIn("D.O.D -", first)
        text = self.norm("\n".join(pgs))
        self.assertLess(text.index("D.O.D -"), text.index("PACKAGE CODE"))
        self.assertLess(text.index("DRGU100"), text.index("TOTAL 1,93,361.58"))
        self.assertLess(text.index("TOTAL 1,93,361.58"), text.index("In Words-"))
        self.assertLess(text.index("In Words-"), text.index("Authorised Signatory"))
        self.assertIn("Apollo Sage Hospital", text)
        for i, pg in enumerate(pgs, 1):
            self.assertRegex(pg, rf"Page {i} of {len(pgs)}\s+-\s+BPL-ICR-33538\s+-\s+BPLIP 44061")

    def test_layout_visual_golden_structure(self):
        # Long multi-page main bill in the golden template: repeated headers,
        # RS column on every row, dynamic footer, separate MALIDENS rows.
        pgs = self.texts("layout_visual")
        self.assertGreaterEqual(len(pgs), 8)
        text = self.norm("\n".join(pgs))
        self.assertIn("PACKAGE CODE PARTICULAR RATE QTY TOTAL AMT", text)
        self.assertGreaterEqual(text.count(" RS "), 150)
        self.assertIn("MALIDENS I.V. 100ML 780.80 9 RS 7,027.20", text)
        self.assertIn("MALIDENS I.V. 100ML 819.84 6 RS 4,919.04", text)
        self.assertIn("PHARMACY BREAKUP", text)
        self.assertIn("CONSUMABLES BREAKUP", text)
        self.assertNotIn("₹", text)
        for i, pg in enumerate(pgs, 1):
            self.assertRegex(pg, rf"Page {i} of {len(pgs)}\s+-\s+BPL-ICR-33538\s+-\s+BPLIP 44061")

    def test_smart_merge_keeps_different_strengths_and_forms_separate(self):
        text = self.norm(self.joined("synthetic_merge_page"))
        self.assertIn("MEDICINE A 250MG TAB", text)
        self.assertIn("MEDICINE A 100MG CAPSULE", text)
        # Same-rate MEDICINE B merges cleanly; no internal warning text anywhere.
        self.assertIn("MEDICINE B 50.00 4 RS 200.00", text)
        self.assertNotIn("Different Source Rates", text)

    def test_smart_merge_off_keeps_source_rows(self):
        text = self.norm(self.joined("synthetic_merge_page_nomerge"))
        self.assertNotIn("Different Source Rates", text)
        self.assertNotIn("107.50", text)
        self.assertIn("MEDICINE A 100.00 5 RS 500.00", text)
        self.assertIn("Medicine A 120.00 3 RS 360.00", text)
        self.assertIn("MALIDENS I.V. 100ML 819.84 6 RS 4,919.04", text)
        self.assertIn("TOTAL 15,756.24", text)

    def test_filename_cases_run_in_node_harness(self):
        # 7/14: node harness asserts exact naming incl. fallbacks
        self.assertIn("BPLIP44061_MR._SANTOSH_KUMAR_SHARMA_33538_05-12-2026.pdf", self.log)
        self.assertIn("filename cases OK", self.log)
        self.assertIn("medicine merge unit checks OK", self.log)
        self.assertIn("browser-path PDF generation OK", self.log)


class PrintPathInvariantTests(unittest.TestCase):
    """Browser Print path (retained as the separate Print button)."""

    @classmethod
    def setUpClass(cls):
        cls.html = (ROOT / "index.html").read_text(encoding="utf-8")
        cls.billpdf = (ROOT / "billpdf.js").read_text(encoding="utf-8")

    def test_counter_is_screen_only(self):
        # line counters exist only in on-screen annex headings, never in PDFs
        # (asserted on generated PDFs in PdfOutputTests); no browser-print CSS.
        self.assertIn('<span class="x">: ${n} lines', self.html)
        self.assertNotIn("@media print", self.html)

    def test_breakup_position_setting(self):
        self.assertIn('data-st="breakPos"', self.html)
        self.assertIn("pbk", self.html)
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

    def test_save_pdf_is_the_only_output_action(self):
        self.assertIn("${b('pdf','Save PDF')}", self.html)
        self.assertIn("if(id=='pdf')", self.html)
        self.assertIn("GovClaimPdf.createPdf", self.html)
        self.assertIn("manualMerges:d.manualMerges||{}", self.html)
        self.assertIn("showSaveFilePicker", self.billpdf)
        self.assertNotIn("Print / PDF", self.html)     # Print button removed
        self.assertNotIn("window.print", self.html)
        self.assertNotIn("if(id=='pr')", self.html)
        pdf_handler = self.html.split("if(id=='pdf')")[1].split("if(id=='bk')")[0]
        self.assertNotIn("print(", pdf_handler)

    def test_medicine_review_ui_rules(self):
        self.assertIn("isPharm=/pharmacy/i.test(t)", self.html)
        self.assertIn("data-manualmerge", self.html)
        self.assertIn("Merge Manually", self.html)
        self.assertIn("Keep Separate", self.html)
        self.assertIn("kept separate by default", self.html)
        self.assertIn("Inspect source rates", self.html)
        self.assertIn("fullKey", self.html)
        self.assertIn("manualMerged", self.html)
        self.assertNotIn("Different Source Rates", self.html)

    def test_saved_bills_and_owner_ui(self):
        for label in ("View Bill", "Reopen Bill", "Edit Bill", "Previous Revisions",
                      "Restore Bill", "Permanent Delete", "Recycle Bin"):
            self.assertIn(label, self.html)
        self.assertIn("Owner: Vishal Chauhan Admin", self.html)
        self.assertNotIn('id="ownerName"', self.html)
        self.assertIn("Custom Codes", self.html)
        self.assertIn("Code Review", self.html)
        self.assertIn("Unverified / Missing Code", self.html)
        self.assertIn("No rate invented", self.html)

    def test_english_ui_catalogue_and_no_hinglish(self):
        # Central English UI string catalogue exists and is used by Save PDF.
        self.assertIn("const UI={", self.html)
        self.assertIn("UI.pdfFailed", self.html)
        self.assertIn("UI.pdfGenerating", self.html)
        self.assertIn("PDF generation failed. Please check the application logs.", self.html)
        self.assertIn("Bill saved successfully (revision ${j.rev}).", self.html)
        self.assertIn("Add to bill", self.html)
        self.assertIn("Rebuild search index", self.html)
        for tok in ("nahi bana", "ho gaya", "ban raha", "karein", "banayein", "dabayein",
                    "ke baad", "Dhundein", "jodein", "Padh raha", "galat hai", "dobara",
                    "freshenge", "Hataye gaye", "nahi khula", "nahi mila", "chahiye",
                    "daalein", "Seedha", ", farq ", " wapas", "dawai", "ke liye", "me dhundhta"):
            self.assertNotIn(tok, self.html, tok)

    def test_patient_payable_never_in_generated_pdf_code(self):
        # billpdf.js must never read the Patient Payable array
        self.assertNotIn("d.pp", self.billpdf)
        self.assertNotIn("data.pp", self.billpdf)
        code = "\n".join(l for l in self.billpdf.splitlines() if not l.strip().startswith("//") and not l.strip().startswith("*"))
        self.assertNotIn("Patient Payable", code)


if __name__ == "__main__":
    unittest.main()
