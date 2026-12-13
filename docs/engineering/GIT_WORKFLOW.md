# Git Workflow

Daily Git, commit, and Pull Request workflow for human contributors and AI coding agents.

## Core Git Rules

1. **Never work directly on `main`.** Always branch off an up-to-date `main` before making edits.
2. **Never force-push to shared branches** (`--force-with-lease` is acceptable only on unshared personal feature branches during local rebase before review).
3. **Never commit secrets or user data.** No `.env`, API keys, service-role tokens, or personal submission payloads.
4. **Never auto-push or auto-merge.** Agents must stop at verified local commits/diffs unless explicitly authorised to push or open a PR.
5. **Delete merged branches** immediately after PR merge.

## Conventional Commits

Use [Conventional Commits](https://www.conventionalcommits.org/) with optional domain scopes (`frontend`, `backend`, `extension`, `supabase`, `sync`, `ci`, `docs`):

```text
feat(backend): add mistake classification rules
feat(frontend): add submission analysis panel
fix(sync): prevent duplicate submission ingestion
refactor(backend): simplify recommendation rule evaluation
test(supabase): add cross-user RLS isolation tests
docs(engineering): document RAG retrieval policy
ci: add guarded Python Ruff and Pytest workflow
chore: initialize repository engineering standards
security(mentor): enforce progressive hint level server-side
```

Keep commits **atomic**: one logical change per commit, with tests accompanying behaviour changes.

## Standard Pull Request Lifecycle

1. **Sync trunk:** `git checkout main && git pull --ff-only`
2. **Create branch:** `git checkout -b feature/<ticket>-<description>`
3. **Implement in small increments:** Follow root [AGENTS.md](../../AGENTS.md) and domain `AGENTS.md`.
4. **Verify locally before staging:** Run relevant linters, type checks, unit/integration tests, and builds; inspect `git status` and `git diff` for stray files or secrets.
5. **Open PR targeting `main`:** Fill out every applicable section of [.github/PULL_REQUEST_TEMPLATE.md](../../.github/PULL_REQUEST_TEMPLATE.md) (problem statement, ticket/PRD ref, implementation summary, architectural & migration impact, tests actually run, UI screenshots if applicable, security/privacy notes, limitations).
6. **Review & merge:** Wait for all CI checks and required approvals; squash-merge or merge clean history; delete the branch.
