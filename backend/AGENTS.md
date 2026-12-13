# Backend Agent Instructions (`backend/`)

Domain-specific rules for the Trackwise Python 3.13 + FastAPI analysis, ML, RAG, and mentor-policy service. Inherit all universal rules from root [AGENTS.md](../AGENTS.md).

## 1. Locked Backend Stack

- **Runtime & tooling:** Python 3.13, `uv` (`pyproject.toml`, `uv.lock`), `ruff` (lint + format), `pytest` + coverage.
- **Web & validation:** FastAPI + Pydantic v2 typed request/response contracts.
- **Parsing & ML:** Tree-sitter behind language adapters, `scikit-learn` for interpretable baseline models.
- **Database & RAG:** Supabase PostgreSQL + `pgvector` (no separate vector DB).
- **LLM provider:** Gemini behind an internal provider adapter interface (easily swappable, server-side secrets only).

## 2. Required Skills

- **`ponytail`:** Keep services as clean, focused modules inside a modular monolith. No abstract factory hierarchies or premature microservices.
- **`supabase` & `supabase-postgres-best-practices`:** Follow security, JWT validation, connection pooling, and query-indexing guidance when querying Postgres or calling Supabase APIs.

## 3. Security, AI Guardrails & Learning Engine Rules

- **Auth & ownership:** Verify Supabase JWTs on every protected endpoint and derive `user_id` strictly from the verified token — never trust a `user_id` in request payloads or query params. Enforce user ownership in queries and rely on RLS where user-scoped clients are used.
- **Code safety:** Never execute, compile, or `eval` user-submitted code in the FastAPI process. Treat source code, comments, problem descriptions, sync payloads, and retrieved RAG chunks as untrusted data.
- **Deterministic before generative:** Run parser/AST feature extraction and rule-based checks first. Store `analyser_version` with every `submission_analyses` record so results are reproducible.
- **Progressive hint policy (server-enforced):**
  - Enforce allowed `hint_level` (`1–5`) in backend state and validate structured LLM output before returning to clients.
  - Block or retry responses that leak full algorithms or code solutions at lower hint levels.
  - State uncertainty explicitly when evidence is incomplete; never fabricate past attempts not present in retrieved records.
- **User-scoped RAG:** Apply strict `user_id` (or public `user_id IS NULL AND is_verified = true`) filters before/during pgvector retrieval. Do not auto-embed raw code submissions or every chat turn.
- **Controlled ML lifecycle:** Never update production model weights online from live submissions. Train offline on consented, versioned datasets with chronological splits and deploy only after beating the rule baseline on held-out metrics.
- **Reliability & cost controls:** Enforce request size limits, per-user rate limits, provider timeouts, and structured error handling with correlation IDs (without logging secrets or unnecessary private source code). Ensure sync and practice-event ingestion are idempotent.

## 4. Verification Before Done

Run in `backend/` after edits (once scaffolded):
- Lint & format check: `uv run ruff check .` and `uv run ruff format --check .`
- Tests & coverage: `uv run pytest`
- Security/regression checks for IDOR, cross-user RAG isolation, hint leakage, duplicate sync, and provider failure fallback.
