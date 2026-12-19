# Trackwise

An adaptive coding intelligence and interview-readiness platform that learns from problem-solving history, detects recurring mistake patterns without persisting raw source code, tracks concept mastery separately from problem status, and delivers evidence-backed practice and progressive AI mentoring.

> **Current status:** Sprints 1–6 implemented locally on `feature/sprint-6-readiness-and-extension` (`supabase/` migrations `0001`–`0010` with `0010` pending Cloud push approval, FastAPI backend, Next.js frontend including `/mentor` RAG Chat & `/readiness`, and Chrome MV3 companion extension). See [docs/architecture.md](./docs/architecture.md), [docs/implementation.md](./docs/implementation.md), and [docs/Trackwise_PRD.md](./docs/Trackwise_PRD.md).

## Main Capabilities

- **Option C Code Inspection:** Parses submitted C++ solutions transiently in memory with `tree-sitter-cpp`, stores structural findings and metrics only, and zeros/discards code buffers in `finally`.
- **Mistake Recurrence & Separation of Concerns:** Separates problem status (`New`, `Attempted`, `Solved`, `Mastered`) from concept mastery (`insufficient_evidence` through `strong`), requiring `>= 2` distinct submissions before flagging a recurring mistake.
- **Adaptive Practice & Readiness:** Generates daily workouts prioritizing regression and weak concepts within `daily_workload_limit`, plus an 8-dimension Interview Readiness rubric (`/readiness`) without composite hiring scores.
- **Hybrid RAG & Progressive AI Mentor:** Combines `768d` Gemini embeddings (`pgvector` HNSW) + PostgreSQL FTS (`RRF`), Level `1–5` server-locked hints with solution-leakage guardrails (`MentorDrawer`), optional code review auto-recording findings/mistakes, and global RAG Q&A (`/mentor`).
- **Chrome MV3 Companion & Privacy Controls:** Side-panel companion (`extension/`) with one-time encrypted pairing, authoritative LeetCode slug detection, explicit-action code reads + manual paste fallback, plus `FR-005` JSON export and `FR-004` account deletion.

## Repository Structure

```text
Trackwise/
├── backend/                 # Python 3.13 + FastAPI API, Tree-sitter rules, Mastery/Readiness, Hybrid RAG & Mentor
│   ├── app/
│   │   ├── analysis/        # LanguageAdapter, CppTreeSitterAdapter, rules, persistence, optional Gemini adapter
│   │   ├── learning/        # Mastery reducer, adaptive workout scheduler, LeetCode tag backfill, readiness rubric
│   │   ├── mentor/          # Hint progression policy, prompt-injection/leakage guardrails, Gemini provider
│   │   └── rag/             # Insight chunker, 768d embedding indexer, Hybrid RRF retriever
│   └── tests/               # Deterministic unit, API, RAG eval, and optional Cloud RLS tests
├── frontend/                # Next.js 15 App Router web UI, Tailwind v4, Phosphor Icons, Geist/Geist Mono
│   └── src/
├── extension/               # Chrome MV3 side-panel companion (Vite/React/TS, zero secrets, ZIP packaging)
│   ├── public/              # manifest.template.json (fixed public extension key) & PNG icons
│   └── src/                 # sidepanel/, content/ (MAIN + ISOLATED bridge), background/, shared/
├── supabase/
│   ├── migrations/          # 0001_profiles_and_auth.sql .. 0010_readiness_and_exports.sql
│   └── tests/               # 0001 .. 0004 pgTAP cross-user RLS & RPC isolation tests
├── docs/                    # PRD, architecture.md, implementation.md, design system, engineering ADRs & guides
└── .github/workflows/       # ci.yml, security.yml (Gitleaks), extension-release.yml
```

## Prerequisites

- **Git** (`main` protected, GitHub Flow)
- **Ubuntu WSL2 / Linux** (recommended on Windows hosts)
- **Docker Engine & Docker Compose v2+** (for containerized dev builds)
- **Node.js 22+ & `npm`** (for `frontend/` and `extension/`)
- **Python 3.13+ & `uv` (`>=0.9`)** (for `backend/`)
- **Supabase CLI** (optional; for local DB/pgTAP testing or pushing remote migrations)

> **WSL PATH note:** Load `nvm` and `$HOME/.local/bin` before running host commands if needed:
> ```bash
> export NVM_DIR="$HOME/.nvm"
> [ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"
> export PATH="$HOME/.local/bin:$PATH"
> ```

## Environment Configuration

1. Copy the template without committing `.env`:
   ```bash
   cp .env.example .env
   ```
2. Fill in your Supabase values in `.env`:
   - Public: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
   - Server-only: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, optional `SUPABASE_JWT_SECRET`, optional `DATABASE_URL`
   - Optional AI (server-only): `GEMINI_API_KEY` (app starts and falls back deterministically when disabled)
   - CORS: `ALLOWED_ORIGINS=http://localhost:3000,chrome-extension://nddkdoadlpbjclmnamkbfbdnebeodmmd` (`ALLOWED_ORIGIN_REGEX` stays empty/disabled by default)
3. When running `frontend/` outside Docker (`cd frontend && npm run dev`), copy `NEXT_PUBLIC_*`, `NEXT_PUBLIC_API_BASE_URL`, `INTERNAL_API_BASE_URL`, and `NEXT_ALLOWED_DEV_ORIGINS` into `frontend/.env.local`. Never place server-only keys in `frontend/.env.local` or `extension/`.

## Starting Services

### Option A: Docker Compose (`backend` + `frontend`)
```bash
docker compose config --quiet
docker compose up -d --build --wait
curl -fsS http://localhost:8000/health
curl -fsS http://localhost:3000/api/health
```
- Web app: `http://localhost:3000`
- FastAPI OpenAPI docs: `http://localhost:8000/docs`

### Option B: Local Host Startup
**Backend (`backend/`):**
```bash
cd backend
uv sync --locked --dev
uv run uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```
**Frontend (`frontend/`):**
```bash
cd frontend
npm ci
npm run dev
```

## Database Setup (`supabase/`)

- **Default (Supabase Cloud):** Configure your Cloud project credentials in `.env`. Migrations `0001`–`0009` are applied to Cloud (`0010_readiness_and_exports.sql` awaits explicit Cloud push approval via `npx supabase db push --remote`).
- **Local Supabase CLI (optional):**
  ```bash
  npx supabase start
  npx supabase test db        # runs pgTAP suites 0001..0004
  npx supabase stop
  ```

## Chrome Extension Installation (`extension/`)

1. Package the extension locally (or download `trackwise-extension-v*.zip` from GitHub Releases):
   ```bash
   cd extension
   npm ci
   npm run package
   ```
2. Extract `extension/release/trackwise-extension-v0.1.0.zip` into a folder (e.g. `extension/extracted/`).
3. Open `chrome://extensions`, enable **Developer mode**, and click **Load unpacked**.
4. **Important:** Select the extracted **folder that directly contains `manifest.json`**, not the `.zip` file itself.
5. See [extension/README.md](./extension/README.md) for Web-to-Extension pairing, email/password auth, manual paste fallback, and troubleshooting.

## Testing & Verification Commands

```bash
# Backend
cd backend && uv run ruff check . && uv run ruff format --check . && uv run pytest -q

# Frontend
cd frontend && npm run lint && npx tsc --noEmit && npm test && npm run build

# Chrome Extension
cd extension && npm run lint && npx tsc --noEmit && npm test && npm run package
```

## Current Limitations

- Migration `0010_readiness_and_exports.sql` is verified locally and awaits approval to apply to Supabase Cloud.
- Manual Chrome E2E verification against live LeetCode UI and live Vercel/Render production deployments are not yet provisioned (`ci.yml` & `security.yml` validate deterministically offline).
- Automated `leetcode_public` sync imports metadata only; source code is processed only upon explicit web or extension actions with Option C transient disposal.

## Documentation Index

- Technical architecture: [docs/architecture.md](./docs/architecture.md)
- Implementation status & API inventory: [docs/implementation.md](./docs/implementation.md)
- Product requirements: [docs/Trackwise_PRD.md](./docs/Trackwise_PRD.md)
- Extension guide: [extension/README.md](./extension/README.md)
- Engineering standards & CI/CD: [docs/engineering/ARCHITECTURE_DECISIONS.md](./docs/engineering/ARCHITECTURE_DECISIONS.md), [docs/engineering/CI_CD.md](./docs/engineering/CI_CD.md), [docs/engineering/SECURITY_STANDARDS.md](./docs/engineering/SECURITY_STANDARDS.md), [AGENTS.md](./AGENTS.md)
