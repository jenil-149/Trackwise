# Trackwise Implementation Plan — Locked Decisions, 7-Sprint Roadmap & Workflow

## Goal Description

This document defines Trackwise's locked architectural decisions, 7-sprint delivery roadmap, and vertical-slice engineering workflow aligned with [Trackwise_PRD.md](./Trackwise_PRD.md), [AGENTS.md](../AGENTS.md), and the engineering standards in [docs/engineering/](./engineering/).

---

## Locked Architectural & Product Decisions

| Area | Locked Decision | Key Implementation Constraint |
|---|---|---|
| **1. Code Retention** | **Option C — Never persist full source code** | Treat submitted source code strictly as a **transient analysis payload**. Discard it in `finally` blocks across success, failure, and timeout paths. Never store `raw_code` in DB or write source code into logs/analytics. Persist only metadata, AST features, structured findings, LLM feedback, and versions. |
| **2. First Language** | **C++ first (`tree-sitter-cpp`)** | Build a **language-independent `LanguageAdapter` interface** producing a common finding schema (`C++` in Sprint 2 -> `Python` -> `TypeScript` later). Never couple the learning engine or RAG to C++-specific AST nodes. |
| **3. Ingestion Mode** | **Manual + JSON import + public metadata sync** | Standardised internal submission schema, strict validation, idempotent deduplication, and multi-language support. **Defer LeetCode session-cookie sync** until terms/security review. |
| **4. Embeddings & RAG** | **`gemini-embedding-001` (`768` dims)** | Request explicit `output_dimensionality=768`, validate returned vector length before insert, generate asynchronously, embed structured findings & aggregated learning patterns only (avoid duplicate chunks), store model/version metadata. |
| **5. Cadence & Team** | **1-week target sprints, solo + AI agents** | Prioritize working, tested deliverables over arbitrary dates. Human owner leads architecture, integration, and PR review/merge; AI agents accelerate scoped frontend, backend, DB, RAG, and test slices. |

---

## Architecture & Transient Code Pipeline

```mermaid
flowchart LR
  Client["Next.js Web / Chrome Extension"] -->|"POST /analyse (transient code + metadata)"| API["FastAPI Endpoint (in-memory only)"]
  API -->|"try/finally: zero persistence, zero code logs"| TS["LanguageAdapter Interface"]
  TS --> CPP["CppTreeSitterAdapter (tree-sitter-cpp)"]
  TS --> PY["Future: Python / TS Adapters"]
  CPP --> DET["Deterministic Rule Engine -> Common Findings"]
  DET -->|"Only when needed"| LLM["Gemini Flash-Lite Adapter"]
  DET & LLM --> DB[("Supabase Postgres (Structured Findings + AST Features + Versions)")]
  DB -->|"Async deduplicated aggregation"| EMB["Google gemini-embedding-001 (768-dim validated)"]
  EMB --> VEC[("pgvector knowledge_chunks VECTOR(768)")]
```

### Transient Code Contract & Adapter Boundary (Implemented in Sprint 2)

In Sprint 2, `POST /api/v1/submissions/{submission_id}/analyse` validates `source_code` transiently (`<= 64 KiB`, rate-limited per user, scrubbed from 422 validation errors), parses UTF-8 bytes in memory via `LanguageAdapter`, persists only hashes/metrics/findings, and zeros + clears the transient `bytearray` buffer in `finally`:

```python
# Actual Sprint 2 contract in backend/app/analysis/pipeline.py & adapter.py
class LanguageAdapter(Protocol):
    language: str
    analyser_version: str
    rule_set_version: str

    def analyse(self, source_bytes: bytes) -> AnalysisArtifact: ...

def run_transient_analysis(*, language: str, source_code: str, max_bytes: int) -> AnalysisArtifact:
    raw_buffer: bytearray | None = None
    try:
        ...
        raw_buffer = bytearray(encoded)
        return get_language_adapter(language).analyse(bytes(raw_buffer))
    finally:
        if raw_buffer is not None:
            raw_buffer[:] = b"\x00" * len(raw_buffer)
            raw_buffer.clear()
```

- **Sprint 2 (Implemented):** `CppTreeSitterAdapter` (`tree-sitter-cpp`, `cpp-ts-0.1.0` / `rules-0.1.0`) extracts loop depth, function line spans, subscript/bounds patterns, nested linear scans, recursion base-case guards, and non-loop naming signals (whitelisting `i`, `j`, `k`, `n`, `m`), while unsupported languages return explicit `unsupported_language` limitations.
- **Future Sprints:** `PythonTreeSitterAdapter` and `TypeScriptTreeSitterAdapter` implement the same `LanguageAdapter` protocol and feed the identical deterministic rules, learning pattern engine, and RAG chunker.

---

## 7-Sprint Execution Plan (1-Week Target per Sprint)

### Sprint 1 — Auth, Database Foundation, Submission Ingestion & CI/CD *(Completed — PR #2)*
**PRD Refs:** Phase 0–1, `FR-001`–`FR-003`, `FR-010`–`FR-013`, `FR-015`, `FR-020`–`FR-025`, `FR-030`–`FR-033`  
**Delivered:**
- **Database (`supabase/migrations/`):** `0001_profiles_and_auth.sql` through `0004_fk_covering_indexes.sql` (`profiles`, `concepts`, `problems`, `problem_concepts`, `user_problem_status`, `submissions` with zero raw code column, `practice_events`, `sync_state`) with strict owner RLS.
- **Backend (`backend/`):** Python 3.13 + FastAPI, Supabase JWT verification (HS256 + JWKS), RLS-forwarding `SupabaseStore` + `InMemoryStore`, ingestion adapters (`manual`, `json_import`, `leetcode_public`), `Accepted != Mastered` rule, and practice reflection endpoints.
- **Frontend (`frontend/`):** Next.js 15 App Router, Tailwind v4, `@supabase/ssr`, `Geist` + `Geist Mono`, `@phosphor-icons/react`, dual-mode `color-scheme`, Auth, Problem Catalogue, Problem Detail + Reflection Rubric, JSON Import, and Settings.

---

### Sprint 2 — C++ Tree-sitter Parser, Deterministic Mistake Detection & Sprint 1 UI Polish *(Implemented — `feature/sprint-2-cpp-analysis`)*
**PRD Refs:** Phase 2, `FR-040`–`FR-046`, `FR-050`–`FR-054`, Section 8.2  
**Delivered:**
- **Database (`0005_analyses_and_mistakes.sql` + pgTAP `0002_sprint2_rls_isolation.sql`):**
  - Applied cleanly to both local Supabase CLI and Cloud (`pboswzutagzaxtqbbgvs`) after repairing Sprint 1 Cloud migration timestamps (`0001`–`0005` now aligned 1:1).
  - `mistake_patterns` (13 seeded controlled taxonomy codes: 12 PRD 7.6 categories + `syntax_parse_issue`).
  - `submission_analyses` (versioned per run with `analyser_version`, `rule_set_version`, `code_sha256`, `code_bytes`, `line_count`, `parse_status`, `parse_errors` JSONB, `features` JSONB, `findings` JSONB, `limitations` JSONB, `confidence` — zero raw source code stored).
  - `detected_mistakes` (`observing` / `open` / `improving` / `resolved` / `reopened`, `distinct_submission_count`, `consecutive_clean_count`, `evidence_entries`, `transition_history` — strictly enforces **1 failure != recurring weakness**, requiring >= 2 distinct submissions to promote `observing` -> `open`).
  - `feedback_labels` (idempotent owner-scoped `useful` / `incorrect` / `not_applicable` ratings targeting `analysis`, `finding`, or `mistake_pattern`).
- **Backend (`backend/app/analysis/`, `rate_limit.py`, `ingestion.py`, `storage.py`, `main.py`):**
  - `LanguageAdapter` protocol + `CppTreeSitterAdapter` (`tree-sitter==0.27.0`, `tree-sitter-cpp==0.23.4`) + deterministic C++ rule evaluator splitting `observed_evidence`, `inferred_risk`, and `uncertainty_note`.
  - Transient Option C pipeline (`try/finally` `bytearray` zeroing + `RequestValidationError` `source_code` redaction filter) + per-user sliding-window rate limiter (`SlidingWindowRateLimiter`, HTTP `429`).
  - Sprint 2 endpoints: `POST /api/v1/submissions/{id}/analyse`, `GET /api/v1/submissions/{id}/analysis`, `GET /api/v1/mistakes`, `POST /api/v1/feedback`.
  - Sprint 1 polish & GraphQL sync: `GET /api/v1/concepts`, `GET /api/v1/sync`, and live unauthenticated LeetCode GraphQL `recentSubmissionList` metadata sync (`POST /api/v1/sync/leetcode_public` with `username` — zero cookies or raw code; source code remains unavailable publicly until Sprint 6 extension).
- **Frontend (`frontend/src/`):**
  - Split submission analysis workspace (`/submissions/[id]`) with Option C privacy notice, local `.cpp` loader, Observed vs. Risk vs. Uncertainty cards, AST metrics & version tabs, related historical mistakes, and inline feedback controls.
  - Mistake History page (`/mistakes`) separating recurring patterns from single-sighting `Observing` items.
  - Sprint 1 UI polish: `/problems` concept filter + pagination controls, `/submissions` LeetCode GraphQL public profile sync panel, and `/login` repeated-signup clarity + password-reset flow.

---

### Sprint 3 — Deterministic Mastery, Adaptive Workout, Analytics & Optional Gemini Feedback *(Implemented — `feature/sprint-3-mastery-workout-llm`)*
**PRD Refs:** Phase 3, `FR-060`–`FR-063`, `FR-070`–`FR-076`, `FR-080`–`FR-083`, `FR-110`–`FR-112`  
**Delivered:**
- **Database (`0006_mastery_and_recommendations.sql` + pgTAP `0003_sprint3_rls_isolation.sql`):**
  - Enforces immutable `submission_analyses` (`UNIQUE (id, user_id, code_sha256)` + `BEFORE UPDATE` statement trigger), hardened `practice_events` ownership + `problem_id` match RLS, and `feedback_labels` expansion for `recommendation` and `llm_feedback`.
  - `topic_tag_mappings` (35 curated LeetCode tag rules leaving unmapped tags `NULL` rather than speculative) + starter catalog expansion to >= 2 problems per canonical concept.
  - `mastery_evidence_events`, `concept_mastery` (`insufficient_evidence` | `weak` | `developing` | `proficient` | `strong`, `evidence_count`, `verified_evidence_count`, `unreflected_accepted_count`, `rule_version`), `concept_mastery_history`, and atomic `SECURITY INVOKER` `rpc_commit_mastery_recalculation`.
  - `recommendations` + `recommendation_outcomes` + atomic `rpc_sync_recommendations` and `rpc_transition_recommendation` (`defer` updates `scheduled_for_date` ONLY while keeping `algorithm_due_at` immutable).
  - Normalized append-only `llm_feedback` table with composite FK `(analysis_id, user_id, code_sha256)` + `consent_confirmed = TRUE` check + `rpc_get_analytics(p_window_days)`.
- **Backend (`backend/app/learning/`, `backend/app/analysis/providers/`, `backend/app/storage.py`, `backend/app/main.py`):**
  - Pooled `httpx.AsyncClient` lifecycle, `X-Correlation-ID` structured log context, recursive `source_code` scrubber, IANA `ZoneInfo` profile timezone check, unified `normalize_language`, `canonicalize_source_code` LF normalization, and bounded non-blocking LeetCode `question(titleSlug)` enrichment (`backfill.py`).
  - Order-invariant deterministic Problem (`Solved` vs `Mastered` promotion/demotion) and Concept Mastery reducer (`mastery.py`, `MASTERY_RULE_VERSION = "mastery-0.1.0"`): imported `Accepted` alone never grants mastery, and historical `Wrong Answer` decays cleanly over time and verified practice.
  - Adaptive Workout scheduler (`recommendations.py`, `orchestrator.py`): regression > weak > due > upcoming prioritization, `daily_workload_limit` enforcement, preserved `overdue_backlog`, manual pulls, deterministic transfer fallback chain, and auto-supersede on problem mastery.
  - Optional `LLMProvider` (`GeminiLlmProvider` via `google-genai`): separate `POST /api/v1/submissions/{id}/analyse-llm`, strict canonical SHA-256 verification (`409 code_sha256_mismatch` on edited code), explicit `consent_confirmed`, prompt-injection delimiters + line bounds validation, per-minute + daily quota, cached reuse, zero raw code persistence/logging.
  - Endpoints: `GET /api/v1/learner-profile`, `GET /api/v1/learner-profile/concepts/{key}`, `GET /api/v1/workout`, `POST /api/v1/recommendations/pull`, `POST /api/v1/recommendations/{id}/{start|complete|skip|defer}`, `GET /api/v1/analytics`, `POST /api/v1/submissions/{id}/analyse-llm`.
- **Frontend (`frontend/src/`):**
  - Responsive mobile disclosure menu (`AppNav`), IANA timezone datalist selector (`SettingsForm`), Mastery Dashboard (`/dashboard`) & Concept Detail (`/dashboard/concepts/[key]`), Adaptive Workout (`/workout`) with `overdue_backlog`, manual pull, and `<dialog>` Defer modal, Analytics (`/analytics`) with accessible `daily_series` table, and `/submissions/[id]` `LlmFeedbackPanel` with consent gate and `409` recovery notice.

---

### Next Steps (Sprint 4 Onward)

---

### Sprint 4 — Knowledge Chunks, Gemini Embeddings (`768d`) & pgvector *(Merged to `main`)*
**PRD Refs:** Phase 4 (Data/Indexing), Section 9  
**Delivered:**
- **Database ([`0007_knowledge_chunks_pgvector.sql`](../supabase/migrations/0007_knowledge_chunks_pgvector.sql), [`0008_fix_vector_search_path.sql`](../supabase/migrations/0008_fix_vector_search_path.sql)):** Enables `pgvector`, creates `knowledge_chunks` with `VECTOR(768)`, generated `fts` `TSVECTOR`, `knowledge_chunks_dedup_idx`, `GIN (fts)` & `hnsw (embedding vector_cosine_ops)` indexes, strict owner-scoped RLS, transactional `upsert_user_knowledge_chunks` / service-role `upsert_curated_knowledge_chunks` RPCs, and unquoted `search_path = public, extensions`.
- **Backend ([`backend/app/rag/`](../backend/app/rag/)):**
  - `chunker.py`: Structured, semantic, error-aware, AST-assisted atomic insight chunks from curated DSA/rubric seed docs, verified AST findings, and aggregated recurring mistakes (zero raw source code persisted).
  - `embeddings.py`: `EmbeddingProvider` + lazy `GeminiEmbeddingProvider` (`gemini-embedding-001`, explicit `768d` + finite + non-zero validation, exponential backoff retries).
  - `indexer.py` & `reindex.py`: `content_hash` + model/version deduplication, `BackgroundTasks` async hook on `POST /api/v1/submissions/{id}/analyse`, user-scoped `GET /api/v1/knowledge/chunks` & `POST /api/v1/knowledge/index`, and CLI seed/re-embed (`uv run python -m app.rag.reindex --curated-only`).

---

### Sprint 5 — Hybrid RAG Retrieval, Personalised AI Mentor & Guardrails *(MVP Gate Verified on Supabase Cloud — `feature/sprint-5-hybrid-rag-mentor`)*
**PRD Refs:** Phase 4 (Mentor), `FR-090`–`FR-095`, Sections 15 & 27  
**Architecture Review:** [sprint-5-architecture-review.md](./sprint-5-architecture-review.md)  
**Delivered:**
- **Database ([`0009_mentor_sessions.sql`](../supabase/migrations/0009_mentor_sessions.sql)):** Applied to Supabase Cloud (`pboswzutagzaxtqbbgvs`, `0001`–`0009` in sync). Creates `mentor_sessions` (`current_hint_level` `1..5`, partial unique active session per problem, `UNIQUE (id, user_id)`, covering `problem_id`/`submission_id` FK indexes), `mentor_messages` (composite owner FK, `idempotency_key`, structured JSON summaries + model/prompt version, Option C zero raw code persistence), owner-scoped `TO authenticated` RLS, `SECURITY INVOKER` `hybrid_search_knowledge_chunks` (`vector(768)` with `k=60` RRF, top 25 dense + 25 sparse candidates, ownership inside CTEs, `p_query_embedding IS NULL` sparse fallback), plus atomic `get_or_create_mentor_session` & `append_mentor_turn`.
- **Backend ([`backend/app/rag/retriever.py`](../backend/app/rag/retriever.py), [`backend/app/mentor/`](../backend/app/mentor/), [`backend/app/storage.py`](../backend/app/storage.py), [`backend/app/main.py`](../backend/app/main.py)):**
  - `HybridRetriever` with single-call `768d` Gemini query embedding, automatic sparse-only ` OR `-keyword FTS fallback, defense-in-depth ownership/dedup validation, and metadata-aware reranking (`concept_keys`, `active/reopened mistake_patterns`, `problem_id`).
  - `MentorService`, `GeminiMentorProvider` (lazy `google-genai`), and `policy.py`: per-request nonced prompt-injection delimiters (`[ESCAPED_DELIMITER]`), server-locked `1..5` progression (`+1` or `clarify`), multi-layer solution-leakage detection (Tree-sitter C++ AST + Python/JS/recursive/DP heuristics + false-positive guards, retry once -> deterministic curated fallback), exact request `allowed_chunk_ids` citation allowlist, Option C transient raw-code `bytearray` wiping & redaction, `MENTOR_DAILY_QUOTA_PER_USER=30`, and `COMBINED_AI_DAILY_QUOTA_PER_USER=45` with shared per-minute limiter.
  - Endpoints: `POST /api/v1/mentor/hint`, `POST /api/v1/mentor/review`, `GET /api/v1/mentor/sessions`, `GET /api/v1/mentor/sessions/{session_id}`, `PATCH /api/v1/mentor/sessions/{session_id}`.
- **Frontend ([`mentor-drawer.tsx`](../frontend/src/components/mentor-drawer.tsx)):** Accessible native `<dialog>` slide-over Mentor Drawer integrated into `/problems/[id]` and `/submissions/[id]` (`AnalysisWorkspace`), with session restoration, server-gated `Level 1–5` progression, `Clarify`, `New`/`Complete`/`Abandon`, separated evidence vs uncertainty callouts, explicit Option C transient code review consent, and inline `429`/`503`/`409` handling.
- **Verification & Honest Limitations:**
  - Unit/API/Eval tests pass cleanly (`86 passed, 3 skipped` default pytest; live Supabase Cloud suite `test_rls_cloud_sprint5.py` `2 passed in 7.38s`; frontend `lint`, `tsc --noEmit`, `40 passed` vitest, `next build` 14/14 routes).
  - Baseline 10-query RAG eval (`test_rag_evaluation.py`): `hybrid_rerank Recall@5=1.000, Precision@5=0.220, MRR@8=0.950` vs `sparse_only Recall@5=0.900, Precision@5=0.448, MRR@8=0.900` (local in-process latency `~0.9ms` vs measured Cloud RPC `151–234ms` + Gemini embedding `434–470ms`).
  - Remaining non-blocking notes: `chrome_devtools` MCP could not attach to a running Chrome `DevToolsActivePort` (browser UI tested via Vitest + SSR build while FastAPI E2E ran against Docker backend + Cloud DB); heuristic leakage detection and `bytearray` wiping are best-effort defenses rather than formal proofs; non-blocking Cloud `INFO` advisor notes `mentor_messages_session_owner_fk` composite index.

---

### Sprint 6 — Browser Extension (Chrome MV3) & Interview Readiness
**PRD Refs:** Phase 5 (`FR-100`–`FR-102`) & Phase 6 (Extension, Section 11)  
**Deliverables:**
- **Database (`0010_readiness_and_exports.sql`):** `readiness_assessments` covering the 8 PRD 7.11 dimensions (`approach_selection`, `correctness_reasoning`, `complexity_reasoning`, `edge_case_handling`, `code_readability`, `decomposition`, `independence`, `communication`) + `FR-004`/`FR-005` export & deletion endpoints.
- **Frontend:** Interview Readiness dimension rubric page & account data export/delete in Settings.
- **Extension (`extension/`):**
  - Chrome MV3 + TypeScript/React + Vite (`package-lock.json`), zero secrets, `chrome.action.onClicked` -> `chrome.sidePanel.open`.
  - Validated Monaco page-context bridge + manual-paste fallback.
  - Explicit-action buttons only (**Get Hint**, **Analyse Code**, **Explain My Approach**) sending transient code to FastAPI with clear UI disclosure that raw code is discarded after analysis.

---

### Sprint 7 — Evaluation Harness, Offline ML Baseline & Production Deployment
**PRD Refs:** Phase 5–6 (Sections 8.3–8.5, 16, 10.4)  
**Deliverables:**
- **Database (`0011_model_registry.sql`):** `model_versions` tracking offline `scikit-learn` models, dataset versions, and held-out chronological metrics.
- **Evaluation Harness (`backend/evals/`):** Versioned datasets (Code Analysis, Historical Retrieval, Learning Outcome) measuring per-category Precision/Recall/F1, Retrieval Precision@K/Recall@K/MRR, hint-leakage rate, prompt-injection resistance, and cross-user isolation.
- **Offline ML & E2E:** `scikit-learn` baseline trained offline on consented chronological splits (must beat Stage 1 rules to activate); Playwright E2E critical-path suite; `deploy-staging.yml` and `deploy-production.yml` (Vercel + Render + Supabase).

---

## Daily & Per-Sprint Engineering Workflow (Solo + AI Agents)

For every feature in a sprint, execute in **vertical slices** following [GIT_WORKFLOW.md](./engineering/GIT_WORKFLOW.md) and [CI_CD.md](./engineering/CI_CD.md):

1. **Branch off `main`:** `git checkout main && git pull --ff-only && git checkout -b feature/<sprint>-<slice>` (never edit directly on `main`).
2. **Slice A — Database Migration (`supabase/`):**
   - Read `supabase` & `supabase-postgres-best-practices` skills.
   - Name files `NNNN_snake_case.sql` matching [ci.yml](../.github/workflows/ci.yml#L166) (`^[0-9]+_[a-z0-9_]+\.sql$`).
   - Add `ENABLE ROW LEVEL SECURITY`, `(select auth.uid()) = user_id`, `WITH CHECK` on `UPDATE`, and User A vs. User B RLS isolation tests.
3. **Slice B — Backend (`backend/`):**
   - Read `ponytail` skill. Keep routes thin, Pydantic v2 contracts strict, and business rules pure/testable.
   - Derive `user_id` exclusively from verified Supabase JWT; verify transient code disposal and IDOR negative tests.
   - Run `uv run ruff check .`, `uv run ruff format --check .`, and `uv run pytest`.
4. **Slice C — Frontend (`frontend/`):**
   - Follow [frontend/AGENTS.md](../frontend/AGENTS.md) UX/accessibility rules; run `npx -y modern-web-guidance@latest search "<query>"` for UI primitives; use `design-taste-frontend` (auth/landing), `mobbin` (`best-practices` -> `search`), and `redesign-existing-projects` (app screens).
   - Run `npm run lint`, `npx tsc --noEmit`, `npm test`, `npm run build` + light/dark & `320px/768px/1024px/1440px` checks.
5. **Merge & Review:** Open PR with [PULL_REQUEST_TEMPLATE.md](../.github/PULL_REQUEST_TEMPLATE.md), wait for `ci.yml` + `security.yml` (Gitleaks), merge manually after review, and delete the branch.
