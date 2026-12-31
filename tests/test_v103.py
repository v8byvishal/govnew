"""v1.0.3 regression tests: saved-bill management, owner security,
custom codes, code review, smart merge invariants and performance.

Run: python -m unittest discover -s tests -v
"""
import os
import sqlite3
import sys
import tempfile
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from govclaim_store import OWNER_NAME, Store  # noqa: E402

PASSWORD = "correct-horse-owner-1"


def claim(bill="B1", scheme="CGHS", name="Test Patient", ip="IP9", total=100.0, date="05/12/2026", **data_over):
    data = {"p": {"bill": bill, "name": name, "ip": ip, "date": date},
            "rows": [{"code": "CN001", "qty": 1, "f": 1}],
            "items": [], "pp": [], "ex": [], "sum": {},
            "lines": [[1, "1 1 Extracted source line 10.00 10.00"]],
            "off": {}, "del": [], "pe": {}, "hr": {}, "auto": True, "docId": "doc-1"}
    data.update(data_over)
    return {"scheme": scheme, "bill": bill, "name": name, "ip": ip,
            "ward": 0, "total": total, "data": data}


class SavedBillsTests(unittest.TestCase):
    def setUp(self):
        self.store = Store(ROOT, data_dir=tempfile.mkdtemp(), bundle_dir=ROOT)

    def test_save_find_by_name_bill_and_ip(self):
        self.store.save_claim(claim(bill="B-100", name="Asha Verma", ip="BPLIP777"))
        self.store.save_claim(claim(bill="B-200", scheme="Railway", name="Rahul Singh", ip="RIP888"))
        for q in ("Asha", "asha verma", "B-100", "BPLIP777", "Rahul", "RIP888"):
            hits = self.store.list_claims(q)
            self.assertEqual(len(hits), 1, q)
        self.assertEqual(self.store.list_claims("Asha")[0]["bill_date"], "05/12/2026")

    def test_reopen_preserves_complete_data_including_lines(self):
        self.store.save_claim(claim())
        latest = self.store.list_claims("B1")[0]
        fetched = self.store.get_claim(latest["id"])
        self.assertEqual(fetched["data"]["lines"][0][1], "1 1 Extracted source line 10.00 10.00")
        self.assertEqual(fetched["data"]["docId"], "doc-1")

    def test_edit_creates_revision_and_restore_old_revision(self):
        self.store.save_claim(claim(total=100.0))
        self.store.save_claim(claim(total=250.0))
        revs = self.store.claim_revisions("CGHS", "B1")
        self.assertEqual([r["rev"] for r in revs], [1, 2])
        new_rev = self.store.restore_revision(revs[0]["id"])
        self.assertEqual(new_rev, 3)
        latest = self.store.list_claims("B1")[0]
        self.assertEqual((latest["rev"], latest["total"]), (3, 100.0))
        # History still holds all three revisions.
        self.assertEqual(len(self.store.claim_revisions("CGHS", "B1")), 3)
        history = self.store.claim_history("CGHS", "B1")
        self.assertTrue(any(h["action"] == "claim-revision-restored" for h in history))

    def test_recycle_restore_and_isolation(self):
        self.store.save_claim(claim(bill="KEEP"))
        self.store.save_claim(claim(bill="BIN"))
        doc = self.store.store_document(b"%PDF-bin", "BIN", "CGHS", "bin.pdf")
        other_doc = self.store.store_document(b"%PDF-keep", "KEEP", "CGHS", "keep.pdf")
        self.store.delete_claim_to_recycle("CGHS", "BIN", "test")
        self.assertEqual(self.store.list_claims("BIN"), [])
        recycled = self.store.list_claims("BIN", include_deleted=True)
        self.assertEqual(len(recycled), 1)
        self.assertTrue(recycled[0]["deleted_at"])
        # The other bill and both source documents are untouched.
        self.assertEqual(len(self.store.list_claims("KEEP")), 1)
        self.assertEqual(len(self.store.documents_for_bill("BIN", "CGHS")), 1)
        self.assertTrue((self.store.data_dir / "Documents" / f"{doc}.pdf").exists())
        self.store.restore_claim_from_recycle("CGHS", "BIN")
        self.assertEqual(len(self.store.list_claims("BIN")), 1)
        self.assertTrue((self.store.data_dir / "Documents" / f"{other_doc}.pdf").exists())

    def test_permanent_delete_only_target_claim_rows(self):
        self.store.save_claim(claim(bill="KEEP"))
        self.store.save_claim(claim(bill="GONE"))
        self.store.save_claim(claim(bill="GONE", total=200.0))
        doc = self.store.store_document(b"%PDF-gone", "GONE", "CGHS", "gone.pdf")
        result = self.store.permanent_delete_claim("CGHS", "GONE")
        self.assertEqual(result["revisions"], 2)
        self.assertEqual(self.store.list_claims("GONE", include_deleted=True), [])
        self.assertEqual(len(self.store.list_claims("KEEP")), 1)
        # Source document deliberately retained.
        self.assertTrue((self.store.data_dir / "Documents" / f"{doc}.pdf").exists())
        history = self.store.claim_history("CGHS", "GONE")
        self.assertTrue(any(h["action"] == "claim-permanently-deleted" for h in history))

    def test_v2_database_migrates_without_data_loss(self):
        data_dir = Path(tempfile.mkdtemp())
        db_dir = data_dir / "Database"
        db_dir.mkdir(parents=True)
        con = sqlite3.connect(db_dir / "govclaim.db")
        con.execute("CREATE TABLE meta(k TEXT PRIMARY KEY, v TEXT)")
        con.execute("INSERT INTO meta VALUES('schema_version','2')")
        con.execute("CREATE TABLE claims(id INTEGER PRIMARY KEY, at, scheme, bill, name, ip, ward, total, rev, data)")
        con.execute("CREATE TABLE settings(id INTEGER PRIMARY KEY, data)")
        payload = claim(bill="OLD2")["data"]
        import json as _json
        con.execute("INSERT INTO claims VALUES(1,'2025-01-01','CGHS','OLD2','Old Two','IP2',1,999,1,?)",
                    (_json.dumps(payload),))
        con.commit(); con.close()
        store = Store(ROOT, data_dir=str(data_dir), bundle_dir=ROOT)
        info = store.info()
        self.assertEqual(info["schemaVersion"], 4)
        self.assertEqual(info["migration"]["fromSchema"], "2")
        rows = store.list_claims("OLD2")
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["bill_date"], "05/12/2026")
        self.assertEqual(rows[0]["total"], 999)


class SecurityTests(unittest.TestCase):
    def setUp(self):
        self.store = Store(ROOT, data_dir=tempfile.mkdtemp(), bundle_dir=ROOT)

    def test_owner_identity_fixed_and_settings_cannot_change_it(self):
        self.assertEqual(OWNER_NAME, "Vishal Chauhan Admin")
        self.store.put_settings({"ownerName": "Mallory", "owner_name": "Mallory",
                                 "adminPassword": "x", "paper": "A4"})
        settings = self.store.get_settings()
        self.assertNotIn("ownerName", settings)
        self.assertNotIn("owner_name", settings)
        self.assertNotIn("adminPassword", settings)
        self.assertEqual(self.store.owner_status()["ownerName"], "Vishal Chauhan Admin")

    def test_password_setup_verify_and_no_plaintext(self):
        with self.assertRaises(ValueError):
            self.store.setup_owner_password("short")
        self.store.setup_owner_password(PASSWORD)
        with self.assertRaises(PermissionError):
            self.store.setup_owner_password(PASSWORD)
        with self.assertRaises(PermissionError):
            self.store.verify_owner_password("wrong-password")
        token = self.store.verify_owner_password(PASSWORD)["adminToken"]
        self.assertTrue(self.store.admin_session_valid(token))
        self.assertTrue(self.store.owner_status()["passwordSet"])
        db_bytes = self.store.db_path.read_bytes()
        self.assertNotIn(PASSWORD.encode(), db_bytes)
        self.store.lock_admin_session()
        self.assertFalse(self.store.admin_session_valid(token))

    def test_password_change_and_console_reset(self):
        self.store.setup_owner_password(PASSWORD)
        with self.assertRaises(PermissionError):
            self.store.change_owner_password("not-the-password", "new-password-2")
        self.store.change_owner_password(PASSWORD, "new-password-2")
        with self.assertRaises(PermissionError):
            self.store.verify_owner_password(PASSWORD)
        self.assertTrue(self.store.verify_owner_password("new-password-2")["adminToken"])
        self.store.reset_owner_password("reset-password-3")
        self.assertTrue(self.store.verify_owner_password("reset-password-3")["adminToken"])

    def test_lockout_after_repeated_failures(self):
        self.store.setup_owner_password(PASSWORD)
        for _ in range(5):
            with self.assertRaises(PermissionError):
                self.store.verify_owner_password("wrong-password")
        self.assertTrue(self.store.owner_status()["locked"])
        with self.assertRaises(PermissionError):
            self.store.verify_owner_password(PASSWORD)

    def test_unauthorized_actions_blocked(self):
        self.store.setup_owner_password(PASSWORD)
        with self.assertRaises(PermissionError):
            self.store.authorize_admin()
        with self.assertRaises(PermissionError):
            self.store.authorize_admin(admin_token="forged-token")
        with self.assertRaises(PermissionError):
            self.store.restore_backup("anything.zip")

    def test_backup_restore_with_realistic_data_requires_admin(self):
        self.store.setup_owner_password(PASSWORD)
        token = self.store.verify_owner_password(PASSWORD)["adminToken"]
        self.store.save_claim(claim(bill="CGHS1"))
        self.store.save_claim(claim(bill="RAIL1", scheme="Railway"))
        doc = self.store.store_document(b"%PDF-realistic", "CGHS1", "CGHS", "bill.pdf")
        self.store.put_settings({"paper": "A4"})
        backup = self.store.create_backup(include_documents=True)
        self.store.put_settings({"paper": "Legal"})
        self.store.delete_claim_to_recycle("CGHS", "CGHS1")
        with self.assertRaises(PermissionError):
            self.store.restore_backup(backup["name"])
        self.store.restore_backup(backup["name"], admin_token=token)
        self.assertEqual(self.store.get_settings()["paper"], "A4")
        self.assertEqual(len(self.store.list_claims("CGHS1")), 1)
        self.assertEqual(len(self.store.list_claims("RAIL1")), 1)
        self.assertTrue((self.store.data_dir / "Documents" / f"{doc}.pdf").exists())


class CustomCodeTests(unittest.TestCase):
    def setUp(self):
        self.store = Store(ROOT, data_dir=tempfile.mkdtemp(), bundle_dir=ROOT)
        self.store.setup_owner_password(PASSWORD)
        self.token = self.store.verify_owner_password(PASSWORD)["adminToken"]

    def _create(self, **over):
        obj = {"code": "OWN100", "description": "Owner added service",
               "generalRate": 100, "semiRate": 200, "privateRate": 300,
               "unit": "per day", "source": "Owner note 1",
               "effectiveDate": "2026-01-15", "notes": "test", "active": True}
        obj.update(over)
        return self.store.upsert_custom_code(obj)

    def test_create_search_and_ward_rates(self):
        created = self._create()
        self.assertEqual(created["rates"], [100.0, 200.0, 300.0])
        self.assertTrue(created["active"])
        self.assertEqual(len(self.store.list_custom_codes("OWN100")), 1)
        self.assertEqual(len(self.store.list_custom_codes("owner added")), 1)
        status = self.store.code_status("OWN100")
        self.assertEqual(status["classification"], "custom")
        self.assertFalse(status["official"])
        self.assertEqual(status["rates"], [100.0, 200.0, 300.0])

    def test_official_collision_and_unknown_never_fabricated(self):
        with self.assertRaises(ValueError):
            self._create(code="LB001")
        missing = self.store.code_status("ZZ9999")
        self.assertEqual(missing["classification"], "missing")
        self.assertEqual(missing["rates"], [None, None, None])
        self.assertTrue(missing["needsVerification"])
        official = self.store.code_status("LB001")
        self.assertEqual(official["classification"], "official")
        self.assertEqual(official["rates"], [90.0, 90.0, 90.0])

    def test_edit_deactivate_delete_and_old_bill_snapshot_unchanged(self):
        self._create()
        bill = claim(bill="CUSTOM1", rows=[{
            "code": "OWN100", "qty": 2, "f": 1,
            "customSnapshot": {"description": "Owner added service", "rates": [100, 200, 300]}}])
        self.store.save_claim(bill)
        # Edit rates + deactivate: the saved bill keeps its frozen snapshot.
        self._create(generalRate=999, active=False)
        self.assertFalse(self.store.get_custom_code("OWN100")["active"])
        saved = self.store.get_claim(self.store.list_claims("CUSTOM1")[0]["id"])
        self.assertEqual(saved["data"]["rows"][0]["customSnapshot"]["rates"], [100, 200, 300])
        # Even hard-deleting the catalogue entry cannot rewrite the bill.
        self.store.delete_custom_code("OWN100")
        self.assertIsNone(self.store.get_custom_code("OWN100"))
        saved = self.store.get_claim(self.store.list_claims("CUSTOM1")[0]["id"])
        self.assertEqual(saved["data"]["rows"][0]["customSnapshot"]["rates"][0], 100)

    def test_custom_code_usable_in_new_bill(self):
        self._create()
        code = self.store.get_custom_code("OWN100")
        bill = claim(bill="CUSTOM2", rows=[{
            "code": "OWN100", "qty": 1, "f": 1,
            "customSnapshot": {"description": code["description"],
                               "rates": [code["general_rate"], code["semi_rate"], code["private_rate"]]}}])
        self.store.save_claim(bill)
        fetched = self.store.get_claim(self.store.list_claims("CUSTOM2")[0]["id"])
        self.assertEqual(fetched["data"]["rows"][0]["code"], "OWN100")

    def test_code_report(self):
        self._create()
        self._create(code="OWN200", active=False)
        report = self.store.code_report()
        self.assertEqual(report["officialWorkbookCodes"], 2594)
        self.assertEqual(report["officialUnlistedCodes"], 134)
        self.assertEqual(report["customCodes"], 2)
        self.assertEqual(report["customActive"], 1)
        self.assertEqual(report["customInactive"], 1)


class PerformanceTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.store = Store(ROOT, data_dir=self.tmp, bundle_dir=ROOT)

    def test_sqlite_wal_enabled(self):
        with self.store.connect() as c:
            mode = c.execute("PRAGMA journal_mode").fetchone()[0]
        self.assertEqual(str(mode).lower(), "wal")

    def test_large_saved_bill_search_is_fast(self):
        for i in range(300):
            self.store.save_claim(claim(bill=f"BULK-{i:03d}", name=f"Bulk Patient {i:03d}", ip=f"IP{i:03d}"))
        start = time.perf_counter()
        hits = self.store.list_claims("patient 299")
        elapsed = time.perf_counter() - start
        self.assertEqual(len(hits), 1)
        self.assertLess(elapsed, 2.0)

    def test_repeated_store_open_close_preserves_data(self):
        self.store.save_claim(claim(bill="STABLE"))
        for _ in range(3):
            reopened = Store(ROOT, data_dir=self.tmp, bundle_dir=ROOT)
            self.assertEqual(len(reopened.list_claims("STABLE")), 1)

    def test_cache_cleanup_never_touches_documents(self):
        stale = self.store.dirs["Cache/Temp"] / "stale.tmp"
        stale.write_bytes(b"old")
        old = time.time() - 30 * 86400
        os.utime(stale, (old, old))
        keep = self.store.dirs["Documents"] / "keep.pdf"
        keep.write_bytes(b"%PDF-keep")
        Store(ROOT, data_dir=self.tmp, bundle_dir=ROOT)  # startup cleanup
        self.assertFalse(stale.exists())
        self.assertTrue(keep.exists())


class FrontendV103Tests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.html = (ROOT / "index.html").read_text(encoding="utf-8")
        cls.billpdf = (ROOT / "billpdf.js").read_text(encoding="utf-8")

    def test_owner_displayed_and_not_editable(self):
        self.assertIn("Owner: Vishal Chauhan Admin", self.html)
        self.assertNotIn('id="ownerName"', self.html)
        self.assertNotIn("data-owner", self.html)

    def test_saved_bill_actions_present(self):
        for needle in ("View Bill", "Open Bill", "Edit / Revise", "Revision History",
                       "Restore This Revision", "Permanent Delete", "Recycle Bin",
                       "claims-meta/delete", "claims-meta/restore-deleted",
                       "claims-meta/permanent-delete", "claims-meta/restore-revision"):
            self.assertIn(needle, self.html)

    def test_smart_merge_rules_in_both_renderers(self):
        # 1.0.4 correction: different-rate entries stay separate by default;
        # internal labels never reach the PDF, merging needs user approval.
        for src in (self.html, self.billpdf):
            self.assertIn("diffRates", src)
            self.assertNotIn("Different Source Rates", src)
        self.assertIn("Inspect source records", self.html)
        self.assertIn("isPharm=/pharmacy/i.test(t)", self.html)
        self.assertIn("data-manualmerge", self.html)
        self.assertIn("kept separate by default", self.html)
        self.assertIn("manualMerges", self.billpdf)
        self.assertIn("isPharmacySection", self.billpdf)
        # Exact-name identity: strength/formulation tokens are kept in the key.
        self.assertIn("replace(/[^A-Z0-9%.]/g,'')", self.html)

    def test_custom_code_and_review_ui(self):
        for needle in ("Custom Codes", "Code Review", "Owner Admin Custom Code",
                       "Unverified / Missing Code", "Add as Custom Code",
                       "Leave Unresolved", "No rate invented",
                       "claims-meta/history", "security/setup", "security/verify"):
            self.assertIn(needle, self.html)


if __name__ == "__main__":
    unittest.main()
