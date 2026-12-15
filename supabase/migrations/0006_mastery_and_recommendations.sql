-- Trackwise Sprint 3 schema: hardening, curated topic mappings, traceable evidence ledger,
-- deterministic mastery & history, adaptive workout scheduling, SQL analytics, and optional LLM feedback.
-- Option C invariant: raw user source code is NEVER persisted in PostgreSQL.

-- =============================================================================
-- BLOCK 1: Sprint 1/2 Hardening & Curated Topic Mapping Foundation
-- =============================================================================

-- 1a. Enforce strict immutability on deterministic submission_analyses
DROP POLICY IF EXISTS "submission_analyses_update_own" ON public.submission_analyses;

CREATE OR REPLACE FUNCTION public.reject_immutable_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    RAISE EXCEPTION 'Rows in %.% are immutable once created', TG_TABLE_SCHEMA, TG_TABLE_NAME
        USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_submission_analyses_immutable ON public.submission_analyses;
CREATE TRIGGER trg_submission_analyses_immutable
BEFORE UPDATE ON public.submission_analyses
FOR EACH STATEMENT
EXECUTE FUNCTION public.reject_immutable_update();

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'submission_analyses_id_user_sha_uniq'
          AND conrelid = 'public.submission_analyses'::regclass
    ) THEN
        ALTER TABLE public.submission_analyses
            ADD CONSTRAINT submission_analyses_id_user_sha_uniq
            UNIQUE (id, user_id, code_sha256);
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_submission_analyses_user_problem_created
    ON public.submission_analyses (user_id, problem_id, created_at DESC);

-- 1b. Harden practice_events RLS: linked submission_id must belong to caller AND match problem_id
DROP POLICY IF EXISTS "practice_events_insert_own" ON public.practice_events;
CREATE POLICY "practice_events_insert_own"
ON public.practice_events
FOR INSERT
TO authenticated
WITH CHECK (
    (select auth.uid()) = user_id
    AND (
        submission_id IS NULL
        OR EXISTS (
            SELECT 1
            FROM public.submissions s
            WHERE s.id = practice_events.submission_id
              AND s.user_id = (select auth.uid())
              AND s.problem_id = practice_events.problem_id
        )
    )
);

DROP POLICY IF EXISTS "practice_events_update_own" ON public.practice_events;
CREATE POLICY "practice_events_update_own"
ON public.practice_events
FOR UPDATE
TO authenticated
USING ((select auth.uid()) = user_id)
WITH CHECK (
    (select auth.uid()) = user_id
    AND (
        submission_id IS NULL
        OR EXISTS (
            SELECT 1
            FROM public.submissions s
            WHERE s.id = practice_events.submission_id
              AND s.user_id = (select auth.uid())
              AND s.problem_id = practice_events.problem_id
        )
    )
);

-- 1c. Expand feedback_labels targets to cover Sprint 3 recommendations and llm_feedback
ALTER TABLE public.feedback_labels
    DROP CONSTRAINT IF EXISTS feedback_labels_target_type_check;
ALTER TABLE public.feedback_labels
    ADD CONSTRAINT feedback_labels_target_type_check
    CHECK (target_type IN ('analysis', 'finding', 'mistake_pattern', 'recommendation', 'llm_feedback'));

-- 1d. Curated platform topicTag -> canonical concept mapping (unmapped tags stay NULL)
CREATE TABLE IF NOT EXISTS public.topic_tag_mappings (
    provider TEXT NOT NULL,
    tag_slug TEXT NOT NULL,
    tag_name TEXT NOT NULL,
    concept_id UUID NULL REFERENCES public.concepts(id) ON DELETE SET NULL,
    priority INTEGER NOT NULL DEFAULT 100,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (provider, tag_slug)
);

CREATE INDEX IF NOT EXISTS idx_topic_tag_mappings_concept_id
    ON public.topic_tag_mappings (concept_id);

ALTER TABLE public.topic_tag_mappings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "topic_tag_mappings_select_authenticated" ON public.topic_tag_mappings;
CREATE POLICY "topic_tag_mappings_select_authenticated"
ON public.topic_tag_mappings
FOR SELECT
TO authenticated
USING (TRUE);

INSERT INTO public.topic_tag_mappings (provider, tag_slug, tag_name, concept_id, priority)
SELECT v.provider, v.tag_slug, v.tag_name, c.id, v.priority
FROM (
    VALUES
        ('leetcode', 'array', 'Array', 'arrays_hashing', 200),
        ('leetcode', 'hash-table', 'Hash Table', 'arrays_hashing', 90),
        ('leetcode', 'prefix-sum', 'Prefix Sum', 'arrays_hashing', 95),
        ('leetcode', 'counting', 'Counting', 'arrays_hashing', 110),
        ('leetcode', 'two-pointers', 'Two Pointers', 'two_pointers', 70),
        ('leetcode', 'sliding-window', 'Sliding Window', 'sliding_window', 60),
        ('leetcode', 'stack', 'Stack', 'stack', 70),
        ('leetcode', 'monotonic-stack', 'Monotonic Stack', 'stack', 60),
        ('leetcode', 'binary-search', 'Binary Search', 'binary_search', 60),
        ('leetcode', 'linked-list', 'Linked List', 'linked_list', 70),
        ('leetcode', 'doubly-linked-list', 'Doubly-Linked List', 'linked_list', 75),
        ('leetcode', 'tree', 'Tree', 'trees', 75),
        ('leetcode', 'binary-tree', 'Binary Tree', 'trees', 70),
        ('leetcode', 'binary-search-tree', 'Binary Search Tree', 'trees', 65),
        ('leetcode', 'graph', 'Graph', 'graphs', 65),
        ('leetcode', 'breadth-first-search', 'Breadth-First Search', 'graphs', 75),
        ('leetcode', 'depth-first-search', 'Depth-First Search', 'graphs', 80),
        ('leetcode', 'union-find', 'Union Find', 'graphs', 60),
        ('leetcode', 'topological-sort', 'Topological Sort', 'graphs', 60),
        ('leetcode', 'shortest-path', 'Shortest Path', 'graphs', 65),
        ('leetcode', 'dynamic-programming', 'Dynamic Programming', 'dynamic_programming', 55),
        ('leetcode', 'memoization', 'Memoization', 'dynamic_programming', 75),
        ('leetcode', 'greedy', 'Greedy', 'greedy', 70),
        ('leetcode', 'heap-priority-queue', 'Heap (Priority Queue)', 'heap_priority_queue', 60),
        ('leetcode', 'monotonic-queue', 'Monotonic Queue', 'heap_priority_queue', 80),
        ('leetcode', 'backtracking', 'Backtracking', 'backtracking', 60),
        ('leetcode', 'recursion', 'Recursion', 'backtracking', 120),
        -- Explicitly unmapped general/noisy tags (never speculatively assigned)
        ('leetcode', 'math', 'Math', NULL, 999),
        ('leetcode', 'string', 'String', NULL, 999),
        ('leetcode', 'simulation', 'Simulation', NULL, 999),
        ('leetcode', 'sorting', 'Sorting', NULL, 999),
        ('leetcode', 'bit-manipulation', 'Bit Manipulation', NULL, 999),
        ('leetcode', 'design', 'Design', NULL, 999),
        ('leetcode', 'trie', 'Trie', NULL, 999),
        ('leetcode', 'matrix', 'Matrix', NULL, 999)
) AS v(provider, tag_slug, tag_name, concept_key, priority)
LEFT JOIN public.concepts c ON c.key = v.concept_key
ON CONFLICT (provider, tag_slug) DO UPDATE
SET
    tag_name = EXCLUDED.tag_name,
    concept_id = EXCLUDED.concept_id,
    priority = EXCLUDED.priority;

-- 1e. Expand curated starter catalogue so every canonical concept has >= 2 problems for transfer practice
INSERT INTO public.problems (provider, external_id, slug, title, difficulty, external_url, metadata)
VALUES
    ('leetcode', '49', 'group-anagrams', 'Group Anagrams', 'Medium', 'https://leetcode.com/problems/group-anagrams/', '{"source":"curated_seed"}'::jsonb),
    ('leetcode', '125', 'valid-palindrome', 'Valid Palindrome', 'Easy', 'https://leetcode.com/problems/valid-palindrome/', '{"source":"curated_seed"}'::jsonb),
    ('leetcode', '15', '3sum', '3Sum', 'Medium', 'https://leetcode.com/problems/3sum/', '{"source":"curated_seed"}'::jsonb),
    ('leetcode', '155', 'min-stack', 'Min Stack', 'Medium', 'https://leetcode.com/problems/min-stack/', '{"source":"curated_seed"}'::jsonb),
    ('leetcode', '704', 'binary-search', 'Binary Search', 'Easy', 'https://leetcode.com/problems/binary-search/', '{"source":"curated_seed"}'::jsonb),
    ('leetcode', '141', 'linked-list-cycle', 'Linked List Cycle', 'Easy', 'https://leetcode.com/problems/linked-list-cycle/', '{"source":"curated_seed"}'::jsonb),
    ('leetcode', '104', 'maximum-depth-of-binary-tree', 'Maximum Depth of Binary Tree', 'Easy', 'https://leetcode.com/problems/maximum-depth-of-binary-tree/', '{"source":"curated_seed"}'::jsonb),
    ('leetcode', '207', 'course-schedule', 'Course Schedule', 'Medium', 'https://leetcode.com/problems/course-schedule/', '{"source":"curated_seed"}'::jsonb),
    ('leetcode', '70', 'climbing-stairs', 'Climbing Stairs', 'Easy', 'https://leetcode.com/problems/climbing-stairs/', '{"source":"curated_seed"}'::jsonb),
    ('leetcode', '55', 'jump-game', 'Jump Game', 'Medium', 'https://leetcode.com/problems/jump-game/', '{"source":"curated_seed"}'::jsonb),
    ('leetcode', '703', 'kth-largest-element-in-a-stream', 'Kth Largest Element in a Stream', 'Easy', 'https://leetcode.com/problems/kth-largest-element-in-a-stream/', '{"source":"curated_seed"}'::jsonb),
    ('leetcode', '39', 'combination-sum', 'Combination Sum', 'Medium', 'https://leetcode.com/problems/combination-sum/', '{"source":"curated_seed"}'::jsonb)
ON CONFLICT (provider, external_id) DO NOTHING;

INSERT INTO public.problem_concepts (problem_id, concept_id, weight)
SELECT p.id, c.id, 1.000
FROM public.problems p
JOIN public.concepts c ON (
    (p.slug = 'group-anagrams' AND c.key = 'arrays_hashing') OR
    (p.slug = 'valid-palindrome' AND c.key = 'two_pointers') OR
    (p.slug = '3sum' AND c.key = 'two_pointers') OR
    (p.slug = 'min-stack' AND c.key = 'stack') OR
    (p.slug = 'binary-search' AND c.key = 'binary_search') OR
    (p.slug = 'linked-list-cycle' AND c.key = 'linked_list') OR
    (p.slug = 'maximum-depth-of-binary-tree' AND c.key = 'trees') OR
    (p.slug = 'course-schedule' AND c.key = 'graphs') OR
    (p.slug = 'climbing-stairs' AND c.key = 'dynamic_programming') OR
    (p.slug = 'jump-game' AND c.key = 'greedy') OR
    (p.slug = 'kth-largest-element-in-a-stream' AND c.key = 'heap_priority_queue') OR
    (p.slug = 'combination-sum' AND c.key = 'backtracking')
)
ON CONFLICT (problem_id, concept_id) DO NOTHING;

-- =============================================================================
-- BLOCK 2: Traceable Evidence Ledger, Mastery State & Transactional RPC
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.mastery_evidence_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    problem_id UUID NOT NULL REFERENCES public.problems(id) ON DELETE RESTRICT,
    concept_id UUID NULL REFERENCES public.concepts(id) ON DELETE RESTRICT,
    source_type TEXT NOT NULL CHECK (
        source_type IN ('submission', 'practice_event', 'analysis', 'mistake_transition', 'recommendation_outcome')
    ),
    source_id UUID NOT NULL,
    event_at TIMESTAMPTZ NOT NULL,
    signal_kind TEXT NOT NULL,
    weight NUMERIC(4,3) NOT NULL DEFAULT 1.000 CHECK (weight >= 0 AND weight <= 2),
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    rule_version TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_mastery_evidence_events_source_uniq
    ON public.mastery_evidence_events (
        user_id,
        source_type,
        source_id,
        COALESCE(concept_id, '00000000-0000-0000-0000-000000000000'::uuid)
    );
CREATE INDEX IF NOT EXISTS idx_mastery_evidence_user_concept_at
    ON public.mastery_evidence_events (user_id, concept_id, event_at ASC);
CREATE INDEX IF NOT EXISTS idx_mastery_evidence_user_problem_at
    ON public.mastery_evidence_events (user_id, problem_id, event_at ASC);
CREATE INDEX IF NOT EXISTS idx_mastery_evidence_problem_id
    ON public.mastery_evidence_events (problem_id);
CREATE INDEX IF NOT EXISTS idx_mastery_evidence_concept_id
    ON public.mastery_evidence_events (concept_id);

ALTER TABLE public.mastery_evidence_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "mastery_evidence_select_own" ON public.mastery_evidence_events;
CREATE POLICY "mastery_evidence_select_own"
ON public.mastery_evidence_events
FOR SELECT TO authenticated
USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "mastery_evidence_insert_own" ON public.mastery_evidence_events;
CREATE POLICY "mastery_evidence_insert_own"
ON public.mastery_evidence_events
FOR INSERT TO authenticated
WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "mastery_evidence_update_own" ON public.mastery_evidence_events;
CREATE POLICY "mastery_evidence_update_own"
ON public.mastery_evidence_events
FOR UPDATE TO authenticated
USING ((select auth.uid()) = user_id)
WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "mastery_evidence_delete_own" ON public.mastery_evidence_events;
CREATE POLICY "mastery_evidence_delete_own"
ON public.mastery_evidence_events
FOR DELETE TO authenticated
USING ((select auth.uid()) = user_id);

CREATE TABLE IF NOT EXISTS public.concept_mastery (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    concept_id UUID NOT NULL REFERENCES public.concepts(id) ON DELETE RESTRICT,
    mastery_state TEXT NOT NULL CHECK (
        mastery_state IN ('insufficient_evidence', 'weak', 'developing', 'proficient', 'strong')
    ),
    confidence NUMERIC(4,3) NULL CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),
    evidence_count INTEGER NOT NULL DEFAULT 0 CHECK (evidence_count >= 0),
    verified_evidence_count INTEGER NOT NULL DEFAULT 0 CHECK (verified_evidence_count >= 0),
    unreflected_accepted_count INTEGER NOT NULL DEFAULT 0 CHECK (unreflected_accepted_count >= 0),
    distinct_problem_count INTEGER NOT NULL DEFAULT 0 CHECK (distinct_problem_count >= 0),
    last_assessed_at TIMESTAMPTZ,
    rule_version TEXT NOT NULL,
    state_version INTEGER NOT NULL DEFAULT 1 CHECK (state_version >= 1),
    evidence_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT concept_mastery_user_concept_uniq UNIQUE (user_id, concept_id)
);

CREATE INDEX IF NOT EXISTS idx_concept_mastery_user_state
    ON public.concept_mastery (user_id, mastery_state);
CREATE INDEX IF NOT EXISTS idx_concept_mastery_concept_id
    ON public.concept_mastery (concept_id);

DROP TRIGGER IF EXISTS trg_concept_mastery_set_updated_at ON public.concept_mastery;
CREATE TRIGGER trg_concept_mastery_set_updated_at
BEFORE UPDATE ON public.concept_mastery
FOR EACH ROW
EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.concept_mastery ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "concept_mastery_select_own" ON public.concept_mastery;
CREATE POLICY "concept_mastery_select_own"
ON public.concept_mastery
FOR SELECT TO authenticated
USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "concept_mastery_insert_own" ON public.concept_mastery;
CREATE POLICY "concept_mastery_insert_own"
ON public.concept_mastery
FOR INSERT TO authenticated
WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "concept_mastery_update_own" ON public.concept_mastery;
CREATE POLICY "concept_mastery_update_own"
ON public.concept_mastery
FOR UPDATE TO authenticated
USING ((select auth.uid()) = user_id)
WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "concept_mastery_delete_own" ON public.concept_mastery;
CREATE POLICY "concept_mastery_delete_own"
ON public.concept_mastery
FOR DELETE TO authenticated
USING ((select auth.uid()) = user_id);

CREATE TABLE IF NOT EXISTS public.concept_mastery_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    concept_mastery_id UUID NOT NULL REFERENCES public.concept_mastery(id) ON DELETE CASCADE,
    concept_id UUID NOT NULL REFERENCES public.concepts(id) ON DELETE RESTRICT,
    previous_state TEXT NULL CHECK (
        previous_state IS NULL
        OR previous_state IN ('insufficient_evidence', 'weak', 'developing', 'proficient', 'strong')
    ),
    new_state TEXT NOT NULL CHECK (
        new_state IN ('insufficient_evidence', 'weak', 'developing', 'proficient', 'strong')
    ),
    reason TEXT NOT NULL,
    evidence_refs JSONB NOT NULL DEFAULT '[]'::jsonb,
    rule_version TEXT NOT NULL,
    trigger_source_type TEXT,
    trigger_source_id UUID,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_concept_mastery_history_user_concept_at
    ON public.concept_mastery_history (user_id, concept_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS idx_concept_mastery_history_mastery_id
    ON public.concept_mastery_history (concept_mastery_id);
CREATE INDEX IF NOT EXISTS idx_concept_mastery_history_concept_id
    ON public.concept_mastery_history (concept_id);

ALTER TABLE public.concept_mastery_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "concept_mastery_history_select_own" ON public.concept_mastery_history;
CREATE POLICY "concept_mastery_history_select_own"
ON public.concept_mastery_history
FOR SELECT TO authenticated
USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "concept_mastery_history_insert_own" ON public.concept_mastery_history;
CREATE POLICY "concept_mastery_history_insert_own"
ON public.concept_mastery_history
FOR INSERT TO authenticated
WITH CHECK (
    (select auth.uid()) = user_id
    AND EXISTS (
        SELECT 1
        FROM public.concept_mastery cm
        WHERE cm.id = concept_mastery_history.concept_mastery_id
          AND cm.user_id = (select auth.uid())
          AND cm.concept_id = concept_mastery_history.concept_id
    )
);

DROP POLICY IF EXISTS "concept_mastery_history_delete_own" ON public.concept_mastery_history;
CREATE POLICY "concept_mastery_history_delete_own"
ON public.concept_mastery_history
FOR DELETE TO authenticated
USING ((select auth.uid()) = user_id);

-- Atomic SECURITY INVOKER RPC for mastery evidence ledger + problem status + concept mastery + history
CREATE OR REPLACE FUNCTION public.rpc_commit_mastery_recalculation(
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
    v_uid UUID := auth.uid();
    v_evidence_count INTEGER := 0;
    v_mastery_count INTEGER := 0;
    v_history_count INTEGER := 0;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
    END IF;

    -- Serialize mastery mutations per user across concurrent HTTP calls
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

REVOKE ALL ON FUNCTION public.rpc_commit_mastery_recalculation(jsonb, jsonb, jsonb, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_commit_mastery_recalculation(jsonb, jsonb, jsonb, jsonb) TO authenticated;

-- =============================================================================
-- BLOCK 3: Adaptive Workout Tables & Atomic Transition RPCs
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.recommendations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    problem_id UUID NULL REFERENCES public.problems(id) ON DELETE SET NULL,
    concept_id UUID NULL REFERENCES public.concepts(id) ON DELETE RESTRICT,
    action_type TEXT NOT NULL CHECK (
        action_type IN ('same_problem_recall', 'concept_revision', 'transfer_practice', 'explanation_practice')
    ),
    status TEXT NOT NULL CHECK (
        status IN ('pending', 'in_progress', 'completed', 'skipped', 'deferred', 'superseded')
    ),
    priority_tier SMALLINT NOT NULL CHECK (priority_tier BETWEEN 1 AND 5),
    priority_score NUMERIC(8,3) NOT NULL DEFAULT 0,
    reason TEXT NOT NULL,
    evidence_refs JSONB NOT NULL DEFAULT '[]'::jsonb,
    algorithm_due_at TIMESTAMPTZ,
    scheduled_for_date DATE NOT NULL,
    manual_pulled BOOLEAN NOT NULL DEFAULT FALSE,
    is_exploratory BOOLEAN NOT NULL DEFAULT FALSE,
    dedup_key TEXT NOT NULL,
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT recommendations_target_check CHECK (problem_id IS NOT NULL OR concept_id IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_recommendations_active_dedup
    ON public.recommendations (user_id, dedup_key)
    WHERE status IN ('pending', 'in_progress', 'deferred');
CREATE INDEX IF NOT EXISTS idx_recommendations_user_status_sched
    ON public.recommendations (user_id, status, scheduled_for_date);
CREATE INDEX IF NOT EXISTS idx_recommendations_problem_id
    ON public.recommendations (problem_id);
CREATE INDEX IF NOT EXISTS idx_recommendations_concept_id
    ON public.recommendations (concept_id);

DROP TRIGGER IF EXISTS trg_recommendations_set_updated_at ON public.recommendations;
CREATE TRIGGER trg_recommendations_set_updated_at
BEFORE UPDATE ON public.recommendations
FOR EACH ROW
EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.recommendations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "recommendations_select_own" ON public.recommendations;
CREATE POLICY "recommendations_select_own"
ON public.recommendations
FOR SELECT TO authenticated
USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "recommendations_insert_own" ON public.recommendations;
CREATE POLICY "recommendations_insert_own"
ON public.recommendations
FOR INSERT TO authenticated
WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "recommendations_update_own" ON public.recommendations;
CREATE POLICY "recommendations_update_own"
ON public.recommendations
FOR UPDATE TO authenticated
USING ((select auth.uid()) = user_id)
WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "recommendations_delete_own" ON public.recommendations;
CREATE POLICY "recommendations_delete_own"
ON public.recommendations
FOR DELETE TO authenticated
USING ((select auth.uid()) = user_id);

CREATE TABLE IF NOT EXISTS public.recommendation_outcomes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    recommendation_id UUID NOT NULL REFERENCES public.recommendations(id) ON DELETE CASCADE,
    outcome_status TEXT NOT NULL CHECK (outcome_status IN ('completed', 'skipped', 'deferred')),
    submission_id UUID NULL REFERENCES public.submissions(id) ON DELETE SET NULL,
    practice_event_id UUID NULL REFERENCES public.practice_events(id) ON DELETE SET NULL,
    defer_until DATE,
    skip_reason TEXT,
    notes TEXT,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT recommendation_outcomes_rec_uniq UNIQUE (recommendation_id)
);

CREATE INDEX IF NOT EXISTS idx_recommendation_outcomes_rec_id
    ON public.recommendation_outcomes (recommendation_id);
CREATE INDEX IF NOT EXISTS idx_recommendation_outcomes_sub_id
    ON public.recommendation_outcomes (submission_id);
CREATE INDEX IF NOT EXISTS idx_recommendation_outcomes_pe_id
    ON public.recommendation_outcomes (practice_event_id);
CREATE INDEX IF NOT EXISTS idx_recommendation_outcomes_user_at
    ON public.recommendation_outcomes (user_id, recorded_at DESC);

ALTER TABLE public.recommendation_outcomes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "recommendation_outcomes_select_own" ON public.recommendation_outcomes;
CREATE POLICY "recommendation_outcomes_select_own"
ON public.recommendation_outcomes
FOR SELECT TO authenticated
USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "recommendation_outcomes_insert_own" ON public.recommendation_outcomes;
CREATE POLICY "recommendation_outcomes_insert_own"
ON public.recommendation_outcomes
FOR INSERT TO authenticated
WITH CHECK (
    (select auth.uid()) = user_id
    AND EXISTS (
        SELECT 1
        FROM public.recommendations r
        WHERE r.id = recommendation_id
          AND r.user_id = (select auth.uid())
    )
    AND (
        submission_id IS NULL
        OR EXISTS (
            SELECT 1
            FROM public.submissions s
            WHERE s.id = submission_id
              AND s.user_id = (select auth.uid())
        )
    )
    AND (
        practice_event_id IS NULL
        OR EXISTS (
            SELECT 1
            FROM public.practice_events pe
            WHERE pe.id = practice_event_id
              AND pe.user_id = (select auth.uid())
        )
    )
);

DROP POLICY IF EXISTS "recommendation_outcomes_delete_own" ON public.recommendation_outcomes;
CREATE POLICY "recommendation_outcomes_delete_own"
ON public.recommendation_outcomes
FOR DELETE TO authenticated
USING ((select auth.uid()) = user_id);

-- Atomic RPC for reconciling recommendation queue changes without duplicate active items
CREATE OR REPLACE FUNCTION public.rpc_sync_recommendations(
    p_supersede_ids uuid[] DEFAULT ARRAY[]::uuid[],
    p_upsert_rows jsonb DEFAULT '[]'::jsonb
)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_count INTEGER := 0;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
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

REVOKE ALL ON FUNCTION public.rpc_sync_recommendations(uuid[], jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_sync_recommendations(uuid[], jsonb) TO authenticated;

-- Atomic RPC for start / complete / skip / defer transitions (never alters algorithm_due_at on defer)
CREATE OR REPLACE FUNCTION public.rpc_transition_recommendation(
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
    v_uid UUID := auth.uid();
    v_rec public.recommendations%ROWTYPE;
    v_now TIMESTAMPTZ := pg_catalog.now();
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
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
        -- Update scheduled_for_date ONLY; preserve algorithm_due_at unchanged (FR-076)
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

REVOKE ALL ON FUNCTION public.rpc_transition_recommendation(uuid, text, uuid, uuid, date, text, text, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_transition_recommendation(uuid, text, uuid, uuid, date, text, text, date) TO authenticated;

-- =============================================================================
-- BLOCK 4: Optional LLM Feedback Table & SQL Analytics RPC
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.llm_feedback (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    submission_id UUID NOT NULL REFERENCES public.submissions(id) ON DELETE CASCADE,
    analysis_id UUID NOT NULL,
    code_sha256 CHAR(64) NOT NULL,
    llm_provider TEXT NOT NULL,
    llm_model_version TEXT NOT NULL,
    prompt_version TEXT NOT NULL,
    status TEXT NOT NULL CHECK (
        status IN ('succeeded', 'failed', 'timeout', 'rate_limited', 'validation_failed')
    ),
    feedback JSONB NULL,
    error_code TEXT,
    consent_confirmed BOOLEAN NOT NULL CHECK (consent_confirmed = TRUE),
    input_tokens INTEGER CHECK (input_tokens IS NULL OR input_tokens >= 0),
    output_tokens INTEGER CHECK (output_tokens IS NULL OR output_tokens >= 0),
    latency_ms INTEGER CHECK (latency_ms IS NULL OR latency_ms >= 0),
    payload_bytes INTEGER CHECK (payload_bytes IS NULL OR payload_bytes >= 0),
    correlation_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT llm_feedback_analysis_sha_fk
        FOREIGN KEY (analysis_id, user_id, code_sha256)
        REFERENCES public.submission_analyses(id, user_id, code_sha256)
        ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_llm_feedback_user_analysis_created
    ON public.llm_feedback (user_id, analysis_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_llm_feedback_user_created
    ON public.llm_feedback (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_llm_feedback_submission_id
    ON public.llm_feedback (submission_id);
CREATE INDEX IF NOT EXISTS idx_llm_feedback_analysis_id
    ON public.llm_feedback (analysis_id);

ALTER TABLE public.llm_feedback ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "llm_feedback_select_own" ON public.llm_feedback;
CREATE POLICY "llm_feedback_select_own"
ON public.llm_feedback
FOR SELECT TO authenticated
USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "llm_feedback_insert_own" ON public.llm_feedback;
CREATE POLICY "llm_feedback_insert_own"
ON public.llm_feedback
FOR INSERT TO authenticated
WITH CHECK (
    (select auth.uid()) = user_id
    AND EXISTS (
        SELECT 1
        FROM public.submission_analyses sa
        WHERE sa.id = llm_feedback.analysis_id
          AND sa.user_id = (select auth.uid())
          AND sa.submission_id = llm_feedback.submission_id
          AND sa.code_sha256 = llm_feedback.code_sha256
    )
);

DROP POLICY IF EXISTS "llm_feedback_delete_own" ON public.llm_feedback;
CREATE POLICY "llm_feedback_delete_own"
ON public.llm_feedback
FOR DELETE TO authenticated
USING ((select auth.uid()) = user_id);

-- SQL SECURITY INVOKER Analytics aggregation (avoids PostgREST 1,000-row cap)
CREATE OR REPLACE FUNCTION public.rpc_get_analytics(
    p_window_days integer DEFAULT 30
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_tz TEXT := 'UTC';
    v_days INTEGER := LEAST(GREATEST(COALESCE(p_window_days, 30), 7), 365);
    v_since TIMESTAMPTZ := pg_catalog.now() - pg_catalog.make_interval(days => v_days);
    v_problem_counts jsonb;
    v_concept_counts jsonb;
    v_mistake_counts jsonb;
    v_solve_breakdown jsonb;
    v_rec_outcomes jsonb;
    v_daily_series jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
    END IF;

    SELECT COALESCE(NULLIF(p.timezone, ''), 'UTC')
    INTO v_tz
    FROM public.profiles p
    WHERE p.user_id = v_uid;

    BEGIN
        PERFORM pg_catalog.timezone(COALESCE(v_tz, 'UTC'), pg_catalog.now());
    EXCEPTION WHEN OTHERS THEN
        v_tz := 'UTC';
    END;

    SELECT pg_catalog.jsonb_build_object(
        'New', COUNT(*) FILTER (WHERE ups.status = 'New'),
        'Attempted', COUNT(*) FILTER (WHERE ups.status = 'Attempted'),
        'Solved', COUNT(*) FILTER (WHERE ups.status = 'Solved'),
        'Mastered', COUNT(*) FILTER (WHERE ups.status = 'Mastered')
    )
    INTO v_problem_counts
    FROM public.user_problem_status ups
    WHERE ups.user_id = v_uid;

    SELECT pg_catalog.jsonb_build_object(
        'insufficient_evidence', COUNT(*) FILTER (WHERE COALESCE(cm.mastery_state, 'insufficient_evidence') = 'insufficient_evidence'),
        'weak', COUNT(*) FILTER (WHERE cm.mastery_state = 'weak'),
        'developing', COUNT(*) FILTER (WHERE cm.mastery_state = 'developing'),
        'proficient', COUNT(*) FILTER (WHERE cm.mastery_state = 'proficient'),
        'strong', COUNT(*) FILTER (WHERE cm.mastery_state = 'strong')
    )
    INTO v_concept_counts
    FROM public.concepts c
    LEFT JOIN public.concept_mastery cm
      ON cm.concept_id = c.id
     AND cm.user_id = v_uid;

    SELECT pg_catalog.jsonb_build_object(
        'observing', COUNT(*) FILTER (WHERE dm.status = 'observing'),
        'open', COUNT(*) FILTER (WHERE dm.status = 'open'),
        'improving', COUNT(*) FILTER (WHERE dm.status = 'improving'),
        'resolved', COUNT(*) FILTER (WHERE dm.status = 'resolved'),
        'reopened', COUNT(*) FILTER (WHERE dm.status = 'reopened')
    )
    INTO v_mistake_counts
    FROM public.detected_mistakes dm
    WHERE dm.user_id = v_uid;

    SELECT pg_catalog.jsonb_build_object(
        'independent_reflections', COUNT(pe.id) FILTER (
            WHERE pe.independence_status = 'independent'
              AND pe.hints_used_count = 0
              AND NOT pe.editorial_viewed
              AND NOT pe.solution_viewed
              AND NOT pe.external_help_used
        ),
        'assisted_reflections', COUNT(pe.id) FILTER (
            WHERE pe.independence_status <> 'independent'
               OR pe.hints_used_count > 0
               OR pe.editorial_viewed
               OR pe.solution_viewed
               OR pe.external_help_used
        ),
        'total_submissions', (
            SELECT COUNT(*) FROM public.submissions s
            WHERE s.user_id = v_uid AND s.submitted_at >= v_since
        ),
        'accepted_submissions', (
            SELECT COUNT(*) FROM public.submissions s
            WHERE s.user_id = v_uid AND s.submitted_at >= v_since AND s.outcome = 'Accepted'
        ),
        'unreflected_accepted_submissions', (
            SELECT COUNT(*) FROM public.submissions s
            WHERE s.user_id = v_uid
              AND s.submitted_at >= v_since
              AND s.outcome = 'Accepted'
              AND NOT EXISTS (
                  SELECT 1 FROM public.practice_events pe2
                  WHERE pe2.user_id = v_uid AND pe2.submission_id = s.id
              )
        )
    )
    INTO v_solve_breakdown
    FROM public.practice_events pe
    WHERE pe.user_id = v_uid
      AND pe.created_at >= v_since;

    SELECT pg_catalog.jsonb_build_object(
        'completed', COUNT(*) FILTER (WHERE ro.outcome_status = 'completed'),
        'skipped', COUNT(*) FILTER (WHERE ro.outcome_status = 'skipped'),
        'deferred', COUNT(*) FILTER (WHERE ro.outcome_status = 'deferred')
    )
    INTO v_rec_outcomes
    FROM public.recommendation_outcomes ro
    WHERE ro.user_id = v_uid
      AND ro.recorded_at >= v_since;

    SELECT COALESCE(
        pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
                'date', day_bucket::text,
                'submissions', sub_total,
                'accepted', acc_total,
                'reflections', ref_total
            )
            ORDER BY day_bucket ASC
        ),
        '[]'::jsonb
    )
    INTO v_daily_series
    FROM (
        SELECT
            d.day_bucket,
            COUNT(DISTINCT s.id) AS sub_total,
            COUNT(DISTINCT s.id) FILTER (WHERE s.outcome = 'Accepted') AS acc_total,
            COUNT(DISTINCT pe.id) AS ref_total
        FROM (
            SELECT (s2.submitted_at AT TIME ZONE v_tz)::date AS day_bucket
            FROM public.submissions s2
            WHERE s2.user_id = v_uid AND s2.submitted_at >= v_since
            UNION
            SELECT (pe2.created_at AT TIME ZONE v_tz)::date AS day_bucket
            FROM public.practice_events pe2
            WHERE pe2.user_id = v_uid AND pe2.created_at >= v_since
        ) d
        LEFT JOIN public.submissions s
          ON s.user_id = v_uid
         AND s.submitted_at >= v_since
         AND (s.submitted_at AT TIME ZONE v_tz)::date = d.day_bucket
        LEFT JOIN public.practice_events pe
          ON pe.user_id = v_uid
         AND pe.created_at >= v_since
         AND (pe.created_at AT TIME ZONE v_tz)::date = d.day_bucket
        GROUP BY d.day_bucket
    ) t;

    RETURN pg_catalog.jsonb_build_object(
        'window_days', v_days,
        'timezone', v_tz,
        'problem_status_counts', v_problem_counts,
        'concept_mastery_counts', v_concept_counts,
        'mistake_lifecycle_counts', v_mistake_counts,
        'solve_independence_breakdown', v_solve_breakdown,
        'recommendation_outcomes', v_rec_outcomes,
        'daily_series', v_daily_series
    );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_get_analytics(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_get_analytics(integer) TO authenticated;
