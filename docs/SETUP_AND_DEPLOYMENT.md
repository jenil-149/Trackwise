# Setup, CI/CD & Deployment

Single guide for running Trackwise locally, configuring env vars, deploying, and understanding GitHub Actions & keep-alive.

---

## 1. Prerequisites & Environment

- **Node.js `22+`**, **Python `3.13` + `uv`**, optional **Docker**, and a **Supabase** project.
- Copy `.env.example` → `.env` (never commit `.env`). Copy `extension/.env.example` → `extension/.env` for the extension.

| Variable | Required | Purpose |
|---|---|---|
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` | Yes | Auth & RLS PostgREST access |
| `SUPABASE_SERVICE_ROLE_KEY` | Pairing / deletion | Server-only: curated chunks, pairing claim RPC, full account deletion |
| `SUPABASE_JWT_SECRET` | HS256 only | Optional if using JWKS (`ES256`/`RS256`) |
| `ALLOWED_ORIGINS` | Yes | Comma-separated web origins + `chrome-extension://nddkdoadlpbjclmnamkbfbdnebeodmmd` |
| `GEMINI_API_KEY` | Optional | Enables `/analyse-llm`, Gemini Mentor, and `gemini-embedding-001` (app works without it) |
| `GEMINI_MODEL`, `EMBEDDING_MODEL` | Optional | Defaults: `gemini-2.5-flash-lite`, `gemini-embedding-001` (`768d`) |
| `NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Frontend | Public browser/SSR config |
| `VITE_API_BASE_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` | Extension | Public build-time config (zero secrets) |

## 2. Running Locally

```bash
# Docker Compose
docker compose up -d --build   # backend :8000, frontend :3000

# Direct processes
cd backend && uv sync --locked --dev && uv run uvicorn app.main:app --reload --port 8000
cd frontend && npm ci && npm run dev
```

*(For accurate Core Web Vitals, run `npm run build && npm run start` instead of `npm run dev`.)*

## 3. Database Migrations & Curated Seed

```bash
npx supabase db push --remote                       # apply pending migrations 0001–0013 (needs approval)
cd backend && uv run python -m app.rag.reindex      # seed/re-embed curated chunks (needs GEMINI_API_KEY + service role)
```

## 4. Chrome Extension Packaging & Web Download Sync

Users download the unpacked extension from `/settings` (`/api/extension/download` → `frontend/public/downloads/trackwise-extension-v0.1.0.zip`). Whenever extension code changes:

```bash
cd extension && npm ci && npm run package
cp release/trackwise-extension-v0.1.0.zip ../frontend/public/downloads/trackwise-extension-v0.1.0.zip
npm run verify:release
```

Run `npm run icons` only when changing icon artwork. See [extension/README.md](../extension/README.md) for Chrome load/troubleshooting steps.

## 5. Production Hosting & Keep-Alive

| Component | Platform & Region | URL / Target | Keep-Alive |
|---|---|---|---|
| Database & Auth | Supabase Cloud (`ap-south-1`, Mumbai) | PG 17, `0001`–`0013` applied | `production-e2e.yml` every 3 days runs authenticated Postgres queries (prevents 7-day pause) |
| Frontend | Vercel (`bom1`, Mumbai via `frontend/vercel.json`) | `https://trackwise-seven-roan.vercel.app` | Serverless (rollback: set `regions` to `["iad1"]`) |
| Backend | Render (Docker, `singapore`) | `https://trackwise-backend-ypmt.onrender.com` | External UptimeRobot `GET /health/live` (do not use `HEAD` → `405`) |

- **Liveness vs readiness:** `GET /health` and `GET /health/live` return static `{"status": "ok"}` (never touch Supabase). `GET /health/ready?deep=true` adds a cached 30s probe to `{SUPABASE_URL}/rest/v1/`.
- **Render env vars:** `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `ALLOWED_ORIGINS`, optional `GEMINI_API_KEY`.

## 6. GitHub Actions Workflows (`.github/workflows/`)

| Workflow | Trigger | Purpose |
|---|---|---|
| `ci.yml` | PR/push `main`, manual | Preflight, Frontend, Backend, Extension (`package` + `verify`), PG17 migrations `0001`–`0013` + RLS/RPC audit + pgTAP |
| `security.yml` | PR/push `main`, manual | Gitleaks full-history scan + `npm audit` + `pip-audit` |
| `production-smoke.yml` | Daily (`15 5 * * *` UTC), `deployment_status`, manual | Public health + Playwright `e2e/smoke.spec.ts` |
| `production-e2e.yml` | Every 3 days (`0 4 */3 * *` UTC), manual | Authenticated `e2e/authenticated.spec.ts` + Supabase DB keep-alive |
| `performance.yml` | Manual | k6 (`auth_reliability.js`, `auth_load.js`, optional `rate_limit_check.js`) + Slow-4G `e2e/perf.spec.ts` |

- **Optional vars:** `PROD_FRONTEND_URL`, `PROD_BACKEND_URL`, `PROD_SUPABASE_URL`, `PROD_SUPABASE_PUBLISHABLE_KEY`.
- **Secrets:** `E2E_TEST_EMAIL`, `E2E_TEST_PASSWORD`, optional `K6_TEST_ACCOUNTS_JSON`.
