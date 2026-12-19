"""Ingestion, idempotent sync, Option C code stripping, and status invariants."""

from fastapi.testclient import TestClient

from tests.conftest import TWO_SUM_ID, USER_A_ID, make_token


def test_accepted_submission_marks_solved_never_mastered(client: TestClient) -> None:
    token = make_token(USER_A_ID)
    create_resp = client.post(
        "/api/v1/submissions",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "problem_id": str(TWO_SUM_ID),
            "language": "c++20",
            "outcome": "Accepted",
            "metadata": {"source_code": "should be stripped", "runtime_ms": 4},
        },
    )
    assert create_resp.status_code == 201
    body = create_resp.json()
    assert body["language"] == "cpp"
    assert "source_code" not in body["metadata"]
    assert body["metadata"]["runtime_ms"] == 4

    prob = client.get(
        f"/api/v1/problems/{TWO_SUM_ID}",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert prob.status_code == 200
    assert prob.json()["user_status"] == "Solved"


def test_json_import_is_idempotent_and_flags_partial_fields(client: TestClient) -> None:
    token = make_token(USER_A_ID)
    payload = {
        "provider": "json_import",
        "items": [
            {
                "problem_slug": "two-sum",
                "external_submission_id": "lc-sub-9001",
                "language": "cpp",
                "outcome": "Wrong Answer",
                "submitted_at": "2026-12-10T10:00:00Z",
            },
            {
                "problem_slug": "coin-change",
                "problem_title": "Coin Change",
                "difficulty": "Medium",
                "external_submission_id": "lc-sub-9002",
                # Intentionally omit language, outcome, and submitted_at
            },
        ],
    }

    first = client.post(
        "/api/v1/submissions/import-json",
        headers={"Authorization": f"Bearer {token}"},
        json=payload,
    )
    assert first.status_code == 200
    first_data = first.json()
    assert first_data["imported_count"] == 2
    assert first_data["duplicate_count"] == 0
    partial_sub = first_data["submissions"][1]
    assert partial_sub["ingestion_status"] == "partial"
    assert partial_sub["outcome"] == "Unknown"
    assert partial_sub["language"] == "unknown"
    assert set(partial_sub["metadata"]["missing_fields"]) == {
        "language",
        "outcome",
        "submitted_at",
    }

    # Re-importing same batch must not duplicate submissions
    second = client.post(
        "/api/v1/submissions/import-json",
        headers={"Authorization": f"Bearer {token}"},
        json=payload,
    )
    assert second.status_code == 200
    assert second.json()["imported_count"] == 0
    assert second.json()["duplicate_count"] == 2


def test_sync_failure_preserves_cursor_and_rejects_cookie_sync(client: TestClient) -> None:
    token = make_token(USER_A_ID)

    # Cookie sync must be rejected cleanly
    cookie_resp = client.post(
        "/api/v1/sync/leetcode_cookie",
        headers={"Authorization": f"Bearer {token}"},
        json={"items": []},
    )
    assert cookie_resp.status_code == 400

    # Interrupted sync returns 503 and preserves cursor
    fail_resp = client.post(
        "/api/v1/sync/leetcode_public",
        headers={"Authorization": f"Bearer {token}"},
        json={"cursor": "page-2", "simulate_failure": True, "items": []},
    )
    assert fail_resp.status_code == 503

    # Retry resumes from saved cursor cleanly
    retry_resp = client.post(
        "/api/v1/sync/leetcode_public",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "items": [
                {
                    "problem_slug": "two-sum",
                    "external_submission_id": "pub-101",
                    "language": "cpp",
                    "outcome": "Accepted",
                    "submitted_at": "2026-12-11T08:00:00Z",
                }
            ]
        },
    )
    assert retry_resp.status_code == 200
    assert retry_resp.json()["cursor"] == "page-2"
    assert retry_resp.json()["imported_count"] == 1


async def test_leetcode_graphql_public_sync_idempotency_and_errors(store) -> None:
    import httpx
    import pytest
    from fastapi import HTTPException

    from app.auth import AuthenticatedUser
    from app.ingestion import run_provider_sync
    from app.schemas import SyncRequest

    user = AuthenticatedUser(user_id=USER_A_ID, access_token="tok")

    def ok_handler(request: httpx.Request) -> httpx.Response:
        assert str(request.url) == "https://leetcode.com/graphql"
        return httpx.Response(
            200,
            json={
                "data": {
                    "matchedUser": {"username": "sample_coder"},
                    "recentSubmissionList": [
                        {
                            "id": "998877",
                            "title": "Two Sum",
                            "titleSlug": "two-sum",
                            "timestamp": "1765700000",
                            "statusDisplay": "Accepted",
                            "lang": "cpp",
                        },
                        {
                            "id": "998876",
                            "title": "Valid Anagram",
                            "titleSlug": "valid-anagram",
                            "timestamp": "1765699000",
                            "statusDisplay": "Wrong Answer",
                            "lang": "cpp",
                        },
                    ],
                }
            },
        )

    res1 = await run_provider_sync(
        store,
        user,
        provider="leetcode_public",
        payload=SyncRequest(username="sample_coder", limit=20),
        graphql_transport=httpx.MockTransport(ok_handler),
    )
    assert res1.imported_count == 2
    assert res1.duplicate_count == 0
    assert res1.cursor is not None and res1.cursor.startswith("sample_coder:")

    # Re-running sync must deduplicate cleanly
    res2 = await run_provider_sync(
        store,
        user,
        provider="leetcode_public",
        payload=SyncRequest(username="sample_coder", limit=20),
        graphql_transport=httpx.MockTransport(ok_handler),
    )
    assert res2.imported_count == 0
    assert res2.duplicate_count == 2

    # Unknown user preserves cursor and records failed sync_state
    def missing_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={"data": {"matchedUser": None, "recentSubmissionList": None}},
        )

    with pytest.raises(HTTPException) as exc_info:
        await run_provider_sync(
            store,
            user,
            provider="leetcode_public",
            payload=SyncRequest(username="nobody_here"),
            graphql_transport=httpx.MockTransport(missing_handler),
        )
    assert exc_info.value.status_code == 404
    saved_state = await store.get_sync_state(user, "leetcode_public")
    assert saved_state is not None
    assert saved_state["status"] == "failed"
    assert saved_state["cursor"] == res2.cursor


async def test_leetcode_graphql_merges_recent_ac_list_when_recent_list_empty(store) -> None:
    import httpx

    from app.auth import AuthenticatedUser
    from app.ingestion import run_provider_sync
    from app.schemas import SyncRequest

    user = AuthenticatedUser(user_id=USER_A_ID, access_token="tok")

    def ac_only_handler(request: httpx.Request) -> httpx.Response:
        assert request.headers.get("User-Agent")
        return httpx.Response(
            200,
            json={
                "data": {
                    "matchedUser": {"username": "ac_only_user"},
                    "recentSubmissionList": [],
                    "recentAcSubmissionList": [
                        {
                            "id": "555111",
                            "title": "Binary Search",
                            "titleSlug": "binary-search",
                            "timestamp": "1765701200",
                        }
                    ],
                }
            },
        )

    res = await run_provider_sync(
        store,
        user,
        provider="leetcode_public",
        payload=SyncRequest(username="ac_only_user", limit=10),
        graphql_transport=httpx.MockTransport(ac_only_handler),
    )
    assert res.imported_count == 1
    prob = await store.resolve_or_create_problem(
        user,
        problem_id=None,
        problem_slug="binary-search",
        title=None,
        difficulty=prob_difficulty(),
        provider="leetcode",
    )
    assert prob.provider == "leetcode"
    assert prob.external_url == "https://leetcode.com/problems/binary-search/"


def prob_difficulty():
    from app.schemas import Difficulty

    return Difficulty.EASY
