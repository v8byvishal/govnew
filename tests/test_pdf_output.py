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
        self.assertGreaterEqual(text.count(" RS "), 8)  # v2.0.0: hospital-format annexure has no RS column; main bill keeps golden RS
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
            self.assertIn("Particulars / Item Name", pgs[pharm_page + 1])  # hospital-format header repeats
            self.assertIn("Item Code", pgs[pharm_page + 1])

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
        # 1.2.2: ONE DRGU100 (defaults 10%/10% on grosses 10,000 + 2,500 ->
        # net 11,250). 1.9.0: the main bill shows only the concise
        # discount-percentage line beside DRGU100; the detailed
        # PHARMACY FINANCIAL SUMMARY prints beneath the ONE continuous
        # PHARMACY BREAKUP (no CONSUMABLES BREAKUP heading).
        row = self._row_amount("railway_pharm_page", "DRGU100")
        self.assertIn("11,250.00", row)
        joined = self.joined("railway_pharm_page")
        self.assertNotIn("CNSU100", joined)
        self.assertIn("Including Consumables", joined)
        self.assertIn("Discount 10% Applied", joined)
        for forbidden in ("Combined Pharmacy & Consumables", "Combined Gross",
                          "Railway Discount (10%)", "CONSUMABLES BREAKUP",
                          "OTHER ITEMS"):
            self.assertNotIn(forbidden, joined)
        self.assertEqual(joined.count("PHARMACY BREAKUP"), 1)
        self.assertIn("PHARMACY FINANCIAL SUMMARY", joined)
        self.assertIn("Final Combined DRGU100 Net Total 11,250.00", " ".join(joined.split()))
        # single annexure: original item rates, one combined source total
        self.assertIn("Total 12,500.00", joined)
        self.assertIn("MED A", joined)
        self.assertIn("CONS A", joined)
        self.assertLess(joined.index("MED A"), joined.index("CONS A"))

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
        self.assertIn("Discount 10% Applied", joined)
        for forbidden in ("Combined Gross",
                          "Railway Discount (10%)", "CONSUMABLES BREAKUP"):
            self.assertNotIn(forbidden, joined)
        self.assertIn("19,96,840.15", joined)  # total incl. CN001 350.00
        # one continuous annexure with the combined ORIGINAL source total
        self.assertIn("Total 22,18,322.39", joined)
        self.assertIn("Final Combined DRGU100 Net Total 19,96,490.15", " ".join(joined.split()))
        self.assertEqual(joined.count("PHARMACY BREAKUP"), 1)

    def test_screenshot_amounts_cghs_twin_unchanged(self):
        # Same source data under CGHS: separate undiscounted rows, both
        # annexure headings, no discount text anywhere (1.2.2 Railway-only).
        joined = self.joined("cghs_combined_page")
        self.assertIn("21,13,588.04", joined)
        self.assertIn("1,04,734.35", joined)
        self.assertIn("CNSU100", joined)
        self.assertIn("PHARMACY BREAKUP", joined)
        self.assertIn("CONSUMABLES BREAKUP", joined)
        self.assertNotIn("Combined Pharmacy & Consumables", joined)
        self.assertNotIn("Railway Discount", joined)
        self.assertNotIn("Discount 10% Applied", joined)
        self.assertNotIn("Discount Applied", joined)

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

    def test_railway_19_other_items_in_main_bill(self):
        # 1.2.2 reference fixture (19-page bill): previous main total
        # 27,72,013.04 excluded four unrecognized-code entries totalling
        # 2,248.25; corrected total 27,74,261.29 includes them exactly
        # once as normal main-bill rows with BLANK Package Code.
        joined = self.joined("railway_19_page")
        self.assertIn("27,74,261.29", joined)
        self.assertIn("Twenty Seven Lakh Seventy Four Thousand Two Hundred "
                      "Sixty One Rupees and Twenty Nine Paise Only", joined)
        self.assertNotIn("OTHER ITEMS", joined)
        self.assertNotIn("CONSUMABLES BREAKUP", joined)
        self.assertEqual(joined.count("PHARMACY BREAKUP"), 1)
        self.assertIn("Discount 10% Applied", joined)
        self.assertIn("19,96,490.15", joined)  # single combined DRGU100
        for name in ("CK (CPK): Creatine Kinase - Serum (289183)",
                     "DOPPLER LOWER LIMB VENOUS BOTH (4241901)",
                     "TRACHEOSTOMY CHANGE", "WET MOUNT (278767)"):
            self.assertIn(name, joined)
        self.assertIn("3,125.00", joined)   # tracheostomy rate preserved
        self.assertIn("0.25", joined)       # ... and its quantity
        self.assertIn("781.25", joined)     # ... and amount (once)
        # positional proof: no text in the Package Code column on those rows
        # (pypdf visitor positions; CI test env has pypdf, not PyMuPDF)
        col_right_pt = (12 + 25.25) * 72 / 25.4
        frags = []
        def _vis(text, cm, tm, font_dict, font_size):
            if text.strip():
                frags.append((text.strip(),
                              tm[4] * cm[0] + tm[5] * cm[2] + cm[4],
                              tm[4] * cm[1] + tm[5] * cm[3] + cm[5]))
        for page in PdfReader(str(self.out / "railway_19_page.pdf")).pages:
            page.extract_text(visitor_text=_vis)
        for marker in ("TRACHEOSTOMY", "DOPPLER", "WET MOUNT"):
            hits = [f for f in frags if marker in f[0]]
            self.assertTrue(hits, marker)
            y0 = hits[0][2]
            self.assertGreater(hits[0][1], col_right_pt - 2, marker)
            leftovers = [f[0] for f in frags
                         if abs(f[2] - y0) < 4 and f[1] < col_right_pt - 2]
            self.assertEqual(leftovers, [], marker)
        # CGHS twin of the identical data: Other Items stay an annexure,
        # main total excludes them, both breakup headings remain.
        cg = self.joined("cghs_19_page")
        self.assertIn("OTHER ITEMS", cg)
        self.assertIn("CONSUMABLES BREAKUP", cg)
        self.assertIn("29,93,845.28", cg)   # rows + grosses, others excluded
        self.assertNotIn("27,74,261.29", cg)
        self.assertNotIn("Discount 10% Applied", cg)

    def test_railway_asymmetric_discount_percentages(self):
        # Pharmacy 10% / Consumables 5% on the small fixture (grosses
        # 10,000 + 2,500): 9,000 + 2,375 = DRGU100 11,375.00. 1.9.0: the
        # main bill carries only the concise percentage line; the
        # detailed PHARMACY FINANCIAL SUMMARY sits beneath the single
        # continuous Pharmacy Breakup and its final net equals DRGU100.
        row = self._row_amount("railway_disc_asym", "DRGU100")
        self.assertIn("11,375.00", row)
        joined = self.joined("railway_disc_asym")
        self.assertIn("Pharmacy Discount 10% | Consumables Discount 5%", joined)
        self.assertNotIn("Discount 10% Applied", joined)
        self.assertNotIn("Combined Gross", joined)
        self.assertNotIn("CNSU100", joined)
        self.assertIn("PHARMACY FINANCIAL SUMMARY", joined)
        self.assertIn("Pharmacy Gross Total", joined)
        self.assertIn("Less: Pharmacy Discount (10%)", joined)
        self.assertIn("Pharmacy Net Total", joined)
        self.assertIn("Consumables Gross Total", joined)
        self.assertIn("Less: Consumables Discount (5%)", joined)
        self.assertIn("Consumables Net Total", joined)
        self.assertIn("Final Combined DRGU100 Net Total", joined)
        # summary is beneath the breakup, after the main-bill total words
        self.assertLess(joined.index("PHARMACY BREAKUP"), joined.index("PHARMACY FINANCIAL SUMMARY"))
        self.assertNotIn("CONSUMABLES BREAKUP", joined)
        self.assertIn("11,725.00", joined)  # 350 + 11,375

    def test_cghs_portal_rows_faithful_no_double_adjustment(self):
        # 1.3.0: portal-imported CGHS rows show verbatim Procedure Cost as
        # Rate, verbatim Quantity, the Adjustment Factor column, and the
        # portal Final Total Amount (never re-adjusted, never re-priced
        # from the workbook). Repeated codes stay separate, source order.
        joined = self.joined("cghs_portal_page")
        self.assertIn("ADJ%", joined)
        self.assertEqual(joined.count("CC001"), 2)
        self.assertGreaterEqual(joined.count("100%"), 2)
        self.assertIn("50%", joined)
        self.assertGreaterEqual(joined.count("25%"), 2)
        self.assertIn("5,400.00", joined)     # procedure cost as Rate
        self.assertIn("37,800.00", joined)    # portal final amounts
        self.assertIn("79,132.50", joined)    # TOTAL = sum of portal finals
        self.assertNotIn("39,245.63", joined) # double-adjusted total absent
        self.assertIn("Seventy Nine Thousand One Hundred Thirty Two Rupees "
                      "and Fifty Paise Only", joined)
        self.assertLess(joined.index("CC001"), joined.index("CC011"))
        self.assertLess(joined.index("CC011"), joined.index("GP009"))
        self.assertNotIn(" RS ", joined)  # Adj% replaces currency col here

    def test_cghs_portal_65_rows_and_legacy_shape(self):
        # 1.4.0: full 65-row portal bill (snake_case source model) plus
        # the small fixture's legacy camelCase row render identically.
        joined = self.joined("cghs_portal65_page")
        self.assertEqual(joined.count("CC001"), 17)
        self.assertIn("ADJ%", joined)
        self.assertIn("6,99,120.00", joined)
        self.assertIn("Six Lakh Ninety Nine Thousand One Hundred Twenty "
                      "Rupees Only", joined)
        self.assertGreaterEqual(joined.count("100%"), 17)
        small = self.joined("cghs_portal_page")  # row 2 is legacy camelCase
        self.assertIn("79,132.50", small)

    def test_cghs_portal24_priority_order_and_total(self):
        # 1.5.0: scrambled portal paste (RP001 first, WC001 near the
        # end) must print CC001, WC001, CN002, then 100%, 50%, 25%.
        joined = self.joined("cghs_portal24_page")
        def pos(s):
            i = joined.find(s)
            self.assertGreaterEqual(i, 0, s)
            return i
        self.assertLess(pos("CC001"), pos("WC001"))
        self.assertLess(pos("WC001"), pos("CN002"))
        self.assertLess(pos("CN002"), pos("RP001"))       # 100% group
        self.assertLess(pos("2,588.00"), pos("2,250.00"))  # last 100% < first 50%
        self.assertLess(pos("500.00"), pos("157.50"))      # last 50% < first 25%
        self.assertEqual(joined.count("CC011"), 3)
        self.assertIn("7,27,156.65", joined)
        self.assertIn("Seven Lakh Twenty Seven Thousand One Hundred "
                      "Fifty Six Rupees and Sixty Five Paise Only", joined)

    def test_railway_proc_rule_before_after(self):
        # 1.6.0 optional Railway procedure rule sample bills: candidates
        # AG001 100%, NS039 50%, CC011 (x2 rows) 25%; EP092 existing 50%
        # preserved; CC001/LB068/CC002 untouched.
        before = self.joined("railway_proc_before")
        after = self.joined("railway_proc_after")
        self.assertIn("1,46,880.00", before)
        self.assertIn("1,20,780.00", after)
        self.assertIn("19,350.00", after)
        self.assertNotIn("19,350.00", before)
        self.assertIn("6,030.00", before)
        self.assertIn("6,030.00", after)
        self.assertIn("One Lakh Twenty Thousand Seven Hundred Eighty "
                      "Rupees Only", after)

    def test_v170_legacy_auto_flag_does_not_reassign_factors(self):
        # 1.7.0: the legacy automatic Railway assignment was removed from
        # screen AND PDF. A legacy saved bill with auto:true must render
        # its STORED row factors (NS039 50%, EP092 25%, CC011 100% x2),
        # not a catalogue re-ranking. Stored total 34,177.50; the old
        # auto ranking would have produced 48,825.00.
        text = self.joined("v170_legacy_auto")
        self.assertIn("18,382.50", text)   # NS039 36765 x 1 x 50%
        self.assertIn("3,015.00", text)    # EP092 12060 x 1 x 25%
        self.assertIn("9,000.00", text)    # CC011 4500 x 2 x 100%
        self.assertIn("2,700.00", text)    # CC003 once
        self.assertIn("1,080.00", text)    # CC002 90 x 12h
        self.assertIn("34,177.50", text)   # stored-factor total
        self.assertNotIn("48,825.00", text)  # old auto-ranking total
        self.assertEqual(text.count("CC003"), 1)
        self.assertNotIn("Discount 10% Applied", text)  # no pharmacy rows

    def test_v180_portal_holdout_blank_particulars(self):
        # 1.8.0: held-out hospital source row excluded from PDF + total
        # (₹7,684.56, not ₹13,684.56); a code without any description
        # prints BLANK particulars (code appears once only, in the code
        # column); a manually entered particular is printed; the
        # app-only "Description Required" indicator never reaches PDF.
        text = self.joined("v180_portal_holdout")
        self.assertIn("7,684.56", text)
        self.assertNotIn("13,684.56", text)
        self.assertIn("Manual Particulars Text", text)
        self.assertNotIn("Description Required", text)
        self.assertEqual(text.count("ZZ999"), 1)
        self.assertEqual(text.count("WC001"), 1)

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
        # 1.7.0: the fixture stores f:1 on every row with the legacy
        # auto:true flag. Stored factors are now authoritative, so the
        # total is 7,32,800.00 (incl. DRGU100 7,200 after the 10%
        # pharmacy discount). The pre-1.7.0 auto re-ranking produced
        # 4,35,125.00 and must no longer appear.
        self.assertIn("7,32,800.00", text)
        self.assertNotIn("4,35,125.00", text)
        self.assertIn("PACKAGE CODE", self.norm(pgs[0]))
        annex_pages = [t for t in pgs if "RAILWAY PHARM ITEM" in t]
        self.assertGreaterEqual(len(annex_pages), 2)
        for t in annex_pages[1:]:
            self.assertIn("Particulars / Item Name", t)  # hospital-format header repeats

    def test_different_rates_stay_separate_by_default(self):
        # MEDICINE A 100x5 and 120x3 stay as two rows; MALIDENS likewise.
        text = self.norm(self.joined("synthetic_merge_page"))
        self.assertIn("Item Code", text)  # v2.0.0 hospital-format pharmacy columns
        self.assertIn("MEDICINE A 5 100.00 500.00", text)
        self.assertIn("Medicine A 3 120.00 360.00", text)
        self.assertIn("MALIDENS I.V. 100ML 9 780.80 7,027.20", text)
        self.assertIn("MALIDENS I.V. 100ML 6 819.84 4,919.04", text)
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
        self.assertIn("MEDICINE A 8 107.50 860.00", text)
        self.assertNotIn("Different Source Rates", text)
        self.assertIn("MALIDENS I.V. 100ML 9 780.80 7,027.20", text)
        self.assertIn("MALIDENS I.V. 100ML 6 819.84 4,919.04", text)
        self.assertIn("TOTAL 15,756.24", text)  # merging never changes the total

    def test_browser_path_pdf_generates_without_input_jspdf(self):
        # Regression: browser Save PDF resolves jsPDF from the global; the
        # old code referenced an out-of-scope `root` and threw ReferenceError.
        self.assertNotIn("root.jspdf", (ROOT / "billpdf.js").read_text(encoding="utf-8"))
        self.assertIn("globalThis.jspdf", (ROOT / "billpdf.js").read_text(encoding="utf-8"))
        text = self.norm(self.joined("synthetic_merge_browserpath"))
        self.assertIn("PACKAGE CODE", text)
        self.assertIn("TOTAL 15,756.24", text)
        self.assertIn("MALIDENS I.V. 100ML 9 780.80 7,027.20", text)

    def test_pharmacy_and_consumables_are_separate_sections(self):
        text = self.norm(self.joined("synthetic_merge_page"))
        self.assertIn("PHARMACY BREAKUP", text)
        self.assertIn("CONSUMABLES BREAKUP", text)
        # main bill (with DRGU100/CNSU100 summary rows) comes first
        self.assertLess(text.index("TOTAL 15,756.24"), text.index("PHARMACY BREAKUP"))
        self.assertLess(text.index("PHARMACY BREAKUP"), text.index("CONSUMABLES BREAKUP"))
        self.assertEqual(text.count("DRGU100"), 1)
        self.assertEqual(text.count("CNSU100"), 1)
        self.assertIn("COTTON WOOL 100G 2 50.00 100.00", text)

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
        self.assertGreaterEqual(text.count(" RS "), 132)  # v2.0.0: annexure rows use hospital format; main-bill RS unchanged
        self.assertIn("MALIDENS I.V. 100ML 9 780.80 7,027.20", text)
        self.assertIn("MALIDENS I.V. 100ML 6 819.84 4,919.04", text)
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
        self.assertIn("MEDICINE B 4 50.00 200.00", text)
        self.assertNotIn("Different Source Rates", text)

    def test_smart_merge_off_keeps_source_rows(self):
        text = self.norm(self.joined("synthetic_merge_page_nomerge"))
        self.assertNotIn("Different Source Rates", text)
        self.assertNotIn("107.50", text)
        self.assertIn("MEDICINE A 5 100.00 500.00", text)
        self.assertIn("Medicine A 3 120.00 360.00", text)
        self.assertIn("MALIDENS I.V. 100ML 6 819.84 4,919.04", text)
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
        # 2.8.0: Save PDF builds its input via hospPdfInputFull (manualMerges passed through)
        self.assertIn("manualMerges:(dataObj&&dataObj.manualMerges)||{}", self.html)
        self.assertIn("const pdfInput=hospPdfInputFull(", self.html)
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
        self.assertIn("Inspect source records", self.html)
        self.assertIn("fullKey", self.html)
        self.assertIn("manualMerged", self.html)
        self.assertNotIn("Different Source Rates", self.html)

    def test_saved_bills_and_owner_ui(self):
        for label in ("View Bill", "Open Bill", "Edit / Revise", "Revision History",
                      "Recover Deleted Bill", "Permanent Delete", "Recycle Bin",
                      "CGHS Bills", "Railway Bills", "Download Bill Register (Excel)"):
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
        self.assertIn("Bill saved successfully. A new bill is ready.", self.html)  # 1.8.0 finalize+reset
        self.assertIn("Load into Bill", self.html)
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
