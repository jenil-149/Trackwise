BEGIN;

CREATE EXTENSION IF NOT EXISTS pgtap;

SELECT plan(20);

-- 1. Verify RLS is enabled on all Sprint 2 public tables
SELECT ok(
    (
        SELECT bool_and(c.relrowsecurity)
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relname IN (
              'mistake_patterns',
              'submission_analyses',
              'detected_mistakes',
              'feedback_labels'
          )
    ),
    'RLS is enabled on all Sprint 2 public tables'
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
        's2-rls-user-a@example.com',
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
        's2-rls-user-b@example.com',
        'not-used',
        NOW(),
        NOW(),
        NOW()
    );

-- 2. Authenticated User A can read canonical mistake_patterns, cannot mutate taxonomy,
-- and can create own submission_analyses, detected_mistakes, and feedback_labels.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}';

SELECT ok(
    (SELECT COUNT(*) >= 13 FROM public.mistake_patterns),
    'Authenticated users can read seeded mistake_patterns'
);

SELECT throws_ok(
    $$
    INSERT INTO public.mistake_patterns (code, label, category, description, default_severity)
    VALUES ('forged_pattern', 'Forged', 'correctness', 'Forged pattern', 'info')
    $$,
    '42501',
    NULL,
    'Authenticated users cannot insert into canonical mistake_patterns'
);

INSERT INTO public.submissions (
    id, user_id, problem_id, provider, external_submission_id, language, outcome, submitted_at
)
SELECT
    '10000000-0000-0000-0000-000000000001'::uuid,
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    id,
    'manual',
    's2-rls-sub-a-1',
    'cpp',
    'Wrong Answer',
    NOW()
FROM public.problems
WHERE slug = 'two-sum';

SELECT lives_ok(
    $$
    INSERT INTO public.submission_analyses (
        id,
        user_id,
        submission_id,
        problem_id,
        language,
        analyser_version,
        rule_set_version,
        code_sha256,
        code_bytes,
        line_count,
        parse_status,
        confidence
    )
    SELECT
        '20000000-0000-0000-0000-000000000001'::uuid,
        'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        '10000000-0000-0000-0000-000000000001'::uuid,
        id,
        'cpp',
        'cpp-ts-0.1.0',
        'rules-0.1.0',
        repeat('a', 64),
        128,
        12,
        'parsed',
        0.720
    FROM public.problems
    WHERE slug = 'two-sum'
    $$,
    'User A can insert own submission_analysis'
);

SELECT is(
    (
        SELECT COUNT(*)::integer
        FROM public.submission_analyses
        WHERE id = '20000000-0000-0000-0000-000000000001'::uuid
    ),
    1,
    'User A can read own submission_analysis'
);

SELECT lives_ok(
    $$
    INSERT INTO public.detected_mistakes (
        id,
        user_id,
        pattern_code,
        status,
        occurrence_count,
        distinct_submission_count,
        first_submission_id,
        latest_submission_id,
        latest_analysis_id,
        confidence
    )
    VALUES (
        '30000000-0000-0000-0000-000000000001'::uuid,
        'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'off_by_one',
        'observing',
        1,
        1,
        '10000000-0000-0000-0000-000000000001'::uuid,
        '10000000-0000-0000-0000-000000000001'::uuid,
        '20000000-0000-0000-0000-000000000001'::uuid,
        0.650
    )
    $$,
    'User A can insert own detected_mistake'
);

SELECT lives_ok(
    $$
    INSERT INTO public.feedback_labels (
        user_id, target_type, target_id, finding_key, label, consent_for_eval
    )
    VALUES (
        'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'analysis',
        '20000000-0000-0000-0000-000000000001'::uuid,
        '',
        'useful',
        FALSE
    )
    $$,
    'User A can insert own feedback_label'
);

-- 3. User B cannot read or tamper with User A's Sprint 2 records
SET LOCAL request.jwt.claims = '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}';

SELECT is_empty(
    $$ SELECT id FROM public.submission_analyses WHERE user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' $$,
    'User B cannot read User A submission_analyses'
);

SELECT is_empty(
    $$ SELECT id FROM public.detected_mistakes WHERE user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' $$,
    'User B cannot read User A detected_mistakes'
);

SELECT is_empty(
    $$ SELECT id FROM public.feedback_labels WHERE user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' $$,
    'User B cannot read User A feedback_labels'
);

SELECT throws_ok(
    $$
    INSERT INTO public.submission_analyses (
        user_id, submission_id, problem_id, language, analyser_version, rule_set_version,
        code_sha256, code_bytes, line_count, parse_status, confidence
    )
    SELECT
        'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        '10000000-0000-0000-0000-000000000001'::uuid,
        id,
        'cpp',
        'cpp-ts-0.1.0',
        'rules-0.1.0',
        repeat('b', 64),
        64,
        5,
        'parsed',
        0.500
    FROM public.problems
    WHERE slug = 'two-sum'
    $$,
    '42501',
    NULL,
    'User B cannot attach analysis to User A submission_id'
);

SELECT throws_ok(
    $$
    INSERT INTO public.detected_mistakes (
        user_id, pattern_code, status, first_submission_id, latest_submission_id,
        latest_analysis_id, confidence
    )
    VALUES (
        'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'off_by_one',
        'open',
        '10000000-0000-0000-0000-000000000001'::uuid,
        '10000000-0000-0000-0000-000000000001'::uuid,
        '20000000-0000-0000-0000-000000000001'::uuid,
        0.800
    )
    $$,
    '42501',
    NULL,
    'User B cannot insert detected_mistakes for User A'
);

SELECT throws_ok(
    $$
    INSERT INTO public.feedback_labels (
        user_id, target_type, target_id, label
    )
    VALUES (
        'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'analysis',
        '20000000-0000-0000-0000-000000000001'::uuid,
        'incorrect'
    )
    $$,
    '42501',
    NULL,
    'User B cannot insert feedback_labels for User A'
);

INSERT INTO public.submissions (
    id, user_id, problem_id, provider, external_submission_id, language, outcome, submitted_at
)
SELECT
    '10000000-0000-0000-0000-000000000002'::uuid,
    'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    id,
    'manual',
    's2-rls-sub-b-1',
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
    '20000000-0000-0000-0000-000000000002'::uuid,
    'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    '10000000-0000-0000-0000-000000000002'::uuid,
    id,
    'cpp',
    'cpp-ts-0.1.0',
    'rules-0.1.0',
    repeat('c', 64),
    64,
    5,
    'parsed',
    0.850
FROM public.problems
WHERE slug = 'two-sum';

SELECT throws_ok(
    $$
    UPDATE public.submission_analyses
    SET user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
    WHERE id = '20000000-0000-0000-0000-000000000002'::uuid
    $$,
    '42501',
    NULL,
    'User B cannot reassign own analysis user_id to User A'
);

-- 4. Unauthenticated (anon) cannot access Sprint 2 tables
SET LOCAL ROLE anon;
SET LOCAL request.jwt.claims = '{}';

SELECT is_empty(
    $$ SELECT code FROM public.mistake_patterns $$,
    'Unauthenticated anon cannot read mistake_patterns'
);

SELECT is_empty(
    $$ SELECT id FROM public.submission_analyses $$,
    'Unauthenticated anon cannot read submission_analyses'
);

SELECT is_empty(
    $$ SELECT id FROM public.detected_mistakes $$,
    'Unauthenticated anon cannot read detected_mistakes'
);

SELECT is_empty(
    $$ SELECT id FROM public.feedback_labels $$,
    'Unauthenticated anon cannot read feedback_labels'
);

SELECT throws_ok(
    $$
    INSERT INTO public.feedback_labels (user_id, target_type, target_id, label)
    VALUES (
        'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'analysis',
        '20000000-0000-0000-0000-000000000001'::uuid,
        'useful'
    )
    $$,
    '42501',
    NULL,
    'Unauthenticated anon cannot insert feedback_labels'
);

-- Verify User A analysis survived cross-user and anon attempts
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}';

SELECT is(
    (
        SELECT COUNT(*)::integer
        FROM public.submission_analyses
        WHERE user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
    ),
    1,
    'User A analysis remained intact after cross-user and anon attempts'
);

SELECT * FROM finish();
ROLLBACK;
