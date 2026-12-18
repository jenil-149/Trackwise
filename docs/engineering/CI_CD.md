# CI/CD Architecture

Trackwise uses **GitHub Actions** for Pull Request validation, security scanning, and Chrome extension ZIP packaging.

## Active Workflows

| Workflow | Trigger | Automatic vs. Manual | Verified Jobs |
|---|---|---|---|
| [`ci.yml`](../../.github/workflows/ci.yml) | PRs to `main`, pushes to `main`, `workflow_dispatch` | **Automatic** on PR/push; also manually dispatchable | **Preflight & Hygiene** (required files, zero committed `.env`, YAML validation); **Frontend** (`npm ci`, `eslint`, `tsc --noEmit`, Vitest, `next build`); **Backend** (`uv sync --locked --dev`, `ruff check`, `ruff format --check`, deterministic offline `pytest`); **Extension** (`npm ci`, `eslint`, `tsc --noEmit`, Vitest, `npm run build`); **Database** (migration filename/ordering checks) |
| [`security.yml`](../../.github/workflows/security.yml) | PRs to `main`, pushes to `main`, `workflow_dispatch` | **Automatic** on PR/push; also manually dispatchable | **Secret Scan (Gitleaks)** across commits/PRs to prevent leaked keys or `.env` secrets |
| [`extension-release.yml`](../../.github/workflows/extension-release.yml) | Push of tag `extension-v*`, `workflow_dispatch` | **Manual** (`workflow_dispatch` or explicit version tag push) | Runs Extension lint/type/test + `npm run package`, uploads `trackwise-extension-zip` artifact, and attaches `extension/release/*.zip` to a GitHub Release on `extension-v*` tags |

> [!NOTE]
> Live **Vercel**, **Render**, and **Supabase Cloud** deployment workflows (`deploy-staging.yml`, `deploy-production.yml`) are **not yet configured or active**. Standard CI checks run strictly offline without calling live Gemini APIs or cloud databases unless explicit opt-in test environment variables are provided outside standard PR CI.

## Component Validation Contracts & Secrets

- **Frontend (`frontend/`):** `npm ci`, `npm run lint`, `npx tsc --noEmit`, `npm test`, `npm run build` (uses zero runtime secrets).
- **Backend (`backend/`):** `uv sync --locked --dev`, `uv run ruff check .`, `uv run ruff format --check .`, `uv run pytest` (uses `InMemoryStore` and scripted fakes; live Supabase Cloud RLS tests and live Gemini evals require explicit opt-in and secrets).
- **Extension (`extension/`):** `npm ci`, `npm run lint`, `npx tsc --noEmit`, `npm test`, `npm run package` (zero secrets baked into bundle; `contents: write` used only in `extension-release.yml` to attach tagged release ZIPs).
- **Database (`supabase/`):** Deterministic migration naming/ordering verification (`^[0-9]+_[a-z0-9_]+\.sql$`) and local pgTAP suites (`supabase/tests/0001..0004`). Remote `supabase db push --remote` is **always manual and approval-gated**.

## Workflow Security & Reliability Rules

- **Least-privilege permissions:** Minimal `permissions:` at workflow level (`contents: read` for CI/security; `contents: write` restricted to `extension-release.yml` release step).
- **Immutable action pinning:** Pin third-party actions to full 40-character commit SHAs with version comments.
- **Timeouts & Concurrency:** Explicit `timeout-minutes` and PR concurrency cancellation on CI jobs.
- **Untrusted forks:** Never expose deployment secrets to untrusted fork PRs.

## Planned Deployment Targets & Approval Gates (Sprint 7 Readiness)

Per [Trackwise_PRD.md](../Trackwise_PRD.md) Section 10.4, planned hosting separates:
- **Frontend:** Vercel (`frontend/`, requires `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_API_BASE_URL`, `INTERNAL_API_BASE_URL`)
- **Backend:** Render or equivalent Docker/Python host (`backend/`, requires `SUPABASE_*`, `ALLOWED_ORIGINS`, optional `GEMINI_API_KEY`)
- **Database/Auth/pgvector:** Supabase (`supabase/`)

**Operations requiring explicit human approval:**
1. Applying Supabase Cloud migrations (`npx supabase db push --remote`).
2. Configuring hosting secrets and provisioning `deploy-staging.yml` / `deploy-production.yml`.
3. Merging PRs into `main`, publishing `extension-v*` tags/releases, or deleting production user data.
