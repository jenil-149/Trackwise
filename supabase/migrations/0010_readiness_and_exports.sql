-- Sprint 6: Interview Readiness Assessments, One-Time Extension Pairing & Advisor Covering Index
-- PRD Refs: FR-004, FR-005, FR-100..FR-102, Section 7.11, Section 11

-- =============================================================================
-- 1. Interview Readiness Assessments (8 deterministic dimensions, zero raw code)
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.readiness_assessments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    problem_id UUID NULL REFERENCES public.problems(id) ON DELETE SET NULL,
    submission_id UUID NULL REFERENCES public.submissions(id) ON DELETE SET NULL,
    assessment_scope TEXT NOT NULL
        CHECK (assessment_scope IN ('overall', 'problem_explanation')),
    source_trigger TEXT NOT NULL
        CHECK (source_trigger IN (
            'web_explanation',
            'extension_explain',
            'portfolio_sync',
            'recalculation'
        )),
    rubric_version TEXT NOT NULL DEFAULT 'readiness-0.1.0',
    dimension_scores JSONB NOT NULL,
    explanation_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
    strengths JSONB NOT NULL DEFAULT '[]'::jsonb,
    gaps JSONB NOT NULL DEFAULT '[]'::jsonb,
    recommended_actions JSONB NOT NULL DEFAULT '[]'::jsonb,
    disclaimer TEXT NOT NULL DEFAULT (
        'Rubric-based skill assessment derived from your stored evidence and explanations, '
        'not a hiring prediction.'
    ),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT readiness_assessments_scope_problem_check CHECK (
        assessment_scope = 'overall' OR problem_id IS NOT NULL
    )
);

CREATE INDEX IF NOT EXISTS readiness_assessments_user_created_idx
    ON public.readiness_assessments (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS readiness_assessments_user_problem_idx
    ON public.readiness_assessments (user_id, problem_id, created_at DESC)
    WHERE problem_id IS NOT NULL;

DROP TRIGGER IF EXISTS readiness_assessments_set_updated_at ON public.readiness_assessments;
CREATE TRIGGER readiness_assessments_set_updated_at
    BEFORE UPDATE ON public.readiness_assessments
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.readiness_assessments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "readiness_assessments_select_own" ON public.readiness_assessments;
CREATE POLICY "readiness_assessments_select_own"
    ON public.readiness_assessments
    FOR SELECT
    TO authenticated
    USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "readiness_assessments_insert_own" ON public.readiness_assessments;
CREATE POLICY "readiness_assessments_insert_own"
    ON public.readiness_assessments
    FOR INSERT
    TO authenticated
    WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "readiness_assessments_update_own" ON public.readiness_assessments;
CREATE POLICY "readiness_assessments_update_own"
    ON public.readiness_assessments
    FOR UPDATE
    TO authenticated
    USING ((select auth.uid()) = user_id)
    WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "readiness_assessments_delete_own" ON public.readiness_assessments;
CREATE POLICY "readiness_assessments_delete_own"
    ON public.readiness_assessments
    FOR DELETE
    TO authenticated
    USING ((select auth.uid()) = user_id);

-- =============================================================================
-- 2. Secure One-Time Web-to-Extension Pairing (AES-GCM ciphertext only; zero raw JWT in DB)
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.extension_pairing_codes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    code_id_hash TEXT NOT NULL UNIQUE CHECK (code_id_hash ~ '^[0-9a-f]{64}$'),
    encrypted_session TEXT NOT NULL CHECK (char_length(encrypted_session) <= 16384),
    iv TEXT NOT NULL CHECK (consumed_at IS NOT NULL OR char_length(iv) BETWEEN 1 AND 128),
    expires_at TIMESTAMPTZ NOT NULL,
    consumed_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS extension_pairing_codes_user_expires_idx
    ON public.extension_pairing_codes (user_id, expires_at DESC);

ALTER TABLE public.extension_pairing_codes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "extension_pairing_codes_select_own" ON public.extension_pairing_codes;
CREATE POLICY "extension_pairing_codes_select_own"
    ON public.extension_pairing_codes
    FOR SELECT
    TO authenticated
    USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "extension_pairing_codes_insert_own" ON public.extension_pairing_codes;
CREATE POLICY "extension_pairing_codes_insert_own"
    ON public.extension_pairing_codes
    FOR INSERT
    TO authenticated
    WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "extension_pairing_codes_update_own" ON public.extension_pairing_codes;
CREATE POLICY "extension_pairing_codes_update_own"
    ON public.extension_pairing_codes
    FOR UPDATE
    TO authenticated
    USING ((select auth.uid()) = user_id)
    WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "extension_pairing_codes_delete_own" ON public.extension_pairing_codes;
CREATE POLICY "extension_pairing_codes_delete_own"
    ON public.extension_pairing_codes
    FOR DELETE
    TO authenticated
    USING ((select auth.uid()) = user_id);

CREATE OR REPLACE FUNCTION public.claim_extension_pairing_code(
    p_code_id_hash TEXT
)
RETURNS TABLE (
    id UUID,
    user_id UUID,
    encrypted_session TEXT,
    iv TEXT,
    expires_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, extensions
AS $$
BEGIN
    DELETE FROM public.extension_pairing_codes epc_stale
    WHERE epc_stale.expires_at <= NOW() - INTERVAL '1 hour';

    RETURN QUERY
    WITH target AS (
        SELECT
            epc.id,
            epc.user_id,
            epc.encrypted_session,
            epc.iv,
            epc.expires_at
        FROM public.extension_pairing_codes epc
        WHERE epc.code_id_hash = p_code_id_hash
          AND epc.consumed_at IS NULL
          AND epc.expires_at > NOW()
        FOR UPDATE
    ),
    wiped AS (
        UPDATE public.extension_pairing_codes epc
        SET consumed_at = NOW(),
            encrypted_session = '',
            iv = ''
        FROM target t
        WHERE epc.id = t.id
    )
    SELECT t.id, t.user_id, t.encrypted_session, t.iv, t.expires_at
    FROM target t;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_extension_pairing_code(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_extension_pairing_code(TEXT) TO service_role;

-- =============================================================================
-- 3. Sprint 5 Advisor Carry-over: Covering Index for mentor_messages_session_owner_fk
-- =============================================================================

CREATE INDEX IF NOT EXISTS mentor_messages_session_user_idx
    ON public.mentor_messages (session_id, user_id);
