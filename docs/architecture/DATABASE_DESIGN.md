# Trackwise Database Design

Reconstructed directly from Supabase migrations `0001_profiles_and_auth.sql` through `0011_mentor_chat_persistence.sql`. Every table in `public` has Row-Level Security (RLS) enabled.

---

## 1. Entity-Relationship Diagram

```mermaid
erDiagram
    AUTH_USERS ||--|| PROFILES : "1:1 owner"
    AUTH_USERS ||--o{ USER_PROBLEM_STATUS : tracks
    AUTH_USERS ||--o{ SUBMISSIONS : logs
    AUTH_USERS ||--o{ PRACTICE_EVENTS : reflects
    AUTH_USERS ||--o{ SYNC_STATE : syncs
    AUTH_USERS ||--o{ SUBMISSION_ANALYSES : owns
    AUTH_USERS ||--o{ DETECTED_MISTAKES : owns
    AUTH_USERS ||--o{ MASTERY_EVIDENCE_EVENTS : owns
    AUTH_USERS ||--o{ CONCEPT_MASTERY : owns
    AUTH_USERS ||--o{ RECOMMENDATIONS : receives
    AUTH_USERS ||--o{ LLM_FEEDBACK : requests
    AUTH_USERS ||--o{ KNOWLEDGE_CHUNKS : "owns (nullable for curated)"
    AUTH_USERS ||--o{ MENTOR_SESSIONS : owns
    AUTH_USERS ||--o{ READINESS_ASSESSMENTS : logs
    AUTH_USERS ||--o{ EXTENSION_PAIRING_CODES : generates

    CONCEPTS ||--o{ CONCEPTS : "parent_id (hierarchy)"
    CONCEPTS ||--o{ PROBLEM_CONCEPTS : maps
    CONCEPTS ||--o{ TOPIC_TAG_MAPPINGS : maps
    PROBLEMS ||--o{ PROBLEM_CONCEPTS : tagged
    PROBLEMS ||--o{ USER_PROBLEM_STATUS : status
    PROBLEMS ||--o{ SUBMISSIONS : attempts
    PROBLEMS ||--o{ PRACTICE_EVENTS : target
    PROBLEMS ||--o{ SUBMISSION_ANALYSES : analysed
    PROBLEMS ||--o{ READINESS_ASSESSMENTS : assessed
    PROBLEMS |o--o{ MENTOR_SESSIONS : "nullable for chat"

    SUBMISSIONS ||--o{ PRACTICE_EVENTS : references
    SUBMISSIONS ||--o{ SUBMISSION_ANALYSES : "immutable runs"
    SUBMISSION_ANALYSES ||--o{ LLM_FEEDBACK : "SHA-256 bound"
    MISTAKE_PATTERNS ||--o{ DETECTED_MISTAKES : classifies
    CONCEPT_MASTERY ||--o{ CONCEPT_MASTERY_HISTORY : snapshots
    RECOMMENDATIONS ||--o{ RECOMMENDATION_OUTCOMES : tracks
    MENTOR_SESSIONS ||--o{ MENTOR_MESSAGES : "composite FK (session_id, user_id)"
```

### Core Tables Summary

| Domain | Tables | Privacy / Ownership Rule |
|---|---|---|
| Identity & Auth | `profiles`, `extension_pairing_codes` | `user_id = (select auth.uid())`; pairing codes wiped on claim (`service_role` RPC) |
| Catalogue & Taxonomy | `concepts`, `problems`, `problem_concepts`, `topic_tag_mappings`, `mistake_patterns` | Public read for authenticated users; curated mappings |
| Practice & Sync | `user_problem_status`, `submissions`, `practice_events`, `sync_state` | Strict owner RLS; **no raw source code column** on `submissions` |
| AST Analysis & Mistakes | `submission_analyses` (immutable trigger), `detected_mistakes`, `feedback_labels` | Strict owner RLS; stores AST metrics, findings, hashes only |
| Mastery & Workout | `mastery_evidence_events`, `concept_mastery`, `concept_mastery_history`, `recommendations`, `recommendation_outcomes`, `llm_feedback` | Strict owner RLS; transactional RPC commits |
| RAG Knowledge | `knowledge_chunks` (`VECTOR(768)` + generated `fts`) | `(user_id IS NULL AND is_verified = TRUE) OR user_id = auth.uid()` |
| AI Mentor & Chat | `mentor_sessions` (`session_type`: `hint` \| `chat`), `mentor_messages` | Composite FK `(session_id, user_id)` prevents cross-user injection; `ON DELETE CASCADE` |
| Readiness | `readiness_assessments` | Strict owner RLS; structured dimension scores & notes only |

---

## 2. Key Relationship & Constraint Decisions

- **Composite Ownership FK (`mentor_messages` → `mentor_sessions`):** References `(session_id, user_id)` with `ON DELETE CASCADE`, making cross-user message injection impossible even if an RPC had a bug.
- **Immutable Analyses:** Trigger `reject_immutable_update()` prevents mutating or overwriting historical `submission_analyses` rows; `llm_feedback` links to an immutable `analysis_id` and verifies canonical code `SHA-256`.
- **Single-Table Mentor Reuse (`0011`):** `mentor_sessions.session_type` separates problem-scoped `hint` sessions (where `problem_id` is required and only 1 active session per `(user_id, problem_id)` is allowed) from general `/mentor` `chat` sessions (`problem_id` nullable, unlimited concurrent threads, optional `title ≤ 80` chars and `concept_key`).
- **Scope Check on `knowledge_chunks`:** `knowledge_chunks_scope_chk` guarantees global curated rows (`dsa_curated`, `interview_rubric`) always have `user_id IS NULL` and personal rows (`verified_finding`, `aggregated_mistake`) always have `user_id IS NOT NULL`.
- **Idempotency Constraints:** Unique indexes prevent duplicate synced submissions (`(user_id, provider, external_submission_id)`), duplicate mastery evidence events, duplicate active recommendations, duplicate knowledge chunks (`coalesce(user_id, zero_uuid), source_type, content_hash`), and duplicate mentor/chat turns (`(session_id, idempotency_key)`).

---

## 3. Indexing Strategy

| Index Type | Key Indexes | Query Supported |
|---|---|---|
| **HNSW Vector** | `knowledge_chunks_embedding_idx` (`vector_cosine_ops`) | Top-25 dense cosine retrieval over `768d` embeddings |
| **GIN Full-Text** | `knowledge_chunks_fts_idx` (`to_tsvector('english', title \|\| ' ' \|\| content)`) | Top-25 sparse keyword retrieval (`websearch_to_tsquery`) |
| **Partial Unique** | `mentor_sessions_one_active_per_problem_idx` (`WHERE status='active' AND session_type='hint' AND problem_id IS NOT NULL`) | Guarantees 1 active hint session per problem while allowing unlimited chats |
| **Partial Unique** | `mentor_messages_idempotency_idx`, `idx_recommendations_active_dedup` | Race-safe retry replay and recommendation deduplication |
| **Quota Index** | `mentor_messages_user_quota_idx` (`WHERE role='mentor'`) | Fast daily mentor quota counts (`user_id, created_at DESC`) |
| **Composite B-tree** | `mentor_sessions_user_type_updated_idx` (`user_id, session_type, updated_at DESC, id DESC`) | Stable paginated `/mentor` sidebar listing |
| **FK Covering** | `practice_events_problem_id_idx`, `submissions_problem_id_idx`, `mentor_messages_session_user_idx` | Prevents full table scans on deletes/joins (Supabase Advisor clean) |

---

## 4. RLS & Security Flow

```mermaid
sequenceDiagram
    participant Client as Web / Extension
    participant API as FastAPI Backend
    participant Auth as Supabase JWT Verify
    participant PG as PostgreSQL (RLS)

    Client->>API: HTTPS + Authorization: Bearer <JWT>
    API->>Auth: Verify signature, exp, aud (HS256 / JWKS)
    Auth-->>API: Verified user_id (never trusts client user_id)
    API->>PG: PostgREST / RPC with User Bearer JWT
    PG->>PG: Evaluate RLS: (select auth.uid()) = user_id
    PG-->>API: Strictly owner-scoped rows (or 404/empty)
```

- **Default RPC model:** `SECURITY INVOKER` with pinned `search_path = public` (or `public, extensions` for `pgvector`).
- **Restricted `service_role` RPCs:** Only `upsert_curated_knowledge_chunks` (`0007`) and `claim_extension_pairing_code` (`0010`) run with `service_role`-only grants because they manage global verified chunks or single-use unauthenticated pairing claim + immediate wipe.

---

## 5. Migration History (`supabase/migrations/`)

| Migration | Purpose | Status |
|---|---|---|
| `0001_profiles_and_auth.sql` | `profiles` table, `set_updated_at()` trigger, RLS | Applied (Cloud) |
| `0002_problems_concepts_submissions.sql` | `concepts`, `problems`, `problem_concepts`, `user_problem_status`, `submissions`, `practice_events`, `sync_state` | Applied (Cloud) |
| `0003_seed_concepts_and_problems.sql` | Seeded canonical DSA concepts and starter problems | Applied (Cloud) |
| `0004_fk_covering_indexes.sql` | Covering FK indexes on `submissions` and `practice_events` | Applied (Cloud) |
| `0005_analyses_and_mistakes.sql` | `mistake_patterns` (13 codes), `submission_analyses`, `detected_mistakes`, `feedback_labels` | Applied (Cloud) |
| `0006_mastery_and_recommendations.sql` | Immutable analyses trigger, `topic_tag_mappings`, mastery ledger, recommendations, `llm_feedback`, transactional RPCs | Applied (Cloud) |
| `0007_knowledge_chunks_pgvector.sql` | `pgvector` extension, `knowledge_chunks` (`VECTOR(768)` + `fts`), HNSW/GIN indexes, upsert RPCs | Applied (Cloud) |
| `0008_fix_vector_search_path.sql` | Pins `search_path` including `extensions` for `vector` operator resolution | Applied (Cloud) |
| `0009_mentor_sessions.sql` | `mentor_sessions`, `mentor_messages`, `hybrid_search_knowledge_chunks`, atomic hint RPCs | Applied (Cloud) |
| `0010_readiness_and_exports.sql` | `readiness_assessments`, `extension_pairing_codes`, `claim_extension_pairing_code` RPC, covering index | Applied (Cloud) |
| `0011_mentor_chat_persistence.sql` | Extends `mentor_sessions` (`session_type`, `title`, `concept_key`, nullable `problem_id`), nullable `hint_level`, `append_mentor_chat_turn` RPC | Applied (Cloud, `2026-12-23`) |

> **Cloud status:** All migrations `0001`–`0011` have been applied to Supabase Cloud (`pboswzutagzaxtqbbgvs`). Live cross-user RLS verification remains recommended for newly added `0011` chat operations.
