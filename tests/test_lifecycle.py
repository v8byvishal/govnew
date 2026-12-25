"""Application lifecycle tests (1.1.0): reliable Exit / auto-exit.

Covers the client-heartbeat registry, the /api/shutdown endpoint over a
real HTTP server (serve()), port release, server.json cleanup, and that
the persistent data folder survives shutdown untouched.
"""
import http.client
import json
import socket
import tempfile
import threading
import time
import unittest
from pathlib import Path

import app as appmod

ROOT = Path(__file__).resolve().parent.parent


class ClientRegistryTests(unittest.TestCase):
    def test_no_autoshutdown_before_any_client(self):
        r = appmod.ClientRegistry()
        self.assertFalse(r.should_autoshutdown())

    def test_heartbeat_gone_and_grace(self):
        r = appmod.ClientRegistry()
        r.heartbeat('tab-1')
        self.assertEqual(r.count(), 1)
        self.assertFalse(r.should_autoshutdown())
        r.gone('tab-1')
        self.assertEqual(r.count(), 0)
        # still within grace period
        self.assertFalse(r.should_autoshutdown())
        # simulate grace elapsing without sleeping
        r._empty_since -= 10
        self.assertTrue(r.should_autoshutdown())
        # a fresh heartbeat (e.g. page reload) cancels the pending exit
        r.heartbeat('tab-2')
        self.assertFalse(r.should_autoshutdown())

    def test_stale_clients_pruned(self):
        r = appmod.ClientRegistry()
        r.heartbeat('old')
        r._seen['old'] = time.monotonic() - 60
        self.assertEqual(r.prune(), 0)
        self.assertEqual(r.count(), 0)

    def test_empty_cid_ignored(self):
        r = appmod.ClientRegistry()
        r.heartbeat('')
        self.assertEqual(r.count(), 0)
        self.assertFalse(r.should_autoshutdown())


class ServeShutdownTests(unittest.TestCase):
    def _post(self, port, path, obj):
        c = http.client.HTTPConnection('127.0.0.1', port, timeout=10)
        c.request('POST', path, body=json.dumps(obj),
                  headers={'Content-Type': 'application/json'})
        resp = c.getresponse()
        data = json.loads(resp.read().decode())
        c.close()
        return resp.status, data

    def test_shutdown_releases_port_and_preserves_data(self):
        tmp = tempfile.mkdtemp(prefix='govclaim-lifecycle-')
        store = appmod.make_store(tmp)
        result = {}

        def run():
            result['port'] = appmod.serve(store, 0, open_browser=False)

        th = threading.Thread(target=run, daemon=True)
        th.start()
        # wait for runtime file with the actual port
        runtime = Path(store.data_dir) / 'server.json'
        deadline = time.time() + 15
        port = None
        while time.time() < deadline:
            if runtime.exists():
                try:
                    port = json.loads(runtime.read_text())['port']
                    break
                except Exception:
                    pass
            time.sleep(0.2)
        self.assertTrue(port, 'server.json with port never appeared')
        self.assertTrue(runtime.exists())

        status, body = self._post(port, '/api/heartbeat', {'clientId': 'test-1'})
        self.assertEqual(status, 200)
        self.assertEqual(body.get('clients'), 1)

        status, body = self._post(port, '/api/shutdown', {'force': True})
        self.assertEqual(status, 200)
        self.assertTrue(body.get('closing'))

        th.join(timeout=15)
        self.assertFalse(th.is_alive(), 'serve() did not return after shutdown')
        # port released
        s = socket.socket()
        try:
            self.assertNotEqual(s.connect_ex(('127.0.0.1', port)), 0)
        finally:
            s.close()
        # runtime file removed, data preserved
        self.assertFalse(runtime.exists())
        self.assertTrue((Path(store.data_dir) / 'Database' / 'govclaim.db').exists())

    def test_autoexit_when_last_page_gone(self):
        tmp = tempfile.mkdtemp(prefix='govclaim-autoexit-')
        store = appmod.make_store(tmp)
        appmod.ClientRegistry.GRACE = 1.0  # keep the test fast
        result = {}

        def run():
            result['port'] = appmod.serve(store, 0, open_browser=False)

        th = threading.Thread(target=run, daemon=True)
        th.start()
        runtime = Path(store.data_dir) / 'server.json'
        deadline = time.time() + 15
        port = None
        while time.time() < deadline:
            if runtime.exists():
                port = json.loads(runtime.read_text())['port']
                break
            time.sleep(0.2)
        self.assertTrue(port)
        self._post(port, '/api/heartbeat', {'clientId': 'tab-x'})
        # no client -> must NOT exit while the page is still connected
        time.sleep(2.5)
        self.assertTrue(th.is_alive())
        self._post(port, '/api/heartbeat', {'clientId': 'tab-x', 'gone': True})
        th.join(timeout=15)
        self.assertFalse(th.is_alive(), 'server did not auto-exit after last page gone')


def load_index():
    return (ROOT / 'index.html').read_text(encoding='utf-8')


class UiLifecycleInvariantTests(unittest.TestCase):
    """Static invariants for the 1.1.0 section layout + live preview."""

    @classmethod
    def setUpClass(cls):
        cls.html = load_index()
        cls.app = (ROOT / 'app.py').read_text(encoding='utf-8')
        cls.pdf = (ROOT / 'billpdf.js').read_text(encoding='utf-8')

    def test_section_navigation(self):
        for label in ('Dashboard', 'New Bill', 'Saved Bills', 'Pharmacy &amp; Consumables',
                      'Rate Catalogue', 'Custom Codes', 'Smart Search',
                      'Data &amp; Backup', 'PDF Layout Settings'):
            self.assertIn(label, self.html)
        self.assertIn('id="rail"', self.html)
        self.assertIn('data-nav', self.html)

    def test_slim_header_and_exit(self):
        self.assertIn('id="exitApp"', self.html)
        self.assertIn('Exit Application', self.html)
        self.assertIn('Owner: Vishal Chauhan Admin', self.html)
        # old all-tools header pattern is gone
        self.assertNotIn("pb('saved'", self.html)
        self.assertNotIn("pb('sys'", self.html)

    def test_heartbeat_and_unsaved_guard(self):
        self.assertIn('/api/heartbeat', self.html)
        self.assertIn("addEventListener('pagehide'", self.html)
        self.assertIn("addEventListener('beforeunload'", self.html)
        self.assertIn('unsaved changes', self.html)

    def test_live_paper_preview(self):
        for needle in ('Live Paper Preview', 'pvPaper', 'pvPrint', 'data-drag',
                       'Reset to Default', 'Save Layout Settings',
                       'layoutFor', 'paintPreview'):
            self.assertIn(needle, self.html)
        self.assertIn('function layoutFor', self.pdf)
        self.assertIn('layoutFor: layoutFor', self.pdf)

    def test_golden_margin_defaults_and_migration(self):
        self.assertIn('top:44.2', self.html)
        self.assertIn('GOLDEN_ST', self.html)
        self.assertIn('oldDef', self.html)

    def test_backend_lifecycle_surface(self):
        for needle in ('class ClientRegistry', '/api/shutdown', '/api/heartbeat',
                       'server.json', '_claim_windows_job', '0x00002000',
                       'wal_checkpoint'):
            self.assertTrue(needle in self.app or needle == 'wal_checkpoint',
                            needle)
        store = (ROOT / 'govclaim_store.py').read_text(encoding='utf-8')
        self.assertIn('wal_checkpoint', store)

    def test_no_print_dialog_reintroduced(self):
        self.assertNotIn('window.print', self.html)


if __name__ == '__main__':
    unittest.main()
