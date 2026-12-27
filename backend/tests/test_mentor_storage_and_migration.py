"""Stage 1 tests for 0009_mentor_sessions.sql, storage parity, RRF, and quota accounting."""

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import UUID, uuid4

import httpx
import pytest
from fastapi import HTTPException

from app.auth import AuthenticatedUser
from app.config import Settings
from app.schemas import KnowledgeSourceType, MentorSessionStatus
from app.storage import SupabaseStore
from tests.conftest import TWO_SUM_ID, USER_A_ID, USER_B_ID
from tests.fakes import InMemoryStore


def test_migration_0009_enforces_rls_security_invoker_and_search_path() -> None:
    sql_path = (
        Path(__file__).resolve().parents[2] / "supabase" / "migrations" / "0009_mentor_sessions.sql"
    )
    sql = sql_path.read_text(encoding="utf-8")

    assert "CREATE TABLE IF NOT EXISTS public.mentor_sessions" in sql
    assert "CREATE TABLE IF NOT EXISTS public.mentor_messages" in sql
    assert "CHECK (current_hint_level BETWEEN 1 AND 5)" in sql
    assert "mentor_sessions_one_active_per_problem_idx" in sql
    assert "mentor_messages_session_owner_fk" in sql
    assert "ENABLE ROW LEVEL SECURITY" in sql
    assert "TO authenticated" in sql
    assert "WITH CHECK ((select auth.uid()) = user_id)" in sql

    assert "CREATE OR REPLACE FUNCTION public.hybrid_search_knowledge_chunks" in sql
    assert "p_query_embedding vector(768)" in sql
    assert "SECURITY INVOKER" in sql
    assert "SET search_path = public, extensions" in sql
    assert "SET search_path = '" not in sql
    assert "SECURITY DEFINER" not in sql
    assert "auth.role()" not in sql
    assert "CREATE OR REPLACE FUNCTION public.append_mentor_turn" in sql


def test_settings_defaults_separate_mentor_and_combined_quotas() -> None:
    settings = Settings(backend_env="test")
    assert settings.llm_daily_quota_per_user == 20
    assert settings.mentor_daily_quota_per_user == 30
    assert settings.combined_ai_daily_quota_per_user == 45
    assert settings.llm_rate_limit_per_minute == 5


@pytest.mark.asyncio
async def test_inmemory_hybrid_search_rrf_scoping_and_sparse_fallback() -> None:
    store = InMemoryStore()
    user_a = AuthenticatedUser(user_id=USER_A_ID, access_token="tok-a")
    user_b = AuthenticatedUser(user_id=USER_B_ID, access_token="tok-b")

    v_match = [1.0] + [0.0] * 767
    v_partial = [0.6, 0.8] + [0.0] * 766
    v_other = [0.0, 1.0] + [0.0] * 766

    await store.upsert_curated_knowledge_chunks(
        [
            {
                "source_type": "dsa_curated",
                "source_id": "curated-sliding-window",
                "category": "sliding_window",
                "title": "Sliding Window Loop Invariant",
                "content": "Maintain left and right boundary pointers when shrinking window size.",
                "content_hash": "a" * 64,
                "embedding": v_match,
                "metadata": {"concept_keys": ["sliding_window"]},
                "embedding_model": "gemini-embedding-001",
                "embedding_version": "emb-v1",
                "is_verified": True,
            },
            {
                "source_type": "dsa_curated",
                "source_id": "curated-unverified",
                "category": "sliding_window",
                "title": "Unverified Draft Chunk",
                "content": "Sliding window boundary unverified note that must not appear yet.",
                "content_hash": "b" * 64,
                "embedding": v_match,
                "metadata": {"concept_keys": ["sliding_window"]},
                "embedding_model": "gemini-embedding-001",
                "embedding_version": "emb-v1",
                "is_verified": False,
            },
        ]
    )

    await store.upsert_user_knowledge_chunks(
        user_a,
        [
            {
                "source_type": "verified_finding",
                "source_id": "ana-a:off_by_one",
                "category": "off_by_one",
                "title": "User A Boundary Finding",
                "content": "Repeated off_by_one loop boundary risk when indexing array window.",
                "content_hash": "c" * 64,
                "embedding": v_partial,
                "metadata": {"concept_keys": ["sliding_window"]},
                "embedding_model": "gemini-embedding-001",
                "embedding_version": "emb-v1",
                "is_verified": True,
            }
        ],
    )

    # User B private chunk with exact semantic & keyword match must NEVER leak to User A
    await store.upsert_user_knowledge_chunks(
        user_b,
        [
            {
                "source_type": "verified_finding",
                "source_id": "ana-b:secret",
                "category": "sliding_window",
                "title": "User B Secret Boundary Note",
                "content": "Sliding window boundary shrinking private user B insight.",
                "content_hash": "d" * 64,
                "embedding": v_match,
                "metadata": {"concept_keys": ["sliding_window"]},
                "embedding_model": "gemini-embedding-001",
                "embedding_version": "emb-v1",
                "is_verified": True,
            }
        ],
    )

    hybrid_results = await store.hybrid_search_knowledge_chunks(
        user_a,
        query_text="sliding window boundary",
        query_embedding=v_match,
        match_count=8,
    )
    returned_hashes = {r.source_id for r in hybrid_results}
    assert "curated-sliding-window" in returned_hashes
    assert "ana-a:off_by_one" in returned_hashes
    assert "ana-b:secret" not in returned_hashes
    assert "curated-unverified" not in returned_hashes
    # Curated sliding window matches rank 1 on both dense and sparse -> highest RRF score
    assert hybrid_results[0].source_id == "curated-sliding-window"
    assert hybrid_results[0].dense_rank == 1
    assert hybrid_results[0].sparse_rank == 1
    assert hybrid_results[0].rrf_score > hybrid_results[1].rrf_score

    # Sparse-only fallback (embedding=None) still finds curated + User A keyword matches
    sparse_only = await store.hybrid_search_knowledge_chunks(
        user_a,
        query_text="off_by_one boundary",
        query_embedding=None,
        match_count=8,
    )
    assert any(r.source_id == "ana-a:off_by_one" for r in sparse_only)
    assert all(r.dense_rank is None for r in sparse_only)
    assert all(r.user_id in {None, USER_A_ID} for r in sparse_only)
    # Filtered embedding mismatch behaves cleanly without errors
    mismatched_vec = await store.hybrid_search_knowledge_chunks(
        user_a,
        query_text="boundary",
        query_embedding=v_other,
        match_count=8,
    )
    assert len(mismatched_vec) >= 1


@pytest.mark.asyncio
async def test_inmemory_mentor_session_progression_concurrency_idempotency_and_idor() -> None:
    store = InMemoryStore()
    user_a = AuthenticatedUser(user_id=USER_A_ID, access_token="tok-a")
    user_b = AuthenticatedUser(user_id=USER_B_ID, access_token="tok-b")

    session = await store.get_or_create_mentor_session(user_a, problem_id=TWO_SUM_ID)
    assert session.current_hint_level == 1
    assert session.status == MentorSessionStatus.ACTIVE

    # Turn 1 must deliver Level 1 even with advance_level=True
    idem_1 = uuid4()
    turn1 = await store.append_mentor_turn(
        user_a,
        session_id=session.id,
        expected_hint_level=1,
        advance_level=True,
        question_preview="Where do I start?",
        response_payload={"hint": "Think about complement lookups."},
        cited_chunk_ids=[],
        idempotency_key=idem_1,
        model_version="gemini-2.5-flash-lite",
        prompt_version="mentor-v1",
        latency_ms=120,
    )
    assert turn1.session.current_hint_level == 1
    assert turn1.mentor_message.hint_level == 1
    assert turn1.idempotent_replay is False

    # Replaying exact idempotency_key does not double-count or advance
    replay1 = await store.append_mentor_turn(
        user_a,
        session_id=session.id,
        expected_hint_level=1,
        advance_level=True,
        question_preview="Where do I start?",
        response_payload={"hint": "ignored"},
        cited_chunk_ids=[],
        idempotency_key=idem_1,
        model_version="gemini-2.5-flash-lite",
        prompt_version="mentor-v1",
        latency_ms=120,
    )
    assert replay1.idempotent_replay is True
    assert replay1.mentor_message.id == turn1.mentor_message.id

    # Clarify maintains current level (1 -> 1)
    clarify = await store.append_mentor_turn(
        user_a,
        session_id=session.id,
        expected_hint_level=1,
        advance_level=False,
        question_preview="Can you clarify hash map key?",
        response_payload={"hint": "Store seen values mapped to index."},
        cited_chunk_ids=[],
        idempotency_key=uuid4(),
        model_version="gemini-2.5-flash-lite",
        prompt_version="mentor-v1",
        latency_ms=95,
    )
    assert clarify.session.current_hint_level == 1

    # Turn advance (+1 only, up to cap 5)
    for expected in (1, 2, 3, 4, 5):
        res = await store.append_mentor_turn(
            user_a,
            session_id=session.id,
            expected_hint_level=expected,
            advance_level=True,
            question_preview="Next hint",
            response_payload={"hint": f"Level {min(expected + 1, 5)}"},
            cited_chunk_ids=[],
            idempotency_key=uuid4(),
            model_version="deterministic-fallback" if expected == 5 else "gemini-2.5-flash-lite",
            prompt_version="mentor-v1",
            latency_ms=80,
        )
        assert res.session.current_hint_level == min(expected + 1, 5)

    # Stale expected_hint_level raises 409 Conflict
    with pytest.raises(HTTPException) as conflict_exc:
        await store.append_mentor_turn(
            user_a,
            session_id=session.id,
            expected_hint_level=2,
            advance_level=True,
            question_preview="Race",
            response_payload={"hint": "x"},
            cited_chunk_ids=[],
            idempotency_key=uuid4(),
            model_version="gemini-2.5-flash-lite",
            prompt_version="mentor-v1",
            latency_ms=10,
        )
    assert conflict_exc.value.status_code == 409

    # Quota counting excludes deterministic-fallback turns
    since = datetime.now(UTC) - timedelta(days=1)
    assert await store.count_user_mentor_calls_since(user_a, since) == 6
    assert await store.count_user_llm_calls_since(user_a, since) == 0

    # Anti-IDOR checks for User B
    assert await store.get_mentor_session(user_b, session.id) is None
    assert await store.list_mentor_messages(user_b, session_id=session.id) == []
    assert (
        await store.update_mentor_session_status(
            user_b, session_id=session.id, status_value=MentorSessionStatus.COMPLETED
        )
        is None
    )
    with pytest.raises(HTTPException) as idor_exc:
        await store.append_mentor_turn(
            user_b,
            session_id=session.id,
            expected_hint_level=5,
            advance_level=True,
            question_preview="Hijack",
            response_payload={"hint": "x"},
            cited_chunk_ids=[],
            idempotency_key=uuid4(),
            model_version="gemini-2.5-flash-lite",
            prompt_version="mentor-v1",
            latency_ms=10,
        )
    assert idor_exc.value.status_code == 404


@pytest.mark.asyncio
async def test_supabase_store_hybrid_rpc_and_mentor_turn_contracts() -> None:
    now_iso = datetime.now(UTC).isoformat()
    sess_id = uuid4()
    chunk_id = uuid4()
    msg_id = uuid4()
    captured: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured.append(request)
        if request.url.path == "/rest/v1/rpc/hybrid_search_knowledge_chunks":
            body = json.loads(request.content.decode("utf-8"))
            assert body["p_query_embedding"] is None
            assert body["p_match_count"] == 6
            return httpx.Response(
                200,
                json=[
                    {
                        "id": str(chunk_id),
                        "user_id": None,
                        "source_type": "dsa_curated",
                        "source_id": "curated-1",
                        "category": "arrays_hashing",
                        "title": "Complement Hash Lookup",
                        "content": "Store seen values in a hash map to find target complements.",
                        "metadata": {"concept_keys": ["arrays_hashing"]},
                        "is_verified": True,
                        "dense_rank": None,
                        "sparse_rank": 1,
                        "rrf_score": 1.0 / 61.0,
                        "updated_at": now_iso,
                    }
                ],
            )
        if request.url.path == "/rest/v1/rpc/append_mentor_turn":
            assert request.headers["Authorization"] == "Bearer sb_secret_test"
            body = json.loads(request.content.decode("utf-8"))
            assert body.get("p_user_id") == str(USER_A_ID)
            if body.get("p_expected_hint_level") == 99:
                return httpx.Response(400, json={"message": "Hint level conflict: expected 99"})
            return httpx.Response(
                200,
                json={
                    "session": {
                        "id": str(sess_id),
                        "user_id": str(USER_A_ID),
                        "problem_id": str(TWO_SUM_ID),
                        "submission_id": None,
                        "current_hint_level": 1,
                        "status": "active",
                        "created_at": now_iso,
                        "updated_at": now_iso,
                    },
                    "mentor_message": {
                        "id": str(msg_id),
                        "session_id": str(sess_id),
                        "user_id": str(USER_A_ID),
                        "role": "mentor",
                        "hint_level": 1,
                        "question_preview": None,
                        "response_payload": {"hint": "Track seen values"},
                        "cited_chunk_ids": [str(chunk_id)],
                        "idempotency_key": None,
                        "model_version": "gemini-2.5-flash-lite",
                        "prompt_version": "mentor-v1",
                        "latency_ms": 140,
                        "created_at": now_iso,
                    },
                    "idempotent_replay": False,
                },
            )
        return httpx.Response(404)

    settings = Settings(
        backend_env="test",
        supabase_url="https://example.supabase.co",
        supabase_publishable_key="sb_publishable_test",
        supabase_service_role_key="sb_secret_test",
    )
    store = SupabaseStore(settings, transport=httpx.MockTransport(handler))
    user_a = AuthenticatedUser(user_id=USER_A_ID, access_token="jwt-user-a")

    chunks = await store.hybrid_search_knowledge_chunks(
        user_a,
        query_text="hash lookup complement",
        query_embedding=None,
        source_types=[KnowledgeSourceType.DSA_CURATED],
        match_count=6,
    )
    assert len(chunks) == 1
    assert chunks[0].chunk_id == chunk_id
    assert chunks[0].sparse_rank == 1
    assert captured[0].headers["Authorization"] == "Bearer jwt-user-a"

    turn = await store.append_mentor_turn(
        user_a,
        session_id=sess_id,
        expected_hint_level=1,
        advance_level=True,
        question_preview="How do I avoid O(n^2)?",
        response_payload={"hint": "Track seen values"},
        cited_chunk_ids=[chunk_id],
        idempotency_key=None,
        model_version="gemini-2.5-flash-lite",
        prompt_version="mentor-v1",
        latency_ms=140,
    )
    assert turn.session.id == UUID(str(sess_id))
    assert turn.mentor_message.cited_chunk_ids == [chunk_id]

    with pytest.raises(HTTPException) as exc:
        await store.append_mentor_turn(
            user_a,
            session_id=sess_id,
            expected_hint_level=99,
            advance_level=True,
            question_preview="Stale",
            response_payload={},
            cited_chunk_ids=[],
            idempotency_key=None,
            model_version="gemini-2.5-flash-lite",
            prompt_version="mentor-v1",
            latency_ms=10,
        )
    assert exc.value.status_code == 409
