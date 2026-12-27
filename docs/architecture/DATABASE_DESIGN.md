# Trackwise Database Design

Complete schema reference for all **24** `public` tables built from migrations `0001`–`0013`. Every `public` table has Row-Level Security (RLS) enabled.

---

## 1. Entity-Relationship Diagram (All 24 Tables)

```mermaid
erDiagram
    AUTH_USERS ||--|| PROFILES : "1:1"
    AUTH_USERS ||--o{ EXTENSION_PAIRING_CODES : owns
    AUTH_USERS ||--o{ USER_PROBLEM_STATUS : tracks
    AUTH_USERS ||--o{ SUBMISSIONS : logs
    AUTH_USERS ||--o{ PRACTICE_EVENTS : logs
    AUTH_USERS ||--o{ SYNC_STATE : syncs
    AUTH_USERS ||--o{ SUBMISSION_ANALYSES : owns
    AUTH_USERS ||--o{ DETECTED_MISTAKES : owns
    AUTH_USERS ||--o{ FEEDBACK_LABELS : writes
    AUTH_USERS ||--o{ MASTERY_EVIDENCE_EVENTS : owns
    AUTH_USERS ||--o{ CONCEPT_MASTERY : owns
    AUTH_USERS ||--o{ CONCEPT_MASTERY_HISTORY : owns
    AUTH_USERS ||--o{ RECOMMENDATIONS : receives
    AUTH_USERS ||--o{ RECOMMENDATION_OUTCOMES : logs
    AUTH_USERS ||--o{ LLM_FEEDBACK : requests
    AUTH_USERS |o--o{ KNOWLEDGE_CHUNKS : "null = global curated"
    AUTH_USERS ||--o{ MENTOR_SESSIONS : owns
    AUTH_USERS ||--o{ READINESS_ASSESSMENTS : logs

    CONCEPTS |o--o{ CONCEPTS : "parent_id"
    CONCEPTS ||--o{ PROBLEM_CONCEPTS : maps
    CONCEPTS ||--o{ TOPIC_TAG_MAPPINGS : maps
    CONCEPTS ||--o{ MASTERY_EVIDENCE_EVENTS : scores
    CONCEPTS ||--o{ CONCEPT_MASTERY : tracks
    CONCEPTS ||--o{ CONCEPT_MASTERY_HISTORY : snapshots
    CONCEPTS |o--o{ RECOMMENDATIONS : targets

    PROBLEMS ||--o{ PROBLEM_CONCEPTS : tagged
    PROBLEMS ||--o{ USER_PROBLEM_STATUS : status
    PROBLEMS ||--o{ SUBMISSIONS : attempts
    PROBLEMS ||--o{ PRACTICE_EVENTS : target
    PROBLEMS ||--o{ SUBMISSION_ANALYSES : analysed
    PROBLEMS ||--o{ MASTERY_EVIDENCE_EVENTS : evidence
    PROBLEMS |o--o{ RECOMMENDATIONS : suggests
    PROBLEMS |o--o{ MENTOR_SESSIONS : "null for chat"
    PROBLEMS |o--o{ READINESS_ASSESSMENTS : assessed

    SUBMISSIONS |o--o{ PRACTICE_EVENTS : reflects
    SUBMISSIONS ||--o{ SUBMISSION_ANALYSES : analysed_by
    SUBMISSIONS ||--o{ DETECTED_MISTAKES : "first / latest"
    SUBMISSIONS |o--o{ RECOMMENDATION_OUTCOMES : resolves
    SUBMISSIONS ||--o{ LLM_FEEDBACK : reviewed_by
    SUBMISSIONS |o--o{ MENTOR_SESSIONS : context
    SUBMISSIONS |o--o{ READINESS_ASSESSMENTS : context

    SUBMISSION_ANALYSES ||--o{ DETECTED_MISTAKES : latest_analysis
    SUBMISSION_ANALYSES ||--o{ LLM_FEEDBACK : "SHA-256 bound"
    MISTAKE_PATTERNS ||--o{ DETECTED_MISTAKES : classifies
    CONCEPT_MASTERY ||--o{ CONCEPT_MASTERY_HISTORY : history
    RECOMMENDATIONS ||--o{ RECOMMENDATION_OUTCOMES : outcome
    PRACTICE_EVENTS |o--o{ RECOMMENDATION_OUTCOMES : linked
    MENTOR_SESSIONS ||--o{ MENTOR_MESSAGES : "composite FK (session_id, user_id)"
```

---

## 2. Relational Schema (All 24 Tables)

*Notation:* `PK` = primary key · `FK` = foreign key · `UQ` = unique · `?` = nullable.

| Table | Domain | Key Columns & Constraints |
|---|---|---|
| `profiles` | Identity | `user_id` UUID `PK, FK→auth.users`, `display_name?`, `timezone`, `daily_workload_limit`, `preferred_language` |
| `extension_pairing_codes` | Identity | `id` UUID `PK`, `user_id` `FK`, `code_id_hash` TEXT `UQ`, `encrypted_session`, `iv`, `expires_at`, `consumed_at?` |
| `concepts` | Catalogue | `id` UUID `PK`, `key` TEXT `UQ`, `name`, `description?`, `parent_id?` `FK→concepts` |
| `problems` | Catalogue | `id` UUID `PK`, `provider`, `external_id`, `slug`, `title`, `difficulty`, `external_url`, `metadata` JSONB |
| `problem_concepts` | Catalogue | `problem_id` `FK→problems`, `concept_id` `FK→concepts`, `weight` NUMERIC |
| `topic_tag_mappings` | Catalogue | `provider`, `tag_slug`, `tag_name`, `concept_id` `FK→concepts`, `priority`, `is_active` |
| `mistake_patterns` | Catalogue | `code` TEXT `PK`, `label`, `category`, `description`, `default_severity`, `is_active` |
| `user_problem_status` | Practice | `user_id` `FK`, `problem_id` `FK→problems`, `status`, `first_attempted_at`, `last_attempted_at`, `mastered_at?` |
| `submissions` | Practice | `id` UUID `PK`, `user_id` `FK`, `problem_id` `FK`, `provider`, `external_submission_id?`, `language`, `outcome`, `submitted_at`, `metadata` JSONB *(no code column)* |
| `practice_events` | Practice | `id` UUID `PK`, `user_id` `FK`, `problem_id` `FK`, `submission_id?` `FK`, `independence_status`, `confidence_score`, `hints_used_count`, `editorial_viewed`, `solution_viewed`, `external_help_used` |
| `sync_state` | Practice | `id` UUID `PK`, `user_id` `FK`, `provider`, `cursor?`, `last_synced_at?`, `last_error?`, `status` |
| `submission_analyses` | Analysis | `id` UUID `PK`, `user_id` `FK`, `submission_id` `FK`, `problem_id` `FK`, `language`, `analyser_version`, `rule_set_version`, `code_sha256` CHAR(64), `parse_status`, `features`/`findings`/`limitations` JSONB, `confidence` *(immutable)* |
| `detected_mistakes` | Analysis | `id` UUID `PK`, `user_id` `FK`, `pattern_code` `FK→mistake_patterns`, `status`, `occurrence_count`, `distinct_submission_count`, `consecutive_clean_count`, `first_submission_id`/`latest_submission_id` `FK`, `latest_analysis_id` `FK`, `evidence_entries`/`transition_history` JSONB |
| `feedback_labels` | Analysis | `id` UUID `PK`, `user_id` `FK`, `target_type`, `target_id` UUID, `finding_key?`, `label`, `note?`, `consent_for_eval` |
| `mastery_evidence_events` | Learning | `id` UUID `PK`, `user_id` `FK`, `problem_id` `FK`, `concept_id` `FK`, `source_type`, `source_id`, `event_at`, `signal_kind`, `weight`, `rule_version`, `payload` JSONB |
| `concept_mastery` | Learning | `id` UUID `PK`, `user_id` `FK`, `concept_id` `FK`, `mastery_state`, `confidence`, `evidence_count`, `verified_evidence_count`, `distinct_problem_count`, `rule_version`, `state_version` |
| `concept_mastery_history` | Learning | `id` UUID `PK`, `user_id` `FK`, `concept_mastery_id` `FK`, `concept_id` `FK`, `previous_state?`, `new_state`, `reason`, `rule_version`, `recorded_at` |
| `recommendations` | Learning | `id` UUID `PK`, `user_id` `FK`, `problem_id?` `FK`, `concept_id?` `FK`, `action_type`, `status`, `priority_tier`, `priority_score`, `reason`, `dedup_key`, `algorithm_due_at`, `scheduled_for_date`, `manual_pulled`, `is_exploratory` |
| `recommendation_outcomes` | Learning | `id` UUID `PK`, `user_id` `FK`, `recommendation_id` `FK`, `outcome_status`, `submission_id?` `FK`, `practice_event_id?` `FK`, `defer_until?`, `skip_reason?` |
| `llm_feedback` | AI | `id` UUID `PK`, `user_id` `FK`, `submission_id` `FK`, `analysis_id` `FK`, `code_sha256` CHAR(64), `llm_provider`, `llm_model_version`, `prompt_version`, `status`, `feedback` JSONB, `consent_confirmed`, `input_tokens`, `output_tokens`, `latency_ms` |
| `knowledge_chunks` | RAG | `id` UUID `PK`, `user_id?` `FK`, `source_type`, `source_id`, `category`, `title`, `content`, `content_hash` CHAR(64), `embedding` `VECTOR(768)`, `fts` TSVECTOR, `is_verified` |
| `mentor_sessions` | Mentor | `id` UUID `PK`, `user_id` `FK`, `problem_id?` `FK`, `submission_id?` `FK`, `session_type` (`hint`\|`chat`), `title?`, `concept_key?`, `current_hint_level`, `status` *(extended in `0011`)* |
| `mentor_messages` | Mentor | `id` UUID `PK`, `(session_id, user_id)` `FK→mentor_sessions` CASCADE, `role`, `hint_level?`, `question_preview?`, `response_payload` JSONB, `cited_chunk_ids` UUID[], `idempotency_key`, `model_version`, `prompt_version`, `latency_ms` |
| `readiness_assessments` | Readiness | `id` UUID `PK`, `user_id` `FK`, `problem_id?` `FK`, `submission_id?` `FK`, `assessment_scope`, `source_trigger`, `rubric_version`, `dimension_scores`/`explanation_summary`/`strengths`/`gaps`/`recommended_actions` JSONB |

**Key rules:**
- **Zero raw code stored:** `submissions`, `submission_analyses`, `llm_feedback`, `knowledge_chunks`, `mentor_messages`, and `readiness_assessments` store metadata, hashes, metrics, or insight text only.
- **Composite FK:** `mentor_messages` references `(session_id, user_id)` so cross-user message injection is blocked by Postgres itself.
- **Scope check:** `knowledge_chunks` enforces `user_id IS NULL` for curated global rows and `user_id IS NOT NULL` for private rows.
- **Immutability:** `reject_immutable_update()` trigger blocks edits to `submission_analyses`.

---

## 3. Indexing Strategy

| Type | Indexes | Purpose |
|---|---|---|
| **HNSW Vector** | `knowledge_chunks_embedding_idx` (`vector_cosine_ops`) | Top-25 dense cosine search (`768d`) |
| **GIN FTS** | `knowledge_chunks_fts_idx` (`english`) | Top-25 sparse keyword search |
| **Partial Unique** | `mentor_sessions_one_active_per_problem_idx`, `mentor_messages_idempotency_idx`, `idx_recommendations_active_dedup` | 1 active hint session per problem; race-safe retries; no duplicate active tasks |
| **Quota & Listing** | `mentor_messages_user_quota_idx` (`role='mentor'`), `mentor_sessions_user_type_updated_idx` | Fast daily quota counts and paginated `/mentor` sidebar |
| **FK Covering** | `practice_events_problem_id_idx`, `submissions_problem_id_idx`, `mentor_messages_session_user_idx`, `idx_llm_feedback_analysis_user_sha` (`0013`), `idx_readiness_assessments_problem_id` (`0013`), `idx_readiness_assessments_submission_id` (`0013`) | Avoids full scans on joins/deletes |

---

## 4. RLS & RPC Security Model

```mermaid
sequenceDiagram
    participant C as Web / Extension
    participant API as FastAPI
    participant Auth as JWT Verify
    participant PG as Postgres (RLS)

    C->>API: Bearer JWT
    API->>Auth: Verify sig, exp, aud
    Auth-->>API: user_id (server-derived)
    API->>PG: PostgREST / RPC with User JWT
    PG->>PG: Enforce (select auth.uid()) = user_id
    PG-->>API: Owner-scoped rows only
```

- **Default RPCs:** `SECURITY INVOKER` with pinned `search_path` (`rpc_get_analytics`, `hybrid_search_knowledge_chunks`, `rpc_commit_mastery_recalculation`, `rpc_sync_recommendations`, `rpc_transition_recommendation`, `get_or_create_mentor_session`, `append_mentor_turn`, `append_mentor_chat_turn`, `upsert_user_knowledge_chunks`).
- **`service_role`-only RPCs:** `upsert_curated_knowledge_chunks` (`0007`) and `claim_extension_pairing_code` (`0010`).

---

## 5. Migrations (`supabase/migrations/`)

| File | Summary |
|---|---|
| `0001_profiles_and_auth.sql` | `profiles`, `set_updated_at()`, RLS |
| `0002_problems_concepts_submissions.sql` | Core catalogue, status, submissions, practice events, sync state |
| `0003_seed_concepts_and_problems.sql` | Canonical DSA concepts & starter problems |
| `0004_fk_covering_indexes.sql` | Covering FK indexes on `submissions`, `practice_events` |
| `0005_analyses_and_mistakes.sql` | `mistake_patterns`, `submission_analyses`, `detected_mistakes`, `feedback_labels` |
| `0006_mastery_and_recommendations.sql` | Immutable trigger, tag mappings, mastery ledger, recommendations, `llm_feedback`, RPCs |
| `0007_knowledge_chunks_pgvector.sql` | `pgvector`, `knowledge_chunks` (`VECTOR(768)` + `fts`), HNSW/GIN, upsert RPCs |
| `0008_fix_vector_search_path.sql` | Adds `extensions` to `search_path` for vector operators |
| `0009_mentor_sessions.sql` | `mentor_sessions`, `mentor_messages`, hybrid search & hint RPCs |
| `0010_readiness_and_exports.sql` | `readiness_assessments`, `extension_pairing_codes`, atomic claim RPC |
| `0011_mentor_chat_persistence.sql` | `session_type`, `title`, `concept_key`, nullable `problem_id`/`hint_level`, chat RPC |
| `0012_fix_extension_pairing_constraints.sql` | Allows wiped `iv=''` on consumed pairing rows; caps ciphertext at `16384` |
| `0013_analytics_rpc_and_fk_indexes.sql` | Single-pass `O(S+E)` `rpc_get_analytics` + 3 covering FK indexes |

*All `0001`–`0013` migrations are verified on PostgreSQL 17 with RLS/RPC audits and pgTAP tests in `.github/workflows/ci.yml`.*
