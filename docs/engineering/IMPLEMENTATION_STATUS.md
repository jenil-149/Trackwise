# Trackwise Implementation Status

Verified directly from source code, migrations, tests, and CI workflows on **2026-12-23**.

| Feature | Status | Evidence (Source / Migrations / Tests) | Remaining Work |
|---|---|---|---|
| Supabase Auth (PKCE, Email/Password, Reset) | **IMPLEMENTED** | `frontend/src/app/login/page.tsx`, `auth/callback/route.ts`, `backend/app/auth.py` | None for MVP |
| Problem Catalogue & Concept Taxonomy | **IMPLEMENTED** | `0002`, `0003`, `backend/app/main.py`, `frontend/src/app/problems/` | Expand curated problem mappings |
| Submission Metadata & Public Sync | **IMPLEMENTED** | `0002`, `backend/app/ingestion.py`, `public-sync-panel.tsx` (idempotent dedup, no raw code) | Authenticated sync out of scope |
| Tree-sitter C++ Transient Analysis | **IMPLEMENTED** | `backend/app/analysis/`, `cpp_adapter.py`, `pipeline.py`, `persistence.py` | Add additional languages beyond C++ |
| Mistake Recurrence Lifecycle | **IMPLEMENTED** | `0005`, `recurrence.py`, `mistake-history-panel.tsx` (humanized labels, concise bullets) | Expand static rule coverage |
| Concept & Problem Mastery Ledger | **IMPLEMENTED** | `0006`, `mastery.py`, `orchestrator.py` (parallelized `asyncio.gather`) | Ongoing tuning with real learner data |
| Adaptive Daily Workout | **IMPLEMENTED** | `0006`, `recommendations.py`, `workout-panel.tsx` (cap, overdue backlog, pull/defer/skip) | None for MVP |
| Dashboard & Current-Month Heatmap | **IMPLEMENTED** | `dashboard-panel.tsx`, `activity-heatmap.tsx` (fixed height, Month/Year toggle, zero scroll) | Optional 4×3 full-year mini-calendar modal |
| Optional Gemini Code Review (`/analyse-llm`) | **IMPLEMENTED** | `llm_gemini.py` (`llm-v2`), `llm-feedback-panel.tsx`, SHA-256 `409` guard | Live Gemini prompt eval (`TRACKWISE_LIVE_PROMPT_EVAL=1`) |
| Knowledge Chunks (`pgvector` `768d` + FTS) | **IMPLEMENTED** | `0007`, `0008`, `chunker.py`, `embeddings.py`, `indexer.py` | Increase curated knowledge corpus |
| Hybrid RAG Retrieval (RRF `k=60`) | **IMPLEMENTED** | `0009`, `retriever.py`, `[RAG_EVAL]` offline check | Human-labelled eval dataset to improve hybrid Precision@5 |
| Contextual AI Mentor Drawer (L1–5) | **IMPLEMENTED** | `0009`, `service.py`, `policy.py` (`mentor-v3` explicit-request priority), `mentor-drawer.tsx` | Live user feedback review |
| Persistent `/mentor` RAG Chat History | **IN TESTING** | `0011_mentor_chat_persistence.sql` (Applied Cloud), `service.py`, `rag-chat-workspace.tsx`, unit/API tests | Cross-device manual E2E check |
| Interview Readiness (8 Dimensions) | **IN TESTING** | `0010_readiness_and_exports.sql` (Applied Cloud), `readiness.py`, `readiness-workspace.tsx` (collapsible form) | Live user check |
| Chrome MV3 Extension & AES-GCM Pairing | **IN TESTING** | `extension/`, `0010` (Applied Cloud), `300s` TTL, `chrome.storage.session` history, `extension.test.tsx` (`13/13` pass) | Final live LeetCode verification |
| Account Export (`FR-005`) & Deletion (`FR-004`) | **IMPLEMENTED** | `storage.py` (paginated export), `account-privacy-panel.tsx` (includes `hint` + `chat` mentor tables) | Periodic cascade verification |
| CI/CD, Security Audit & Extension Packaging | **IMPLEMENTED** | All 6 workflows in `.github/workflows/`, `.github/dependabot.yml`, security headers in `next.config.ts` & `main.py` | Verify GitHub repo vars (`PROD_SUPABASE_URL`, `PROD_SUPABASE_PUBLISHABLE_KEY`) |
| Hybrid RAG Evaluation (`10q` baseline + `40q` expanded) | **IMPLEMENTED (Measured Offline)** | `rag_eval_dataset_v1.json`, `test_rag_evaluation.py`, [TESTING_AND_EVALUATION.md](./TESTING_AND_EVALUATION.md) | Build larger human-labelled corpus + Cloud latency telemetry |
| Prompt Quality Evaluation (`prompt-eval-v2`, `20` cases) | **IMPLEMENTED (Measured Offline)** | `prompt_eval_dataset_v1.json`, `prompt_eval.py` | Distinct from live Gemini accuracy |
| Live Gemini Evaluation Runner | **IMPLEMENTED (Pending Run)** | `backend/tests/evals/live_prompt_eval.py` (`TRACKWISE_LIVE_PROMPT_EVAL=1`) | Execute explicitly with API key (~20 calls) |
| Playwright E2E Infrastructure | **IMPLEMENTED** | `frontend/playwright.config.ts`, `frontend/e2e/smoke.spec.ts` (`@playwright/test 1.66.1`) | Expand beyond smoke suite to authenticated flows |
| Playwright Browser Execution | **IMPLEMENTED** | `14/14` passed (`3.7s`, desktop & mobile); HTML report at `frontend/playwright-report/index.html` | Open locally with `cd frontend && npx playwright show-report` |
| Offline ML (`scikit-learn` baseline) | **PLANNED (Deferred)** | Explicitly excluded from current roadmap | Revisit once sufficient consented data exists |
| Production Web/API Hosting | **ACTIVE (Verify Env)** | Vercel (`trackwise-seven-roan.vercel.app`) & Render (`trackwise-backend-ypmt.onrender.com`) | Confirm Render `SUPABASE_SERVICE_ROLE_KEY` & `ALLOWED_ORIGINS` |
| Cost Telemetry Dashboard & LLM-as-Judge | **PLANNED** | `--judge` metadata flag scaffolded in `live_prompt_eval.py` | Implement rubric judge & usage dashboards |

> **Cloud status:** Migrations `0001`–`0011` are applied on Supabase Cloud (`pboswzutagzaxtqbbgvs`) as of `2026-12-23`. Remaining checks are live manual cross-device `/mentor` E2E and live LeetCode extension E2E verification.
