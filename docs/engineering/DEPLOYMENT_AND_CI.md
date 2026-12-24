# Deployment & CI/CD

Documents the actual GitHub Actions workflows, release packaging, health checks, and deployment readiness status.

---

## 1. CI/CD Pipeline Diagram

```mermaid
flowchart LR
    PR["Pull Request / Push to main"] --> Pre["Preflight & Hygiene<br/>(no .env, YAML syntax, AGENTS.md)"]
    PR --> Sec["Security Workflow<br/>Gitleaks secret scan"]
    Pre --> FE["Frontend Job<br/>npm ci, lint, tsc, test, build"]
    Pre --> BE["Backend Job<br/>uv sync --locked, ruff, pytest"]
    Pre --> EX["Extension Job<br/>npm ci, lint, tsc, test, build"]
    Pre --> DB["Database Job<br/>migration filename order & non-empty SQL"]
    Tag["Tag push: extension-v*"] --> Rel["Extension Release Workflow<br/>build + package ZIP + GitHub Release"]
```

---

## 2. Active GitHub Actions Workflows (`.github/workflows/`)

| Workflow | Trigger | Checks / Output | Status |
|---|---|---|---|
| `ci.yml` | PR/push to `main`, manual | Preflight (no committed `.env`, required `AGENTS.md` + `PRD`), Frontend, Backend, Extension, Migration ordering | Active |
| `security.yml` | PR/push to `main`, manual | `gitleaks/gitleaks-action` full-history secret scan | Active |
| `extension-release.yml` | Tag `extension-v*`, manual | Builds & verifies MV3 extension, uploads `trackwise-extension-zip` artifact, attaches ZIP to GitHub Release on tag push | Active |

---

## 3. Hosting & Deployment Status

| Component | Planned Platform | Current Status | Notes |
|---|---|---|---|
| Database & Auth | Supabase Cloud | **Active** (`0001`–`0011` applied) | Confirmed via `npx supabase db push --remote` (`2026-12-23`) |
| Frontend (`frontend/`) | Vercel / Node host | **Not deployed yet** | Local Docker dev (`docker-compose.yml`) only |
| Backend (`backend/`) | Render / container host | **Not deployed yet** | Dockerfile present; local dev container only |
| Chrome Extension (`extension/`) | Free unpacked GitHub Release ZIP | **Packaged via workflow** | Avoids Chrome Web Store fee; `--mode webstore` build script also exists |

---

## 4. Health Checks & Operational Safeguards

- **Backend liveness:** `GET /health` (unauthenticated, checked every 15s in `docker-compose.yml`).
- **Frontend liveness:** `GET /api/health` (checked every 15s in `docker-compose.yml`).
- **Request hygiene:** `RequestGuardMiddleware` enforces `1 MiB` request cap, `X-Correlation-ID` propagation, and recursive redaction of `source_code`, `code_id`, `code_id_hash`, `encrypted_session`, and `iv` in `422` errors.
- **Rate limits & daily quotas:** Configurable per-minute/per-day sliding-window limits plus daily AI quotas (`llm=20`, `mentor=30`, `combined=45`). See [PRODUCTION_TESTING.md](./PRODUCTION_TESTING.md) for the full rate-limit policy, k6 scripts, and production smoke/E2E workflows.
- **Secrets management:** Never commit `.env` files, service-role keys, or Gemini keys. Gitleaks scans full commit history on every PR.

---

## 5. Pre-Deployment Checklist (Before Going Live)

1. Verify live cross-user RLS on `0010` & `0011` tables/RPCs with two test accounts (`0001`–`0011` are applied on Cloud).
2. Configure production `ALLOWED_ORIGINS` (production web origin + pinned `chrome-extension://nddkdoadlpbjclmnamkbfbdnebeodmmd`).
3. Verify `GEMINI_API_KEY` is configured only server-side (never `NEXT_PUBLIC_*` or inside `extension/`).
4. Add staging/production deploy workflows (`deploy-staging.yml`, `deploy-production.yml`) gated behind human approvals.
