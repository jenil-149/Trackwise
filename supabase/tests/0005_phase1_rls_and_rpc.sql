BEGIN;

CREATE EXTENSION IF NOT EXISTS pgtap;

SELECT plan(32);

-- Seed two isolated users
INSERT INTO auth.users (
    id, instance_id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at
)
VALUES
    (
        'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee',
        '00000000-0000-0000-0000-000000000000',
        'authenticated', 'authenticated',
        'p1-user-a@example.com', 'not-used', NOW(), NOW(), NOW()
    ),
    (
        'ffffffff-ffff-ffff-ffff-ffffffffffff',
        '00000000-0000-0000-0000-000000000000',
        'authenticated', 'authenticated',
        'p1-user-b@example.com', 'not-used', NOW(), NOW(), NOW()
    );

-- 1. RLS enabled on 0007/0009/0011 tables
SELECT ok(
    (
        SELECT bool_and(c.relrowsecurity)
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relname IN ('knowledge_chunks', 'mentor_sessions', 'mentor_messages')
    ),
    'RLS is enabled on knowledge_chunks, mentor_sessions, and mentor_messages'
);

-- 2. Zero SECURITY DEFINER functions in public
SELECT is(
    (
        SELECT COUNT(*)::int
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.prosecdef = TRUE
    ),
    0,
    'No SECURITY DEFINER functions exist in public schema'
);

-- 3. Seed curated + private chunks and mentor hint/chat sessions via service_role
SET LOCAL ROLE service_role;

SELECT lives_ok(
    $$
    SELECT public.upsert_curated_knowledge_chunks(
        jsonb_build_array(
            jsonb_build_object(
                'source_type', 'dsa_curated',
                'source_id', 'p1-curated-1',
                'category', 'arrays_hashing',
                'title', 'Phase 1 Curated Hash Lookup',
                'content', 'Hash map complements resolve pair-sum lookup in expected linear time.',
                'content_hash', repeat('c', 64),
                'embedding', ('[' || '1,' || repeat('0,', 766) || '0]'),
                'embedding_model', 'gemini-embedding-001',
                'embedding_version', 'emb-v1',
                'metadata', '{"concept_keys":["arrays_hashing"]}'::jsonb
            )
        )
    )
    $$,
    'service_role can upsert verified curated knowledge chunk'
);

INSERT INTO public.knowledge_chunks (
    id, user_id, source_type, source_id, category, title, content, content_hash,
    embedding, embedding_model, embedding_version, is_verified
)
VALUES (
    '70000000-0000-0000-0000-000000000001'::uuid,
    'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'::uuid,
    'verified_finding',
    'p1-finding-a',
    'arrays_hashing',
    'User A Private Finding',
    'User A private off-by-one finding for isolation verification.',
    repeat('d', 64),
    ('[' || '1,' || repeat('0,', 766) || '0]')::vector(768),
    'gemini-embedding-001',
    'emb-v1',
    TRUE
);

SELECT set_config(
    'trackwise.p1_hint_sess',
    (
        SELECT id::text
        FROM public.get_or_create_mentor_session(
            'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'::uuid,
            (SELECT id FROM public.problems WHERE slug = 'two-sum' LIMIT 1),
            NULL,
            FALSE
        )
        LIMIT 1
    ),
    true
);

SELECT is(
    (
        SELECT (
            public.append_mentor_turn(
                'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'::uuid,
                current_setting('trackwise.p1_hint_sess')::uuid,
                1,
                TRUE,
                'Need a hint',
                '{"hint":"Consider seen values"}'::jsonb,
                ARRAY[]::uuid[],
                '70000000-0000-0000-0000-000000000010'::uuid,
                'gemini-2.5-flash-lite',
                'mentor-v3',
                50
            )->'mentor_message'->>'hint_level'
        )::int
    ),
    1,
    'service_role append_mentor_turn starts first hint at level 1'
);

SELECT is(
    (
        SELECT (
            public.append_mentor_turn(
                'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'::uuid,
                current_setting('trackwise.p1_hint_sess')::uuid,
                1,
                TRUE,
                'Need a hint',
                '{"hint":"Consider seen values"}'::jsonb,
                ARRAY[]::uuid[],
                '70000000-0000-0000-0000-000000000010'::uuid,
                'gemini-2.5-flash-lite',
                'mentor-v3',
                50
            )->>'idempotent_replay'
        )::boolean
    ),
    TRUE,
    'service_role append_mentor_turn replays idempotent key without duplicating'
);

INSERT INTO public.mentor_sessions (
    id, user_id, problem_id, session_type, title, current_hint_level, status
)
VALUES (
    '70000000-0000-0000-0000-000000000020'::uuid,
    'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'::uuid,
    NULL,
    'chat',
    'Phase 1 Chat Thread',
    1,
    'active'
);

SELECT is(
    (
        SELECT (
            public.append_mentor_chat_turn(
                'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'::uuid,
                '70000000-0000-0000-0000-000000000020'::uuid,
                'How does sliding window work?',
                '{"answer":"Maintain window invariants."}'::jsonb,
                ARRAY[]::uuid[],
                '70000000-0000-0000-0000-000000000021'::uuid,
                'gemini-2.5-flash-lite',
                'rag-qa-v2',
                42
            )->>'idempotent_replay'
        )::boolean
    ),
    FALSE,
    'service_role append_mentor_chat_turn persists chat turn cleanly with NULL problem_id/hint_level'
);

SELECT throws_ok(
    $$
    SELECT public.append_mentor_chat_turn(
        'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid,
        '70000000-0000-0000-0000-000000000020'::uuid,
        'Hijack attempt',
        '{}'::jsonb
    )
    $$,
    NULL,
    'Chat session not found',
    'append_mentor_chat_turn enforces p_user_id ownership even under service_role'
);

-- 4. User A authenticated: SELECT works, direct writes & service_role RPCs blocked
RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee","role":"authenticated"}';

SELECT is(
    (SELECT COUNT(*)::int FROM public.mentor_sessions),
    2,
    'User A can SELECT own hint and chat mentor_sessions'
);

SELECT is(
    (SELECT COUNT(*)::int FROM public.mentor_messages),
    4,
    'User A can SELECT own mentor_messages across hint and chat sessions'
);

SELECT ok(
    (
        SELECT COUNT(*) >= 1 AND bool_and(user_id IS NULL OR user_id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'::uuid)
        FROM public.hybrid_search_knowledge_chunks('hash map', NULL, NULL, NULL, 'gemini-embedding-001', 'emb-v1', 8, 60)
    ),
    'hybrid_search_knowledge_chunks returns curated or User A chunks only'
);

SELECT throws_ok(
    $$
    UPDATE public.mentor_sessions
    SET current_hint_level = 5
    WHERE id = current_setting('trackwise.p1_hint_sess')::uuid
    $$,
    '42501',
    NULL,
    'Authenticated user cannot PATCH mentor_sessions.current_hint_level directly'
);

SELECT throws_ok(
    $$
    DELETE FROM public.mentor_messages
    WHERE session_id = '70000000-0000-0000-0000-000000000020'::uuid
    $$,
    '42501',
    NULL,
    'Authenticated user cannot DELETE quota-counted mentor_messages directly'
);

SELECT throws_ok(
    $$
    INSERT INTO public.mentor_messages (session_id, user_id, role, hint_level)
    VALUES ('70000000-0000-0000-0000-000000000020'::uuid, 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'::uuid, 'mentor', 1)
    $$,
    '42501',
    NULL,
    'Authenticated user cannot INSERT forged mentor_messages directly'
);

SELECT throws_ok(
    $$
    INSERT INTO public.recommendations (user_id, action_type, priority_tier, reason, scheduled_for_date, dedup_key)
    VALUES ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'::uuid, 'concept_revision', 1, 'forged', CURRENT_DATE, 'forged-1')
    $$,
    '42501',
    NULL,
    'Authenticated user cannot INSERT recommendations directly'
);

SELECT throws_ok(
    $$
    INSERT INTO public.concept_mastery (user_id, concept_id, mastery_state, rule_version)
    SELECT 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'::uuid, id, 'strong', 'forged'
    FROM public.concepts WHERE key = 'arrays_hashing'
    $$,
    '42501',
    NULL,
    'Authenticated user cannot INSERT forged concept_mastery directly'
);

SELECT throws_ok(
    $$
    INSERT INTO public.mastery_evidence_events (
        user_id, problem_id, source_type, source_id, event_at, signal_kind, rule_version
    )
    SELECT 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'::uuid, id, 'submission', gen_random_uuid(), NOW(), 'forged', 'forged'
    FROM public.problems WHERE slug = 'two-sum'
    $$,
    '42501',
    NULL,
    'Authenticated user cannot INSERT forged mastery_evidence_events directly'
);

SELECT throws_ok(
    $$
    INSERT INTO public.concept_mastery_history (
        user_id, concept_mastery_id, concept_id, new_state, reason, rule_version
    )
    VALUES (
        'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'::uuid, gen_random_uuid(), gen_random_uuid(), 'strong', 'forged', 'forged'
    )
    $$,
    '42501',
    NULL,
    'Authenticated user cannot INSERT forged concept_mastery_history directly'
);

SELECT throws_ok(
    $$
    INSERT INTO public.recommendation_outcomes (
        user_id, recommendation_id, outcome_status
    )
    VALUES ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'::uuid, gen_random_uuid(), 'completed')
    $$,
    '42501',
    NULL,
    'Authenticated user cannot INSERT forged recommendation_outcomes directly'
);

SELECT throws_ok(
    $$
    SELECT public.append_mentor_turn(
        'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'::uuid,
        current_setting('trackwise.p1_hint_sess')::uuid,
        1, TRUE
    )
    $$,
    '42501',
    NULL,
    'Authenticated user cannot execute service_role-only append_mentor_turn'
);

SELECT throws_ok(
    $$
    SELECT public.append_mentor_chat_turn(
        'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'::uuid,
        '70000000-0000-0000-0000-000000000020'::uuid,
        'Blocked'
    )
    $$,
    '42501',
    NULL,
    'Authenticated user cannot execute service_role-only append_mentor_chat_turn'
);

SELECT throws_ok(
    $$
    SELECT public.get_or_create_mentor_session(
        'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'::uuid,
        (SELECT id FROM public.problems WHERE slug = 'two-sum' LIMIT 1),
        NULL, FALSE
    )
    $$,
    '42501',
    NULL,
    'Authenticated user cannot execute service_role-only get_or_create_mentor_session'
);

SELECT throws_ok(
    $$
    SELECT public.rpc_sync_recommendations(
        'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'::uuid, ARRAY[]::uuid[], '[]'::jsonb
    )
    $$,
    '42501',
    NULL,
    'Authenticated user cannot execute service_role-only rpc_sync_recommendations'
);

SELECT throws_ok(
    $$
    SELECT public.rpc_transition_recommendation(
        'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'::uuid, gen_random_uuid(), 'start'
    )
    $$,
    '42501',
    NULL,
    'Authenticated user cannot execute service_role-only rpc_transition_recommendation'
);

-- 5. User B cross-tenant isolation
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"ffffffff-ffff-ffff-ffff-ffffffffffff","role":"authenticated"}';

SELECT is_empty(
    $$ SELECT id FROM public.knowledge_chunks WHERE user_id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'::uuid $$,
    'User B cannot read User A private knowledge_chunks'
);

SELECT is_empty(
    $$ SELECT id FROM public.hybrid_search_knowledge_chunks('User A private off-by-one', NULL, NULL, ARRAY['verified_finding'], 'gemini-embedding-001', 'emb-v1', 8, 60) $$,
    'hybrid_search_knowledge_chunks never leaks User A private chunks to User B'
);

SELECT is_empty(
    $$ SELECT id FROM public.mentor_sessions WHERE user_id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'::uuid $$,
    'User B cannot read User A mentor_sessions'
);

SELECT is_empty(
    $$ SELECT id FROM public.mentor_messages WHERE user_id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'::uuid $$,
    'User B cannot read User A mentor_messages'
);

-- 6. Anon role checks (covering 0004/0007/0009/0011/0013/0014)
RESET ROLE;
SET LOCAL ROLE anon;
SET LOCAL request.jwt.claims = '{}';

SELECT is_empty(
    $$ SELECT id FROM public.readiness_assessments $$,
    'Unauthenticated anon cannot read readiness_assessments'
);

SELECT is_empty(
    $$ SELECT id FROM public.extension_pairing_codes $$,
    'Unauthenticated anon cannot read extension_pairing_codes'
);

SELECT throws_ok(
    $$ SELECT public.claim_extension_pairing_code(repeat('a', 64)) $$,
    '42501',
    NULL,
    'Unauthenticated anon cannot execute claim_extension_pairing_code'
);

SELECT throws_ok(
    $$ SELECT public.upsert_user_knowledge_chunks('[]'::jsonb) $$,
    '42501',
    NULL,
    'Unauthenticated anon cannot execute upsert_user_knowledge_chunks'
);

SELECT throws_ok(
    $$ SELECT public.hybrid_search_knowledge_chunks('hash map', NULL, NULL, NULL, 'gemini-embedding-001', 'emb-v1', 8, 60) $$,
    '42501',
    NULL,
    'Unauthenticated anon cannot execute hybrid_search_knowledge_chunks'
);

SELECT * FROM finish();
ROLLBACK;
