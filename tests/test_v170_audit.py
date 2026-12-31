"""v1.7.0 engineering-audit regression tests.

Covers the Phase 4 parser root fix (mixed serial<TAB>combined-row
clipboard rows), catalogue-aware code extraction shapes, removal of the
legacy Railway auto assignment/reset (screen + PDF), the CC003 single
charge cap, source-evidence preservation labels, and catalogue
invariants (hashes are verified by tools/catalogue_audit.py output in
docs/V170_AUDIT/). Run: python -m unittest tests.test_v170_audit -v
"""
import shutil
import subprocess
import unittest
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


class StaticInvariant170Tests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.html = (ROOT / "index.html").read_text(encoding="utf-8")
        cls.pdf = (ROOT / "billpdf.js").read_text(encoding="utf-8")

    def test_direct_load_into_bill_no_preview_workflow(self):
        self.assertIn("Load into Bill", self.html)
        self.assertNotIn("Portal import preview", self.html)
        self.assertNotIn("Add Rows to Bill", self.html)

    def test_legacy_auto_removed_screen_and_pdf(self):
        for src in (self.html, self.pdf):
            self.assertNotIn("Auto 100/50/25%", src)
            self.assertNotIn("!d.auto", src)
        self.assertNotIn("d.rows.forEach(r=>{r.fix=false;r.f=1})", self.html)
        self.assertNotIn("r.f=!d.auto||i==0?1:i==1?.5:.25", self.html)
        # Only the optional supplied-workbook rule remains.
        self.assertIn("Apply Procedure 100% / 50% / 25% Rule", self.html)
        self.assertIn("procRuleRows", self.html)

    def test_extraction_catalogue_aware_shapes(self):
        i = self.html.index("function extractPackageCodes")
        block = self.html[i:self.html.index("/* CC002 oxygen", i)]
        # Exact catalogue-key authority (embedded R and loaded CR).
        self.assertIn("R[c]", block)
        self.assertIn("CR[c]", block)
        # Pattern fallback mirrors real catalogue shapes incl. 4-letter.
        self.assertIn("[A-Z]{2,3}\\d{3}|[A-Z]{4}\\d{2}", block)

    def test_cc003_capped_at_one_in_add(self):
        i = self.html.index("function add(")
        block = self.html[i:self.html.index("\nfunction ", i + 10)]
        self.assertIn("c=='CC003'", block)
        self.assertIn("o.qty=1", block)

    def test_source_evidence_preservation_labels(self):
        self.assertIn("Existing Hospital Adjustment", self.html)
        self.assertIn("Existing Adjustment \\u2014 Needs Review", self.html)

    def test_app_version_current(self):
        # Kept current by each release (1.7.0 -> 1.8.0 -> 1.9.0 -> 2.0.0 -> 2.1.0 -> 2.2.0).
        app = (ROOT / "app.py").read_text(encoding="utf-8")
        self.assertIn('VERSION = "2.6.1"', app)
        self.assertIn("APP_VERSION='2.6.1'", self.html)


class Catalogue170Tests(unittest.TestCase):
    def test_three_workbooks_2594_each_statuses(self):
        import sys
        sys.path.insert(0, str(ROOT))
        from xlsx_rates import read_workbook, ward_files
        files = ward_files(ROOT / "resources" / "RateCatalogues")

        def status(e):
            if e["rate"] is not None:
                return "numeric"
            return "unlisted" if e["rateText"] is None else "non_numeric_text"

        expect = {0: 44, 1: 43, 2: 44}  # non-numeric-text cells per ward
        books = {}
        for ward in range(3):
            book = read_workbook(files[ward])
            books[ward] = book
            self.assertEqual(len(book), 2594, f"ward {ward}")
            counts = Counter(status(e) for e in book.values())
            self.assertEqual(counts["non_numeric_text"], expect[ward], f"ward {ward}")
            self.assertEqual(counts["unlisted"], 134, f"ward {ward}")
        codes = [set(books[w]) for w in range(3)]
        self.assertEqual(codes[0], codes[1])
        self.assertEqual(codes[1], codes[2])

    def test_og014_preserved_verbatim_no_repair(self):
        import sys
        sys.path.insert(0, str(ROOT))
        from xlsx_rates import merged_catalogue
        og = merged_catalogue(ROOT)["OG014"]
        self.assertEqual(og["rates"], [None, 24750.0, None])
        self.assertEqual(og["rateTexts"], ["23512.5.00", None, "25987.5.00"])


class ParserNode170Tests(unittest.TestCase):
    def test_parser_and_extraction_node_harness(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("node not available")
        result = subprocess.run(
            [node, str(ROOT / "tests" / "parser170_test.js")],
            capture_output=True, text=True, timeout=300, cwd=ROOT)
        if result.returncode != 0:
            raise AssertionError(f"parser170_test.js failed:\n{result.stdout}\n{result.stderr[-2000:]}")
        self.assertIn("ALL PARSER/EXTRACT CHECKS OK", result.stdout)


if __name__ == "__main__":
    unittest.main()
