# Rodic Project Document Assistant (Cited RAG Chatbot)

Full-stack RAG assistant for highway construction project documents (**NH-48 Six-Laning Corridor**), built with **Vite + React**, **Node.js + Express**, **PostgreSQL (`pgvector` + `tsvector`)**, and **Google Gemini (`@google/genai`)**.

Implements **all 9 core requirements**, **all 4 Rodic variants (A, B, C, D)**, and **all stretch features**.

---

## 1. Quick Start (One-Command Boot)

### Prerequisites
- Docker & Docker Compose
- A Google Gemini API key (`GEMINI_API_KEY`)

### Setup & Run
1. Create `.env` from the example and plug in your Gemini API key:
   ```bash
   cp .env.example .env
   # Edit .env and set GEMINI_API_KEY=your_actual_key
   ```
2. Start PostgreSQL (`pgvector`), Express backend (auto-seeds & indexes all 25 sample PDFs), and Vite React frontend:
   ```bash
   docker compose up --build
   ```
3. Open the app:
   - **Frontend UI:** `http://localhost:3000`
   - **Backend Health:** `http://localhost:4000/api/health`

> **Note:** Even if `GEMINI_API_KEY` is left blank on first boot, `docker compose up` succeeds and indexes all 25 PDFs with text, OCR, tables, clauses, and `tsvector` keyword search. Once `GEMINI_API_KEY` is set, click **Sync Gemini Embeddings** in the Documents tab (or restart with the key in `.env`) to backfill `pgvector` embeddings.

### Demo Accounts (Password for all: `password123`)
| Role | Email | Package Visibility |
|---|---|---|
| **Admin** | `admin@rodic.in` | All packages + Upload / Replace / Telemetry / Feedback |
| **Engineer (PKG-1)** | `eng.pkg1@rodic.in` | `all` + `PKG-1` only (never sees `PKG-2` or `PKG-3`) |
| **Engineer (PKG-2)** | `eng.pkg2@rodic.in` | `all` + `PKG-2` only |
| **Head Office** | `headoffice@rodic.in` | All packages (`PKG-1`, `PKG-2`, `PKG-3`, `all`) |

---

## 2. LLM & Stack Choices

- **Chat / Reasoning Model:** `gemini-3.5-flash-lite` (configured via `GEMINI_CHAT_MODEL` in `.env`)
- **Embedding Model:** `gemini-embedding-001` with `outputDimensionality: 768` (configured via `GEMINI_EMBEDDING_MODEL`)
- **SDK:** Official `@google/genai` (`GoogleGenAI`) using `models.embedContent` and `models.generateContentStream`
- **Backend:** Node.js 22 + Express (plain JavaScript ESM), `pdfjs-dist` + `poppler-utils`/`@napi-rs/canvas` + `tesseract`/`tesseract.js` for OCR
- **Database:** PostgreSQL 16 + `pgvector` (HNSW cosine index) + `tsvector` GIN full-text index — one transactional database holds relational metadata, pre-LLM RBAC filters, chunks, embeddings, chat history, and feedback
- **Frontend:** Vite + React 19 + Tailwind CSS v4 + `pdfjs-dist` canvas renderer with live yellow bounding-box citation highlights

---

## 3. Architecture

```text
  [Vite + React UI]  <--- SSE Tokens + Citations --->  [Express API (/api/*)]
         |                                                       |
   PDF.js Canvas                                    +------------+------------+
   Page + Passage                                   |                         |
   Highlighter                              [Background Indexer]      [Hybrid RAG Pipeline]
                                            - pdfjs-dist text/table   1. Query rewrite (follow-ups & Hindi)
                                            - OCR on image pages      2. Pre-LLM SQL RBAC + As-On Filter
                                            - Table-in-one-chunk      3. Vector + tsvector + Exact Clause
                                            - Gemini embeddings       4. Amendment & Conflict Resolver
                                                    |                 5. Gemini 2.5 Flash Streaming
                                                    +--------+--------+  6. Citation Verifier + Cost/Latency
                                                             |
                                               [PostgreSQL 16 + pgvector]
```

### How Core Requirements & Variants Work
1. **Background Upload & Indexing (`backend/src/services/indexer.js`, `pdfParser.js`, `chunker.js`)**
   - Status transitions `queued -> processing -> ready` (or `failed` with `status_reason`).
   - Detects image-only PDF pages (`< 25` text characters) and runs OCR (`pdftoppm` + `tesseract` in Docker, `@napi-rs/canvas` + `tesseract.js` locally).
   - Detects multi-column tables by PDF `(x, y)` coordinates and guarantees an entire table stays in **one chunk** (`chunk_type = 'table'`, `table_json` preserved).
2. **Atomic Document Replacement (`POST /api/documents/:id/replace`)**
   - Hard-deletes all chunks of the replaced document inside a Postgres transaction and marks the old document `is_active = false, status = 'replaced'`. Zero answers can ever come from old versions.
   - Sample corrected circular provided at `sample_data/replacements/04_Circular_01_Amends_GCC_4.12.3_CORRECTED.pdf` (changes EOT notice from 14 days to 21 days).
3. **Grounded Citations & Clickable PDF Highlighter (`backend/src/services/rag.js`, `PdfCitationViewer.jsx`)**
   - Prompts Gemini with `[C1]`, `[C2]`, ... passage IDs; `verifyAndMapCitations()` maps valid IDs to `[DOC_CODE, p.X]` and strips any fabricated markers. Clicking a citation opens the PDF at that exact page with matching phrases highlighted on the canvas.
4. **No Guessing (`hasSufficientEvidence`)**
   - If retrieval relevance is below threshold or Gemini signals `NOT_FOUND_IN_DOCUMENTS`, returns a clear "could not find" message plus the closest RBAC-filtered passages.
5. **Latest Rule Wins (`backend/src/services/amendments.js`)**
   - Automatically links base clauses with active circulars (`amends_doc_code`, `amends_clause`), marks superseded base clauses, applies the latest circular by `effective_date`, explains what changed, and cites both.
6. **Pre-LLM Access Control (`buildAccessControlFilter`)**
   - Package restrictions (`package_scope = 'all' OR package_scope = ANY($assigned_packages)`) execute inside PostgreSQL `WHERE` clauses **before** chunks are scored or sent to Gemini.
7. **Chat, Follow-ups, Feedback & Stretch Features**
   - SSE streaming, multi-turn query rewriting (`"and for DBM?"`), Devanagari/Hindi query support, thumbs up/down + comments on Admin screen, and per-answer latency (`ms`) + estimated USD cost telemetry.
8. **All 4 Variants Built-In**
   - **Variant A (Exact Clause):** Regex/column lookup on `clause_ref` returns exact clauses (e.g. Clause `13.3`) word-for-word even if vector similarity ranks low.
   - **Variant B (Table Row/Col):** Preserves tables in one chunk and displays matched table rows cleanly alongside the answer.
   - **Variant C ("As On" Date):** Date picker filters `effective_date <= as_on_date` in SQL so historical queries (e.g. `2025-03-01` before `CIR-01`) return the rule in force on that date.
   - **Variant D (Same-Rank Disagreement):** Detects conflicting documents of the same `doc_type` and `authority_rank` where neither amends the other (`FO-SUB-A` vs `FO-SUB-B`) and presents both with dates without choosing between them.

---

## 4. Data Model (`db/init.sql`)

- `users`: `id, email, name, password_hash, role ('admin'|'engineer'|'head_office'), assigned_packages TEXT[]`
- `documents`: `id, doc_code, title, doc_type, authority_rank, issue_date, effective_date, package_scope, amends_doc_code, amends_clause, filename, file_path, file_hash, version, is_active, replaced_by, status, status_reason, page_count, ocr_pages, embedding_status`
- `document_chunks`: `id, document_id, chunk_index, page_number, chunk_type, clause_ref, section_title, content, table_json JSONB, ocr_used, embedding vector(768), tsv tsvector (GIN)`
- `conversations` & `messages`: Stores chat history, `as_on_date`, verified `citations`, `closest_passages`, `amendments_applied`, `conflicts_detected`, `latency_ms`, `prompt_tokens`, `completion_tokens`, `estimated_cost_usd`
- `answer_feedback`: Unique `(message_id, user_id)` rating (`up`/`down`) + comment

---

## 5. Sample Dataset (`sample_data/pdfs/`)

Generated via `node scripts/generateSamplePdfs.js` (**25 PDFs** + **1 replacement PDF**):
- `01_Contract_Conditions_GCC.pdf` (4 pages, numbered clauses `4.12.3`, `8.7`, `13.3`, `14.1`, `15.2`)
- `02_Technical_Specifications_MORTH.pdf` (4 pages, numbered clauses `305.2`, `401.4`, `406.3`, `504.2`, `507.3`, `602.1`)
- `03_Quality_Control_Manual.pdf` (2 pages with Table 1 & Table 2)
- `04`–`09`: 6 official Circulars amending GCC & Tech Spec clauses on staggered effective dates
- `10`–`17`: 8 Minutes of Meetings (`PKG-1`, `PKG-2`, `PKG-3`, and `all`)
- `18`–`19`: 2 image-only scanned PDFs with **no text layer** (exercising OCR)
- `20`–`21`: Same-rank conflicting Field Orders (`FO-SUB-A` vs `FO-SUB-B`) for Variant D
- `22`–`25`: Safety, EMP, Pavement Design, and Billing SOP manuals

---

## 6. Automated Tests & Evaluation

### Unit & Integration Tests (`backend/src/tests/`)
Covers chunking/table preservation/OCR, pre-LLM RBAC SQL filtering, amendment resolution, Variant D conflict detection, citation verification, and no-guessing guardrails:
```bash
cd backend
npm test
```

### 28-Question Evaluation Benchmark (`backend/src/runEval.js` / `scripts/runEval.js`)
Runs against PostgreSQL (and Gemini when `GEMINI_API_KEY` is set) and writes `sample_data/eval_report.json`:
```bash
# Inside running Docker backend container:
docker compose exec backend npm run eval
# Or locally from backend/:
npm run eval
```

---

## 7. Assumptions

1. **Authority Hierarchy:** `contract_conditions`, `technical_spec`, `quality_manual`, and `circular` share authority rank `3`; `field_order` is rank `2`; `minutes` and `other` are rank `1`.
2. **Replacement Semantics:** Replacing a document hard-deletes old chunks and marks the previous document row `is_active = false` (`status = 'replaced'`) so audit history is kept while zero stale text can be retrieved.
3. **Cost Telemetry:** Estimated USD cost uses indicative Gemini 2.5 Flash token rates (`$0.30 / 1M` input tokens, `$2.50 / 1M` output tokens) in `backend/src/config.js`.
4. **Vector Dimension:** `gemini-embedding-001` is configured with `outputDimensionality: 768` matching `vector(768)` in `db/init.sql`.
