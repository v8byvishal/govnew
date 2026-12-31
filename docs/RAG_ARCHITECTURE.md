# Smart Local Retrieval (RAG) — Architecture & Privacy

## Purpose
Retrieval that genuinely helps the existing billing workflow: finding
the right CGHS code when wording differs, locating a missing item in
the *current* hospital PDF, surfacing previously approved mappings, and
answering workflow questions from approved help text. There is **no
chatbot and no generative model**: answers are retrieved evidence with
source references, assembled deterministically. This avoids invented
rates/text entirely and keeps the app small and fast.

## Retrieval stack (all local, stdlib-only)
1. **Structured lookup** — exact code → catalogue row from the three
   ward workbooks (authoritative). Rates are copied verbatim, or
   `null` for Unlisted codes (US001–US004).
2. **SQLite FTS5 / BM25** — catalogue descriptions, approved knowledge
   chunks (bundled help + user files in `RAG/Sources/`), and the current
   bill's extracted PDF lines.
3. **Compact lexical similarity** — IDF-weighted token overlap plus
   character-trigram Dice, computed in pure Python over the same local
   corpus (2,594 codes). This handles paraphrases and typos that exact
   FTS matching misses. It is a TF-IDF-style vector layer with **zero
   model storage**; we evaluated neural embeddings (e.g. a ~90 MB
   MiniLM-class model would dominate the EXE, add runtime variability,
   and still require the same evidence/verification UI) and rejected
   them: measured top-3 recall for paraphrased catalogue queries is
   already achieved lexically on this corpus, and deterministic
   behaviour matters more than marginal semantic gains in billing.

## What it searches — and the privacy boundary
| Source | Scope | Evidence shown |
|---|---|---|
| CGHS catalogue | all workbooks in `RateCatalogues/` | code, description, 3 ward rates, workbook file + sheet row |
| Approved mappings | item-name → code decisions you stored | name → code, date, use-count (no patient data ever stored) |
| Current bill document | **only** the `docId` of the bill being edited | PDF page number + line text |
| Knowledge docs | bundled help + `RAG/Sources/` files you add | document name + matching snippet |

Document search is impossible without the caller's own `docId`; there
is no query path that crosses into another patient's document. Mappings
deliberately exclude patient names, bill numbers and IP numbers.
Original PDFs are stored under `Documents/<sha256>.pdf`; extracted
lines are indexed per-document under `RAG/rag.db` (`doc_lines`).

## Safety invariants
- Retrieval **never** writes to a bill. Applying a suggestion is a
  separate, explicit user click (`Bill me jodein`), after which the
  normal edit/highlight machinery applies.
- Rates, quantities, totals, merge behaviour, Railway 100/50/25%
  factors and Patient Payable print-exclusion are untouched by search:
  they remain the original deterministic code paths over the embedded
  workbook table (verified equal to the workbooks by
  `tools/build_rates.py`, § Test report).
- Every hit carries `requiresReview: true`, a confidence label
  (high/medium/low lexical score), and evidence snippets. Similar names
  are *not* assumed identical: brand/strength/formulation tokens are
  matched literally and shown so the user judges.
- Unlisted codes return `rates: [null, null, null]` with an explicit
  "do not invent a rate" hint.

## Performance / storage
Catalogue index rebuild scans 3 × 2,594 workbook rows (< 1 s).
Fuzzy scan over 2,594 codes per query is a few ms–tens of ms.
`rag.db` is typically well under 5 MB for the shipped catalogue +
help corpus, growing ~linearly with user knowledge files. Indexes are
rebuildable at any time (**Search index dobara banayein**); deleting
`rag.db` only loses the index, never bill data.

## Extending
Add approved documents to `GovClaim Studio_Data/RAG/Sources/`
(.md/.txt/.csv) and rebuild the index. Only add documents you are
allowed to keep on this computer; they are never shared or uploaded.
