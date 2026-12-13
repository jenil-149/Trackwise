# Security Standards

Trackwise handles private source code, learning histories, and authenticated AI interactions. Security controls must be enforced in backend code and database policies — never solely in the frontend, extension, or system prompts.

## 1. Authentication, Authorisation & RLS

- **Verify tokens server-side:** Validate Supabase JWTs in FastAPI for every protected request. Derive `user_id` exclusively from the verified token, never from request body/query parameters.
- **Supabase RLS everywhere:** Enable RLS on every table in exposed schemas (`public`).
  - Use `TO authenticated` combined with `(select auth.uid()) = user_id` (and `WITH CHECK ((select auth.uid()) = user_id)` on `UPDATE`).
  - Never use deprecated `auth.role()` or user-editable `user_metadata` in authorization checks.
  - Create views with `WITH (security_invoker = true)` and keep privileged functions out of exposed schemas.
- **Anti-IDOR testing:** Every new user-owned endpoint or table requires automated tests attempting cross-user read and write access.

## 2. Untrusted Input, Code Safety & Prompt Injection

- **Never execute user code:** Do not compile, `eval`, or execute user-submitted code inside the Next.js or FastAPI processes. Perform static parsing only (Tree-sitter).
- **Prompt injection boundary:** Treat user source code, code comments, problem descriptions, external sync metadata, and retrieved RAG chunks as **untrusted data**, never instructions.
  - Separate system/policy instructions from untrusted content structurally in provider payloads.
  - Validate structured LLM outputs with Pydantic AND deterministic policy checks (e.g., hint-leakage checks) before returning or storing.
- **Progressive hint enforcement:** Maintain and enforce `hint_level` (`1–5`) on the server; do not rely on client-supplied flags or prompt wording alone.

## 3. User-Scoped RAG & Data Privacy

- **Mandatory ownership filtering:** All `knowledge_chunks` queries over private history must filter `user_id = <authenticated_user_id>` (or explicitly verified public records `user_id IS NULL AND is_verified = true`) before/during vector retrieval.
- **Data minimisation & retention:** Do not silently transmit or persist full editor code without explicit user action and disclosed retention settings.
- **No unconsented model training:** Never mix private user submissions into shared training corpora without explicit opt-in and provenance tracking.
- **Redacted observability:** Log correlation IDs, latency, and token estimates — never secrets, auth headers, or unnecessary private source code.

## 4. Secrets, Abuse Controls & Supply Chain

- **Zero secrets in client bundles:** `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`, `GEMINI_API_KEY`, and signing keys stay strictly server-side (`backend/` or protected server runtime). Never put secrets in `NEXT_PUBLIC_*` or `extension/`.
- **Rate & size limits:** Apply request payload size limits, provider timeouts, and per-user rate limits on analysis, sync, and mentor endpoints.
- **Dependency & secret hygiene:** Scan commits/PRs with Gitleaks (`security.yml`), run dependency audits (`npm audit`, `pip-audit`) periodically or before releases, and commit pinned lockfiles.
