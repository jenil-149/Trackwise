-- Trackwise Sprint 4: Knowledge Chunks, Gemini Embeddings (768d), Full-Text Index & Owner-Scoped RLS
-- Option C invariant: knowledge chunks store structured insights & findings, NEVER raw user source code.

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS public.knowledge_chunks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
    source_type TEXT NOT NULL CHECK (
        source_type IN (
            'dsa_curated',
            'interview_rubric',
            'verified_finding',
            'aggregated_mistake'
        )
    ),
    source_id TEXT,
    category TEXT NOT NULL,
    title TEXT,
    content TEXT NOT NULL CHECK (char_length(content) BETWEEN 20 AND 4000),
    content_hash CHAR(64) NOT NULL,
    embedding VECTOR(768) NOT NULL,
    fts TSVECTOR GENERATED ALWAYS AS (
        to_tsvector('english', coalesce(title, '') || ' ' || content)
    ) STORED,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    embedding_model TEXT NOT NULL,
    embedding_version TEXT NOT NULL,
    is_verified BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    -- User-owned chunks can never masquerade as global curated records and vice versa
    CONSTRAINT knowledge_chunks_scope_chk CHECK (
        (user_id IS NULL AND source_type IN ('dsa_curated', 'interview_rubric'))
        OR (user_id IS NOT NULL AND source_type IN ('verified_finding', 'aggregated_mistake'))
    )
);

-- Expression unique index handles both NULL (global curated) and per-user deduplication
CREATE UNIQUE INDEX IF NOT EXISTS knowledge_chunks_dedup_idx
    ON public.knowledge_chunks (
        coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid),
        source_type,
        content_hash
    );

CREATE INDEX IF NOT EXISTS knowledge_chunks_user_cat_idx
    ON public.knowledge_chunks (user_id, category);

CREATE INDEX IF NOT EXISTS knowledge_chunks_source_idx
    ON public.knowledge_chunks (user_id, source_type, source_id);

CREATE INDEX IF NOT EXISTS knowledge_chunks_fts_idx
    ON public.knowledge_chunks USING GIN (fts);

CREATE INDEX IF NOT EXISTS knowledge_chunks_embedding_idx
    ON public.knowledge_chunks USING hnsw (embedding vector_cosine_ops);

DROP TRIGGER IF EXISTS trg_knowledge_chunks_set_updated_at ON public.knowledge_chunks;
CREATE TRIGGER trg_knowledge_chunks_set_updated_at
    BEFORE UPDATE ON public.knowledge_chunks
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.knowledge_chunks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "knowledge_chunks_select_scoped" ON public.knowledge_chunks;
CREATE POLICY "knowledge_chunks_select_scoped"
    ON public.knowledge_chunks
    FOR SELECT
    TO authenticated
    USING ((user_id IS NULL AND is_verified = TRUE) OR ((select auth.uid()) = user_id));

DROP POLICY IF EXISTS "knowledge_chunks_insert_own" ON public.knowledge_chunks;
CREATE POLICY "knowledge_chunks_insert_own"
    ON public.knowledge_chunks
    FOR INSERT
    TO authenticated
    WITH CHECK (
        (select auth.uid()) = user_id
        AND source_type IN ('verified_finding', 'aggregated_mistake')
    );

DROP POLICY IF EXISTS "knowledge_chunks_update_own" ON public.knowledge_chunks;
CREATE POLICY "knowledge_chunks_update_own"
    ON public.knowledge_chunks
    FOR UPDATE
    TO authenticated
    USING ((select auth.uid()) = user_id)
    WITH CHECK (
        (select auth.uid()) = user_id
        AND source_type IN ('verified_finding', 'aggregated_mistake')
    );

DROP POLICY IF EXISTS "knowledge_chunks_delete_own" ON public.knowledge_chunks;
CREATE POLICY "knowledge_chunks_delete_own"
    ON public.knowledge_chunks
    FOR DELETE
    TO authenticated
    USING ((select auth.uid()) = user_id);

-- Transactional user-scoped upsert RPC using expression dedup index cleanly via PostgREST
CREATE OR REPLACE FUNCTION public.upsert_user_knowledge_chunks(p_chunks JSONB)
RETURNS SETOF public.knowledge_chunks
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = 'public, extensions'
AS $$
DECLARE
    v_uid UUID := (SELECT auth.uid());
    v_item JSONB;
    v_row public.knowledge_chunks;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
    END IF;

    IF p_chunks IS NULL OR jsonb_typeof(p_chunks) <> 'array' THEN
        RAISE EXCEPTION 'p_chunks must be a JSON array' USING ERRCODE = '22023';
    END IF;

    FOR v_item IN SELECT value FROM jsonb_array_elements(p_chunks)
    LOOP
        INSERT INTO public.knowledge_chunks (
            user_id,
            source_type,
            source_id,
            category,
            title,
            content,
            content_hash,
            embedding,
            metadata,
            embedding_model,
            embedding_version,
            is_verified
        )
        VALUES (
            v_uid,
            v_item->>'source_type',
            NULLIF(v_item->>'source_id', ''),
            v_item->>'category',
            NULLIF(v_item->>'title', ''),
            v_item->>'content',
            v_item->>'content_hash',
            (v_item->>'embedding')::vector,
            COALESCE(v_item->'metadata', '{}'::jsonb),
            v_item->>'embedding_model',
            v_item->>'embedding_version',
            COALESCE((v_item->>'is_verified')::boolean, TRUE)
        )
        ON CONFLICT (
            (coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid)),
            source_type,
            content_hash
        )
        DO UPDATE SET
            source_id = EXCLUDED.source_id,
            category = EXCLUDED.category,
            title = EXCLUDED.title,
            embedding = EXCLUDED.embedding,
            metadata = EXCLUDED.metadata,
            embedding_model = EXCLUDED.embedding_model,
            embedding_version = EXCLUDED.embedding_version,
            is_verified = EXCLUDED.is_verified,
            updated_at = NOW()
        RETURNING * INTO v_row;

        RETURN NEXT v_row;
    END LOOP;
    RETURN;
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_user_knowledge_chunks(JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.upsert_user_knowledge_chunks(JSONB) TO authenticated;

-- Service-role-only upsert RPC for curated public DSA/rubric knowledge chunks
CREATE OR REPLACE FUNCTION public.upsert_curated_knowledge_chunks(p_chunks JSONB)
RETURNS SETOF public.knowledge_chunks
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = 'public, extensions'
AS $$
DECLARE
    v_item JSONB;
    v_row public.knowledge_chunks;
BEGIN
    IF p_chunks IS NULL OR jsonb_typeof(p_chunks) <> 'array' THEN
        RAISE EXCEPTION 'p_chunks must be a JSON array' USING ERRCODE = '22023';
    END IF;

    FOR v_item IN SELECT value FROM jsonb_array_elements(p_chunks)
    LOOP
        INSERT INTO public.knowledge_chunks (
            user_id,
            source_type,
            source_id,
            category,
            title,
            content,
            content_hash,
            embedding,
            metadata,
            embedding_model,
            embedding_version,
            is_verified
        )
        VALUES (
            NULL,
            v_item->>'source_type',
            NULLIF(v_item->>'source_id', ''),
            v_item->>'category',
            NULLIF(v_item->>'title', ''),
            v_item->>'content',
            v_item->>'content_hash',
            (v_item->>'embedding')::vector,
            COALESCE(v_item->'metadata', '{}'::jsonb),
            v_item->>'embedding_model',
            v_item->>'embedding_version',
            COALESCE((v_item->>'is_verified')::boolean, TRUE)
        )
        ON CONFLICT (
            (coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid)),
            source_type,
            content_hash
        )
        DO UPDATE SET
            source_id = EXCLUDED.source_id,
            category = EXCLUDED.category,
            title = EXCLUDED.title,
            embedding = EXCLUDED.embedding,
            metadata = EXCLUDED.metadata,
            embedding_model = EXCLUDED.embedding_model,
            embedding_version = EXCLUDED.embedding_version,
            is_verified = EXCLUDED.is_verified,
            updated_at = NOW()
        RETURNING * INTO v_row;

        RETURN NEXT v_row;
    END LOOP;
    RETURN;
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_curated_knowledge_chunks(JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_curated_knowledge_chunks(JSONB) TO service_role;
