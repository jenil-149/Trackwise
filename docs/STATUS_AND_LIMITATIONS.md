# Status & Known Limitations

Snapshot verified from code, migrations, and tests on **2026-12-27**.

## 1. Feature Status

| Feature | Status | Key Evidence | Notes |
|---|---|---|---|
| Supabase Auth (PKCE, Email/Password, Reset) | **Done** | `login/page.tsx`, `auth/callback/route.ts`, `auth.py` | Complete |
| Catalogue, Taxonomy & Public LeetCode Sync | **Done** | `0002`, `0003`, `ingestion.py`, `public-sync-panel.tsx` | Idempotent dedup; metadata only |
| Transient C++ AST Analysis | **Done** | `analysis/cpp_adapter.py`, `pipeline.py`, `persistence.py` | C++ only; immutable history |
| Mistake Recurrence Lifecycle | **Done** | `0005`, `recurrence.py`, `mistake-history-panel.tsx` | `observing` vs recurring `open` |
| Mastery Ledger, Workout & Analytics RPC | **Done** | `0006`, `0013` (`rpc_get_analytics`), `mastery.py`, `recommendations.py` | Workload cap + overdue backlog |
| Optional Gemini Code Review (`/analyse-llm`) | **Done** | `llm_gemini.py` (`llm-v2`), `llm-feedback-panel.tsx` | Consent + SHA-256 `409` guard |
| Hybrid RAG (`pgvector` `768d` + FTS, RRF `k=60`) | **Done** | `0007`–`0009`, `chunker.py`, `embeddings.py`, `retriever.py` | Sparse-only fallback |
| Mentor Drawer (L1–5) & `/mentor` Chat | **Done** (`chat` in live QA) | `0009`, `0011`, `mentor/service.py`, `mentor-drawer.tsx`, `rag-chat-workspace.tsx` | Cross-device manual check recommended |
| Interview Readiness (8 Dimensions) | **In testing** | `0010`, `readiness.py`, `readiness-workspace.tsx` | Live user QA pending |
| Chrome MV3 Extension & AES-GCM Pairing | **In testing** | `extension/`, `0010`, `0012`, `frontend/public/downloads/` | Live LeetCode transition check pending |
| Account Deletion (`FR-004`) | **Done** | `storage.py`, `account-privacy-panel.tsx` | `learning_data_only` & `full_account` |
| Learning History Export (`FR-005`) | **Removed** | Removed from backend, tests, and PRD | Not planned |
| Predictive ML (`scikit-learn`) | **Out of scope** | Excluded from PRD | Revisit only with consented data + ADR |

## 2. Known Limitations

| Area | Limitation | Severity | Mitigation / Next Step |
|---|---|---|---|
| **Language Analysis** | Tree-sitter rules support **C++ only** | Medium | Add new `LanguageAdapter` subclasses incrementally |
| **RAG & Prompt Evals** | Measured offline (`40` RAG queries, `20` prompt cases) with deterministic fixtures | Medium | Expand human-labelled RAG set; run opt-in `live_prompt_eval.py` with API key |
| **Extension Extraction** | `.view-lines` DOM fallback reads rendered viewport lines only | Medium | Manual paste fallback stays first-class |
| **Rate Limiter** | In-memory sliding window resets on restart, single instance only | Low | Swap in Redis via `RateLimiterBackend` if scaling horizontally |
| **Problem Dropdowns** | Readiness & `/mentor` load latest `50` problems (`limit=50`) | Low | Add server-side search query parameter |
| **Dashboard Env Vars** | Vercel/Render env vars live in platform dashboards | Medium | Verify `SUPABASE_SERVICE_ROLE_KEY` and `ALLOWED_ORIGINS` after config changes |
| **Extension ZIP Sync** | Unpacked ZIP lives in `frontend/public/downloads/` | Low | Copy after rebuild; `verify-release.mjs` checks existence |

## 3. Unverified Live Items

- Live Gemini faithfulness, token cost, and latency (`TRACKWISE_LIVE_PROMPT_EVAL=1` not yet run).
- Live Cloud k6 RTT (`performance.yml` verified locally, not yet dispatched against Cloud).
- Live LeetCode SPA transitions with the latest unpacked extension build.
