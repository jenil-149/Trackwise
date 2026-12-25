# Known Limitations & Technical Debt

Technically honest inventory of confirmed limitations, potential risks, and unverified assumptions as of **2026-12-23**.

---

## 1. Confirmed Limitations

| Area | Issue | Impact | Severity | Suggested Resolution |
|---|---|---|---|---|
| **RAG Benchmark Scope** | Expanded `rag-eval-40-v1` uses 40 curated queries with an in-memory deterministic embedder | Results are dataset-specific; do not prove universal accuracy, live Cloud latency, or formal leakage immunity | **Medium** | Expand to 50–100+ human-labelled queries with live Cloud `pgvector` telemetry |
| **Live Gemini Evaluation** | `prompt-eval-v2` (20 cases) is measured offline only; `live_prompt_eval.py` has not yet been executed | Does not measure live Gemini faithfulness, latency, token cost, or model drift | **Medium** | Run opt-in `TRACKWISE_LIVE_PROMPT_EVAL=1 uv run python -m tests.evals.live_prompt_eval --max-cases 20` |
| **Authenticated E2E Coverage** | Playwright smoke suite (`smoke.spec.ts`) covers public routes and `/login` redirects (`14/14` passed) | Authenticated dashboard, workout, and mentor drawer flows still rely on Vitest + manual QA | **Low** | Add seeded test-auth storageState specs in `frontend/e2e/` |
| **Language Analysis** | Deterministic Tree-sitter AST rules support **C++ only** | Python/JS/Java submissions record `unsupported_language` limitations for AST rules | **Medium** | Implement additional `LanguageAdapter` subclasses incrementally |
| **Extension Extraction** | LeetCode DOM/Monaco internals can shift; `.view-lines` fallback only captures visible viewport lines | Long solutions may require manual paste fallback | **Medium** | Maintain selector/Fiber tests and keep manual paste first-class |
| **Deployment Env Verification** | Frontend (Vercel) and Backend (Render) targets are live, but dashboard env vars are not code-managed | Missing `SUPABASE_SERVICE_ROLE_KEY` or `ALLOWED_ORIGINS` causes pairing `503`/CORS failures | **Medium** | Verify Render env vars and GitHub repo variables (`PROD_SUPABASE_*`) |
| **Data Window** | Readiness & `/mentor` problem dropdowns load latest `50` problems (`GET /api/v1/problems?limit=50`) | Users with >50 problems may not see older problems in dropdowns | **Low** | Add server-side search query parameter to `ProblemCombobox` |
| **Latency** | Dashboard `/dashboard` queries Supabase Cloud over HTTPS (`cache: "no-store"`) | Cold/distant Cloud latency can push element render past 2.5s LCP despite streaming & `asyncio.gather` | **Medium** | Co-locate backend region with Supabase Cloud and profile `rpc_get_analytics` |
| **Dev Mode Noise** | React DevTools Chrome extension (`installHook.js`) logs a known React 19/Next 15 error locally | Cosmetic dev overlay noise only (no production impact) | **Low** | Update React DevTools or restrict site access to "On click" |
| **Next.js 15 Bundled PostCSS** | `next@15.5.29` pins nested `postcss@8.4.31` (latest `next@15.5.31` also pins `8.4.31`), triggering 4 advisories: `GHSA-r28c-9q8g-f849` (high, `<=8.5.17`), `GHSA-6g55-p6wh-862q` (high, `<=8.5.11`), `GHSA-fxqj-rqcc-2cmp` (moderate, `<=8.5.22`), `GHSA-qx2v-qp2m-jg93` (moderate, `<8.5.10`). Top-level `@tailwindcss/postcss@4.3.5` and `vite@7.3.8` already use `postcss@8.5.35` | **Low runtime exposure:** PostCSS runs only at build/dev time on trusted repo CSS (`globals.css`, `tokens.css`, Tailwind v4), never on untrusted user CSS. Note: `security.yml` `dependency-audit` flags this `high` advisory on `frontend/` | **Low** | Schedule a planned Next.js 16 migration (`next@16.5.3` bundles `postcss@8.5.23`): rename `frontend/src/middleware.ts` → `proxy.ts` (Node.js runtime), bump `eslint-config-next`, and verify React 19, headers, standalone Docker build, and Vercel deploy |

---

## 2. AI & Security Boundaries (Potential Risks)

- **Defense-in-depth, not formal proofs:** Nonced `<UNTRUSTED_*>` XML envelopes and heuristic/Tree-sitter leakage checks sharply reduce prompt injection and premature solution leakage, but cannot mathematically guarantee zero leakage against novel adversarial prompts. Source code is handled transiently in memory without persistence or logging (immutable Python `str`/`bytes` remain until garbage collection).
- **External provider dependency:** Gemini outage or quota exhaustion forces fallback to deterministic summaries (`degraded_fallback: true`) or `503` when no stored knowledge matches.
- **Legacy `localStorage` import:** Importing legacy `/mentor` browser chats replays only the first user prompt per chat to generate a persisted server thread (bounded to 10 chats to respect daily quotas).

---

## 3. Unverified Assumptions

- **Live RLS & concurrency on Supabase Cloud for `0010` / `0011`:** Both migrations are applied on Cloud (`pboswzutagzaxtqbbgvs`), and automated `InMemoryStore` tests pass; live two-account Cloud RLS smoke testing remains recommended.
- **Production token cost & latency per request:** Measured only with offline/mocked tests; live Gemini latency and per-turn billing are `Not measured`.
- **Live unpacked extension E2E across LeetCode SPA transitions:** Automated unit/DOM tests pass (`13/13`); final manual pass against live `leetcode.com` + paired Cloud backend remains pending.
