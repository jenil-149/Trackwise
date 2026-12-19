# Trackwise Implementation Status & Roadmap

## Goal Description

This document is the authoritative record of Trackwise's implemented architecture, modules, database migrations, API contracts, verification state, known limitations, and revised Sprint 7 execution plan aligned with [Trackwise_PRD.md](./Trackwise_PRD.md), [architecture.md](./architecture.md), [AGENTS.md](../AGENTS.md), and [docs/engineering/](./engineering/).

---

## 1. Locked Engineering Decisions

| Area | Decision | Implementation Constraint |
|---|---|---|
| **Code Retention** | **Option C — Transient code only** | Source code is analysed/reviewed in `bytearray` memory (`finally`-cleared), never stored in PostgreSQL or echoed in logs/validation errors. Persist hashes, AST metrics, findings, summaries, and versions only. |
| **Language Analysis** | **C++ first (`tree-sitter-cpp`)** | `LanguageAdapter` protocol cleanly isolates deterministic rules from AST parsing (`cpp-ts-0.1.0`, `rules-0.1.0`). |
| **Submission Ingestion** | **Manual + JSON import + public metadata sync + Mentor code review** | Idempotent deduplication by `(provider, external_submission_id)`. Public LeetCode GraphQL imports metadata only; source code is captured solely via explicit web or extension actions. |
| **RAG & Embeddings** | **`gemini-embedding-001` (`768d`) + Hybrid RRF** | Explicit `output_dimensionality=768` validated before storage; `pgvector` HNSW + PostgreSQL `GIN(fts)` fused via RRF ($k=60$). |
| **Deterministic Core vs AI** | **Rules own mastery & readiness; Gemini stays optional** | Standalone `scikit-learn` predictive ML training and `0011_model_registry.sql` are deferred/excluded. |

---

## 2. Implemented Module Inventory

### Database (`supabase/migrations/` + `supabase/tests/`)

| Migration / Test | Status | Key Objects |
|---|---|---|
| `0001`–`0004` | Applied (Local & Cloud) | `profiles`, `concepts`, `problems`, `problem_concepts`, `user_problem_status`, `submissions`, `practice_events`, `sync_state`, covering indexes |
| `0005_analyses_and_mistakes.sql` | Applied (Local & Cloud) | `mistake_patterns` (`13` codes), `submission_analyses`, `detected_mistakes`, `feedback_labels` |
| `0006_mastery_and_recommendations.sql` | Applied (Local & Cloud) | Immutable analyses trigger, `topic_tag_mappings`, `mastery_evidence_events`, `concept_mastery`, `concept_mastery_history`, `recommendations`, `recommendation_outcomes`, `llm_feedback`, transactional RPCs |
| `0007`–`0008` | Applied (Local & Cloud) | `pgvector`, `knowledge_chunks` (`VECTOR(768)` + generated `fts`), HNSW + GIN indexes, upsert RPCs, `search_path` fix |
| `0009_mentor_sessions.sql` | Applied (Local & Cloud) | `mentor_sessions`, `mentor_messages`, `hybrid_search_knowledge_chunks`, `get_or_create_mentor_session`, `append_mentor_turn` |
| `0010_readiness_and_exports.sql` | **Local only (pending Cloud push)** | `readiness_assessments`, single-use `extension_pairing_codes` + `claim_extension_pairing_code` RPC, `mentor_messages_session_user_idx` covering index |
| `supabase/tests/0001`–`0004` | Local pgTAP suites | Cross-user RLS isolation, RPC permission boundaries, `service_role`-only pairing wipe checks |

### Backend (`backend/app/`)

- **`main.py`, `config.py`, `auth.py`, `schemas.py`, `rate_limit.py`, `storage.py`**: FastAPI entrypoints, HS256/JWKS Supabase JWT validation, `SupabaseStore` + `InMemoryStore` parity, request/payload redaction, sliding-window limiters.
- **`analysis/`**: `CppTreeSitterAdapter` (`cpp_adapter.py`), deterministic rule evaluators (`rules.py`), mistake recurrence engine (`recurrence.py`), shared persistence helper (`persistence.py`), and lazy `GeminiLlmProvider` (`providers/llm_gemini.py`).
- **`learning/`**: Deterministic Problem & Concept Mastery reducer (`mastery.py`), adaptive workout scheduler (`recommendations.py`), bounded LeetCode tag backfill (`backfill.py`), orchestrator (`orchestrator.py`), and 8-dimension Interview Readiness rubric (`readiness.py`).
- **`rag/`**: AST-assisted insight chunker (`chunker.py`), `768d` embedding provider (`embeddings.py`), async/CLI indexer (`indexer.py`, `reindex.py`), and Hybrid RRF + metadata reranking retriever (`retriever.py`).
- **`mentor/`**: Nonced prompt-injection wrappers, concise bullet formatter (`<= 450` chars L1–3, `<= 900` chars L4–5), solution-leakage detectors (`policy.py`), structured `GeminiMentorProvider` (`provider.py`), and orchestration (`service.py`) including Mentor review persistence (`Option B` findings/mistakes) and global RAG chat.

### Frontend (`frontend/src/`)

- **App Routes:** `/`, `/login`, `/auth/callback`, `/dashboard`, `/dashboard/concepts/[key]`, `/workout`, `/problems`, `/problems/[id]`, `/mentor`, `/submissions`, `/submissions/[id]`, `/mistakes`, `/analytics`, `/readiness`, `/settings`, `/design-system`, `/api/health`.
- **Key Components:** `AppShell` & `AppNav` responsive navigation, `MentorDrawer` (native `<dialog>`, L1–5 progression, clarify, bulleted hints, evidence vs uncertainty), `RagChatWorkspace` (`/mentor` global RAG Q&A across mistakes/mastery/curated notes), `AnalysisWorkspace`, `LlmFeedbackPanel`, `ReadinessWorkspace`, `ExtensionConnectPanel` (WebCrypto AES-GCM pairing), `AccountPrivacyPanel` (`FR-005`/`FR-004` export & deletion).

### Chrome Extension (`extension/`)

- **MV3 Architecture:** `public/manifest.template.json` (`sidePanel`, `tabs`, `storage`, `scripting`; deterministic unpacked `"key"`), `src/background/service-worker.ts` (authoritative URL slug sync + dynamic bridge injection retry), `src/content/page-bridge.ts` + `src/content/editor-detector.ts` (`window.monaco`, AMD `require`, React Fiber, CodeMirror, visible DOM `.view-lines` fallback), `src/sidepanel/App.tsx` (decluttered **Get Hint**, **Analyse Code**, and **Explain** tabs), and `scripts/package.mjs` (`release/trackwise-extension-v0.1.0.zip`).

---

## 3. FastAPI API Endpoint Inventory

Every `/api/v1/*` route (except `POST /api/v1/extension/pairing/claim`) requires a verified `Authorization: Bearer <Supabase JWT>` header. `GET /health` is public.

| Method & Path | Purpose & Key Contract | Auth / Guardrails |
|---|---|---|
| `GET /health` | Liveness probe | Public |
| `GET /api/v1/me/profile`, `PATCH /api/v1/me/profile` | Profile preferences, `daily_workload_limit`, IANA `timezone` | Owner JWT |
| `POST /api/v1/me/extension-pairing` | Store `code_id_hash`, AES-GCM ciphertext, and `iv` (`ttl=120s`) | Owner JWT + `pairing_limiter` |
| `POST /api/v1/extension/pairing/claim` | Single-use atomic claim + immediate ciphertext/IV wipe | Rate-limited (`service_role` RPC; `404` invalid/expired/reused) |
| `GET /api/v1/me/export` | `FR-005` JSON learning history export (incl. `mentor_messages`, zero raw code) | Owner JWT + `privacy_limiter` |
| `POST /api/v1/me/delete-account` | `FR-004` `learning_data_only` or `full_account` partial-failure-safe deletion | Owner JWT + exact confirmation text |
| `GET /api/v1/concepts` | Canonical DSA concepts | Authenticated JWT |
| `GET /api/v1/problems`, `GET /api/v1/problems/{id}`, `POST /api/v1/problems/resolve` | Problem search/slug lookup and idempotent LeetCode problem resolution | Authenticated JWT |
| `GET /api/v1/submissions`, `POST /api/v1/submissions`, `POST /api/v1/submissions/import-json` | Metadata submission history & duplicate-safe import (zero raw code) | Owner JWT |
| `GET /api/v1/sync`, `POST /api/v1/sync/{provider}` | Sync state & unauthenticated LeetCode GraphQL metadata sync (`leetcode_public`) | Owner JWT |
| `GET /api/v1/practice-events`, `POST /api/v1/practice-events` | Practice reflections & independence telemetry -> mastery recalculation | Owner JWT + reflection validation |
| `POST /api/v1/submissions/{id}/analyse`, `GET /api/v1/submissions/{id}/analysis` | Transient Tree-sitter C++ AST analysis, mistake recurrence, mastery refresh, async RAG index | Owner JWT + `analysis_limiter` (`<= 64 KiB`) |
| `POST /api/v1/submissions/{id}/analyse-llm` | Optional consented Gemini code feedback tied via canonical `code_sha256` (`409` mismatch) | Owner JWT + `llm_limiter` + daily quota |
| `GET /api/v1/learner-profile`, `GET /api/v1/learner-profile/concepts/{key}` | Concept & problem mastery overview and history | Owner JWT |
| `GET /api/v1/workout`, `POST /api/v1/recommendations/pull`, `POST /api/v1/recommendations/{id}/{action}` | Adaptive prioritized daily queue, manual pull, start/complete/skip/defer actions | Owner JWT |
| `GET /api/v1/analytics` | Windowed mistake/mastery/practice telemetry & daily time series | Owner JWT |
| `GET /api/v1/mistakes`, `POST /api/v1/feedback` | Recurring vs `observing` mistakes & structured user feedback labels | Owner JWT |
| `GET /api/v1/knowledge/chunks`, `POST /api/v1/knowledge/index` | Owner + verified public RAG chunks & explicit re-indexing | Owner JWT + `embedding_limiter` |
| `POST /api/v1/mentor/hint`, `POST /api/v1/mentor/review` | Progressive L1–5 hints + consented transient Option C code review (persists submissions/mistakes) | Owner JWT + `llm_limiter` + mentor daily quota |
| `POST /api/v1/mentor/ask` | Global Hybrid RAG Q&A across mistakes, mastery & curated chunks | Owner JWT + `llm_limiter` + mentor daily quota |
| `GET /api/v1/mentor/sessions`, `GET/PATCH /api/v1/mentor/sessions/{id}` | List/restore/complete/abandon Mentor sessions (`404` anti-IDOR) | Owner JWT |
| `GET /api/v1/readiness`, `POST /api/v1/readiness/assess` | 8-dimension Interview Readiness overview & explanation assessment (with optional Option C code check) | Owner JWT + `analysis_limiter` |

---

## 4. Sprint 6 Delivered Changes (Stabilized on `feature/sprint-6-readiness-and-extension`)

1. **Pairing `400` Fix & Hardening:** Fixed `0010_readiness_and_exports.sql` CHECK constraint (`consumed_at IS NOT NULL OR char_length(iv) BETWEEN 1 AND 128`) so `claim_extension_pairing_code` wiping `iv = ''` succeeds cleanly, increased ciphertext cap to `16384`, parsed decrypted JWT `exp`, redacted pairing fields from `422` errors, and added comprehensive pairing regression tests (Backend + pgTAP).
2. **LeetCode Extraction & Metadata Sync:** Tightened `service-worker.ts` so `tab.url` slug is always authoritative over transient SPA DOM headings, dynamically re-injects `MAIN`+`ISOLATED` bridges if `bridge_timeout` occurs, and expanded `editor-detector.ts` (`window.monaco`, AMD `require`, deeper React Fiber, CodeMirror, `.view-lines` fallback).
3. **Concise Hints, Auto-Recorded Mistake Persistence & `/mentor` RAG Chat:** Shortened hints to scannable bullets, reused shared `persist_transient_analysis_and_mistakes` inside Mentor code review, added `/mentor` (`POST /api/v1/mentor/ask`), and collapsed secondary options in the extension side panel.

---

## 5. Known Limitations & Pending Approvals

- **Supabase Cloud `0010` not pushed:** `0010_readiness_and_exports.sql` exists locally and passes static/pgTAP review, pending explicit authorization to run `npx supabase db push --remote`.
- **Manual Chrome Extension E2E pending user test:** Automated unit/component/packaging checks pass, but live extension loading in `chrome://extensions` against live LeetCode + paired backend still requires final user confirmation.
- **No live Vercel / Render / Web Store deployment yet:** Workflows run CI validation (`ci.yml`, `security.yml`) and manual ZIP builds (`extension-release.yml`); staging/production deploy pipelines belong to Sprint 7.
- **Security model boundaries:** Heuristic leakage checks, nonced delimiters, and Python `bytearray` zeroing reduce risk significantly but remain defense-in-depth measures rather than formal mathematical guarantees.

---

## 6. Next Sprint: Sprint 7 — Deterministic Evals, RAG/LLM Optimization, Cost Telemetry & Deployment Readiness *(Revised Scope — Not Started)*

Premature `scikit-learn` baseline model training, synthetic-data predictive inference, and `0011_model_registry.sql` (for ML models) have been **removed** from Sprint 7. Sprint 7 focuses on:

1. **Deterministic Evaluation Harnesses (`backend/evals/`):**
   - Versioned datasets & metrics for **RAG Retrieval** (`Precision@K`, `Recall@K`, `MRR`), **Code Analysis Rules** (per-category P/R/F1, false positives), and **LLM Mentor Guardrails** (hint-level boundary compliance, solution-leakage rate across Levels `1–3`, prompt-injection resistance, citation faithfulness).
   - **Standard CI runs 100% offline/deterministic** (zero Gemini API spend by default; live Gemini evals gated behind explicit opt-in flags).
2. **Hybrid Retrieval Optimization & Prompt Versioning:**
   - Benchmark dense vs sparse vs RRF tuning on expanded curated/personal chunks, version prompt templates cleanly, and record latency + token usage telemetry.
3. **Token/Cost Monitoring, Structured Feedback & Dataset Quality:**
   - Expose usage/cost telemetry summaries without logging private code, expand structured `feedback_labels` quality auditing, and monitor evaluation dataset regressions.
4. **Playwright E2E & Deployment Readiness:**
   - End-to-end Playwright suite for critical paths (`Login`, `Catalogue/Analysis`, `Workout`, `Mentor Drawer` + `/mentor`, `Readiness` + `Settings`) and deployment readiness workflows (`deploy-staging.yml` / `deploy-production.yml` templates gated behind human approvals for Vercel + Render + Supabase).
