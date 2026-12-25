"""Regression tests for production rate limits, standard 429 headers, and shared AI quotas."""

from __future__ import annotations

import asyncio
import uuid

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.analysis.providers.base import LlmProviderResult
from app.auth import AuthenticatedUser
from app.config import Settings, get_settings
from app.main import create_app, get_llm_provider, get_mentor_provider, get_store
from app.mentor.policy import (
    MENTOR_PROMPT_VERSION,
    RAG_QA_PROMPT_VERSION,
    MentorAskDraft,
    MentorModelDraft,
)
from app.mentor.provider import MentorAskProviderResult, MentorProviderResult
from app.mentor.service import MentorService
from app.rate_limit import RateLimitExceededError, SlidingWindowRateLimiter
from app.schemas import LlmFeedbackStatus, LlmStructuredFeedback
from app.storage import InMemoryStore
from tests.conftest import TEST_JWT_SECRET, TWO_SUM_ID, USER_A_ID, USER_B_ID, make_token


class _SlowFakeMentorProvider:
    prompt_version = MENTOR_PROMPT_VERSION
    model_version = "fake-gemini-2.5-flash-lite"

    async def generate_hint(self, *, hint_level: int, prompt_payload: str, corrective_retry: bool):
        await asyncio.sleep(0.02)
        return MentorProviderResult(
            status_value="succeeded",
            draft=MentorModelDraft(
                summary="Check loop bounds carefully.",
                hint="- Verify the upper bound condition.\n- Trace an edge array of length 1.",
                cited_chunk_ids=[],
                uncertainties=[],
                next_step_question="What happens at index n?",
            ),
            error_code=None,
            model_version=self.model_version,
            prompt_version=self.prompt_version,
            latency_ms=10,
        )

    async def generate_rag_answer(self, *, prompt_payload: str, corrective_retry: bool):
        await asyncio.sleep(0.02)
        return MentorAskProviderResult(
            status_value="succeeded",
            draft=MentorAskDraft(
                answer="Check your loop invariant and boundary conditions.",
                key_points=["Verify upper bound."],
                cited_chunk_ids=[],
                uncertainties=[],
                follow_up_question="What happens on empty input?",
            ),
            error_code=None,
            model_version=self.model_version,
            prompt_version=RAG_QA_PROMPT_VERSION,
            latency_ms=10,
        )


class _FakeLlmProvider:
    provider_name = "gemini"
    model_version = "fake-gemini-2.5-flash-lite"
    prompt_version = "llm-v2"

    async def generate_feedback(self, **kwargs):
        return LlmProviderResult(
            status_value=LlmFeedbackStatus.SUCCEEDED,
            feedback=LlmStructuredFeedback(
                summary="Verify boundary condition in loop.",
                time_complexity_note="O(n) loop over input.",
                space_complexity_note="O(1) auxiliary space.",
                study_next="Trace array boundaries on length-1 inputs.",
            ),
            error_code=None,
            input_tokens=100,
            output_tokens=50,
            latency_ms=15,
        )


def _assert_429_contract(resp) -> None:
    assert resp.status_code == 429
    body = resp.json()
    assert body["error_code"] == "rate_limit_exceeded"
    assert isinstance(body["retry_after"], int) and body["retry_after"] >= 1
    assert "detail" in body
    assert int(resp.headers["Retry-After"]) >= 1
    assert int(resp.headers["X-RateLimit-Limit"]) >= 1
    assert resp.headers["X-RateLimit-Remaining"] == "0"
    assert int(resp.headers["X-RateLimit-Reset"]) >= 1


def test_mvp_rate_limit_defaults() -> None:
    settings = Settings()
    assert settings.read_rate_limit_per_minute == 60
    assert settings.read_rate_limit_per_day == 2000
    assert settings.analysis_rate_limit_per_minute == 20
    assert settings.analysis_rate_limit_per_day == 100
    assert settings.llm_rate_limit_per_minute == 5
    assert settings.llm_daily_quota_per_user == 20
    assert settings.mentor_daily_quota_per_user == 30
    assert settings.combined_ai_daily_quota_per_user == 45
    assert settings.embedding_rate_limit_per_minute == 10
    assert settings.embedding_rate_limit_per_day == 60
    assert settings.pairing_rate_limit_per_minute == 5
    assert settings.pairing_rate_limit_per_day == 10
    assert settings.account_privacy_rate_limit_per_minute == 3
    assert settings.account_privacy_rate_limit_per_day == 5


def test_sliding_window_resets_after_minute_and_day_and_isolates_users() -> None:
    limiter = SlidingWindowRateLimiter(
        max_requests=2,
        window_seconds=60,
        max_requests_per_day=3,
        day_window_seconds=86_400,
    )
    limiter.check_and_record(USER_A_ID, now=100.0)
    limiter.check_and_record(USER_A_ID, now=110.0)
    with pytest.raises(RateLimitExceededError) as exc_min:
        limiter.check_and_record(USER_A_ID, now=120.0)
    assert int(exc_min.value.headers["Retry-After"]) >= 1

    # User B is unaffected
    limiter.check_and_record(USER_B_ID, now=120.0)

    # After 60s, minute bucket resets; 3rd request at t=172s (past t=110s+60s) hits day cap (3/day)
    limiter.check_and_record(USER_A_ID, now=172.0)
    with pytest.raises(RateLimitExceededError) as exc_day:
        limiter.check_and_record(USER_A_ID, now=173.0)
    assert exc_day.value.limit == 3

    # After 24h, day bucket resets
    limiter.check_and_record(USER_A_ID, now=100.0 + 86_401.0)


def test_read_privacy_and_ip_pairing_claim_limits_and_headers() -> None:
    store = InMemoryStore()
    settings = Settings(
        backend_env="test",
        supabase_jwt_secret=TEST_JWT_SECRET,
        supabase_url="https://example.supabase.co",
        read_rate_limit_per_minute=2,
        account_privacy_rate_limit_per_minute=1,
        pairing_claim_rate_limit_per_minute=2,
    )
    app = create_app(settings)
    app.dependency_overrides[get_store] = lambda: store
    app.dependency_overrides[get_settings] = lambda: settings
    client = TestClient(app)

    tok_a = {"Authorization": f"Bearer {make_token(USER_A_ID)}"}
    tok_b = {"Authorization": f"Bearer {make_token(USER_B_ID)}"}

    # Read limit: 2/min for User A -> 3rd returns 429; User B succeeds
    assert client.get("/api/v1/problems", headers=tok_a).status_code == 200
    assert client.get("/api/v1/problems", headers=tok_a).status_code == 200
    _assert_429_contract(client.get("/api/v1/problems", headers=tok_a))
    assert client.get("/api/v1/problems", headers=tok_b).status_code == 200

    # Privacy limit: 1/min for User A -> 2nd returns 429
    assert client.get("/api/v1/me/export", headers=tok_a).status_code == 200
    _assert_429_contract(client.get("/api/v1/me/export", headers=tok_a))

    # IP-based pairing claim limit: 2/min for IP 203.0.113.10 -> 3rd returns 429; IP .11 succeeds
    # Spoofed leftmost X-Forwarded-For values must NOT bypass the proxy-appended rightmost IP.
    ip1 = {"X-Forwarded-For": "1.1.1.1, 203.0.113.10"}
    ip1_spoofed = {"X-Forwarded-For": "2.2.2.2, 203.0.113.10"}
    ip2 = {"X-Forwarded-For": "203.0.113.11"}
    payload = {"code_id": "missing-code-id-123456"}
    assert (
        client.post("/api/v1/extension/pairing/claim", json=payload, headers=ip1).status_code == 404
    )
    assert (
        client.post(
            "/api/v1/extension/pairing/claim", json=payload, headers=ip1_spoofed
        ).status_code
        == 404
    )
    _assert_429_contract(
        client.post("/api/v1/extension/pairing/claim", json=payload, headers=ip1_spoofed)
    )
    assert (
        client.post("/api/v1/extension/pairing/claim", json=payload, headers=ip2).status_code == 404
    )


def test_combined_ai_quota_blocks_analyse_llm_after_mentor_calls() -> None:
    store = InMemoryStore()
    settings = Settings(
        backend_env="test",
        supabase_jwt_secret=TEST_JWT_SECRET,
        supabase_url="https://example.supabase.co",
        llm_rate_limit_per_minute=20,
        llm_daily_quota_per_user=20,
        mentor_daily_quota_per_user=30,
        combined_ai_daily_quota_per_user=1,
    )
    app = create_app(settings)
    app.dependency_overrides[get_store] = lambda: store
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_mentor_provider] = lambda: _SlowFakeMentorProvider()
    app.dependency_overrides[get_llm_provider] = lambda: _FakeLlmProvider()
    client = TestClient(app)

    headers = {"Authorization": f"Bearer {make_token(USER_A_ID)}"}

    # 1 mentor call uses the 1/1 combined daily AI quota
    hint_resp = client.post(
        "/api/v1/mentor/hint",
        headers=headers,
        json={"problem_id": str(TWO_SUM_ID), "question": "How should I start?"},
    )
    assert hint_resp.status_code == 200

    # Create submission + deterministic analysis, then try analyse-llm -> must hit 429 combined cap
    sub = client.post(
        "/api/v1/submissions",
        headers=headers,
        json={
            "problem_id": str(TWO_SUM_ID),
            "language": "cpp",
            "outcome": "Wrong Answer",
            "external_submission_id": "ext-combined-cap-1",
        },
    )
    assert sub.status_code == 201
    sub_id = sub.json()["id"]
    code = "int f(int n){ return n; }"
    det = client.post(
        f"/api/v1/submissions/{sub_id}/analyse",
        headers=headers,
        json={"language": "cpp", "source_code": code},
    )
    assert det.status_code == 201
    analysis_id = det.json()["id"]

    llm_resp = client.post(
        f"/api/v1/submissions/{sub_id}/analyse-llm",
        headers=headers,
        json={"analysis_id": analysis_id, "source_code": code, "consent_confirmed": True},
    )
    _assert_429_contract(llm_resp)


@pytest.mark.asyncio
async def test_concurrent_requests_cannot_bypass_combined_ai_quota_and_invalid_do_not_charge() -> (
    None
):
    store = InMemoryStore()
    settings = Settings(
        backend_env="test",
        llm_rate_limit_per_minute=2,
        mentor_daily_quota_per_user=10,
        combined_ai_daily_quota_per_user=1,
    )
    service = MentorService(
        store,
        settings=settings,
        mentor_provider=_SlowFakeMentorProvider(),
    )
    user = AuthenticatedUser(user_id=USER_A_ID, email="a@example.com", access_token="test-token")

    # Invalid 404 session and 422 short question must NOT consume the 2/min rate limit
    with pytest.raises(HTTPException):
        await service.request_hint(user, problem_id=TWO_SUM_ID, session_id=uuid.uuid4())
    with pytest.raises(HTTPException):
        await service.answer_rag_question(user, question="hi")

    # Fire 2 concurrent RAG ask requests when combined_ai_daily_quota_per_user == 1:
    # per-user lock serializes quota check -> exactly 1 succeeds and 1 gets 429
    r1, r2 = await asyncio.gather(
        service.answer_rag_question(user, question="Why do I get off-by-one errors?"),
        service.answer_rag_question(user, question="How do I fix binary search bounds?"),
        return_exceptions=True,
    )
    successes = [r for r in (r1, r2) if not isinstance(r, BaseException)]
    failures = [r for r in (r1, r2) if isinstance(r, RateLimitExceededError)]
    assert len(successes) == 1
    assert len(failures) == 1
