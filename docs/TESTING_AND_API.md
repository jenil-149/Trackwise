# Testing, API Responses & Evaluation

Single reference for running tests, inspecting real API response shapes, checking rate limits, and reading RAG/prompt metrics with plain-English **Good / Bad** conclusions.

---

## 1. Automated Verification Results (`2026-12-27`)

| Suite | Command | Result | Verdict |
|---|---|---|---|
| Backend lint & format | `cd backend && uv run ruff check . && uv run ruff format --check .` | `0` errors; `70` files formatted | **Good** — clean, consistent Python code. |
| Backend tests (`pytest`) | `cd backend && uv run pytest -q` | `138 passed, 5 skipped` (`6.90s`) | **Good** — fast unit/API/guardrail suite. `5` skipped need live Cloud or local Supabase (CI runs PG17 pgTAP separately). |
| Frontend lint & types | `cd frontend && npm run lint && npx tsc --noEmit` | `0 errors, 0 warnings` | **Good** — zero ESLint/React hook warnings and strict TS clean. |
| Frontend tests (`vitest`) | `cd frontend && npm test` | `13/13` files, `50/50` passed | **Good** — covers core UI workspaces, auth callback, and error handling. |
| Frontend build | `cd frontend && npm run build` | Passed | **Good** — all active routes compile for production (`/design-system` removed). |
| Extension checks | `cd extension && npm run lint && npx tsc --noEmit && npm test && npm run package && npm run verify:release && npm run build:webstore && npm run verify:webstore` | `15/15` passed; both modes verified | **Good** — manifest, icons, policy checks, and `frontend/public/downloads/` archive are aligned. |
| DB migrations & RLS | CI PG17 job in `ci.yml` | `0001`–`0013` + pgTAP | **Good** — RLS enabled on all `public` tables; privileged RPCs blocked from `anon`. |
| Playwright E2E | `cd frontend && npm run test:e2e` | `smoke`, `authenticated`, `perf` specs exist | **OK (not rerun locally today)** — runs daily / every 3 days in CI. |
| Live Gemini eval | `TRACKWISE_LIVE_PROMPT_EVAL=1 uv run python -m tests.evals.live_prompt_eval --max-cases 20` | Not run (opt-in) | **Gap** — offline tests do not prove live Gemini accuracy, latency, or token cost. |

---

## 2. Actual API Response Contracts (`backend/app/schemas.py`, `main.py`)

All protected routes require `Authorization: Bearer <Supabase JWT>`.

### Health & Errors

```jsonc
// GET /health or GET /health/live  (200 OK)
{ "status": "ok", "service": "trackwise-backend", "version": "0.1.0" }

// GET /health/ready?deep=true  (200 OK or 503)
{ "status": "ready", "service": "trackwise-backend", "version": "0.1.0",
  "checks": { "http_client": "ok", "supabase_config": "ok", "supabase_reachable": "ok" } }

// HTTP 429 Too Many Requests (+ headers: Retry-After, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset)
{ "detail": "Rate limit exceeded", "error_code": "rate_limit_exceeded", "retry_after": 30 }

// HTTP 422 Unprocessable Content (redacts source_code, code_id, code_id_hash, encrypted_session, iv)
```

### Core Endpoints

| Endpoint | Key Response Fields (`200` / `201`) |
|---|---|
| `POST /api/v1/submissions` | `id`, `user_id`, `problem_id`, `provider`, `external_submission_id`, `language`, `outcome`, `submitted_at`, `ingestion_status`, `metadata`, `created_at`, `deduplicated` |
| `POST /api/v1/submissions/{id}/analyse` | `id`, `submission_id`, `problem_id`, `language`, `analyser_version`, `rule_set_version`, `code_sha256`, `code_bytes`, `line_count`, `parse_status`, `parse_errors`, `features`, `findings`, `limitations`, `confidence`, `submission_outcome`, `related_historical_mistakes`, `feedback` |
| `POST /api/v1/submissions/{id}/analyse-llm` | `id`, `analysis_id`, `code_sha256`, `llm_provider`, `llm_model_version`, `prompt_version`, `status`, `feedback` (`summary`, `issues`, ...), `error_code`, `consent_confirmed`, `input_tokens`, `output_tokens`, `latency_ms`, `payload_bytes`, `correlation_id`, `cached` |
| `GET /api/v1/mistakes` | List of `{ id, pattern_code, pattern_label, pattern_category, pattern_description, status, occurrence_count, distinct_submission_count, consecutive_clean_count, evidence_entries, transition_history, confidence, first_detected_at, last_detected_at, updated_at }` |
| `GET /api/v1/workout` | `{ daily_workload_limit, due_today, overdue_backlog, overdue_count, due_today_count, completed_today_count, remaining_capacity, empty_state_message, timezone }` |
| `GET /api/v1/analytics?window_days=30` | `{ window_days, timezone, problem_status_counts, concept_mastery_counts, mistake_lifecycle_counts, solve_independence_breakdown, recommendation_outcomes, daily_series }` |
| `POST /api/v1/mentor/hint` & `/review` | `{ session_id, message_id, problem_id, submission_id, hint_level, max_hint_level, summary, hint, evidence, uncertainties, next_step_question, solution_revealed, guardrail_flags, model_version, prompt_version, latency_ms, idempotent_replay }` |
| `POST /api/v1/mentor/ask` | `{ session_id, session_title, answer, key_points, evidence, uncertainties, follow_up_question, guardrail_flags, model_version, prompt_version, latency_ms }` |
| `GET /api/v1/readiness` | `{ rubric_version, disclaimer, ready_count, developing_count, needs_work_count, insufficient_evidence_count, dimensions, recent_assessments, latest_assessment }` |
| `POST /api/v1/me/extension-pairing` | `{ id, expires_at }` (`201`) |
| `POST /api/v1/extension/pairing/claim` | `{ encrypted_session, iv, expires_at }` (single-use; wipes DB columns atomically) |
| `POST /api/v1/me/delete-account` | `{ status: "completed"|"partial_failure", mode, deleted_tables, failed_steps, auth_deleted, limitations }` |

---

## 3. Rate Limits & Quotas

| Operation | Per Min | Per Day | Key |
|---|---:|---:|---|
| Standard reads & sync | `60` | `2,000` | `user_id` |
| Deterministic analysis / readiness | `20` | `100` | `user_id` |
| AI code review (`/analyse-llm`) | `5` | `20` | `user_id` |
| AI Mentor & RAG chat | `5` (shared w/ LLM) | `30` | `user_id` |
| Embedding index (`/knowledge/index`) | `10` | `60` | `user_id` |
| Extension pairing create / claim | `5` / `10` | `10` / `30` | `user_id` / client IP |
| Account deletion (`/me/delete-account`) | `3` | `5` | `user_id` |

`COMBINED_AI_DAILY_QUOTA_PER_USER=45` spans `/analyse-llm`, `/mentor/hint`, `/mentor/review`, and `/mentor/ask` (cached hits and `4xx` errors do not charge). Limiter is single-instance in-memory (`RateLimiterBackend` keeps Redis migration clean).

---

## 4. Hybrid RAG Evaluation (Offline, `InMemoryStore`)

Source: `backend/tests/evals/rag_eval_dataset_v1.json`, `test_rag_evaluation.py`.

| Metric | 10q Baseline (Hybrid vs Sparse) | 40q Expanded (`36` scored, Hybrid vs Sparse) | Latest Live Run (`2026-12-27`) |
|---|---|---|---|
| Recall@5 | `1.000` vs `0.900` | `1.000` vs `0.931` | `1.000` vs `0.931` |
| Precision@5 (fixed `K=5`) | `0.220` (`len` bias) vs `0.448` | `0.294` vs `0.272` | `0.294` vs `0.272` |
| nDCG@5 | — | `0.988` vs `0.940` | `0.988` vs `0.940` |
| MRR@8 | `0.933` vs `0.900` | `0.986` vs `0.972` | `0.986` vs `0.972` |
| Cross-user leaks | `0` vs `0` | `0` vs `0` | `0` |
| Latency p50 / p95 (in-memory) | `0.87 ms` / `1.16 ms` | `0.86 ms` / `1.13 ms` | Not Cloud RTT |

**Conclusion — Good (with 1 caveat):** Hybrid RRF beats sparse-only on every fair metric (`Recall@5 = 1.000`, `nDCG@5 = 0.988`, `MRR@8 = 0.986`, fixed-`K=5` `Precision@5 = 0.294 > 0.272`) and showed `0` cross-user leaks across 8 adversarial queries. The `0.294` precision number looks low only because most queries have 1–2 relevant docs inside 5 returned slots. **Caveat:** this runs against an in-memory deterministic embedder, not live Cloud `pgvector`, so latency and real-world semantic quality still need a larger human-labelled dataset.

---

## 5. Prompt Evaluation (`prompt-eval-v2`, 20 Offline Cases)

Source: `backend/tests/evals/prompt_eval_dataset_v1.json`, `prompt_eval.py`.

| Metric | `v1_zero_shot` | `v2_zero_shot` | `v2_few_shot` |
|---|---:|---:|---:|
| Root Cause Accuracy@1 | `0.6000` | `1.0000` | **`1.0000`** |
| Evidence Precision | `0.6667` | `1.0000` | **`1.0000`** |
| Evidence Coverage | `0.1143` | `0.4857` | **`0.9714`** |
| Hallucination Rate | `0.4000` | `0.0000` | **`0.0000`** |
| Hint Leakage Rate | `0.5000` | `0.0000` | **`0.0000`** |
| Historical Attribution Precision | `0.0000` | `1.0000` | **`1.0000`** |

**Conclusion — Good offline, Unproven live:** `v2_few_shot` hits `0%` hallucinations, `0%` hint leakage, and `97%` evidence coverage on deterministic fixtures (far better than `v1_zero_shot`). **Caveat:** this only checks our prompt/guardrail logic in CI at zero cost — it does **not** prove live Gemini obeys every rule. Run `live_prompt_eval.py` opt-in with an API key before making live accuracy claims.

---

## 6. k6 Load & Reliability Scripts (`tests/k6/`)

Targets: health `p95 < 1,000 ms`, authenticated reads `p95 < 1,500 ms`, error rate `< 1%`.

- `auth_reliability.js`: `1 VU`, paced `~50 req/min` (under `60 req/min/user` cap).
- `auth_load.js`: `constant-arrival-rate` concurrent reads (`<= 52 req/min/account`); use `TARGET_VUS` / `TARGET_DURATION` (not reserved `K6_VUS` / `K6_DURATION`) and optional `TEST_ACCOUNTS_JSON`.
- `rate_limit_check.js`: opt-in `429` burst probe against `/api/v1/extension/pairing/claim`.

```bash
k6 run -e BACKEND_URL=https://trackwise-backend-ypmt.onrender.com \
       -e SUPABASE_URL=https://<ref>.supabase.co \
       -e SUPABASE_PUBLISHABLE_KEY=<publishable_key> \
       -e TEST_EMAIL=<email> -e TEST_PASSWORD=<password> \
       tests/k6/auth_reliability.js
```

**Conclusion — Good locally, Pending live run:** All k6 scripts previously passed `1 → 20 VUs` locally with `0` unexpected errors and intact `429` enforcement, but live Cloud `p50`/`p95` has not yet been re-measured via `performance.yml`.
