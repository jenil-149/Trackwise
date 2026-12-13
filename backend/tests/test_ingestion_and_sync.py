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
