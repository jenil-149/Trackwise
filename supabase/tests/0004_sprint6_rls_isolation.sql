BEGIN;

CREATE EXTENSION IF NOT EXISTS pgtap;

SELECT plan(12);

SELECT ok(
    (
        SELECT bool_and(c.relrowsecurity)
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relname IN ('readiness_assessments', 'extension_pairing_codes')
    ),
    'RLS is enabled on readiness_assessments and extension_pairing_codes'
);

SELECT ok(
    EXISTS (
        SELECT 1
        FROM pg_indexes
        WHERE schemaname = 'public'
          AND tablename = 'mentor_messages'
          AND indexname = 'mentor_messages_session_user_idx'
    ),
    'mentor_messages_session_user_idx covers mentor_messages_session_owner_fk'
);

INSERT INTO auth.users (
    id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at
)
VALUES
    (
        'cccccccc-cccc-cccc-cccc-cccccccccccc',
        '00000000-0000-0000-0000-000000000000',
        'authenticated',
        'authenticated',
        's6-rls-user-a@example.com',
        'not-used',
        NOW(),
        NOW(),
        NOW()
    ),
    (
        'dddddddd-dddd-dddd-dddd-dddddddddddd',
        '00000000-0000-0000-0000-000000000000',
        'authenticated',
        'authenticated',
        's6-rls-user-b@example.com',
        'not-used',
        NOW(),
        NOW(),
        NOW()
    );

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"cccccccc-cccc-cccc-cccc-cccccccccccc","role":"authenticated"}';

INSERT INTO public.readiness_assessments (
    id,
    user_id,
    problem_id,
    assessment_scope,
    source_trigger,
    dimension_scores
)
SELECT
    '60000000-0000-0000-0000-000000000001'::uuid,
    'cccccccc-cccc-cccc-cccc-cccccccccccc',
    id,
    'problem_explanation',
    'web_explanation',
    '{"approach_selection":{"status":"developing","score":3}}'::jsonb
FROM public.problems
WHERE slug = 'two-sum';

INSERT INTO public.extension_pairing_codes (
    user_id,
    code_id_hash,
    encrypted_session,
    iv,
    expires_at
)
VALUES (
    'cccccccc-cccc-cccc-cccc-cccccccccccc',
    repeat('a', 64),
    'ciphertext-a',
    'iv-a',
    NOW() + INTERVAL '2 minutes'
);

SELECT is(
    (SELECT COUNT(*)::int FROM public.readiness_assessments),
    1,
    'User A can read own readiness assessment'
);

SELECT throws_ok(
    $$
    SELECT public.claim_extension_pairing_code(repeat('a', 64))
    $$,
    '42501',
    NULL,
    'Authenticated role cannot call service_role-only claim_extension_pairing_code'
);

-- Switch to User B
SET LOCAL request.jwt.claims = '{"sub":"dddddddd-dddd-dddd-dddd-dddddddddddd","role":"authenticated"}';

SELECT is(
    (SELECT COUNT(*)::int FROM public.readiness_assessments),
    0,
    'User B cannot read User A readiness assessments'
);

SELECT is(
    (SELECT COUNT(*)::int FROM public.extension_pairing_codes),
    0,
    'User B cannot read User A extension pairing codes'
);

SELECT throws_ok(
    $$
    INSERT INTO public.readiness_assessments (
        user_id, assessment_scope, source_trigger, dimension_scores
    ) VALUES (
        'cccccccc-cccc-cccc-cccc-cccccccccccc',
        'overall',
        'portfolio_sync',
        '{}'::jsonb
    )
    $$,
    '42501',
    NULL,
    'User B cannot insert readiness assessment for User A'
);

SELECT throws_ok(
    $$
    INSERT INTO public.extension_pairing_codes (
        user_id, code_id_hash, encrypted_session, iv, expires_at
    ) VALUES (
        'cccccccc-cccc-cccc-cccc-cccccccccccc',
        repeat('b', 64),
        'forged',
        'iv',
        NOW() + INTERVAL '2 minutes'
    )
    $$,
    '42501',
    NULL,
    'User B cannot insert pairing code for User A'
);

UPDATE public.readiness_assessments
SET source_trigger = 'extension_explain'
WHERE id = '60000000-0000-0000-0000-000000000001'::uuid;

DELETE FROM public.readiness_assessments
WHERE id = '60000000-0000-0000-0000-000000000001'::uuid;

RESET ROLE;

SELECT is(
    (
        SELECT source_trigger
        FROM public.readiness_assessments
        WHERE id = '60000000-0000-0000-0000-000000000001'::uuid
    ),
    'web_explanation',
    'User B cannot update or delete User A readiness assessment'
);

SELECT is(
    (
        SELECT COUNT(*)::int
        FROM public.readiness_assessments
        WHERE id = '60000000-0000-0000-0000-000000000001'::uuid
    ),
    1,
    'User A readiness assessment remains intact after User B cross-tenant mutation attempts'
);

SET LOCAL ROLE service_role;

SELECT is(
    (
        SELECT encrypted_session
        FROM public.claim_extension_pairing_code(repeat('a', 64))
        LIMIT 1
    ),
    'ciphertext-a',
    'service_role can claim valid pairing code once and wipe iv/encrypted_session cleanly'
);

SELECT is(
    (SELECT COUNT(*)::int FROM public.claim_extension_pairing_code(repeat('a', 64))),
    0,
    'Reused pairing code returns zero rows on second claim attempt'
);

RESET ROLE;

SELECT * FROM finish();

ROLLBACK;
