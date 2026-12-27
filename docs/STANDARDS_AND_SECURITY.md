# Coding & Security Standards

Supplements root [AGENTS.md](../AGENTS.md) without repeating stack or workflow rules.

## Coding Discipline

- **Reuse first, smallest clean diff:** Prefer plain functions, stdlib, Web Platform APIs (`<dialog>`, Popover, CSS Grid), and Postgres constraints over wrappers or extra dependencies.
- **Mark intentional limits:** Add a `ponytail:` comment naming the ceiling and upgrade trigger for bounded simplifications (e.g., in-memory limiter).
- **Zero dead code:** Delete obsolete files/exports instead of commenting them out.
- **Dependencies:** Commit lockfiles (`package-lock.json`, `uv.lock`). Never install two packages for the same job (single icon family: `@phosphor-icons/react`).
- **Domain style:**
  - `frontend/`: strict TypeScript, Server Components by default, `useSyncExternalStore` for `localStorage`/`matchMedia`/URL reads, no `setState` synchronously inside `useEffect`, Sky & Canvas tokens from [DESIGN_SYSTEM.md](./DESIGN_SYSTEM.md).
  - `backend/`: Python 3.13 typing, Pydantic v2 contracts, thin routes, `ruff` clean, structured errors with correlation IDs.
  - `extension/`: MV3 only, `async/await` `chrome.*`, `return true` for async `onMessage`, validated `postMessage` origin/channel, zero secrets.
  - `supabase/`: UTC `TIMESTAMPTZ`, explicit FKs and check constraints, query-matched indexes, views with `security_invoker = true`.

## Security Checklist

1. **Auth & ownership:** Verify Supabase JWTs in FastAPI; derive `user_id` strictly from the verified token. Never trust client-supplied `user_id`.
2. **RLS everywhere:** Enable RLS on every `public` table with `TO authenticated` + `(select auth.uid()) = user_id` (`WITH CHECK` on `UPDATE`). Never use deprecated `auth.role()` or editable `user_metadata`.
3. **Code safety & prompt injection:** Static AST parsing only — never `eval`/compile user code. Wrap untrusted inputs in nonced `<UNTRUSTED_*>` XML envelopes; validate LLM outputs with Pydantic and server-side leakage/citation checks.
4. **User-scoped RAG:** Filter `(user_id IS NULL AND is_verified = TRUE) OR user_id = auth.uid()` inside dense and sparse SQL CTEs. Never embed raw source code or every chat turn.
5. **Secrets & redaction:** Keep `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`, `GEMINI_API_KEY`, and `SUPABASE_JWT_SECRET` server-only. Redact code/pairing fields from `422` errors and logs.
6. **Abuse & supply chain:** Enforce payload caps, timeouts, sliding-window limits, daily AI quotas, Gitleaks full-history scans, and `npm audit` / `pip-audit` (`security.yml`).
