# Coding Standards

Trackwise follows **Pony Tail** engineering discipline: write the smallest, clearest, most maintainable code that satisfies the requirement without speculative abstractions.

## Core Principles

1. **Reuse before writing:** Search the codebase first for existing helpers, schemas, UI components, and database queries.
2. **Simplicity over cleverness:** Prefer plain functions, composition, and early returns over unnecessary classes, factories, service wrappers, or generic frameworks built for one caller.
3. **Minimum code != minimum maintainability:** Never drop type annotations, input validation, error handling, accessibility, or tests to shrink line count.
4. **Standard library and native APIs first:** Use Python stdlib, Web Platform APIs (`<dialog>`, Popover API, native form validation, CSS Grid/Container Queries), and Postgres constraints before adding libraries.
5. **Mark intentional shortcuts:** If shipping a known-ceiling simplification (e.g., in-memory cache or O(n^2) pass on bounded input), add a `ponytail:` comment naming the ceiling and upgrade trigger.
6. **Delete dead code:** Remove obsolete code and unused exports instead of commenting them out.

## Library & Dependency Selection

- Prefer libraries already installed in the repo.
- Before adding a package, check maintenance health, security posture, license, Python/Node version compatibility, and frontend bundle impact.
- Never install two packages solving the same problem (e.g., one icon family only: `@phosphor-icons/react`).
- Commit lockfiles (`package-lock.json`, `uv.lock`) and justify any new dependency in the PR description.

## Language & Domain Conventions

### TypeScript / Next.js (`frontend/`)
- Strict TypeScript (`strict: true`); validate external boundaries with `zod` or shared typed contracts.
- Server Components by default; isolate interactive UI, `motion/react`, and browser APIs in `'use client'` leaf components.
- Follow `modern-web-guidance`, `design-taste-frontend` (landing/auth), `redesign-existing-projects` (app surfaces), and Mobbin (`best-practices`, `search`, `redesign-screen`) for evidence-backed UI decisions.
- Enforce dual-mode (light/dark) tokens, one accent color, `Geist` + `Geist Mono`, `@phosphor-icons/react`, zero em-dashes (`—`) in UI copy, and WCAG AA contrast.

### Python / FastAPI (`backend/`)
- Python 3.13+ type hints everywhere; validate API inputs/outputs and LLM JSON payloads with Pydantic v2.
- Format and lint strictly with `ruff`.
- Keep FastAPI routes thin; isolate pure deterministic analysis, AST parsing (Tree-sitter adapters), recommendation rules, RAG retrieval, and LLM provider adapters into focused modules.
- Never swallow exceptions silently; raise structured domain errors and log with correlation IDs.

### Chrome Extension (`extension/`)
- Manifest V3 only; use `async/await` for all `chrome.*` calls (`return true` in async `onMessage` listeners).
- Keep privileged extension APIs out of page context; validate every message between content scripts and any Monaco page bridge.

### SQL / Supabase (`supabase/`)
- Snake_case identifiers, UTC `TIMESTAMPTZ`, explicit foreign keys, check constraints, and query-matched indexes.
- Every user-owned table requires RLS (`TO authenticated` + `(select auth.uid()) = user_id`), `WITH CHECK` on updates, and `security_invoker = true` on views.
