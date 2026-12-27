# System Architecture & HLD

Plain-language overview of how Trackwise fits together, runs in production, stays fast, handles errors, and scales.

---

## 1. High-Level Design (HLD) & Deployment Topology

```mermaid
flowchart TB
    User["Learner (Browser / LeetCode Tab)"]

    subgraph Edge["Client & Edge Layer"]
        Web["Next.js 16 App Router<br/>Vercel (bom1, Mumbai)"]
        Ext["Chrome MV3 Side Panel<br/>(unpacked from /settings)"]
    end

    subgraph Backend["API Layer (Render, singapore — 1 instance)"]
        API["FastAPI Modular Monolith<br/>Python 3.13 + Tree-sitter C++"]
    end

    subgraph Data["Data & Auth Layer (Supabase, ap-south-1, Mumbai)"]
        Auth["Supabase Auth (JWT / PKCE)"]
        DB[("PostgreSQL 17 + RLS<br/>pgvector (768d) + FTS")]
    end

    Gemini["Google Gemini API<br/>(optional, consent-gated)"]
    Ops["UptimeRobot (/health/live)<br/>GitHub Actions (E2E every 3d)"]

    User --> Web
    User --> Ext
    Ext -.->|"Click-only postMessage"| User
    Web -->|"Auth cookies / SSR"| Auth
    Ext -->|"AES-GCM pairing or email"| Auth
    Web -->|"HTTPS + Bearer JWT"| API
    Ext -->|"HTTPS + Bearer JWT"| API
    API -->|"HS256 / JWKS verify"| Auth
    API -->|"RLS User JWT"| DB
    API -.->|"Lazy SDK, consented only"| Gemini
    Ops -.->|"Keep-alive & checks"| API
    Ops -.->|"DB activity every 3d"| DB
```

**Trust boundaries:**
- Browsers and the Chrome extension hold **public keys only** (`NEXT_PUBLIC_*`, `VITE_*`). Zero secrets live in client bundles.
- FastAPI verifies every JWT before running any handler and never trusts a client-supplied `user_id`.
- Raw source code stays **in memory only** (`bytearray` zeroed in `finally`) and is never saved to Postgres or logs.

---

## 2. Request Lifecycle, Caching & Concurrency

- **Web auth flow:** `frontend/src/proxy.ts` verifies session cookies via Supabase Auth before protected routes render, skipping `/`, `/api/health`, `/api/extension/download`, and cookieless `/login`.
- **Caching (safe read-only only — never user rows or code):**
  - Catalog caches (`concepts`, `topic_tag_mappings`, `problem_concepts` counts) in `backend/app/storage.py`: **`300s` TTL** in memory.
  - Deep readiness check (`/health/ready?deep=true`): **`30s` cache** in app state.
  - Dashboard and user API responses: uncached (`no-store`) so mastery/workout state stays fresh.
- **Concurrency & race safety:**
  - `AsyncUserLockPool` (`rate_limit.py`) serializes AI quota checks per `user_id` on the single backend instance.
  - `append_mentor_turn` RPC uses an optimistic lock on `current_hint_level` (returns `409` on concurrent double-tap).
  - `claim_extension_pairing_code` RPC atomically claims and wipes ciphertext + IV so a code works exactly once.
  - `submission_analyses` is immutable (`reject_immutable_update()` trigger); `llm_feedback` checks canonical code `SHA-256` (`409` if code changed).
- **Failure & fallback behavior:** Missing or failing Gemini degrades cleanly to deterministic AST rules, sparse-only FTS, deterministic RAG summaries (`degraded_fallback: true`), or `503` when no evidence matches.

## 3. Scaling Bottlenecks & Upgrade Path

| Current Setup | Limit / Bottleneck | Next Step When Scaling |
|---|---|---|
| Single Render container | In-memory rate limiter resets on restart & isn't shared across replicas | Swap `RateLimiterBackend` to Redis |
| In-memory `300s` catalog cache | Per-instance copy (tiny, safe for static catalog) | Move to Redis only if catalog grows large |
| `production-e2e.yml` every 3 days | Keeps Supabase Free from 7-day pause | Upgrade Supabase plan for always-on prod |
| UptimeRobot on `/health/live` | Keeps Render free dyno warm externally | Upgrade to Render Starter if cold starts appear |
| Synchronous `Tree-sitter` AST | Runs fast inside FastAPI (`<= 64 KiB` cap) | Offload to worker queue only for multi-language heavy loads |

---

## 4. Tech Stack & Module Map

| Layer | Technology | Core Modules |
|---|---|---|
| Frontend (`frontend/`) | Next.js `16.5.3`, React 19, TypeScript, Tailwind v4, `Geist`/`Geist Mono`, `@phosphor-icons/react` | `proxy.ts`, `lib/api.ts`, `lib/supabase/` (Auth only), `app/*`, `components/*` (`dashboard-panel`, `workout-panel`, `mentor-drawer`, `rag-chat-workspace`, `readiness-workspace`, `mistake-history-panel`, `analysis-workspace`, `llm-feedback-panel`, `extension-connect-panel`, `account-privacy-panel`, `ui/app-shell`) |
| Backend (`backend/app/`) | Python 3.13, FastAPI, Pydantic v2, `httpx`, `pyjwt[crypto]`, `tree-sitter-cpp`, optional `google-genai`, `uv`, `ruff` | `main.py` (41 routes, guard middleware, headers), `config.py`, `auth.py`, `rate_limit.py`, `storage.py` (`TrackwiseStore` + `SupabaseStore`; test fake in `tests/fakes.py`), `ingestion.py`, `analysis/`, `learning/`, `rag/`, `mentor/`, `prompts/` |
| Database (`supabase/`) | PostgreSQL 17 (`0001`–`0013`), RLS, `pgvector` (`768d`), English FTS | See [DATABASE_DESIGN.md](./DATABASE_DESIGN.md) |
| Extension (`extension/`) | Chrome MV3, React, Vite, WebCrypto AES-256-GCM | `background/service-worker.ts`, `content/{content-script,page-bridge,editor-detector}.ts`, `sidepanel/` (Get Hint, Analyse Code, Explain) |

---

## 5. Key Architecture Decisions (ADRs)

| ID | Decision | Reason |
|---|---|---|
| ADR-001 | Modular monolith (Next.js + FastAPI + MV3) | Avoids microservice overhead while isolating Python AST/AI |
| ADR-002 | Supabase PG17 + Auth + `pgvector` (`768d`) | One platform with unified RLS; no Neon or extra vector DB |
| ADR-003 | Deterministic AST/rules before Gemini | Reproducible, low-cost, safe fallback when AI is down |
| ADR-004 | Separate Problem Status, Concept Mastery, and Workout cap | `Accepted` ≠ `Mastered`; prevents unnecessary repeats |
| ADR-005 | Transient code processing (Option C) | Zero raw source code saved in DB or logs |
| ADR-006 | Pure GitHub Flow + `npm` + `uv` + `ruff` | Simple single-branch workflow and locked dependencies |
| ADR-007 | Sky & Canvas design system ([DESIGN_SYSTEM.md](../DESIGN_SYSTEM.md)) | Clean dual-mode tokens, one icon family (`@phosphor-icons/react`) |
| ADR-008 | Exclude `FR-005` export & standalone `scikit-learn` ML | Keeps codebase minimal; rules + RAG + Gemini fit current scope |
