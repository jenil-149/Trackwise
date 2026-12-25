# Trackwise

**Adaptive coding-practice and interview-readiness platform** that turns problem history, transient code analysis, and structured reflections into measurable concept mastery and targeted practice.

---

## What Problem Trackwise Solves

Passing a coding problem once does not prove mastery or prevent recurring bugs. Trackwise separates **Problem Status** (`New`, `Attempted`, `Solved`, `Mastered`) from **Concept Mastery** (`Insufficient Evidence` through `Strong`), detects recurring structural mistakes across submissions, schedules adaptive daily workouts, and provides evidence-grounded progressive AI hints without storing raw source code.

---

## Core Capabilities

- **Transient C++ Code Analysis:** Local Tree-sitter AST parsing checks loop bounds, nested scans, recursion, empty function bodies, missing fallback returns, and stalled `while` loops in memory — never saving raw source code.
- **Mistake Recurrence Lifecycle:** Distinguishes isolated sightings (`Observing`) from recurring patterns (`Open`, `Improving`, `Resolved`, `Reopened`).
- **Mastery & Adaptive Workout:** Deterministic rules calculate concept mastery from reflections, independence, and outcomes, driving a workload-capped daily queue.
- **Hybrid RAG & AI Mentor:** Combines `pgvector` (`768d` Gemini embeddings) and PostgreSQL full-text search via RRF (`k=60`) to power the contextual **Mentor Drawer** (Levels `1–5`, `mentor-v3` with explicit-request priority) and persistent **`/mentor` RAG Chat**.
- **Interview Readiness & Chrome MV3 Extension:** 8-dimension explanation rubric and zero-cost unpacked LeetCode side-panel companion with AES-256-GCM pairing (`300s` TTL) and per-problem `chrome.storage.session` conversation history.

---

## High-Level Architecture

```mermaid
flowchart LR
    Web["Next.js 15 App<br/>(frontend/)"] -->|"Bearer JWT"| API["FastAPI Backend<br/>(backend/)"]
    Ext["Chrome MV3 Extension<br/>(extension/)"] -->|"HTTPS + JWT"| API
    API -->|"In-memory only"| AST["Tree-sitter C++"]
    API -->|"RLS User JWT"| DB[("Supabase PostgreSQL<br/>+ pgvector (768d) + FTS")]
    API -.->|"Optional / consent-gated"| Gemini["Gemini API<br/>(Flash-Lite + embedding-001)"]
```

---

## Tech Stack

- **Frontend:** Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS v4, `Geist` / `Geist Mono`
- **Backend:** Python 3.13, FastAPI, Pydantic v2, `tree-sitter-cpp`, `google-genai` (optional/lazy)
- **Database:** Supabase PostgreSQL (`0001`–`0011`), RLS, `pgvector` (`VECTOR(768)`), English FTS
- **Extension:** Chrome Manifest V3, React, Vite, WebCrypto AES-256-GCM pairing

---

## Quick Start

```bash
# 1. Configure environment
cp .env.example .env

# 2. Start dev stack via Docker Compose
docker compose up -d --build

# Or run directly:
# Backend (http://localhost:8000): cd backend && uv sync --locked --dev && uv run uvicorn app.main:app --reload
# Frontend (http://localhost:3000): cd frontend && npm ci && npm run dev
```

See [Development Setup](docs/engineering/DEVELOPMENT_SETUP.md) and [Extension Installation](extension/README.md) for full details.

---

## Documentation

| Document | Purpose |
|---|---|
| [System Architecture](docs/architecture/SYSTEM_ARCHITECTURE.md) | System, component, and class/module diagrams + stack |
| [Database Design](docs/architecture/DATABASE_DESIGN.md) | Complete ER diagram, indexes, RLS, and migrations `0001`–`0011` |
| [AI & RAG Architecture](docs/architecture/AI_RAG_ARCHITECTURE.md) | Embeddings, chunking, Hybrid RRF, prompts (`llm-v2`, `mentor-v3`, `rag-qa-v2`), guardrails, privacy |
| [Workflows](docs/architecture/WORKFLOWS.md) | Auth, analysis, Mentor, persistent chat, and extension diagrams |
| [Implementation Status](docs/engineering/IMPLEMENTATION_STATUS.md) | Verified feature status matrix |
| [Testing & Evaluation](docs/engineering/TESTING_AND_EVALUATION.md) | Test suites, live results, `[RAG_EVAL]`, `[PROMPT_EVAL]` |
| [Development Setup](docs/engineering/DEVELOPMENT_SETUP.md) | Local setup, env vars, migrations, commands |
| [Deployment & CI/CD](docs/engineering/DEPLOYMENT_AND_CI.md) | GitHub Actions, extension packaging, hosting status |
| [Known Limitations](docs/KNOWN_LIMITATIONS.md) | Confirmed limitations, risks, and technical debt |
| [Product Requirements (PRD)](docs/Trackwise_PRD.md) | Product spec and requirements |
| [AI Agent Rules](AGENTS.md) | Universal engineering rules for contributors & coding agents |

---

## Project Status & Major Limitations

- **Verified:** Backend (`114 passed, 1 skipped` non-cloud, Ruff clean), Frontend (unit tests, security headers, production build), Extension (`13/13`, MV3 package green), and Supabase Cloud migrations `0001`–`0011` applied as of `2026-12-23`.
- **Hosted Targets:** Frontend on Vercel (`https://trackwise-seven-roan.vercel.app`), Backend on Render (`https://trackwise-backend-ypmt.onrender.com`), Database/Auth on Supabase Cloud.
- **Limitations:** Tree-sitter AST rules currently support C++ only; offline hybrid Precision@5 (`0.220`) needs a larger human-labelled eval dataset; live Gemini prompt accuracy eval remains opt-in.
