# Development Setup Guide

Consolidated local setup instructions for Trackwise (Linux / WSL2 recommended).

---

## 1. Prerequisites

- **Node.js `22+`** and `npm` (for `frontend/` and `extension/`)
- **Python `3.13`** and **`uv`** (for `backend/`)
- **Docker Desktop / Docker Engine** (optional, for running the local dev stack via `docker-compose.yml`)
- **Google Chrome / Edge / Brave** (for loading the unpacked MV3 extension)
- A **Supabase Cloud** project (primary database/auth target)

---

## 2. Environment Configuration

Copy `.env.example` to `.env` (never commit `.env` files):

```bash
cp .env.example .env
```

Key environment variables (see `backend/app/config.py` for defaults):

| Variable | Required | Description |
|---|---|---|
| `SUPABASE_URL` | Yes | Supabase project URL |
| `SUPABASE_PUBLISHABLE_KEY` | Yes | Public anon/publishable key |
| `SUPABASE_SERVICE_ROLE_KEY` | Curated/Pairing | Server-only key for curated chunks & single-use pairing RPCs |
| `SUPABASE_JWT_SECRET` | HS256 only | Optional if using JWKS verification |
| `ALLOWED_ORIGINS` | Yes | Comma-separated CORS list (include `http://localhost:3000,chrome-extension://nddkdoadlpbjclmnamkbfbdnebeodmmd`) |
| `GEMINI_API_KEY` | Optional | Enables `/analyse-llm`, Gemini Mentor generation, and `gemini-embedding-001` |
| `GEMINI_MODEL` | Optional | Defaults to `gemini-2.5-flash-lite` |
| `EMBEDDING_MODEL` | Optional | Defaults to `gemini-embedding-001` (`768` dimensions) |
| `MENTOR_DAILY_QUOTA_PER_USER` | Optional | Defaults to `30` (`LLM_DAILY_QUOTA_PER_USER=20`, `COMBINED_AI_DAILY_QUOTA_PER_USER=45`) |

*Trackwise boots and runs all deterministic/AST/mastery/readiness features even when `GEMINI_API_KEY` is unset.*

---

## 3. Running Locally (Direct Processes)

### Backend (`http://localhost:8000`)
```bash
cd backend
uv sync --locked --dev
uv run uvicorn app.main:app --reload --port 8000
```

### Frontend (`http://localhost:3000`)
```bash
cd frontend
npm ci
npm run dev
```

*(For accurate Core Web Vitals / LCP measurement, test with `npm run build && npm run start` instead of `npm run dev`.)*

---

## 4. Running via Docker Compose

```bash
docker compose up -d --build
docker compose ps
```

- Backend healthcheck: `http://localhost:8000/health`
- Frontend healthcheck: `http://localhost:3000/api/health`
- Stop containers: `docker compose down`

After changing Python dependencies or backend code that isn't auto-reloaded, run `docker compose up -d --build backend`.

---

## 5. Chrome Extension Setup (Unpacked)

See [extension/README.md](../../extension/README.md) for full details:

```bash
cd extension
npm ci
npm run package
```

Extract `extension/release/trackwise-extension-v0.1.0.zip`, open `chrome://extensions`, enable **Developer mode**, and click **Load unpacked** pointing at the folder containing `manifest.json`.

---

## 6. Database Migrations (Supabase Cloud)

Apply pending migrations explicitly (requires review and approval):

```bash
npx supabase db push --remote
```

Seed/reindex curated global knowledge chunks (requires `GEMINI_API_KEY` and `SUPABASE_SERVICE_ROLE_KEY`):

```bash
cd backend
uv run python -m app.rag.reindex --curated-only
```

---

## 7. Running Verification Suites

```bash
# Backend
cd backend && uv run ruff check . && uv run ruff format --check . && uv run pytest -q

# Frontend
cd frontend && npm run lint && npx tsc --noEmit && npm test && npm run build

# Extension
cd extension && npm run lint && npx tsc --noEmit && npm test && npm run build
```
