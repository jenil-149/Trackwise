# Trackwise

An adaptive coding intelligence and interview-readiness platform that learns from problem-solving history, detects recurring mistake patterns, separates problem status from concept mastery, and recommends evidence-backed practice.

> **Current repository state:** Sprints 1–5 (`supabase/` migrations `0001`–`0009`, `backend/` FastAPI + Tree-sitter C++ AST analysis + Mastery Engine + Adaptive Workout + `768d` Gemini Embeddings/`pgvector` Hybrid RAG + Personalised AI Mentor, and `frontend/` catalogue/dashboard/workout/submissions/mistakes/analytics/Mentor Drawer) are implemented through the MVP Gate; see [docs/Trackwise_PRD.md](./docs/Trackwise_PRD.md) for the consolidated product specification, [docs/implementation.md](./docs/implementation.md) for the 7-sprint implementation plan (next: Sprint 6 Extension & Interview Readiness), and [docs/engineering/ARCHITECTURE_DECISIONS.md](./docs/engineering/ARCHITECTURE_DECISIONS.md) for architectural decisions.

## Architecture Overview

- **`frontend/`**: Next.js 15 + TypeScript web application (`npm`, Tailwind v4, customized UI primitives, Motion, Phosphor Icons, Geist / Geist Mono), including the accessible native `<dialog>` AI Mentor Drawer on `/problems/[id]` and `/submissions/[id]`.
- **`backend/`**: Python 3.13 + FastAPI modular analysis (`tree-sitter-cpp` AST rules, Option C transient inspection), deterministic mastery/workout engine, `768d` Gemini embedding indexer, Hybrid RAG RRF retriever, and progressive Level `1–5` AI Mentor guardrails (`uv`, Ruff, Pytest).
- **`extension/`**: Chrome Manifest V3 side-panel client (`npm`, TypeScript/React) — planned for Sprint 6 (currently contains [extension/AGENTS.md](./extension/AGENTS.md) only).
- **`supabase/`**: PostgreSQL schema, Row-Level Security (RLS), `pgvector` (`VECTOR(768)` + HNSW + GIN FTS + Hybrid RRF RPC), and Auth (`supabase/migrations/0001_profiles_and_auth.sql`–`0009_mentor_sessions.sql`, plus pgTAP tests `0001`–`0003`).

## Prerequisites

- **Git** (`main` protected, GitHub Flow)
- **Ubuntu WSL2 / Linux** (recommended for Windows hosts)
- **Docker Engine & Docker Compose v2+** (for containerized development; Docker Desktop WSL2 backend verified)
- **Node.js 22+ & npm** (verified on Node `22` / `26` in WSL; for frontend and future extension builds)
- **Python 3.13+ & `uv` (`>=0.9`)** (for backend dependency management, linting, and tests)
- **Supabase CLI** (optional; only needed when authoring or testing database migrations locally)

> **WSL PATH note:** If Node is installed via `nvm` and `uv` is installed in `~/.local/bin`, non-login shells may not load them automatically (and Windows `node`/`npm` on `/mnt/c` may take precedence). Load them in WSL shells before running local host commands:
> ```bash
> export NVM_DIR="$HOME/.nvm"
> [ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"
> export PATH="$HOME/.local/bin:$PATH"
> ```

## Environment Setup

1. Copy the root template without modifying or committing `.env`:
   ```bash
   cp .env.example .env
   ```
2. Fill in your Supabase project values in `.env` (replace all `replace_me` / `your-project-ref` placeholders; never commit real keys):
   - `NEXT_PUBLIC_SUPABASE_URL` / `SUPABASE_URL` — Supabase project URL (Cloud `https://<project-ref>.supabase.co` or local CLI `http://127.0.0.1:54321`)
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` / `SUPABASE_PUBLISHABLE_KEY` — project anon/publishable key
   - `SUPABASE_SERVICE_ROLE_KEY` (server-only) — privileged backend key for catalog upserts
   - `SUPABASE_JWT_SECRET` (server-only, optional) — needed only for HS256 JWTs; RS256/ES256 verify via JWKS using `SUPABASE_URL`
   - `DATABASE_URL` (server-only, optional for API runtime) — direct Postgres connection string for migrations
3. **Docker Compose** reads the root `.env` automatically for both `backend` and `frontend`. When running services **outside Docker** on the host:
   - `backend/` reads both root `.env` and `backend/.env` (`backend/.env` overrides root `.env`).
   - `frontend/` (`cd frontend && npm run dev`) reads `frontend/.env.local`, so copy the public `NEXT_PUBLIC_*` and `NEXT_ALLOWED_DEV_ORIGINS` variables into `frontend/.env.local` (never put server-only keys in `frontend/.env.local`), keeping all `.env*` files untracked and uncommitted.

Key networking variables:
- `NEXT_PUBLIC_API_BASE_URL=http://localhost:8000` — used by browser requests to FastAPI.
- `INTERNAL_API_BASE_URL=http://backend:8000` — used by Next.js Server Components inside Docker Compose (`frontend/src/lib/api.ts`) so SSR calls reach FastAPI over the `trackwise_net` bridge network without breaking `localhost` host dev.
- `NEXT_ALLOWED_DEV_ORIGINS=localhost,127.0.0.1` — optional comma-separated origins passed to `next.config.ts` (`allowedDevOrigins`) when accessing Next.js dev server from a LAN or WSL host IP.

## Docker Development Setup

Docker runs `backend` (`dev` target, FastAPI on port `8000` with `--reload-dir /app/app`) and `frontend` (`dev` target, Next.js dev server on port `3000`) on an isolated bridge network (`trackwise_net`) with health checks, hot-reload bind mounts (`./backend/app` and `./frontend`), named Linux volumes (`frontend_node_modules`, `frontend_next`) to isolate container dependencies from host `node_modules`, and zero baked `.env` secrets. Each Dockerfile also provides a `prod` build target (`output: "standalone"` on Next.js, non-reload `uvicorn` on FastAPI).

```bash
# Validate compose configuration
docker compose config --quiet

# Build and start backend + frontend (waits until health checks pass)
docker compose up -d --build --wait

# Inspect running container status and health
docker compose ps

# Tail logs (all services or specific service)
docker compose logs -f
docker compose logs -f backend frontend

# Rebuild images after dependency or Dockerfile edits
docker compose build --no-cache
docker compose up -d --force-recreate

# Stop containers cleanly (keep volumes)
docker compose down

# Stop containers and recreate node_modules/.next volumes after package-lock.json changes
docker compose down -v
```

Service endpoints once healthy:
- Backend health check: `http://localhost:8000/health`
- Backend OpenAPI docs: `http://localhost:8000/docs`
- Frontend health check: `http://localhost:3000/api/health`
- Frontend app: `http://localhost:3000`

## Local Development Without Docker

### Backend (`backend/`)
```bash
cd backend
uv sync --locked --dev
uv run uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

### Frontend (`frontend/`)
```bash
cd frontend
npm ci
npm run dev
```

## Database Setup (Supabase Cloud vs. Local)

- **Default architecture (Supabase Cloud):** Trackwise uses Supabase PostgreSQL + Auth + RLS + `pgvector` (`supabase/migrations/0001_profiles_and_auth.sql` through `0009_mentor_sessions.sql`). Running against your configured Supabase Cloud project in `.env` keeps auth, JWT validation, `pgvector` retrieval, and RLS identical to production without duplicating PostgreSQL, GoTrue, PostgREST, and Kong containers inside `docker-compose.yml`. Optional live Cloud verification flags in `backend/tests/test_rls_cloud_sprint5.py`:
  - `TRACKWISE_RUN_CLOUD_READONLY_TESTS=1 uv run pytest -v tests/test_rls_cloud_sprint5.py -k readonly` (zero writes; checks anon denial + curated `hybrid_search_knowledge_chunks`)
  - `TRACKWISE_RUN_CLOUD_DB_TESTS=1 uv run pytest -v tests/test_rls_cloud_sprint5.py` (creates & cleans up ephemeral test users in `finally` to test live Cloud RLS, concurrency, idempotency, and quotas)
- **Reproducible local database & RLS testing (`Supabase CLI`):** Local CLI config is initialized in [supabase/config.jsonc](./supabase/config.jsonc) (do not re-run `supabase init --force` or overwrite committed migrations in `supabase/migrations/`):
  ```bash
  # Start local Supabase stack (applies migrations 0001-0006 cleanly)
  npx supabase start
  npx supabase status -o env

  # Reset local database cleanly from migrations
  npx supabase db reset

  # Run pgTAP database RLS isolation tests (supabase/tests/0001..0003)
  npx supabase test db

  # Run backend tests including live SupabaseStore + PostgREST RLS integration tests
  cd backend && TRACKWISE_REQUIRE_RLS_TESTS=1 uv run pytest -v

  # Stop local Supabase stack when finished
  npx supabase stop
  ```
  Map the local `npx supabase status -o env` output to `.env` (and `NEXT_PUBLIC_*` in `frontend/.env.local` for host `npm run dev`):
  - `API_URL` -> `SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_URL`
  - `PUBLISHABLE_KEY` -> `SUPABASE_PUBLISHABLE_KEY` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
  - `SECRET_KEY` (or `SERVICE_ROLE_KEY`) -> `SUPABASE_SERVICE_ROLE_KEY`
  - `JWT_SECRET` -> `SUPABASE_JWT_SECRET`
  - `DB_URL` -> `DATABASE_URL`

  Optional backend RLS test variables: `TRACKWISE_REQUIRE_RLS_TESTS=1` (fails instead of skipping if local Supabase is stopped) and `TRACKWISE_LOCAL_SUPABASE_URL`, `TRACKWISE_LOCAL_SUPABASE_PUBLISHABLE_KEY`, `TRACKWISE_LOCAL_SUPABASE_SERVICE_ROLE_KEY`, `TRACKWISE_LOCAL_SUPABASE_JWT_SECRET` (auto-discovered via `supabase status` when unset).

## Chrome Extension Development (`extension/`)

The Chrome Manifest V3 side-panel client does **not** run inside Docker because browser extensions execute directly inside Chrome on the host and communicate with `VITE_API_BASE_URL` / `VITE_WEB_APP_URL`.

- **Current status:** Scheduled for Sprint 6 (`extension/` currently contains only [extension/AGENTS.md](./extension/AGENTS.md)).
- **Planned workflow once scaffolded:**
  ```bash
  cd extension
  npm ci
  npm run build        # outputs unpacked bundle (dist/) to load in chrome://extensions
  npm run lint
  npx tsc --noEmit
  ```

## Testing & Verification Commands

### Frontend (`frontend/`)
```bash
cd frontend
npm ci
npm run lint
npx tsc --noEmit
npm test
npm run build
npm audit
```

### Backend (`backend/`)
```bash
cd backend
uv sync --locked --dev
uv run ruff check .
uv run ruff format --check .
uv run pytest -v
uvx pip-audit
```

### Docker (`./`)
```bash
docker compose config --quiet
docker compose build
docker compose up -d --wait
curl -fsS http://localhost:8000/health
curl -fsS http://localhost:3000/api/health
curl -fsSI http://localhost:3000/
docker compose down
```

## Troubleshooting

- **Wrong `node` / `npm` or `uv: command not found` in WSL:** Ensure `nvm` (`$HOME/.nvm/nvm.sh`) and `$HOME/.local/bin` appear before Windows `/mnt/c/...` entries in `$PATH`.
- **Missing `.env` warnings or redirects on `/problems`, `/submissions`, `/settings`:** Landing page (`/`), `/api/health`, and backend `/health` work without Supabase credentials, whereas authenticated app routes redirect to `/login?setup=missing_env` until `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` are configured in `.env` / `frontend/.env.local`.
- **Stale container packages after pulling `package-lock.json` changes:** Run `docker compose down -v && docker compose up -d --build` so the `frontend_node_modules` volume refreshes from the rebuilt image.
- **Cross-origin dev warning from a custom host/LAN IP:** Set `NEXT_ALLOWED_DEV_ORIGINS` (e.g., `localhost,127.0.0.1,<your-ip>`) in `.env`.
- **`npx supabase start` fails pulling an unpublished `postgrest:v17.1` image:** Linking a Cloud project may write a Cloud-only tag into git-ignored `supabase/.temp/rest-version`. Delete it (`rm -f supabase/.temp/rest-version`) before running `npx supabase start`.
- **Cloud signup confirmation emails rate-limited:** Supabase Cloud's built-in mailer is limited to ~2 emails/hour unless custom SMTP is configured; `supabase/config.jsonc` sets `auth.email.enable_confirmations: false` for development convenience.

## Known Limitations

- **`npm audit` in `frontend/`:** Reports 2 remaining advisories (`next` moderate and nested `postcss <=8.5.22` high inside `next@15.5.29`); remediating those requires a breaking major upgrade to `next@16.5.1`, which is deferred to avoid unplanned framework migration churn during active MVP sprints.
- **`extension/` & automatic code capture:** Extension source code is un-scaffolded until Sprint 6. Until then, `leetcode_public` GraphQL sync imports only public submission metadata (no source code, which LeetCode gates behind `LEETCODE_SESSION`), and users paste or load `.cpp` snippets on `/submissions/[id]` for transient AST analysis.
- **Database migrations:** Supabase CLI local stack is not bundled in `docker-compose.yml`; authenticated end-to-end flows require either Supabase Cloud credentials in `.env` or a local `supabase start` instance.

## Documentation

- Product requirements: [docs/Trackwise_PRD.md](./docs/Trackwise_PRD.md)
- Implementation roadmap: [docs/implementation.md](./docs/implementation.md)
- Design system & tokens: [docs/design/DESIGN_SYSTEM.md](./docs/design/DESIGN_SYSTEM.md) ([tokens.json](./docs/design/tokens.json))
- Root agent contract: [AGENTS.md](./AGENTS.md)
- Engineering standards:
  - [Git Workflow](./docs/engineering/GIT_WORKFLOW.md)
  - [Branching Strategy](./docs/engineering/BRANCHING_STRATEGY.md)
  - [CI/CD](./docs/engineering/CI_CD.md)
  - [Coding Standards](./docs/engineering/CODING_STANDARDS.md)
  - [Testing Standards](./docs/engineering/TESTING_STANDARDS.md)
  - [Security Standards](./docs/engineering/SECURITY_STANDARDS.md)
  - [Architecture Decisions](./docs/engineering/ARCHITECTURE_DECISIONS.md)
- Contributing guide: [.github/CONTRIBUTING.md](./.github/CONTRIBUTING.md)
