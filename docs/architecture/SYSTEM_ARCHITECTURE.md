# Trackwise System Architecture

Authoritative technical architecture reference for Trackwise across the web app, FastAPI backend, Chrome MV3 extension, Supabase PostgreSQL + `pgvector`, Tree-sitter analysis, and optional Gemini AI integration.

---

## 1. High-Level System Architecture

```mermaid
flowchart TB
    User["Learner (Browser)"]
    Web["Next.js 15 App Router<br/>frontend/ (React 19, TypeScript, Tailwind v4)"]
    Ext["Chrome MV3 Side Panel<br/>extension/ (Vite, React, TypeScript)"]
    LC["LeetCode Tab<br/>(MAIN page-bridge + ISOLATED content script)"]
    Auth["Supabase Auth<br/>(JWT / PKCE)"]
    API["FastAPI Modular Monolith<br/>backend/app/main.py (Python 3.13)"]
    AST["Local AST Pipeline<br/>Tree-sitter C++ (in-memory only)"]
    DB[("Supabase PostgreSQL<br/>+ pgvector (768d) + English FTS")]
    Gemini["External: Google Gemini API<br/>(Optional: Flash-Lite & embedding-001)"]

    User --> Web
    User --> Ext
    Ext <-->|"Explicit action only<br/>postMessage nonce"| LC
    Web -->|"PKCE / Email Auth"| Auth
    Ext -->|"AES-GCM pairing or Email Auth"| Auth
    Web -->|"SSR Internal URL / Browser CORS<br/>Bearer JWT"| API
    Ext -->|"HTTPS Bearer JWT"| API
    API -->|"HS256 / JWKS verify"| Auth
    API -->|"Sync in-memory bytearray<br/>(zeroed in finally)"| AST
    API -->|"RLS-forwarded User JWT<br/>(Service role: curated & pairing RPCs)"| DB
    API -.->|"Optional, consent-gated<br/>lazy google-genai SDK"| Gemini
    API -.->|"Background task:<br/>knowledge chunk indexing"| DB
```

- **Solid arrows** represent synchronous request/response paths.
- **Dashed arrows** represent optional external API calls or background tasks (`BackgroundTasks`).
- **Local processing:** Tree-sitter C++ AST parsing and deterministic rule evaluation run entirely in memory inside FastAPI without calling external services or persisting source code.

---

## 2. Technology Stack

| Layer | Technology | Responsibility | Status |
|---|---|---|---|
| Frontend | Next.js 15.5 (App Router), React 19, TypeScript, Tailwind CSS v4, `Geist` / `Geist Mono`, `@phosphor-icons/react` | Web UI, SSR pages, dashboard, workout, `/mentor` RAG chat, readiness, settings | Implemented |
| Backend | Python 3.13, FastAPI, Pydantic v2, `httpx`, `pyjwt[crypto]`, `uv`, `ruff` | REST API, JWT auth, rate limiting, deterministic learning & readiness engines | Implemented |
| Database | Supabase PostgreSQL (`0001`–`0011`), RLS | Relational persistence, transactional RPCs, immutable audit logs | Implemented (`0001`–`0011` Applied Cloud) |
| Vector Search | `pgvector` (`VECTOR(768)`, HNSW cosine index) | Dense semantic retrieval over knowledge chunks | Implemented |
| Sparse Search | PostgreSQL `TSVECTOR` (`english`, GIN index) | Keyword full-text retrieval fused via RRF ($k=60$) | Implemented |
| AI / Embeddings | Google `google-genai` (`gemini-2.5-flash-lite`, `gemini-embedding-001`) | Optional code feedback, Mentor hints/Q&A, `768d` embeddings | Implemented (optional/lazy) |
| Code Parsing | `tree-sitter==0.27.0`, `tree-sitter-cpp==0.23.4` | Deterministic C++ structural metrics & pattern findings | Implemented |
| Extension | Chrome Manifest V3, TypeScript, React, Vite | LeetCode side-panel companion (hints, analysis, explanation) | Implemented (manual live E2E pending) |
| ML Training | `scikit-learn` baseline models | Predictive ML over live history | Deferred (not implemented) |

---

## 3. Component Dependency Diagram

```mermaid
flowchart LR
    subgraph Client["Clients"]
        FE["frontend/src/lib/api.ts<br/>+ Workspace Components"]
        EX["extension/src/sidepanel/lib/api.ts<br/>+ service-worker.ts"]
    end

    subgraph API["backend/app/"]
        Main["main.py<br/>Routes + RequestGuardMiddleware"]
        Auth["auth.py<br/>AuthenticatedUser"]
        RL["rate_limit.py<br/>SlidingWindowRateLimiter"]
        Analysis["analysis/<br/>pipeline, cpp_adapter, rules,<br/>recurrence, persistence, llm_gemini"]
        Learning["learning/<br/>mastery, recommendations,<br/>orchestrator, readiness, backfill"]
        RAG["rag/<br/>chunker, embeddings,<br/>indexer, retriever"]
        Mentor["mentor/<br/>policy, provider, service"]
        Prompts["prompts/<br/>few_shot, context"]
        Store["storage.py<br/>TrackwiseStore Protocol"]
        SB["SupabaseStore<br/>(PostgREST + RPCs)"]
        Mem["InMemoryStore<br/>(Tests & Offline Dev)"]
    end

    FE --> Main
    EX --> Main
    Main --> Auth
    Main --> RL
    Main --> Analysis
    Main --> Learning
    Main --> RAG
    Main --> Mentor
    Mentor --> RAG
    Mentor --> Prompts
    Mentor --> Analysis
    Analysis --> Prompts
    Learning --> Store
    Analysis --> Store
    RAG --> Store
    Mentor --> Store
    SB -.->|"implements"| Store
    Mem -.->|"implements"| Store
```

---

## 4. Key Classes, Protocols & Modules

### Backend (`backend/app/`)

| Component | File | Responsibility | Key Dependencies |
|---|---|---|---|
| `Settings`, `is_llm_configured`, `is_embedding_configured` | `backend/app/config.py` | Env configuration with placeholder guard; keeps Gemini optional | `pydantic-settings` |
| `AuthenticatedUser`, `get_current_user` | `backend/app/auth.py` | Validates Supabase HS256 / JWKS JWTs; derives `user_id` strictly server-side | `pyjwt[crypto]`, `httpx` |
| `SlidingWindowRateLimiter` | `backend/app/rate_limit.py` | Per-user sliding-window limits (`analysis`, `llm`, `embedding`, `pairing`, `privacy`) | stdlib |
| `TrackwiseStore` (Protocol) | `backend/app/storage.py` | Unified async storage contract implemented identically by `SupabaseStore` and `InMemoryStore` | `httpx`, `schemas.py` |
| `CppTreeSitterAdapter` | `backend/app/analysis/cpp_adapter.py` | Parses C++ AST in memory (`<= 64 KiB`), extracts loop/branch/recursion metrics | `tree-sitter`, `tree-sitter-cpp` |
| `run_transient_analysis` | `backend/app/analysis/pipeline.py` | Canonicalizes LF line endings, SHA-256 hashes code, zeroes `bytearray` in `finally` | `cpp_adapter.py`, `rules.py` |
| `persist_transient_analysis_and_mistakes` | `backend/app/analysis/persistence.py` | Shared helper persisting immutable analysis, mistake recurrence, mastery refresh, and async RAG index | `storage.py`, `recurrence.py`, `learning/` |
| `LLMProvider` / `GeminiLlmProvider` | `backend/app/analysis/providers/` | Optional lazy `google-genai` adapter for consented `/analyse-llm` (`llm-v2`) | `google-genai` (lazy), `prompts/` |
| `recalculate_and_persist_mastery`, `sync_and_build_workout` | `backend/app/learning/orchestrator.py` | Order-invariant mastery recalculation and parallelized (`asyncio.gather`) adaptive workout sync | `mastery.py`, `recommendations.py`, `storage.py` |
| `evaluate_readiness_dimensions` | `backend/app/learning/readiness.py` | Deterministic 8-dimension competency rubric (no composite hiring score) | `schemas.py` |
| `KnowledgeChunkDraft`, `build_analysis_finding_chunks` | `backend/app/rag/chunker.py` | Atomic SHA-256 deduplicated insight chunks (zero raw source code) | `schemas.py` |
| `EmbeddingProvider` / `GeminiEmbeddingProvider` | `backend/app/rag/embeddings.py` | Validates 768d finite non-zero vectors from `gemini-embedding-001` with retries | `google-genai` (lazy) |
| `HybridRetriever` | `backend/app/rag/retriever.py` | Dense + sparse RRF (`k=60`) via RPC with metadata reranking and sparse-only fallback | `embeddings.py`, `storage.py` |
| `MentorService` | `backend/app/mentor/service.py` | Progressive L1–5 hints, consented code review, persistent `/mentor` RAG Q&A (`session_type='chat'`) | `policy.py`, `provider.py`, `HybridRetriever`, `prompts/` |
| `FEW_SHOT_LIBRARY`, `select_few_shot_examples` | `backend/app/prompts/few_shot.py` | Budget-bounded task/concept/hint-level few-shot selector | stdlib |
| `format_deterministic_findings_json`, `format_mistake_context_line` | `backend/app/prompts/context.py` | Full structured findings serializer & `SINGLE_SIGHTING_NOT_RECURRING` labeler | `schemas.py` |

### Frontend (`frontend/src/`)

| Component | File | Responsibility | Key Dependencies |
|---|---|---|---|
| `apiFetch`, `ApiError` | `frontend/src/lib/api.ts` | Authenticated backend fetch wrapper for SSR and browser clients | `fetch` |
| `AppShell`, `AppNav` | `frontend/src/components/ui/app-shell.tsx` | Grouped sidebar workspace shell and responsive mobile drawer | `@phosphor-icons/react` |
| `DashboardPanel`, `ActivityHeatmap` | `frontend/src/components/dashboard-panel.tsx`, `activity-heatmap.tsx` | Consolidated metrics, brand-tint current-month heatmap (Month/Year toggle, fixed height), concepts, trends | `status-badge.tsx`, `primitives.tsx` |
| `WorkoutPanel` | `frontend/src/components/workout-panel.tsx` | Workload-capped daily queue, overdue backlog, pull/skip/complete/defer flows | `status-badge.tsx`, `api.ts` |
| `MentorDrawer` | `frontend/src/components/mentor-drawer.tsx` | Native `<dialog>` contextual L1–5 hint & transient code review drawer (`session_type='hint'`) | `api.ts` |
| `RagChatWorkspace` | `frontend/src/components/rag-chat-workspace.tsx` | Gemini-style `/mentor` chat backed by `mentor_sessions` (`session_type='chat'`), lazy load, rename/delete, optional legacy import | `api.ts` |
| `ReadinessWorkspace` | `frontend/src/components/readiness-workspace.tsx` | Collapsible approach reflection form and 2-column 8-dimension rubric grid | `api.ts`, `primitives.tsx` |
| `MistakeHistoryPanel` | `frontend/src/components/mistake-history-panel.tsx` | Recurring vs `observing` mistakes, humanized labels, concise findings, collapsible evidence | `status-badge.tsx` |
| `ExtensionConnectPanel`, `AccountPrivacyPanel` | `frontend/src/components/extension-connect-panel.tsx`, `account-privacy-panel.tsx` | WebCrypto AES-256-GCM pairing generation, `FR-005` export, `FR-004` deletion | WebCrypto, `api.ts` |

### Chrome Extension (`extension/src/`)

| Component | File | Responsibility | Key Dependencies |
|---|---|---|---|
| Background worker | `extension/src/background/service-worker.ts` | Authoritative `tab.url` slug sync, dynamic bridge injection retry, side-panel trigger | Chrome MV3 APIs |
| Content script & bridge | `extension/src/content/content-script.ts`, `page-bridge.ts`, `editor-detector.ts` | `ISOLATED` ↔ `MAIN` origin/channel-checked `postMessage` extraction (`monaco`, AMD, React Fiber, CodeMirror, `.view-lines`) | DOM / `window.postMessage` |
| Side panel UI | `extension/src/sidepanel/App.tsx` | Three-tab companion (**Get Hint**, **Analyse Code**, **Explain**) + manual paste fallback | `lib/api.ts`, `lib/auth.ts`, `lib/storage.ts` |

---

## 5. Class & Protocol Relationship Diagram

```mermaid
classDiagram
    class TrackwiseStore {
        <<Protocol>>
        +get_problem(user, problem_id)
        +list_mentor_sessions(user, session_type, limit, offset)
        +create_chat_session(user, title, concept_key, problem_id)
        +append_chat_turn(user, session_id, question_preview, ...)
        +delete_mentor_session(user, session_id)
        +hybrid_search_knowledge_chunks(user, ...)
    }
    class SupabaseStore {
        -rest_url: str
        -http_client: AsyncClient
        +_user_headers(user)
    }
    class InMemoryStore {
        +mentor_sessions: dict
        +mentor_messages: list
        +knowledge_chunks: list
    }
    class EmbeddingProvider {
        <<Protocol>>
        +embed_texts(texts) list~list~float~~
    }
    class GeminiEmbeddingProvider {
        +model_version: "gemini-embedding-001"
        +dimension: 768
    }
    class LLMProvider {
        <<Protocol>>
        +generate_feedback(...) LlmProviderResult
    }
    class GeminiLlmProvider {
        +model_version: "gemini-2.5-flash-lite"
        +prompt_version: "llm-v2"
    }
    class MentorService {
        -store: TrackwiseStore
        -retriever: HybridRetriever
        -mentor_provider: MentorProvider
        +provide_hint(...)
        +review_code(...)
        +answer_rag_question(...)
    }
    class HybridRetriever {
        -store: TrackwiseStore
        -embedding_provider: EmbeddingProvider
        +retrieve(...) HybridRetrievalResult
    }

    TrackwiseStore <|.. SupabaseStore
    TrackwiseStore <|.. InMemoryStore
    EmbeddingProvider <|.. GeminiEmbeddingProvider
    LLMProvider <|.. GeminiLlmProvider
    MentorService --> TrackwiseStore
    MentorService --> HybridRetriever
    HybridRetriever --> TrackwiseStore
    HybridRetriever --> EmbeddingProvider
```

---

## 6. Related Documentation

- [Database Design & ER Diagram](./DATABASE_DESIGN.md)
- [AI & Hybrid RAG Architecture](./AI_RAG_ARCHITECTURE.md)
- [End-to-End Workflows](./WORKFLOWS.md)
- [Implementation Status](../engineering/IMPLEMENTATION_STATUS.md)
- [Known Limitations](../KNOWN_LIMITATIONS.md)
