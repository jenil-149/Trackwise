"""Opt-in live Supabase Cloud verification suite for Sprint 5 (0009_mentor_sessions.sql).

Two isolation tiers:
1. `TRACKWISE_RUN_CLOUD_READONLY_TESTS=1`: Zero writes; validates schema, curated RPC
   retrieval, and anonymous denial against existing public curated rows.
2. `TRACKWISE_RUN_CLOUD_DB_TESTS=1`: Ephemeral synthetic users (`auth.admin`) created and
   always deleted in `finally`, testing live RLS, cross-user isolation, hybrid RRF,
   atomic concurrent hint progression, idempotency replay, and quota counting.
"""

from __future__ import annotations

import asyncio
import os
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import httpx
import pytest
from fastapi import HTTPException

from app.auth import AuthenticatedUser
from app.config import Settings, is_configured
from app.schemas import MentorSessionStatus
from app.storage import SupabaseStore


def _load_cloud_settings() -> Settings:
    settings = Settings()
    if not (
        is_configured(settings.supabase_url) and is_configured(settings.supabase_publishable_key)
    ):
        pytest.skip("Supabase Cloud URL/publishable key not configured.")
    return settings


async def _create_ephemeral_user(
    client: httpx.AsyncClient,
    *,
    api_url: str,
    publishable_key: str,
    service_role_key: str,
    email: str,
    password: str,
) -> AuthenticatedUser:
    create_resp = await client.post(
        f"{api_url}/auth/v1/admin/users",
        headers={
            "apikey": service_role_key,
            "Authorization": f"Bearer {service_role_key}",
            "Content-Type": "application/json",
        },
        json={"email": email, "password": password, "email_confirm": True},
    )
    assert create_resp.status_code in {200, 201}, (
        f"Admin user create failed ({create_resp.status_code})"
    )
    uid = UUID(create_resp.json()["id"])

    login_resp = await client.post(
        f"{api_url}/auth/v1/token",
        params={"grant_type": "password"},
        headers={"apikey": publishable_key, "Content-Type": "application/json"},
        json={"email": email, "password": password},
    )
    assert login_resp.status_code == 200, f"Test user login failed ({login_resp.status_code})"
    return AuthenticatedUser(
        user_id=uid,
        access_token=login_resp.json()["access_token"],
        email=email,
    )


async def _delete_ephemeral_user(
    client: httpx.AsyncClient,
    *,
    api_url: str,
    service_role_key: str,
    user_id: UUID,
) -> None:
    await client.delete(
        f"{api_url}/auth/v1/admin/users/{user_id}",
        headers={
            "apikey": service_role_key,
            "Authorization": f"Bearer {service_role_key}",
        },
    )


@pytest.mark.asyncio
async def test_cloud_sprint5_readonly_checks() -> None:
    """Zero-mutation cloud checks: anon denial + verified curated hybrid_search_knowledge_chunks."""
    if os.environ.get("TRACKWISE_RUN_CLOUD_READONLY_TESTS") != "1" and (
        os.environ.get("TRACKWISE_RUN_CLOUD_DB_TESTS") != "1"
    ):
        pytest.skip(
            "Set TRACKWISE_RUN_CLOUD_READONLY_TESTS=1 after pushing 0009_mentor_sessions.sql "
            "to run read-only cloud verification."
        )

    settings = _load_cloud_settings()
    base_url = settings.supabase_url.rstrip("/")
    pub_key = settings.supabase_publishable_key
    anon_headers = {
        "apikey": pub_key,
        "Authorization": f"Bearer {pub_key}",
        "Content-Type": "application/json",
    }

    async with httpx.AsyncClient(timeout=15.0) as client:
        # 1. Anonymous REST access cannot read mentor_sessions or mentor_messages
        sess_resp = await client.get(f"{base_url}/rest/v1/mentor_sessions", headers=anon_headers)
        assert sess_resp.status_code in {401, 403} or sess_resp.json() == []

        msg_resp = await client.get(f"{base_url}/rest/v1/mentor_messages", headers=anon_headers)
        assert msg_resp.status_code in {401, 403} or msg_resp.json() == []

        # 2. Sparse-only RPC returns only verified public curated chunks (never private rows)
        rpc_resp = await client.post(
            f"{base_url}/rest/v1/rpc/hybrid_search_knowledge_chunks",
            headers=anon_headers,
            json={
                "p_query_text": "sliding OR window OR complement OR hash",
                "p_query_embedding": None,
                "p_match_count": 5,
            },
        )
        assert rpc_resp.status_code == 200, f"RPC failed ({rpc_resp.status_code})"
        rows = rpc_resp.json()
        assert isinstance(rows, list)
        assert all(row.get("user_id") is None and row.get("is_verified") is True for row in rows)


@pytest.mark.asyncio
async def test_cloud_sprint5_live_rls_concurrency_and_idempotency() -> None:
    """Full live cloud verification using ephemeral synthetic users deleted in finally."""
    if os.environ.get("TRACKWISE_RUN_CLOUD_DB_TESTS") != "1":
        pytest.skip(
            "Set TRACKWISE_RUN_CLOUD_DB_TESTS=1 after pushing 0009_mentor_sessions.sql "
            "to run full live cloud RLS, hybrid search, concurrency & idempotency tests."
        )

    settings = _load_cloud_settings()
    if not is_configured(settings.supabase_service_role_key):
        pytest.skip("SUPABASE_SERVICE_ROLE_KEY required to create/clean ephemeral test users.")

    api_url = settings.supabase_url.rstrip("/")
    pub_key = settings.supabase_publishable_key
    srv_key = settings.supabase_service_role_key
    store = SupabaseStore(settings)

    run_id = uuid4().hex[:8]
    user_a: AuthenticatedUser | None = None
    user_b: AuthenticatedUser | None = None

    async with httpx.AsyncClient(timeout=20.0) as client:
        try:
            user_a = await _create_ephemeral_user(
                client,
                api_url=api_url,
                publishable_key=pub_key,
                service_role_key=srv_key,
                email=f"cloud-s5-a-{run_id}@example.com",
                password="Trackwise-Cloud-Test-123!",
            )
            user_b = await _create_ephemeral_user(
                client,
                api_url=api_url,
                publishable_key=pub_key,
                service_role_key=srv_key,
                email=f"cloud-s5-b-{run_id}@example.com",
                password="Trackwise-Cloud-Test-123!",
            )

            await store.get_or_create_profile(user_a)
            await store.get_or_create_profile(user_b)

            # Pick an existing seeded problem without creating production catalog pollution
            problems, _ = await store.list_problems(
                user_a,
                query=None,
                difficulty=None,
                concept_key=None,
                limit=1,
                offset=0,
            )
            assert problems, "Expected at least 1 seeded problem in problems table."
            problem_id = problems[0].id

            # 1. Insert private knowledge chunk for User A -> User B MUST NOT retrieve it
            unit_vec = [1.0] + [0.0] * 767
            unique_token = f"ephemeral_rls_token_{run_id}"
            await store.upsert_user_knowledge_chunks(
                user_a,
                [
                    {
                        "source_type": "verified_finding",
                        "source_id": f"cloud-test:{run_id}",
                        "category": "arrays_hashing",
                        "title": f"User A Private Note {run_id}",
                        "content": f"Observed {unique_token} loop boundary test note.",
                        "content_hash": uuid4().hex * 2,
                        "embedding": unit_vec,
                        "metadata": {"concept_keys": ["arrays_hashing"]},
                        "embedding_model": "gemini-embedding-001",
                        "embedding_version": "emb-v1",
                        "is_verified": True,
                    }
                ],
            )

            res_a = await store.hybrid_search_knowledge_chunks(
                user_a,
                query_text=unique_token,
                query_embedding=unit_vec,
                match_count=8,
            )
            assert any(unique_token in c.content for c in res_a)

            res_b = await store.hybrid_search_knowledge_chunks(
                user_b,
                query_text=unique_token,
                query_embedding=unit_vec,
                match_count=8,
            )
            assert all(unique_token not in c.content for c in res_b)
            assert all(c.user_id in {None, user_b.user_id} for c in res_b)

            # 2. Session creation, progression, clarify, concurrency & idempotency
            sess = await store.get_or_create_mentor_session(user_a, problem_id=problem_id)
            assert sess.current_hint_level == 1

            # Turn 1 must stay Level 1
            idem_1 = uuid4()
            t1 = await store.append_mentor_turn(
                user_a,
                session_id=sess.id,
                expected_hint_level=1,
                advance_level=True,
                question_preview="Turn 1 question",
                response_payload={"summary": "L1", "hint": "Conceptual nudge"},
                cited_chunk_ids=[],
                idempotency_key=idem_1,
                model_version="gemini-2.5-flash-lite",
                prompt_version="mentor-v1",
                latency_ms=40,
            )
            assert t1.session.current_hint_level == 1

            # Replay same idempotency_key -> idempotent_replay=True
            t1_replay = await store.append_mentor_turn(
                user_a,
                session_id=sess.id,
                expected_hint_level=1,
                advance_level=True,
                question_preview="Turn 1 replay",
                response_payload={"summary": "ignored"},
                cited_chunk_ids=[],
                idempotency_key=idem_1,
                model_version="gemini-2.5-flash-lite",
                prompt_version="mentor-v1",
                latency_ms=40,
            )
            assert t1_replay.idempotent_replay is True
            assert t1_replay.mentor_message.id == t1.mentor_message.id

            # Concurrent race on expected_hint_level=1 -> exactly 1 succeeds (L2), 1 raises 409
            r_race_1, r_race_2 = await asyncio.gather(
                store.append_mentor_turn(
                    user_a,
                    session_id=sess.id,
                    expected_hint_level=1,
                    advance_level=True,
                    question_preview="Race A",
                    response_payload={"summary": "L2", "hint": "Advance"},
                    cited_chunk_ids=[],
                    idempotency_key=uuid4(),
                    model_version="gemini-2.5-flash-lite",
                    prompt_version="mentor-v1",
                    latency_ms=35,
                ),
                store.append_mentor_turn(
                    user_a,
                    session_id=sess.id,
                    expected_hint_level=1,
                    advance_level=True,
                    question_preview="Race B",
                    response_payload={"summary": "L2", "hint": "Advance"},
                    cited_chunk_ids=[],
                    idempotency_key=uuid4(),
                    model_version="deterministic-fallback",
                    prompt_version="mentor-v1",
                    latency_ms=15,
                ),
                return_exceptions=True,
            )
            ok_results = [r for r in (r_race_1, r_race_2) if not isinstance(r, BaseException)]
            err_results = [r for r in (r_race_1, r_race_2) if isinstance(r, HTTPException)]
            assert len(ok_results) == 1
            assert len(err_results) == 1
            assert err_results[0].status_code == 409
            assert ok_results[0].session.current_hint_level == 2

            # 3. Cross-user isolation on mentor_sessions and direct PostgREST message insert hijack
            assert await store.get_mentor_session(user_b, sess.id) is None
            hijack_resp = await client.post(
                f"{api_url}/rest/v1/mentor_messages",
                headers={
                    "apikey": pub_key,
                    "Authorization": f"Bearer {user_b.access_token}",
                    "Content-Type": "application/json",
                },
                json={
                    "session_id": str(sess.id),
                    "user_id": str(user_b.user_id),
                    "role": "user",
                    "hint_level": 1,
                    "question_preview": "Cross-user hijack",
                },
            )
            assert hijack_resp.status_code in {401, 403, 404, 409}

            # 4. Quota count excludes deterministic-fallback and counts actual turns
            since = datetime.now(UTC) - timedelta(days=1)
            quota_count = await store.count_user_mentor_calls_since(user_a, since)
            expected_non_fallback = (
                2 if ok_results[0].mentor_message.model_version != "deterministic-fallback" else 1
            )
            assert quota_count == expected_non_fallback

            closed = await store.update_mentor_session_status(
                user_a, session_id=sess.id, status_value=MentorSessionStatus.COMPLETED
            )
            assert closed is not None and closed.status == MentorSessionStatus.COMPLETED
        finally:
            if user_a is not None:
                await _delete_ephemeral_user(
                    client, api_url=api_url, service_role_key=srv_key, user_id=user_a.user_id
                )
            if user_b is not None:
                await _delete_ephemeral_user(
                    client, api_url=api_url, service_role_key=srv_key, user_id=user_b.user_id
                )
