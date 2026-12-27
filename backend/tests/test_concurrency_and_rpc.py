"""MockTransport RPC & concurrency parity tests for Sprint 3 SupabaseStore."""

from __future__ import annotations

import asyncio
from datetime import date
from uuid import uuid4

import httpx
import pytest
from fastapi import HTTPException

from app.auth import AuthenticatedUser
from app.config import Settings
from app.schemas import JsonImportItem, JsonImportRequest
from app.storage import SupabaseStore
from tests.conftest import USER_A_ID
from tests.fakes import InMemoryStore


def _settings() -> Settings:
    return Settings(
        backend_env="test",
        supabase_url="https://example.supabase.co",
        supabase_publishable_key="sb_publishable_test",
        supabase_service_role_key="sb_secret_test",
    )


def _user() -> AuthenticatedUser:
    return AuthenticatedUser(user_id=USER_A_ID, access_token="user-jwt")


async def test_supabase_commit_mastery_and_analytics_rpc_contracts() -> None:
    captured: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured.append(request)
        if request.url.path == "/rest/v1/rpc/rpc_commit_mastery_recalculation":
            return httpx.Response(
                200,
                json={"evidence_upserted": 1, "mastery_upserted": 1, "history_inserted": 1},
            )
        if request.url.path == "/rest/v1/rpc/rpc_get_analytics":
            return httpx.Response(
                200,
                json={
                    "window_days": 30,
                    "timezone": "Asia/Kolkata",
                    "problem_status_counts": {"New": 1, "Attempted": 0, "Solved": 2, "Mastered": 1},
                    "concept_mastery_counts": {
                        "insufficient_evidence": 10,
                        "weak": 1,
                        "developing": 1,
                        "proficient": 0,
                        "strong": 0,
                    },
                    "mistake_lifecycle_counts": {
                        "observing": 0,
                        "open": 1,
                        "improving": 0,
                        "resolved": 0,
                        "reopened": 0,
                    },
                    "solve_independence_breakdown": {
                        "independent_reflections": 1,
                        "assisted_reflections": 0,
                        "total_submissions": 3,
                        "accepted_submissions": 2,
                        "unreflected_accepted_submissions": 1,
                    },
                    "recommendation_outcomes": {"completed": 1, "skipped": 0, "deferred": 0},
                    "daily_series": [
                        {"date": "2026-12-14", "submissions": 3, "accepted": 2, "reflections": 1}
                    ],
                },
            )
        raise AssertionError(f"Unexpected path: {request.url.path}")

    store = SupabaseStore(_settings(), transport=httpx.MockTransport(handler))
    res = await store.commit_mastery_recalculation(
        _user(),
        evidence_rows=[{"source_id": str(uuid4())}],
        problem_statuses=[],
        concept_mastery_rows=[],
        history_rows=[],
    )
    assert res["mastery_upserted"] == 1

    analytics = await store.get_analytics(_user(), window_days=30)
    assert analytics.timezone == "Asia/Kolkata"
    assert analytics.problem_status_counts["Solved"] == 2
    assert len(analytics.daily_series) == 1


async def test_supabase_transition_recommendation_maps_pg_errors() -> None:
    rec_id = uuid4()

    def make_store(pg_code: str) -> SupabaseStore:
        def handler(_request: httpx.Request) -> httpx.Response:
            return httpx.Response(400, json={"code": pg_code, "message": "err"})

        return SupabaseStore(_settings(), transport=httpx.MockTransport(handler))

    with pytest.raises(HTTPException) as exc_404:
        await make_store("P0002").transition_recommendation(
            _user(), recommendation_id=rec_id, action="start"
        )
    assert exc_404.value.status_code == 404

    with pytest.raises(HTTPException) as exc_409:
        await make_store("P0001").transition_recommendation(
            _user(), recommendation_id=rec_id, action="complete"
        )
    assert exc_409.value.status_code == 409

    with pytest.raises(HTTPException) as exc_422:
        await make_store("22023").transition_recommendation(
            _user(), recommendation_id=rec_id, action="defer", defer_until=date(2026, 12, 20)
        )
    assert exc_422.value.status_code == 422


async def test_concurrent_duplicate_import_is_idempotent() -> None:
    store = InMemoryStore()
    user = _user()
    from app.ingestion import ingest_json_batch

    payload = JsonImportRequest(
        provider="leetcode_public",
        items=[
            JsonImportItem(
                problem_slug="two-sum",
                external_submission_id="dup-concurrent-1",
                outcome="Accepted",
                language="cpp",
            )
        ],
    )
    r1, r2 = await asyncio.gather(
        ingest_json_batch(store, user, payload),
        ingest_json_batch(store, user, payload),
    )
    assert r1.imported_count + r2.imported_count == 1
    assert r1.duplicate_count + r2.duplicate_count == 1
