BEGIN;

CREATE EXTENSION IF NOT EXISTS pgtap;

SELECT plan(25);

-- 1. Verify RLS is enabled on all exposed public tables
SELECT ok(
    (
        SELECT bool_and(c.relrowsecurity)
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relname IN (
              'profiles',
              'concepts',
              'problems',
              'problem_concepts',
              'user_problem_status',
              'submissions',
              'practice_events',
              'sync_state'
          )
    ),
    'RLS is enabled on all public tables'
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
        '11111111-1111-1111-1111-111111111111',
        '00000000-0000-0000-0000-000000000000',
        'authenticated',
        'authenticated',
        'rls-user-a@example.com',
        'not-used',
        NOW(),
        NOW(),
        NOW()
    ),
    (
        '22222222-2222-2222-2222-222222222222',
        '00000000-0000-0000-0000-000000000000',
        'authenticated',
        'authenticated',
        'rls-user-b@example.com',
        'not-used',
        NOW(),
        NOW(),
        NOW()
    );

-- 2. User A can create and read/update their own private records and read seeded problems
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';

SELECT lives_ok(
    $$
    INSERT INTO public.profiles (user_id, display_name, timezone)
    VALUES ('11111111-1111-1111-1111-111111111111', 'Alice', 'UTC')
    $$,
    'User A can insert own profile'
);

SELECT is(
    (SELECT display_name FROM public.profiles WHERE user_id = '11111111-1111-1111-1111-111111111111'),
    'Alice',
    'User A can read own profile'
);

SELECT lives_ok(
    $$
    UPDATE public.profiles
    SET display_name = 'Alice Updated'
    WHERE user_id = '11111111-1111-1111-1111-111111111111'
    $$,
    'User A can update own profile'
);

SELECT lives_ok(
    $$
    INSERT INTO public.user_problem_status (user_id, problem_id, status)
    SELECT '11111111-1111-1111-1111-111111111111', id, 'Solved'
    FROM public.problems
    WHERE slug = 'two-sum'
    $$,
    'User A can insert own user_problem_status'
);

SELECT lives_ok(
    $$
    INSERT INTO public.submissions (
        user_id, problem_id, provider, external_submission_id, language, outcome, submitted_at
    )
    SELECT
        '11111111-1111-1111-1111-111111111111',
        id,
        'manual',
        'rls-sub-a-1',
        'cpp',
        'Accepted',
        NOW()
    FROM public.problems
    WHERE slug = 'two-sum'
    $$,
    'User A can insert own submission'
);

SELECT is(
    (SELECT COUNT(*)::integer FROM public.submissions WHERE external_submission_id = 'rls-sub-a-1'),
    1,
    'User A can read own submission'
);

SELECT lives_ok(
    $$
    INSERT INTO public.practice_events (
        user_id, problem_id, independence_status, confidence_score
    )
    SELECT '11111111-1111-1111-1111-111111111111', id, 'independent', 4
    FROM public.problems
    WHERE slug = 'two-sum'
    $$,
    'User A can insert own practice_events'
);

SELECT lives_ok(
    $$
    INSERT INTO public.sync_state (user_id, provider, cursor, status)
    VALUES ('11111111-1111-1111-1111-111111111111', 'leetcode_public', 'cur-a', 'succeeded')
    $$,
    'User A can insert own sync_state'
);

SELECT ok(
    (SELECT COUNT(*) >= 12 FROM public.problems),
    'Authenticated User A can read seeded problems'
);

SELECT throws_ok(
    $$
    INSERT INTO public.problems (provider, external_id, slug, title, difficulty)
    VALUES ('manual', 'forged-prob', 'forged-prob', 'Forged', 'Easy')
    $$,
    '42501',
    NULL,
    'Authenticated users cannot insert into canonical problems table'
);

-- 3. User B cannot read, insert for User A, update, reassign, or delete User A records
SET LOCAL request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}';

SELECT is_empty(
    $$ SELECT user_id FROM public.profiles WHERE user_id = '11111111-1111-1111-1111-111111111111' $$,
    'User B cannot read User A profile'
);

SELECT is_empty(
    $$ SELECT id FROM public.submissions WHERE user_id = '11111111-1111-1111-1111-111111111111' $$,
    'User B cannot read User A submissions'
);

SELECT is_empty(
    $$ SELECT problem_id FROM public.user_problem_status WHERE user_id = '11111111-1111-1111-1111-111111111111' $$,
    'User B cannot read User A user_problem_status'
);

SELECT is_empty(
    $$ SELECT id FROM public.practice_events WHERE user_id = '11111111-1111-1111-1111-111111111111' $$,
    'User B cannot read User A practice_events'
);

SELECT is_empty(
    $$ SELECT id FROM public.sync_state WHERE user_id = '11111111-1111-1111-1111-111111111111' $$,
    'User B cannot read User A sync_state'
);

SELECT throws_ok(
    $$
    INSERT INTO public.profiles (user_id, display_name)
    VALUES ('11111111-1111-1111-1111-111111111111', 'Spoofed')
    $$,
    '42501',
    NULL,
    'User B cannot insert profile for User A'
);

SELECT throws_ok(
    $$
    INSERT INTO public.submissions (
        user_id, problem_id, provider, external_submission_id, language, outcome, submitted_at
    )
    SELECT
        '11111111-1111-1111-1111-111111111111',
        id,
        'manual',
        'rls-spoof-sub',
        'cpp',
        'Accepted',
        NOW()
    FROM public.problems
    WHERE slug = 'two-sum'
    $$,
    '42501',
    NULL,
    'User B cannot insert submission for User A'
);

-- User B creates own profile, then cannot reassign user_id to User A (WITH CHECK enforcement)
INSERT INTO public.profiles (user_id, display_name)
VALUES ('22222222-2222-2222-2222-222222222222', 'Bob');

SELECT throws_ok(
    $$
    UPDATE public.profiles
    SET user_id = '11111111-1111-1111-1111-111111111111'
    WHERE user_id = '22222222-2222-2222-2222-222222222222'
    $$,
    '42501',
    NULL,
    'User B cannot reassign own profile user_id to User A'
);

-- User B attempt to update/delete User A rows affects zero rows
UPDATE public.profiles
SET display_name = 'Hacked'
WHERE user_id = '11111111-1111-1111-1111-111111111111';

DELETE FROM public.submissions
WHERE user_id = '11111111-1111-1111-1111-111111111111';

-- 4. Unauthenticated (anon) cannot access or mutate protected tables
SET LOCAL ROLE anon;
SET LOCAL request.jwt.claims = '{}';

SELECT is_empty(
    $$ SELECT user_id FROM public.profiles $$,
    'Unauthenticated anon cannot read profiles'
);

SELECT is_empty(
    $$ SELECT id FROM public.submissions $$,
    'Unauthenticated anon cannot read submissions'
);

SELECT is_empty(
    $$ SELECT id FROM public.practice_events $$,
    'Unauthenticated anon cannot read practice_events'
);

SELECT is_empty(
    $$ SELECT id FROM public.problems $$,
    'Unauthenticated anon cannot read problems'
);

SELECT throws_ok(
    $$
    INSERT INTO public.profiles (user_id, display_name)
    VALUES ('11111111-1111-1111-1111-111111111111', 'Anon')
    $$,
    '42501',
    NULL,
    'Unauthenticated anon cannot insert into profiles'
);

-- Verify User A records remained intact after User B and anon attempts
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';

SELECT is(
    (SELECT display_name FROM public.profiles WHERE user_id = '11111111-1111-1111-1111-111111111111'),
    'Alice Updated',
    'User A profile remained intact after cross-user and anon attempts'
);

SELECT * FROM finish();
ROLLBACK;
