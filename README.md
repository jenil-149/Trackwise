# Trackwise

An adaptive coding intelligence and interview-readiness platform that learns from problem-solving history, detects recurring mistake patterns, separates problem status from concept mastery, and recommends evidence-backed practice.

> **Current repository state:** Sprint 1 foundation (`supabase/`, `backend/`, `frontend/`) is implemented and merged; see [docs/Trackwise_PRD.md](./docs/Trackwise_PRD.md) for the consolidated product specification, [docs/implementation.md](./docs/implementation.md) for the 7-sprint implementation plan, and [docs/engineering/ARCHITECTURE_DECISIONS.md](./docs/engineering/ARCHITECTURE_DECISIONS.md) for active architectural decisions.

## Architecture Overview

- **`frontend/`**: Next.js + TypeScript web application (`npm`, Tailwind v4, customized shadcn/ui, Motion, Phosphor Icons, Geist / Geist Mono).
- **`backend/`**: Python 3.13 + FastAPI modular analysis, ML, RAG, and mentor-policy service (`uv`, Ruff, Pytest, Tree-sitter, scikit-learn, Gemini adapter).
- **`extension/`**: Chrome Manifest V3 side-panel client (`npm`, TypeScript/React) calling authenticated backend APIs on explicit user action.
- **`supabase/`**: PostgreSQL schema, Row-Level Security (RLS), Auth, and `pgvector` retrieval storage.

## Local Tooling Prerequisites

- **Git** (`main` protected, GitHub Flow)
- **Node.js** + **npm** (frontend and extension)
- **Python 3.13** + **uv** + **Ruff** (backend)
- **Supabase CLI** (when working on local database migrations and RLS checks)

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
