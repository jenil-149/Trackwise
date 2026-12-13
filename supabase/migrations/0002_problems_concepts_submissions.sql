-- Sprint 1: Canonical problem catalogue, user status, transient-code submissions,
-- structured practice reflection events, and idempotent sync state.

CREATE TABLE public.concepts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    key TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    description TEXT,
    parent_id UUID REFERENCES public.concepts(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX concepts_parent_id_idx ON public.concepts(parent_id);

ALTER TABLE public.concepts ENABLE ROW LEVEL SECURITY;

CREATE POLICY "concepts_select_authenticated"
    ON public.concepts
    FOR SELECT
    TO authenticated
    USING (true);

CREATE TABLE public.problems (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    provider TEXT NOT NULL,
    external_id TEXT NOT NULL,
    slug TEXT NOT NULL,
    title TEXT NOT NULL,
    difficulty TEXT NOT NULL DEFAULT 'Unknown'
        CHECK (difficulty IN ('Easy', 'Medium', 'Hard', 'Unknown')),
    external_url TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT problems_provider_external_id_uniq UNIQUE (provider, external_id)
);

CREATE INDEX problems_slug_idx ON public.problems(slug);
CREATE INDEX problems_difficulty_idx ON public.problems(difficulty);
CREATE INDEX problems_title_idx ON public.problems(title);

CREATE TRIGGER problems_set_updated_at
    BEFORE UPDATE ON public.problems
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.problems ENABLE ROW LEVEL SECURITY;

CREATE POLICY "problems_select_authenticated"
    ON public.problems
    FOR SELECT
    TO authenticated
    USING (true);

CREATE TABLE public.problem_concepts (
    problem_id UUID NOT NULL REFERENCES public.problems(id) ON DELETE CASCADE,
    concept_id UUID NOT NULL REFERENCES public.concepts(id) ON DELETE CASCADE,
    weight NUMERIC(4, 3) NOT NULL DEFAULT 1.000 CHECK (weight > 0 AND weight <= 1),
    PRIMARY KEY (problem_id, concept_id)
);

CREATE INDEX problem_concepts_concept_id_idx ON public.problem_concepts(concept_id);

ALTER TABLE public.problem_concepts ENABLE ROW LEVEL SECURITY;

CREATE POLICY "problem_concepts_select_authenticated"
    ON public.problem_concepts
    FOR SELECT
    TO authenticated
    USING (true);

CREATE TABLE public.user_problem_status (
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    problem_id UUID NOT NULL REFERENCES public.problems(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'New'
        CHECK (status IN ('New', 'Attempted', 'Solved', 'Mastered')),
    first_attempted_at TIMESTAMPTZ,
    last_attempted_at TIMESTAMPTZ,
    mastered_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, problem_id)
);

CREATE INDEX user_problem_status_user_status_idx
    ON public.user_problem_status(user_id, status);
CREATE INDEX user_problem_status_problem_idx
    ON public.user_problem_status(problem_id);

CREATE TRIGGER user_problem_status_set_updated_at
    BEFORE UPDATE ON public.user_problem_status
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.user_problem_status ENABLE ROW LEVEL SECURITY;

CREATE POLICY "user_problem_status_select_own"
    ON public.user_problem_status
    FOR SELECT
    TO authenticated
    USING ((select auth.uid()) = user_id);

CREATE POLICY "user_problem_status_insert_own"
    ON public.user_problem_status
    FOR INSERT
    TO authenticated
    WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY "user_problem_status_update_own"
    ON public.user_problem_status
    FOR UPDATE
    TO authenticated
    USING ((select auth.uid()) = user_id)
    WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY "user_problem_status_delete_own"
    ON public.user_problem_status
    FOR DELETE
    TO authenticated
    USING ((select auth.uid()) = user_id);

-- Option C code retention: never persist raw source code in Postgres.
-- Store structured submission metadata, language, outcome, and availability flags only.
CREATE TABLE public.submissions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    problem_id UUID NOT NULL REFERENCES public.problems(id) ON DELETE RESTRICT,
    provider TEXT NOT NULL,
    external_submission_id TEXT,
    language TEXT NOT NULL,
    outcome TEXT NOT NULL
        CHECK (outcome IN (
            'Accepted',
            'Wrong Answer',
            'Time Limit Exceeded',
            'Runtime Error',
            'Compilation Error',
            'Unknown'
        )),
    submitted_at TIMESTAMPTZ NOT NULL,
    ingestion_status TEXT NOT NULL DEFAULT 'recorded'
        CHECK (ingestion_status IN ('recorded', 'partial', 'analysed')),
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX submissions_user_provider_ext_uniq
    ON public.submissions(user_id, provider, external_submission_id)
    WHERE external_submission_id IS NOT NULL;

CREATE INDEX submissions_user_submitted_at_idx
    ON public.submissions(user_id, submitted_at DESC);
CREATE INDEX submissions_user_problem_idx
    ON public.submissions(user_id, problem_id);
CREATE INDEX submissions_outcome_idx
    ON public.submissions(outcome);

ALTER TABLE public.submissions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "submissions_select_own"
    ON public.submissions
    FOR SELECT
    TO authenticated
    USING ((select auth.uid()) = user_id);

CREATE POLICY "submissions_insert_own"
    ON public.submissions
    FOR INSERT
    TO authenticated
    WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY "submissions_update_own"
    ON public.submissions
    FOR UPDATE
    TO authenticated
    USING ((select auth.uid()) = user_id)
    WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY "submissions_delete_own"
    ON public.submissions
    FOR DELETE
    TO authenticated
    USING ((select auth.uid()) = user_id);

CREATE TABLE public.practice_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    problem_id UUID NOT NULL REFERENCES public.problems(id) ON DELETE RESTRICT,
    submission_id UUID REFERENCES public.submissions(id) ON DELETE SET NULL,
    independence_status TEXT NOT NULL
        CHECK (independence_status IN (
            'independent',
            'hint_assisted',
            'solution_assisted',
            'external_help'
        )),
    confidence_score SMALLINT NOT NULL CHECK (confidence_score BETWEEN 1 AND 5),
    hints_used_count SMALLINT NOT NULL DEFAULT 0 CHECK (hints_used_count >= 0),
    editorial_viewed BOOLEAN NOT NULL DEFAULT FALSE,
    solution_viewed BOOLEAN NOT NULL DEFAULT FALSE,
    external_help_used BOOLEAN NOT NULL DEFAULT FALSE,
    can_explain_approach BOOLEAN,
    can_explain_complexity BOOLEAN,
    can_explain_edge_cases BOOLEAN,
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX practice_events_user_created_idx
    ON public.practice_events(user_id, created_at DESC);
CREATE INDEX practice_events_user_problem_idx
    ON public.practice_events(user_id, problem_id);
CREATE INDEX practice_events_submission_idx
    ON public.practice_events(submission_id);

ALTER TABLE public.practice_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY "practice_events_select_own"
    ON public.practice_events
    FOR SELECT
    TO authenticated
    USING ((select auth.uid()) = user_id);

CREATE POLICY "practice_events_insert_own"
    ON public.practice_events
    FOR INSERT
    TO authenticated
    WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY "practice_events_update_own"
    ON public.practice_events
    FOR UPDATE
    TO authenticated
    USING ((select auth.uid()) = user_id)
    WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY "practice_events_delete_own"
    ON public.practice_events
    FOR DELETE
    TO authenticated
    USING ((select auth.uid()) = user_id);

CREATE TABLE public.sync_state (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    cursor TEXT,
    last_synced_at TIMESTAMPTZ,
    last_error TEXT,
    status TEXT NOT NULL DEFAULT 'idle'
        CHECK (status IN ('idle', 'running', 'succeeded', 'failed')),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT sync_state_user_provider_uniq UNIQUE (user_id, provider)
);

CREATE INDEX sync_state_user_idx ON public.sync_state(user_id);

CREATE TRIGGER sync_state_set_updated_at
    BEFORE UPDATE ON public.sync_state
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.sync_state ENABLE ROW LEVEL SECURITY;

CREATE POLICY "sync_state_select_own"
    ON public.sync_state
    FOR SELECT
    TO authenticated
    USING ((select auth.uid()) = user_id);

CREATE POLICY "sync_state_insert_own"
    ON public.sync_state
    FOR INSERT
    TO authenticated
    WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY "sync_state_update_own"
    ON public.sync_state
    FOR UPDATE
    TO authenticated
    USING ((select auth.uid()) = user_id)
    WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY "sync_state_delete_own"
    ON public.sync_state
    FOR DELETE
    TO authenticated
    USING ((select auth.uid()) = user_id);
