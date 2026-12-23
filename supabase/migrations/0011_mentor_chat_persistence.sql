-- Sprint 7: Persistent /mentor RAG Chat History
-- Reuses existing public.mentor_sessions and public.mentor_messages tables with
-- strict owner-scoped RLS, composite ownership FK, cascading deletes, and
-- Option C privacy invariants (no raw user source code persisted).
--
-- Rollback considerations:
--   - All new columns are additive/nullable or carry backward-compatible defaults.
--   - Existing hint sessions remain session_type = 'hint' with zero data rewrite.
--   - To roll back safely, delete/archive session_type = 'chat' rows first before
--     re-applying NOT NULL on problem_id or hint_level.

-- =============================================================================
-- 1. Extend mentor_sessions for general RAG chat threads
-- =============================================================================

ALTER TABLE public.mentor_sessions
    ALTER COLUMN problem_id DROP NOT NULL,
    ADD COLUMN IF NOT EXISTS session_type TEXT NOT NULL DEFAULT 'hint'
        CHECK (session_type IN ('hint', 'chat')),
    ADD COLUMN IF NOT EXISTS title TEXT NULL
        CHECK (title IS NULL OR char_length(title) <= 80),
    ADD COLUMN IF NOT EXISTS concept_key TEXT NULL;

-- Scope the 1-active-session-per-problem rule strictly to hint sessions so
-- users can maintain multiple concurrent general /mentor chat conversations.
DROP INDEX IF EXISTS public.mentor_sessions_one_active_per_problem_idx;
CREATE UNIQUE INDEX mentor_sessions_one_active_per_problem_idx
    ON public.mentor_sessions (user_id, problem_id)
    WHERE status = 'active' AND session_type = 'hint' AND problem_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS mentor_sessions_user_type_updated_idx
    ON public.mentor_sessions (user_id, session_type, updated_at DESC, id DESC);

-- =============================================================================
-- 2. Allow NULL hint_level on mentor_messages for general chat turns
-- =============================================================================

ALTER TABLE public.mentor_messages
    ALTER COLUMN hint_level DROP NOT NULL;

-- =============================================================================
-- 3. Update get_or_create_mentor_session ON CONFLICT predicate to match index
-- =============================================================================

CREATE OR REPLACE FUNCTION public.get_or_create_mentor_session(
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
    v_uid UUID := (select auth.uid());
    v_session public.mentor_sessions;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authenticated user required';
    END IF;

    IF p_problem_id IS NULL THEN
        RAISE EXCEPTION 'problem_id is required for hint sessions';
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
        LIMIT 1;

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

REVOKE ALL ON FUNCTION public.get_or_create_mentor_session(UUID, UUID, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_or_create_mentor_session(UUID, UUID, BOOLEAN) TO authenticated;

-- =============================================================================
-- 4. Atomic chat turn persistence RPC (inserts user + mentor rows together)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.append_mentor_chat_turn(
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
    v_uid UUID := (select auth.uid());
    v_session public.mentor_sessions;
    v_existing_mentor public.mentor_messages;
    v_user_msg public.mentor_messages;
    v_mentor_msg public.mentor_messages;
    v_clean_question TEXT := NULLIF(left(btrim(COALESCE(p_question_preview, '')), 1000), '');
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authenticated user required';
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
    UUID, TEXT, JSONB, UUID[], UUID, TEXT, TEXT, INTEGER
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.append_mentor_chat_turn(
    UUID, TEXT, JSONB, UUID[], UUID, TEXT, TEXT, INTEGER
) TO authenticated;
