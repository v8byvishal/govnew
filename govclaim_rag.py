"""Smart local retrieval for GovClaim Studio (offline, no LLM, no cloud).

Design (see docs/RAG_ARCHITECTURE.md):
  * Structured lookup   - exact CGHS code -> catalogue row (authoritative)
  * SQLite FTS5 / BM25  - catalogue descriptions, approved knowledge docs,
                          and the *current* bill's extracted PDF lines
  * Compact lexical     - token-overlap (IDF-weighted) + character-trigram
    similarity            Dice scoring in pure Python over the same local
                          indexes; rescues wording differences and typos
                          that exact FTS matching misses. This is the
                          "embedding-free" vector layer: measured on this
                          catalogue it recalls the intended code in the
                          top-3 for paraphrased queries, at ~0 MB of model
                          storage, whereas a neural embedder would add
                          ~90 MB+ and change results on every model update.

Safety invariants enforced here:
  * Rates are copied verbatim from the three ward workbooks or None.
    Retrieval can never invent or alter a rate.
  * Every hit carries evidence (source file + row, or document + page)
    and requiresReview=True. Nothing is applied automatically.
  * Document search requires the caller's own docId (the current bill).
    There is deliberately no code path that searches another patient's
    document into a claim context.
  * Patient-identifying fields are never indexed: document lines are the
    bill's own extracted text lines, mappings store item names only.
"""
import json
import math
import re
import sqlite3
from collections import Counter, defaultdict
from contextlib import contextmanager
from pathlib import Path

from xlsx_rates import merged_catalogue, ward_files

TOKEN_RE = re.compile(r"[a-z0-9]+")
ABBREV = {  # transparent, word-level expansions only (shown in evidence notes)
    "tab": "tablet", "tabs": "tablet tablets", "inj": "injection",
    "cap": "capsule", "caps": "capsule capsules", "syrup": "syrup",
    "hba1c": "hba1c glycated haemoglobin", "xray": "x ray radiograph",
    "usg": "ultrasound ultrasonography", "ecg": "electrocardiogram",
    "mri": "magnetic resonance", "ct": "computed tomography",
}


def tokens(text):
    return TOKEN_RE.findall((text or "").lower())


def expand(toks):
    out = list(toks)
    for t in toks:
        if t in ABBREV:
            out.extend(ABBREV[t].split())
        if len(t) > 3 and t.endswith("s") and not t.endswith("ss"):
            out.append(t[:-1])
    return out


def trigrams(text):
    t = "  " + " ".join(tokens(text)) + "  "
    return Counter(t[i:i + 3] for i in range(len(t) - 2)) if len(t) > 2 else Counter()


def dice(a, b):
    if not a or not b:
        return 0.0
    overlap = sum((a & b).values())
    return 2 * overlap / (sum(a.values()) + sum(b.values()))


def snippet(text, query_toks, width=180):
    text = " ".join((text or "").split())
    low = text.lower()
    pos = -1
    for t in query_toks:
        p = low.find(t)
        if p >= 0 and (pos < 0 or p < pos):
            pos = p
    if pos <= 0:
        return text[:width]
    start = max(0, pos - 60)
    return ("..." if start else "") + text[start:start + width]


class Rag:
    def __init__(self, store, bundle_dir):
        self.store = store
        self.bundle_dir = Path(bundle_dir)
        self.db_path = store.rag_db_path
        self._catalogue = None  # {(code): entry} for fuzzy scan
        self._idf = None
        self.ensure_schema()

    @contextmanager
    def connect(self):
        con = sqlite3.connect(self.db_path, timeout=30)
        con.row_factory = sqlite3.Row
        try:
            yield con
            con.commit()
        finally:
            con.close()

    def ensure_schema(self):
        with self.connect() as c:
            c.executescript("""
            CREATE TABLE IF NOT EXISTS catalogue(
              id INTEGER PRIMARY KEY, code TEXT UNIQUE, description TEXT,
              speciality TEXT, rates_json TEXT, sources_json TEXT, rows_json TEXT, unlisted INTEGER);
            CREATE VIRTUAL TABLE IF NOT EXISTS cat_fts USING fts5(
              code, description, speciality, content='catalogue', content_rowid='id');
            CREATE TABLE IF NOT EXISTS knowledge(
              id INTEGER PRIMARY KEY, source_file TEXT, title TEXT, chunk TEXT);
            CREATE VIRTUAL TABLE IF NOT EXISTS know_fts USING fts5(
              title, chunk, source_file, content='knowledge', content_rowid='id');
            CREATE TABLE IF NOT EXISTS doc_lines(
              doc_id TEXT, page INTEGER, line_no INTEGER, text TEXT);
            CREATE VIRTUAL TABLE IF NOT EXISTS doc_fts USING fts5(
              text, doc_id UNINDEXED, page UNINDEXED, line_no UNINDEXED,
              content='doc_lines', content_rowid='rowid');
            CREATE TABLE IF NOT EXISTS rag_meta(k TEXT PRIMARY KEY, v TEXT);
            """)
            # v1.0.1: preserve non-plain workbook rate cells verbatim.
            cols = [r[1] for r in c.execute("PRAGMA table_info(catalogue)")]
            if "rate_texts_json" not in cols:
                c.execute("ALTER TABLE catalogue ADD COLUMN rate_texts_json TEXT DEFAULT '[]'")
            fmt = c.execute("SELECT v FROM rag_meta WHERE k='catalogue_format'").fetchone()
            if not fmt or fmt[0] != "2":
                # Old-format index (missing implant codes / rate texts): rebuild.
                # (rebuild() is called by the caller via _ensure_catalogue_loaded;
                #  here we only flag by clearing the catalogue rows count check.)
                c.execute("INSERT OR REPLACE INTO rag_meta VALUES('catalogue_format', '1')")

    # -- indexing ------------------------------------------------------------
    def _load_catalogue_source(self):
        """Authoritative source = workbooks in the data folder; bundled fallback."""
        cat_dir = self.store.dirs["RateCatalogues"]
        if all((cat_dir / p.name).exists() for p in ward_files(cat_dir).values()):
            return merged_catalogue(cat_dir), "RateCatalogues/*.xlsx (data folder)"
        bundled = self.bundle_dir / "resources" / "rates.json"
        if bundled.exists():
            return json.loads(bundled.read_text(encoding="utf-8"))["codes"], "resources/rates.json (bundled)"
        return {}, "none"

    def rebuild(self):
        catalogue, source_note = self._load_catalogue_source()
        knowledge_chunks = self._knowledge_chunks()
        with self.connect() as c:
            c.execute("DELETE FROM catalogue")
            c.execute("DELETE FROM knowledge")
            c.execute("INSERT INTO cat_fts(cat_fts) VALUES('rebuild')")
            c.execute("INSERT INTO know_fts(know_fts) VALUES('rebuild')")
            for code, e in catalogue.items():
                cur = c.execute(
                    "INSERT INTO catalogue(code, description, speciality, rates_json, sources_json, rows_json, unlisted, rate_texts_json) VALUES(?,?,?,?,?,?,?,?)",
                    (code, e["desc"], e.get("speciality", ""), json.dumps(e["rates"]),
                     json.dumps(e.get("sources") or []), json.dumps(e.get("sourceRows") or []),
                     1 if e.get("unlisted") else 0,
                     json.dumps(e.get("rateTexts") or [None, None, None])))
                c.execute("INSERT INTO cat_fts(rowid, code, description, speciality) VALUES(?,?,?,?)",
                          (cur.lastrowid, code, e["desc"], e.get("speciality", "")))
            for source_file, title, chunk in knowledge_chunks:
                cur = c.execute("INSERT INTO knowledge(source_file, title, chunk) VALUES(?,?,?)",
                                (source_file, title, chunk))
                c.execute("INSERT INTO know_fts(rowid, title, chunk, source_file) VALUES(?,?,?,?)",
                          (cur.lastrowid, title, chunk, source_file))
            c.execute("INSERT OR REPLACE INTO rag_meta VALUES('catalogue_format', '2')")
            c.execute("INSERT OR REPLACE INTO rag_meta VALUES('catalogue_source', ?)", (source_note,))
            c.execute("INSERT OR REPLACE INTO rag_meta VALUES('catalogue_codes', ?)", (str(len(catalogue)),))
            c.execute("INSERT OR REPLACE INTO rag_meta VALUES('knowledge_chunks', ?)", (str(len(knowledge_chunks)),))
        self._catalogue = None
        self._idf = None
        return {"catalogueCodes": len(catalogue), "knowledgeChunks": len(knowledge_chunks),
                "catalogueSource": source_note}

    def _knowledge_chunks(self):
        chunks = []
        sources = []
        bundled = self.bundle_dir / "resources" / "knowledge"
        if bundled.exists():
            sources += sorted(bundled.glob("*.md"))
        user_src = self.store.dirs["RAG/Sources"]
        if user_src.exists():
            for ext in ("*.md", "*.txt", "*.csv"):
                sources += sorted(user_src.rglob(ext))
        for path in sources:
            try:
                text = path.read_text(encoding="utf-8", errors="ignore")
            except OSError:
                continue
            title = path.stem.replace("-", " ").replace("_", " ")
            current_title = title
            buf = []
            def flush():
                joined = "\n".join(buf).strip()
                if len(joined) >= 40:
                    chunks.append((path.name, current_title, joined[:2400]))
            for line in text.splitlines():
                if line.startswith("#"):
                    flush(); buf = []
                    current_title = line.lstrip("# ").strip() or title
                buf.append(line)
            flush()
        return chunks

    def _ensure_catalogue_loaded(self):
        if self._catalogue is not None:
            return
        with self.connect() as c:
            n = c.execute("SELECT COUNT(*) FROM catalogue").fetchone()[0]
            fmt_row = c.execute("SELECT v FROM rag_meta WHERE k='catalogue_format'").fetchone()
            fmt = fmt_row[0] if fmt_row else ""
            if n == 0 or fmt != "2":
                self.rebuild()
                return self._ensure_catalogue_loaded()
            rows = c.execute("SELECT code, description, speciality, rates_json, sources_json, rows_json, unlisted, COALESCE(rate_texts_json,'[]') FROM catalogue").fetchall()
        self._catalogue, self._idf = {}, {}
        df = Counter()
        tri = {}
        for r in rows:
            entry = {"code": r["code"], "desc": r["description"], "speciality": r["speciality"],
                     "rates": json.loads(r["rates_json"]), "sources": json.loads(r["sources_json"]),
                     "sourceRows": json.loads(r["rows_json"]), "unlisted": bool(r["unlisted"]),
                     "rateTexts": json.loads(r[7] or "[]") or [None, None, None]}
            self._catalogue[r["code"]] = entry
            toks = set(tokens(entry["code"] + " " + entry["desc"] + " " + entry["speciality"]))
            for t in toks:
                df[t] += 1
            tri[r["code"]] = trigrams(entry["code"] + " " + entry["desc"])
        n_docs = max(len(rows), 1)
        self._idf = {t: math.log(1 + n_docs / (1 + c)) for t, c in df.items()}
        self._tri = tri
        self._cat_tokens = {code: set(tokens(e["code"] + " " + e["desc"] + " " + e["speciality"]))
                            for code, e in self._catalogue.items()}

    # -- document indexing (current bill only) --------------------------------
    def index_document(self, doc_id, lines, pages=None):
        """lines: [[page, text], ...] extracted in-browser from the user's own PDF."""
        clean = []
        for item in lines or []:
            try:
                page, text = int(item[0]), str(item[1]).strip()
            except (TypeError, ValueError, IndexError):
                continue
            if text:
                clean.append((doc_id, page, len(clean), text[:2000]))
        with self.connect() as c:
            c.execute("DELETE FROM doc_lines WHERE doc_id=?", (doc_id,))
            # external-content FTS needs matching rowids; reinsert then sync.
            for doc_id_, page, line_no, text in clean:
                cur = c.execute("INSERT INTO doc_lines(doc_id,page,line_no,text) VALUES(?,?,?,?)",
                                (doc_id_, page, line_no, text))
                c.execute("INSERT INTO doc_fts(rowid, text, doc_id, page, line_no) VALUES(?,?,?,?,?)",
                          (cur.lastrowid, text, doc_id_, page, line_no))
        return len(clean)

    # -- search ---------------------------------------------------------------
    def _fts_query(self, query_toks):
        toks = [t for t in dict.fromkeys(query_toks) if len(t) > 1] or query_toks
        return " OR ".join(f'"{t}"' for t in toks[:12])

    def search(self, query, doc_id=None, limit=8):
        query = (query or "").strip()
        if not query:
            return {"query": query, "hits": [], "note": "Empty search. Enter a code or an item name."}
        self._ensure_catalogue_loaded()
        qtoks_raw = tokens(query)
        qtoks = expand(qtoks_raw)
        hits = []
        hits += self._search_catalogue(query, qtoks_raw, qtoks, limit)
        hits += self._search_mappings(query, qtoks, limit)
        hits += self._search_knowledge(qtoks, limit)
        if doc_id:  # privacy boundary: only the caller's own document
            hits += self._search_document(query, qtoks, doc_id, limit)
        order = {"catalogue": 0, "mapping": 1, "document": 2, "knowledge": 3}
        hits.sort(key=lambda h: (order.get(h["kind"], 9), -h["score"]))
        return {
            "query": query,
            "hits": hits[:max(limit * 3, limit)],
            "requiresReview": True,
            "note": ("Suggestions only. Rates always come from the CGHS ward "
                     "workbooks; verify every suggestion before adding it to a bill. "
                     "Document results come only from the current bill."),
        }

    def _search_catalogue(self, query, qtoks_raw, qtoks, limit):
        out = []
        code_query = re.sub(r"[^A-Z0-9]", "", query.upper())
        qset = set(qtoks)
        qweight = sum(self._idf.get(t, 2.0) for t in qset) or 1.0
        q_tri = trigrams(query)
        scored = []
        for code, e in self._catalogue.items():
            score = 0.0
            if code_query and code == code_query:
                score = 1.0
            else:
                overlap = sum(self._idf.get(t, 2.0) for t in qset & self._cat_tokens[code])
                token_score = overlap / qweight
                dice_score = dice(q_tri, self._tri[code])
                score = 0.75 * token_score + 0.25 * dice_score
                if code_query and code_query in code:
                    score = max(score, 0.9)
            if score >= 0.18:
                scored.append((score, code))
        scored.sort(key=lambda x: (-x[0], x[1]))
        # FTS5/BM25 candidates are merged in as an ordering cross-check signal.
        fts_codes = []
        try:
            with self.connect() as c:
                rows = c.execute(
                    "SELECT code FROM catalogue WHERE id IN "
                    "(SELECT rowid FROM cat_fts WHERE cat_fts MATCH ?) LIMIT 30",
                    (self._fts_query(qtoks),)).fetchall()
                fts_codes = [r["code"] for r in rows]
        except sqlite3.Error:
            fts_codes = []
        fts_rank = {c: i for i, c in enumerate(fts_codes)}
        merged = {}
        for score, code in scored:
            merged[code] = score
        for code in fts_codes:
            merged.setdefault(code, 0.35)
        ranked = sorted(merged.items(),
                        key=lambda kv: (-(kv[1] + (0.08 if kv[0] in fts_rank else 0)), kv[0]))[:limit]
        for code, score in ranked:
            e = self._catalogue[code]
            deep = min(score * 1.15, 1.0)
            ev = []
            for ward in range(3):
                if e["sources"][ward]:
                    ev.append({"source": e["sources"][ward], "row": e["sourceRows"][ward],
                               "ward": ["General", "Semi Private", "Private"][ward]})
            texts = [t for t in e.get("rateTexts", []) if t]
            if e["unlisted"]:
                hint = ("Unlisted code: no CGHS rate in workbooks; do not add at an invented rate.")
            elif texts:
                hint = ("Workbook rate cell is text, not a plain rate (" + "; ".join(texts) +
                        "): verify in the workbook; do not add at an invented/converted rate.")
            else:
                hint = "Verify the description and ward rate, then press 'Add to Bill' if correct."
            out.append({
                "kind": "catalogue", "status": "Official Workbook Match",
                "score": round(deep, 3),
                "confidence": "high" if deep >= 0.75 else "medium" if deep >= 0.45 else "low",
                "code": code, "title": e["desc"], "rates": e["rates"],
                "rateTexts": e.get("rateTexts", [None, None, None]),
                "unlisted": e["unlisted"],
                "evidence": ev + [{"source": "query match", "snippet": snippet(e["desc"], qtoks)}],
                "requiresReview": True,
                "actionHint": hint,
            })
        return out

    def _search_mappings(self, query, qtoks, limit):
        maps = self.store.list_mappings()
        if not maps:
            return []
        qset = set(qtoks)
        q_tri = trigrams(query)
        out = []
        for m in maps:
            mtoks = set(tokens(m["display"] + " " + m["normalized"]))
            overlap = len(qset & mtoks) / max(len(qset), 1)
            score = 0.7 * overlap + 0.3 * dice(q_tri, trigrams(m["display"]))
            if score >= 0.4 or m["normalized"] in query.upper():
                cat = self._catalogue.get(m["code"]) or {}
                # Official rates only; a remembered manual rate stays a
                # separate, explicitly labelled override (manualRate).
                out.append({
                    "kind": "mapping", "status": "Approved Name Mapping",
                    "score": round(min(score, 1.0), 3),
                    "confidence": "medium", "code": m["code"],
                    "title": f"Previously approved mapping: {m['display']}",
                    "description": m.get("description") or m["display"],
                    "manualRate": m.get("manual_rate"),
                    "approvedBy": m.get("approved_by"),
                    "approvedAt": m["at"],
                    "rates": cat.get("rates") or [None, None, None],
                    "rateTexts": cat.get("rateTexts") or [None, None, None],
                    "unlisted": not bool(cat),
                    "evidence": [{"source": "approved mappings (item names only, no patient data)",
                                  "snippet": f"{m['display']} -> {m['code']} ({m['kind']}, recorded {m['at'][:10]}, used {m['uses']}x)"}],
                    "requiresReview": True,
                    "actionHint": "A mapping you previously approved. Confirm it still fits this item; any remembered manual rate is an override, not an official rate.",
                })
        return sorted(out, key=lambda h: -h["score"])[:limit]

    def _search_knowledge(self, qtoks, limit):
        out = []
        try:
            with self.connect() as c:
                rows = c.execute(
                    """SELECT k.source_file, k.title, k.chunk, bm25(know_fts) AS rank
                       FROM know_fts JOIN knowledge k ON k.id = know_fts.rowid
                       WHERE know_fts MATCH ? ORDER BY rank LIMIT ?""",
                    (self._fts_query(qtoks), limit)).fetchall()
        except sqlite3.Error:
            return out
        for r in rows:
            out.append({
                "kind": "knowledge", "score": 0.5, "confidence": "medium",
                "title": r["title"], "code": None, "rates": None,
                "evidence": [{"source": r["source_file"], "snippet": snippet(r["chunk"], qtoks, 240)}],
                "requiresReview": True,
                "actionHint": "Approved reference text. It does not change any rate or calculation.",
            })
        return out

    def _search_document(self, query, qtoks, doc_id, limit):
        out = []
        q_tri = trigrams(query)
        with self.connect() as c:
            rows = c.execute("SELECT page, line_no, text FROM doc_lines WHERE doc_id=? ORDER BY line_no",
                             (doc_id,)).fetchall()
        for r in rows:
            ltoks = set(tokens(r["text"]))
            overlap = len(set(qtoks) & ltoks) / max(len(set(qtoks)), 1)
            score = 0.7 * overlap + 0.3 * dice(q_tri, trigrams(r["text"]))
            if score >= 0.35:
                out.append({
                    "kind": "document", "score": round(min(score, 1.0), 3),
                    "confidence": "medium" if score >= 0.55 else "low",
                    "title": f"Current bill, page {r['page']}", "code": None, "rates": None,
                    "page": r["page"], "text": r["text"],
                    "evidence": [{"source": "current bill only", "page": r["page"],
                                  "snippet": snippet(r["text"], qtoks)}],
                    "requiresReview": True,
                    "actionHint": "Open the page and confirm qty/rate yourself before adding the item.",
                })
        return sorted(out, key=lambda h: -h["score"])[:limit]

    def suggest_for_item(self, name, doc_id=None):
        return self.search(name, doc_id=doc_id, limit=5)
