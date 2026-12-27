BEGIN;

CREATE EXTENSION IF NOT EXISTS pgtap;

SELECT plan(29);

-- 1. Verify RLS is enabled on all Sprint 3 public tables
SELECT ok(
    (
        SELECT bool_and(c.relrowsecurity)
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relname IN (
              'topic_tag_mappings',
              'mastery_evidence_events',
              'concept_mastery',
              'concept_mastery_history',
              'recommendations',
              'recommendation_outcomes',
              'llm_feedback'
          )
    ),
    'RLS is enabled on all Sprint 3 public tables'
);

-- Seed two isolated auth users inside the rolled-back test transaction
INSERT INTO auth.users (
    id,
    instance_id,
    aud,
    role,
    email,
    encrypted_password,
    email_confirmed_at,
    created_at,
    updated_at
)
VALUES
    (
        'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        '00000000-0000-0000-0000-000000000000',
        'authenticated',
        'authenticated',
        's3-rls-user-a@example.com',
        'not-used',
        NOW(),
        NOW(),
        NOW()
    ),
    (
        'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        '00000000-0000-0000-0000-000000000000',
        'authenticated',
        'authenticated',
        's3-rls-user-b@example.com',
        'not-used',
        NOW(),
        NOW(),
        NOW()
    );

-- 2. User A: topic_tag_mappings read-only, seeded curated problem coverage, submissions & analyses
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}';

SELECT ok(
    (SELECT COUNT(*) >= 30 FROM public.topic_tag_mappings),
    'Authenticated users can read seeded topic_tag_mappings'
);

SELECT ok(
    (SELECT COUNT(*) >= 24 FROM public.problems),
    'Expanded curated starter problems are seeded across concepts'
);

SELECT throws_ok(
    $$
    INSERT INTO public.topic_tag_mappings (provider, tag_slug, tag_name, concept_id, priority)
    VALUES ('leetcode', 'forged-tag', 'Forged Tag', NULL, 100)
    $$,
    '42501',
    NULL,
    'Authenticated users cannot insert into canonical topic_tag_mappings'
);

INSERT INTO public.submissions (
    id, user_id, problem_id, provider, external_submission_id, language, outcome, submitted_at
)
SELECT
    '30000000-0000-0000-0000-000000000001'::uuid,
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    id,
    'manual',
    's3-rls-sub-a-1',
    'cpp',
    'Accepted',
    NOW()
FROM public.problems
WHERE slug = 'two-sum';

INSERT INTO public.submission_analyses (
    id, user_id, submission_id, problem_id, language, analyser_version, rule_set_version,
    code_sha256, code_bytes, line_count, parse_status, confidence
)
SELECT
    '30000000-0000-0000-0000-000000000011'::uuid,
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    '30000000-0000-0000-0000-000000000001'::uuid,
    id,
    'cpp',
    'cpp-ts-0.1.0',
    'rules-0.1.0',
    repeat('a', 64),
    120,
    10,
    'parsed',
    0.850
FROM public.problems
WHERE slug = 'two-sum';

-- Submission analyses immutability: UPDATE is rejected explicitly with 42501
SELECT throws_ok(
    $$
    UPDATE public.submission_analyses
    SET confidence = 0.100
    WHERE id = '30000000-0000-0000-0000-000000000011'::uuid
    $$,
    '42501',
    NULL,
    'submission_analyses cannot be mutated via UPDATE once created'
);

-- practice_events RLS rejects linking a submission_id to the wrong problem_id
SELECT throws_ok(
    $$
    INSERT INTO public.practice_events (
        user_id, problem_id, submission_id, independence_status, confidence_score
    )
    SELECT
        'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        p.id,
        '30000000-0000-0000-0000-000000000001'::uuid,
        'independent',
        5
    FROM public.problems p
    WHERE p.slug = '3sum'
    $$,
    '42501',
    NULL,
    'practice_events insert fails RLS when submission_id belongs to a different problem_id'
);

-- Authenticated users cannot insert/delete server-owned llm_feedback or invoke service_role RPCs directly (0014 lockdown)
SELECT throws_ok(
    $$
    INSERT INTO public.llm_feedback (
        user_id, submission_id, analysis_id, code_sha256,
        llm_provider, llm_model_version, prompt_version, status, consent_confirmed
    )
    VALUES (
        'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        '30000000-0000-0000-0000-000000000001'::uuid,
        '30000000-0000-0000-0000-000000000011'::uuid,
        repeat('a', 64),
        'gemini',
        'gemini-2.5-flash-lite',
        'llm-v2',
        'succeeded',
        TRUE
    )
    $$,
    '42501',
    NULL,
    'Authenticated user cannot insert llm_feedback directly after 0014 lockdown'
);

SELECT throws_ok(
    $$
    SELECT public.rpc_commit_mastery_recalculation(
        'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::uuid,
        '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb
    )
    $$,
    '42501',
    NULL,
    'Authenticated user cannot execute service_role-only rpc_commit_mastery_recalculation'
);

-- Service-role server writes enforce FK/consent invariants and commit atomic RPCs
RESET ROLE;
SET LOCAL ROLE service_role;

SELECT throws_ok(
    $$
    INSERT INTO public.llm_feedback (
        user_id, submission_id, analysis_id, code_sha256,
        llm_provider, llm_model_version, prompt_version, status, consent_confirmed
    )
    VALUES (
        'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        '30000000-0000-0000-0000-000000000001'::uuid,
        '30000000-0000-0000-0000-000000000011'::uuid,
        repeat('b', 64),
        'gemini',
        'gemini-2.5-flash-lite',
        'llm-v2',
        'succeeded',
        TRUE
    )
    $$,
    '23503',
    NULL,
    'llm_feedback composite FK blocks mismatched code_sha256 even under service_role'
);

SELECT lives_ok(
    $$
    INSERT INTO public.llm_feedback (
        id, user_id, submission_id, analysis_id, code_sha256,
        llm_provider, llm_model_version, prompt_version, status, feedback, consent_confirmed
    )
    VALUES (
        '30000000-0000-0000-0000-000000000021'::uuid,
        'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        '30000000-0000-0000-0000-000000000001'::uuid,
        '30000000-0000-0000-0000-000000000011'::uuid,
        repeat('a', 64),
        'gemini',
        'gemini-2.5-flash-lite',
        'llm-v2',
        'succeeded',
        '{"summary":"Consider edge cases"}'::jsonb,
        TRUE
    )
    $$,
    'service_role can insert llm_feedback matching analysis SHA-256 and explicit consent'
);

-- Atomic RPCs: commit mastery recalculation, sync recommendations, transition defer
SELECT is(
    (
        SELECT (public.rpc_commit_mastery_recalculation(
            'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::uuid,
            jsonb_build_array(
                jsonb_build_object(
                    'problem_id', p.id,
                    'concept_id', c.id,
                    'source_type', 'submission',
                    'source_id', '30000000-0000-0000-0000-000000000001',
                    'event_at', '2026-12-10T10:00:00Z',
                    'signal_kind', 'accepted_unreflected',
                    'weight', 0.35,
                    'payload', jsonb_build_object('provider', 'manual'),
                    'rule_version', 'mastery-0.1.0'
                )
            ),
            jsonb_build_array(
                jsonb_build_object(
                    'problem_id', p.id,
                    'status', 'Solved',
                    'first_attempted_at', '2026-12-10T10:00:00Z',
                    'last_attempted_at', '2026-12-10T10:00:00Z',
                    'mastered_at', NULL
                )
            ),
            jsonb_build_array(
                jsonb_build_object(
                    'concept_id', c.id,
                    'mastery_state', 'insufficient_evidence',
                    'confidence', 0.250,
                    'evidence_count', 1,
                    'verified_evidence_count', 0,
                    'unreflected_accepted_count', 1,
                    'distinct_problem_count', 1,
                    'last_assessed_at', '2026-12-10T10:00:00Z',
                    'rule_version', 'mastery-0.1.0',
                    'evidence_summary', jsonb_build_object('note', 'unreflected_only')
                )
            ),
            jsonb_build_array(
                jsonb_build_object(
                    'concept_id', c.id,
                    'previous_state', NULL,
                    'new_state', 'insufficient_evidence',
                    'reason', 'Initial accepted submission without reflection remains insufficient_evidence',
                    'evidence_refs', jsonb_build_array('submission:30000000-0000-0000-0000-000000000001'),
                    'rule_version', 'mastery-0.1.0',
                    'trigger_source_type', 'submission',
                    'trigger_source_id', '30000000-0000-0000-0000-000000000001'
                )
            )
        )->>'mastery_upserted')::integer
        FROM public.problems p
        JOIN public.concepts c ON c.key = 'arrays_hashing'
        WHERE p.slug = 'two-sum'
    ),
    1,
    'rpc_commit_mastery_recalculation atomically upserts ledger, status, mastery, and history under service_role'
);

SELECT is(
    (
        SELECT public.rpc_sync_recommendations(
            'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::uuid,
            ARRAY[]::uuid[],
            jsonb_build_array(
                jsonb_build_object(
                    'problem_id', p.id,
                    'concept_id', c.id,
                    'action_type', 'concept_revision',
                    'status', 'pending',
                    'priority_tier', 2,
                    'priority_score', 80.5,
                    'reason', 'Practice Arrays & Hashing',
                    'evidence_refs', jsonb_build_array('concept:arrays_hashing'),
                    'algorithm_due_at', '2026-12-10T10:00:00Z',
                    'scheduled_for_date', '2026-12-10',
                    'dedup_key', 'rec-a-1'
                )
            )
        )
        FROM public.problems p
        JOIN public.concepts c ON c.key = 'arrays_hashing'
        WHERE p.slug = 'group-anagrams'
    ),
    1,
    'rpc_sync_recommendations inserts User A recommendation under service_role'
);

SELECT is(
    (
        SELECT (r2.algorithm_due_at = '2026-12-10T10:00:00Z'::timestamptz AND r2.scheduled_for_date = '2026-12-14'::date AND r2.status = 'deferred')
        FROM public.recommendations r
        CROSS JOIN LATERAL public.rpc_transition_recommendation(
            'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::uuid,
            r.id,
            'defer',
            NULL,
            NULL,
            '2026-12-14'::date,
            NULL,
            'Travel day',
            NULL
        ) AS r2
        WHERE r.user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
          AND r.dedup_key = 'rec-a-1'
    ),
    TRUE,
    'rpc_transition_recommendation(defer) updates scheduled_for_date while preserving algorithm_due_at'
);

SELECT set_config(
    'trackwise.rec_a_id',
    (SELECT id::text FROM public.recommendations WHERE dedup_key = 'rec-a-1' LIMIT 1),
    true
);

-- Switch back to User A authenticated for SELECT & analytics checks
RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}';

SELECT is(
    (
        SELECT (public.rpc_get_analytics(30)->'problem_status_counts'->>'Solved')::integer
    ),
    1,
    'rpc_get_analytics returns User A problem status counts accurately'
);

SELECT throws_ok(
    $$
    DELETE FROM public.llm_feedback
    WHERE id = '30000000-0000-0000-0000-000000000021'::uuid
    $$,
    '42501',
    NULL,
    'Authenticated user cannot delete own quota-counted llm_feedback directly'
);

-- 3. User B isolation checks against User A Sprint 3 data
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}';

SELECT is_empty(
    $$ SELECT id FROM public.mastery_evidence_events WHERE user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' $$,
    'User B cannot read User A mastery_evidence_events'
);

SELECT is_empty(
    $$ SELECT id FROM public.concept_mastery WHERE user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' $$,
    'User B cannot read User A concept_mastery'
);

SELECT is_empty(
    $$ SELECT id FROM public.concept_mastery_history WHERE user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' $$,
    'User B cannot read User A concept_mastery_history'
);

SELECT is_empty(
    $$ SELECT id FROM public.recommendations WHERE user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' $$,
    'User B cannot read User A recommendations'
);

SELECT is_empty(
    $$ SELECT id FROM public.recommendation_outcomes WHERE user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' $$,
    'User B cannot read User A recommendation_outcomes'
);

SELECT is_empty(
    $$ SELECT id FROM public.llm_feedback WHERE user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' $$,
    'User B cannot read User A llm_feedback'
);

SELECT throws_ok(
    $$
    INSERT INTO public.practice_events (
        user_id, problem_id, submission_id, independence_status, confidence_score
    )
    SELECT
        'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        p.id,
        '30000000-0000-0000-0000-000000000001'::uuid,
        'independent',
        5
    FROM public.problems p
    WHERE p.slug = 'two-sum'
    $$,
    '42501',
    NULL,
    'User B cannot link User A submission_id inside User B practice_events'
);

-- Switch to service_role to verify cross-user ownership checks inside RPCs
RESET ROLE;
SET LOCAL ROLE service_role;

INSERT INTO public.practice_events (
    id, user_id, problem_id, independence_status, confidence_score
)
SELECT
    '30000000-0000-0000-0000-000000000099'::uuid,
    'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    id,
    'independent',
    5
FROM public.problems
WHERE slug = 'two-sum';

SELECT throws_ok(
    $$
    SELECT public.rpc_transition_recommendation(
        'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'::uuid,
        current_setting('trackwise.rec_a_id')::uuid,
        'start'
    )
    $$,
    'P0002',
    NULL,
    'rpc_transition_recommendation enforces p_user_id ownership even under service_role'
);

SELECT throws_ok(
    $$
    SELECT public.rpc_transition_recommendation(
        'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::uuid,
        current_setting('trackwise.rec_a_id')::uuid,
        'complete',
        NULL,
        '30000000-0000-0000-0000-000000000099'::uuid
    )
    $$,
    'P0002',
    NULL,
    'rpc_transition_recommendation rejects cross-user practice_event_id under service_role'
);

SELECT throws_ok(
    $$
    SELECT public.get_or_create_mentor_session(
        'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'::uuid,
        (SELECT id FROM public.problems WHERE slug = 'two-sum' LIMIT 1),
        '30000000-0000-0000-0000-000000000001'::uuid,
        FALSE
    )
    $$,
    'P0002',
    NULL,
    'get_or_create_mentor_session rejects cross-user submission_id under service_role'
);

RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}';

-- Verify rpc_get_analytics for User B does not include User A Solved problems
SELECT is(
    (
        SELECT (public.rpc_get_analytics(30)->'problem_status_counts'->>'Solved')::integer
    ),
    0,
    'rpc_get_analytics isolates User B from User A problem statuses'
);

-- 4. Anon role checks
RESET ROLE;
SET LOCAL ROLE anon;
SET LOCAL request.jwt.claims = '{}';

SELECT is_empty(
    $$ SELECT tag_slug FROM public.topic_tag_mappings $$,
    'Unauthenticated anon cannot read topic_tag_mappings'
);

SELECT is_empty(
    $$ SELECT id FROM public.llm_feedback $$,
    'Unauthenticated anon cannot read llm_feedback'
);

SELECT throws_ok(
    $$ SELECT public.rpc_get_analytics(30) $$,
    '42501',
    NULL,
    'Unauthenticated anon cannot execute rpc_get_analytics'
);

SELECT * FROM finish();
ROLLBACK;
