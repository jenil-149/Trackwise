# Contributing to Trackwise

Thank you for contributing to Trackwise. Before writing code, read:
- [docs/Trackwise_PRD.md](../docs/Trackwise_PRD.md)
- [AGENTS.md](../AGENTS.md) and the nested `AGENTS.md` for the area you are editing (`frontend/`, `backend/`, `extension/`, `supabase/`).
- Engineering guides under [docs/engineering/](../docs/engineering/).

## Workflow Summary

1. **Branch from `main`:** Follow [BRANCHING_STRATEGY.md](../docs/engineering/BRANCHING_STRATEGY.md) (`feature/<ticket>-<description>`, `fix/...`, `docs/...`, `chore/...`). Never commit directly to `main`.
2. **Keep changes minimal and focused:** Follow [CODING_STANDARDS.md](../docs/engineering/CODING_STANDARDS.md) (Pony Tail principles — reuse existing code, avoid speculative abstractions, keep diffs small).
3. **Commit format:** Use [Conventional Commits](../docs/engineering/GIT_WORKFLOW.md).
4. **Tests & checks:** Write tests alongside code changes per [TESTING_AND_EVALUATION.md](../docs/engineering/TESTING_AND_EVALUATION.md) and verify lint, types, tests, and builds locally before opening a PR.
5. **Pull Request:** Complete every section of [.github/PULL_REQUEST_TEMPLATE.md](./PULL_REQUEST_TEMPLATE.md). Do not merge with failing checks or unresolved security/RLS gaps.
