-- Sprint 5: Hybrid RAG Retrieval RPC, Mentor Sessions, and Mentor Messages
-- Enforces strict owner-scoped RLS, SECURITY INVOKER with unquoted search_path,
-- server-side hint level progression (1..5), idempotency, and Option C privacy invariants
-- (raw user source code must never be stored in mentor_sessions or mentor_messages).

-- =============================================================================
-- 1. Mentor Sessions
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.mentor_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    problem_id UUID NOT NULL REFERENCES public.problems(id) ON DELETE RESTRICT,
    submission_id UUID NULL REFERENCES public.submissions(id) ON DELETE SET NULL,
    current_hint_level INTEGER NOT NULL DEFAULT 1 CHECK (current_hint_level BETWEEN 1 AND 5),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'abandoned')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT mentor_sessions_id_user_uniq UNIQUE (id, user_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS mentor_sessions_one_active_per_problem_idx
    ON public.mentor_sessions (user_id, problem_id)
    WHERE status = 'active';

CREATE INDEX IF NOT EXISTS mentor_sessions_user_updated_idx
    ON public.mentor_sessions (user_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS mentor_sessions_problem_idx
    ON public.mentor_sessions (problem_id);

CREATE INDEX IF NOT EXISTS mentor_sessions_submission_idx
    ON public.mentor_sessions (submission_id)
    WHERE submission_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_mentor_sessions_set_updated_at ON public.mentor_sessions;
CREATE TRIGGER trg_mentor_sessions_set_updated_at
    BEFORE UPDATE ON public.mentor_sessions
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.mentor_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "mentor_sessions_select_own" ON public.mentor_sessions;
CREATE POLICY "mentor_sessions_select_own"
    ON public.mentor_sessions
    FOR SELECT
    TO authenticated
    USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "mentor_sessions_insert_own" ON public.mentor_sessions;
CREATE POLICY "mentor_sessions_insert_own"
    ON public.mentor_sessions
    FOR INSERT
    TO authenticated
    WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "mentor_sessions_update_own" ON public.mentor_sessions;
CREATE POLICY "mentor_sessions_update_own"
    ON public.mentor_sessions
    FOR UPDATE
    TO authenticated
    USING ((select auth.uid()) = user_id)
    WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "mentor_sessions_delete_own" ON public.mentor_sessions;
CREATE POLICY "mentor_sessions_delete_own"
    ON public.mentor_sessions
    FOR DELETE
    TO authenticated
    USING ((select auth.uid()) = user_id);

-- =============================================================================
-- 2. Mentor Messages (No raw user source code allowed)
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.mentor_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id UUID NOT NULL,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('user', 'mentor')),
    hint_level INTEGER NOT NULL CHECK (hint_level BETWEEN 1 AND 5),
    question_preview TEXT NULL CHECK (
        question_preview IS NULL OR char_length(question_preview) <= 1000
    ),
    response_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    cited_chunk_ids UUID[] NOT NULL DEFAULT '{}',
    idempotency_key UUID NULL,
    model_version TEXT NULL,
    prompt_version TEXT NULL,
    latency_ms INTEGER NULL CHECK (latency_ms IS NULL OR latency_ms >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT mentor_messages_session_owner_fk
        FOREIGN KEY (session_id, user_id)
        REFERENCES public.mentor_sessions(id, user_id)
        ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS mentor_messages_session_created_idx
    ON public.mentor_messages (session_id, created_at ASC);

CREATE INDEX IF NOT EXISTS mentor_messages_user_quota_idx
    ON public.mentor_messages (user_id, created_at DESC)
    WHERE role = 'mentor';

CREATE UNIQUE INDEX IF NOT EXISTS mentor_messages_idempotency_idx
    ON public.mentor_messages (session_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL AND role = 'mentor';

ALTER TABLE public.mentor_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "mentor_messages_select_own" ON public.mentor_messages;
CREATE POLICY "mentor_messages_select_own"
    ON public.mentor_messages
    FOR SELECT
    TO authenticated
    USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "mentor_messages_insert_own" ON public.mentor_messages;
CREATE POLICY "mentor_messages_insert_own"
    ON public.mentor_messages
    FOR INSERT
    TO authenticated
    WITH CHECK (
        (select auth.uid()) = user_id
        AND EXISTS (
            SELECT 1
            FROM public.mentor_sessions ms
            WHERE ms.id = session_id
              AND ms.user_id = (select auth.uid())
        )
    );

DROP POLICY IF EXISTS "mentor_messages_delete_own" ON public.mentor_messages;
CREATE POLICY "mentor_messages_delete_own"
    ON public.mentor_messages
    FOR DELETE
    TO authenticated
    USING ((select auth.uid()) = user_id);

-- =============================================================================
-- 3. Hybrid Search RPC (Dense pgvector + Sparse FTS + RRF Fusion)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.hybrid_search_knowledge_chunks(
    p_query_text TEXT DEFAULT '',
    p_query_embedding vector(768) DEFAULT NULL,
    p_category TEXT DEFAULT NULL,
    p_source_types TEXT[] DEFAULT NULL,
    p_embedding_model TEXT DEFAULT 'gemini-embedding-001',
    p_embedding_version TEXT DEFAULT 'emb-v1',
    p_match_count INTEGER DEFAULT 8,
    p_rrf_k INTEGER DEFAULT 60
)
RETURNS TABLE (
    id UUID,
    user_id UUID,
    source_type TEXT,
    source_id TEXT,
    category TEXT,
    title TEXT,
    content TEXT,
    metadata JSONB,
    is_verified BOOLEAN,
    dense_rank INTEGER,
    sparse_rank INTEGER,
    rrf_score DOUBLE PRECISION,
    updated_at TIMESTAMPTZ
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, extensions
AS $$
DECLARE
    v_uid UUID := (select auth.uid());
    v_query TEXT := btrim(COALESCE(p_query_text, ''));
    v_match_count INTEGER := LEAST(GREATEST(COALESCE(p_match_count, 8), 1), 20);
    v_rrf_k INTEGER := LEAST(GREATEST(COALESCE(p_rrf_k, 60), 1), 200);
BEGIN
    IF v_query = '' AND p_query_embedding IS NULL THEN
        RAISE EXCEPTION 'Either p_query_text or p_query_embedding must be provided';
    END IF;

    RETURN QUERY
    WITH dense_candidates AS (
        SELECT
            kc.id,
            ROW_NUMBER() OVER (
                ORDER BY kc.embedding <=> p_query_embedding ASC, kc.is_verified DESC, kc.updated_at DESC, kc.id ASC
            )::integer AS rank_pos
        FROM public.knowledge_chunks kc
        WHERE p_query_embedding IS NOT NULL
          AND ((kc.user_id IS NULL AND kc.is_verified = TRUE) OR (v_uid IS NOT NULL AND kc.user_id = v_uid))
          AND kc.embedding_model = p_embedding_model
          AND kc.embedding_version = p_embedding_version
          AND (p_category IS NULL OR kc.category = p_category)
          AND (p_source_types IS NULL OR kc.source_type = ANY(p_source_types))
        ORDER BY kc.embedding <=> p_query_embedding ASC, kc.is_verified DESC, kc.updated_at DESC, kc.id ASC
        LIMIT 25
    ),
    sparse_query AS (
        SELECT CASE
            WHEN v_query = '' THEN NULL::tsquery
            ELSE websearch_to_tsquery('english', v_query)
        END AS tsq
    ),
    sparse_candidates AS (
        SELECT
            kc.id,
            ROW_NUMBER() OVER (
                ORDER BY ts_rank_cd(kc.fts, sq.tsq) DESC, kc.is_verified DESC, kc.updated_at DESC, kc.id ASC
            )::integer AS rank_pos
        FROM public.knowledge_chunks kc
        CROSS JOIN sparse_query sq
        WHERE sq.tsq IS NOT NULL
          AND kc.fts @@ sq.tsq
          AND ((kc.user_id IS NULL AND kc.is_verified = TRUE) OR (v_uid IS NOT NULL AND kc.user_id = v_uid))
          AND (p_category IS NULL OR kc.category = p_category)
          AND (p_source_types IS NULL OR kc.source_type = ANY(p_source_types))
        ORDER BY ts_rank_cd(kc.fts, sq.tsq) DESC, kc.is_verified DESC, kc.updated_at DESC, kc.id ASC
        LIMIT 25
    ),
    fused AS (
        SELECT
            COALESCE(d.id, s.id) AS chunk_id,
            d.rank_pos AS d_rank,
            s.rank_pos AS s_rank,
            (
                COALESCE(1.0 / (v_rrf_k + d.rank_pos), 0.0)
                + COALESCE(1.0 / (v_rrf_k + s.rank_pos), 0.0)
            )::double precision AS score
        FROM dense_candidates d
        FULL OUTER JOIN sparse_candidates s ON s.id = d.id
    )
    SELECT
        kc.id,
        kc.user_id,
        kc.source_type,
        kc.source_id,
        kc.category,
        kc.title,
        kc.content,
        kc.metadata,
        kc.is_verified,
        f.d_rank AS dense_rank,
        f.s_rank AS sparse_rank,
        f.score AS rrf_score,
        kc.updated_at
    FROM fused f
    JOIN public.knowledge_chunks kc ON kc.id = f.chunk_id
    WHERE (kc.user_id IS NULL AND kc.is_verified = TRUE)
       OR (v_uid IS NOT NULL AND kc.user_id = v_uid)
    ORDER BY f.score DESC, kc.is_verified DESC, kc.updated_at DESC, kc.id ASC
    LIMIT v_match_count;
END;
$$;

REVOKE ALL ON FUNCTION public.hybrid_search_knowledge_chunks(
    TEXT, vector, TEXT, TEXT[], TEXT, TEXT, INTEGER, INTEGER
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.hybrid_search_knowledge_chunks(
    TEXT, vector, TEXT, TEXT[], TEXT, TEXT, INTEGER, INTEGER
) TO authenticated, service_role;

-- =============================================================================
-- 4. Atomic Mentor Session & Turn RPCs (Race-Safe Server Hint Progression)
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

    IF p_start_new_session THEN
        UPDATE public.mentor_sessions
        SET status = 'abandoned'
        WHERE user_id = v_uid
          AND problem_id = p_problem_id
          AND status = 'active';
    ELSE
        SELECT * INTO v_session
        FROM public.mentor_sessions
        WHERE user_id = v_uid
          AND problem_id = p_problem_id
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
        current_hint_level,
        status
    )
    VALUES (
        v_uid,
        p_problem_id,
        p_submission_id,
        1,
        'active'
    )
    ON CONFLICT (user_id, problem_id) WHERE status = 'active'
    DO UPDATE SET submission_id = COALESCE(EXCLUDED.submission_id, public.mentor_sessions.submission_id)
    RETURNING * INTO v_session;

    RETURN NEXT v_session;
END;
$$;

REVOKE ALL ON FUNCTION public.get_or_create_mentor_session(UUID, UUID, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_or_create_mentor_session(UUID, UUID, BOOLEAN) TO authenticated;

CREATE OR REPLACE FUNCTION public.append_mentor_turn(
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
    v_uid UUID := (select auth.uid());
    v_session public.mentor_sessions;
    v_existing_mentor public.mentor_messages;
    v_mentor_msg public.mentor_messages;
    v_has_mentor_msg BOOLEAN;
    v_target_level INTEGER;
    v_clean_question TEXT := NULLIF(left(btrim(COALESCE(p_question_preview, '')), 1000), '');
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authenticated user required';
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
        -- First mentor response in a session always starts at Level 1.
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
    UUID, INTEGER, BOOLEAN, TEXT, JSONB, UUID[], UUID, TEXT, TEXT, INTEGER
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.append_mentor_turn(
    UUID, INTEGER, BOOLEAN, TEXT, JSONB, UUID[], UUID, TEXT, TEXT, INTEGER
) TO authenticated;
