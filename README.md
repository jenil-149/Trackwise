# Trackwise

Adaptive coding-practice and interview-readiness platform: turns problem history, transient C++ AST analysis, and structured reflections into concept mastery, targeted daily workouts, and evidence-grounded hints.

## Architecture

```mermaid
flowchart LR
    Web["Next.js 16 (frontend/)"] -->|"Bearer JWT"| API["FastAPI (backend/)"]
    Ext["Chrome MV3 (extension/)"] -->|"HTTPS + JWT"| API
    API -->|"In-memory only"| AST["Tree-sitter C++"]
    API -->|"RLS User JWT"| DB[("Supabase PG17 + pgvector 768d + FTS")]
    API -.->|"Optional / consent-gated"| Gemini["Gemini API"]
```

## Quick Start

```bash
cp .env.example .env
docker compose up -d --build   # backend :8000, frontend :3000
```

See [Setup, CI/CD & Deployment](docs/SETUP_AND_DEPLOYMENT.md) for direct-process setup, env vars, migrations, and extension packaging.

## Documentation Index

| Document | Contents |
|---|---|
| [Product Requirements (PRD)](docs/Trackwise_PRD.md) | Product goals, invariants, requirements, and out-of-scope list |
| [System Architecture](docs/architecture/SYSTEM_ARCHITECTURE.md) | Stack, module map, and ADRs |
| [Database Design](docs/architecture/DATABASE_DESIGN.md) | ER diagram, 24 tables, indexes, RLS, migrations `0001`–`0013` |
| [AI, RAG & Workflows](docs/architecture/AI_RAG_AND_WORKFLOWS.md) | Embeddings, Hybrid RRF (`k=60`), prompts, guardrails, diagrams |
| [Setup, CI/CD & Deployment](docs/SETUP_AND_DEPLOYMENT.md) | Local dev, env vars, hosting, keep-alive, GitHub Actions |
| [Testing, API & Evaluation](docs/TESTING_AND_API.md) | Test results, exact API responses, rate limits, RAG/prompt verdicts |
| [Status & Limitations](docs/STATUS_AND_LIMITATIONS.md) | Feature status matrix and confirmed limitations |
| [Coding & Security Standards](docs/STANDARDS_AND_SECURITY.md) | Minimalism rules and security/RLS checklist |
| [Design System](docs/DESIGN_SYSTEM.md) | Sky & Canvas visual tokens (agent UI reference) |
| [Git & GitHub Guide](docs/GITHUB_AND_GIT.md) | Pure GitHub Flow, commits, PR flow, branch protection |
| [Chrome Extension](extension/README.md) | Unpacked install, pairing, troubleshooting |
| [AI Agent Rules](AGENTS.md) | Universal engineering rules for coding agents |

## Hosting Summary

- **Web:** Vercel (`bom1`) — `https://trackwise-seven-roan.vercel.app`
- **API:** Render (`singapore`) — `https://trackwise-backend-ypmt.onrender.com` (kept warm by UptimeRobot on `/health/live`)
- **DB/Auth:** Supabase Cloud (`ap-south-1`, PG 17, `0001`–`0013`; kept active by `production-e2e.yml` every 3 days)
- **Extension:** Downloaded directly from Web `/settings` (no GitHub Releases)
