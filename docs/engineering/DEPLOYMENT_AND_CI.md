# Deployment & CI/CD

Documents the actual GitHub Actions workflows, release packaging, security hardening, health checks, and deployment targets.

---

## 1. CI/CD Pipeline Diagram

```mermaid
flowchart LR
    PR["Pull Request / Push to main"] --> Pre["Preflight & Hygiene<br/>(no .env, YAML syntax, AGENTS.md)"]
    PR --> Sec["Security Workflow<br/>Gitleaks + npm/pip dependency audit"]
    Pre --> FE["Frontend Job<br/>npm ci, lint, tsc, test, build"]
    Pre --> BE["Backend Job<br/>uv sync --locked, ruff, pytest"]
    Pre --> EX["Extension Job<br/>npm ci, lint, tsc, test, package"]
    Pre --> DB["Database Job<br/>migration filename order & non-empty SQL"]
    Tag["Tag push: extension-v*"] --> Rel["Extension Release Workflow<br/>validate vars + package ZIP -> tag-only release job"]
    Cron["Hourly / Daily Schedules"] --> Smoke["Production Smoke & E2E<br/>hourly curl ping + daily Playwright"]
```

---

## 2. Active GitHub Actions Workflows (`.github/workflows/`)

| Workflow | Trigger | Checks / Output | Permissions |
|---|---|---|---|
| `ci.yml` | PR/push to `main`, manual | Preflight, Frontend (`lint`, `tsc`, `test`, `build`), Backend (`ruff`, `pytest`), Extension (`lint`, `tsc`, `test`, `package`), Migration ordering | `contents: read` |
| `security.yml` | PR/push to `main`, manual | `gitleaks/gitleaks-action` full-history scan + `npm audit --omit=dev --audit-level=high` (`frontend/`, `extension/`) + `pip-audit` (`backend/`) | `contents: read` |
| `extension-release.yml` | Tag `extension-v*`, manual | Validates `PROD_SUPABASE_URL` & `PROD_SUPABASE_PUBLISHABLE_KEY`, builds & packages ZIP, uploads artifact; separate tag-only `release` job publishes GitHub Release | `contents: read` (`contents: write` on `release` job only) |
| `production-smoke.yml` | Hourly `curl` ping, daily Playwright (`05:15 UTC`), `deployment_status`, manual | Lightweight health check every hour; public Playwright smoke suite once daily or after successful deploy (`retention-days: 3`) | `contents: read` |
| `production-e2e.yml` | Daily (`04:00 UTC`), manual | Authenticated Playwright journey against dedicated test account; traces disabled on remote `E2E_BASE_URL`, HTML report retained `3` days | `contents: read` |
| `performance.yml` | Manual (`workflow_dispatch`) | SHA-pinned `grafana/setup-k6-action` running `tests/k6/health_and_read.js` and optional `tests/k6/rate_limit_check.js` | `contents: read` |

---

## 3. Hosting & Deployment Targets

| Component | Platform | Target / Status | Notes |
|---|---|---|---|
| Database & Auth | Supabase Cloud (`ap-south-1`, Mumbai) | **Active** (PG `17.12`, `0001`–`0013` applied) | RLS enforced; `db_size` ~15 MB; Leaked Password Protection pending dashboard approval |
| Frontend (`frontend/`) | Vercel (`bom1`, Mumbai via `frontend/vercel.json`) | `https://trackwise-seven-roan.vercel.app` | Fluid Compute enabled; moved from `iad1` -> `bom1` to co-locate with Supabase `ap-south-1`; verify `x-vercel-id: bom1::bom1::...` post-deploy |
| Backend (`backend/`) | Render (Docker, `singapore`, 1 instance) | `https://trackwise-backend-ypmt.onrender.com` | Non-root prod stage; Render has no Mumbai region, so Singapore remains lowest-RTT region; Free tier sleeps after 15m idle (keep-alive vs Starter `$7/mo` pending approval) |
| Chrome Extension (`extension/`) | Free unpacked GitHub Release ZIP | Packaged via `extension-release.yml` | Syncs locally to `extension/release/` and `frontend/public/downloads/`; `--mode webstore` build also exists |

---

## 4. Health Checks & Operational Safeguards

- **Backend liveness:** `GET /health` (unauthenticated).
- **Frontend liveness:** `GET /api/health` (unauthenticated, `no-store`).
- **Security headers:** Both frontend (`next.config.ts`) and backend (`RequestGuardMiddleware`) send `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and `Referrer-Policy: strict-origin-when-cross-origin`.
- **Request hygiene:** `RequestGuardMiddleware` enforces `1 MiB` request cap, `X-Correlation-ID` propagation, and recursive redaction of `source_code`, `code_id`, `code_id_hash`, `encrypted_session`, and `iv` in `422` errors.
- **Rate limits & daily quotas:** Sliding-window limits (using proxy-appended rightmost `X-Forwarded-For` IP on public pairing claim) plus daily AI quotas (`llm=20`, `mentor=30`, `combined=45`). See [PRODUCTION_TESTING.md](./PRODUCTION_TESTING.md).
- **Secrets management:** Never commit `.env` files, service-role keys, or Gemini keys. Gitleaks scans full commit history on every PR.

---

## 5. Required Repository Variables & Secrets

- **GitHub Repository Variables:** `PROD_FRONTEND_URL`, `PROD_BACKEND_URL`, `PROD_SUPABASE_URL`, `PROD_SUPABASE_PUBLISHABLE_KEY` (public only; `extension-release.yml` fails fast if the Supabase variables are unset).
- **GitHub Secrets:** `E2E_TEST_EMAIL`, `E2E_TEST_PASSWORD`, `K6_TEST_ACCESS_TOKEN`.
- **Render Backend Env:** `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (required for `/api/v1/extension/pairing/claim` and full account deletion), `ALLOWED_ORIGINS` (production web origin + `chrome-extension://nddkdoadlpbjclmnamkbfbdnebeodmmd`), optional `GEMINI_API_KEY`.


### Region & Availability Trade-Offs (Phase 3B)

- **Vercel `bom1` vs `iad1` vs `sin1`:** Supabase is in `ap-south-1` (Mumbai) and Render is in `singapore`. Because `frontend/src/proxy.ts` calls `supabase.auth.getUser()` sequentially before Server Components render, pinning Vercel Functions to `bom1` (`frontend/vercel.json`) eliminates the ~240–270 ms cross-ocean `iad1 -> ap-south-1` hop on every protected route at `$0` extra on Hobby.
- **Render availability (approval required before upgrading):**
  - *Free external `GET` keep-alive (`$0/mo`):* UptimeRobot Free `GET` Keyword monitor on `/health` matching `"status":"ok"` every 10 min (do **not** use `HEAD`, which returns `405`). Monitor `/health/ready` separately for DB reachability alerts.
  - *Render Starter (`$7/mo`, Hobby workspace `$0`):* Eliminates 15-min idle spin-downs completely and raises CPU from `0.15` to `0.5` (`512 MB RAM` unchanged; observed peak usage `104 MB`).
- **Rollback:** Revert `frontend/vercel.json` to `["iad1"]` (~1 min redeploy).
