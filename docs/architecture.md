# Trackwise System Architecture

This document is the single authoritative technical architecture reference for Trackwise across web, API, database, RAG, AST analysis, generative AI integration, Chrome extension, privacy, and deployment.

---

## 1. End-to-End System Topology

```mermaid
flowchart LR
  Web["Next.js 15 App (frontend/)"] -->|"Supabase Auth (JWT)"| Auth["Supabase Auth"]
  Ext["Chrome MV3 Side Panel (extension/)"] -->|"HTTPS + Bearer JWT"| API["FastAPI Backend (backend/)"]
  Web -->|"Bearer JWT (CORS)"| API
  Web -->|"SSR Internal URL"| API
  API -->|"Tree-sitter AST (in-memory Option C)"| AST["CppTreeSitterAdapter + Rules"]
  API -->|"Optional adapter (consent-gated)"| Gemini["Gemini Flash-Lite & embedding-001"]
  API -->|"User JWT -> RLS / Service Role (curated/pairing)"| DB[("Supabase PostgreSQL + pgvector")]
```

---

## 2. Frontend Architecture (`frontend/`)

- **Framework:** Next.js 15 App Router + TypeScript + Tailwind CSS v4 + Geist / Geist Mono (`next/font`).
- **UI & Design Tokens:** Shared token variables live in `frontend/src/app/globals.css`, `docs/design/tokens.json`, and `docs/design/DESIGN_SYSTEM.md`; `@phosphor-icons/react` is the single icon library.
- **Session & Proxy:** Browser and SSR clients use `@supabase/ssr` (`frontend/src/lib/supabase/client.ts`, `server.ts`, `middleware.ts`). Server Components call FastAPI via `INTERNAL_API_BASE_URL` (Docker bridge `http://backend:8000` or localhost), while browser mutations call `NEXT_PUBLIC_API_BASE_URL`.
- **Key Workspaces:**
  - `/`, `/login`, `/auth/callback` — Landing page and Supabase PKCE email/password + reset auth.
  - `/dashboard`, `/dashboard/concepts/[key]` — Concept mastery tiers (`insufficient_evidence` through `strong`), evidence counts, and problem mastery transitions.
  - `/workout`, `/problems`, `/problems/[id]` — Adaptive practice queue, overdue backlog, problem catalogue, reflection rubric, and integrated native `<dialog>` AI Mentor Drawer.
  - `/mentor` — Cross-concept Hybrid RAG Chat (`RagChatWorkspace`) querying stored mistakes, concept mastery, and curated knowledge chunks.
  - `/submissions`, `/submissions/[id]`, `/mistakes`, `/analytics` — Metadata/JSON ingestion, public LeetCode GraphQL sync, Option C transient C++ AST inspection, recurring mistake lifecycle, optional Gemini code review, and learning analytics.
  - `/readiness`, `/settings` — 8-dimension Interview Readiness workspace (`ReadinessWorkspace`), Web-to-Extension encrypted pairing (`ExtensionConnectPanel`), and `FR-005`/`FR-004` JSON export & account deletion (`AccountPrivacyPanel`).

---

## 3. FastAPI Backend Architecture (`backend/`)

- **Modular Monolith:** Single FastAPI service (`backend/app/main.py`) with pooled `httpx.AsyncClient` lifecycle, bounded request size guard (`RequestGuardMiddleware`, `1 MiB` default), `X-Correlation-ID` propagation, recursive redaction of `source_code`, `code_id`, `code_id_hash`, `encrypted_session`, and `iv` in `422` validation errors, and per-user sliding-window rate limiters (`backend/app/rate_limit.py`).
- **Storage Parity:** `TrackwiseStore` protocol (`backend/app/storage.py`) implemented identically by RLS-forwarding `SupabaseStore` (production/cloud) and `InMemoryStore` (deterministic unit/API test suite).
- **Domain Packages:**
  - `backend/app/analysis/` — Transient Option C execution pipeline, `LanguageAdapter`, `CppTreeSitterAdapter`, deterministic rules, mistake recurrence promoter, shared [`persist_transient_analysis_and_mistakes`](../backend/app/analysis/persistence.py), and optional `LLMProvider`.
  - `backend/app/learning/` — Order-invariant Problem & Concept Mastery reducer (`mastery.py`), adaptive workout scheduler (`recommendations.py`), bounded LeetCode tag enrichment (`backfill.py`), and 8-dimension Interview Readiness engine (`readiness.py`).
  - `backend/app/rag/` — AST-assisted atomic insight chunker (`chunker.py`), validated `768d` embedding adapter (`embeddings.py`), deduplicating background/CLI indexer (`indexer.py`, `reindex.py`), and Hybrid RRF + metadata retriever (`retriever.py`).
  - `backend/app/mentor/` — Prompt-injection envelope (`UNTRUSTED_*`), strict Level `1–5` progression, multi-layer solution-leakage guardrails, citation allowlist validator (`policy.py`), Gemini mentor adapter (`provider.py`), and orchestration (`service.py`).

---

## 4. Supabase & PostgreSQL Architecture (`supabase/`)

- **Schema & Migrations (`0001`–`0010`):**
  - Core identity, catalogue, submissions (no code column), practice events, sync state (`0001`–`0004`).
  - Mistake taxonomy (`13` codes), immutable versioned `submission_analyses`, and `detected_mistakes` lifecycle (`0005`).
  - Normalized `topic_tag_mappings`, mastery ledger (`mastery_evidence_events`, `concept_mastery`, `concept_mastery_history`), adaptive recommendations, `llm_feedback`, and transactional RPCs (`0006`).
  - `knowledge_chunks` (`VECTOR(768)` + generated `TSVECTOR`), HNSW & GIN indexes, search-path fix, and idempotent upserts (`0007`–`0008`).
  - `mentor_sessions`, `mentor_messages`, atomic turn/progression RPCs, and `hybrid_search_knowledge_chunks` (`0009`).
  - `readiness_assessments`, single-use `extension_pairing_codes` + `claim_extension_pairing_code` RPC, and advisor covering index (`0010` — *pending Cloud push*).
- **Strict Isolation:** Every user-owned table enables PostgreSQL RLS with `TO authenticated` and `(select auth.uid()) = user_id`. Storage RPCs run `SECURITY INVOKER` unless explicitly gated `service_role`-only (`upsert_curated_knowledge_chunks`, `claim_extension_pairing_code`).

---

## 5. `pgvector` & Hybrid RAG Architecture

1. **Chunking:** Stores structured atomic learning notes (`dsa_curated`, `interview_rubric`, `verified_finding`, `aggregated_mistake`) deduplicated by SHA-256 `content_hash`, model, and embedding version. Raw submission code is never chunked.
2. **Embeddings:** Explicit `output_dimensionality=768` via `gemini-embedding-001`, validated for length `768`, finiteness, and non-zero norm before PostgreSQL insert.
3. **Hybrid Retrieval:** `hybrid_search_knowledge_chunks` executes top-25 dense cosine retrieval (`pgvector` HNSW) and top-25 sparse English full-text search (`GIN(fts)`), enforces ownership (`user_id IS NULL AND is_verified OR user_id = auth.uid()`) inside both CTEs, fuses ranks via Reciprocal Rank Fusion ($k=60$), and reranks in Python by problem concepts and active/reopened mistakes.
4. **Resilience:** When query embeddings are unavailable, `HybridRetriever` automatically executes sparse-only keyword search via `p_query_embedding IS NULL` without failing the user turn.

---

## 6. Tree-sitter & Deterministic AST Processing

- Source code enters `run_transient_analysis` as UTF-8 bytes (`<= 64 KiB`), canonicalized with LF line endings and SHA-256 hashed.
- `CppTreeSitterAdapter` (`tree-sitter==0.27.0`, `tree-sitter-cpp==0.23.4`) extracts structural metrics (function/loop/branch depths, bounds checks, nested linear scans, recursion guards, identifier patterns) and splits findings into `observed_evidence`, `inferred_risk`, and `uncertainty_note`.
- Repeated structural findings across `>= 2` distinct submissions promote `detected_mistakes` from `observing` to `open` (enforcing **1 failure != recurring weakness**).
- Both `POST /api/v1/submissions/{id}/analyse` and consented C++ `POST /api/v1/mentor/review` calls reuse `persist_transient_analysis_and_mistakes`.

---

## 7. Optional LLM Integration (`Gemini`)

- **Lazy Initialization:** `google-genai` is imported lazily behind `LLMProvider` and `MentorProvider` abstractions so FastAPI boots and deterministic/AST/mastery/readiness features run even with `GEMINI_API_KEY` unset or the SDK absent.
- **Safety Boundaries:**
  - Every Gemini call requires explicit user trigger/consent and respects per-minute rate limits (`LLM_RATE_LIMIT_PER_MINUTE`) + daily quotas (`LLM_DAILY_QUOTA_PER_USER=20`, `MENTOR_DAILY_QUOTA_PER_USER=30`, `COMBINED_AI_DAILY_QUOTA_PER_USER=45`).
  - `/analyse-llm` checks canonical code `SHA-256` against the immutable `submission_analyses` record (`409` on buffer mismatch).
  - Mentor responses pass structured Pydantic validation, server-side citation ID filtering against `allowed_chunk_ids`, and Tree-sitter/heuristic solution-leakage checks across Levels `1–3` with single retry + deterministic fallback.

---

## 8. Chrome Extension Communication & Auth Pairing

```mermaid
sequenceDiagram
  participant Web as Web App (/settings)
  participant API as FastAPI + Supabase
  participant Ext as Chrome Side Panel
  participant Page as LeetCode Tab (MAIN / ISOLATED)

  Note over Web,Ext: Zero plaintext pairing secret or AES key leaves the client
  Web->>Web: Generate codeId + AES-256-GCM key + encrypt JWT/refresh
  Web->>API: POST /api/v1/me/extension-pairing (SHA-256(codeId), ciphertext, iv)
  Ext->>API: POST /api/v1/extension/pairing/claim (codeId)
  API->>Ext: ciphertext + iv (RPC wipes row immediately)
  Ext->>Ext: Decrypt in WebCrypto, parse JWT exp, save session in chrome.storage.local
  Note over Ext,Page: Explicit action only (Get Hint / Analyse / Explain)
  Ext->>Page: chrome.runtime -> ISOLATED content script -> MAIN page-bridge (postMessage nonce)
  Page-->>Ext: Active editor code/language -> HTTPS POST to FastAPI (transient Option C)
```

- **Least-Privilege MV3:** Uses only `sidePanel`, `tabs`, `storage`, and `scripting` (plus deterministic public manifest `"key"` for stable ID `chrome-extension://nddkdoadlpbjclmnamkbfbdnebeodmmd` in unpacked builds).
- **Authoritative Metadata:** Active Chrome `tab.url` slug always takes precedence over transient DOM headings during SPA route transitions; slug changes clear cached sessions, manual code buffers, and stale problem titles immediately.

---

## 9. Option C Data Retention & Privacy Guarantees

- **Zero Raw Code Storage:** Neither `submissions`, `submission_analyses`, `llm_feedback`, `knowledge_chunks`, `mentor_messages`, nor `readiness_assessments` store raw source code columns or log code snippets.
- **In-Memory Zeroing:** `bytearray` code buffers are overwritten with zeros and cleared in `finally` blocks across success and error paths.
- **User Rights:** `GET /api/v1/me/export` (`FR-005`) exports user-scoped structured tables (including `mentor_messages` and `readiness_assessments`) excluding pairing secrets; `POST /api/v1/me/delete-account` (`FR-004`) supports `learning_data_only` and `full_account` deletion with explicit partial-failure reporting.

---

## 10. Environment, CORS & Deployment Architecture

- **Environment Contract:** All variables are documented in [.env.example](../.env.example), `backend/app/config.py`, and [extension/.env.example](../extension/.env.example).
- **CORS:** `ALLOWED_ORIGINS` explicitly lists allowed origins (default `http://localhost:3000`; add `chrome-extension://nddkdoadlpbjclmnamkbfbdnebeodmmd` for local extension dev). `ALLOWED_ORIGIN_REGEX` is disabled (`""`) by default.
- **Local vs Hosted:** Docker Compose runs `frontend` + `backend` locally (`docker-compose.yml`), connecting to Supabase Cloud (recommended) or optional local Supabase CLI. Production hosting on Vercel (`frontend`), Render (`backend`), and Supabase Cloud (`postgres`/`pgvector`/`auth`) is documented as the planned Sprint 7 deployment target and has not been provisioned live yet.
