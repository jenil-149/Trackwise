# Architecture Decisions (ADRs)

Record of foundational architectural and engineering decisions for Trackwise, consolidated from [Trackwise_PRD.md](../Trackwise_PRD.md) (Section 10 & 24) and repository setup choices. Update via PR with a new ADR entry before changing any locked technology boundary.

## ADR Index

| ID | Decision | Status |
|---|---|---|
| ADR-001 | Modular monolith (Next.js + FastAPI) over microservices | Accepted |
| ADR-002 | Keep Supabase PostgreSQL, Auth, and `pgvector` | Accepted |
| ADR-003 | Deterministic analysis first; LLM behind provider adapter (Gemini) | Accepted |
| ADR-004 | Separate Problem Status, Concept Mastery, and Workload Scheduling | Accepted |
| ADR-005 | Pure GitHub Flow (`main` only) with `npm` + `uv` + Ruff | Accepted |
| ADR-006 | Frontend UI & Anti-Slop Stack (Tailwind v4 + customized shadcn/ui + Phosphor + Geist) | Accepted |

---

## ADR-001: Modular Monolith + Focused Python Analysis Service
- **Context:** Trackwise needs a responsive web UI (Next.js/TS) alongside Python-native AST parsing (Tree-sitter), deterministic mastery/readiness engines, Hybrid RAG, and mentor guardrails.
- **Decision:** Keep Next.js (`frontend/`) as the web app and FastAPI (`backend/`) as a single modular Python service, with Chrome MV3 (`extension/`) as a thin companion client.
- **Consequences:** Avoids premature distributed systems overhead while keeping Python ML/parsing isolated cleanly.

## ADR-002: Supabase PostgreSQL, Auth, and `pgvector`
- **Context:** Trackwise requires relational source-of-truth tables, user authentication, strict Row-Level Security, and semantic retrieval.
- **Decision:** Standardize on Supabase PostgreSQL + Supabase Auth + `pgvector` (`supabase/`). Do not migrate to Neon or add Pinecone/Qdrant/Weaviate at MVP stage.
- **Consequences:** Single data platform, simpler RLS isolation across relational and vector records; revisit dedicated vector store only when measured scale demands it.

## ADR-003: Deterministic Analysis Before Generative AI
- **Context:** Relying purely on LLM prompts for mistake detection and hints risks hallucinations, high cost, and hint leakage.
- **Decision:** Run Tree-sitter AST feature extraction and deterministic rules first; place Gemini behind a backend provider adapter with server-side hint-level enforcement and structured output validation.
- **Consequences:** Reproducible versioned analyses (`analyser_version`), graceful outage fallbacks, and swappable LLM providers.

## ADR-004: Evidence-Based Learning Model Separation
- **Context:** Treating `Accepted` as `Mastered` or running blind SM-2 repeats undermines real interview readiness.
- **Decision:** Track Problem Status separately from Concept Mastery (including `Unknown / Insufficient Evidence`), require repeated evidence before marking recurring mistakes, separate memory intervals from workload balancing, and keep mastery/readiness calculations deterministic and evidence-backed (deferring standalone `scikit-learn` predictive ML).
- **Consequences:** Higher data-model discipline, but trustworthy, explainable recommendations.

## ADR-005: Pure GitHub Flow & Locked Tooling (`npm`, `uv`, `Ruff`)
- **Context:** Repository is greenfield; contributors and AI coding agents need fast, unambiguous, reproducible tooling.
- **Decision:** Use pure GitHub Flow (`main` + short-lived Conventional Commit branches, no `develop`), `npm` (`package-lock.json`) for Node/TS, and `uv` (`uv.lock`) + `ruff` for Python 3.13, matching local environment capabilities.
- **Consequences:** Zero extra package-manager friction and single-branch integration clarity.

## ADR-006: Frontend UI & Anti-Slop Design System
- **Context:** Generic LLM-generated UIs suffer from inconsistent styling, accessibility gaps, and templated "AI slop" patterns.
- **Decision:** Standardize `frontend/` on Tailwind v4 + customized `shadcn/ui` (Radix primitives), `motion/react`, `@phosphor-icons/react` (single icon family), and `Geist` / `Geist Mono`, governed by `modern-web-guidance`, `design-taste-frontend`, and `redesign-existing-projects`.
- **Consequences:** Cohesive dual-mode UI, accessible native primitives, and consistent visual identity across marketing and product views.

## Implementation Decisions Resolved After PRD Section 25
- **Code retention policy (Sprint 2, Option C):** Raw submitted source code is analysed transiently in memory (`finally`-cleared) and never persisted in Postgres or logs; structured AST features, hashes, findings, and versions are stored instead.
- **First analysed programming language (Sprint 2):** C++ (`tree-sitter-cpp`) behind a language-independent `LanguageAdapter` protocol (`Python` / `TypeScript` adapters follow in later sprints).
- **Embedding model & vector dimension (Sprint 4 target):** `gemini-embedding-001` with `output_dimensionality=768` (`VECTOR(768)` in `knowledge_chunks`).
- **Deferred standalone predictive ML (Sprint 7 revision):** Removed premature `scikit-learn` model training, `0011_model_registry.sql`, and synthetic-data predictive inference; Sprint 7 centers on RAG/LLM evaluation, hybrid retrieval tuning, prompt versioning, guardrails, token/cost monitoring, feedback/dataset quality, and deployment readiness using deterministic offline CI checks.
