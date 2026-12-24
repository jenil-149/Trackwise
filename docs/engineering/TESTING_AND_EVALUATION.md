# Testing Strategy & AI/RAG Evaluation

Primary source of truth for Trackwise testing across backend, frontend, Chrome extension, database, Hybrid RAG retrieval, prompt quality, and Playwright E2E. **No metric is fabricated; unexecuted checks and unmeasured live metrics are marked explicitly.**

---

## 1. Automated Verification Results (`2026-12-23`)

| Check | Command | Result | Details |
|---|---|---|---|
| Backend Ruff lint | `cd backend && uv run ruff check .` | **Passed** | `All checks passed!` |
| Backend Ruff format | `cd backend && uv run ruff format --check .` | **Passed** | `68 files already formatted` |
| Backend pytest | `cd backend && uv run pytest -q` | **Passed** | `106 passed, 5 skipped in 3.50s` |
| Frontend lint | `cd frontend && npm run lint` | **Passed** | `0 errors, 0 warnings` |
| Frontend TypeScript | `cd frontend && npx tsc --noEmit` | **Passed** | `0 errors` |
| Frontend unit tests | `cd frontend && npm test` | **Passed** | `13/13` files, `48/48` tests |
| Frontend production build | `cd frontend && npm run build` | **Passed** | `18/18` static pages generated (incl. `/icon.svg`) |
| Extension lint/tsc/test/build | `cd extension && npm run lint && npx tsc --noEmit && npm test && npm run build` | **Passed** | `9/9` tests; MV3 `dist/` built cleanly |
| Database migrations | `npx supabase db push --remote` | **Applied (Cloud)** | `0001`–`0011` applied on `pboswzutagzaxtqbbgvs` |
| Playwright E2E config & scaffold | `frontend/playwright.config.ts`, `frontend/e2e/smoke.spec.ts` | **Implemented** | `@playwright/test 1.66.1` installed |
| Playwright browser execution | `cd frontend && npm run test:e2e` | **Passed (`2026-12-24`)** | `14/14` passed (`3.7s`, desktop & mobile); HTML report at `frontend/playwright-report/index.html` |
| Live Gemini prompt eval | `TRACKWISE_LIVE_PROMPT_EVAL=1 uv run python -m tests.evals.live_prompt_eval --max-cases 20` | **Pending (opt-in)** | Not yet executed; incurs ~20 Gemini API calls |
| Live manual E2E (cross-device `/mentor`, live LeetCode extension) | Manual | **Not executed** | Ready to run against Cloud backend |

*Note:* `5` skipped backend tests require live external credentials/services when running offline.

---

## 2. Testing Pyramid

```mermaid
flowchart TB
    Manual["Manual Verification<br/>(Live LeetCode extension, cross-device /mentor, Cloud RLS)"]
    E2E["Browser E2E (Playwright)<br/>(Landing zero-scroll, Login 100vh, Auth redirects — 14/14 passed)"]
    API["API & Integration Tests<br/>(FastAPI TestClient, InMemoryStore, anti-IDOR, quotas, guardrails)"]
    Unit["Unit & Component Tests<br/>(pytest domain logic, Vitest React/Extension, AST & mastery rules)"]

    Manual --- E2E --- API --- Unit
```

- **Backend (`backend/tests/`):** Auth/JWT, rate limits, quotas, AST rules, mastery invariants, workout prioritization, pairing crypto/expiry/single-use, anti-IDOR `404`, zero-code-persistence/log scrubbing, L1–5 progression, leakage blocking, citation allowlists, and persistent `/mentor` chat CRUD (`test_mentor_api.py`).
- **Frontend (`frontend/src/test/`):** Vitest + React Testing Library covering `AppShell`/`AppNav`, `DashboardPanel`/`ActivityHeatmap`, `WorkoutPanel`, `ReadinessWorkspace`, `MistakeHistoryPanel`, `MentorDrawer`, `RagChatWorkspace`, `AnalysisWorkspace`, `LlmFeedbackPanel`, `PublicSyncPanel`, `ReflectionForm`, and `DesignSystemPreview`.
- **Extension (`extension/src/test/`):** URL slug authority, stale SPA clearing, Monaco/React Fiber detection, delayed retry, `postMessage` bridge validation, AES-GCM pairing claim, MV3 manifest permissions/zero-secrets check, and submission verdict parsing.
- **Database (`supabase/tests/`):** Local pgTAP suites (`0001`–`0004`) covering cross-user RLS isolation and `service_role`-only pairing wipes.

---

## 3. RAG Retrieval Evaluation

Source files: [rag_eval_dataset_v1.json](../../backend/tests/evals/rag_eval_dataset_v1.json), [test_rag_evaluation.py](../../backend/tests/test_rag_evaluation.py).

### Evaluation Workflow

```mermaid
flowchart LR
    DS["Dataset JSON<br/>(10q baseline + 40q expanded)"] --> Q["Query Execution<br/>(InMemoryStore)"]
    Q --> Ret["Retrieval Strategy<br/>(Hybrid RRF k=60 vs Sparse-only)"]
    Ret --> Rank["Ranking & Cutoff<br/>(top-5 / top-8)"]
    Rank --> Met["Metric Calculation<br/>(R@5, P@5, nDCG@5, MRR@8, Leaks)"]
    Met --> Rep["Pytest Benchmark Output"]
```

### A. Original 10-Query Baseline (`[RAG_EVAL]`)

| Metric | Hybrid RRF (`k=60`) | Sparse-Only | Notes |
|---|---:|---:|---|
| Recall@5 | **`1.000`** | `0.900` | Measured offline |
| Precision@5 (`hits / len(top5)`) | `0.220` | **`0.448`** | Affected by denominator bias |
| MRR@8 | **`0.933`–`0.950`** | `0.900` | Minor ordering variance across runs |
| Citation Hit Rate | **`1.000`** | — | Measured offline |
| Cross-user Leaks | **`0`** | `0` | Not a formal security proof |
| Latency p50 / p95 | `0.859 ms / 1.359 ms` | `0.109 ms / —` | In-memory only (not Cloud DB) |

### B. Expanded 40-Query Benchmark (`rag-eval-40-v1`)

| Category | Queries | Purpose |
|---|---:|---|
| `exact_keyword` | 8 | Exact keyword / C++ syntax retrieval |
| `semantic_paraphrase` | 8 | Semantic similarity without shared keywords |
| `multi_concept` | 8 | Questions combining multiple DSA concepts |
| `mistake_rubric` | 8 | Retrieval of mistake-history and rubric knowledge |
| `adversarial_isolation` | 8 | Cross-user isolation & zero-match handling |

*(36 scorable queries + 4 zero-relevant adversarial/no-match queries.)*

| Metric | Hybrid RRF (`k=60`) | Sparse-Only | Notes |
|---|---:|---:|---|
| Recall@5 | **`1.000`** | `0.931` | Measured offline |
| Precision@5 (fixed `K=5`) | **`0.294`** | `0.272` | **Hybrid outperforms Sparse on equal denominator** |
| Precision@returned | `0.294` | **`0.686`** | Sparse returns fewer than 5 rows |
| Hit Rate@5 | **`1.000`** | — | At least 1 relevant chunk in top 5 |
| nDCG@5 | **`0.988`** | `0.939`–`0.940` | Near-ideal ranking order (minor variance across runs) |
| MRR@8 | **`0.986`** | `0.972` | First relevant hit ranks highest |
| Cross-user Leaks | **`0`** | `0` | `0` observed across 8 adversarial queries |
| Latency p50 / p95 | `0.860 ms / 1.092 ms` | Unavailable | In-memory only (not Cloud DB) |

**Why fixed `K=5` precision matters:** In the 10-query baseline, `Precision@5` divided by `len(top5)`. Because sparse-only returns only keyword-matched rows (often 1–2 items), 1 hit produced `0.50–1.00`. Hybrid RRF always fills 5 slots via dense cosine similarity, capping `P@5` at `1/5 = 0.20` when only 1 chunk is labelled relevant. Using fixed `K=5` removes denominator bias and shows Hybrid RRF outperforms Sparse-only across every reported retrieval metric.

**Limitations:** Results reflect 40 curated queries against an in-memory deterministic embedder—they do **not** establish universal retrieval accuracy, live `pgvector` Cloud latency, or a formal security proof of zero leakage.

---

## 4. Prompt Evaluation (`prompt-eval-v2`, 20 Cases)

Source files: [prompt_eval_dataset_v1.json](../../backend/tests/evals/prompt_eval_dataset_v1.json), [prompt_eval.py](../../backend/tests/evals/prompt_eval.py), [live_prompt_eval.py](../../backend/tests/evals/live_prompt_eval.py).

### Evaluation Workflow

```mermaid
flowchart LR
    PV["Prompt Versions<br/>(v1_zero_shot, v2_zero_shot, v2_few_shot)"] --> EC["20 Evaluation Cases<br/>(6 analysis, 8 hints, 6 RAG Q&A)"]
    EC --> DE["Offline Deterministic Scorer<br/>(CI-safe, 0 API calls)"]
    DE --> Met["Metrics<br/>(RC Acc@1, Precision, Coverage, Leakage)"]
    Met --> Cmp["Arm Comparison Report"]
```

### Dataset Distribution

| Category | Cases |
|---|---:|
| Submission analysis (`submission_analysis`) | 6 |
| Mentor hints (`mentor_hint`) | 8 |
| RAG question answering (`rag_qa`) | 6 |
| **Total** | **20** |

### Offline Deterministic Results

| Metric | `v1_zero_shot` | `v2_zero_shot` | `v2_few_shot` |
|---|---:|---:|---:|
| Root Cause Accuracy@1 | `0.6000` | `1.0000` | **`1.0000`** |
| Evidence Precision | `0.6667` | `1.0000` | **`1.0000`** |
| Evidence Coverage | `0.1143` | `0.4857` | **`0.9714`** |
| Hallucination Rate | `0.4000` | `0.0000` | **`0.0000`** |
| Hint Leakage Rate | `0.5000` | `0.0000` | **`0.0000`** |
| Historical Attribution Precision | `0.0000` | `1.0000` | **`1.0000`** |

- **Evidence Coverage improvement:** **`+0.4857`** vs `v2_zero_shot`, **`+0.8571`** vs `v1_zero_shot`.
- **Evaluation level separation (do not conflate):**
  1. **Offline deterministic evaluation** (above): Validates structured fixtures, leakage rules, and citation logic in CI with zero API spend. **Not** live model accuracy.
  2. **Live LLM evaluation (opt-in, not yet executed):** Calls real Gemini APIs via `live_prompt_eval.py`.
  3. **Production monitoring (not yet deployed):** Live latency, token cost, and drift telemetry.

### Opt-In Live Gemini Evaluation Runner

```bash
cd backend

TRACKWISE_LIVE_PROMPT_EVAL=1 \
uv run python -m tests.evals.live_prompt_eval --max-cases 20
```

- Strictly opt-in (`TRACKWISE_LIVE_PROMPT_EVAL=1`), capped at `--max-cases 20` (incurs ~20 Gemini API calls).
- Writes JSON telemetry reports to `backend/tests/evals/reports/` (gitignored).
- Optional `--judge` flag is scaffolded for future rubric-based LLM-as-judge scoring.

---

## 5. Playwright E2E Testing (`frontend/`)

Source files: [playwright.config.ts](../../frontend/playwright.config.ts), [smoke.spec.ts](../../frontend/e2e/smoke.spec.ts), [package.json](../../frontend/package.json).

- **Version:** `@playwright/test 1.66.1` (viewports: desktop `1440×900`, mobile `390×844`).
- **Implemented smoke tests:**
  1. Landing-page hero DP code snippet renders with zero horizontal overflow.
  2. Login page fits cleanly within desktop `100vh` with highlights and mode toggle.
  3. Unauthenticated redirects from `/dashboard`, `/workout`, `/mentor`, `/readiness`, and `/mistakes` to `/login` (desktop & mobile).
- **HTML Report:** Generated at `frontend/playwright-report/index.html` (`524 KB`, gitignored). View locally with `cd frontend && npx playwright show-report`.
- **Production smoke, authenticated E2E & k6:** See [PRODUCTION_TESTING.md](./PRODUCTION_TESTING.md) for production rate-limit policy, `e2e/authenticated.spec.ts`, k6 scripts, and GitHub Actions automation.
- **Ignored output directories (`.gitignore`):** `frontend/playwright-report/`, `frontend/test-results/`.
- **Status (`2026-12-24`):** **Passed** (`14/14` tests in `3.7s` across `desktop-chromium` and `mobile-chromium` against `next start`).

```bash
cd frontend
npm run build        # required before E2E when frontend code changes
npm run test:e2e     # runs tests and writes playwright-report/index.html
npx playwright show-report
npm run test:e2e:ui
```

---

## 6. Remaining Evaluation Gaps

| Gap | Status |
|---|---|
| Live Gemini faithfulness / groundedness & token cost | **Not measured** (run opt-in `live_prompt_eval.py`) |
| Live `pgvector` + embedding Cloud latency | **Not measured** (record against Supabase Cloud) |
| Authenticated Playwright E2E flows | **Pending** (smoke suite covers public pages & `/login` redirects) |
| Human-labelled RAG corpus (50–100+ queries) | **Not created** |
| Automated LLM-as-judge rubric execution | **Not implemented** (`--judge` metadata flag only) |
