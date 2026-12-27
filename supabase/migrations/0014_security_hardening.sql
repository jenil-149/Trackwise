-- Phase 1 Security & Privacy Hardening (Full PostgREST Lockdown + Explicit anon Revokes)
--
-- Scope:
--   1. Revoke authenticated direct INSERT/UPDATE/DELETE/TRUNCATE privileges and drop
--      authenticated write/delete RLS policies on server-owned and quota-controlled tables:
--        - public.llm_feedback
--        - public.mentor_sessions
--        - public.mentor_messages
--        - public.mastery_evidence_events
--        - public.concept_mastery
--        - public.concept_mastery_history
--        - public.recommendations
--        - public.recommendation_outcomes
--      Authenticated owner-scoped SELECT policies remain intact.
--   2. Replace the 6 SECURITY INVOKER write RPCs with service_role-only p_user_id-scoped
--      signatures (no SECURITY DEFINER functions introduced in public):
--        - public.rpc_commit_mastery_recalculation(uuid, jsonb, jsonb, jsonb, jsonb)
--        - public.rpc_sync_recommendations(uuid, uuid[], jsonb)
--        - public.rpc_transition_recommendation(uuid, uuid, text, uuid, uuid, date, text, text, date)
--        - public.get_or_create_mentor_session(uuid, uuid, uuid, boolean)
--        - public.append_mentor_turn(uuid, uuid, integer, boolean, text, jsonb, uuid[], uuid, text, text, integer)
--        - public.append_mentor_chat_turn(uuid, uuid, text, jsonb, uuid[], uuid, text, text, integer)
--   3. Explicitly revoke EXECUTE from anon on the remaining authenticated RPCs:
--        - public.upsert_user_knowledge_chunks(jsonb)
--        - public.hybrid_search_knowledge_chunks(text, vector, text, text[], text, text, integer, integer)
--
-- Prerequisite before applying to production Supabase Cloud:
--   - Verify Cloud schema parity (0001-0013) first.
--   - Ensure SUPABASE_SERVICE_ROLE_KEY is configured in the FastAPI deployment.
--   - Deploy the matching backend code that passes p_user_id and uses service_role headers
--     immediately alongside this migration.
--
-- Rollback instructions (run manually only if reverting Phase 1 backend code too):
--   1. Re-grant table DML to authenticated and recreate dropped policies from 0006/0009:
--        GRANT INSERT, UPDATE, DELETE ON public.llm_feedback, public.mentor_sessions,
--          public.mentor_messages, public.mastery_evidence_events, public.concept_mastery,
--          public.concept_mastery_history, public.recommendations, public.recommendation_outcomes
--          TO authenticated;
--   2. Drop the 6 p_user_id-scoped RPC signatures below and re-apply the original
--      function definitions and authenticated GRANTs from 0006, 0009, and 0011.
--   3. Keep REVOKE ... FROM anon on upsert_user_knowledge_chunks and
--      hybrid_search_knowledge_chunks unless anon execution is intentionally required.

-- =============================================================================
-- 1. Lock down direct authenticated DML on quota-controlled & server-owned tables
-- =============================================================================

DROP POLICY IF EXISTS "mastery_evidence_insert_own" ON public.mastery_evidence_events;
DROP POLICY IF EXISTS "mastery_evidence_update_own" ON public.mastery_evidence_events;
DROP POLICY IF EXISTS "mastery_evidence_delete_own" ON public.mastery_evidence_events;

DROP POLICY IF EXISTS "concept_mastery_insert_own" ON public.concept_mastery;
DROP POLICY IF EXISTS "concept_mastery_update_own" ON public.concept_mastery;
DROP POLICY IF EXISTS "concept_mastery_delete_own" ON public.concept_mastery;

DROP POLICY IF EXISTS "concept_mastery_history_insert_own" ON public.concept_mastery_history;
DROP POLICY IF EXISTS "concept_mastery_history_delete_own" ON public.concept_mastery_history;

DROP POLICY IF EXISTS "recommendations_insert_own" ON public.recommendations;
DROP POLICY IF EXISTS "recommendations_update_own" ON public.recommendations;
DROP POLICY IF EXISTS "recommendations_delete_own" ON public.recommendations;

DROP POLICY IF EXISTS "recommendation_outcomes_insert_own" ON public.recommendation_outcomes;
DROP POLICY IF EXISTS "recommendation_outcomes_delete_own" ON public.recommendation_outcomes;

DROP POLICY IF EXISTS "llm_feedback_insert_own" ON public.llm_feedback;
DROP POLICY IF EXISTS "llm_feedback_delete_own" ON public.llm_feedback;

DROP POLICY IF EXISTS "mentor_sessions_insert_own" ON public.mentor_sessions;
DROP POLICY IF EXISTS "mentor_sessions_update_own" ON public.mentor_sessions;
DROP POLICY IF EXISTS "mentor_sessions_delete_own" ON public.mentor_sessions;

DROP POLICY IF EXISTS "mentor_messages_insert_own" ON public.mentor_messages;
DROP POLICY IF EXISTS "mentor_messages_delete_own" ON public.mentor_messages;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE
    public.mastery_evidence_events,
    public.concept_mastery,
    public.concept_mastery_history,
    public.recommendations,
    public.recommendation_outcomes,
    public.llm_feedback,
    public.mentor_sessions,
    public.mentor_messages
FROM anon, authenticated;

-- =============================================================================
-- 2. Explicit anon EXECUTE revokes on remaining authenticated RPCs
-- =============================================================================

REVOKE ALL ON FUNCTION public.upsert_user_knowledge_chunks(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_user_knowledge_chunks(JSONB) TO authenticated;

REVOKE ALL ON FUNCTION public.hybrid_search_knowledge_chunks(
    TEXT, vector, TEXT, TEXT[], TEXT, TEXT, INTEGER, INTEGER
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.hybrid_search_knowledge_chunks(
    TEXT, vector, TEXT, TEXT[], TEXT, TEXT, INTEGER, INTEGER
) TO authenticated, service_role;

-- =============================================================================
-- 3. Drop old authenticated write RPC signatures and replace with service_role-only
-- =============================================================================

DROP FUNCTION IF EXISTS public.rpc_commit_mastery_recalculation(jsonb, jsonb, jsonb, jsonb);
DROP FUNCTION IF EXISTS public.rpc_sync_recommendations(uuid[], jsonb);
DROP FUNCTION IF EXISTS public.rpc_transition_recommendation(
    uuid, text, uuid, uuid, date, text, text, date
);
DROP FUNCTION IF EXISTS public.get_or_create_mentor_session(UUID, UUID, BOOLEAN);
DROP FUNCTION IF EXISTS public.append_mentor_turn(
    UUID, INTEGER, BOOLEAN, TEXT, JSONB, UUID[], UUID, TEXT, TEXT, INTEGER
);
DROP FUNCTION IF EXISTS public.append_mentor_chat_turn(
    UUID, TEXT, JSONB, UUID[], UUID, TEXT, TEXT, INTEGER
);

CREATE OR REPLACE FUNCTION public.rpc_commit_mastery_recalculation(
    p_user_id uuid,
    p_evidence_rows jsonb DEFAULT '[]'::jsonb,
    p_problem_statuses jsonb DEFAULT '[]'::jsonb,
    p_concept_masteries jsonb DEFAULT '[]'::jsonb,
    p_history_rows jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_uid UUID := p_user_id;
    v_evidence_count INTEGER := 0;
    v_mastery_count INTEGER := 0;
    v_history_count INTEGER := 0;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'p_user_id is required' USING ERRCODE = '22023';
    END IF;

    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_uid::text));

    IF pg_catalog.jsonb_array_length(p_evidence_rows) > 0 THEN
        INSERT INTO public.mastery_evidence_events (
            user_id,
            problem_id,
            concept_id,
            source_type,
            source_id,
            event_at,
            signal_kind,
            weight,
            payload,
            rule_version
        )
        SELECT
            v_uid,
            (item->>'problem_id')::uuid,
            NULLIF(item->>'concept_id', '')::uuid,
            item->>'source_type',
            (item->>'source_id')::uuid,
            (item->>'event_at')::timestamptz,
            item->>'signal_kind',
            COALESCE((item->>'weight')::numeric(4,3), 1.000),
            COALESCE(item->'payload', '{}'::jsonb),
            item->>'rule_version'
        FROM pg_catalog.jsonb_array_elements(p_evidence_rows) AS item
        ON CONFLICT (
            user_id,
            source_type,
            source_id,
            COALESCE(concept_id, '00000000-0000-0000-0000-000000000000'::uuid)
        ) DO UPDATE
        SET
            event_at = EXCLUDED.event_at,
            signal_kind = EXCLUDED.signal_kind,
            weight = EXCLUDED.weight,
            payload = EXCLUDED.payload,
            rule_version = EXCLUDED.rule_version;

        GET DIAGNOSTICS v_evidence_count = ROW_COUNT;
    END IF;

    IF pg_catalog.jsonb_array_length(p_problem_statuses) > 0 THEN
        INSERT INTO public.user_problem_status (
            user_id,
            problem_id,
            status,
            first_attempted_at,
            last_attempted_at,
            mastered_at
        )
        SELECT
            v_uid,
            (item->>'problem_id')::uuid,
            item->>'status',
            NULLIF(item->>'first_attempted_at', '')::timestamptz,
            NULLIF(item->>'last_attempted_at', '')::timestamptz,
            NULLIF(item->>'mastered_at', '')::timestamptz
        FROM pg_catalog.jsonb_array_elements(p_problem_statuses) AS item
        ON CONFLICT (user_id, problem_id) DO UPDATE
        SET
            status = EXCLUDED.status,
            first_attempted_at = CASE
                WHEN public.user_problem_status.first_attempted_at IS NULL THEN EXCLUDED.first_attempted_at
                WHEN EXCLUDED.first_attempted_at IS NULL THEN public.user_problem_status.first_attempted_at
                ELSE LEAST(public.user_problem_status.first_attempted_at, EXCLUDED.first_attempted_at)
            END,
            last_attempted_at = CASE
                WHEN public.user_problem_status.last_attempted_at IS NULL THEN EXCLUDED.last_attempted_at
                WHEN EXCLUDED.last_attempted_at IS NULL THEN public.user_problem_status.last_attempted_at
                ELSE GREATEST(public.user_problem_status.last_attempted_at, EXCLUDED.last_attempted_at)
            END,
            mastered_at = EXCLUDED.mastered_at;
    END IF;

    IF pg_catalog.jsonb_array_length(p_concept_masteries) > 0 THEN
        INSERT INTO public.concept_mastery (
            user_id,
            concept_id,
            mastery_state,
            confidence,
            evidence_count,
            verified_evidence_count,
            unreflected_accepted_count,
            distinct_problem_count,
            last_assessed_at,
            rule_version,
            evidence_summary
        )
        SELECT
            v_uid,
            (item->>'concept_id')::uuid,
            item->>'mastery_state',
            NULLIF(item->>'confidence', '')::numeric(4,3),
            COALESCE((item->>'evidence_count')::integer, 0),
            COALESCE((item->>'verified_evidence_count')::integer, 0),
            COALESCE((item->>'unreflected_accepted_count')::integer, 0),
            COALESCE((item->>'distinct_problem_count')::integer, 0),
            NULLIF(item->>'last_assessed_at', '')::timestamptz,
            item->>'rule_version',
            COALESCE(item->'evidence_summary', '{}'::jsonb)
        FROM pg_catalog.jsonb_array_elements(p_concept_masteries) AS item
        ON CONFLICT (user_id, concept_id) DO UPDATE
        SET
            mastery_state = EXCLUDED.mastery_state,
            confidence = EXCLUDED.confidence,
            evidence_count = EXCLUDED.evidence_count,
            verified_evidence_count = EXCLUDED.verified_evidence_count,
            unreflected_accepted_count = EXCLUDED.unreflected_accepted_count,
            distinct_problem_count = EXCLUDED.distinct_problem_count,
            last_assessed_at = EXCLUDED.last_assessed_at,
            rule_version = EXCLUDED.rule_version,
            state_version = public.concept_mastery.state_version + 1,
            evidence_summary = EXCLUDED.evidence_summary;

        GET DIAGNOSTICS v_mastery_count = ROW_COUNT;
    END IF;

    IF pg_catalog.jsonb_array_length(p_history_rows) > 0 THEN
        INSERT INTO public.concept_mastery_history (
            user_id,
            concept_mastery_id,
            concept_id,
            previous_state,
            new_state,
            reason,
            evidence_refs,
            rule_version,
            trigger_source_type,
            trigger_source_id,
            recorded_at
        )
        SELECT
            v_uid,
            cm.id,
            cm.concept_id,
            NULLIF(item->>'previous_state', ''),
            item->>'new_state',
            item->>'reason',
            COALESCE(item->'evidence_refs', '[]'::jsonb),
            item->>'rule_version',
            NULLIF(item->>'trigger_source_type', ''),
            NULLIF(item->>'trigger_source_id', '')::uuid,
            COALESCE(NULLIF(item->>'recorded_at', '')::timestamptz, pg_catalog.now())
        FROM pg_catalog.jsonb_array_elements(p_history_rows) AS item
        JOIN public.concept_mastery cm
          ON cm.user_id = v_uid
         AND cm.concept_id = (item->>'concept_id')::uuid;

        GET DIAGNOSTICS v_history_count = ROW_COUNT;
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'evidence_upserted', v_evidence_count,
        'mastery_upserted', v_mastery_count,
        'history_inserted', v_history_count
    );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_commit_mastery_recalculation(
    uuid, jsonb, jsonb, jsonb, jsonb
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_commit_mastery_recalculation(
    uuid, jsonb, jsonb, jsonb, jsonb
) TO service_role;

CREATE OR REPLACE FUNCTION public.rpc_sync_recommendations(
    p_user_id uuid,
    p_supersede_ids uuid[] DEFAULT ARRAY[]::uuid[],
    p_upsert_rows jsonb DEFAULT '[]'::jsonb
)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_uid UUID := p_user_id;
    v_count INTEGER := 0;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'p_user_id is required' USING ERRCODE = '22023';
    END IF;

    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_uid::text));

    IF pg_catalog.array_length(p_supersede_ids, 1) > 0 THEN
        UPDATE public.recommendations
        SET status = 'superseded'
        WHERE user_id = v_uid
          AND id = ANY(p_supersede_ids)
          AND status IN ('pending', 'in_progress', 'deferred');
    END IF;

    IF pg_catalog.jsonb_array_length(p_upsert_rows) > 0 THEN
        INSERT INTO public.recommendations (
            user_id,
            problem_id,
            concept_id,
            action_type,
            status,
            priority_tier,
            priority_score,
            reason,
            evidence_refs,
            algorithm_due_at,
            scheduled_for_date,
            manual_pulled,
            is_exploratory,
            dedup_key
        )
        SELECT
            v_uid,
            NULLIF(item->>'problem_id', '')::uuid,
            NULLIF(item->>'concept_id', '')::uuid,
            item->>'action_type',
            COALESCE(item->>'status', 'pending'),
            (item->>'priority_tier')::smallint,
            COALESCE((item->>'priority_score')::numeric(8,3), 0),
            item->>'reason',
            COALESCE(item->'evidence_refs', '[]'::jsonb),
            NULLIF(item->>'algorithm_due_at', '')::timestamptz,
            (item->>'scheduled_for_date')::date,
            COALESCE((item->>'manual_pulled')::boolean, FALSE),
            COALESCE((item->>'is_exploratory')::boolean, FALSE),
            item->>'dedup_key'
        FROM pg_catalog.jsonb_array_elements(p_upsert_rows) AS item
        ON CONFLICT (user_id, dedup_key)
        WHERE status IN ('pending', 'in_progress', 'deferred')
        DO UPDATE
        SET
            priority_tier = EXCLUDED.priority_tier,
            priority_score = EXCLUDED.priority_score,
            reason = EXCLUDED.reason,
            evidence_refs = EXCLUDED.evidence_refs,
            algorithm_due_at = CASE
                WHEN public.recommendations.algorithm_due_at IS NULL THEN EXCLUDED.algorithm_due_at
                WHEN EXCLUDED.algorithm_due_at IS NULL THEN public.recommendations.algorithm_due_at
                ELSE LEAST(public.recommendations.algorithm_due_at, EXCLUDED.algorithm_due_at)
            END;

        GET DIAGNOSTICS v_count = ROW_COUNT;
    END IF;

    RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_sync_recommendations(uuid, uuid[], jsonb)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_sync_recommendations(uuid, uuid[], jsonb)
    TO service_role;

CREATE OR REPLACE FUNCTION public.rpc_transition_recommendation(
    p_user_id uuid,
    p_recommendation_id uuid,
    p_action text,
    p_submission_id uuid DEFAULT NULL,
    p_practice_event_id uuid DEFAULT NULL,
    p_defer_until date DEFAULT NULL,
    p_skip_reason text DEFAULT NULL,
    p_notes text DEFAULT NULL,
    p_pull_date date DEFAULT NULL
)
RETURNS public.recommendations
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_uid UUID := p_user_id;
    v_rec public.recommendations%ROWTYPE;
    v_now TIMESTAMPTZ := pg_catalog.now();
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'p_user_id is required' USING ERRCODE = '22023';
    END IF;

    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_uid::text));

    SELECT *
    INTO v_rec
    FROM public.recommendations r
    WHERE r.id = p_recommendation_id
      AND r.user_id = v_uid
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Recommendation not found' USING ERRCODE = 'P0002';
    END IF;

    IF v_rec.status IN ('completed', 'skipped', 'superseded') THEN
        RAISE EXCEPTION 'Recommendation already finalized (%).', v_rec.status USING ERRCODE = 'P0001';
    END IF;

    IF p_action = 'start' THEN
        IF v_rec.status = 'in_progress' THEN
            RETURN v_rec;
        END IF;
        UPDATE public.recommendations
        SET status = 'in_progress', started_at = COALESCE(started_at, v_now)
        WHERE id = v_rec.id
        RETURNING * INTO v_rec;
        RETURN v_rec;
    ELSIF p_action = 'pull' THEN
        UPDATE public.recommendations
        SET
            manual_pulled = TRUE,
            status = CASE WHEN status = 'deferred' THEN 'pending' ELSE status END,
            scheduled_for_date = COALESCE(p_pull_date, pg_catalog.CURRENT_DATE)
        WHERE id = v_rec.id
        RETURNING * INTO v_rec;
        RETURN v_rec;
    ELSIF p_action = 'complete' THEN
        IF p_submission_id IS NOT NULL AND NOT EXISTS (
            SELECT 1
            FROM public.submissions s
            WHERE s.id = p_submission_id
              AND s.user_id = v_uid
        ) THEN
            RAISE EXCEPTION 'Submission not found' USING ERRCODE = 'P0002';
        END IF;

        IF p_practice_event_id IS NOT NULL AND NOT EXISTS (
            SELECT 1
            FROM public.practice_events pe
            WHERE pe.id = p_practice_event_id
              AND pe.user_id = v_uid
        ) THEN
            RAISE EXCEPTION 'Practice event not found' USING ERRCODE = 'P0002';
        END IF;

        UPDATE public.recommendations
        SET
            status = 'completed',
            started_at = COALESCE(started_at, v_now),
            completed_at = v_now
        WHERE id = v_rec.id
        RETURNING * INTO v_rec;

        INSERT INTO public.recommendation_outcomes (
            user_id, recommendation_id, outcome_status, submission_id, practice_event_id, notes, recorded_at
        )
        VALUES (
            v_uid, v_rec.id, 'completed', p_submission_id, p_practice_event_id, p_notes, v_now
        )
        ON CONFLICT (recommendation_id) DO UPDATE
        SET
            outcome_status = EXCLUDED.outcome_status,
            submission_id = COALESCE(EXCLUDED.submission_id, public.recommendation_outcomes.submission_id),
            practice_event_id = COALESCE(EXCLUDED.practice_event_id, public.recommendation_outcomes.practice_event_id),
            notes = COALESCE(EXCLUDED.notes, public.recommendation_outcomes.notes),
            recorded_at = v_now;
        RETURN v_rec;
    ELSIF p_action = 'skip' THEN
        UPDATE public.recommendations
        SET status = 'skipped', completed_at = v_now
        WHERE id = v_rec.id
        RETURNING * INTO v_rec;

        INSERT INTO public.recommendation_outcomes (
            user_id, recommendation_id, outcome_status, skip_reason, notes, recorded_at
        )
        VALUES (
            v_uid, v_rec.id, 'skipped', p_skip_reason, p_notes, v_now
        )
        ON CONFLICT (recommendation_id) DO UPDATE
        SET
            outcome_status = 'skipped',
            skip_reason = EXCLUDED.skip_reason,
            defer_until = NULL,
            notes = COALESCE(EXCLUDED.notes, public.recommendation_outcomes.notes),
            recorded_at = v_now;
        RETURN v_rec;
    ELSIF p_action = 'defer' THEN
        IF p_defer_until IS NULL THEN
            RAISE EXCEPTION 'defer_until date is required' USING ERRCODE = '22023';
        END IF;
        UPDATE public.recommendations
        SET
            status = 'deferred',
            scheduled_for_date = p_defer_until,
            manual_pulled = FALSE
        WHERE id = v_rec.id
        RETURNING * INTO v_rec;

        INSERT INTO public.recommendation_outcomes (
            user_id, recommendation_id, outcome_status, defer_until, notes, recorded_at
        )
        VALUES (
            v_uid, v_rec.id, 'deferred', p_defer_until, p_notes, v_now
        )
        ON CONFLICT (recommendation_id) DO UPDATE
        SET
            outcome_status = 'deferred',
            defer_until = EXCLUDED.defer_until,
            skip_reason = NULL,
            notes = COALESCE(EXCLUDED.notes, public.recommendation_outcomes.notes),
            recorded_at = v_now;
        RETURN v_rec;
    ELSE
        RAISE EXCEPTION 'Unsupported action: %', p_action USING ERRCODE = '22023';
    END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_transition_recommendation(
    uuid, uuid, text, uuid, uuid, date, text, text, date
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_transition_recommendation(
    uuid, uuid, text, uuid, uuid, date, text, text, date
) TO service_role;

CREATE OR REPLACE FUNCTION public.get_or_create_mentor_session(
    p_user_id UUID,
    p_problem_id UUID,
    p_submission_id UUID DEFAULT NULL,
    p_start_new_session BOOLEAN DEFAULT FALSE
)
RETURNS SETOF public.mentor_sessions
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := p_user_id;
    v_session public.mentor_sessions;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'p_user_id is required' USING ERRCODE = '22023';
    END IF;

    IF p_problem_id IS NULL THEN
        RAISE EXCEPTION 'problem_id is required for hint sessions';
    END IF;

    IF p_submission_id IS NOT NULL AND NOT EXISTS (
        SELECT 1
        FROM public.submissions s
        WHERE s.id = p_submission_id
          AND s.user_id = v_uid
          AND s.problem_id = p_problem_id
    ) THEN
        RAISE EXCEPTION 'Submission not found for problem' USING ERRCODE = 'P0002';
    END IF;

    IF p_start_new_session THEN
        UPDATE public.mentor_sessions
        SET status = 'abandoned'
        WHERE user_id = v_uid
          AND problem_id = p_problem_id
          AND session_type = 'hint'
          AND status = 'active';
    ELSE
        SELECT * INTO v_session
        FROM public.mentor_sessions
        WHERE user_id = v_uid
          AND problem_id = p_problem_id
          AND session_type = 'hint'
          AND status = 'active'
        LIMIT 1
        FOR UPDATE;

        IF FOUND THEN
            IF p_submission_id IS NOT NULL AND v_session.submission_id IS DISTINCT FROM p_submission_id THEN
                UPDATE public.mentor_sessions
                SET submission_id = p_submission_id
                WHERE id = v_session.id
                RETURNING * INTO v_session;
            END IF;
            RETURN NEXT v_session;
            RETURN;
        END IF;
    END IF;

    INSERT INTO public.mentor_sessions (
        user_id,
        problem_id,
        submission_id,
        session_type,
        current_hint_level,
        status
    )
    VALUES (
        v_uid,
        p_problem_id,
        p_submission_id,
        'hint',
        1,
        'active'
    )
    ON CONFLICT (user_id, problem_id)
        WHERE status = 'active' AND session_type = 'hint' AND problem_id IS NOT NULL
    DO UPDATE SET submission_id = COALESCE(EXCLUDED.submission_id, public.mentor_sessions.submission_id)
    RETURNING * INTO v_session;

    RETURN NEXT v_session;
END;
$$;

REVOKE ALL ON FUNCTION public.get_or_create_mentor_session(UUID, UUID, UUID, BOOLEAN)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_or_create_mentor_session(UUID, UUID, UUID, BOOLEAN)
    TO service_role;

CREATE OR REPLACE FUNCTION public.append_mentor_turn(
    p_user_id UUID,
    p_session_id UUID,
    p_expected_hint_level INTEGER,
    p_advance_level BOOLEAN DEFAULT TRUE,
    p_question_preview TEXT DEFAULT NULL,
    p_response_payload JSONB DEFAULT '{}'::jsonb,
    p_cited_chunk_ids UUID[] DEFAULT '{}',
    p_idempotency_key UUID DEFAULT NULL,
    p_model_version TEXT DEFAULT NULL,
    p_prompt_version TEXT DEFAULT NULL,
    p_latency_ms INTEGER DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := p_user_id;
    v_session public.mentor_sessions;
    v_existing_mentor public.mentor_messages;
    v_mentor_msg public.mentor_messages;
    v_has_mentor_msg BOOLEAN;
    v_target_level INTEGER;
    v_clean_question TEXT := NULLIF(left(btrim(COALESCE(p_question_preview, '')), 1000), '');
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'p_user_id is required' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_session
    FROM public.mentor_sessions
    WHERE id = p_session_id
      AND user_id = v_uid
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Mentor session not found';
    END IF;

    IF v_session.status <> 'active' THEN
        RAISE EXCEPTION 'Mentor session is not active';
    END IF;

    IF p_idempotency_key IS NOT NULL THEN
        SELECT * INTO v_existing_mentor
        FROM public.mentor_messages
        WHERE session_id = p_session_id
          AND idempotency_key = p_idempotency_key
          AND role = 'mentor'
        LIMIT 1;

        IF FOUND THEN
            RETURN jsonb_build_object(
                'session', to_jsonb(v_session),
                'mentor_message', to_jsonb(v_existing_mentor),
                'idempotent_replay', TRUE
            );
        END IF;
    END IF;

    IF p_expected_hint_level IS NOT NULL AND v_session.current_hint_level <> p_expected_hint_level THEN
        RAISE EXCEPTION 'Hint level conflict: expected %, current %', p_expected_hint_level, v_session.current_hint_level;
    END IF;

    SELECT EXISTS (
        SELECT 1
        FROM public.mentor_messages
        WHERE session_id = p_session_id
          AND role = 'mentor'
    ) INTO v_has_mentor_msg;

    IF NOT v_has_mentor_msg THEN
        v_target_level := 1;
    ELSIF COALESCE(p_advance_level, TRUE) THEN
        v_target_level := LEAST(v_session.current_hint_level + 1, 5);
    ELSE
        v_target_level := v_session.current_hint_level;
    END IF;

    IF v_clean_question IS NOT NULL THEN
        INSERT INTO public.mentor_messages (
            session_id,
            user_id,
            role,
            hint_level,
            question_preview,
            response_payload,
            cited_chunk_ids
        )
        VALUES (
            p_session_id,
            v_uid,
            'user',
            v_target_level,
            v_clean_question,
            '{}'::jsonb,
            '{}'
        );
    END IF;

    UPDATE public.mentor_sessions
    SET current_hint_level = v_target_level
    WHERE id = p_session_id
    RETURNING * INTO v_session;

    INSERT INTO public.mentor_messages (
        session_id,
        user_id,
        role,
        hint_level,
        response_payload,
        cited_chunk_ids,
        idempotency_key,
        model_version,
        prompt_version,
        latency_ms
    )
    VALUES (
        p_session_id,
        v_uid,
        'mentor',
        v_target_level,
        COALESCE(p_response_payload, '{}'::jsonb),
        COALESCE(p_cited_chunk_ids, '{}'),
        p_idempotency_key,
        p_model_version,
        p_prompt_version,
        p_latency_ms
    )
    RETURNING * INTO v_mentor_msg;

    RETURN jsonb_build_object(
        'session', to_jsonb(v_session),
        'mentor_message', to_jsonb(v_mentor_msg),
        'idempotent_replay', FALSE
    );
END;
$$;

REVOKE ALL ON FUNCTION public.append_mentor_turn(
    UUID, UUID, INTEGER, BOOLEAN, TEXT, JSONB, UUID[], UUID, TEXT, TEXT, INTEGER
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.append_mentor_turn(
    UUID, UUID, INTEGER, BOOLEAN, TEXT, JSONB, UUID[], UUID, TEXT, TEXT, INTEGER
) TO service_role;

CREATE OR REPLACE FUNCTION public.append_mentor_chat_turn(
    p_user_id UUID,
    p_session_id UUID,
    p_question_preview TEXT,
    p_response_payload JSONB DEFAULT '{}'::jsonb,
    p_cited_chunk_ids UUID[] DEFAULT '{}',
    p_idempotency_key UUID DEFAULT NULL,
    p_model_version TEXT DEFAULT NULL,
    p_prompt_version TEXT DEFAULT NULL,
    p_latency_ms INTEGER DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := p_user_id;
    v_session public.mentor_sessions;
    v_existing_mentor public.mentor_messages;
    v_user_msg public.mentor_messages;
    v_mentor_msg public.mentor_messages;
    v_clean_question TEXT := NULLIF(left(btrim(COALESCE(p_question_preview, '')), 1000), '');
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'p_user_id is required' USING ERRCODE = '22023';
    END IF;

    IF v_clean_question IS NULL THEN
        RAISE EXCEPTION 'Chat question must not be empty';
    END IF;

    SELECT * INTO v_session
    FROM public.mentor_sessions
    WHERE id = p_session_id
      AND user_id = v_uid
      AND session_type = 'chat'
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Chat session not found';
    END IF;

    IF p_idempotency_key IS NOT NULL THEN
        SELECT * INTO v_existing_mentor
        FROM public.mentor_messages
        WHERE session_id = p_session_id
          AND idempotency_key = p_idempotency_key
          AND role = 'mentor'
        LIMIT 1;

        IF FOUND THEN
            RETURN jsonb_build_object(
                'session', to_jsonb(v_session),
                'mentor_message', to_jsonb(v_existing_mentor),
                'idempotent_replay', TRUE
            );
        END IF;
    END IF;

    INSERT INTO public.mentor_messages (
        session_id,
        user_id,
        role,
        hint_level,
        question_preview,
        response_payload,
        cited_chunk_ids
    )
    VALUES (
        p_session_id,
        v_uid,
        'user',
        NULL,
        v_clean_question,
        '{}'::jsonb,
        '{}'
    )
    RETURNING * INTO v_user_msg;

    INSERT INTO public.mentor_messages (
        session_id,
        user_id,
        role,
        hint_level,
        response_payload,
        cited_chunk_ids,
        idempotency_key,
        model_version,
        prompt_version,
        latency_ms
    )
    VALUES (
        p_session_id,
        v_uid,
        'mentor',
        NULL,
        COALESCE(p_response_payload, '{}'::jsonb),
        COALESCE(p_cited_chunk_ids, '{}'),
        p_idempotency_key,
        p_model_version,
        p_prompt_version,
        p_latency_ms
    )
    RETURNING * INTO v_mentor_msg;

    UPDATE public.mentor_sessions
    SET updated_at = NOW()
    WHERE id = p_session_id
    RETURNING * INTO v_session;

    RETURN jsonb_build_object(
        'session', to_jsonb(v_session),
        'user_message', to_jsonb(v_user_msg),
        'mentor_message', to_jsonb(v_mentor_msg),
        'idempotent_replay', FALSE
    );
END;
$$;

REVOKE ALL ON FUNCTION public.append_mentor_chat_turn(
    UUID, UUID, TEXT, JSONB, UUID[], UUID, TEXT, TEXT, INTEGER
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.append_mentor_chat_turn(
    UUID, UUID, TEXT, JSONB, UUID[], UUID, TEXT, TEXT, INTEGER
) TO service_role;
