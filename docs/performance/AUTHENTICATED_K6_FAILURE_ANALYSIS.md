# Authenticated k6 Benchmark Failure Analysis

**Date:** `2026-12-26`  
**Scope:** Investigation of the failed 5-VU, 30-second authenticated k6 run against production (`https://trackwise-backend-ypmt.onrender.com`).  
**Status:** Investigation complete — **no code, auth, RLS, threshold, or infrastructure changes applied.**

---

## 1. Executive Summary

Two independent issues explain both the **actual failure observed** and the **immediate failure waiting behind it**:

1. **Primary Root Cause (`P0` — Authentication Failure):** Every single captured `/api/v1/*` request (**349 / 349 unique logged requests**, `100%` of authenticated traffic) returned **`HTTP 401 Unauthorized`** in **`0.6–5.0 ms`** inside `get_current_user` / `verify_supabase_jwt` (`backend/app/auth.py`). Unauthenticated `GET /health` returned **`95 / 95` `200 OK`**. The backend, Supabase database, Render instance, and rate limiter were **not** failing — the token was rejected before any application logic or database call ran.
2. **Compounding Secondary Root Cause (`P0` — Guaranteed `429` Once Auth Succeeds):** `read_rate_limit_per_minute` is **`60 req/min/user`** (`backend/app/config.py:67`), shared across **all four** benchmarked read endpoints (`problems`, `learner-profile`, `analytics`, `workout`). At 5 VUs over 30s (`~95` iterations × `4` calls ≈ **`380` authenticated requests in 30s / `~760 req/min`** from one `user_id`), **a valid JWT will immediately trigger `HTTP 429` after ~5 seconds (~84% failure rate)**, blowing past `http_req_failed: ["rate<0.01"]`. Even **1 VU** will breach `60 req/min` in 30s on a warm server.

---

## 2. Reproduction & Live Log Evidence

### Execution Context
- **GitHub Actions `performance.yml`:** `0` runs found (`gh run list --workflow=performance.yml`).
- **GitHub Secrets:** `K6_TEST_ACCESS_TOKEN` is **not** configured (only `E2E_TEST_EMAIL` and `E2E_TEST_PASSWORD` exist).
- **Conclusion:** The benchmark ran manually/locally against live production (`https://trackwise-backend-ypmt.onrender.com`) using `ACCESS_TOKEN`.
- **Render Window:** `2026-12-26T10:52:40.497Z` – `2026-12-26T10:53:10.574Z` (`30.08 s`), single warm instance `srv-dcmf5nflot8c739jqi40-dtr6v` (`singapore`, Free plan).

### HTTP Status Breakdown (Deduplicated Render Logs)

| Endpoint | HTTP Status | Count | Min | p50 | p95 | p99 | Max |
|---|---:|---:|---:|---:|---:|---:|---:|
| `GET /health` | `200` | `95` | — | — | — | — | — |
| `GET /api/v1/problems?limit=10` | **`401`** | `86` | `0.6 ms` | `1.1 ms` | `2.4 ms` | `3.2 ms` | `3.3 ms` |
| `GET /api/v1/learner-profile` | **`401`** | `86` | `0.6 ms` | `1.0 ms` | `2.4 ms` | `4.0 ms` | `5.0 ms` |
| `GET /api/v1/analytics?window_days=30` | **`401`** | `89` | `0.7 ms` | `1.1 ms` | `2.6 ms` | `4.0 ms` | `4.0 ms` |
| `GET /api/v1/workout` | **`401`** | `88` | `0.6 ms` | `1.0 ms` | `2.0 ms` | `4.0 ms` | `4.2 ms` |
| Any `/api/v1/*` | `200` | **`0`** | — | — | — | — | — |
| Any `/api/v1/*` | `429` | **`0`** | — | — | — | — | — |
| Any `/api/v1/*` | `500` / `ERROR` | **`0`** | — | — | — | — | — |

- **Captured `/api/v1/*` volume:** `349` unique structured logs across `27` active seconds (`2–20 req/s`). Because `GET /health` fired `95` times (`95 × 4 = 380` expected `/api/v1/*` calls), ~`31` requests from the initial log pagination edge fall into the same `401` pattern (`status=200` returned `0` over the full `10:52:00Z–10:57:19Z` window).
- **Render Resource Telemetry (during run):**
  - CPU: `0.0014–0.0103` cores (`≤ 6.8%` of `0.15` limit)
  - Memory: `79.9 MB` / `512 MB` (`15.6%`)
  - Restarts / cold starts during run: **`0`** (same instance `dtr6v` throughout `10:25Z–10:56Z`)

*(No access tokens, JWT claims, emails, user IDs, or personal data were inspected or logged.)*

---

## 3. Failure Domain Separation

| Domain | Observed in This Run? | Evidence |
|---|---|---|
| **Authentication (JWT / `ACCESS_TOKEN`)** | **YES — 100% of failures** | All `349` captured `/api/v1/*` requests exited in `0.6–5.0 ms` with `401 Unauthorized` before rate limiting or DB calls. |
| **Rate Limiting (`429`)** | Not reached yet — **guaranteed next failure** | `401` short-circuited before `enforce_read_limit`. With a valid token, `~380 req / 30 s` (`~760 req/min`) exceeds `read_rate_limit_per_minute=60` by **~12.7×**. |
| **Application / Endpoint Bugs (`500`)** | **No** | Zero `500`, zero `ERROR`, zero Python tracebacks in Render logs. |
| **Database / Supabase RLS** | **No** | Never reached during `401` run. Previous read-only audit confirmed PG `17.12`, `24/24` tables with RLS enabled, and `81/81` pgTAP RLS assertions passing in CI (`#51`/`#53`). |
| **Render Cold Starts / Connections** | **No (for this run)** | Instance `dtr6v` stayed warm (`GET /health` `95/95` `200 OK`, RAM `15.6%`). *However*, 14 distinct instance IDs in the prior 24h confirm free-tier spin-downs occur after 15m idle. |

---

## 4. Deep-Dive: Authentication, Endpoints & k6 Script

### 4.1 Supabase JWT & `backend/app/auth.py`
- **Live JWKS metadata:** `https://pboswzutagzaxtqbbgvs.supabase.co/auth/v1/.well-known/jwks.json` publishes an active **`ES256`** EC P-256 signing key (`use=sig`, `kid` prefix `bfd8afe2`).
- **Verification path:** `verify_supabase_jwt()` supports `ES256`/`RS256` via `PyJWKClient(jwks_url, cache_keys=True, timeout=5, lifespan=3600)` with `audience="authenticated"` and `sub` UUID parsing.
- **Why `401` happened in `0.6–5.0 ms`:** A cached JWKS check rejecting an **expired** (Supabase `jwt_expiry=3600s` / 1h), **malformed**, **truncated**, **wrong-issuer/project**, or **placeholder** `ACCESS_TOKEN`.
- **Observability gap:** `auth.py` raises `HTTPException(401, ...)` without logging a safe, non-sensitive reason code (e.g., `token_expired`, `invalid_signature`, `malformed_header`, `jwks_error`), so Render logs show only `status=401` without distinguishing expiry from key mismatch.
- **Concurrency note:** `PyJWKClient` fetches synchronously via `urllib` inside `asyncio.to_thread` with a `5 s` timeout and no singleflight lock; during key rotation or cold boot, concurrent requests can trigger redundant JWKS fetches.

### 4.2 All Four Benchmarked Endpoints

| Endpoint | Limiter | DB / Work Profile on Valid JWT | Scalability Risk |
|---|---|---|---|
| `GET /api/v1/problems?limit=10` | `read_limiter` (`60/min/user`) | Catalog lookup (TTL cached 300s) + user status join | Low (best candidate for pure read scaling) |
| `GET /api/v1/learner-profile` | `read_limiter` (`60/min/user`) | `asyncio.gather` of 3 reads; **lazy backfill write path** triggers `recalculate_and_persist_mastery` + 2 re-reads if mastery is empty and history exists | **Medium** — write-on-GET if test user lacks materialized mastery |
| `GET /api/v1/analytics?window_days=30` | `read_limiter` (`60/min/user`) | Single RPC call `public.rpc_get_analytics(30)` (optimized to `O(S+E)` CTEs in migration `0013`) | Low-Medium at `15 MB`; monitor `p95` as submission history grows |
| `GET /api/v1/workout` | `read_limiter` (`60/min/user`) | `asyncio.gather(get_or_create_profile, load_user_mastery_inputs, list_recommendations)` + **conditional write** (`sync_recommendations`) + second `list_recommendations` | **High** — `GET` mutates recommendations & fans out multiple PostgREST calls per request |

### 4.3 `tests/k6/health_and_read.js` & `.github/workflows/performance.yml`
1. **No `setup()` pre-flight token check:** k6 does not validate `ACCESS_TOKEN` once before ramping VUs, wasting all 30s firing failing requests.
2. **No per-status breakdown in `handleSummary()`:** Only aggregate `http_req_failed` is exported — `401` vs `429` vs `5xx` counts are invisible in `k6-summary.json`.
3. **Single-user saturation mismatch:** `5 VUs × 4 endpoints` with `sleep(1)` generates `~760 req/min` from **one** `user_id` against a **`60 req/min/user`** limit.
4. **No secret configured in CI:** `K6_TEST_ACCESS_TOKEN` is missing in GitHub Secrets, so `performance.yml` only runs unauthenticated health probes if dispatched without updating it (and static 1-hour JWTs expire quickly in CI anyway — short-lived login in `setup()` using `E2E_TEST_EMAIL` / `E2E_TEST_PASSWORD` avoids stale tokens).
5. **No pre-flight curl check for `ACCESS_TOKEN`**, and `performance.yml` has never been triggered yet.

---

## 5. Actual Disadvantages for Trackwise Users

1. **Aggressive shared `60 req/min` read quota (`P0` for active users):** A single dashboard load fires ~`3` API calls (`/me/profile`, `/learner-profile`, `/analytics`), `/problems` fires `2`, `/submissions` fires `3`, and `/mentor` fires `2–3` — *plus* Chrome extension side-panel requests share the same `user_id` bucket. Rapid navigation across ~15–20 pages in a minute can hit **`429 Too Many Requests`** for a legitimate user (especially during onboarding or debugging).
2. **Write-on-GET latency on `/workout` and `/learner-profile` (`P1`):** Users opening `/workout` or `/dashboard` pay multi-query fan-out (plus potential DB upsert + re-read) on every load, increasing tail latency and Supabase load under concurrent browser tabs.
3. **Free-tier cold starts (`P2`):** Any user returning after ~15m idle experiences `17–60 s` wake latency despite warm requests completing in `< 200 ms`.
4. **Opaque `401` failures (`P1`):** Without safe reason codes, operators cannot quickly tell expired sessions from JWKS/config drift when investigating auth incidents.
5. **Stale static tokens in CI/benchmarks:** Operators lose visibility into real authenticated latency (`p50`/`p95`/`p99`) because k6 fails before exercising any DB path.

---

## 6. Classified Findings

| ID | Severity | Finding | Domain |
|---|---|---|---|
| **F1** | **P0** | All `349` captured `/api/v1/*` requests returned `401 Unauthorized` due to invalid/expired/malformed `ACCESS_TOKEN` (short-circuiting before DB & limiter). | Auth / Benchmark Input |
| **F2** | **P0** | Single-user k6 load (`~760 req/min`) exceeds `read_rate_limit_per_minute=60` by `~12.7×` (even `1 VU` exceeds it), guaranteeing `~84%` `429` failures immediately after F1 is fixed. | Rate Limit / Benchmark Design |
| **F3** | **P1** | `tests/k6/health_and_read.js` lacks a `setup()` auth probe, status-code breakdown (`401`/`429`/`5xx`), and short-lived token acquisition via test credentials. | Observability / Tooling |
| **F4** | **P1** | `backend/app/auth.py` logs no safe 401 failure reason code (`token_expired`, `invalid_signature`, `malformed_token`, `jwks_error`) and uses unlocked sync `PyJWKClient`. | Auth Observability |
| **F5** | **P1** | `GET /api/v1/workout` executes multi-query fan-out + conditional DB write (`sync_recommendations`) + re-read; `GET /api/v1/learner-profile` has a lazy backfill write path. | Performance / Scalability |
| **F6** | **P2** | Render Free tier spins down after 15m idle (`14` instance churns/24h) and caps CPU at `0.15` cores (not hit in this run, risk at `10–20 VUs` with real DB work). | Infrastructure |
| **F7** | **P2** | `60 req/min/user` shared across SSR + browser + extension can throttle legitimate rapid navigation (consider reviewing limit only after measuring real DB cost — do **not** disable). | UX / Rate Limiting |
| **F8** | **P3** | Render `http_request_count`/`http_latency` dashboard metrics are empty on Free plan; `k6` is not installed locally in repo tooling. | Tooling / Metrics |

---

## 7. Recommended Fixes & Prioritized Remediation Plan

| Priority | Fix | Affected Files | Complexity | Notes |
|---|---|---|---|---|
| **P0** | Mint a fresh Supabase `ES256` test JWT in k6 `setup()` via dedicated test account (`E2E_TEST_EMAIL` / `E2E_TEST_PASSWORD` against `/auth/v1/token?grant_type=password`) — eliminates expired 1h static `K6_TEST_ACCESS_TOKEN` secrets. Never log token. | `tests/k6/health_and_read.js`, `.github/workflows/performance.yml` | **Low** | Fail fast in `setup()` if login returns non-200 or `/api/v1/problems?limit=1` returns `401`. |
| **P0** | Separate **capacity benchmarking** from **rate-limit testing** in k6: use either (a) a small pool of dedicated test accounts (1 account per VU), or (b) `constant-arrival-rate` capped below `60 req/min/user` for single-user smoke (do **not** bypass or weaken production rate limiting). | `tests/k6/health_and_read.js` | **Low** | Keep `tests/k6/rate_limit_check.js` explicitly for `429` verification. |
| **P1** | Add custom k6 `Counter` metrics by HTTP status class (`status_2xx`, `status_401`, `status_429`, `status_5xx`) and include them in `k6-summary.json`. | `tests/k6/health_and_read.js` | **Low** | Preserves all existing checks and thresholds. |
| **P1** | Log safe, non-sensitive 401 reason codes (e.g., `jwt_expired`, `jwt_invalid_sig`, `jwt_malformed`, `jwt_wrong_alg`, `jwks_unavailable`) in `verify_supabase_jwt()` without ever logging the token or claims. | `backend/app/auth.py` | **Low** | Instant root-cause clarity on future `401` spikes. |
| **P1** | Add lightweight read-only caching or idempotency guard on `_sync_and_load_workout_state` (skip `load_user_mastery_inputs` when no new evidence arrived since last sync) so `GET /api/v1/workout` avoids redundant writes/fan-out under load. | `backend/app/learning/orchestrator.py` | **Medium** | Measure real authenticated `p50`/`p95` first before refactoring. |
| **P2** | Resolve Render idle cold starts using the previously evaluated option (**external `GET` keep-alive `$0/mo`** or **Render Starter `$7/mo`**) after approval. | Render Dashboard / Monitor | **Low** | Prerequisite for reliable unattended CI runs. |
| **P2** | After collecting real authenticated DB latency, evaluate raising `READ_RATE_LIMIT_PER_MINUTE` modestly (e.g., `60 → 120`) **only if** DB/CPU headroom confirms safety for rapid multi-page + extension usage. | `backend/app/config.py` / Render env | **Low** | Keep per-user limiter active; keep AI/pairing/privacy limits strict. |
| **P3** | Add optional singleflight lock / async `httpx` fetch around JWKS refresh to avoid thread stalls during key rotation. | `backend/app/auth.py` | **Medium** | Low urgency while ES256 key is stable. |

---

## 8. Safe Progressive Retesting Strategy (1 → 5 → 10 → 20 VUs)

Do **not** jump straight to 20 VUs against a shared single-user account or cold Free-tier server. Run sequentially, aborting if `5xx > 1%`, `401 > 0%`, or Render CPU/RAM crosses `80%`:

| Stage | VUs | Duration | Auth Strategy | Pacing / Target Rate | Abort Gate |
|---:|---:|---:|---|---|---|
| **Stage 0** | `1` | Pre-flight | `setup()` password grant + 1× `/problems?limit=1` | `1` call | Abort immediately if status `!= 200` |
| **Stage 1** | `1` | `30 s` | 1 test user | `sleep(4)` (`~45–55 req/min`, under `60/min` cap) | Verify `0` `401`, `0` `429`, `0` `5xx`; record true `p50`/`p95`/`p99` DB latencies |
| **Stage 2** | `5` | `30 s` | **5 test users** (1/VU) *or* `constant-arrival-rate` ≤ `55 req/min` | `~45–55 req/min/user` | `http_req_failed < 1%`, `read_api p95 < 1,500 ms` |
| **Stage 3** | `10` | `60 s` | Dedicated test account pool (≥ 2–5 users) | Controlled rate per user | Watch Render CPU (`0.15` cap), RAM (`512 MB`), Supabase `active_conns` (`max=60`) |
| **Stage 4** | `20` | `60 s` | Isolated staging or off-peak approved window w/ account pool | Controlled ramp (`10 → 20 → 0`) | Only after Stage 3 passes cleanly & Starter CPU (`0.5`) if CPU > 70% |

---

## 9. Comparison Against Performance Targets

| Metric | Target | Observed (`401` Failed Run) | Real Authenticated Status |
|---|---:|---|---|
| Health endpoint `p95` (`k6`) | `< 1,000 ms` | `95/95` `200 OK` (Render warm `p50=98.5–188.5 ms`) | **Pass** (warm) |
| Error rate (`http_req_failed`) | `< 1%` | **Failed (~`78–80%` `401` on `/api/v1/*`)** | **Fail (auth token rejected)** |
| Authenticated read API `p95` | `< 1,500 ms` | **Not measured** (`0.6–5.0 ms` reflects JWT rejection, **not** DB/app latency) | **Unverified until retest** |
| Render restart / cold starts | `0` unexpected | `0` during run (`14`/24h idle churns prior) | **At risk on Free tier** |
| Vercel warm TTFB (`bom1`) | `< 120 ms` | `p50=71.0 ms` (`min=57.9 ms`, verified in Phase 3B) | **Pass** |

**Stop Point:** Root causes, evidence, and prioritized remediation plan are ready for review. No code, tests, thresholds, or production infrastructure were changed. Awaiting approval before implementing P0/P1 fixes.

---

## 10. Remediation Implementation Summary (`fix/perf-k6-auth-and-observability`)

| Commit | Phase | Changes |
|---|---|---|
| `8d394d0` | **1, 2 & 3A** | Added shared `tests/k6/lib/auth.js` (fresh Supabase password-grant JWT in `setup()`, fail-fast `/api/v1/problems?limit=1` pre-flight, separate `status_2xx`/`401`/`403`/`429`/`5xx`/`network_errors` counters, per-endpoint `p50`/`p95`/`p99` trends, sanitized JSON summary). Split `tests/k6/auth_reliability.js` (1 VU, paced `~50 req/min`) and `tests/k6/auth_load.js` (`constant-arrival-rate` paced `<= 52 req/min/account` with round-robin multi-account pool). Updated `tests/k6/health_and_read.js` and `.github/workflows/performance.yml` (using existing `E2E_TEST_EMAIL`/`E2E_TEST_PASSWORD` + optional `K6_TEST_ACCOUNTS_JSON`). |
| `736a47a` | **3B** | Added safe, non-sensitive JWT rejection reason-code logging (`trackwise.auth`: `auth_rejected reason=<enum> alg=<allowlisted>`) in `backend/app/auth.py` (never logs tokens, raw headers, emails, or claims). Added regression test asserting reason codes and zero secret leakage. |
| `940f99d` | **4** | Added `include_analyses: bool = True` to `load_user_mastery_inputs` (`backend/app/storage.py`) and passed `include_analyses=False` in `_sync_and_load_workout_state` (`backend/app/learning/orchestrator.py`), eliminating an unused full-user `submission_analyses` (`select="*"`) fetch on every `GET /api/v1/workout` and `POST /api/v1/recommendations/pull`. Added regression test. |

*(No production rate limits, JWT checks, RLS policies, thresholds, or infrastructure settings were weakened or modified.)*

---

## 11. Progressive `k6 v2.3.0` Verification Results (Local FastAPI + `InMemoryStore`)

> **Scope note:** Executed locally against FastAPI (`127.0.0.1:18080`) with real `HS256` JWT verification, real `RequestGuardMiddleware`, real `SlidingWindowRateLimiter` (`60 req/min/user`), and isolated synthetic test accounts (`1` account per VU). Measures app/auth/limiter/orchestrator behavior **without** Supabase Cloud PostgREST RTT or Render `0.15 CPU` limits. Live Cloud RTT verification remains pending branch push + `performance.yml` dispatch.

| Stage | Scenario | `2xx` | `401` | `403` | `429` | `5xx` | Net Err | RPS | RSS (MB) | CPU % | Result |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| **Stage 0** | Expired JWT fail-fast (`setup()`) | `0` | `1` (pre-flight) | `0` | `0` | `0` | `0` | — | `76.5` | — | **Pass** (`rc=107`, aborted before VUs; logged `reason=expired_token alg=HS256`) |
| **Stage 1** | `1 VU / 30 s` (`auth_reliability.js`) | `28` | `0` | `0` | `0` | `0` | `0` | `0.86` | `77.8` | — | **Pass** (`rc=0`) |
| **Stage 2** | `5 VUs / 30 s` (`auth_load.js`, 5 users) | `132` | `0` | `0` | `0` | `0` | `0` | `4.56` | `78.0` | `1.39%` | **Pass** (`rc=0`) |
| **Stage 3** | `10 VUs / 60 s` (`auth_load.js`, 10 users) | `520` | `0` | `0` | `0` | `0` | `0` | `8.83` | `78.3` | `2.70%` | **Pass** (`rc=0`) |
| **Stage 4** | `20 VUs / 2 m` (`auth_load.js`, 20 users) | `2,084` | `0` | `0` | `0` | `0` | `0` | `17.53` | `78.6` | `5.27%` | **Pass** (`rc=0`) |
| **Rate-Limit** | `tests/k6/rate_limit_check.js` | — | — | — | Triggered #11 | — | `0` | — | — | — | **Pass** (`10 × 404` then `429`) |

### Per-Endpoint Latency (Local `InMemoryStore`, Stage 4 — `20 VUs / 2 m`, `2,084` `2xx` Calls)

| Endpoint | avg | p50 | p95 | p99 | max |
|---|---:|---:|---:|---:|---:|
| `GET /api/v1/problems?limit=10` | `5.16 ms` | `5.30 ms` | `7.12 ms` | `7.77 ms` | `8.46 ms` |
| `GET /api/v1/learner-profile` | `2.85 ms` | `2.75 ms` | `3.93 ms` | `4.39 ms` | `4.86 ms` |
| `GET /api/v1/analytics?window_days=30` | `2.15 ms` | `2.08 ms` | `2.71 ms` | `3.79 ms` | `6.27 ms` |
| `GET /api/v1/workout` | `1.97 ms` | `1.91 ms` | `2.46 ms` | `3.43 ms` | `4.66 ms` |

- **Memory stability:** `+2.1 MB` RSS growth across `2,764` authenticated requests (`76.5 MB → 78.6 MB`).

### Before vs After Summary
- **Original failed production run:** `349 / 349` captured `/api/v1/*` requests → `401` (`0` `2xx`), no pre-flight check, no status counters, opaque `401` logs, single-user burst exceeding `60 req/min` by `~12.7×`.
- **After remediation:** Fail-fast `setup()` auth with fresh Supabase JWTs, safe non-sensitive 401 reason codes, `0` `401`/`403`/`429`/`5xx`/network errors across `1 → 5 → 10 → 20 VUs` (`2,764` `2xx`), `429` limiter verified intact, and unused `submission_analyses` fetch removed from `GET /api/v1/workout`.

---

## 12. Regression Verification & Remaining Risks

- **Backend:** `uv run ruff check .` (0 errors), `ruff format --check .` (`69` files), `uv run pytest -q` (**`139 passed, 5 skipped`** in `5.84s`; RAG eval `hybrid_r@5=1.000`, `leaks=0`).
- **Frontend:** `eslint --quiet` (0 errors), `tsc --noEmit`, `vitest run` (**`14/14` files, `54/54` tests**).
- **Security / Privacy:** JWT logging unit test verifies raw tokens and `user_id` never enter logs; Option C zero-code-persistence and RLS unchanged.
- **Remaining Risks / Follow-ups:**
  1. Live Cloud authenticated `p50`/`p95` has not yet been re-measured via GitHub Actions `performance.yml` (push & PR approval required).
  2. Render Free-tier idle cold starts (`17–60 s`) remain until external `GET` keep-alive (`$0/mo`) or Render Starter (`$7/mo`) is approved.
  3. Consider splitting `GET /api/v1/workout` read view from background recommendation reconciliation only if live Cloud `p95` exceeds target under real PostgREST RTT.
  4. Optional: seed 2–5 dedicated test accounts in `K6_TEST_ACCOUNTS_JSON` for true multi-user live concurrency testing.
