"""Practice reflection event validation and isolation tests."""

from fastapi.testclient import TestClient

from tests.conftest import TWO_SUM_ID, USER_A_ID, USER_B_ID, make_token


def test_practice_event_captures_independence_confidence_and_explanation(
    client: TestClient,
) -> None:
    token_a = make_token(USER_A_ID)
    sub_resp = client.post(
        "/api/v1/submissions",
        headers={"Authorization": f"Bearer {token_a}"},
        json={
            "problem_id": str(TWO_SUM_ID),
            "language": "cpp",
            "outcome": "Accepted",
        },
    )
    sub_id = sub_resp.json()["id"]

    event_resp = client.post(
        "/api/v1/practice-events",
        headers={"Authorization": f"Bearer {token_a}"},
        json={
            "problem_id": str(TWO_SUM_ID),
            "submission_id": sub_id,
            "independence_status": "hint_assisted",
            "confidence_score": 3,
            "hints_used_count": 2,
            "editorial_viewed": False,
            "solution_viewed": False,
            "external_help_used": False,
            "can_explain_approach": True,
            "can_explain_complexity": False,
            "can_explain_edge_cases": True,
            "notes": "Needed hint for complement hash lookup.",
        },
    )
    assert event_resp.status_code == 201
    data = event_resp.json()
    assert data["independence_status"] == "hint_assisted"
    assert data["confidence_score"] == 3
    assert data["hints_used_count"] == 2
    assert data["can_explain_complexity"] is False

    # User B cannot link a practice event to User A's submission
    token_b = make_token(USER_B_ID)
    spoof_resp = client.post(
        "/api/v1/practice-events",
        headers={"Authorization": f"Bearer {token_b}"},
        json={
            "problem_id": str(TWO_SUM_ID),
            "submission_id": sub_id,
            "independence_status": "independent",
            "confidence_score": 5,
        },
    )
    assert spoof_resp.status_code == 404


def test_confidence_score_bounds_enforced(client: TestClient) -> None:
    token_a = make_token(USER_A_ID)
    for invalid_score in (0, 6):
        resp = client.post(
            "/api/v1/practice-events",
            headers={"Authorization": f"Bearer {token_a}"},
            json={
                "problem_id": str(TWO_SUM_ID),
                "independence_status": "independent",
                "confidence_score": invalid_score,
            },
        )
        assert resp.status_code == 422
