"""v1.9.0 tests: Railway independent Pharmacy/Consumables discounts
with the PHARMACY FINANCIAL SUMMARY beneath the single continuous
Pharmacy Breakup, and the server-lifecycle fix (backend runs until
explicit Exit Application; transient health failures never strand the
UI; single-instance guard).

Run: python -m unittest tests.test_v190 -v
"""
import http.client
import json
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import app as appmod  # noqa: E402

NODE = shutil.which("node")
try:
    from pypdf import PdfReader
    HAVE_PYPDF = True
except ImportError:
    HAVE_PYPDF = False


def _railway_claim(bill, pharm_disc, cons_disc, total):
    data = {
        "p": {"bill": bill, "name": "Disc Pat", "ip": "IP190",
              "date": "06/12/2026", "doa": "01/12/2026", "dod": "06/12/2026"},
        "rows": [],
        "items": [
            {"name": "MED A", "dept": "IP Pharmacy", "rate": 1000, "qty": 5, "amt": 5000},
            {"name": "GLOVES", "dept": "Ward Consumables", "rate": 250, "qty": 10, "amt": 2500},
        ],
        "ex": [], "pharmDisc": pharm_disc, "consDisc": cons_disc,
    }
    return {"scheme": "Railway", "bill": bill, "name": "Disc Pat", "ip": "IP190",
            "ward": 1, "total": total, "data": data}


class DiscountStoreTests(unittest.TestCase):
    """Percentages persist per revision; register mirrors exact nets."""

    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="govclaim-disc190-")
        self.store = appmod.make_store(self.tmp)

    def test_percentages_saved_with_revisions_and_register_mirror(self):
        # rev1: 15% / 10% -> pharm net 4,250 + cons net 2,250 = 6,500
        self.store.save_claim(_railway_claim("D190", 15, 10, 6850.0))
        # rev2: 10% / 5% -> 4,500 + 2,375 = 6,875 (recalculated from
        # ORIGINAL grosses — no accumulated discount)
        self.store.save_claim(_railway_claim("D190", 10, 5, 7225.0))
        reg = self.store.register_data()
        self.assertEqual(len(reg["bills"]), 1)  # ONE unique bill
        bill = reg["bills"][0]
        self.assertEqual(bill["rev"], 2)
        self.assertEqual(bill["pharm_disc"], 10)
        self.assertEqual(bill["cons_disc"], 5)
        self.assertEqual(bill["drgu100"], 6875.0)
        # both revisions keep their own settings/history
        hist = self.store.claim_history("Railway", "D190")
        self.assertEqual(len(hist), 2)

    def test_cghs_unaffected_by_discount_values(self):
        claim = _railway_claim("C190", 90, 90, 1234.0)
        claim["scheme"] = "CGHS"
        claim["bill"] = "C190"
        self.store.save_claim(claim)
        reg = self.store.register_data()
        bill = [b for b in reg["bills"] if b["bill"] == "C190"][0]
        # Railway-only mirror: CGHS keeps neutral defaults (0 / 10 / 10),
        # the 90/90 values stored in the bill data are never applied.
        self.assertEqual(bill["drgu100"], 0.0)
        self.assertEqual(bill["pharm_disc"], 10.0)
        self.assertEqual(bill["cons_disc"], 10.0)


@unittest.skipUnless(NODE and HAVE_PYPDF, "needs Node.js and pypdf (CI installs both)")
class DiscountPdfMatrixTests(unittest.TestCase):
    """PDF-level matrix (Part D.12): grosses 10,000 pharm + 2,500 cons."""

    @classmethod
    def setUpClass(cls):
        cls.out = Path(tempfile.mkdtemp(prefix="govclaim-pdf190-"))
        result = subprocess.run([NODE, str(ROOT / "tests" / "pdf_test.js"), str(cls.out)],
                                capture_output=True, text=True, timeout=300, cwd=ROOT)
        if result.returncode != 0:
            raise AssertionError(f"pdf_test.js failed:\n{result.stdout}\n{result.stderr[-3000:]}")

    def joined(self, name):
        return "\n".join((p.extract_text() or "") for p in PdfReader(str(self.out / f"{name}.pdf")).pages)

    def _check(self, name, note, pharm_net, cons_net, drgu_net):
        text = self.joined(name)
        self.assertIn(note, text, name)
        self.assertIn("PHARMACY FINANCIAL SUMMARY", text, name)
        self.assertIn("Pharmacy Gross Total", text, name)
        self.assertIn("Consumables Gross Total", text, name)
        self.assertIn("Final Combined DRGU100 Net Total", text, name)
        self.assertIn(pharm_net, text, name)
        self.assertIn(cons_net, text, name)
        self.assertIn(drgu_net, text, name)
        self.assertNotIn("CNSU100", text, name)
        self.assertNotIn("CONSUMABLES BREAKUP", text, name)
        # summary beneath the breakup, never a second main-bill total
        self.assertLess(text.index("PHARMACY BREAKUP"), text.index("PHARMACY FINANCIAL SUMMARY"))
        return text

    def test_10_10(self):
        self._check("v190_d10_10", "Discount 10% Applied", "9,000.00", "2,250.00", "11,250.00")

    def test_10_5(self):
        t = self._check("v190_d10_5", "Pharmacy Discount 10% | Consumables Discount 5%",
                        "9,000.00", "2,375.00", "11,375.00")
        self.assertIn("Less: Pharmacy Discount (10%)", t)
        self.assertIn("Less: Consumables Discount (5%)", t)
        self.assertIn("1,000.00", t)   # pharmacy discount deduction
        self.assertIn("125.00", t)     # consumables discount deduction

    def test_15_10(self):
        self._check("v190_d15_10", "Pharmacy Discount 15% | Consumables Discount 10%",
                    "8,500.00", "2,250.00", "10,750.00")

    def test_0_5(self):
        self._check("v190_d0_5", "Pharmacy Discount 0% | Consumables Discount 5%",
                    "10,000.00", "2,375.00", "12,375.00")

    def test_0_0(self):
        self._check("v190_d0_0", "Discount 0% Applied", "10,000.00", "2,500.00", "12,500.00")

    def test_100_100(self):
        # Both at 100%: DRGU100 still prints at 0.00 with its percentage
        # note, and the summary final total is exactly 0.00.
        text = self.joined("v190_d100_100")
        self.assertIn("Discount 100% Applied", text)
        self.assertIn("DRGU100", text)
        self.assertIn("Final Combined DRGU100 Net Total", text)
        self.assertIn("Pharmacy Net Total 0.00", " ".join(text.split()))
        self.assertNotIn("CNSU100", text)


class ServerLifecycle190Tests(unittest.TestCase):
    def _serve(self, store):
        result = {}

        def run():
            result["port"] = appmod.serve(store, 0, open_browser=False)

        th = threading.Thread(target=run, daemon=True)
        th.start()
        runtime = Path(store.data_dir) / "server.json"
        deadline = time.time() + 15
        port = None
        while time.time() < deadline:
            if runtime.exists():
                try:
                    port = json.loads(runtime.read_text())["port"]
                    break
                except Exception:
                    pass
            time.sleep(0.2)
        self.assertTrue(port, "server.json never appeared")
        return th, result, runtime, port

    def _get_health(self, port):
        c = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        c.request("GET", "/api/health", headers={"Host": f"127.0.0.1:{port}"})
        resp = c.getresponse()
        body = json.loads(resp.read().decode())
        c.close()
        return resp.status, body

    def _post(self, port, path, obj):
        c = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        c.request("POST", path, body=json.dumps(obj),
                  headers={"Content-Type": "application/json"})
        resp = c.getresponse()
        body = json.loads(resp.read().decode())
        c.close()
        return resp.status, body

    def test_single_instance_guard_and_explicit_shutdown(self):
        tmp = tempfile.mkdtemp(prefix="govclaim-life190-")
        store = appmod.make_store(tmp)
        th, result, runtime, port = self._serve(store)
        try:
            status, health = self._get_health(port)
            self.assertEqual(status, 200)
            self.assertEqual(health.get("state"), "running")
            self.assertEqual(health.get("port"), port)
            # guard sees the live instance
            self.assertEqual(appmod._existing_instance_url(store.data_dir),
                             f"http://127.0.0.1:{port}/")
            # a second serve() call returns the existing port immediately
            # instead of binding a duplicate backend
            t0 = time.time()
            again = appmod.serve(store, 0, open_browser=False)
            self.assertEqual(again, port)
            self.assertLess(time.time() - t0, 5)
            # last page "gone" must not stop the server
            self._post(port, "/api/heartbeat", {"clientId": "tab", "gone": True})
            time.sleep(1.5)
            self.assertTrue(th.is_alive())
            status, _ = self._get_health(port)
            self.assertEqual(status, 200)
        finally:
            self._post(port, "/api/shutdown", {"force": True})
            th.join(timeout=15)
        self.assertFalse(th.is_alive())
        self.assertFalse(runtime.exists())
        # after shutdown the guard finds nothing (stale probe fails)
        self.assertIsNone(appmod._existing_instance_url(store.data_dir))


class UiInvariant190Tests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.html = (ROOT / "index.html").read_text(encoding="utf-8")
        cls.pdf = (ROOT / "billpdf.js").read_text(encoding="utf-8")
        cls.app = (ROOT / "app.py").read_text(encoding="utf-8")

    def test_discount_settings_surface(self):
        self.assertIn("Railway Discount Settings", self.html)
        self.assertIn("PHARMACY FINANCIAL SUMMARY", self.html)
        self.assertIn("PHARMACY FINANCIAL SUMMARY", self.pdf)
        self.assertIn("Final Combined DRGU100 Net Total", self.pdf)
        self.assertIn("Pharmacy Discount ${fmtPct(pm.pharmPct)}% | Consumables Discount ${fmtPct(pm.consPct)}%", self.html)
        self.assertIn("'Pharmacy Discount ' + fmtPct(rc.pharmPct) + '% | Consumables Discount '", self.pdf)
        self.assertIn("between 0% and 100%", self.html)

    def test_server_status_honesty(self):
        for needle in ("Server running (local)", "Reconnect / Restart Application",
                       "Connection interrupted \\u2014 attempting to reconnect.",
                       "Closing GovClaim Studio...", "Application closed.",
                       "Connection lost"):
            self.assertIn(needle, self.html)
        self.assertNotIn("Server stopped \\u2014 Application is closed", self.html)
        self.assertNotIn("addEventListener('pagehide',()=>beat(true))", self.html)
        self.assertNotIn("def _watchdog", self.app)
        self.assertNotIn("should_autoshutdown():\n        if not self._seen_ever", self.app)


if __name__ == "__main__":
    unittest.main()
