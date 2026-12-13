# CI/CD Architecture

Trackwise uses **GitHub Actions** for Pull Request validation, static analysis, security scanning, and controlled deployments.

## Current Workflow Design (Guarded Activation)

Because the repository is initialized before app source code is scaffolded, workflows in [.github/workflows/](../../.github/workflows/) run repository-wide hygiene/security checks immediately and **automatically activate component jobs** as soon as each component's manifest exists:

| Workflow | Trigger | Current & Guarded Jobs |
|---|---|---|
| `ci.yml` | PRs to `main`, pushes to `main`, manual dispatch | Repo hygiene; activates `frontend` (`frontend/package.json`), `backend` (`backend/pyproject.toml`), `extension` (`extension/package.json`), and `database` (`supabase/migrations/` SQL checks) |
| `code-quality.yml` | PRs to `main`, pushes to `main` | Action/YAML hygiene; activates frontend ESLint/TS/coverage and backend `ruff` + `pytest --cov` |
| `security.yml` | PRs to `main`, pushes to `main`, weekly schedule | Gitleaks secret scan across repo history/PRs; activates `npm audit` and `uv`/`pip-audit` dependency checks when lockfiles exist |

## Component Validation Contracts

When each directory is scaffolded, it must expose standard scripts so CI works without custom overrides:

- **Frontend (`frontend/`):** `npm ci`, `npm run lint`, `npx tsc --noEmit`, `npm test`, `npm run build`
- **Backend (`backend/`):** `uv sync --locked`, `uv run ruff check .`, `uv run ruff format --check .`, `uv run pytest --cov`
- **Extension (`extension/`):** `npm ci`, `npm run lint`, `npx tsc --noEmit`, `npm test` (if configured), `npm run build`
- **Database (`supabase/`):** Migration ordering/syntax verification, schema consistency, and RLS policy tests against local Postgres/Supabase in CI when migrations exist.

## Workflow Security & Reliability Rules

- **Least-privilege permissions:** Declare minimal `permissions:` at workflow or job level (e.g., `contents: read`).
- **Immutable action pinning:** Pin third-party actions to full 40-character commit SHAs with version comments.
- **Timeouts:** Set explicit `timeout-minutes` on every job to prevent hung runners.
- **Concurrency:** Cancel superseded in-progress PR runs using `concurrency: { group: ..., cancel-in-progress: true }`.
- **Untrusted forks:** Never expose `GITHUB_TOKEN` write scopes or deployment secrets to `pull_request_target` or untrusted fork PRs.
- **Dependency caching:** Cache `npm` and `uv` caches via setup actions.

## Deployment & Rollback Policy (Planned Hosting)

Per [Trackwise_PRD.md](../../Trackwise_PRD.md) Section 10.4, initial deployment targets separate managed services:
- **Frontend:** Vercel (`frontend/`)
- **Backend:** Render or equivalent Python host (`backend/`)
- **Database/Auth/pgvector:** Supabase (`supabase/`)

**Deployment rules (to implement `deploy-staging.yml` and `deploy-production.yml` once environments are provisioned):**
1. **PRs validate only:** Never deploy production from PRs.
2. **Staging:** Merges to `main` may auto-deploy to a dedicated staging environment using GitHub Environment `staging` secrets.
3. **Production:** Deploy only via protected GitHub Environment `production` with required human reviewers and passing staging checks.
4. **Controlled migrations:** Run database migrations as an explicit step before/during coordinated backend rollout. Avoid destructive migrations (`DROP COLUMN`/`DROP TABLE`) in the same release as code still referencing old columns; use expand-and-contract migrations.
5. **Rollback procedures:**
   - **Frontend/Backend:** Re-deploy or promote the previous verified release/commit artifact in Vercel/Render.
   - **Database:** Keep backward-compatible migrations where practical; for breaking issues, roll back application code first, then apply a forward corrective migration rather than blindly resetting production state.
