"""Authentication, authorization, and cross-user isolation tests."""

from fastapi.testclient import TestClient

from tests.conftest import TWO_SUM_ID, USER_A_ID, USER_B_ID, make_token


def test_health_is_public(client: TestClient) -> None:
    resp = client.get("/health")
    assert resp.status_code == 200
    assert resp.json()["status"] == "ok"
    assert "X-Correlation-ID" in resp.headers


def test_protected_routes_require_valid_jwt(client: TestClient) -> None:
    assert client.get("/api/v1/problems").status_code == 401
    assert (
        client.get(
            "/api/v1/problems",
            headers={"Authorization": "Bearer invalid.jwt.token"},
        ).status_code
        == 401
    )
    expired_token = make_token(USER_A_ID, expired=True)
    assert (
        client.get(
            "/api/v1/problems",
            headers={"Authorization": f"Bearer {expired_token}"},
        ).status_code
        == 401
    )


def test_cross_user_submission_and_profile_isolation(client: TestClient) -> None:
    token_a = make_token(USER_A_ID)
    token_b = make_token(USER_B_ID)

    # User A updates display name and creates a submission
    prof_a = client.patch(
        "/api/v1/me/profile",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"display_name": "Alice"},
    )
    assert prof_a.status_code == 200
    assert prof_a.json()["display_name"] == "Alice"

    sub_a = client.post(
        "/api/v1/submissions",
        headers={"Authorization": f"Bearer {token_a}"},
        json={
            "problem_id": str(TWO_SUM_ID),
            "language": "cpp",
            "outcome": "Accepted",
        },
    )
    assert sub_a.status_code == 201

    # User B must not see User A's profile or submissions
    prof_b = client.get(
        "/api/v1/me/profile",
        headers={"Authorization": f"Bearer {token_b}"},
    )
    assert prof_b.status_code == 200
    assert prof_b.json()["user_id"] == str(USER_B_ID)
    assert prof_b.json()["display_name"] is None

    subs_b = client.get(
        "/api/v1/submissions",
        headers={"Authorization": f"Bearer {token_b}"},
    )
    assert subs_b.status_code == 200
    assert subs_b.json()["total"] == 0


def test_client_cannot_supply_user_id_or_raw_code(client: TestClient) -> None:
    token_a = make_token(USER_A_ID)
    resp = client.post(
        "/api/v1/submissions",
        headers={"Authorization": f"Bearer {token_a}"},
        json={
            "problem_id": str(TWO_SUM_ID),
            "user_id": str(USER_B_ID),
            "language": "cpp",
            "outcome": "Accepted",
        },
    )
    assert resp.status_code == 422

    code_resp = client.post(
        "/api/v1/submissions",
        headers={"Authorization": f"Bearer {token_a}"},
        json={
            "problem_id": str(TWO_SUM_ID),
            "source_code": "int main() { return 0; }",
            "language": "cpp",
            "outcome": "Accepted",
        },
    )
    assert code_resp.status_code == 422


def test_auth_failure_logs_safe_reason_codes_without_token(client: TestClient, caplog) -> None:
    import logging

    import jwt

    malformed = "invalid.jwt.token"
    expired = make_token(USER_A_ID, expired=True)
    wrong_sig = jwt.encode(
        {"sub": str(USER_A_ID), "aud": "authenticated", "exp": 9999999999},
        "wrong-secret-key-that-is-32-bytes-long",
        algorithm="HS256",
    )
    wrong_alg = jwt.encode(
        {"sub": str(USER_A_ID), "aud": "authenticated"},
        "",
        algorithm="none",
    )

    with caplog.at_level(logging.WARNING, logger="trackwise.auth"):
        assert client.get("/api/v1/problems").status_code == 401
        assert (
            client.get(
                "/api/v1/problems", headers={"Authorization": f"Bearer {malformed}"}
            ).status_code
            == 401
        )
        assert (
            client.get(
                "/api/v1/problems", headers={"Authorization": f"Bearer {expired}"}
            ).status_code
            == 401
        )
        assert (
            client.get(
                "/api/v1/problems", headers={"Authorization": f"Bearer {wrong_sig}"}
            ).status_code
            == 401
        )
        assert (
            client.get(
                "/api/v1/problems", headers={"Authorization": f"Bearer {wrong_alg}"}
            ).status_code
            == 401
        )

    messages = "\n".join(rec.getMessage() for rec in caplog.records)
    for reason in (
        "reason=missing_header",
        "reason=malformed_header",
        "reason=expired_token",
        "reason=invalid_signature",
        "reason=unsupported_alg",
    ):
        assert reason in messages, f"Missing {reason} in: {messages}"

    for secret in (malformed, expired, wrong_sig, wrong_alg, str(USER_A_ID)):
        assert secret not in messages, "Sensitive auth value leaked into logs!"
