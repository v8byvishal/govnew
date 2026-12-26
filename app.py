"""GovClaim Studio - self-contained desktop application entry point.

One EXE, double-click to run. It bundles the HTML interface, PDF.js and
the CGHS rate workbooks, serves everything from 127.0.0.1 only, and keeps
all persistent data in a `GovClaim Studio_Data` folder beside the EXE
(created on first run, preserved across updates). No Python, Node,
browser add-ons or internet connection are required at runtime.

Usage:
    GovClaim Studio.exe                launch the app
    GovClaim Studio.exe --selftest     run built-in verification, then exit
    GovClaim Studio.exe --port 18765   use a specific localhost port
"""
import argparse
import getpass
import hashlib
import json
import os
import socket
import sys
import threading
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse, parse_qs, unquote

from govclaim_store import DATA_DIR_NAME, Store
from govclaim_rag import Rag
import base64 as _base64
import bill_register as _register

VERSION = "1.9.0"
WORKBOOK_NAMES = ["Cghs_Rate_GENERAL_WARD.xlsx", "CGHS_SEMI_PRIVATE_WARD.xlsx",
                  "CGHS_PRIVATE_WARD.xlsx"]
MAX_BODY = 64 * 1024 * 1024  # 64 MB hard cap for uploads


def resource_dir():
    """Bundled resources: PyInstaller temp dir when frozen, repo dir otherwise."""
    if getattr(sys, "frozen", False):
        return Path(getattr(sys, "_MEIPASS", Path(sys.executable).parent))
    return Path(__file__).resolve().parent


def base_dir():
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent


def make_store(data_dir=None):
    override = data_dir or os.environ.get("GOVCLAIM_DATA_DIR")
    store = Store(base_dir(), data_dir=override, bundle_dir=resource_dir())
    return store



PROC_WORKBOOK_NAME = "CGHS_Procedure_Codes_Gen_Semi_Private.xlsx"
_PROC_CACHE = None


def _xlsx_sheet_rows(zf, path, shared):
    import xml.etree.ElementTree as ET
    ns = {'m': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
    m = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'
    root = ET.fromstring(zf.read(path))
    rows = []
    for row in root.iter(m + 'row'):
        cells = {}
        for c in row.findall('m:c', ns):
            letters = ''.join(ch for ch in (c.get('r') or '') if ch.isalpha())
            idx = 0
            for ch in letters:
                idx = idx * 26 + (ord(ch) - 64)
            if idx == 0:
                continue
            tattr = c.get('t')
            v = c.find('m:v', ns)
            isv = c.find('m:is', ns)
            if tattr == 's' and v is not None and v.text is not None:
                val = shared[int(v.text)]
            elif tattr == 'inlineStr' and isv is not None:
                val = ''.join(x.text or '' for x in isv.iter(m + 't'))
            elif v is not None:
                val = v.text
            else:
                val = None
            cells[idx - 1] = val
        if cells:
            rows.append(cells)
    return rows


def _proc_rate(val):
    if val is None:
        return None
    s = str(val).replace('\u20b9', '').replace(',', '').strip()
    if not s:
        return None
    try:
        return float(s)
    except ValueError:
        return None


def load_proc_workbook(path=None):
    """Read-only eligibility workbook for the optional Railway procedure
    100/50/25 rule. Parsed (stdlib only) from the bundled original
    workbook; never modified, never exposed as an editable catalogue."""
    global _PROC_CACHE
    if path is None and _PROC_CACHE is not None:
        return _PROC_CACHE
    import xml.etree.ElementTree as ET
    import zipfile
    empty = {'available': False,
             'counts': {'procedures': 0, 'therapy': 0, 'total': 0, 'duplicates': 0},
             'notes': [], 'codes': {}}
    pth = Path(path) if path else resource_dir() / "resources" / PROC_WORKBOOK_NAME
    if not pth.exists():
        return empty
    ns = {'m': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
    m = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'
    zf = zipfile.ZipFile(str(pth))
    shared = []
    if 'xl/sharedStrings.xml' in zf.namelist():
        sroot = ET.fromstring(zf.read('xl/sharedStrings.xml'))
        for si in sroot.findall('m:si', ns):
            shared.append(''.join(x.text or '' for x in si.iter(m + 't')))
    wb = ET.fromstring(zf.read('xl/workbook.xml'))
    rels = ET.fromstring(zf.read('xl/_rels/workbook.xml.rels'))
    relmap = {r.get('Id'): (r.get('Target') or '').lstrip('/') for r in rels}
    sheets = {}
    for sh in wb.iter(m + 'sheet'):
        rid = sh.get('{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id')
        if rid in relmap:
            sheets[str(sh.get('name') or '').strip().lower()] = _xlsx_sheet_rows(zf, relmap[rid], shared)
    codes, counts, dupes = {}, {}, 0
    for sheet_key in ('procedures', 'therapy'):
        rows = sheets.get(sheet_key) or []
        hi = code_ci = desc_ci = None
        ward_ci = [None, None, None]
        for i, r in enumerate(rows):
            headers = {str(v).strip().upper(): ci for ci, v in r.items() if v not in (None, '')}
            if 'CGHS CODE' in headers:
                hi, code_ci = i, headers['CGHS CODE']
                desc_ci = headers.get('PROCEDURE NAME', code_ci + 1)
                for htext, ci in headers.items():
                    if 'GENERAL' in htext and 'WARD' in htext:
                        ward_ci[0] = ci
                    elif 'SEMI' in htext and 'WARD' in htext:
                        ward_ci[1] = ci
                    elif 'PRIVATE' in htext and 'WARD' in htext:
                        ward_ci[2] = ci
                break
        n = 0
        if hi is not None:
            for r in rows[hi + 1:]:
                code = str(r.get(code_ci) or '').strip().upper()
                if not code:
                    continue
                if code in codes:
                    dupes += 1
                    continue
                rates = [_proc_rate(r.get(ci)) if ci is not None else None for ci in ward_ci]
                codes[code] = {'d': str(r.get(desc_ci) or '').strip(),
                               'sheet': sheet_key, 'r': rates}
                n += 1
        counts[sheet_key] = n
    notes = []
    for r in (sheets.get('notes') or []):
        if not r:
            continue
        vals = [str(r.get(i) or '').strip() for i in range(max(r.keys()) + 1)]
        if vals and vals[0] and vals[0].lower() != 'sheet / group':
            notes.append({'sheet': vals[0], 'details': vals[1] if len(vals) > 1 else ''})
    data = {'available': True, 'codes': codes, 'notes': notes,
            'counts': {'procedures': counts.get('procedures', 0),
                       'therapy': counts.get('therapy', 0),
                       'total': len(codes), 'duplicates': dupes}}
    if path is None:
        _PROC_CACHE = data
    return data


class ClientRegistry:
    """Tracks open application pages via heartbeat (diagnostics only).

    1.9.0 lifecycle fix: the registry NEVER stops the server. The
    backend runs for the entire application session and stops only
    when the user explicitly chooses Exit Application
    (/api/shutdown). The previous watchdog (auto-exit ~18 s after the
    last heartbeat) falsely reported "Server stopped" while the
    interface was still open whenever a heartbeat was delayed
    (background tab throttling, large PDF work, idle sleep). Missing
    heartbeats now only affect the reported client count.
    """

    STALE_AFTER = 15.0   # seconds without heartbeat -> client is gone
    GRACE = 3.0          # seconds with zero clients before auto-exit

    def __init__(self):
        self._seen = {}
        self._lock = threading.Lock()
        self._seen_ever = False
        self._empty_since = None

    def heartbeat(self, client_id):
        if not client_id:
            return self.count()
        with self._lock:
            self._seen[client_id] = time.monotonic()
            self._seen_ever = True
            self._empty_since = None
            return len(self._seen)

    def gone(self, client_id):
        with self._lock:
            self._seen.pop(client_id, None)
            if not self._seen and self._seen_ever and self._empty_since is None:
                self._empty_since = time.monotonic()
            return len(self._seen)

    def count(self):
        with self._lock:
            return len(self._seen)

    def prune(self):
        now = time.monotonic()
        with self._lock:
            stale = [c for c, ts in self._seen.items() if now - ts > self.STALE_AFTER]
            for c in stale:
                del self._seen[c]
            if not self._seen and self._seen_ever and self._empty_since is None:
                self._empty_since = now
            return len(self._seen)

    def should_autoshutdown(self):
        # 1.9.0: there is no automatic shutdown. The server stops only
        # via an explicit Exit Application request (/api/shutdown).
        return False


_JOB_HANDLE = None  # keeps the Windows Job Object alive for the process lifetime


def _claim_windows_job():
    """Assign this process to a kill-on-close Job Object (Windows only).

    If the parent/launcher dies abnormally, every application-owned
    child process is terminated instead of being orphaned. Best-effort:
    any failure leaves normal behaviour untouched.
    """
    global _JOB_HANDLE
    if sys.platform != "win32" or _JOB_HANDLE:
        return _JOB_HANDLE
    try:
        import ctypes
        k32 = ctypes.windll.kernel32

        class IO_COUNTERS(ctypes.Structure):
            _fields_ = [("ReadOperationCount", ctypes.c_uint64),
                        ("WriteOperationCount", ctypes.c_uint64),
                        ("OtherOperationCount", ctypes.c_uint64),
                        ("ReadTransferCount", ctypes.c_uint64),
                        ("WriteTransferCount", ctypes.c_uint64)]

        class BASIC(ctypes.Structure):
            _fields_ = [("PerProcessUserTimeLimit", ctypes.c_int64),
                        ("PerJobUserTimeLimit", ctypes.c_int64),
                        ("LimitFlags", ctypes.c_uint32),
                        ("MinimumWorkingSetSize", ctypes.c_size_t),
                        ("MaximumWorkingSetSize", ctypes.c_size_t),
                        ("ActiveProcessLimit", ctypes.c_uint32),
                        ("Affinity", ctypes.c_size_t),
                        ("PriorityClass", ctypes.c_uint32),
                        ("SchedulingClass", ctypes.c_uint32)]

        class EXTENDED(ctypes.Structure):
            _fields_ = [("BasicLimitInformation", BASIC),
                        ("IoInfo", IO_COUNTERS),
                        ("ProcessMemoryLimit", ctypes.c_size_t),
                        ("JobMemoryLimit", ctypes.c_size_t),
                        ("PeakProcessMemoryUsed", ctypes.c_size_t),
                        ("PeakJobMemoryUsed", ctypes.c_size_t)]

        job = k32.CreateJobObjectW(None, None)
        if not job:
            return None
        info = EXTENDED()
        info.BasicLimitInformation.LimitFlags = 0x00002000  # KILL_ON_JOB_CLOSE
        if k32.SetInformationJobObject(job, 9, ctypes.byref(info), ctypes.sizeof(info)):
            if k32.AssignProcessToJobObject(job, k32.GetCurrentProcess()):
                _JOB_HANDLE = job
    except Exception:
        pass
    return _JOB_HANDLE


class App:
    def __init__(self, store):
        self.store = store
        self.clients = ClientRegistry()
        self._server = None
        self._shutdown_started = False
        self._shutdown_lock = threading.Lock()
        self.rag = Rag(store, resource_dir())
        # Build/rebuild retrieval indexes on first run (fast, ~2.5k codes).
        try:
            with self.rag.connect() as c:
                n = c.execute("SELECT COUNT(*) FROM catalogue").fetchone()[0]
            if n == 0:
                self.rag.rebuild()
                store.log("RAG indexes built on first run")
        except Exception as exc:  # never block billing on search indexes
            store.log(f"RAG index init failed: {exc}")


    def request_shutdown(self):
        """Begin graceful shutdown (idempotent, safe from any thread)."""
        with self._shutdown_lock:
            if self._shutdown_started or self._server is None:
                return False
            self._shutdown_started = True
        server = self._server

        def _stop():
            time.sleep(0.25)  # let the HTTP response flush first
            try:
                server.shutdown()
            except Exception:
                pass

        threading.Thread(target=_stop, daemon=True).start()
        return True


def make_handler(app):
    store, rag = app.store, app.rag
    root = resource_dir()
    index_path = root / "index.html"
    static_files = {
        "/pdf.min.js": root / "resources" / "pdf" / "pdf.min.js",
        "/pdf.worker.min.js": root / "resources" / "pdf" / "pdf.worker.min.js",
        "/billpdf.js": root / "billpdf.js",
        "/pdfgen/jspdf.umd.min.js": root / "resources" / "pdfgen" / "jspdf.umd.min.js",
        "/pdfgen/jspdf.plugin.autotable.min.js": root / "resources" / "pdfgen" / "jspdf.plugin.autotable.min.js",
        "/fonts/DejaVuSans.ttf": root / "resources" / "fonts" / "DejaVuSans.ttf",
        "/fonts/DejaVuSans-Bold.ttf": root / "resources" / "fonts" / "DejaVuSans-Bold.ttf",
    }

    class Handler(BaseHTTPRequestHandler):
        def send_json(self, obj, code=200):
            body = json.dumps(obj, ensure_ascii=False).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def send_file(self, path, ctype):
            data = Path(path).read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def _local_only(self):
            host = self.headers.get("Host", "").split(":")[0]
            if host not in ("127.0.0.1", "localhost", "::1"):
                return False
            origin = self.headers.get("Origin", "")
            if origin:  # reject cross-origin browser calls (DNS-rebinding guard)
                ohost = urlparse(origin).hostname
                if ohost not in ("127.0.0.1", "localhost", "::1"):
                    return False
            return True

        def _body(self):
            length = int(self.headers.get("Content-Length") or 0)
            if length > MAX_BODY:
                raise ValueError("request too large")
            return self.rfile.read(length) if length else b""

        def _json_body(self):
            if self.headers.get("Content-Type", "").split(";")[0] != "application/json":
                raise PermissionError("JSON content type required")
            return json.loads(self._body() or b"{}")

        # -- routing ------------------------------------------------------
        def do_GET(self):
            if not self._local_only():
                return self.send_json({}, 403)
            parsed = urlparse(self.path)
            path, query = parsed.path, parse_qs(parsed.query)
            try:
                if path == "/":
                    return self.send_file(index_path, "text/html; charset=utf-8")
                if path in static_files:
                    return self.send_file(static_files[path],
                                          "application/javascript; charset=utf-8")
                if path == "/api/health":
                    return self.send_json({"ok": True, "app": "GovClaim Studio", "version": VERSION,
                                       "state": "running",
                                       "port": app._server.server_address[1] if app._server else None,
                                       "clients": app.clients.count()})
                if path == "/api/proc-codes":
                    try:
                        return self.send_json(load_proc_workbook())
                    except Exception:
                        return self.send_json({"available": False, "counts": {"procedures": 0, "therapy": 0, "total": 0, "duplicates": 0}, "notes": [], "codes": {}})
                if path == "/api/settings":
                    return self.send_json(store.get_settings())
                if path == "/api/claims":
                    deleted = query.get("deleted", [""])[0] in ("1", "true", "True")
                    if "page" in query:
                        def _num(name):
                            try:
                                return float(query.get(name, [""])[0])
                            except (TypeError, ValueError):
                                return None
                        return self.send_json(store.claims_page(
                            q=query.get("q", [""])[0], include_deleted=deleted,
                            scheme=query.get("scheme", [""])[0],
                            date_from=query.get("from", [""])[0],
                            date_to=query.get("to", [""])[0],
                            min_total=_num("min"), max_total=_num("max"),
                            limit=query.get("limit", ["100"])[0],
                            offset=query.get("offset", ["0"])[0]))
                    return self.send_json(store.list_claims(
                        query.get("q", [""])[0], include_deleted=deleted,
                        limit=query.get("limit", ["100"])[0]))
                if path == "/api/stats":
                    return self.send_json(store.stats())
                if path == "/api/register/download":
                    import datetime as _dt
                    def _pdate(name):
                        try:
                            return _dt.datetime.strptime(
                                query.get(name, [""])[0], "%Y-%m-%d").date()
                        except (TypeError, ValueError):
                            return None
                    scheme_q = query.get("scheme", [""])[0] or None
                    if scheme_q not in (None, "CGHS", "Railway"):
                        scheme_q = None
                    d_from, d_to = _pdate("from"), _pdate("to")
                    if scheme_q is None and d_from is None and d_to is None:
                        target = _refresh_register(store)
                        return self.send_file(target, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
                    blob = _register.build_register(
                        store.register_data(), scheme=scheme_q,
                        date_from=d_from, date_to=d_to)
                    return _send_bytes(
                        self, blob,
                        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                        _register.register_filename(scheme_q))
                if path == "/api/security/status":
                    return self.send_json(store.owner_status())
                if path == "/api/custom-codes":
                    raw_active = query.get("active", [None])[0]
                    active = True if raw_active == "1" else False if raw_active == "0" else None
                    return self.send_json(store.list_custom_codes(
                        query.get("q", [""])[0], active=active))
                if path == "/api/codes/report":
                    return self.send_json(store.code_report())
                if path == "/api/system/info":
                    info = store.info()
                    info.update({"version": VERSION, "appDir": str(base_dir()),
                                 "port": app._server.server_address[1] if app._server else None})
                    return self.send_json(info)
                if path == "/api/system/backups":
                    return self.send_json(store.list_backups())
                if path.startswith("/api/claims/"):
                    try:
                        claim_id = int(path.rsplit("/", 1)[1])
                    except ValueError:
                        return self.send_json({}, 404)
                    claim = store.get_claim(claim_id)
                    return self.send_json(claim) if claim else self.send_json({}, 404)
                if path == "/api/claims-meta/history":
                    return self.send_json(store.claim_history(
                        query.get("scheme", [""])[0], query.get("bill", [""])[0],
                        limit=query.get("limit", ["100"])[0]))
                if path == "/api/claims-meta/revisions":
                    return self.send_json(store.claim_revisions(
                        query.get("scheme", [""])[0], query.get("bill", [""])[0]))
            except Exception as exc:
                store.log(f"GET {path} failed: {exc}")
                return self.send_json({"error": str(exc)}, 500)
            return self.send_json({}, 404)

        def do_POST(self):
            if not self._local_only():
                return self.send_json({}, 403)
            parsed = urlparse(self.path)
            path, query = parsed.path, parse_qs(parsed.query)
            try:
                # Raw PDF upload (original document kept beside the EXE).
                if path == "/api/documents/raw":
                    if self.headers.get("Content-Type", "").split(";")[0] != "application/pdf":
                        return self.send_json({}, 415)
                    data = self._body()
                    if not data:
                        return self.send_json({"error": "empty file"}, 400)
                    doc_id = store.store_document(
                        data, query.get("bill", [""])[0], query.get("scheme", [""])[0],
                        unquote(query.get("name", [""])[0]))
                    return self.send_json({"docId": doc_id, "bytes": len(data)})

                obj = self._json_body()
                if path == "/api/heartbeat":
                    cid = str(obj.get("clientId") or "")
                    if obj.get("gone"):
                        n = app.clients.gone(cid)
                    else:
                        n = app.clients.heartbeat(cid)
                    return self.send_json({"ok": True, "clients": n})
                if path == "/api/shutdown":
                    started = app.request_shutdown()
                    return self.send_json({"ok": True, "closing": started})
                if path == "/api/settings":
                    store.put_settings(obj)
                    return self.send_json({})
                if path == "/api/claims":
                    rev = store.save_claim(obj)
                    store.link_upload(obj.get("uploadHash", ""),
                                      f"{obj['scheme']}:{obj['bill']}", obj["bill"])
                    _refresh_register_quiet(store)
                    return self.send_json({"rev": rev})
                if path == "/api/uploads":
                    log_id = store.log_upload(obj.get("hash", ""),
                                               obj.get("filename", ""),
                                               obj.get("scheme", ""))
                    return self.send_json({"ok": True, "id": log_id})
                if path == "/api/register/regenerate":
                    target = _refresh_register(store)
                    return self.send_json({"ok": True, "path": str(target),
                                           "bytes": target.stat().st_size})
                if path == "/api/finalize-pdf":
                    try:
                        pdf_bytes = _base64.b64decode(obj.get("pdfB64") or "", validate=False)
                    except Exception:
                        return self.send_json({"error": "PDF data is not valid base64"}, 400)
                    if len(pdf_bytes) < 5 or not pdf_bytes.startswith(b"%PDF"):
                        return self.send_json({"error": "PDF data does not look like a PDF"}, 400)
                    scheme_q = obj.get("scheme", "")
                    bill_q = str(obj.get("bill") or "")
                    if scheme_q not in ("CGHS", "Railway") or not bill_q.strip():
                        return self.send_json({"error": "scheme and bill number are required"}, 400)
                    rev_pred = store.next_rev(scheme_q, bill_q)
                    stem = f"{scheme_q}_{_safe_bill_stem(bill_q)}_rev{rev_pred}"
                    pdf_dir = Path(store.data_dir) / "BillPDFs"
                    pdf_dir.mkdir(parents=True, exist_ok=True)
                    rel = f"BillPDFs/{stem}.pdf"
                    final_path = Path(store.data_dir) / rel
                    tmp_path = pdf_dir / f".{stem}.tmp-{os.getpid()}"
                    final_created = False
                    try:
                        tmp_path.write_bytes(pdf_bytes)
                        os.replace(tmp_path, final_path)
                        final_created = True
                        # Verify the archived file exists and is readable.
                        check = final_path.read_bytes()[:5]
                        if check != b"%PDF-" or final_path.stat().st_size != len(pdf_bytes):
                            raise ValueError("archived PDF verification failed")
                    except Exception as exc:
                        try:
                            tmp_path.unlink(missing_ok=True)
                        except Exception:
                            pass
                        return self.send_json({"error": f"Could not store the PDF file: {exc}"}, 500)
                    claim = {
                        "scheme": scheme_q, "bill": bill_q,
                        "name": obj.get("name"), "ip": obj.get("ip"),
                        "ward": obj.get("ward"), "total": obj.get("total"),
                        "data": obj.get("data") or {},
                        "pdfPath": obj.get("pdfLocation") or rel,
                        "pdfRel": rel,
                    }
                    try:
                        rev = store.save_claim(claim)
                    except Exception as exc:
                        if final_created:
                            try:
                                final_path.unlink(missing_ok=True)
                            except Exception:
                                pass
                        return self.send_json(
                            {"error": f"Could not save the bill: {exc}"}, 500)
                    if rev != rev_pred:
                        actual_rel = f"BillPDFs/{scheme_q}_{_safe_bill_stem(bill_q)}_rev{rev}.pdf"
                        try:
                            os.replace(final_path, Path(store.data_dir) / actual_rel)
                            rel = actual_rel
                        except Exception:
                            pass
                    store.update_latest_pdf(scheme_q, bill_q,
                                            claim["pdfPath"], rel)
                    store.link_upload(obj.get("uploadHash", ""),
                                      f"{scheme_q}:{bill_q}", bill_q, rel)
                    _refresh_register_quiet(store)
                    return self.send_json({"ok": True, "rev": rev, "pdfRel": rel})
                if path == "/api/security/setup":
                    return self.send_json(store.setup_owner_password(obj.get("password", "")))
                if path == "/api/security/verify":
                    return self.send_json(store.verify_owner_password(obj.get("password", "")))
                if path == "/api/security/change":
                    return self.send_json(store.change_owner_password(
                        obj.get("currentPassword", ""), obj.get("newPassword", "")))
                if path == "/api/security/lock":
                    return self.send_json(store.lock_admin_session())
                if path == "/api/custom-codes":
                    store.authorize_admin(admin_token=obj.get("adminToken"),
                                          password=obj.get("password"))
                    return self.send_json(store.upsert_custom_code(obj))
                if path == "/api/custom-codes/status":
                    store.authorize_admin(admin_token=obj.get("adminToken"),
                                          password=obj.get("password"))
                    return self.send_json(store.set_custom_code_active(
                        obj.get("code", ""), bool(obj.get("active"))))
                if path == "/api/custom-codes/delete":
                    store.authorize_admin(admin_token=obj.get("adminToken"),
                                          password=obj.get("password"))
                    return self.send_json(store.delete_custom_code(obj.get("code", "")))
                if path == "/api/codes/check":
                    return self.send_json(store.check_codes(obj.get("codes") or []))
                if path == "/api/claims-meta/delete":
                    out = store.delete_claim_to_recycle(
                        obj.get("scheme", ""), obj.get("bill", ""), obj.get("reason", ""))
                    _refresh_register_quiet(store)
                    return self.send_json(out)
                if path == "/api/claims-meta/restore-deleted":
                    out = store.restore_claim_from_recycle(
                        obj.get("scheme", ""), obj.get("bill", ""))
                    _refresh_register_quiet(store)
                    return self.send_json(out)
                if path == "/api/claims-meta/permanent-delete":
                    store.authorize_admin(admin_token=obj.get("adminToken"),
                                          password=obj.get("password"))
                    if obj.get("confirmBill") and obj.get("confirmBill") != obj.get("bill"):
                        raise ValueError("confirmation bill number does not match")
                    return self.send_json(store.permanent_delete_claim(
                        obj.get("scheme", ""), obj.get("bill", "")))
                if path == "/api/claims-meta/restore-revision":
                    return self.send_json({"rev": store.restore_revision(
                        int(obj.get("claimId") or obj.get("id") or 0))})
                if path == "/api/rag/search":
                    return self.send_json(rag.search(
                        obj.get("q", ""), doc_id=obj.get("docId") or None,
                        limit=int(obj.get("limit") or 8)))
                if path == "/api/rag/suggest":
                    return self.send_json(rag.suggest_for_item(
                        obj.get("name", ""), doc_id=obj.get("docId") or None))
                if path == "/api/rag/mapping":
                    store.remember_mapping(
                        obj.get("name", ""), obj.get("code", ""),
                        {"description": obj.get("description") or "",
                         "manualRate": obj.get("manualRate"),
                         "source": obj.get("source") or "Smart Search",
                         "approvedBy": "Vishal Chauhan Admin"})
                    return self.send_json({"ok": True})
                if path == "/api/rag/index-document":
                    doc_id = obj.get("docId") or ""
                    lines = obj.get("lines") or []
                    if not doc_id:
                        seed = (obj.get("bill", "") + "|" + obj.get("scheme", "") + "|" +
                                json.dumps(lines[:5], ensure_ascii=False))
                        doc_id = hashlib.sha256(seed.encode()).hexdigest()
                    store.touch_document(doc_id, obj.get("bill", ""), obj.get("scheme", ""),
                                         pages=obj.get("pages"))
                    count = rag.index_document(doc_id, lines, pages=obj.get("pages"))
                    store.set_document_lines(doc_id, count)
                    return self.send_json({"docId": doc_id, "lines": count})
                if path == "/api/system/backup":
                    return self.send_json(store.create_backup(
                        include_documents=bool(obj.get("includeDocuments", True))))
                if path == "/api/system/restore":
                    result = store.restore_backup(
                        obj.get("name", ""), admin_token=obj.get("adminToken"),
                        password=obj.get("password"))
                    # Indexes must reflect the restored database/mappings.
                    rag.rebuild()
                    return self.send_json({"restored": result["restored"]})
                if path == "/api/system/rebuild-index":
                    return self.send_json(rag.rebuild())
            except PermissionError as exc:
                return self.send_json({"error": str(exc)}, 403)
            except ValueError as exc:
                return self.send_json({"error": str(exc)}, 400)
            except Exception as exc:
                store.log(f"POST {path} failed: {exc}")
                return self.send_json({"error": str(exc)}, 500)
            return self.send_json({}, 404)

        def log_message(self, *args):
            pass

    return Handler


def find_port(preferred=18765):
    for port in (preferred, 0):
        try:
            with socket.socket() as s:
                s.bind(("127.0.0.1", port))
                return s.getsockname()[1]
        except OSError:
            continue
    raise RuntimeError("no free localhost port")


def _existing_instance_url(data_dir):
    """URL of an already-running GovClaim backend for this Data Folder.

    Single-instance guard (1.9.0): if server.json from a live process
    answers a health probe, a second launch opens that instance
    instead of starting a duplicate backend against the same database.
    A stale server.json (crashed/killed process) fails the probe and
    is ignored, so a fresh instance starts normally.
    """
    import http.client as _http
    try:
        info = json.loads((Path(data_dir) / "server.json").read_text(encoding="utf-8"))
        port = int(info.get("port") or 0)
    except Exception:
        return None
    if not port:
        return None
    try:
        con = _http.HTTPConnection("127.0.0.1", port, timeout=1.5)
        con.request("GET", "/api/health", headers={"Host": f"127.0.0.1:{port}"})
        resp = con.getresponse()
        body = resp.read()
        con.close()
        if resp.status == 200 and b'"GovClaim Studio"' in body:
            return f"http://127.0.0.1:{port}/"
    except Exception:
        pass
    return None


def serve(store, port=0, open_browser=True, watchdog=True):
    # `watchdog` is accepted for backward compatibility and ignored:
    # 1.9.0 removed auto-shutdown entirely (explicit Exit only).
    existing = _existing_instance_url(store.data_dir)
    if existing:
        try:
            store.log(f"already running at {existing}; opening the existing instance")
        except Exception:
            pass
        if open_browser:
            threading.Timer(0.4, lambda: webbrowser.open(existing)).start()
        return int(existing.rstrip("/").rsplit(":", 1)[1])
    _claim_windows_job()
    app = App(store)
    server = ThreadingHTTPServer(("127.0.0.1", port), make_handler(app))
    app._server = server
    actual = server.server_address[1]
    url = f"http://127.0.0.1:{actual}/"
    runtime_file = Path(store.data_dir) / "server.json"
    try:
        runtime_file.write_text(json.dumps(
            {"pid": os.getpid(), "port": actual, "url": url, "version": VERSION}),
            encoding="utf-8")
    except OSError:
        pass
    store.log(f"listening on {url} dataDir={store.data_dir}")
    if open_browser:
        threading.Timer(0.4, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        app._shutdown_started = True
        try:
            server.server_close()
        except Exception:
            pass
        try:
            store.close()
        except Exception:
            pass
        try:
            runtime_file.unlink(missing_ok=True)
        except OSError:
            pass
        store.log("server stopped")
    return actual


def selftest(data_dir):
    """End-to-end verification against a throwaway (or given) data folder."""
    import http.client
    import tempfile

    checks = []

    def check(name, cond, detail=""):
        checks.append({"check": name, "ok": bool(cond), "detail": detail})

    tmp = None
    if not data_dir:
        tmp = tempfile.mkdtemp(prefix="govclaim-selftest-")
        data_dir = tmp
    store = make_store(data_dir)
    app = App(store)
    port = find_port(0)
    server = ThreadingHTTPServer(("127.0.0.1", port), make_handler(app))
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    def call(method, path, body=None, raw=None, ctype="application/json"):
        con = http.client.HTTPConnection("127.0.0.1", port, timeout=15)
        headers = {"Host": f"127.0.0.1:{port}"}
        payload = raw
        if body is not None:
            payload = json.dumps(body)
            headers["Content-Type"] = ctype
        elif raw is not None:
            headers["Content-Type"] = ctype
        con.request(method, path, payload, headers)
        resp = con.getresponse()
        data = resp.read()
        con.close()
        return resp.status, data

    def call_json(method, path, body=None):
        status, data = call(method, path, body)
        return status, json.loads(data or b"{}")

    try:
        status, health = call_json("GET", "/api/health")
        check("health", status == 200 and health.get("ok"))

        status, page = call("GET", "/")
        check("interface served offline (no CDN)",
              status == 200 and b"cdnjs" not in page and b"pdf.min.js" in page)
        status, worker = call("GET", "/pdf.worker.min.js")
        check("bundled PDF.js worker", status == 200 and len(worker) > 100000)
        status, billpdf = call("GET", "/billpdf.js")
        check("direct-PDF generator bundled (Save As, no print dialog)",
              status == 200 and b"showSaveFilePicker" in billpdf and b"PACKAGE CODE" in billpdf and b"PHARMACY BREAKUP" in billpdf)
        for asset in ("/pdfgen/jspdf.umd.min.js", "/pdfgen/jspdf.plugin.autotable.min.js",
                      "/fonts/DejaVuSans.ttf", "/fonts/DejaVuSans-Bold.ttf"):
            status, data = call("GET", asset)
            check(f"bundled asset served offline: {asset}", status == 200 and len(data) > 1000)

        status, _ = call_json("POST", "/api/settings", {"font": 11, "paper": "A4"})
        status, settings = call_json("GET", "/api/settings")
        check("settings round-trip", settings.get("paper") == "A4")

        # Owner identity + password lifecycle (no default password anywhere).
        status, sec = call_json("GET", "/api/security/status")
        check("fixed owner identity is Vishal Chauhan Admin",
              status == 200 and sec.get("ownerName") == "Vishal Chauhan Admin")
        check("owner password starts unset (first-run setup required)",
              sec.get("passwordSet") is False)
        status, _ = call_json("POST", "/api/settings",
                              {"ownerName": "Mallory", "owner_name": "Mallory", "paper": "A4"})
        status, settings = call_json("GET", "/api/settings")
        status, sec = call_json("GET", "/api/security/status")
        check("owner identity cannot be changed through settings",
              "ownerName" not in settings and "owner_name" not in settings
              and sec.get("ownerName") == "Vishal Chauhan Admin")
        status, _ = call_json("POST", "/api/security/setup", {"password": "short"})
        check("too-short owner password rejected", status == 400)
        status, setup = call_json("POST", "/api/security/setup",
                                  {"password": "selftest-owner-password"})
        admin_token = setup.get("adminToken", "") if isinstance(setup, dict) else ""
        check("first-run owner password setup", status == 200 and setup.get("passwordSet") is True)
        status, _ = call_json("POST", "/api/security/setup",
                              {"password": "selftest-owner-password"})
        check("second setup attempt rejected once password exists", status in (400, 403))
        status, _ = call_json("POST", "/api/security/verify", {"password": "wrong-password"})
        check("incorrect owner password rejected", status == 403)
        status, verified = call_json("POST", "/api/security/verify",
                                     {"password": "selftest-owner-password"})
        admin_token = verified.get("adminToken", admin_token)
        check("owner password verifies and mints a session token",
              status == 200 and bool(admin_token))

        # Custom codes: admin-gated, never colliding with official codes.
        custom = {"code": "SELFTESTC1", "description": "Self-test custom code",
                  "generalRate": 111, "semiRate": 222, "privateRate": 333,
                  "unit": "per day", "source": "selftest", "effectiveDate": "2026-01-01",
                  "notes": "selftest", "active": True}
        status, _ = call_json("POST", "/api/custom-codes", custom)
        check("custom code creation blocked without owner authentication", status == 403)
        status, saved_custom = call_json("POST", "/api/custom-codes",
                                         {**custom, "adminToken": admin_token})
        check("owner custom code created with ward rates",
              status == 200 and saved_custom.get("rates") == [111.0, 222.0, 333.0])
        status, custom_list = call_json("GET", "/api/custom-codes?q=SELFTESTC1&active=1")
        check("custom code searchable", status == 200 and len(custom_list) == 1)
        status, _ = call_json("POST", "/api/custom-codes",
                              {"code": "LB001", "description": "Forged official",
                               "generalRate": 1, "adminToken": admin_token})
        check("custom code cannot impersonate an official workbook code", status == 400)
        status, report = call_json("GET", "/api/codes/report")
        check("code report counts official catalogue without fabrication",
              status == 200 and report.get("officialWorkbookCodes") == 2594
              and report.get("customActive") == 1, str(report)[:160])

        claim = {
            "scheme": "Railway", "bill": "SELFTEST-1", "name": "Self Test",
            "ip": "IP1", "ward": 0, "total": 1000.0,
            "data": {"p": {"bill": "SELFTEST-1", "name": "Self Test"}, "rows": [
                {"code": "CN001", "qty": 1, "f": 1},
                {"code": "LB001", "qty": 1, "f": 1, "old": {"code": "LB002", "qty": 1, "f": 1}},
            ], "items": [], "pp": [{"dept": "Patient Payable", "name": "X", "qty": 1, "rate": 5, "amt": 5}],
            "ex": [], "sum": {}, "lines": [], "off": {}, "del": [], "pe": {}, "hr": {}, "auto": True,
            "docId": ""},
        }
        status, saved = call_json("POST", "/api/claims", claim)
        check("claim save creates revision 1", status == 200 and saved.get("rev") == 1)
        status, listing = call_json("GET", "/api/claims?q=SELFTEST")
        check("claim listed", status == 200 and len(listing) == 1)
        cid = listing[0]["id"]
        status, fetched = call_json("GET", f"/api/claims/{cid}")
        check("claim reopened with Patient Payable kept internal",
              fetched["data"]["pp"] and fetched["data"]["pp"][0]["amt"] == 5)
        status, _ = call_json("POST", "/api/claims-meta/delete",
                              {"scheme": "Railway", "bill": "SELFTEST-1"})
        status, listing = call_json("GET", "/api/claims?q=SELFTEST")
        check("soft delete moves bill to recycle bin", status == 200 and len(listing) == 0)
        status, recycled = call_json("GET", "/api/claims?q=SELFTEST&deleted=1")
        check("recycled bill listed only in recycle bin",
              status == 200 and len(recycled) == 1 and recycled[0].get("deleted_at"))
        status, _ = call_json("POST", "/api/claims-meta/restore-deleted",
                              {"scheme": "Railway", "bill": "SELFTEST-1"})
        status, listing = call_json("GET", "/api/claims?q=SELFTEST")
        check("bill restored from recycle bin", status == 200 and len(listing) == 1)
        temp_claim = dict(claim)
        temp_claim["bill"] = "SELFTEST-PERM"
        temp_claim["data"] = {**claim["data"], "p": {"bill": "SELFTEST-PERM"}}
        call_json("POST", "/api/claims", temp_claim)
        status, _ = call_json("POST", "/api/claims-meta/permanent-delete",
                              {"scheme": "Railway", "bill": "SELFTEST-PERM"})
        check("permanent deletion blocked without owner authentication", status == 403)
        status, deleted = call_json("POST", "/api/claims-meta/permanent-delete",
                                    {"scheme": "Railway", "bill": "SELFTEST-PERM",
                                     "adminToken": admin_token,
                                     "confirmBill": "SELFTEST-PERM"})
        status, listing = call_json("GET", "/api/claims?q=SELFTEST-PERM&deleted=1")
        check("permanent deletion removes only that bill",
              status == 200 and deleted.get("revisions") == 1 and len(listing) == 0)
        mappings = store.list_mappings()
        check("code correction harvested as mapping (no patient data)",
              any(m["code"] == "LB001" and "Self" not in m["display"] for m in mappings))

        status, hits = call_json("POST", "/api/rag/search", {"q": "urine routine microscopy"})
        codes = [h.get("code") for h in hits.get("hits", []) if h["kind"] == "catalogue"]
        check("catalogue search finds LB001 with workbook rates",
              "LB001" in codes, str(codes[:4]))
        lb001 = next(h for h in hits["hits"] if h.get("code") == "LB001")
        check("rates come from workbooks (General=90)", lb001["rates"][0] == 90.0, str(lb001["rates"]))
        check("suggestions require review", all(h.get("requiresReview") for h in hits["hits"]))

        status, hits2 = call_json("POST", "/api/rag/search", {"q": "US001"})
        us = [h for h in hits2.get("hits", []) if h.get("code") == "US001"]
        check("unlisted US codes flagged, no invented rate",
              bool(us) and us[0]["unlisted"] and us[0]["rates"] == [None, None, None])

        # Document indexing + privacy scoping.
        pdf_bytes = b"%PDF-1.4 selftest"
        status, up = call("POST", "/api/documents/raw?bill=SELFTEST-1&scheme=Railway&name=selftest.pdf",
                          raw=pdf_bytes, ctype="application/pdf")
        doc_id = json.loads(up)["docId"]
        check("original PDF stored in Documents", (Path(data_dir) / "Documents" / f"{doc_id}.pdf").exists())
        status, ix = call_json("POST", "/api/rag/index-document", {
            "docId": doc_id, "bill": "SELFTEST-1", "scheme": "Railway", "pages": 2,
            "lines": [[1, "1 1 Paracetamol 500mg Tablet 10 12.00 120.00"], [2, "Patient Payable 50.00"]]})
        status, dh = call_json("POST", "/api/rag/search", {"q": "paracetamol tablet", "docId": doc_id})
        check("current-bill document search finds its own page",
              any(h["kind"] == "document" and h.get("page") == 1 for h in dh["hits"]))
        status, dh2 = call_json("POST", "/api/rag/search", {"q": "paracetamol tablet", "docId": "someone-else"})
        check("another patient's document is never searched",
              not any(h["kind"] == "document" for h in dh2["hits"]))

        # Workbook integrity on first launch: exact three files, readable,
        # and the full 2,594-code catalogue (incl. implant/text-rate rows).
        wb_dir = Path(data_dir) / "RateCatalogues"
        wb_ok = sorted(p.name for p in wb_dir.glob("*.xlsx")) == sorted(WORKBOOK_NAMES)
        check("three authoritative workbooks seeded with exact names", wb_ok,
              str(sorted(p.name for p in wb_dir.glob("*.xlsx"))))
        from xlsx_rates import merged_catalogue as _mc
        seeded = _mc(wb_dir)
        check("seeded workbooks readable: 2,594 codes", len(seeded) == 2594, str(len(seeded)))
        check("implant + text-rate rows preserved, never converted",
              seeded.get("IMOP05", {}).get("rates") == [None, None, None]
              and (seeded.get("IMOP05", {}).get("rateTexts") or [None])[0].startswith("5,800")
              and seeded.get("OG014", {}).get("rateTexts", [None])[0] == "23512.5.00")
        status, imp = call_json("POST", "/api/rag/search", {"q": "IMOP05"})
        imp_hit = [h for h in imp.get("hits", []) if h.get("code") == "IMOP05"]
        check("text-rate code searched without invented numeric rate",
              bool(imp_hit) and imp_hit[0]["rates"] == [None, None, None]
              and imp_hit[0]["rateTexts"][0].startswith("5,800") and not imp_hit[0]["unlisted"])

        status, backup = call_json("POST", "/api/system/backup", {"includeDocuments": True})
        check("backup created with checksum", status == 200 and bool(backup.get("sha256")))
        import zipfile as _zf
        with _zf.ZipFile(backup["path"]) as _z:
            wb_in_backup = sorted(n for n in _z.namelist()
                                  if n.startswith("RateCatalogues/") and n.endswith(".xlsx"))
        check("backup includes all three workbooks",
              wb_in_backup == sorted(f"RateCatalogues/{n}" for n in WORKBOOK_NAMES),
              str(wb_in_backup))
        # Mutate then restore: the saved claim must survive the round-trip.
        store.put_settings({"paper": "Letter"})
        status, _ = call_json("POST", "/api/system/restore", {"name": backup.get("name", "")})
        check("backup restore blocked without owner authentication once password is set",
              status == 403)
        status, restored = call_json("POST", "/api/system/restore",
                                     {"name": backup.get("name", ""), "adminToken": admin_token})
        check("restore succeeds for authenticated owner", status == 200 and bool(restored.get("restored")))
        status, settings2 = call_json("GET", "/api/settings")
        check("restore brought back pre-backup settings", settings2.get("paper") == "A4")
        status, listing2 = call_json("GET", "/api/claims?q=SELFTEST")
        check("data folder survives backup/restore cycle", len(listing2) == 1)

        info = store.info()
        check("data folder layout present",
              all((Path(data_dir) / d).is_dir() for d in
                  ["Database", "RateCatalogues", "Documents", "Backups", "RAG", "Logs", "Configuration", "Cache/Temp"]))
        check("three ward workbooks seeded",
              len(info["rateCatalogues"]) == 3, str(info["rateCatalogues"]))
    finally:
        server.shutdown()
        server.server_close()

    ok = all(c["ok"] for c in checks)
    print(json.dumps({"ok": ok, "dataDir": str(data_dir), "checks": checks}, indent=2))
    return 0 if ok else 1


def _register_path(store):
    reports = Path(store.data_dir) / "Reports"
    reports.mkdir(parents=True, exist_ok=True)
    return reports / "GovClaim_Complete_Bill_Register.xlsx"


def _refresh_register(store):
    """Regenerate the Finance register workbook atomically from the DB."""
    data = store.register_data()
    blob = _register.build_register(data)
    target = _register_path(store)
    tmp = target.with_suffix(".tmp.xlsx")
    tmp.write_bytes(blob)
    os.replace(tmp, target)
    return target


def _refresh_register_quiet(store):
    try:
        _refresh_register(store)
    except Exception as exc:  # register is derived output; never block a save
        try:
            store.log(f"bill register refresh failed: {exc}")
        except Exception:
            pass


def _send_bytes(handler, blob, ctype, filename=None):
    handler.send_response(200)
    handler.send_header("Content-Type", ctype)
    handler.send_header("Cache-Control", "no-store")
    handler.send_header("Content-Length", str(len(blob)))
    if filename:
        handler.send_header("Content-Disposition",
                            f'attachment; filename="{filename}"')
    handler.end_headers()
    handler.wfile.write(blob)


def _safe_bill_stem(bill):
    import re as _re
    stem = _re.sub(r"[^A-Za-z0-9._-]+", "_", str(bill or "")).strip("._")
    return stem or "bill"


def main(argv=None):
    parser = argparse.ArgumentParser(description="GovClaim Studio")
    parser.add_argument("--selftest", action="store_true", help="run built-in verification and exit")
    parser.add_argument("--reset-owner-password", action="store_true",
                        help="local-console recovery: set a new owner password and exit")
    parser.add_argument("--port", type=int, default=0, help="localhost port (0 = auto)")
    parser.add_argument("--no-browser", action="store_true", help="do not open the browser")
    parser.add_argument("--no-autoshutdown", action="store_true",
                        help="accepted for compatibility; the server always runs until Exit Application (1.9.0)")
    parser.add_argument("--data-dir", default=None, help="override GovClaim Studio_Data location")
    args = parser.parse_args(argv)

    if args.reset_owner_password:
        store = make_store(args.data_dir)
        pw1 = getpass.getpass("New owner password (min 8 characters): ")
        pw2 = getpass.getpass("Confirm new owner password: ")
        if pw1 != pw2:
            print("Passwords do not match; nothing was changed.")
            return 2
        store.reset_owner_password(pw1)
        print("Owner password reset for Vishal Chauhan Admin.")
        return 0

    if args.selftest:
        return selftest(args.data_dir)

    store = make_store(args.data_dir)
    port = args.port or find_port()
    print(f"GovClaim Studio {VERSION}")
    print(f"Data folder: {store.data_dir}")
    print(f"Open: http://127.0.0.1:{port}/  (close this window to stop)")
    return 0 if serve(store, port=port, open_browser=not args.no_browser) else 1


if __name__ == "__main__":
    raise SystemExit(main())
