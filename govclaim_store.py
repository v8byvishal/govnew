"""Persistent storage for GovClaim Studio.

Layout (created beside the EXE on first run, never inside the PyInstaller
extraction folder)::

    GovClaim Studio_Data/
      Database/govclaim.db        claims, settings, audit, approved mappings
      RateCatalogues/*.xlsx       the three authoritative ward workbooks
      Documents/<sha256>.pdf      uploaded hospital bills (originals)
      Backups/*.zip               full restorable backups
      RAG/rag.db                  FTS5 retrieval indexes (rebuildable)
      RAG/Sources/                user-approved knowledge documents
      Logs/app.log
      Configuration/settings.json (exported copy of the settings row)

The claims/settings tables keep the exact v1 columns of the original
app.py, so a legacy claims.db migrates without losing any revision.
Schema migrations are additive only (SCHEMA_VERSION); nothing is dropped.
"""
import base64
import hashlib
import hmac
import json
import math
import secrets
import shutil
import sqlite3
import time
import zipfile
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path

from xlsx_rates import merged_catalogue

APP_NAME = "GovClaim Studio"
OWNER_NAME = "Vishal Chauhan Admin"  # fixed by design; never user-editable
DATA_DIR_NAME = "GovClaim Studio_Data"
SCHEMA_VERSION = 4

SUBDIRS = ["Database", "RateCatalogues", "Documents", "Backups", "RAG",
           "RAG/Sources", "Logs", "Configuration", "Cache", "Cache/Temp",
           "Reports", "BillPDFs"]

PASSWORD_MIN_LENGTH = 8
PASSWORD_PBKDF2_ITERATIONS = 310_000
PASSWORD_MAX_FAILURES = 5
PASSWORD_LOCK_MINUTES = 15
ADMIN_SESSION_MINUTES = 15


def _now():
    return datetime.now().isoformat(timespec="seconds")


def _sha256_file(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


class Store:
    def __init__(self, base_dir, data_dir=None, bundle_dir=None):
        self.base_dir = Path(base_dir)
        self.data_dir = Path(data_dir) if data_dir else self.base_dir / DATA_DIR_NAME
        self.bundle_dir = Path(bundle_dir) if bundle_dir else self.base_dir
        self.dirs = {name: self.data_dir / name for name in SUBDIRS}
        self.db_path = self.dirs["Database"] / "govclaim.db"
        self.rag_db_path = self.dirs["RAG"] / "rag.db"
        self.config_path = self.dirs["Configuration"] / "settings.json"
        self.log_path = self.dirs["Logs"] / "app.log"
        self._catalogue_cache = None
        self._catalogue_sig = None
        self._admin_token = ""
        self._admin_token_expires_at = ""
        self.ensure_layout()
        self.cleanup_cache()
        self.migrate_legacy()
        self.init_db()

    # -- layout / logging -------------------------------------------------
    def ensure_layout(self):
        for d in self.dirs.values():
            d.mkdir(parents=True, exist_ok=True)
        readme = self.data_dir / "README_DATA_FOLDER.txt"
        if not readme.exists():
            readme.write_text(
                "GovClaim Studio data folder\n"
                "============================\n"
                "Keep this folder next to 'GovClaim Studio.exe'. Replacing or\n"
                "updating the EXE never deletes it. Move the EXE and this folder\n"
                "together to move the application. Back up this whole folder\n"
                "with the in-app Backup button (Backups/ here) or copy it.\n\n"
                "Database/       saved CGHS & Railway bills (SQLite)\n"
                "RateCatalogues/ the three authoritative CGHS ward workbooks\n"
                "Documents/      original uploaded hospital-bill PDFs\n"
                "Backups/        restorable backup ZIP files\n"
                "RAG/            local search indexes + RAG/Sources approved docs\n"
                "Logs/           application log (no patient details logged)\n"
                "Configuration/  exported settings copy\n"
                "Cache/Temp/   disposable working files (safe to clear)\n",
                encoding="utf-8",
            )
        # Seed the authoritative workbooks on first run; never overwrite a
        # copy the user may have updated in their data folder.
        for xlsx in (self.bundle_dir / "resources" / "RateCatalogues").glob("*.xlsx"):
            dest = self.dirs["RateCatalogues"] / xlsx.name
            if not dest.exists():
                shutil.copy2(xlsx, dest)

    def log(self, message):
        try:
            with open(self.log_path, "a", encoding="utf-8") as f:
                f.write(f"{_now()} {message}\n")
        except OSError:
            pass

    # -- database ---------------------------------------------------------
    def close(self):
        """Flush the WAL so no database file stays locked after exit."""
        try:
            with self.connect() as c:
                c.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        except Exception:
            pass

    @contextmanager
    def connect(self, path=None):
        con = sqlite3.connect(path or self.db_path, timeout=30)
        con.row_factory = sqlite3.Row
        # WAL gives concurrent readers + one writer without blocking the UI;
        # NORMAL durable-enough sync for a hospital desktop (backups are the
        # recovery mechanism). Applied per connection; cheap and idempotent.
        con.execute("PRAGMA journal_mode=WAL")
        con.execute("PRAGMA synchronous=NORMAL")
        con.execute("PRAGMA foreign_keys=ON")
        con.execute("PRAGMA busy_timeout=30000")
        con.execute("PRAGMA cache_size=-8192")
        con.execute("PRAGMA temp_store=MEMORY")
        try:
            yield con
            con.commit()
        finally:
            con.close()

    def cleanup_cache(self, max_age_days=7):
        """Remove stale disposable files from Cache/Temp only.

        Saved documents live in Documents/ and are never touched here.
        """
        folder = self.dirs.get("Cache/Temp")
        if not folder or not folder.exists():
            return 0
        cutoff = time.time() - max_age_days * 86400
        removed = 0
        for path in folder.rglob("*"):
            try:
                if path.is_file() and path.stat().st_mtime < cutoff:
                    path.unlink()
                    removed += 1
            except OSError:
                continue
        return removed

    def migrate_legacy(self):
        """Copy a legacy claims.db (original app.py layout) if present."""
        if self.db_path.exists():
            return
        for candidate in (self.base_dir / "claims.db",
                          self.base_dir / "GovClaim Studio_Data" / "claims.db"):
            if candidate.exists() and candidate != self.db_path:
                self.db_path.parent.mkdir(parents=True, exist_ok=True)
                src = sqlite3.connect(candidate)
                dst = sqlite3.connect(self.db_path)
                try:
                    src.backup(dst)
                finally:
                    dst.close()
                    src.close()
                self.log(f"migrated legacy database from {candidate}")
                return

    def init_db(self):
        # Additive migrations only: existing v1/v2 rows are never dropped or
        # rewritten except to backfill the new bill_date column from the
        # saved bill JSON (patient dates already stored by the app).
        with self.connect() as c:
            c.execute("CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT)")
            prev = c.execute("SELECT v FROM meta WHERE k='schema_version'").fetchone()
            previous_schema = prev[0] if prev else None
            # v1-compatible tables (identical columns to the original app.py)
            c.execute("CREATE TABLE IF NOT EXISTS claims(id INTEGER PRIMARY KEY, at, scheme, bill, name, ip, ward, total, rev, data)")
            c.execute("CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY, data)")
            # v2/v3 additions (additive only)
            c.execute("CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, at, action, ref, detail)")
            c.execute("""CREATE TABLE IF NOT EXISTS mappings(
                id INTEGER PRIMARY KEY, normalized TEXT, display TEXT, code TEXT,
                kind TEXT, at TEXT, uses INTEGER DEFAULT 1,
                UNIQUE(normalized, code, kind))""")
            c.execute("""CREATE TABLE IF NOT EXISTS documents(
                id TEXT PRIMARY KEY, bill TEXT, scheme TEXT, original_name TEXT,
                pages INTEGER, stored_rel TEXT, at TEXT, line_count INTEGER)""")
            c.execute("""CREATE TABLE IF NOT EXISTS custom_codes(
                code TEXT PRIMARY KEY, description TEXT NOT NULL,
                general_rate REAL, semi_rate REAL, private_rate REAL,
                unit TEXT, source TEXT, effective_date TEXT, notes TEXT,
                active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT, updated_at TEXT)""")
            c.execute("""CREATE TABLE IF NOT EXISTS admin_security(
                id INTEGER PRIMARY KEY CHECK(id=1),
                owner_name TEXT NOT NULL,
                password_hash TEXT, salt TEXT, iterations INTEGER,
                password_set_at TEXT,
                failed_attempts INTEGER NOT NULL DEFAULT 0,
                locked_until TEXT)""")
            # Column additions for older databases (no-op on fresh ones).
            cols = {r[1] for r in c.execute("PRAGMA table_info(claims)")}
            for col, decl in (("bill_date", "TEXT"), ("deleted_at", "TEXT"),
                              ("deleted_reason", "TEXT"), ("pdf_path", "TEXT"),
                              ("pdf_rel", "TEXT"), ("uid", "TEXT")):
                if col not in cols:
                    c.execute(f"ALTER TABLE claims ADD COLUMN {col} {decl}")
            # Approved-mapping metadata (1.2.0): original description, an
            # explicitly-labelled manual rate override, source and approval.
            mcols = {r[1] for r in c.execute("PRAGMA table_info(mappings)")}
            for col, decl in (("description", "TEXT"), ("manual_rate", "REAL"),
                              ("source", "TEXT"), ("approved_by", "TEXT")):
                if col not in mcols:
                    c.execute(f"ALTER TABLE mappings ADD COLUMN {col} {decl}")
            # The owner identity is fixed in code; enforce it in storage too.
            c.execute("""INSERT OR IGNORE INTO admin_security(id, owner_name)
                         VALUES(1, ?)""", (OWNER_NAME,))
            c.execute("UPDATE admin_security SET owner_name=? WHERE id=1", (OWNER_NAME,))
            # Indexes for fast saved-bill search (metadata columns only;
            # the JSON payload is never scanned for list/search views).
            c.execute("CREATE INDEX IF NOT EXISTS idx_claims_scheme_bill_rev ON claims(scheme, bill, rev DESC)")
            c.execute("CREATE INDEX IF NOT EXISTS idx_claims_at ON claims(at DESC)")
            c.execute("CREATE INDEX IF NOT EXISTS idx_claims_deleted ON claims(deleted_at)")
            c.execute("CREATE INDEX IF NOT EXISTS idx_claims_name_lower ON claims(lower(name))")
            c.execute("CREATE INDEX IF NOT EXISTS idx_claims_bill_lower ON claims(lower(bill))")
            c.execute("CREATE INDEX IF NOT EXISTS idx_claims_ip_lower ON claims(lower(ip))")
            c.execute("CREATE INDEX IF NOT EXISTS idx_documents_bill ON documents(bill, scheme)")
            c.execute("CREATE INDEX IF NOT EXISTS idx_custom_codes_active ON custom_codes(active, code)")
            c.execute("CREATE INDEX IF NOT EXISTS idx_audit_at ON audit(at DESC)")
            # v1.8.0: append-only upload/processing log for the Finance
            # register. Every hospital-PDF upload attempt is one row;
            # linking to a finalized bill (by source hash) fills
            # bill_uid/finalized_at without rewriting history. Retries of
            # the same document are separate attempts sharing one hash.
            c.execute("""CREATE TABLE IF NOT EXISTS upload_log(
                id INTEGER PRIMARY KEY, hash TEXT, filename TEXT, scheme TEXT,
                uploaded_at TEXT, status TEXT, bill_uid TEXT, bill_number TEXT,
                pdf_rel TEXT, finalized_at TEXT)""")
            c.execute("CREATE INDEX IF NOT EXISTS idx_upload_hash ON upload_log(hash)")
            c.execute("CREATE INDEX IF NOT EXISTS idx_upload_at ON upload_log(uploaded_at)")
            c.execute("CREATE INDEX IF NOT EXISTS idx_claims_uid ON claims(uid)")
            # Backfill stable bill UID (scheme:bill) for pre-v1.8 rows.
            c.execute("UPDATE claims SET uid=scheme||':'||bill WHERE uid IS NULL OR uid=''")
            # Backfill bill_date for pre-v3 rows from their saved JSON.
            pending = c.execute(
                "SELECT id, data FROM claims WHERE bill_date IS NULL OR bill_date=''").fetchall()
            for row in pending:
                try:
                    bill_date = (json.loads(row["data"] or "{}").get("p") or {}).get("date") or ""
                except Exception:
                    bill_date = ""
                if bill_date:
                    c.execute("UPDATE claims SET bill_date=? WHERE id=?", (bill_date, row["id"]))
            c.execute("INSERT OR REPLACE INTO meta(k, v) VALUES('schema_version', ?)",
                      (str(SCHEMA_VERSION),))
            if previous_schema and previous_schema != str(SCHEMA_VERSION):
                c.execute("INSERT OR REPLACE INTO meta(k, v) VALUES('migrated_from_schema', ?)",
                          (str(previous_schema),))
                c.execute("INSERT OR REPLACE INTO meta(k, v) VALUES('migrated_at', ?)",
                          (_now(),))
        self.export_settings_copy()

    # -- audit -------------------------------------------------------------
    def audit(self, action, ref="", detail=None):
        with self.connect() as c:
            c.execute("INSERT INTO audit(at, action, ref, detail) VALUES(?,?,?,?)",
                      (_now(), action, ref, json.dumps(detail or {}, ensure_ascii=False)))

    # -- settings (original behaviour) -------------------------------------
    def get_settings(self):
        with self.connect() as c:
            row = c.execute("SELECT data FROM settings WHERE id=1").fetchone()
        return json.loads(row["data"]) if row else {}

    # Keys that may never be changed through ordinary settings.
    _PROTECTED_SETTING_KEYS = {"owner", "ownername", "owner_name", "adminpassword",
                               "password", "admin_token", "admintoken"}

    def put_settings(self, obj):
        clean = {k: v for k, v in dict(obj or {}).items()
                 if str(k).lower() not in self._PROTECTED_SETTING_KEYS}
        with self.connect() as c:
            c.execute("INSERT OR REPLACE INTO settings VALUES(1, ?)",
                      (json.dumps(clean, ensure_ascii=False),))
        self.export_settings_copy()
        return clean

    def export_settings_copy(self):
        try:
            with self.connect() as c:
                row = c.execute("SELECT data FROM settings WHERE id=1").fetchone()
            self.config_path.write_text(row["data"] if row else "{}", encoding="utf-8")
        except Exception:
            pass

    # -- owner identity & password (fixed owner, hashed credentials) -----
    @staticmethod
    def _parse_dt(value):
        try:
            return datetime.fromisoformat(value) if value else None
        except ValueError:
            return None

    def _admin_row(self, con):
        return con.execute("SELECT * FROM admin_security WHERE id=1").fetchone()

    def owner_status(self):
        with self.connect() as c:
            row = self._admin_row(c)
        locked_until = row["locked_until"] if row else None
        locked = bool(locked_until and self._parse_dt(locked_until) and
                      self._parse_dt(locked_until) > datetime.now())
        return {
            "ownerName": OWNER_NAME,
            "passwordSet": bool(row and row["password_hash"]),
            "locked": locked,
            "lockedUntil": locked_until if locked else None,
            "adminSessionActive": bool(self._admin_token and
                                       self._parse_dt(self._admin_token_expires_at) and
                                       self._parse_dt(self._admin_token_expires_at) > datetime.now()),
        }

    @staticmethod
    def _hash_password(password, salt, iterations):
        return hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, int(iterations))

    def _validate_new_password(self, password):
        if not isinstance(password, str) or len(password) < PASSWORD_MIN_LENGTH:
            raise ValueError(f"password must be at least {PASSWORD_MIN_LENGTH} characters")

    def _store_password_hash(self, password):
        self._validate_new_password(password)
        salt = secrets.token_bytes(16)
        digest = self._hash_password(password, salt, PASSWORD_PBKDF2_ITERATIONS)
        with self.connect() as c:
            c.execute(
                """UPDATE admin_security SET password_hash=?, salt=?, iterations=?,
                       password_set_at=?, failed_attempts=0, locked_until=NULL WHERE id=1""",
                (base64.b64encode(digest).decode(), base64.b64encode(salt).decode(),
                 PASSWORD_PBKDF2_ITERATIONS, _now()))
        self._admin_token = ""
        self._admin_token_expires_at = ""

    def setup_owner_password(self, password):
        """First-run setup only; refuses to overwrite an existing password."""
        with self.connect() as c:
            row = self._admin_row(c)
        if row and row["password_hash"]:
            raise PermissionError("owner password is already set")
        self._store_password_hash(password)
        self.audit("owner-password-set", OWNER_NAME, {"owner": OWNER_NAME})
        return self.owner_status()

    def change_owner_password(self, current_password, new_password):
        if not self._check_owner_password(current_password):
            raise PermissionError("current owner password is incorrect")
        self._store_password_hash(new_password)
        self.audit("owner-password-changed", OWNER_NAME, {"owner": OWNER_NAME})
        return self.owner_status()

    def reset_owner_password(self, new_password):
        """Local-console recovery (CLI only): physical access to the data
        folder is the trust boundary here, exactly as for the DB itself.
        The old password is never exposed; a new one is simply set."""
        self._store_password_hash(new_password)
        self.audit("owner-password-reset", OWNER_NAME, {"owner": OWNER_NAME, "via": "local-console"})
        return self.owner_status()

    def _check_owner_password(self, password):
        """Constant-time check with lockout. Returns True/False, never raises
        for a wrong password (callers decide the HTTP shape)."""
        if not isinstance(password, str) or not password:
            return False
        with self.connect() as c:
            row = self._admin_row(c)
            if not row or not row["password_hash"]:
                return False
            locked_until = self._parse_dt(row["locked_until"])
            if locked_until and locked_until > datetime.now():
                return False
            salt = base64.b64decode(row["salt"] or "")
            expected = base64.b64decode(row["password_hash"] or "")
            candidate = self._hash_password(password, salt, row["iterations"] or PASSWORD_PBKDF2_ITERATIONS)
            ok = hmac.compare_digest(candidate, expected)
            if ok:
                c.execute("UPDATE admin_security SET failed_attempts=0, locked_until=NULL WHERE id=1")
            else:
                attempts = int(row["failed_attempts"] or 0) + 1
                lock = None
                if attempts >= PASSWORD_MAX_FAILURES:
                    lock = (datetime.now().timestamp() + PASSWORD_LOCK_MINUTES * 60)
                    lock_iso = datetime.fromtimestamp(lock).isoformat(timespec="seconds")
                    attempts = 0
                else:
                    lock_iso = None
                c.execute("UPDATE admin_security SET failed_attempts=?, locked_until=? WHERE id=1",
                          (attempts, lock_iso))
        if not ok:
            self.audit("owner-password-failed", OWNER_NAME, {"locked": bool(lock_iso)})
        return ok

    def verify_owner_password(self, password):
        """Verify and mint a short-lived in-memory admin session token."""
        with self.connect() as c:
            row = self._admin_row(c)
            if row and row["locked_until"]:
                locked_until = self._parse_dt(row["locked_until"])
                if locked_until and locked_until > datetime.now():
                    raise PermissionError("owner password is temporarily locked; try again later")
        if not self._check_owner_password(password):
            raise PermissionError("owner password is incorrect")
        token = secrets.token_urlsafe(32)
        expires = datetime.now().timestamp() + ADMIN_SESSION_MINUTES * 60
        self._admin_token = token
        self._admin_token_expires_at = datetime.fromtimestamp(expires).isoformat(timespec="seconds")
        self.audit("owner-admin-unlocked", OWNER_NAME, {"owner": OWNER_NAME})
        return {"ownerName": OWNER_NAME, "adminToken": token,
                "expiresAt": self._admin_token_expires_at}

    def admin_session_valid(self, token):
        if not token or not self._admin_token:
            return False
        expires = self._parse_dt(self._admin_token_expires_at)
        if not expires or expires <= datetime.now():
            self._admin_token = ""
            self._admin_token_expires_at = ""
            return False
        return hmac.compare_digest(str(token), self._admin_token)

    def authorize_admin(self, admin_token=None, password=None):
        """Gate for sensitive actions. Accepts a live session token, or a
        password (which mints a session). Raises PermissionError otherwise."""
        if password:
            self.verify_owner_password(password)
            return True
        if self.admin_session_valid(admin_token):
            return True
        raise PermissionError("owner admin authentication required")

    def lock_admin_session(self):
        self._admin_token = ""
        self._admin_token_expires_at = ""
        return self.owner_status()

    # -- claims (original behaviour, revision history preserved) ---------- 
    @staticmethod
    def _like_pattern(q):
        """Escape LIKE wildcards so user searches cannot widen the match."""
        return "%" + str(q or "").strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"

    def list_claims(self, q="", include_deleted=False, limit=100):
        """Latest revision per bill. Recycled bills are hidden unless asked."""
        try:
            limit = max(1, min(int(limit or 100), 500))
        except (TypeError, ValueError):
            limit = 100
        like = self._like_pattern(q)
        deleted_clause = "" if include_deleted else " AND deleted_at IS NULL"
        with self.connect() as c:
            rows = c.execute(
                f"""SELECT id, at, scheme, bill, name, ip, ward, total, rev,
                           bill_date, deleted_at, deleted_reason, pdf_path, pdf_rel, uid
                    FROM claims
                    WHERE id IN (SELECT MAX(id) FROM claims GROUP BY scheme, bill)
                    {deleted_clause}
                    AND (lower(bill) LIKE lower(?) ESCAPE '\\'
                         OR lower(name) LIKE lower(?) ESCAPE '\\'
                         OR lower(ip) LIKE lower(?) ESCAPE '\\')
                    ORDER BY id DESC LIMIT ?""",
                (like, like, like, limit)).fetchall()
        return [dict(r) for r in rows]

    def get_claim(self, claim_id):
        with self.connect() as c:
            row = c.execute("SELECT * FROM claims WHERE id=?", (claim_id,)).fetchone()
        if not row:
            return None
        out = dict(row)
        out["data"] = json.loads(row["data"] or "{}")
        return out

    def claim_revisions(self, scheme, bill):
        with self.connect() as c:
            rows = c.execute(
                """SELECT id, at, rev, total, bill_date, deleted_at, pdf_path, pdf_rel, uid
                   FROM claims WHERE scheme=? AND bill=? ORDER BY rev""",
                (scheme, bill)).fetchall()
        return [dict(r) for r in rows]

    def claim_history(self, scheme, bill, limit=100):
        ref = f"{scheme}/{bill}"
        try:
            limit = max(1, min(int(limit or 100), 500))
        except (TypeError, ValueError):
            limit = 100
        with self.connect() as c:
            rows = c.execute(
                "SELECT id, at, action, ref, detail FROM audit WHERE ref=? ORDER BY id DESC LIMIT ?",
                (ref, limit)).fetchall()
        out = []
        for r in rows:
            item = dict(r)
            try:
                item["detail"] = json.loads(item.get("detail") or "{}")
            except Exception:
                item["detail"] = {}
            out.append(item)
        return out

    @staticmethod
    def _bill_date_of(obj):
        data = obj.get("data") or {}
        return obj.get("billDate") or (data.get("p") or {}).get("date") or ""

    def save_claim(self, obj, audit_action="claim-saved", audit_detail=None):
        """Insert a new revision (never overwrites). Returns revision number.

        Also harvests *code corrections only* (old auto code -> user code)
        into approved mappings. Item names and patient identifiers are not
        copied into mappings.
        """
        data = obj["data"]
        if obj.get("scheme") not in ("CGHS", "Railway"):
            raise ValueError("scheme must be CGHS or Railway")
        if not str(obj.get("bill") or "").strip():
            raise ValueError("bill number is required")
        if not isinstance(data, dict):
            raise ValueError("bill data must be an object")
        bill_date = self._bill_date_of(obj)
        with self.connect() as c:
            rev = c.execute(
                "SELECT COALESCE(MAX(rev),0) FROM claims WHERE scheme=? AND bill=?",
                (obj["scheme"], obj["bill"])).fetchone()[0] + 1
            c.execute(
                """INSERT INTO claims(at,scheme,bill,name,ip,ward,total,rev,data,bill_date,deleted_at,pdf_path,pdf_rel,uid)
                   VALUES(?,?,?,?,?,?,?,?,?,?,NULL,?,?,?)""",
                (_now(), obj["scheme"], obj["bill"], obj.get("name"), obj.get("ip"),
                 obj["ward"], obj["total"], rev,
                 json.dumps(data, ensure_ascii=False), bill_date or None,
                 obj.get("pdfPath") or None, obj.get("pdfRel") or None,
                 f"{obj['scheme']}:{obj['bill']}"))
            for row in data.get("rows", []):
                old = row.get("old") or {}
                if old.get("code") and row.get("code") and old["code"] != row["code"]:
                    self._mapping(c, f"code {old['code'].upper()} corrected",
                                  row["code"].upper(), "code-correction")
        detail = {"rev": rev}
        if audit_detail:
            detail.update(audit_detail)
        self.audit(audit_action, f"{obj['scheme']}/{obj['bill']}", detail)
        self.log(f"claim saved scheme={obj['scheme']} rev={rev}")
        return rev

    # ---- v1.8.0: filtered saved-bill listing, upload log, register, stats ----
    def _claims_where(self, q="", include_deleted=False, scheme="",
                      date_from="", date_to="", min_total=None, max_total=None):
        clauses, params = [], []
        if not include_deleted:
            clauses.append("deleted_at IS NULL")
        if scheme in ("CGHS", "Railway"):
            clauses.append("scheme=?")
            params.append(scheme)
        like = self._like_pattern(q)
        clauses.append("""(lower(bill) LIKE lower(?) ESCAPE '\\'
                          OR lower(name) LIKE lower(?) ESCAPE '\\'
                          OR lower(ip) LIKE lower(?) ESCAPE '\\')""")
        params += [like, like, like]
        # Bill-date range: normalize dd/mm/yyyy cells in SQL; ISO cells pass through.
        norm = ("CASE WHEN bill_date GLOB '[0-9][0-9]/[0-9][0-9]/[0-9][0-9][0-9][0-9]' "
                "THEN substr(bill_date,7,4)||'-'||substr(bill_date,4,2)||'-'||substr(bill_date,1,2) "
                "ELSE bill_date END")
        if date_from:
            clauses.append(f"{norm}>=?")
            params.append(date_from)
        if date_to:
            clauses.append(f"{norm}<=?")
            params.append(date_to)
        if min_total is not None:
            clauses.append("total>=?")
            params.append(float(min_total))
        if max_total is not None:
            clauses.append("total<=?")
            params.append(float(max_total))
        where = (" WHERE " + " AND ".join(clauses)) if clauses else ""
        return where, params

    def claims_page(self, q="", include_deleted=False, scheme="", date_from="",
                    date_to="", min_total=None, max_total=None, limit=100, offset=0):
        """Latest revision per bill with filters + total count (for paging)."""
        try:
            limit = max(1, min(int(limit or 100), 500))
            offset = max(0, int(offset or 0))
        except (TypeError, ValueError):
            limit, offset = 100, 0
        where, params = self._claims_where(q, include_deleted, scheme,
                                           date_from, date_to, min_total, max_total)
        inner = where[len(" WHERE "):] if where.startswith(" WHERE ") else where
        base = ("FROM claims WHERE id IN (SELECT MAX(id) FROM claims GROUP BY scheme, bill)"
                + (f" AND ({inner})" if inner else ""))
        with self.connect() as c:
            total = c.execute(f"SELECT COUNT(*) {base}", params).fetchone()[0]
            rows = c.execute(
                f"""SELECT id, at, scheme, bill, name, ip, ward, total, rev,
                           bill_date, deleted_at, deleted_reason, pdf_path, pdf_rel, uid
                    {base} ORDER BY id DESC LIMIT ? OFFSET ?""",
                params + [limit, offset]).fetchall()
        return {"total": total, "offset": offset, "limit": limit,
                "items": [dict(r) for r in rows]}

    def next_rev(self, scheme, bill):
        with self.connect() as c:
            return c.execute(
                "SELECT COALESCE(MAX(rev),0) FROM claims WHERE scheme=? AND bill=?",
                (scheme, bill)).fetchone()[0] + 1

    def log_upload(self, file_hash, filename, scheme):
        """Record one hospital-PDF upload attempt. Returns the log id."""
        with self.connect() as c:
            cur = c.execute(
                """INSERT INTO upload_log(hash,filename,scheme,uploaded_at,status)
                   VALUES(?,?,?,?,?)""",
                (file_hash or "", filename or "", scheme or "", _now(), "uploaded"))
            return cur.lastrowid

    def link_upload(self, file_hash, uid, bill_number, pdf_rel=None):
        """Attach the latest attempt with this hash to a finalized bill."""
        if not file_hash:
            return False
        with self.connect() as c:
            row = c.execute(
                "SELECT id FROM upload_log WHERE hash=? ORDER BY id DESC LIMIT 1",
                (file_hash,)).fetchone()
            if not row:
                return False
            c.execute(
                """UPDATE upload_log SET status='finalized', bill_uid=?,
                   bill_number=?, pdf_rel=COALESCE(?,pdf_rel), finalized_at=?
                   WHERE id=?""",
                (uid, bill_number or "", pdf_rel, _now(), row[0]))
            return True

    def upload_rows(self):
        with self.connect() as c:
            rows = c.execute(
                """SELECT id, hash, filename, scheme, uploaded_at, status,
                          bill_uid, bill_number, pdf_rel, finalized_at
                   FROM upload_log ORDER BY id""").fetchall()
        return [dict(r) for r in rows]

    def register_data(self):
        """Latest revision per bill (all, incl. deleted flag) + upload log.

        Patient dates (DOA/DOD) are read from the saved JSON; amounts come
        from the authoritative claims.total column.
        """
        with self.connect() as c:
            rows = c.execute(
                """SELECT id, at, scheme, bill, name, ip, ward, total, rev,
                          bill_date, deleted_at, pdf_path, pdf_rel, uid, data
                   FROM claims
                   WHERE id IN (SELECT MAX(id) FROM claims GROUP BY scheme, bill)
                   ORDER BY at, id""").fetchall()
        bills = []
        for r in rows:
            d = dict(r)
            data_raw = d.pop("data", None)
            p = {}
            try:
                p = (json.loads(data_raw or "{}").get("p") or {})
            except Exception:
                p = {}
            d["doa"] = p.get("doa") or ""
            d["dod"] = p.get("dod") or ""
            d["uid"] = d.get("uid") or f"{d['scheme']}:{d['bill']}"
            # Railway register extras, mirrored exactly from the UI
            # pharmMoney() cents maths (half-up discounts, one DRGU100).
            d["drgu100"] = 0.0
            d["pharm_disc"] = 10.0
            d["cons_disc"] = 10.0
            if d.get("scheme") == "Railway":
                try:
                    full = json.loads(data_raw or "{}")
                except Exception:
                    full = {}
                def _pct(v):
                    try:
                        x = float(v)
                    except (TypeError, ValueError):
                        return 10.0
                    return min(100.0, max(0.0, round(x * 100) / 100))
                items = (full.get("items") or []) + (full.get("ex") or [])
                import math as _math
                pc = sum(int(round(float(i.get("amt") or 0) * 100))
                         for i in items if "pharmacy" in str(i.get("dept") or "").lower())
                cc = sum(int(round(float(i.get("amt") or 0) * 100))
                         for i in items if "consumable" in str(i.get("dept") or "").lower())
                pp, cp = _pct(full.get("pharmDisc")), _pct(full.get("consDisc"))
                pd = int(_math.floor(pc * pp / 100 + 0.5))
                cd = int(_math.floor(cc * cp / 100 + 0.5))
                d["pharm_disc"], d["cons_disc"] = pp, cp
                d["drgu100"] = (pc + cc - pd - cd) / 100.0
            bills.append(d)
        return {"bills": bills, "uploads": self.upload_rows()}

    def stats(self):
        """Dashboard/Finance statistics from authoritative tables only."""
        reg = self.register_data()
        bills = reg["bills"]
        uploads = reg["uploads"]
        active = [b for b in bills if not b.get("deleted_at")]
        by_scheme = {}
        monthly = {}
        for b in active:
            sc = b["scheme"]
            s = by_scheme.setdefault(sc, {"count": 0, "amount": 0.0})
            s["count"] += 1
            s["amount"] = round(s["amount"] + float(b["total"] or 0), 2)
            month = str(b["at"] or "")[:7]
            if len(month) == 7:
                m = monthly.setdefault(month, {"month": month, "CGHS": 0,
                                                "Railway": 0, "CGHS_amt": 0.0,
                                                "Railway_amt": 0.0})
                m[sc] += 1
                m[sc + "_amt"] = round(m[sc + "_amt"] + float(b["total"] or 0), 2)
        recent = [{"scheme": b["scheme"], "bill": b["bill"], "name": b["name"],
                   "total": b["total"], "at": b["at"], "rev": b["rev"]}
                  for b in sorted(active, key=lambda x: x["id"], reverse=True)[:5]]
        return {
            "uploads": {"total": len(uploads),
                        "finalized": sum(1 for u in uploads if u["status"] == "finalized"),
                        "pending": sum(1 for u in uploads if u["status"] != "finalized")},
            "finalized_bills": {"total": len(active),
                                "cghs": by_scheme.get("CGHS", {"count": 0, "amount": 0.0}),
                                "railway": by_scheme.get("Railway", {"count": 0, "amount": 0.0})},
            "deleted_bills": len(bills) - len(active),
            "monthly": [monthly[k] for k in sorted(monthly)][-12:],
            "recent": recent,
        }

    def update_latest_pdf(self, scheme, bill, pdf_path, pdf_rel):
        """Point the newest revision of a bill at its archived PDF."""
        with self.connect() as c:
            c.execute(
                """UPDATE claims SET pdf_path=?, pdf_rel=?
                   WHERE id=(SELECT MAX(id) FROM claims WHERE scheme=? AND bill=?)""",
                (pdf_path or None, pdf_rel or None, scheme, bill))

    def restore_revision(self, claim_id):
        """Restore an earlier revision as a NEW latest revision.

        History rows are never rewritten, so a mistaken restore can itself
        be undone by restoring the then-current revision again.
        """
        with self.connect() as c:
            row = c.execute("SELECT * FROM claims WHERE id=?", (claim_id,)).fetchone()
        if not row:
            raise ValueError("revision not found")
        obj = {"scheme": row["scheme"], "bill": row["bill"], "name": row["name"],
               "ip": row["ip"], "ward": row["ward"], "total": row["total"],
               "data": json.loads(row["data"] or "{}")}
        return self.save_claim(
            obj, audit_action="claim-revision-restored",
            audit_detail={"sourceClaimId": int(claim_id), "sourceRev": row["rev"]})

    def delete_claim_to_recycle(self, scheme, bill, reason=""):
        """Soft-delete every revision of one bill (documents are kept)."""
        stamp = _now()
        with self.connect() as c:
            exists = c.execute("SELECT COUNT(*) FROM claims WHERE scheme=? AND bill=?",
                               (scheme, bill)).fetchone()[0]
            if not exists:
                raise ValueError("saved bill not found")
            cur = c.execute(
                """UPDATE claims SET deleted_at=COALESCE(deleted_at, ?),
                       deleted_reason=? WHERE scheme=? AND bill=?""",
                (stamp, str(reason or "")[:200], scheme, bill))
            count = cur.rowcount
        self.audit("claim-deleted", f"{scheme}/{bill}",
                   {"revisions": count, "deletedAt": stamp, "reason": str(reason or "")[:200]})
        self.log(f"claim moved to recycle bin scheme={scheme} bill={bill}")
        return {"scheme": scheme, "bill": bill, "revisions": count, "deletedAt": stamp}

    def restore_claim_from_recycle(self, scheme, bill):
        with self.connect() as c:
            exists = c.execute("SELECT COUNT(*) FROM claims WHERE scheme=? AND bill=?",
                               (scheme, bill)).fetchone()[0]
            if not exists:
                raise ValueError("saved bill not found")
            cur = c.execute(
                "UPDATE claims SET deleted_at=NULL, deleted_reason=NULL WHERE scheme=? AND bill=?",
                (scheme, bill))
            count = cur.rowcount
        self.audit("claim-restored", f"{scheme}/{bill}", {"revisions": count})
        self.log(f"claim restored from recycle bin scheme={scheme} bill={bill}")
        return {"scheme": scheme, "bill": bill, "revisions": count}

    def permanent_delete_claim(self, scheme, bill):
        """Owner-Admin-gated in the API layer. Removes claim rows only.

        Source PDFs in Documents/ are deliberately retained: deleting a
        bill record must never destroy its source document by accident.
        """
        with self.connect() as c:
            rows = c.execute(
                "SELECT rev, total FROM claims WHERE scheme=? AND bill=? ORDER BY rev",
                (scheme, bill)).fetchall()
            if not rows:
                raise ValueError("saved bill not found")
            c.execute("DELETE FROM claims WHERE scheme=? AND bill=?", (scheme, bill))
        detail = {"revisions": len(rows), "latestRev": rows[-1]["rev"],
                  "latestTotal": rows[-1]["total"], "documentsRetained": True}
        self.audit("claim-permanently-deleted", f"{scheme}/{bill}", detail)
        self.log(f"claim permanently deleted scheme={scheme} bill={bill}")
        return {"scheme": scheme, "bill": bill, **detail}

    # -- approved mappings (user-explicit only) ----------------------------
    @staticmethod
    def _mapping(con, display, code, kind, meta=None):
        meta = meta or {}
        normalized = " ".join(str(display).upper().split())
        con.execute(
            """INSERT INTO mappings(normalized, display, code, kind, at, uses,
                                    description, manual_rate, source, approved_by)
               VALUES(?,?,?,?,?,1,?,?,?,?) ON CONFLICT(normalized, code, kind)
               DO UPDATE SET uses=uses+1, at=excluded.at,
                             description=excluded.description,
                             manual_rate=excluded.manual_rate,
                             source=excluded.source,
                             approved_by=excluded.approved_by""",
            (normalized, str(display), code, kind, _now(),
             meta.get("description") or None,
             meta.get("manualRate") if meta.get("manualRate") is not None else None,
             meta.get("source") or None,
             meta.get("approvedBy") or OWNER_NAME))

    def remember_mapping(self, display, code, meta=None):
        """Remember a user-approved name->code mapping.

        A manual rate is stored as a clearly separate override
        (manual_rate); it never replaces or masquerades as an official
        workbook rate anywhere in search results or billing.
        """
        code = str(code).upper().strip()
        if not display or not code:
            raise ValueError("name and code are required")
        meta = dict(meta or {})
        if meta.get("manualRate") is not None:
            meta["manualRate"] = float(meta["manualRate"])
        with self.connect() as c:
            self._mapping(c, display, code, "user-approved", meta)
        self.audit("mapping-remembered", code,
                   {"name": str(display)[:80], "code": code,
                    "description": (meta.get("description") or "")[:160],
                    "manualRate": meta.get("manualRate"),
                    "source": meta.get("source") or "",
                    "approvedBy": meta.get("approvedBy") or OWNER_NAME})

    def list_mappings(self):
        with self.connect() as c:
            return [dict(r) for r in c.execute(
                """SELECT normalized, display, code, kind, at, uses,
                          description, manual_rate, source, approved_by
                   FROM mappings ORDER BY uses DESC""")]

    # -- official catalogue status & owner custom codes -------------------
    def official_catalogue(self):
        """Workbook catalogue from the data folder, cached by file stamp.

        Cached so ordinary searches/actions never re-read the three
        workbooks; the cache invalidates itself if a workbook file changes.
        """
        cat_dir = self.dirs["RateCatalogues"]
        sig_parts = []
        for name in ("Cghs_Rate_GENERAL_WARD.xlsx", "CGHS_SEMI_PRIVATE_WARD.xlsx",
                     "CGHS_PRIVATE_WARD.xlsx"):
            path = cat_dir / name
            try:
                st = path.stat()
                sig_parts.append((name, st.st_size, st.st_mtime_ns))
            except OSError:
                sig_parts.append((name, None, None))
        sig = tuple(sig_parts)
        if self._catalogue_cache is not None and sig == self._catalogue_sig:
            return self._catalogue_cache
        catalogue = merged_catalogue(cat_dir)
        self._catalogue_cache = catalogue
        self._catalogue_sig = sig
        return catalogue

    @staticmethod
    def _custom_to_dict(row):
        out = dict(row) if not isinstance(row, dict) else dict(row)
        out["rates"] = [out.get("general_rate"), out.get("semi_rate"), out.get("private_rate")]
        out["active"] = bool(out.get("active"))
        out["kind"] = "custom"
        return out

    def code_status(self, code):
        """Classify one code without inventing anything.

        official  -> present in the three ward workbooks (rates/text verbatim)
        custom    -> Owner Admin custom code (active flag included)
        missing   -> neither; rates stay None and must not be fabricated
        """
        code = str(code or "").strip().upper()
        if not code:
            return {"code": code, "classification": "missing", "official": False,
                    "custom": None, "description": None, "rates": [None, None, None],
                    "rateTexts": [None, None, None], "unlisted": False}
        official = self.official_catalogue().get(code)
        custom_row = self.get_custom_code(code)
        custom = self._custom_to_dict(custom_row) if custom_row else None
        if official:
            return {
                "code": code, "classification": "official", "official": True,
                "custom": custom, "description": official.get("desc"),
                "speciality": official.get("speciality"),
                "rates": official.get("rates"), "rateTexts": official.get("rateTexts"),
                "unlisted": bool(official.get("unlisted")),
                "sources": official.get("sources"), "sourceRows": official.get("sourceRows"),
                "needsVerification": any(r is None for r in official.get("rates") or []),
            }
        if custom:
            return {
                "code": code, "classification": "custom", "official": False,
                "custom": custom, "description": custom.get("description"),
                "rates": custom.get("rates"), "rateTexts": [None, None, None],
                "unlisted": False, "needsVerification": any(r is None for r in custom["rates"]),
            }
        return {"code": code, "classification": "missing", "official": False,
                "custom": None, "description": None, "rates": [None, None, None],
                "rateTexts": [None, None, None], "unlisted": False,
                "needsVerification": True}

    def check_codes(self, codes):
        seen, out = set(), []
        for code in codes or []:
            norm = str(code or "").strip().upper()
            if norm and norm not in seen:
                seen.add(norm)
                out.append(self.code_status(norm))
        return out

    def code_report(self):
        catalogue = self.official_catalogue()
        with self.connect() as c:
            total_custom = c.execute("SELECT COUNT(*) FROM custom_codes").fetchone()[0]
            active_custom = c.execute(
                "SELECT COUNT(*) FROM custom_codes WHERE active=1").fetchone()[0]
        return {
            "officialWorkbookCodes": len(catalogue),
            "officialUnlistedCodes": sum(1 for e in catalogue.values() if e.get("unlisted")),
            "officialTextRateCodes": sum(1 for e in catalogue.values() if any(e.get("rateTexts") or [])),
            "officialCodesNeedingVerification": sum(
                1 for e in catalogue.values() if any(r is None for r in e.get("rates") or [])),
            "customCodes": total_custom,
            "customActive": active_custom,
            "customInactive": total_custom - active_custom,
        }

    def get_custom_code(self, code):
        with self.connect() as c:
            row = c.execute("SELECT * FROM custom_codes WHERE code=?",
                            (str(code or "").strip().upper(),)).fetchone()
        return dict(row) if row else None

    def list_custom_codes(self, q="", active=None):
        like = self._like_pattern(q)
        clause = ""
        params = [like, like, like, like]
        if active is True:
            clause = " AND active=1"
        elif active is False:
            clause = " AND active=0"
        with self.connect() as c:
            rows = c.execute(
                f"""SELECT * FROM custom_codes
                    WHERE (lower(code) LIKE lower(?) ESCAPE '\\'
                           OR lower(description) LIKE lower(?) ESCAPE '\\'
                           OR lower(COALESCE(source,'')) LIKE lower(?) ESCAPE '\\'
                           OR lower(COALESCE(notes,'')) LIKE lower(?) ESCAPE '\\')
                    {clause} ORDER BY code""", params).fetchall()
        return [self._custom_to_dict(r) for r in rows]

    @staticmethod
    def _optional_rate(value, field):
        if value is None or value == "":
            return None
        if isinstance(value, bool):
            raise ValueError(f"{field} must be a number")
        try:
            rate = float(value)
        except (TypeError, ValueError):
            raise ValueError(f"{field} must be a number")
        if not math.isfinite(rate) or rate < 0:
            raise ValueError(f"{field} must be zero or greater")
        return rate

    def upsert_custom_code(self, obj):
        import re as _re
        code = str((obj or {}).get("code") or "").strip().upper()
        if not _re.match(r"^[A-Z0-9][A-Z0-9_-]{1,19}$", code):
            raise ValueError("custom code must be 2-20 letters/digits ( - _ allowed)")
        if code in self.official_catalogue():
            raise ValueError(f"{code} already exists in the official ward workbooks; "
                             "custom codes cannot replace official codes")
        description = str(obj.get("description") or "").strip()
        if not description:
            raise ValueError("custom code description is required")
        rates = [self._optional_rate(obj.get("generalRate", obj.get("general_rate")), "General rate"),
                 self._optional_rate(obj.get("semiRate", obj.get("semi_rate")), "Semi Private rate"),
                 self._optional_rate(obj.get("privateRate", obj.get("private_rate")), "Private rate")]
        effective = str(obj.get("effectiveDate") or obj.get("effective_date") or "").strip() or None
        if effective:
            try:
                datetime.strptime(effective, "%Y-%m-%d")
            except ValueError:
                raise ValueError("effective date must be YYYY-MM-DD")
        active = 1 if obj.get("active", True) else 0
        # Reject booleans-as-flags from JSON strings like "false".
        if isinstance(obj.get("active"), str):
            active = 0 if obj["active"].strip().lower() in ("0", "false", "no", "inactive") else 1
        now = _now()
        with self.connect() as c:
            existing = c.execute("SELECT created_at FROM custom_codes WHERE code=?", (code,)).fetchone()
            c.execute(
                """INSERT INTO custom_codes(code, description, general_rate, semi_rate, private_rate,
                       unit, source, effective_date, notes, active, created_at, updated_at)
                   VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
                   ON CONFLICT(code) DO UPDATE SET
                       description=excluded.description, general_rate=excluded.general_rate,
                       semi_rate=excluded.semi_rate, private_rate=excluded.private_rate,
                       unit=excluded.unit, source=excluded.source,
                       effective_date=excluded.effective_date, notes=excluded.notes,
                       active=excluded.active, updated_at=excluded.updated_at""",
                (code, description, rates[0], rates[1], rates[2],
                 str(obj.get("unit") or "").strip() or None,
                 str(obj.get("source") or "").strip() or None,
                 effective, str(obj.get("notes") or "").strip() or None,
                 active, existing["created_at"] if existing else now, now))
        self.audit("custom-code-saved", code, {"active": bool(active)})
        return self._custom_to_dict(self.get_custom_code(code))

    def set_custom_code_active(self, code, active):
        code = str(code or "").strip().upper()
        with self.connect() as c:
            cur = c.execute("UPDATE custom_codes SET active=?, updated_at=? WHERE code=?",
                            (1 if active else 0, _now(), code))
            if cur.rowcount == 0:
                raise ValueError("custom code not found")
        self.audit("custom-code-activated" if active else "custom-code-deactivated",
                   code, {"active": bool(active)})
        return self._custom_to_dict(self.get_custom_code(code))

    def delete_custom_code(self, code):
        """Hard-delete the catalogue entry. Saved bills keep their own
        rate/description snapshots, so history is never rewritten."""
        code = str(code or "").strip().upper()
        with self.connect() as c:
            cur = c.execute("DELETE FROM custom_codes WHERE code=?", (code,))
            if cur.rowcount == 0:
                raise ValueError("custom code not found")
        self.audit("custom-code-deleted", code, {})
        return {"code": code, "deleted": True}

    # -- documents ---------------------------------------------------------
    def store_document(self, pdf_bytes, bill, scheme, original_name=""):
        digest = hashlib.sha256(pdf_bytes).hexdigest()
        rel = f"Documents/{digest}.pdf"
        dest = self.data_dir / rel
        if not dest.exists():
            dest.write_bytes(pdf_bytes)
        with self.connect() as c:
            c.execute(
                """INSERT INTO documents(id,bill,scheme,original_name,pages,stored_rel,at,line_count)
                   VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING""",
                (digest, bill, scheme, original_name, None, rel, _now(), 0))
        self.audit("document-stored", digest[:12], {"pages_file": dest.stat().st_size})
        return digest

    def touch_document(self, doc_id, bill, scheme, original_name="", pages=None):
        with self.connect() as c:
            c.execute(
                """INSERT INTO documents(id,bill,scheme,original_name,pages,stored_rel,at,line_count)
                   VALUES(?,?,?,?,?,?,?,0) ON CONFLICT(id) DO UPDATE SET
                   bill=excluded.bill, scheme=excluded.scheme,
                   pages=COALESCE(excluded.pages, documents.pages)""",
                (doc_id, bill, scheme, original_name, pages, "", _now()))

    def set_document_lines(self, doc_id, count):
        with self.connect() as c:
            c.execute("UPDATE documents SET line_count=? WHERE id=?", (count, doc_id))

    def documents_for_bill(self, bill, scheme=None):
        with self.connect() as c:
            if scheme:
                rows = c.execute("SELECT * FROM documents WHERE bill=? AND scheme=? ORDER BY at DESC",
                                 (bill, scheme)).fetchall()
            else:
                rows = c.execute("SELECT * FROM documents WHERE bill=? ORDER BY at DESC", (bill,)).fetchall()
        return [dict(r) for r in rows]

    # -- backup / restore ---------------------------------------------------
    def create_backup(self, include_documents=True):
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S") + "-" + __import__("uuid").uuid4().hex[:6]
        name = f"govclaim-backup-{stamp}.zip"
        dest = self.dirs["Backups"] / name
        tmp_db = self.dirs["Cache/Temp"] / f"backup-tmp-{stamp}.db"
        # Consistent snapshot via the SQLite backup API (safe while running).
        # NOTE: sqlite3 connections must be closed explicitly - the
        # connection context manager does not close them, and Windows
        # refuses to unlink/replace files that are still open.
        src = sqlite3.connect(self.db_path)
        dst = sqlite3.connect(tmp_db)
        try:
            src.backup(dst)
        finally:
            dst.close()
            src.close()
        files = []
        entries = []  # (arcname, path)
        entries.append(("Database/govclaim.db", tmp_db))
        if self.config_path.exists():
            entries.append(("Configuration/settings.json", self.config_path))
        for xlsx in sorted(self.dirs["RateCatalogues"].glob("*.xlsx")):
            entries.append((f"RateCatalogues/{xlsx.name}", xlsx))
        if include_documents:
            for p in sorted(self.dirs["Documents"].glob("*.pdf")):
                entries.append((f"Documents/{p.name}", p))
            for p in sorted(self.dirs["RAG/Sources"].rglob("*")):
                if p.is_file():
                    entries.append((str(p.relative_to(self.data_dir)).replace("\\", "/"), p))
        with self.connect() as c:
            claims = c.execute("SELECT COUNT(*) FROM claims").fetchone()[0]
        manifest = {
            "app": APP_NAME, "kind": "GovClaim Studio backup",
            "schemaVersion": SCHEMA_VERSION, "createdAt": _now(),
            "claimsRows": claims, "includeDocuments": bool(include_documents),
            "files": [{"path": arc, "sha256": _sha256_file(p), "size": p.stat().st_size}
                      for arc, p in entries],
        }
        try:
            with zipfile.ZipFile(dest, "w", zipfile.ZIP_DEFLATED) as z:
                for arc, p in entries:
                    z.write(p, arc)
                z.writestr("manifest.json", json.dumps(manifest, indent=2))
        finally:
            tmp_db.unlink(missing_ok=True)
        self.audit("backup-created", name, {"claimsRows": claims})
        self.log(f"backup created {name} claimsRows={claims}")
        return {"name": name, "path": str(dest), "size": dest.stat().st_size,
                "sha256": _sha256_file(dest), "claimsRows": claims}

    def list_backups(self):
        out = []
        for p in sorted(self.dirs["Backups"].glob("*.zip"), key=lambda x: x.stat().st_mtime, reverse=True):
            out.append({"name": p.name, "size": p.stat().st_size,
                        "at": datetime.fromtimestamp(p.stat().st_mtime).isoformat(timespec="seconds")})
        return out

    def restore_backup(self, name, admin_token=None, password=None):
        # Destructive restore needs Owner Admin once a password exists
        # (ordinary backup creation stays one-click for convenience).
        if self.owner_status()["passwordSet"]:
            self.authorize_admin(admin_token=admin_token, password=password)
        # Only ever restore a ZIP that lives in our own Backups folder.
        zpath = (self.dirs["Backups"] / Path(name).name).resolve()
        if not str(zpath).startswith(str(self.dirs["Backups"].resolve())) or not zpath.exists():
            raise ValueError("backup not found in Backups folder")
        # Read and verify the whole archive first; only then touch live data.
        with zipfile.ZipFile(zpath) as z:
            bad = z.testzip()
            if bad:
                raise ValueError(f"backup archive is corrupt ({bad})")
            names = z.namelist()
            if "Database/govclaim.db" not in names or "manifest.json" not in names:
                raise ValueError("not a GovClaim Studio backup (manifest/database missing)")
            manifest = json.loads(z.read("manifest.json"))
            payload = {}
            for entry in manifest.get("files", []):
                arc = entry["path"]
                if arc not in names:
                    continue
                data = z.read(arc)
                if hashlib.sha256(data).hexdigest() != entry.get("sha256"):
                    raise ValueError(f"checksum mismatch for {arc}; restore aborted")
                payload[arc] = data
            for arc in names:  # documents/sources not covered by the manifest
                if (arc.startswith("Documents/") or arc.startswith("RAG/Sources/")) and arc not in payload:
                    payload[arc] = z.read(arc)
        if "Database/govclaim.db" not in payload:
            raise ValueError("backup manifest does not include the database; restore aborted")
        tmp = self.dirs["Cache/Temp"] / "restore-tmp.db"
        tmp.write_bytes(payload["Database/govclaim.db"])
        con = sqlite3.connect(tmp)
        try:
            ok = con.execute("PRAGMA integrity_check").fetchone()[0]
            schema_ok = con.execute(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='claims'").fetchone()[0]
            if ok != "ok" or not schema_ok:
                raise ValueError("database integrity/schema check failed; restore aborted")
        finally:
            con.close()
        # Safety net: a pre-restore backup before anything changes.
        self.create_backup(include_documents=True)
        previous = Path(str(self.db_path) + f".pre-restore-{int(time.time())}")
        if self.db_path.exists():
            shutil.copy2(self.db_path, previous)
        shutil.move(str(tmp), str(self.db_path))
        if "Configuration/settings.json" in payload:
            self.config_path.write_bytes(payload["Configuration/settings.json"])
        for arc, data in payload.items():
            if arc.startswith("Documents/") and arc.endswith(".pdf"):
                dest = self.dirs["Documents"] / Path(arc).name
                if not dest.exists():
                    dest.write_bytes(data)
            elif arc.startswith("RAG/Sources/"):
                dest = (self.data_dir / arc).resolve()
                if str(dest).startswith(str(self.data_dir.resolve())) and not dest.exists():
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    dest.write_bytes(data)
        self._catalogue_cache = None
        self._catalogue_sig = None
        self.init_db()
        self.audit("backup-restored", zpath.name, {"manifestCreatedAt": manifest.get("createdAt")})
        self.log(f"backup restored {zpath.name}")
        return {"restored": zpath.name, "manifest": manifest}

    # -- status ---------------------------------------------------------------
    def info(self):
        def size_of(folder):
            return sum(p.stat().st_size for p in folder.rglob("*") if p.is_file()) \
                if folder.exists() else 0
        with self.connect() as c:
            claims = c.execute("SELECT COUNT(*) FROM claims").fetchone()[0]
            revisions = c.execute(
                "SELECT COUNT(*) FROM (SELECT 1 FROM claims WHERE deleted_at IS NULL GROUP BY scheme, bill)").fetchone()[0]
            deleted_bills = c.execute(
                "SELECT COUNT(*) FROM (SELECT 1 FROM claims WHERE deleted_at IS NOT NULL GROUP BY scheme, bill)").fetchone()[0]
            meta = {r["k"]: r["v"] for r in c.execute("SELECT k, v FROM meta")}
        owner = self.owner_status()
        return {
            "app": APP_NAME, "schemaVersion": SCHEMA_VERSION,
            "ownerName": OWNER_NAME, "ownerPasswordSet": owner["passwordSet"],
            "migration": {"fromSchema": meta.get("migrated_from_schema"),
                          "at": meta.get("migrated_at")},
            "dataDir": str(self.data_dir),
            "paths": {k: str(v) for k, v in self.dirs.items()},
            "database": str(self.db_path),
            "databaseBytes": self.db_path.stat().st_size if self.db_path.exists() else 0,
            "ragIndex": str(self.rag_db_path),
            "ragIndexBytes": self.rag_db_path.stat().st_size if self.rag_db_path.exists() else 0,
            "claimsRows": claims, "distinctBills": revisions, "deletedBills": deleted_bills,
            "dataFolderBytes": size_of(self.data_dir),
            "rateCatalogues": sorted(p.name for p in self.dirs["RateCatalogues"].glob("*.xlsx")),
        }
