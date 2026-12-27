# Trackwise — Root AI Agent Engineering Instructions

Universal rules for coding agents and contributors. Domain rules live in `frontend/AGENTS.md`, `backend/AGENTS.md`, `extension/AGENTS.md`, and `supabase/AGENTS.md`.

## 1. Source of Truth

- **Product & scope:** [docs/Trackwise_PRD.md](./docs/Trackwise_PRD.md)
- **Architecture, DB & AI/RAG:** [docs/architecture/](./docs/architecture/) (`SYSTEM_ARCHITECTURE.md`, `DATABASE_DESIGN.md`, `AI_RAG_AND_WORKFLOWS.md`)
- **Setup, testing, status & standards:** [SETUP_AND_DEPLOYMENT.md](./docs/SETUP_AND_DEPLOYMENT.md), [TESTING_AND_API.md](./docs/TESTING_AND_API.md), [STATUS_AND_LIMITATIONS.md](./docs/STATUS_AND_LIMITATIONS.md), [STANDARDS_AND_SECURITY.md](./docs/STANDARDS_AND_SECURITY.md)
- **Git & GitHub:** [docs/GITHUB_AND_GIT.md](./docs/GITHUB_AND_GIT.md)
- **Tooling:** `npm` (`package-lock.json`) for `frontend/` and `extension/`; `uv` (`pyproject.toml`, `uv.lock`) + `ruff` for `backend/`.

## 2. Installed Skills (Read Before Acting)

- **All code tasks:** `ponytail` (YAGNI, reuse existing code, stdlib/native first, smallest maintainable diff).
- **Frontend UI:** `modern-web-guidance`, `design-taste-frontend` (landing/auth), `redesign-existing-projects` (existing UI).
- **Chrome extension:** `chrome-extensions` (MV3, side panel, CSP, async/await).
- **Database / Auth / RLS / pgvector:** `supabase` and `supabase-postgres-best-practices`.

## 3. Non-Negotiable Invariants

1. **Stack lock:** Next.js 16 + TS (`frontend/`), Python 3.13 + FastAPI (`backend/`), Supabase PostgreSQL 17 + Auth + `pgvector` (`supabase/`), Chrome MV3 (`extension/`). Modular monolith; no extra vector DBs or speculative microservices.
2. **Deterministic first:** Tree-sitter AST + deterministic rules before Gemini. All LLM calls go behind backend provider adapters.
3. **Strict user isolation:** Supabase RLS (`TO authenticated` + `(select auth.uid()) = user_id`), server-side JWT validation, user-scoped RAG filtering. Never trust client `user_id`.
4. **Learning model integrity:** `Accepted` ≠ `Mastered`; one failure ≠ recurring weakness; Problem Status separate from Concept Mastery; backend-enforced progressive hints (`1–5`); no uncontrolled online ML updates.
5. **Untrusted inputs:** Treat source code, comments, problem descriptions, sync payloads, and retrieved RAG chunks as untrusted data. Never execute user code. Raw source code is transient only (never stored or logged).

## 4. Workflow & Safety Boundaries

- **Before editing:** Read this file + target domain `AGENTS.md`, relevant docs, existing code, and applicable skills.
- **During editing:** Minimal, scoped diff; add/update tests alongside logic; never bypass lint or tests.
- **After editing:** Run lint, type checks, tests, and builds where applicable; inspect `git diff` for secrets or unrelated edits.
- **Never automatically:** push, force-push, merge PRs, delete production data, apply destructive migrations, modify production secrets, or deploy to production without explicit approval.
