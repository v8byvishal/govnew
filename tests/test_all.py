"""GovClaim Studio regression tests. Run: python -m unittest discover -s tests -v"""
import json
import re
import sqlite3
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from govclaim_store import Store          # noqa: E402
from govclaim_rag import Rag              # noqa: E402
from xlsx_rates import merged_catalogue   # noqa: E402


class RateAuthorityTests(unittest.TestCase):
    def test_workbooks_match_embedded_rates(self):
        catalogue = merged_catalogue(ROOT)
        text = (ROOT / "index.html").read_text(encoding="utf-8")
        embedded = json.loads(re.search(r"const R=(\{.*?\});\n", text, re.S).group(1))
        # Exact audit (docs/RATE_AUDIT.md): 2,594 data rows per workbook,
        # all codes unique; 2,417 of them are the embedded billing table.
        self.assertEqual(len(catalogue), 2594)
        self.assertEqual(len(embedded), 2417)
        for code, rates in embedded.items():
            self.assertIn(code, catalogue)
            for ward in range(3):
                want = catalogue[code]["rates"][ward]
                if want is None:
                    self.assertEqual(rates[ward + 1], 0, code)  # Unlisted/text -> 0 in UI
                else:
                    self.assertAlmostEqual(rates[ward + 1], want, places=2, msg=code)
        # Workbook-only codes: US001-US004 (Unlisted) + 173 implant IMP* codes.
        only_wb = set(catalogue) - set(embedded)
        self.assertEqual(len(only_wb), 177)
        self.assertTrue({"US001", "US002", "US003", "US004"} <= only_wb)
        self.assertTrue(all(c.startswith("IM") for c in only_wb - {"US001", "US002", "US003", "US004"}))
        # Exactly 134 Unlisted codes (US001-004 + 130 IMP*U100) in every ward.
        self.assertEqual(sum(1 for e in catalogue.values() if e["unlisted"]), 134)
        for code in ("US001", "US002", "US003", "US004"):
            self.assertTrue(catalogue[code]["unlisted"])

    def test_implant_and_text_rate_rows_preserved_verbatim(self):
        catalogue = merged_catalogue(ROOT)
        # Implant codes: never discarded, text rates kept verbatim.
        imop05 = catalogue["IMOP05"]
        self.assertEqual(imop05["rates"], [None, None, None])
        self.assertEqual(imop05["rateTexts"], ["5,800 (Inclusive of GST).00"] * 3)
        self.assertFalse(imop05["unlisted"])
        self.assertEqual(catalogue["IMPP01U100"]["rates"], [None, None, None])
        self.assertTrue(catalogue["IMPP01U100"]["unlisted"])
        # OG014: Semi numeric; General/Private cells are malformed decimals.
        og = catalogue["OG014"]
        self.assertEqual(og["rates"], [None, 24750.0, None])
        self.assertEqual(og["rateTexts"], ["23512.5.00", None, "25987.5.00"])
        # 44 codes carry a non-plain rate cell in at least one ward.
        self.assertEqual(sum(1 for e in catalogue.values() if any(e["rateTexts"])), 44)


class FrontendInvariantTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.html = (ROOT / "index.html").read_text(encoding="utf-8")

    def test_no_cdn_anywhere(self):
        self.assertNotIn("cdnjs", self.html)
        self.assertNotIn("https://", self.html.split("const R=")[0])
        self.assertIn('<script src="pdf.min.js"></script>', self.html)
        self.assertIn("workerSrc='pdf.worker.min.js'", self.html)

    def test_railway_legacy_auto_removed_proc_rule_only(self):
        # 1.7.0: the legacy automatic catalogue-rate assignment and its
        # reset-all-factors toggle were removed (screen + PDF). The only
        # Railway procedure-factor path is the optional, confirmed
        # supplied-workbook rule; stored factors are authoritative.
        self.assertNotIn("r.f=!d.auto", self.html)
        self.assertNotIn("Auto 100/50/25%", self.html)
        self.assertNotIn("d.rows.forEach(r=>{r.fix=false;r.f=1})", self.html)
        self.assertIn("procRuleRows", self.html)
        self.assertIn("Apply Procedure 100% / 50% / 25% Rule", self.html)
        self.assertIn("${+(r.qty*r.f).toFixed(2)}", self.html)  # printed qty uses factor

    def test_patient_payable_never_prints(self):
        # Kept internally and shown on screen only; the PDF generator never
        # reads it (asserted in test_pdf_output) and no print CSS remains.
        self.assertIn("annexTbl('Patient Payable (not added to claim)',d.pp,'x')", self.html)
        self.assertNotIn("@media print", self.html)
        self.assertNotIn("window.print", self.html)
        self.assertIn("items:r.items.filter(i=>!i.pp),pp:r.items.filter(i=>i.pp)", self.html)

    def test_deterministic_totals_come_from_embedded_table(self):
        self.assertIn("rate=rateFor(r),amt=Math.round(rate*r.qty*r.f*100)/100", self.html)
        self.assertIn("if(r.manualRate!=null", self.html)  # explicit user-entered rate only
        self.assertIn("snapshotCustom(r)", self.html)       # frozen custom snapshot wins


class StoreTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.store = Store(ROOT, data_dir=self.tmp, bundle_dir=ROOT)

    def _claim(self, bill="B1", total=100.0, rows=None):
        return {"scheme": "CGHS", "bill": bill, "name": "Test Patient", "ip": "IP9",
                "ward": 1, "total": total,
                "data": {"p": {"bill": bill}, "rows": rows or [{"code": "CN001", "qty": 1, "f": 1}],
                         "items": [], "pp": [], "ex": [], "sum": {}, "lines": [],
                         "off": {}, "del": [], "pe": {}, "hr": {}, "auto": True, "docId": ""}}

    def test_revisions_never_overwrite(self):
        self.assertEqual(self.store.save_claim(self._claim(total=100.0)), 1)
        self.assertEqual(self.store.save_claim(self._claim(total=200.0)), 2)
        latest = self.store.list_claims("B1")
        self.assertEqual(len(latest), 1)            # latest revision listed once
        self.assertEqual(latest[0]["rev"], 2)
        revs = self.store.claim_revisions("CGHS", "B1")
        self.assertEqual([r["total"] for r in revs], [100.0, 200.0])  # history intact

    def test_legacy_database_migration_preserves_rows(self):
        legacy_dir = Path(tempfile.mkdtemp())
        legacy = legacy_dir / "claims.db"
        con = sqlite3.connect(legacy)
        con.execute("CREATE TABLE claims(id integer primary key, at, scheme, bill, name, ip, ward, total, rev, data)")
        con.execute("CREATE TABLE settings(id integer primary key, data)")
        con.execute("INSERT INTO claims VALUES(1,'2024-01-01','CGHS','OLDBILL','Old','IP1',0,500,1,'{}')")
        con.execute("INSERT INTO settings VALUES(1,'{\"font\":9}')")
        con.commit(); con.close()
        store = Store(legacy_dir, data_dir=Path(tempfile.mkdtemp()), bundle_dir=ROOT)
        rows = store.list_claims("OLDBILL")
        self.assertEqual(len(rows), 1)
        self.assertEqual(store.get_settings()["font"], 9)

    def test_first_launch_seeds_exactly_three_workbooks(self):
        names = sorted(p.name for p in self.store.dirs["RateCatalogues"].glob("*.xlsx"))
        self.assertEqual(names, ["CGHS_PRIVATE_WARD.xlsx", "CGHS_SEMI_PRIVATE_WARD.xlsx",
                                 "Cghs_Rate_GENERAL_WARD.xlsx"])
        for p in self.store.dirs["RateCatalogues"].glob("*.xlsx"):
            self.assertGreater(p.stat().st_size, 100_000)

    def test_backup_includes_all_three_workbooks(self):
        backup = self.store.create_backup(include_documents=True)
        with zipfile.ZipFile(backup["path"]) as z:
            wb = sorted(n for n in z.namelist() if n.startswith("RateCatalogues/"))
        self.assertEqual(wb, ["RateCatalogues/CGHS_PRIVATE_WARD.xlsx",
                              "RateCatalogues/CGHS_SEMI_PRIVATE_WARD.xlsx",
                              "RateCatalogues/Cghs_Rate_GENERAL_WARD.xlsx"])

    def test_backup_restore_roundtrip(self):
        self.store.save_claim(self._claim())
        self.store.put_settings({"paper": "A4"})
        backup = self.store.create_backup(include_documents=True)
        self.assertTrue(Path(backup["path"]).exists())
        self.store.put_settings({"paper": "Legal"})
        self.store.save_claim(self._claim(bill="AFTER"))
        result = self.store.restore_backup(backup["name"])
        self.assertEqual(result["restored"], backup["name"])
        self.assertEqual(self.store.get_settings()["paper"], "A4")
        self.assertEqual(self.store.list_claims("AFTER"), [])   # post-backup save rolled back
        self.assertEqual(len(self.store.list_claims("B1")), 1)  # backed-up claim intact
        # A pre-restore safety backup must exist too.
        self.assertGreaterEqual(len(self.store.list_backups()), 2)

    def test_corrupt_backup_rejected(self):
        bad = self.store.dirs["Backups"] / "govclaim-backup-corrupt.zip"
        with zipfile.ZipFile(bad, "w") as z:
            z.writestr("Database/govclaim.db", b"not a database")
            z.writestr("manifest.json", "{}")
        with self.assertRaises(ValueError):
            self.store.restore_backup(bad.name)

    def test_restore_cannot_escape_backups_folder(self):
        with self.assertRaises(ValueError):
            self.store.restore_backup("../../etc/passwd")

    def test_tampered_backup_rejected(self):
        self.store.save_claim(self._claim())
        backup = self.store.create_backup()
        path = Path(backup["path"])
        with zipfile.ZipFile(path, "a") as z:
            z.writestr("Database/govclaim.db", b"tampered")
        with self.assertRaises((ValueError, zipfile.BadZipFile)):
            self.store.restore_backup(backup["name"])


class RagTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp()
        cls.store = Store(ROOT, data_dir=cls.tmp, bundle_dir=ROOT)
        cls.rag = Rag(cls.store, ROOT)
        cls.rag.rebuild()

    def test_exact_code_search(self):
        hits = self.rag.search("LB001")["hits"]
        top = [h for h in hits if h["kind"] == "catalogue"][0]
        self.assertEqual(top["code"], "LB001")
        self.assertEqual(top["rates"], [90.0, 90.0, 90.0])  # verbatim from workbooks

    def test_paraphrase_and_typo_search(self):
        hits = self.rag.search("urine routine examination microscopy")["hits"]
        codes = [h["code"] for h in hits if h["kind"] == "catalogue"]
        self.assertIn("LB001", codes[:3])
        hits = self.rag.search("haemoglobin glycated glycosylated")["hits"]
        codes = [h["code"] for h in hits if h["kind"] == "catalogue"]
        self.assertTrue(any(c.startswith("LB") for c in codes))

    def test_unlisted_never_gets_invented_rate(self):
        hits = [h for h in self.rag.search("US002")["hits"] if h.get("code") == "US002"]
        self.assertTrue(hits and hits[0]["rates"] == [None, None, None] and hits[0]["unlisted"])

    def test_implant_text_rate_preserved_not_invented(self):
        hits = [h for h in self.rag.search("IMOP05")["hits"] if h.get("code") == "IMOP05"]
        self.assertTrue(hits)
        self.assertEqual(hits[0]["rates"], [None, None, None])
        self.assertTrue(hits[0]["rateTexts"][0].startswith("5,800"))
        self.assertFalse(hits[0]["unlisted"])

    def test_all_suggestions_require_review_with_evidence(self):
        for h in self.rag.search("complete blood count")["hits"]:
            self.assertTrue(h["requiresReview"])
            self.assertTrue(h["evidence"])

    def test_document_search_scoped_to_own_bill_only(self):
        self.rag.index_document("docA", [[1, "10 Tab Paracetamol 650 10 15.00 150.00"]])
        own = self.rag.search("paracetamol", doc_id="docA")["hits"]
        self.assertTrue(any(h["kind"] == "document" for h in own))
        other = self.rag.search("paracetamol", doc_id="docB")["hits"]
        self.assertFalse(any(h["kind"] == "document" for h in other))
        none = self.rag.search("paracetamol")["hits"]
        self.assertFalse(any(h["kind"] == "document" for h in none))

    def test_knowledge_search_finds_workflow(self):
        hits = self.rag.search("Patient Payable print")["hits"]
        know = [h for h in hits if h["kind"] == "knowledge"]
        self.assertTrue(know)
        self.assertTrue(know[0]["evidence"][0]["source"].endswith(".md"))

    def test_approved_mapping_suggestion_has_no_patient_data(self):
        self.store.remember_mapping("Paracetamol 650mg tablet", "DRGU100")
        hits = self.rag.search("paracetamol 650 tablet")["hits"]
        maps = [h for h in hits if h["kind"] == "mapping"]
        self.assertTrue(maps)
        self.assertNotIn("Test Patient", json.dumps(maps))


if __name__ == "__main__":
    unittest.main()
