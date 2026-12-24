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
import hashlib
import json
import shutil
import sqlite3
import time
import zipfile
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path

APP_NAME = "GovClaim Studio"
DATA_DIR_NAME = "GovClaim Studio_Data"
SCHEMA_VERSION = 2

SUBDIRS = ["Database", "RateCatalogues", "Documents", "Backups", "RAG",
           "RAG/Sources", "Logs", "Configuration"]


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
        self.ensure_layout()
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
                "Configuration/  exported settings copy\n",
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
    @contextmanager
    def connect(self, path=None):
        con = sqlite3.connect(path or self.db_path, timeout=30)
        con.row_factory = sqlite3.Row
        try:
            yield con
            con.commit()
        finally:
            con.close()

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
        with self.connect() as c:
            c.execute("CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT)")
            # v1-compatible tables (identical columns to the original app.py)
            c.execute("CREATE TABLE IF NOT EXISTS claims(id INTEGER PRIMARY KEY, at, scheme, bill, name, ip, ward, total, rev, data)")
            c.execute("CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY, data)")
            # v2 additions (additive only)
            c.execute("CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, at, action, ref, detail)")
            c.execute("""CREATE TABLE IF NOT EXISTS mappings(
                id INTEGER PRIMARY KEY, normalized TEXT, display TEXT, code TEXT,
                kind TEXT, at TEXT, uses INTEGER DEFAULT 1,
                UNIQUE(normalized, code, kind))""")
            c.execute("""CREATE TABLE IF NOT EXISTS documents(
                id TEXT PRIMARY KEY, bill TEXT, scheme TEXT, original_name TEXT,
                pages INTEGER, stored_rel TEXT, at TEXT, line_count INTEGER)""")
            c.execute("CREATE INDEX IF NOT EXISTS idx_claims_bill ON claims(scheme, bill)")
            c.execute("CREATE INDEX IF NOT EXISTS idx_documents_bill ON documents(bill, scheme)")
            c.execute("INSERT OR REPLACE INTO meta(k, v) VALUES('schema_version', ?)",
                      (str(SCHEMA_VERSION),))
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

    def put_settings(self, obj):
        with self.connect() as c:
            c.execute("INSERT OR REPLACE INTO settings VALUES(1, ?)",
                      (json.dumps(obj, ensure_ascii=False),))
        self.export_settings_copy()

    def export_settings_copy(self):
        try:
            with self.connect() as c:
                row = c.execute("SELECT data FROM settings WHERE id=1").fetchone()
            self.config_path.write_text(row["data"] if row else "{}", encoding="utf-8")
        except Exception:
            pass

    # -- claims (original behaviour, revision history preserved) ---------- 
    def list_claims(self, q=""):
        like = "%" + (q or "") + "%"
        with self.connect() as c:
            rows = c.execute(
                """SELECT id, at, scheme, bill, name, ip, ward, total, rev FROM claims
                   WHERE id IN (SELECT MAX(id) FROM claims GROUP BY scheme, bill)
                   AND (bill LIKE ? OR name LIKE ? OR ip LIKE ?)
                   ORDER BY id DESC LIMIT 50""", (like, like, like)).fetchall()
        return [dict(r) for r in rows]

    def get_claim(self, claim_id):
        with self.connect() as c:
            row = c.execute("SELECT * FROM claims WHERE id=?", (claim_id,)).fetchone()
        if not row:
            return None
        out = dict(row)
        out["data"] = json.loads(row["data"])
        return out

    def claim_revisions(self, scheme, bill):
        with self.connect() as c:
            rows = c.execute(
                "SELECT id, at, rev, total FROM claims WHERE scheme=? AND bill=? ORDER BY rev",
                (scheme, bill)).fetchall()
        return [dict(r) for r in rows]

    def save_claim(self, obj):
        """Insert a new revision (never overwrites). Returns revision number.

        Also harvests *code corrections only* (old auto code -> user code)
        into approved mappings. Item names and patient identifiers are not
        copied into mappings.
        """
        data = obj["data"]
        with self.connect() as c:
            rev = c.execute("SELECT COUNT(*) FROM claims WHERE scheme=? AND bill=?",
                            (obj["scheme"], obj["bill"])).fetchone()[0] + 1
            c.execute(
                "INSERT INTO claims(at,scheme,bill,name,ip,ward,total,rev,data) VALUES(?,?,?,?,?,?,?,?,?)",
                (_now(), obj["scheme"], obj["bill"], obj.get("name"), obj.get("ip"),
                 obj["ward"], obj["total"], rev,
                 json.dumps(data, ensure_ascii=False)))
            for row in data.get("rows", []):
                old = row.get("old") or {}
                if old.get("code") and row.get("code") and old["code"] != row["code"]:
                    self._mapping(c, f"code {old['code'].upper()} corrected",
                                  row["code"].upper(), "code-correction")
        self.audit("claim-saved", f"{obj['scheme']}/{obj['bill']}", {"rev": rev})
        self.log(f"claim saved scheme={obj['scheme']} rev={rev}")
        return rev

    # -- approved mappings (user-explicit only) ----------------------------
    @staticmethod
    def _mapping(con, display, code, kind):
        normalized = " ".join(str(display).upper().split())
        con.execute(
            """INSERT INTO mappings(normalized, display, code, kind, at, uses)
               VALUES(?,?,?,?,?,1) ON CONFLICT(normalized, code, kind)
               DO UPDATE SET uses=uses+1, at=excluded.at""",
            (normalized, str(display), code, kind, _now()))

    def remember_mapping(self, display, code):
        code = str(code).upper().strip()
        if not display or not code:
            raise ValueError("name and code are required")
        with self.connect() as c:
            self._mapping(c, display, code, "user-approved")
        self.audit("mapping-remembered", code, {"name": str(display)[:80]})

    def list_mappings(self):
        with self.connect() as c:
            return [dict(r) for r in c.execute(
                "SELECT normalized, display, code, kind, at, uses FROM mappings ORDER BY uses DESC")]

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
        tmp_db = self.dirs["Database"] / f".backup-tmp-{stamp}.db"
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
        with zipfile.ZipFile(dest, "w", zipfile.ZIP_DEFLATED) as z:
            for arc, p in entries:
                z.write(p, arc)
            z.writestr("manifest.json", json.dumps(manifest, indent=2))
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

    def restore_backup(self, name):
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
        tmp = self.dirs["Database"] / ".restore-tmp.db"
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
                "SELECT COUNT(*) FROM (SELECT 1 FROM claims GROUP BY scheme, bill)").fetchone()[0]
        return {
            "app": APP_NAME, "schemaVersion": SCHEMA_VERSION,
            "dataDir": str(self.data_dir),
            "paths": {k: str(v) for k, v in self.dirs.items()},
            "database": str(self.db_path),
            "databaseBytes": self.db_path.stat().st_size if self.db_path.exists() else 0,
            "ragIndex": str(self.rag_db_path),
            "ragIndexBytes": self.rag_db_path.stat().st_size if self.rag_db_path.exists() else 0,
            "claimsRows": claims, "distinctBills": revisions,
            "dataFolderBytes": size_of(self.data_dir),
            "rateCatalogues": sorted(p.name for p in self.dirs["RateCatalogues"].glob("*.xlsx")),
        }
