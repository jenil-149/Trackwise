# Production Testing, Rate Limiting & API Protection

Guide to Trackwise's production smoke/E2E testing, k6 performance checks, API rate limits, and shared AI cost protection.

- **Production frontend:** `https://trackwise-seven-roan.vercel.app`
- **Production backend:** `https://trackwise-backend-ypmt.onrender.com`

---

## 1. MVP Rate-Limit & Quota Policy

All limits are configurable via environment variables in [config.py](../../backend/app/config.py) and enforced in [rate_limit.py](../../backend/app/rate_limit.py), [main.py](../../backend/app/main.py), and [service.py](../../backend/app/mentor/service.py).

| Operation | Per Minute | Per Day | Key | Rationale |
|---|---:|---:|---|---|
| Read-only & standard APIs | `60` | `2,000` | `user_id` | Smooth dashboard, catalogue, and history browsing |
| Deterministic analysis (`/analyse`, `/readiness/assess`) | `20` | `100` | `user_id` | Protects Tree-sitter CPU without restricting normal practice |
| AI code analysis (`/analyse-llm`) | `5` | `20` | `user_id` | Controls Gemini feedback token cost (cache hits do not charge) |
| AI Mentor & RAG chat (`/mentor/hint`, `/review`, `/ask`) | `5` (shared with LLM) | `30` | `user_id` | Prevents rapid-fire multi-turn Gemini bursts |
| Embedding generation (`/knowledge/index`) | `10` | `60` | `user_id` | Bounds external `gemini-embedding-001` calls |
| Extension pairing creation (`/me/extension-pairing`) | `5` | `10` | `user_id` | Prevents automated pairing-code spam |
| Extension pairing claim (`/extension/pairing/claim`) | `10` | `30` | Client IP | Basic brute-force protection on unauthenticated endpoint |
| Account privacy (`/me/export`, `/me/delete-account`) | `3` | `5` | `user_id` | Protects sensitive export/deletion endpoints |

### Shared Daily AI Quota (`45` requests/user)

- `COMBINED_AI_DAILY_QUOTA_PER_USER=45` spans **AI code analysis**, **AI Mentor hints/reviews**, and **RAG chat** across both the web app and Chrome extension.
- Requests are counted only when entering the expensive AI operation (cached `/analyse-llm` hits, idempotent replays, and invalid `400`/`404`/`409`/`422` requests do not consume quota).
- Per-user `asyncio.Lock` serialization (`AsyncUserLockPool`) prevents concurrent requests from racing past daily quotas on a single instance.

### Standard HTTP 429 Response

Rate-limit and daily-quota rejections return HTTP `429` with headers:
- `Retry-After`
- `X-RateLimit-Limit`
- `X-RateLimit-Remaining`
- `X-RateLimit-Reset`

```json
{
  "detail": "Rate limit exceeded",
  "error_code": "rate_limit_exceeded",
  "retry_after": 30
}
```

### AI & RAG Input/Output Bounds

- `MENTOR_MAX_QUESTION_CHARS=1000`
- `MENTOR_MAX_HISTORY_TURNS=6` (persisted chat history bounded to last 4 turns in prompt)
- `MENTOR_MAX_RETRIEVED_CHUNKS=8` (prompt context uses top 6)
- `LLM_MAX_OUTPUT_TOKENS=1024`
- `LLM_TIMEOUT_SECONDS=12.0`, `MENTOR_TIMEOUT_SECONDS=15.0`
- `ANALYSIS_MAX_CODE_BYTES=65536` (raw source code is transient and never persisted)

---

## 2. Automated Production Testing

### Playwright E2E (`frontend/e2e/`)

- **Public & API smoke (`e2e/smoke.spec.ts`):** Landing zero-scroll & zero asset/console errors, `/login` 100vh & tab toggle, protected route redirects, `/api/health`, and (when `E2E_API_BASE_URL` is set) backend `/health`, `401` auth check, `422` validation check, and CORS preflight.
- **Authenticated journey (`e2e/authenticated.spec.ts`):** Logs in with a dedicated test account (`E2E_TEST_EMAIL`, `E2E_TEST_PASSWORD`), verifies `/dashboard`, `/problems`, `/workout`, `/readiness`, `/mistakes`, and `/mentor`, and tests logout. Skipped automatically when credentials are unset.

```bash
cd frontend
E2E_BASE_URL=https://trackwise-seven-roan.vercel.app \
E2E_API_BASE_URL=https://trackwise-backend-ypmt.onrender.com \
npm run test:e2e
```

### k6 Performance & Rate-Limit Scripts (`tests/k6/`)

Initial targets (not guaranteed capacity figures):
- Health endpoint `p95 < 1,000 ms`
- Ordinary authenticated read APIs `p95 < 1,500 ms`
- Error rate `< 1%`

```bash
# Lightweight health + read check (5 VUs, 30s)
k6 run -e BACKEND_URL=https://trackwise-backend-ypmt.onrender.com \
       -e FRONTEND_URL=https://trackwise-seven-roan.vercel.app \
       tests/k6/health_and_read.js

# Isolated 429 verification (run against local/staging or explicitly when probing)
k6 run -e BACKEND_URL=http://localhost:8000 tests/k6/rate_limit_check.js
```

---

## 3. GitHub Actions Workflows

| Workflow | Schedule / Trigger | Purpose | Required Secrets / Vars |
|---|---|---|---|
| [production-smoke.yml](../../.github/workflows/production-smoke.yml) | Hourly curl ping (`0 * * * *`), daily Playwright (`15 5 * * *` UTC), `deployment_status`, manual | Frontend & backend health + `smoke.spec.ts` | Optional vars `PROD_FRONTEND_URL`, `PROD_BACKEND_URL` |
| [production-e2e.yml](../../.github/workflows/production-e2e.yml) | Daily (`04:00 UTC`), manual | Authenticated user journey (`authenticated.spec.ts`) | `E2E_TEST_EMAIL`, `E2E_TEST_PASSWORD` |
| [performance.yml](../../.github/workflows/performance.yml) | Manual (`workflow_dispatch`) | Lightweight k6 check (+ optional 429 probe) | Optional `K6_TEST_ACCESS_TOKEN` |

---

## 4. Current Limitations & Future Redis Migration

- **Single-instance limiter:** `SlidingWindowRateLimiter` stores sliding-window counters in process memory. Counters reset on server restart/redeploy and are **not** shared across multiple horizontal backend replicas.
- **Redis migration path:** `RateLimiterBackend` in [rate_limit.py](../../backend/app/rate_limit.py) defines a minimal `check_and_record(key, now=...)` protocol so a Redis-backed implementation can be swapped in later without changing FastAPI endpoint contracts.

---

## 5. Production Setup & Troubleshooting Notes (`2026-12-25`)

- **Render (`trackwise-backend`):**
  - Health Check Path must be `/health` or `/health/live` (both alias `health_live()`, accept `GET` only, and return `200 OK`; `/` returns `404`). Note: UptimeRobot Free standard HTTP monitors send `HEAD` by default (which returns `405 Method Not Allowed`), so an external keep-alive monitor should use a `GET`-based check (e.g., UptimeRobot Keyword monitor matching `"status":"ok"`).
  - `ALLOWED_ORIGINS` must include the active Vercel production domain(s) and pinned extension origin:
    `https://trackwise-seven-roan.vercel.app,https://trackwise-jenil14.vercel.app,chrome-extension://nddkdoadlpbjclmnamkbfbdnebeodmmd`
  - Free-tier instances spin down after ~15 minutes idle (clean shutdown, not a crash). Cold starts take ~17–60s; both `production-smoke.yml` and `production-e2e.yml` use `--max-time 30 --retry 12 --retry-delay 10 --retry-max-time 120 --retry-connrefused` on backend `/health`.
- **Vercel (`trackwise`):**
  - Reads `NEXT_PUBLIC_API_BASE_URL` (not `NEXT_PUBLIC_API_URL`), `NEXT_PUBLIC_SUPABASE_URL`, and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`.
- **GitHub Actions:**
  - `production-smoke.yml`, `production-e2e.yml`, and `extension-release.yml` previously referenced non-existent commit SHAs for `actions/upload-artifact` and `softprops/action-gh-release`, causing runs to fail at `Prepare all required actions`. Fixed to verified SHAs for `v4.6.2` (`ea165f8d65b6e75b540449e92b4886f43607fa02`) and `v2.2.2` (`da05d552573ad5aba039eaac05058a918a7bf631`).
  - `production-e2e.yml` requires repository secrets `E2E_TEST_EMAIL` and `E2E_TEST_PASSWORD` (dedicated test account).
  - Repository variables `PROD_FRONTEND_URL` and `PROD_BACKEND_URL` are optional (defaults match `trackwise-seven-roan.vercel.app` and `trackwise-backend-ypmt.onrender.com`).
