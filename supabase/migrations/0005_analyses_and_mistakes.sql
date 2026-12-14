-- Trackwise Sprint 2 schema: deterministic analysis provenance, mistake taxonomy,
-- recurring mistake lifecycle, and evaluation feedback labels.
-- Option C privacy invariant: raw user source code is NEVER stored in PostgreSQL.

-- 1. Canonical Mistake Taxonomy
CREATE TABLE IF NOT EXISTS public.mistake_patterns (
    code TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    category TEXT NOT NULL,
    description TEXT NOT NULL,
    default_severity TEXT NOT NULL CHECK (default_severity IN ('info', 'warning', 'high')),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.mistake_patterns ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "mistake_patterns_select_authenticated" ON public.mistake_patterns;
CREATE POLICY "mistake_patterns_select_authenticated"
ON public.mistake_patterns
FOR SELECT
TO authenticated
USING (TRUE);

INSERT INTO public.mistake_patterns (code, label, category, description, default_severity)
VALUES
    (
        'syntax_parse_issue',
        'Syntax or Parse Limitation',
        'syntax',
        'Parser encountered incomplete or invalid syntax constructs that limit static analysis confidence.',
        'info'
    ),
    (
        'off_by_one',
        'Off-by-One Risk',
        'correctness',
        'Loop bounds, slice limits, or inclusive/exclusive index calculations may read past valid bounds.',
        'high'
    ),
    (
        'missing_edge_case',
        'Missing Edge Case Guard',
        'correctness',
        'Empty input, singleton input, overflow, or null/bounds checks appear missing before indexed access.',
        'warning'
    ),
    (
        'inefficient_lookup',
        'Inefficient Linear Lookup',
        'efficiency',
        'Repeated linear searches inside loops or traversals where a hash set, map, or index may reduce cost.',
        'warning'
    ),
    (
        'repeated_computation',
        'Repeated Computation',
        'efficiency',
        'Expensive calls or repeated helper/size evaluations inside loop headers or hot paths.',
        'info'
    ),
    (
        'incorrect_state_update',
        'Inconsistent State Update Risk',
        'correctness',
        'Pointer, counter, sliding window, visited state, or DP state update shows inconsistent mutation risk.',
        'warning'
    ),
    (
        'wrong_data_structure',
        'Unsuitable Data Structure Risk',
        'design',
        'Chosen container operations may mismatch traversal, lookup, or ordering demands.',
        'warning'
    ),
    (
        'recursion_base_case',
        'Missing Recursion Base Case Guard',
        'correctness',
        'Self-recursive function lacks a clear early base-case return path before recursive calls.',
        'high'
    ),
    (
        'invalid_greedy_assumption',
        'Unverified Greedy Choice Risk',
        'algorithm',
        'Local greedy selection lacks explicit structural invariants showing global optimality.',
        'warning'
    ),
    (
        'dp_state_transition',
        'DP State or Transition Risk',
        'algorithm',
        'Dynamic programming initialisation, transition ordering, or bounds appear inconsistent.',
        'warning'
    ),
    (
        'boundary_condition',
        'Boundary Condition Risk',
        'correctness',
        'Container size subtraction, integer limits, or termination conditions may underflow or overflow.',
        'warning'
    ),
    (
        'readability_structure',
        'Readability and Decomposition',
        'readability',
        'Function length, deep nesting, or unclear non-loop naming reduces interview clarity.',
        'info'
    ),
    (
        'complexity_reasoning',
        'Complexity Reasoning Gap',
        'communication',
        'Time or space complexity trade-offs need clearer justification against input constraints.',
        'info'
    )
ON CONFLICT (code) DO UPDATE
SET
    label = EXCLUDED.label,
    category = EXCLUDED.category,
    description = EXCLUDED.description,
    default_severity = EXCLUDED.default_severity;

-- 2. Versioned Submission Analyses (zero raw source code persisted)
CREATE TABLE IF NOT EXISTS public.submission_analyses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    submission_id UUID NOT NULL REFERENCES public.submissions(id) ON DELETE CASCADE,
    problem_id UUID NOT NULL REFERENCES public.problems(id) ON DELETE RESTRICT,
    language TEXT NOT NULL,
    analyser_version TEXT NOT NULL,
    rule_set_version TEXT NOT NULL,
    code_sha256 CHAR(64) NOT NULL,
    code_bytes INTEGER NOT NULL CHECK (code_bytes > 0),
    line_count INTEGER NOT NULL CHECK (line_count > 0),
    parse_status TEXT NOT NULL CHECK (
        parse_status IN ('parsed', 'partial_syntax_error', 'unsupported_language')
    ),
    parse_errors JSONB NOT NULL DEFAULT '[]'::jsonb,
    features JSONB NOT NULL DEFAULT '{}'::jsonb,
    findings JSONB NOT NULL DEFAULT '[]'::jsonb,
    limitations JSONB NOT NULL DEFAULT '[]'::jsonb,
    confidence NUMERIC(4,3) NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_submission_analyses_sub_created
    ON public.submission_analyses (submission_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_submission_analyses_user_created
    ON public.submission_analyses (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_submission_analyses_problem_id
    ON public.submission_analyses (problem_id);

ALTER TABLE public.submission_analyses ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "submission_analyses_select_own" ON public.submission_analyses;
CREATE POLICY "submission_analyses_select_own"
ON public.submission_analyses
FOR SELECT
TO authenticated
USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "submission_analyses_insert_own" ON public.submission_analyses;
CREATE POLICY "submission_analyses_insert_own"
ON public.submission_analyses
FOR INSERT
TO authenticated
WITH CHECK (
    (select auth.uid()) = user_id
    AND EXISTS (
        SELECT 1
        FROM public.submissions s
        WHERE s.id = submission_id
          AND s.user_id = (select auth.uid())
    )
);

DROP POLICY IF EXISTS "submission_analyses_update_own" ON public.submission_analyses;
CREATE POLICY "submission_analyses_update_own"
ON public.submission_analyses
FOR UPDATE
TO authenticated
USING ((select auth.uid()) = user_id)
WITH CHECK (
    (select auth.uid()) = user_id
    AND EXISTS (
        SELECT 1
        FROM public.submissions s
        WHERE s.id = submission_id
          AND s.user_id = (select auth.uid())
    )
);

DROP POLICY IF EXISTS "submission_analyses_delete_own" ON public.submission_analyses;
CREATE POLICY "submission_analyses_delete_own"
ON public.submission_analyses
FOR DELETE
TO authenticated
USING ((select auth.uid()) = user_id);

-- 3. User Mistake Memory & Recurring Pattern State Machine
-- 1 failure != recurring weakness: single sightings remain 'observing' until >= 2 distinct submissions.
CREATE TABLE IF NOT EXISTS public.detected_mistakes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    pattern_code TEXT NOT NULL REFERENCES public.mistake_patterns(code) ON DELETE RESTRICT,
    status TEXT NOT NULL CHECK (
        status IN ('observing', 'open', 'improving', 'resolved', 'reopened')
    ),
    occurrence_count INTEGER NOT NULL DEFAULT 1 CHECK (occurrence_count >= 1),
    distinct_submission_count INTEGER NOT NULL DEFAULT 1 CHECK (distinct_submission_count >= 1),
    consecutive_clean_count INTEGER NOT NULL DEFAULT 0 CHECK (consecutive_clean_count >= 0),
    first_submission_id UUID NOT NULL REFERENCES public.submissions(id) ON DELETE RESTRICT,
    latest_submission_id UUID NOT NULL REFERENCES public.submissions(id) ON DELETE RESTRICT,
    latest_analysis_id UUID NOT NULL REFERENCES public.submission_analyses(id) ON DELETE CASCADE,
    evidence_entries JSONB NOT NULL DEFAULT '[]'::jsonb,
    transition_history JSONB NOT NULL DEFAULT '[]'::jsonb,
    confidence NUMERIC(4,3) NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
    first_detected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_detected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT detected_mistakes_user_pattern_unique UNIQUE (user_id, pattern_code)
);

CREATE INDEX IF NOT EXISTS idx_detected_mistakes_user_status
    ON public.detected_mistakes (user_id, status);
CREATE INDEX IF NOT EXISTS idx_detected_mistakes_pattern_code
    ON public.detected_mistakes (pattern_code);
CREATE INDEX IF NOT EXISTS idx_detected_mistakes_first_sub_id
    ON public.detected_mistakes (first_submission_id);
CREATE INDEX IF NOT EXISTS idx_detected_mistakes_latest_sub_id
    ON public.detected_mistakes (latest_submission_id);
CREATE INDEX IF NOT EXISTS idx_detected_mistakes_latest_analysis_id
    ON public.detected_mistakes (latest_analysis_id);

DROP TRIGGER IF EXISTS trg_detected_mistakes_set_updated_at ON public.detected_mistakes;
CREATE TRIGGER trg_detected_mistakes_set_updated_at
BEFORE UPDATE ON public.detected_mistakes
FOR EACH ROW
EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.detected_mistakes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "detected_mistakes_select_own" ON public.detected_mistakes;
CREATE POLICY "detected_mistakes_select_own"
ON public.detected_mistakes
FOR SELECT
TO authenticated
USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "detected_mistakes_insert_own" ON public.detected_mistakes;
CREATE POLICY "detected_mistakes_insert_own"
ON public.detected_mistakes
FOR INSERT
TO authenticated
WITH CHECK (
    (select auth.uid()) = user_id
    AND EXISTS (
        SELECT 1
        FROM public.submissions s
        WHERE s.id = latest_submission_id
          AND s.user_id = (select auth.uid())
    )
);

DROP POLICY IF EXISTS "detected_mistakes_update_own" ON public.detected_mistakes;
CREATE POLICY "detected_mistakes_update_own"
ON public.detected_mistakes
FOR UPDATE
TO authenticated
USING ((select auth.uid()) = user_id)
WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "detected_mistakes_delete_own" ON public.detected_mistakes;
CREATE POLICY "detected_mistakes_delete_own"
ON public.detected_mistakes
FOR DELETE
TO authenticated
USING ((select auth.uid()) = user_id);

-- 4. Evaluation & Active-Learning Feedback Labels (never auto-retrains production weights)
CREATE TABLE IF NOT EXISTS public.feedback_labels (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    target_type TEXT NOT NULL CHECK (
        target_type IN ('analysis', 'finding', 'mistake_pattern')
    ),
    target_id UUID NOT NULL,
    finding_key TEXT NOT NULL DEFAULT '',
    label TEXT NOT NULL CHECK (label IN ('useful', 'incorrect', 'not_applicable')),
    note TEXT,
    consent_for_eval BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT feedback_labels_unique_target UNIQUE (user_id, target_type, target_id, finding_key)
);

CREATE INDEX IF NOT EXISTS idx_feedback_labels_user_target
    ON public.feedback_labels (user_id, target_type, target_id);

DROP TRIGGER IF EXISTS trg_feedback_labels_set_updated_at ON public.feedback_labels;
CREATE TRIGGER trg_feedback_labels_set_updated_at
BEFORE UPDATE ON public.feedback_labels
FOR EACH ROW
EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.feedback_labels ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "feedback_labels_select_own" ON public.feedback_labels;
CREATE POLICY "feedback_labels_select_own"
ON public.feedback_labels
FOR SELECT
TO authenticated
USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "feedback_labels_insert_own" ON public.feedback_labels;
CREATE POLICY "feedback_labels_insert_own"
ON public.feedback_labels
FOR INSERT
TO authenticated
WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "feedback_labels_update_own" ON public.feedback_labels;
CREATE POLICY "feedback_labels_update_own"
ON public.feedback_labels
FOR UPDATE
TO authenticated
USING ((select auth.uid()) = user_id)
WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "feedback_labels_delete_own" ON public.feedback_labels;
CREATE POLICY "feedback_labels_delete_own"
ON public.feedback_labels
FOR DELETE
TO authenticated
USING ((select auth.uid()) = user_id);
