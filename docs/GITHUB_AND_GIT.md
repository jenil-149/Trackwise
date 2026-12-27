# Git & GitHub Guide

Trackwise uses **Pure GitHub Flow**: one permanent `main` branch plus short-lived branches.

## Branches

| Pattern | Use |
|---|---|
| `feature/<desc>` | New feature (split multi-layer epics into small PRs) |
| `fix/<desc>` / `hotfix/<desc>` | Bug or urgent production fix |
| `refactor/<desc>` / `docs/<desc>` / `test/<desc>` / `ci/<desc>` / `chore/<desc>` / `security/<desc>` | Internal maintenance |

Use lowercase kebab-case. Delete branches after merge. Never commit directly to `main` or force-push shared branches.

## Commits (Conventional Commits)

`<type>(<scope>): <summary>` — scopes: `frontend`, `backend`, `extension`, `supabase`, `ci`, `docs`.

Examples: `feat(backend): add mistake rule`, `fix(frontend): prevent hydration mismatch`, `docs: consolidate guides`.

## Pull Request Flow

1. Sync trunk: `git checkout main && git pull --ff-only`.
2. Branch: `git checkout -b <type>/<desc>`.
3. Verify locally (lint, type check, tests, build; see [TESTING_AND_API.md](./TESTING_AND_API.md)).
4. Inspect `git status` and `git diff` (no secrets, `.env`, or unrelated edits).
5. Open a PR filling [.github/PULL_REQUEST_TEMPLATE.md](../.github/PULL_REQUEST_TEMPLATE.md).
6. Merge only after `ci.yml` and `security.yml` pass. Delete the merged branch.

## Branch Protection (`main`)

Require PR before merge, passing `ci.yml` and `security.yml` checks, resolved conversations, no force-push/deletion, and auto-delete head branches.

## Templates & Issues

- PR template: `.github/PULL_REQUEST_TEMPLATE.md`
- Issue templates: `.github/ISSUE_TEMPLATE/bug_report.md`, `feature_request.md`
- Active GitHub Actions workflows: see [SETUP_AND_DEPLOYMENT.md](./SETUP_AND_DEPLOYMENT.md).
