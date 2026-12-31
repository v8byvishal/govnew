"""1.6.0 optional Railway Procedure 100/50/25 rule: the supplied
workbook is the sole eligibility reference. These tests read the
actual bundled workbook (resources/CGHS_Procedure_Codes_Gen_
Semi_Private.xlsx) through the application's own stdlib loader."""
import hashlib
import importlib.util
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WB = ROOT / "resources" / "CGHS_Procedure_Codes_Gen_Semi_Private.xlsx"
EXPECTED_SHA256 = ("f8cb046429b5aea0cd81b658d576844295b816c79ba47879bf87b8aea0c024f7")


def _load_app():
    spec = importlib.util.spec_from_file_location("govclaim_app", ROOT / "app.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class TestProcWorkbook(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app = _load_app()
        cls.data = cls.app.load_proc_workbook(str(WB))
        cls.html = (ROOT / "index.html").read_text(encoding="utf-8")
        cls.src = (ROOT / "app.py").read_text(encoding="utf-8")

    def test_workbook_sha256_verified(self):
        digest = hashlib.sha256(WB.read_bytes()).hexdigest()
        self.assertEqual(digest, EXPECTED_SHA256)

    def test_exact_counts_and_no_duplicates(self):
        self.assertTrue(self.data["available"])
        counts = self.data["counts"]
        self.assertEqual(counts["procedures"], 1580)
        self.assertEqual(counts["therapy"], 46)
        self.assertEqual(counts["total"], 1626)
        self.assertEqual(counts["duplicates"], 0)
        self.assertEqual(len(self.data["codes"]), 1626)
        by_sheet = {}
        for rec in self.data["codes"].values():
            by_sheet[rec["sheet"]] = by_sheet.get(rec["sheet"], 0) + 1
        self.assertEqual(by_sheet, {"procedures": 1580, "therapy": 46})

    def test_all_three_ward_rates_present(self):
        for code, rec in self.data["codes"].items():
            self.assertEqual(len(rec["r"]), 3, code)
            for rate in rec["r"]:
                self.assertIsInstance(rate, float, (code, rate))
                self.assertGreater(rate, 0, (code, rate))

    def test_eligible_examples_present_with_rates(self):
        codes = self.data["codes"]
        for code in ("CC011", "EP092", "NS039"):
            self.assertIn(code, codes)
        self.assertEqual(codes["CC011"]["r"], [4500.0, 4500.0, 4500.0])
        self.assertEqual(codes["NS039"]["r"], [36765.0, 38700.0, 40635.0])
        self.assertEqual(codes["EP092"]["r"], [12060.0, 12060.0, 12060.0])

    def test_ineligible_examples_absent(self):
        codes = self.data["codes"]
        for code in ("CC001", "WC001", "CN002", "CC002", "CC003",
                     "LB068", "LB075", "LB126", "RI066", "RI070",
                     "CP023", "CP024", "CP025", "OP077",
                     "DRGU100", "CNSU100"):
            self.assertNotIn(code, codes)

    def test_notes_sheet_loaded(self):
        sheets = [n["sheet"] for n in self.data["notes"]]
        self.assertIn("Shamil nahi", sheets)
        joined = " ".join(n["details"] for n in self.data["notes"])
        self.assertIn("Implants", joined)

    def test_default_resource_path_loads(self):
        data = self.app.load_proc_workbook()
        self.assertTrue(data["available"])
        self.assertEqual(data["counts"]["total"], 1626)

    def test_ui_platform_invariants(self):
        html = self.html
        self.assertIn("Apply Procedure 100% / 50% / 25% Rule", html)
        self.assertIn("s=='Railway'?b('procRule'", html)
        self.assertIn("Apply Selected Adjustments", html)
        self.assertIn("Existing Adjustment", html)
        self.assertIn("procRuleRows", html)
        self.assertIn("api('proc-codes')", html)
        self.assertIn('"/api/proc-codes"', self.src)
        # Ranking reads the Railway bill only; CGHS is never referenced.
        start = html.index("function procRuleRows")
        body = html[start:start + 4000]
        self.assertIn("S.Railway", body)
        self.assertNotIn("S.CGHS", body)


if __name__ == "__main__":
    unittest.main()
