# Supabase & Database Agent Instructions (`supabase/`)

Domain-specific rules for PostgreSQL schema design, migrations, Row-Level Security (RLS), Auth, and `pgvector`. Inherit all universal rules from root [AGENTS.md](../AGENTS.md).

## 1. Required Skills

Read and apply these skills before writing or modifying any SQL, migration, RLS policy, index, view, or Postgres function:
- **`supabase`:** Auth/JWT security checklist, RLS pitfalls, Data API exposure, CLI/MCP migration workflow.
- **`supabase-postgres-best-practices`:** Query performance, connection management, schema design, indexing, locking, and RLS optimization.

## 2. Schema & Migration Rules

- **Inspect before creating:** Check existing tables, columns, and types before adding anything. Do not create duplicate concepts or migrate away from Supabase PostgreSQL/Auth.
- **Imperative vs. declarative workflow:** Keep migrations ordered, reviewed, and safe to apply (`supabase migration new <name>` or `supabase/schemas/` if declarative schema is adopted). Never run destructive migrations (`DROP TABLE`, column removal, irreversible type narrowing) without an explicit migration and rollback plan.
- **Timestamps & IDs:** Store all timestamps in UTC (`TIMESTAMPTZ`). Use foreign keys, check constraints, and stable external-provider unique constraints (`(provider, external_id)` / `(user_id, provider, external_submission_id)`) for idempotent sync.
- **Versioning & provenance:** Version analysis outputs (`submission_analyses.analyser_version`), learner mastery rule/model versions, and knowledge-chunk embedding models. Verify exact embedding dimensions from the chosen provider before defining `VECTOR(n)` columns.
- **Knowledge chunks (`pgvector`):** Public curated knowledge (`user_id IS NULL`) must be explicitly verified/separated from private user chunks (`user_id = (select auth.uid())`). Add HNSW/IVFFlat indexes and metadata indexes (`user_id`, `category`) matched to actual queries.

## 3. Mandatory RLS & Security Checklist

1. **Enable RLS** on every table in exposed schemas (`public`).
2. **Never use `auth.role()`** (deprecated and unsafe with anonymous sign-ins) and never use `user_metadata` in authorization checks (user-editable). Use `app_metadata` if claims are needed.
3. **Never rely on `TO authenticated` alone** — always pair with an ownership predicate:
   ```sql
   CREATE POLICY "owner_select" ON table_name FOR SELECT
   TO authenticated USING ((select auth.uid()) = user_id);
   ```
4. **Updates require `SELECT`, `USING`, and `WITH CHECK`:** Include both `USING` and `WITH CHECK` on `UPDATE` policies so rows cannot be reassigned to another `user_id`.
5. **Views & functions:** Create views with `WITH (security_invoker = true)`. Prefer `SECURITY INVOKER` functions; never place `SECURITY DEFINER` helpers in `public` without explicit `auth.uid()` enforcement and non-exposed schema placement.
6. **Mandatory RLS tests:** Every new user-owned table must ship with tests proving User A cannot read, insert, update, or delete User B's rows.
7. **Current schema state:** Migrations `0001`–`0013` exist in `supabase/migrations/` (see [DATABASE_DESIGN.md](../docs/architecture/DATABASE_DESIGN.md)) and are verified on PostgreSQL 17 with pgTAP RLS tests in CI (`ci.yml`). Never claim a migration is applied on Supabase Cloud without explicit verification.
