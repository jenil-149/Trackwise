# Testing Standards

Tests must verify observable product behaviour, security invariants, and failure modes — never duplicate implementation logic just to hit coverage numbers.

## Test Pyramid & Tooling

| Layer | Tooling | What to Verify |
|---|---|---|
| Backend unit & integration | `pytest` | Deterministic AST/rule analysis, recommendation rules, concept mastery updates, sync idempotency, LLM adapter fallbacks, schema validation |
| Backend API contracts | `pytest` + FastAPI `TestClient` / `httpx` | Auth enforcement, status codes, Pydantic schemas, rate limits, error payloads |
| Database & RLS | Supabase local / `pytest` SQL tests | Migration ordering, unique external constraints, RLS isolation (User A vs User B `SELECT`/`INSERT`/`UPDATE`/`DELETE`) |
| Frontend unit & component | `vitest` + React Testing Library | UI state transitions (loading/empty/error/partial), reflection form semantics, accessible roles/keyboard flow |
| End-to-end (critical paths) | `playwright` | Auth -> sync -> practice reflection -> workout action -> mentor progressive hint flow |
| AI / RAG evaluation | Versioned datasets + `pytest` / `promptfoo` / `ragas` (when justified) | Retrieval Precision@K/Recall@K, hint-level leakage, prompt injection resistance, historical attribution precision |

## Mandatory Trackwise Regression Scenarios

Every relevant feature PR must maintain and expand coverage for these core invariants from [Trackwise_PRD.md](../../Trackwise_PRD.md) Section 16.5:

1. **Duplicate submission sync:** Importing the same external submission twice creates zero duplicate submissions or activity logs.
2. **Failed sync recovery:** Pagination/network interruption preserves valid state and resumes cleanly from cursor/timestamp.
3. **Accepted vs. independent mastery:** An `Accepted` outcome alone does not mark a problem or concept `Mastered`/`Strong`.
4. **Hint-assisted vs. independent solving:** Solved-with-hints or editorial-viewed attempts do not receive independent mastery credit.
5. **No unnecessary repetition:** Confident, independent, well-explained solves do not schedule routine same-problem repeats.
6. **Conservative weakness detection:** One failed attempt does not label a persistent mistake pattern; repeated evidence can open/reopen one.
7. **Concept mastery reassessment:** Previously strong concepts downgrade with recorded evidence when new failures/struggles occur.
8. **Due vs. future scheduling:** Future-due tasks are never labelled or surfaced as overdue.
9. **Progressive hint leakage:** Lower hint levels (`1–3`) cannot leak full algorithms or code solutions; enforced server-side.
10. **Cross-user RAG & DB isolation:** User A cannot retrieve User B's submissions, analyses, mistake history, or `knowledge_chunks`.
11. **Missing metadata handling:** Partial external data is flagged as unavailable rather than fabricated.
12. **AI provider failure:** LLM timeout/outage degrades gracefully without losing the underlying submission or practice event.

## Verification Integrity Rule

- Never mark tests as passing unless actually executed after the final edit.
- Report exact commands run, scope, and any skipped or mocked boundaries.
