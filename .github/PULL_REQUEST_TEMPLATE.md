## 1. Problem Statement
<!-- What problem or gap does this PR address? -->

## 2. Requirement / Ticket Reference
<!-- Link issue or PRD requirement ID (e.g., FR-020, #12) -->

## 3. Implementation Summary
<!-- Concise summary of what changed and why this minimal approach was chosen -->

## 4. Architectural Impact
<!-- Modules touched, API contract changes, new dependencies (with justification), or ADR reference -->

## 5. Database Migration Impact
- [ ] Not applicable (no schema/RLS/index changes)
- [ ] Migration added (`supabase/migrations/...`) — reversible/expand-and-contract plan documented
- [ ] RLS policies and cross-user isolation tests updated

<!-- Describe table, index, or RLS changes if applicable -->

## 6. Testing Performed
<!-- List exact commands executed locally after the final edit and their outcomes -->

- [ ] Lint & formatting checks passed
- [ ] Type checks passed
- [ ] Unit / integration / RLS tests passed
- [ ] Production build succeeded (where applicable)

## 7. Screenshots (UI Changes)
<!-- Required for meaningful UI changes: attach light & dark mode screenshots or mark N/A -->

## 8. Security & Privacy Considerations
- [ ] No secrets, tokens, `.env` files, or private user code committed
- [ ] Server-side auth/ownership & RLS enforced (no client-trusted `user_id`)
- [ ] Untrusted inputs (code, sync payloads, RAG chunks) isolated from prompt/system instructions

## 9. Known Limitations & Follow-Ups
<!-- Document remaining gaps, deferred edge cases, or `ponytail:` ceilings -->
