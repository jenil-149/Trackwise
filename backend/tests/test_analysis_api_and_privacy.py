"""API contract, cross-user isolation, Option C privacy, and rate-limit tests for Sprint 2."""

from __future__ import annotations

import json
import logging
from datetime import UTC, datetime
from uuid import uuid4

import httpx
from fastapi.testclient import TestClient

from app.analysis import get_language_adapter
from app.auth import AuthenticatedUser
from app.config import Settings, get_settings
from app.main import create_app, get_store
from app.schemas import SubmissionOutcome, SubmissionResponse
from app.storage import SupabaseStore
from tests.conftest import TEST_JWT_SECRET, TWO_SUM_ID, USER_A_ID, USER_B_ID, make_token
from tests.fakes import InMemoryStore


def _create_submission(client: TestClient, token: str, *, ext_id: str) -> str:
    resp = client.post(
        "/api/v1/submissions",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "problem_id": str(TWO_SUM_ID),
            "provider": "manual",
            "external_submission_id": ext_id,
            "language": "cpp",
            "outcome": "Wrong Answer",
            "submitted_at": "2026-12-14T10:00:00Z",
        },
    )
    assert resp.status_code == 201
    return resp.json()["id"]


def test_concepts_and_sync_list_endpoints(client: TestClient) -> None:
    token_a = make_token(USER_A_ID)

    concepts_resp = client.get(
        "/api/v1/concepts",
        headers={"Authorization": f"Bearer {token_a}"},
    )
    assert concepts_resp.status_code == 200
    keys = [c["key"] for c in concepts_resp.json()["items"]]
    assert "arrays_hashing" in keys

    sync_post = client.post(
        "/api/v1/sync/leetcode_public",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"cursor": "cur-1", "items": []},
    )
    assert sync_post.status_code == 200

    sync_list = client.get(
        "/api/v1/sync",
        headers={"Authorization": f"Bearer {token_a}"},
    )
    assert sync_list.status_code == 200
    assert len(sync_list.json()["items"]) == 1
    assert sync_list.json()["items"][0]["provider"] == "leetcode_public"


def test_option_c_privacy_cross_user_isolation_and_recurrence(
    client: TestClient, store: InMemoryStore, caplog
) -> None:
    token_a = make_token(USER_A_ID)
    token_b = make_token(USER_B_ID)
    sentinel = "SECRET_RAW_CODE_SENTINEL_DO_NOT_STORE"

    sub1_id = _create_submission(client, token_a, ext_id="sub-optc-1")
    sub2_id = _create_submission(client, token_a, ext_id="sub-optc-2")

    cpp_buggy = f"""
    class Solution {{
    public:
        // {sentinel}
        int findVal(vector<int>& nums) {{
            for (int i = 0; i <= nums.size(); ++i) {{
                if (nums[i] == 42) return i;
            }}
            return -1;
        }}
    }};
    """

    with caplog.at_level(logging.DEBUG):
        analyse1 = client.post(
            f"/api/v1/submissions/{sub1_id}/analyse",
            headers={"Authorization": f"Bearer {token_a}"},
            json={"source_code": cpp_buggy},
        )
    assert analyse1.status_code == 201
    body1 = analyse1.json()
    assert body1["parse_status"] == "parsed"
    assert any(f["pattern_code"] == "off_by_one" for f in body1["findings"])
    assert body1["related_historical_mistakes"] == []

    # Option C: Sentinel must never appear in stored analyses, mistakes, or logs
    assert sentinel not in json.dumps(store.analyses, default=str)
    assert sentinel not in json.dumps(list(store.detected_mistakes.values()), default=str)
    assert sentinel not in caplog.text

    # Submission marked analysed
    subs_list = client.get("/api/v1/submissions", headers={"Authorization": f"Bearer {token_a}"})
    sub1_row = next(s for s in subs_list.json()["items"] if s["id"] == sub1_id)
    assert sub1_row["ingestion_status"] == "analysed"

    # Single sighting stays 'observing', NOT recurring
    mistakes_after_one = client.get(
        "/api/v1/mistakes",
        headers={"Authorization": f"Bearer {token_a}"},
    )
    assert mistakes_after_one.status_code == 200
    assert mistakes_after_one.json()["total_recurring"] == 0
    assert mistakes_after_one.json()["total_observing"] >= 1

    # Second distinct submission promotes off_by_one to recurring 'open'
    analyse2 = client.post(
        f"/api/v1/submissions/{sub2_id}/analyse",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"source_code": cpp_buggy},
    )
    assert analyse2.status_code == 201
    assert any(
        m["pattern_code"] == "off_by_one" for m in analyse2.json()["related_historical_mistakes"]
    )

    mistakes_after_two = client.get(
        "/api/v1/mistakes",
        headers={"Authorization": f"Bearer {token_a}"},
    )
    assert mistakes_after_two.json()["total_recurring"] >= 1
    assert any(
        m["pattern_code"] == "off_by_one" and m["status"] == "open"
        for m in mistakes_after_two.json()["recurring"]
    )

    # User B cannot access User A's analysis, analyse User A's submission, or give feedback on it
    assert (
        client.get(
            f"/api/v1/submissions/{sub1_id}/analysis",
            headers={"Authorization": f"Bearer {token_b}"},
        ).status_code
        == 404
    )
    assert (
        client.post(
            f"/api/v1/submissions/{sub1_id}/analyse",
            headers={"Authorization": f"Bearer {token_b}"},
            json={"source_code": cpp_buggy},
        ).status_code
        == 404
    )
    assert (
        client.post(
            "/api/v1/feedback",
            headers={"Authorization": f"Bearer {token_b}"},
            json={
                "target_type": "analysis",
                "target_id": body1["id"],
                "label": "useful",
            },
        ).status_code
        == 404
    )

    # User A can upsert feedback idempotently and retrieve it with GET /analysis
    fb1 = client.post(
        "/api/v1/feedback",
        headers={"Authorization": f"Bearer {token_a}"},
        json={
            "target_type": "analysis",
            "target_id": body1["id"],
            "label": "useful",
            "consent_for_eval": True,
        },
    )
    assert fb1.status_code == 201
    assert fb1.json()["label"] == "useful"

    fb2 = client.post(
        "/api/v1/feedback",
        headers={"Authorization": f"Bearer {token_a}"},
        json={
            "target_type": "analysis",
            "target_id": body1["id"],
            "label": "incorrect",
        },
    )
    assert fb2.status_code == 201
    assert fb2.json()["id"] == fb1.json()["id"]
    assert fb2.json()["label"] == "incorrect"

    history_resp = client.get(
        f"/api/v1/submissions/{sub1_id}/analysis",
        headers={"Authorization": f"Bearer {token_a}"},
    )
    assert history_resp.status_code == 200
    assert len(history_resp.json()["history"]) == 1
    assert history_resp.json()["latest"]["feedback"][0]["label"] == "incorrect"


def test_validation_redacts_source_code_and_rate_limit_returns_429() -> None:
    store = InMemoryStore()
    settings = Settings(
        backend_env="test",
        supabase_jwt_secret=TEST_JWT_SECRET,
        supabase_url="https://example.supabase.co",
        analysis_rate_limit_per_minute=2,
    )
    app = create_app(settings)
    app.dependency_overrides[get_store] = lambda: store
    app.dependency_overrides[get_settings] = lambda: settings
    test_client = TestClient(app)

    token_a = make_token(USER_A_ID)
    sub_id = _create_submission(test_client, token_a, ext_id="rate-limit-sub")

    # Exceeding source_code max_length (65536) must redact code in 422 response
    oversized_but_under_req_limit = "A" * 70_000
    bad_resp = test_client.post(
        f"/api/v1/submissions/{sub_id}/analyse",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"source_code": oversized_but_under_req_limit},
    )
    assert bad_resp.status_code == 422
    assert "AAAA" not in bad_resp.text
    assert "[REDACTED_SOURCE_CODE]" in bad_resp.text

    # Rate limit triggers 429 on 3rd request within 60s
    valid_cpp = "class Solution { public: int f(int x) { return x; } };"
    assert (
        test_client.post(
            f"/api/v1/submissions/{sub_id}/analyse",
            headers={"Authorization": f"Bearer {token_a}"},
            json={"source_code": valid_cpp},
        ).status_code
        == 201
    )
    assert (
        test_client.post(
            f"/api/v1/submissions/{sub_id}/analyse",
            headers={"Authorization": f"Bearer {token_a}"},
            json={"source_code": valid_cpp},
        ).status_code
        == 201
    )
    limited = test_client.post(
        f"/api/v1/submissions/{sub_id}/analyse",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"source_code": valid_cpp},
    )
    assert limited.status_code == 429
    assert "Retry-After" in limited.headers


async def test_supabase_store_create_analysis_excludes_raw_code() -> None:
    captured_bodies: list[dict[str, object]] = []
    analysis_id = uuid4()
    sub_id = uuid4()

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/rest/v1/submission_analyses" and request.method == "POST":
            body = json.loads(request.content.decode("utf-8"))
            captured_bodies.append(body)
            return httpx.Response(
                201,
                json=[{**body, "created_at": "2026-12-14T10:00:00Z"}],
            )
        raise AssertionError(f"Unexpected request: {request.method} {request.url}")

    settings = Settings(
        backend_env="test",
        supabase_url="https://example.supabase.co",
        supabase_publishable_key="sb_publishable_test_key",
    )
    sb_store = SupabaseStore(settings, transport=httpx.MockTransport(handler))
    user = AuthenticatedUser(user_id=USER_A_ID, access_token="user-a-jwt")
    submission = SubmissionResponse(
        id=sub_id,
        user_id=USER_A_ID,
        problem_id=TWO_SUM_ID,
        provider="manual",
        external_submission_id="ext-1",
        language="cpp",
        outcome=SubmissionOutcome.WRONG_ANSWER,
        submitted_at=datetime(2026, 12, 14, 10, 0, tzinfo=UTC),
        ingestion_status="recorded",
        metadata={},
        created_at=datetime(2026, 12, 14, 10, 0, tzinfo=UTC),
    )
    secret_code = b"int main() { /* RAW_CODE_NEVER_SENT */ return 0; }"
    artifact = get_language_adapter("cpp").analyse(secret_code)

    created = await sb_store.create_submission_analysis(
        user,
        analysis_id=analysis_id,
        submission=submission,
        artifact=artifact,
    )
    assert created.id == analysis_id
    assert len(captured_bodies) == 1
    assert "source_code" not in captured_bodies[0]
    assert "RAW_CODE_NEVER_SENT" not in json.dumps(captured_bodies[0])
