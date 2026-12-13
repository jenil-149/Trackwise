# Branching Strategy

Trackwise uses **Pure GitHub Flow** with short-lived, feature-isolated branches targeting a protected `main` branch. There is no long-lived `develop` branch; small teams and AI coding agents avoid merge skew and stale integration queues by integrating small, verified PRs directly into `main`.

## Branch Types & Naming

| Branch | Purpose | Lifetime |
|---|---|---|
| `main` | Production-ready, protected branch; always deployable | Permanent |
| `feature/<ticket>-<description>` | New product functionality (ticket optional if unnumbered) | Short-lived; delete on merge |
| `fix/<ticket>-<description>` | Non-critical bug fixes | Short-lived; delete on merge |
| `hotfix/<ticket>-<description>` | Urgent production fixes | Short-lived; delete on merge |
| `refactor/<description>` | Internal restructuring without behaviour change | Short-lived; delete on merge |
| `docs/<description>` | Documentation updates | Short-lived; delete on merge |
| `test/<description>` | Test infrastructure, fixtures, evaluation sets, coverage | Short-lived; delete on merge |
| `ci/<description>` | GitHub Actions, build, and deployment pipeline updates | Short-lived; delete on merge |
| `chore/<description>` | Dependency updates, repo setup, maintenance | Short-lived; delete on merge |
| `security/<description>` | Auth, RLS, secret handling, vulnerability patches | Short-lived; delete on merge |

Use lowercase kebab-case for `<description>`.

## Feature Isolation Rules

- **One deliverable concern per branch:** Keep unrelated features on separate branches (e.g., `feature/submission-analysis`, `feature/mistake-detection`, `feature/concept-mastery`, `feature/adaptive-recommendations`, `feature/ai-mentor`, `feature/rag-retrieval`, `feature/browser-extension`, `feature/interview-readiness`).
- **Break down large features:** Split multi-layer epics into incremental, mergeable PRs (e.g., migration/contract PR first, backend service PR second, frontend integration PR third) rather than one multi-thousand-line branch.
- **Keep branches current:** Rebase onto or merge `origin/main` before opening/merging a PR so checks run against the latest trunk.

## Branch Protection Expectations (`main`)

Configure GitHub branch protection / rulesets on `main` to enforce:
- Pull Request required before merging (no direct pushes to `main`).
- Required status checks passing (`ci.yml`, `code-quality.yml`, `security.yml` checks).
- Conversation resolution before merge.
- No force-pushes and no branch deletion on `main`.
- Automatic deletion of head branches after PR merge.
