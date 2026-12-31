"""v1.8.0 tests: schema-v4 migration, upload log, Excel bill register,
finalize-PDF endpoint, filtered saved-bill paging, and UI invariants
(portal-source preservation, held-out reconciliation rows, blank
particulars, staged finalize + auto-reset, scheme-separated Saved Bills,
health banner).

Run: python -m unittest tests.test_v180_register -v
"""
import base64
import http.client
import json
import sqlite3
import sys
import tempfile
import threading
import time
import unittest
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import app as appmod  # noqa: E402
import bill_register  # noqa: E402
from govclaim_store import Store  # noqa: E402


def _claim(scheme, bill, total, name="Pat", ip="IP1", ward=0, date="05/12/2026", **kw):
    top = {}
    for key in ("pdfPath", "pdfRel", "uploadHash"):
        if key in kw:
            top[key] = kw.pop(key)
    data = {"p": {"bill": bill, "name": name, "ip": ip, "date": date,
                  "doa": "01/12/2026", "dod": "06/12/2026"}, "rows": []}
    data.update(kw)
    obj = {"scheme": scheme, "bill": bill, "name": name, "ip": ip,
           "ward": ward, "total": total, "data": data}
    obj.update(top)
    return obj


class Migration180Tests(unittest.TestCase):
    def test_v3_database_upgrades_without_data_loss(self):
        tmp = Path(tempfile.mkdtemp(prefix="govclaim-mig180-"))
        data_dir = tmp / "GovClaim Studio_Data"
        db_dir = data_dir / "Database"
        db_dir.mkdir(parents=True)
        db_path = db_dir / "govclaim.db"
        con = sqlite3.connect(db_path)
        con.execute("CREATE TABLE claims(id INTEGER PRIMARY KEY, at, scheme, bill, name, ip, ward, total, rev, data, bill_date)")
        con.execute("CREATE TABLE meta(k TEXT PRIMARY KEY, v TEXT)")
        con.execute("INSERT INTO meta VALUES('schema_version','3')")
        payload = json.dumps({"p": {"bill": "OLD1", "date": "01/01/2026"}, "rows": []})
        con.execute("INSERT INTO claims(at,scheme,bill,name,ip,ward,total,rev,data,bill_date) VALUES(?,?,?,?,?,?,?,?,?,?)",
                    ("2026-01-02T10:00:00", "CGHS", "OLD1", "Legacy Pat", "IP9", 0, 999.0, 1, payload, "01/01/2026"))
        con.commit()
        con.close()
        store = Store(tmp, data_dir=data_dir)
        info = store.info()
        self.assertEqual(info["schemaVersion"], 4)
        page = store.claims_page(scheme="CGHS")
        self.assertEqual(page["total"], 1)
        self.assertEqual(page["items"][0]["bill"], "OLD1")
        self.assertEqual(page["items"][0]["uid"], "CGHS:OLD1")  # backfilled
        self.assertEqual(page["items"][0]["total"], 999.0)
        # new tables exist and work
        self.assertEqual(store.upload_rows(), [])


class RegisterStoreTests(unittest.TestCase):
    def setUp(self):
        self.store = Store(tempfile.mkdtemp(prefix="govclaim-reg180-"),
                           data_dir=tempfile.mkdtemp(prefix="govclaim-regdata180-"))

    def test_uid_pdf_and_revision_semantics(self):
        self.store.save_claim(_claim("CGHS", "B1", 1000.0, pdfPath="folder/B1.pdf", pdfRel="BillPDFs/x.pdf"))
        self.store.save_claim(_claim("CGHS", "B1", 1100.0))  # revision 2
        page = self.store.claims_page(scheme="CGHS")
        self.assertEqual(page["total"], 1)  # revised bill stays ONE unique bill
        self.assertEqual(page["items"][0]["rev"], 2)
        self.assertEqual(page["items"][0]["uid"], "CGHS:B1")
        self.assertIsNone(page["items"][0]["pdf_path"])  # rev2 saved without PDF

    def test_filters_scheme_date_amount_search_paging(self):
        self.store.save_claim(_claim("CGHS", "B1", 1000.0, name="Alpha", date="05/12/2026"))
        self.store.save_claim(_claim("CGHS", "B2", 2000.0, name="Beta", date="06/01/2026"))
        self.store.save_claim(_claim("Railway", "R1", 3000.0, name="Alpha Rail", date="07/12/2026"))
        self.assertEqual(self.store.claims_page(scheme="CGHS")["total"], 2)
        self.assertEqual(self.store.claims_page(scheme="Railway")["total"], 1)
        self.assertEqual(self.store.claims_page(q="alpha", scheme="CGHS")["total"], 1)
        self.assertEqual(self.store.claims_page(date_from="2026-12-01", date_to="2026-12-31")["total"], 2)
        self.assertEqual(self.store.claims_page(min_total=1500, max_total=2500)["total"], 1)
        page = self.store.claims_page(limit=1, offset=1)
        self.assertEqual(page["total"], 3)
        self.assertEqual(len(page["items"]), 1)

    def test_upload_attempts_vs_unique_finalized(self):
        self.store.log_upload("hashX", "bill.pdf", "CGHS")
        self.store.log_upload("hashX", "bill.pdf", "CGHS")  # retry attempt
        self.store.save_claim(_claim("CGHS", "B1", 500.0))
        self.assertTrue(self.store.link_upload("hashX", "CGHS:B1", "B1"))
        stats = self.store.stats()
        self.assertEqual(stats["uploads"]["total"], 2)       # attempts counted
        self.assertEqual(stats["uploads"]["finalized"], 1)   # latest attempt linked
        self.assertEqual(stats["finalized_bills"]["total"], 1)  # unique bills

    def test_railway_drgu100_in_register_data(self):
        railway = _claim("Railway", "R9", 7200.0, pharmDisc=10, consDisc=20,
                         items=[{"dept": "IP Pharmacy", "amt": 8000.0},
                                {"dept": "Ward Consumables", "amt": 1000.0}])
        self.store.save_claim(railway)
        bill = self.store.register_data()["bills"][0]
        self.assertAlmostEqual(bill["drgu100"], 7200.0 + 800.0)  # 8000*0.9 + 1000*0.8
        self.assertEqual((bill["pharm_disc"], bill["cons_disc"]), (10.0, 20.0))


class Workbook180Tests(unittest.TestCase):
    def setUp(self):
        self.store = Store(tempfile.mkdtemp(prefix="govclaim-wb180-"),
                           data_dir=tempfile.mkdtemp(prefix="govclaim-wbdata180-"))
        self.store.save_claim(_claim("CGHS", "B1", 1000.5))
        self.store.save_claim(_claim("CGHS", "B1", 1100.5))  # revision, not duplicate
        self.store.save_claim(_claim("Railway", "R1", 7200.0,
                                     items=[{"dept": "IP Pharmacy", "amt": 8000.0}]))
        self.store.log_upload("h1", "src.pdf", "CGHS")
        self.store.link_upload("h1", "CGHS:B1", "B1", "BillPDFs/CGHS_B1_rev2.pdf")
        self.blob = bill_register.build_register(self.store.register_data())

    def _openpyxl(self):
        try:
            from openpyxl import load_workbook
            return load_workbook
        except Exception:
            return None

    def test_workbook_structure_and_placement(self):
        self.assertTrue(self.blob.startswith(b"PK"))
        load = self._openpyxl()
        if load is None:  # structural fallback (no openpyxl in this env)
            zf = zipfile.ZipFile(__import__("io").BytesIO(self.blob))
            wbxml = zf.read("xl/workbook.xml").decode()
            for sheet in ("Executive Summary", "CGHS Bills", "Railway Bills",
                          "All Bills", "Upload and Processing Log"):
                self.assertIn(sheet, wbxml)
            self.assertIn("#,##0.00", zf.read("xl/styles.xml").decode())
            return
        wb = load(__import__("io").BytesIO(self.blob))
        self.assertEqual(wb.sheetnames, ["Executive Summary", "CGHS Bills", "Railway Bills",
                                         "All Bills", "Upload and Processing Log"])
        summary = wb["Executive Summary"]
        vals = {summary.cell(r, 1).value: summary.cell(r, 2).value for r in range(4, 10)}
        self.assertEqual(vals["Total finalized bills"], 2)
        self.assertEqual(vals["Total CGHS amount"], 1100.5)  # latest revision only
        self.assertEqual(vals["Combined total amount"], 1100.5 + 7200.0)
        cghs = wb["CGHS Bills"]
        self.assertEqual(cghs.max_row, 4)  # title+generated+header+1 bill (rev not duplicated)
        self.assertEqual(cghs.cell(4, 1).value, "B1")
        self.assertIn("₹", cghs.cell(4, 10).number_format)
        self.assertEqual(cghs.freeze_panes, "A4")
        self.assertTrue(cghs.auto_filter.ref.startswith("A3:"))
        self.assertTrue(cghs.protection.sheet)
        rail = wb["Railway Bills"]
        self.assertEqual(rail.cell(4, 1).value, "R1")
        self.assertEqual(rail.cell(4, 14).value, 7200.0)  # DRGU100 after 10% discount
        allb = wb["All Bills"]
        self.assertEqual(allb.max_row, 5)  # both bills, chronological
        log = wb["Upload and Processing Log"]
        self.assertEqual(log.cell(4, 7).value, "CGHS:B1")
        self.assertEqual(log.cell(4, 9).value, "BillPDFs/CGHS_B1_rev2.pdf")

    def test_regeneration_from_database_after_loss(self):
        target = appmod._register_path(self.store)
        appmod._refresh_register(self.store)
        self.assertTrue(target.exists())
        first = target.read_bytes()
        target.unlink()  # simulate loss/corruption
        appmod._refresh_register(self.store)
        self.assertTrue(target.exists())
        load = self._openpyxl()
        if load:
            wb = load(str(target))
            self.assertIn("All Bills", wb.sheetnames)
        self.assertGreater(len(first), 1000)


class Endpoint180Tests(unittest.TestCase):
    """Real HTTP server: uploads, finalize-pdf staging, register download."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix="govclaim-ep180-")
        cls.store = appmod.make_store(cls.tmp)
        cls.result = {}

        def run():
            cls.result["port"] = appmod.serve(cls.store, 0, open_browser=False, watchdog=False)

        cls.thread = threading.Thread(target=run, daemon=True)
        cls.thread.start()
        runtime = Path(cls.store.data_dir) / "server.json"
        deadline = time.time() + 15
        cls.port = None
        while time.time() < deadline:
            if runtime.exists():
                try:
                    cls.port = json.loads(runtime.read_text())["port"]
                    break
                except Exception:
                    pass
            time.sleep(0.2)
        if not cls.port:
            raise AssertionError("server did not start")

    @classmethod
    def tearDownClass(cls):
        try:
            cls._post("/api/shutdown", {"force": True})
        except Exception:
            pass
        cls.thread.join(timeout=10)

    @classmethod
    def _call(cls, method, path, obj=None, raw=None, ctype="application/json"):
        con = http.client.HTTPConnection("127.0.0.1", cls.port, timeout=15)
        body = raw if raw is not None else (json.dumps(obj).encode() if obj is not None else None)
        con.request(method, path, body=body, headers={"Content-Type": ctype})
        resp = con.getresponse()
        data = resp.read()
        con.close()
        return resp.status, data

    @classmethod
    def _post(cls, path, obj):
        status, data = cls._call("POST", path, obj)
        return status, json.loads(data.decode() or "{}")

    def test_finalize_pdf_stages_file_then_resets_contract(self):
        status, up = self._post("/api/uploads", {"hash": "epH", "filename": "src.pdf", "scheme": "CGHS"})
        self.assertEqual(status, 200)
        pdf_b64 = base64.b64encode(b"%PDF-1.4 staged-finalize-test").decode()
        claim = _claim("CGHS", "EP1", 4321.0)
        payload = dict(claim, pdfLocation="MyFolder/EP1.pdf", pdfB64=pdf_b64, uploadHash="epH")
        status, out = self._post("/api/finalize-pdf", payload)
        self.assertEqual(status, 200, out)
        self.assertTrue(out["ok"])
        archived = Path(self.store.data_dir) / out["pdfRel"]
        self.assertTrue(archived.exists())
        self.assertTrue(archived.read_bytes().startswith(b"%PDF"))
        page = self.store.claims_page(scheme="CGHS", q="EP1")
        self.assertEqual(page["total"], 1)
        self.assertEqual(page["items"][0]["pdf_path"], "MyFolder/EP1.pdf")
        # register file auto-updated and downloadable
        status, blob = self._call("GET", "/api/register/download")
        self.assertEqual(status, 200)
        self.assertTrue(blob.startswith(b"PK"))
        status, stats = self._call("GET", "/api/stats")
        stats = json.loads(stats.decode())
        self.assertEqual(stats["uploads"]["finalized"], 1)
        self.assertEqual(stats["finalized_bills"]["cghs"]["count"], 1)

    def test_finalize_pdf_rejects_non_pdf_and_saves_nothing(self):
        before = self.store.claims_page(scheme="Railway", q="EPBAD")["total"]
        payload = dict(_claim("Railway", "EPBAD", 1.0),
                       pdfB64=base64.b64encode(b"not a pdf").decode())
        status, out = self._post("/api/finalize-pdf", payload)
        self.assertEqual(status, 400)
        self.assertEqual(self.store.claims_page(scheme="Railway", q="EPBAD")["total"], before)

    def test_register_scheme_export(self):
        status, blob = self._call("GET", "/api/register/download?scheme=Railway")
        self.assertEqual(status, 200)
        self.assertTrue(blob.startswith(b"PK"))
        zf = zipfile.ZipFile(__import__("io").BytesIO(blob))
        wbxml = zf.read("xl/workbook.xml").decode()
        self.assertIn("Railway Bills", wbxml)
        self.assertNotIn('name="CGHS Bills"', wbxml)


class Static180Tests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.html = (ROOT / "index.html").read_text(encoding="utf-8")
        cls.pdf = (ROOT / "billpdf.js").read_text(encoding="utf-8")

    def test_portal_source_preservation_ui(self):
        self.assertIn("Clear Portal Source", self.html)
        self.assertIn("portalBatches", self.html)
        self.assertIn("reconcilePortalLoad", self.html)
        self.assertIn("Source reconciliation", self.html)
        self.assertNotIn("if(ta)ta.value=''", self.html)  # textarea no longer cleared on load

    def test_blank_particulars_and_indicator(self):
        self.assertIn("Description Required", self.html)
        self.assertIn('data-k="desc"', self.html)
        self.assertNotIn("desc||r.code", self.html)  # code no longer used as particulars
        self.assertIn("r.holdout", self.pdf)         # PDF excludes held-out source rows

    def test_finalize_and_auto_reset_ui(self):
        self.assertIn("finalize-pdf", self.html)
        self.assertIn("resetAfterFinalize", self.html)
        self.assertIn("Bill saved successfully. A new bill is ready.", self.html)
        self.assertIn("finalizing", self.html)  # double-click guard

    def test_saved_bills_tabs_and_register_buttons(self):
        self.assertIn("CGHS Bills", self.html)
        self.assertIn("Railway Bills", self.html)
        self.assertIn("Download Bill Register (Excel)", self.html)
        self.assertIn("Export Date Range", self.html)
        self.assertIn("Server stopped", self.html)


if __name__ == "__main__":
    unittest.main()
