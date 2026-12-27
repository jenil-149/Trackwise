# Trackwise — Product Requirements (PRD)

Concise specification of what Trackwise builds, why, and the invariants every change must respect. Unwanted, removed, and speculative features are excluded.

---

## 1. Product Goal & Core Problem

Passing a coding problem once (`Accepted`) does not prove understanding or prevent recurring bugs. Trackwise turns problem history, transient code analysis, and structured reflections into measurable concept mastery, targeted daily practice, evidence-grounded hints, and interview readiness feedback.

**Primary user:** Software engineers and students practicing DSA/coding interviews (starting with LeetCode + C++).

## 2. Core Product Principles

1. **Separate Problem Status from Concept Mastery:**
   - Problem Status: `New`, `Attempted`, `Solved`, `Mastered`.
   - Concept Mastery: `insufficient_evidence`, `weak`, `developing`, `proficient`, `strong`.
   - `Accepted` never automatically means `Mastered`.
2. **Evidence before judgement:** One failed submission is `observing`, never a recurring weakness. Recurrence requires `>= 2` distinct submissions.
3. **Deterministic before AI:** Run Tree-sitter AST parsing and deterministic rules first. Gemini runs behind backend adapters only for optional, consent-gated feedback, hints, Q&A, and embeddings.
4. **No unnecessary repetition:** Confident, independent solves do not trigger blind repeat tasks. Workload capping separates overdue, due, and future tasks.
5. **Privacy by default:** Raw source code is processed transiently in memory and **never** stored in Postgres or logs.

## 3. Functional Requirements

| Area | Requirements |
|---|---|
| **Auth & Isolation** | Supabase Auth (email/password, PKCE). Every user-owned table enforces RLS (`(select auth.uid()) = user_id`). Backend verifies JWTs and never trusts client `user_id`. |
| **Account Deletion (`FR-004`)** | `POST /api/v1/me/delete-account` supports `learning_data_only` and `full_account` modes with exact confirmation phrase, reports partial failures safely, and discloses external retention limits. |
| **Catalogue & Taxonomy** | Curated concepts and problems with difficulty, external platform slug, unique dedup mapping, and user problem status tracking. |
| **Submission Metadata & Sync** | Manual logging, JSON batch import, and idempotent public LeetCode sync (`(user_id, provider, external_submission_id)` dedup). Stores metadata only — zero raw source code. |
| **Practice Reflections** | Structured post-attempt events (confidence `1–5`, independence, hints/editorial/solution/external help used). |
| **Transient C++ AST Analysis** | In-memory Tree-sitter C++ parsing (`<= 64 KiB`) extracting structural metrics, findings, limitations, SHA-256 hash, and `analyser_version`. Immutable `submission_analyses` records. Non-C++ records `unsupported_language`. |
| **Mistake Recurrence** | Deterministic pattern lifecycle: `observing` → `open` (`>= 2` distinct submissions) → `improving` → `resolved` ↔ `reopened`, backed by stored evidence entries and user feedback labels (`useful`, `incorrect`, `not_applicable`). |
| **Concept Mastery & Adaptive Workout** | Deterministic, order-invariant mastery calculation with history snapshots. Daily workout applies workload cap, separates `overdue_backlog` from `due_today`, supports `pull`/`start`/`complete`/`skip`/`defer`, and explains **why** each task exists. |
| **Optional Gemini Code Review** | `POST /api/v1/submissions/{id}/analyse-llm` requires `consent_confirmed: true` and matching canonical code SHA-256 (`409` on drift). Structured Pydantic output with prerequisite check and `evidence_refs`. |
| **Hybrid RAG Knowledge** | `knowledge_chunks` stores verified public docs (`user_id IS NULL AND is_verified = TRUE`) and private insight chunks (zero raw code) with `VECTOR(768)` embeddings + English FTS fused via RRF (`k=60`). Sparse-only fallback when embeddings fail. |
| **AI Mentor & Persistent Chat** | Server-enforced progressive hints (`1–5`) in `MentorDrawer` (`session_type='hint'`), consented transient review, and persistent `/mentor` RAG Q&A (`session_type='chat'`). Enforces leakage checks, citation allowlists, nonced `<UNTRUSTED_*>` XML envelopes, and uncertainty disclosure. |
| **Interview Readiness** | 8-dimension deterministic explanation rubric (no composite hiring score) covering approach, correctness invariant, complexity, edge cases, and communication. |
| **Analytics & Dashboard** | Consolidated overview via `rpc_get_analytics`, concept mastery breakdown, current-month/year activity heatmap, and submission history. |
| **Chrome MV3 Extension** | Unpacked LeetCode side-panel companion downloaded directly from Web `/settings` (`/api/extension/download`). AES-256-GCM one-time pairing (`300s` TTL) or email auth. Reads editor code **only on explicit click** via `MAIN`/`ISOLATED` validated bridge with manual paste fallback; zero secrets in bundle. |

## 4. Non-Functional Requirements

- **Security:** Never execute user code. Treat code, comments, sync payloads, and RAG chunks as untrusted data. Scrub `source_code`, `code_id`, `code_id_hash`, `encrypted_session`, and `iv` from `422` errors and logs.
- **Cost & Abuse Controls:** Request size cap (`1 MiB`), provider timeouts, per-user sliding-window rate limits, and shared daily AI quota (`45/day/user`).
- **Reliability:** Graceful degradation when Gemini is unconfigured or unavailable (deterministic rules, sparse-only FTS, deterministic RAG fallback summary, or `503` if zero matching evidence).
- **Accessibility & UX:** Dual-mode Sky & Canvas UI (`light-dark()`), WCAG 2.1 AA, keyboard navigation, native `<dialog>`, skeleton/empty/error states, and zero color-only status indicators.

## 5. Explicitly Out of Scope / Removed

- **Learning history JSON export (`FR-005`)** — removed per product decision (`FR-004` deletion stays).
- **Standalone predictive ML (`scikit-learn`)** — excluded; deterministic rules, AST parsing, and Hybrid RAG cover current scope.
- **External vector databases** (Pinecone, Qdrant, Weaviate) or migrating off Supabase PostgreSQL.
- **Executing/compiling user code** on the web/API servers.
- **GitHub Releases for the Chrome extension** — served directly from the web app.
- **Public `/design-system` page** — removed; [DESIGN_SYSTEM.md](./DESIGN_SYSTEM.md) serves agents directly.
- **Live mock interviews, SM-2/FSRS ML tuning, and authenticated LeetCode scraping** — out of scope.
