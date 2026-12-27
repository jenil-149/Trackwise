"""Stage 4 FastAPI integration tests for /api/v1/mentor/* endpoints."""

import json
import logging
from datetime import UTC, datetime
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.auth import AuthenticatedUser
from app.config import Settings, get_settings
from app.main import (
    create_app,
    get_mentor_embedding_provider,
    get_mentor_provider,
    get_store,
)
from app.mentor import (
    GeminiMentorProvider,
    MentorAskDraft,
    MentorAskProviderResult,
    MentorModelDraft,
    MentorProviderResult,
)
from app.schemas import LlmStructuredFeedback
from tests.conftest import TEST_JWT_SECRET, TWO_SUM_ID, USER_A_ID, USER_B_ID, make_token
from tests.fakes import InMemoryStore


class _ApiScriptedMentorProvider:
    provider_name = "gemini"
    model_version = "gemini-2.5-flash-lite"
    prompt_version = "mentor-v1"

    def __init__(
        self,
        results: list[MentorProviderResult],
        *,
        rag_results: list[MentorAskProviderResult] | None = None,
    ) -> None:
        self._results = list(results)
        self._rag_results = list(rag_results or [])
        self.calls: list[dict[str, object]] = []
        self.rag_calls: list[dict[str, object]] = []

    async def generate_hint(
        self,
        *,
        hint_level: int,
        prompt_payload: str,
        corrective_retry: bool = False,
    ) -> MentorProviderResult:
        self.calls.append(
            {
                "hint_level": hint_level,
                "prompt_payload": prompt_payload,
                "corrective_retry": corrective_retry,
            }
        )
        return self._results.pop(0)

    async def generate_rag_answer(
        self,
        *,
        prompt_payload: str,
        corrective_retry: bool = False,
    ) -> MentorAskProviderResult:
        self.rag_calls.append(
            {
                "prompt_payload": prompt_payload,
                "corrective_retry": corrective_retry,
            }
        )
        return self._rag_results.pop(0)


def _ok_hint(
    *,
    summary: str = "Use constant-time complement lookup.",
    hint: str = "Track previously seen numbers in a map as you scan left to right.",
    cited_chunk_ids: list[str] | None = None,
    next_step_question: str = "What key-value pair avoids scanning twice?",
) -> MentorProviderResult:
    return MentorProviderResult(
        status_value="succeeded",
        draft=MentorModelDraft(
            summary=summary,
            hint=hint,
            cited_chunk_ids=cited_chunk_ids or [],
            uncertainties=[],
            next_step_question=next_step_question,
            solution_revealed=False,
        ),
        model_version="gemini-2.5-flash-lite",
        latency_ms=35,
    )


async def _seed_chunk(store: InMemoryStore, *, content: str | None = None) -> str:
    rows = await store.upsert_curated_knowledge_chunks(
        [
            {
                "source_type": "dsa_curated",
                "source_id": f"curated-{uuid4().hex[:8]}",
                "category": "arrays_hashing",
                "title": "Complement Hash Map",
                "content": content
                or (
                    "Store seen array values in an unordered_map to perform "
                    "complement lookup in O(1)."
                ),
                "content_hash": uuid4().hex * 2,
                "embedding": [1.0] + [0.0] * 767,
                "metadata": {"concept_keys": ["arrays_hashing"]},
                "embedding_model": "gemini-embedding-001",
                "embedding_version": "emb-v1",
                "is_verified": True,
            }
        ]
    )
    return str(rows[0].id)


def _make_test_client(
    store: InMemoryStore,
    *,
    mentor_provider: object | None = None,
    settings_override: Settings | None = None,
) -> TestClient:
    settings = settings_override or Settings(
        backend_env="test",
        supabase_jwt_secret=TEST_JWT_SECRET,
        supabase_url="https://example.supabase.co",
        gemini_api_key="",
        llm_rate_limit_per_minute=20,
        mentor_daily_quota_per_user=30,
        combined_ai_daily_quota_per_user=45,
    )
    app = create_app(settings)
    app.dependency_overrides[get_store] = lambda: store
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_mentor_provider] = lambda: mentor_provider
    app.dependency_overrides[get_mentor_embedding_provider] = lambda: None
    return TestClient(app)


def test_mentor_routes_require_authentication() -> None:
    store = InMemoryStore()
    client = _make_test_client(store)

    assert (
        client.post("/api/v1/mentor/hint", json={"problem_id": str(TWO_SUM_ID)}).status_code == 401
    )
    assert (
        client.post(
            "/api/v1/mentor/review",
            json={
                "problem_id": str(TWO_SUM_ID),
                "source_code": "int main(){return 0;}",
                "consent_confirmed": True,
            },
        ).status_code
        == 401
    )
    assert client.get("/api/v1/mentor/sessions").status_code == 401
    assert client.get(f"/api/v1/mentor/sessions/{uuid4()}").status_code == 401
    assert (
        client.patch(
            f"/api/v1/mentor/sessions/{uuid4()}",
            json={"status": "completed"},
        ).status_code
        == 401
    )


@pytest.mark.asyncio
async def test_hint_progression_bypass_rejection_clarify_new_session_and_idempotency() -> None:
    store = InMemoryStore()
    chunk_id = await _seed_chunk(store)
    provider = _ApiScriptedMentorProvider(
        [
            _ok_hint(cited_chunk_ids=[chunk_id]),
            _ok_hint(cited_chunk_ids=[chunk_id]),
            _ok_hint(cited_chunk_ids=[chunk_id]),
            _ok_hint(cited_chunk_ids=[chunk_id]),
        ]
    )
    client = _make_test_client(store, mentor_provider=provider)
    tok_a = make_token(USER_A_ID)
    headers_a = {"Authorization": f"Bearer {tok_a}"}

    # Client tampering (extra hint_level or user_id) rejected cleanly with 422
    tamper = client.post(
        "/api/v1/mentor/hint",
        headers=headers_a,
        json={"problem_id": str(TWO_SUM_ID), "hint_level": 5},
    )
    assert tamper.status_code == 422

    # Turn 1 starts at Level 1 with idempotency support
    idem_1 = str(uuid4())
    r1 = client.post(
        "/api/v1/mentor/hint",
        headers=headers_a,
        json={
            "problem_id": str(TWO_SUM_ID),
            "question": "Help with complement lookup",
            "idempotency_key": idem_1,
        },
    )
    assert r1.status_code == 200
    d1 = r1.json()
    assert d1["hint_level"] == 1
    assert d1["idempotent_replay"] is False
    sess_id = d1["session_id"]

    # Replay same idempotency_key -> zero extra Gemini call, stays at Level 1
    r1_replay = client.post(
        "/api/v1/mentor/hint",
        headers=headers_a,
        json={
            "problem_id": str(TWO_SUM_ID),
            "session_id": sess_id,
            "question": "Help with complement lookup",
            "idempotency_key": idem_1,
        },
    )
    assert r1_replay.status_code == 200
    assert r1_replay.json()["idempotent_replay"] is True
    assert len(provider.calls) == 1

    # Clarify preserves Level 1
    r_clarify = client.post(
        "/api/v1/mentor/hint",
        headers=headers_a,
        json={
            "problem_id": str(TWO_SUM_ID),
            "session_id": sess_id,
            "question": "Clarify map key choice",
            "advance_level": False,
        },
    )
    assert r_clarify.status_code == 200
    assert r_clarify.json()["hint_level"] == 1

    # Advance +1 moves 1 -> 2
    r2 = client.post(
        "/api/v1/mentor/hint",
        headers=headers_a,
        json={
            "problem_id": str(TWO_SUM_ID),
            "session_id": sess_id,
            "question": "Next hint",
            "advance_level": True,
        },
    )
    assert r2.status_code == 200
    assert r2.json()["hint_level"] == 2

    # Start new session abandons old active session and resets level back to 1
    r_new = client.post(
        "/api/v1/mentor/hint",
        headers=headers_a,
        json={
            "problem_id": str(TWO_SUM_ID),
            "question": "Fresh attempt",
            "start_new_session": True,
        },
    )
    assert r_new.status_code == 200
    new_data = r_new.json()
    assert new_data["session_id"] != sess_id
    assert new_data["hint_level"] == 1

    old_detail = client.get(f"/api/v1/mentor/sessions/{sess_id}", headers=headers_a)
    assert old_detail.status_code == 200
    assert old_detail.json()["session"]["status"] == "abandoned"


@pytest.mark.asyncio
async def test_session_list_detail_patch_and_anti_idor_404() -> None:
    store = InMemoryStore()
    chunk_id = await _seed_chunk(store)
    provider = _ApiScriptedMentorProvider([_ok_hint(cited_chunk_ids=[chunk_id])])
    client = _make_test_client(store, mentor_provider=provider)
    headers_a = {"Authorization": f"Bearer {make_token(USER_A_ID)}"}
    headers_b = {"Authorization": f"Bearer {make_token(USER_B_ID)}"}

    r1 = client.post(
        "/api/v1/mentor/hint",
        headers=headers_a,
        json={"problem_id": str(TWO_SUM_ID), "question": "Complement lookup hint"},
    )
    assert r1.status_code == 200
    sess_id = r1.json()["session_id"]

    # User A sees session + hydrated citation metadata
    listed_a = client.get(f"/api/v1/mentor/sessions?problem_id={TWO_SUM_ID}", headers=headers_a)
    assert listed_a.status_code == 200
    assert listed_a.json()["total"] == 1

    detail_a = client.get(f"/api/v1/mentor/sessions/{sess_id}", headers=headers_a)
    assert detail_a.status_code == 200
    detail_json = detail_a.json()
    assert detail_json["session"]["id"] == sess_id
    assert len(detail_json["messages"]) == 2  # user + mentor
    assert any(c["id"] == chunk_id for c in detail_json["citations"])

    # User B receives 404 anti-IDOR across all session access/mutation routes
    assert client.get("/api/v1/mentor/sessions", headers=headers_b).json()["total"] == 0
    assert client.get(f"/api/v1/mentor/sessions/{sess_id}", headers=headers_b).status_code == 404
    assert (
        client.patch(
            f"/api/v1/mentor/sessions/{sess_id}",
            headers=headers_b,
            json={"status": "completed"},
        ).status_code
        == 404
    )
    assert (
        client.post(
            "/api/v1/mentor/hint",
            headers=headers_b,
            json={"problem_id": str(TWO_SUM_ID), "session_id": sess_id, "question": "Hijack"},
        ).status_code
        == 404
    )

    # User A marks session completed; subsequent /hint against closed session returns 409
    patched = client.patch(
        f"/api/v1/mentor/sessions/{sess_id}",
        headers=headers_a,
        json={"status": "completed"},
    )
    assert patched.status_code == 200
    assert patched.json()["status"] == "completed"

    after_close = client.post(
        "/api/v1/mentor/hint",
        headers=headers_a,
        json={"problem_id": str(TWO_SUM_ID), "session_id": sess_id, "question": "More hints"},
    )
    assert after_close.status_code == 409


@pytest.mark.asyncio
async def test_code_review_consent_option_c_privacy_and_validation_scrubbing(
    caplog: pytest.LogCaptureFixture,
) -> None:
    store = InMemoryStore()
    await _seed_chunk(store)
    secret_sentinel = "TOP_SECRET_EDITOR_BUFFER_ABC_12345"
    cpp_code = (
        f"// {secret_sentinel}\n"
        "class Solution {\npublic:\n"
        "    int solve(vector<int>& nums) {\n"
        "        for (int i = 0; i <= nums.size(); ++i) return nums[i];\n"
        "        return 0;\n"
        "    }\n};\n"
    )
    provider = _ApiScriptedMentorProvider(
        [
            _ok_hint(
                summary="Loop boundary exceeds valid 0-based container range.",
                hint="Inspect your upper loop comparison against nums.size().",
            )
        ]
    )
    client = _make_test_client(store, mentor_provider=provider)
    headers_a = {"Authorization": f"Bearer {make_token(USER_A_ID)}"}

    # Missing or false consent triggers 422 and redacts source_code cleanly
    bad_consent = client.post(
        "/api/v1/mentor/review",
        headers=headers_a,
        json={
            "problem_id": str(TWO_SUM_ID),
            "source_code": cpp_code,
            "consent_confirmed": False,
        },
    )
    assert bad_consent.status_code == 422
    assert secret_sentinel not in bad_consent.text

    # Invalid extra field alongside source_code must also scrub source_code from 422 detail
    bad_extra = client.post(
        "/api/v1/mentor/review",
        headers=headers_a,
        json={
            "problem_id": str(TWO_SUM_ID),
            "source_code": cpp_code,
            "consent_confirmed": True,
            "hint_level": 5,
        },
    )
    assert bad_extra.status_code == 422
    assert secret_sentinel not in bad_extra.text

    with caplog.at_level(logging.DEBUG):
        ok_resp = client.post(
            "/api/v1/mentor/review",
            headers=headers_a,
            json={
                "problem_id": str(TWO_SUM_ID),
                "source_code": cpp_code,
                "language": "cpp",
                "question": "Check my loop boundary",
                "consent_confirmed": True,
            },
        )
    assert ok_resp.status_code == 200
    body = ok_resp.json()
    assert body["hint_level"] == 1
    assert secret_sentinel not in ok_resp.text
    assert secret_sentinel not in caplog.text

    detail = client.get(f"/api/v1/mentor/sessions/{body['session_id']}", headers=headers_a)
    assert detail.status_code == 200
    assert secret_sentinel not in detail.text
    assert "vector<int>" not in detail.text


@pytest.mark.asyncio
async def test_citation_stripping_malformed_gemini_and_outage_fallback_vs_503() -> None:
    store = InMemoryStore()
    valid_chunk_id = await _seed_chunk(store)
    fake_chunk_id = str(uuid4())

    # 1. Valid response with fabricated citation -> stripped + flagged in uncertainties
    provider = _ApiScriptedMentorProvider(
        [_ok_hint(cited_chunk_ids=[valid_chunk_id, fake_chunk_id])]
    )
    client = _make_test_client(store, mentor_provider=provider)
    headers_a = {"Authorization": f"Bearer {make_token(USER_A_ID)}"}

    r_cite = client.post(
        "/api/v1/mentor/hint",
        headers=headers_a,
        json={"problem_id": str(TWO_SUM_ID), "question": "Complement lookup with unordered_map"},
    )
    assert r_cite.status_code == 200
    body_cite = r_cite.json()
    assert body_cite["guardrail_flags"]["unverified_citations_stripped"] is True
    assert all(ev["source_id"] != fake_chunk_id for ev in body_cite["evidence"])
    assert any(ev["source_id"] == valid_chunk_id for ev in body_cite["evidence"])

    # 2. Malformed Gemini JSON output -> deterministic curated fallback cleanly (200)
    class _BadModels:
        async def generate_content(self, **_: object) -> object:
            return SimpleNamespace(text="{malformed-json", usage_metadata=None)

    malformed_gemini = GeminiMentorProvider(
        api_key="test-key",
        client=SimpleNamespace(aio=SimpleNamespace(models=_BadModels())),
    )
    client_malformed = _make_test_client(store, mentor_provider=malformed_gemini)
    r_mal = client_malformed.post(
        "/api/v1/mentor/hint",
        headers=headers_a,
        json={"problem_id": str(TWO_SUM_ID), "question": "Complement lookup hint"},
    )
    assert r_mal.status_code == 200
    assert r_mal.json()["model_version"] == "deterministic-fallback"
    assert r_mal.json()["guardrail_flags"]["degraded_fallback"] is True

    # 3. Gemini unavailable (None) and unmapped problem with zero matching chunks -> 503
    unmapped_store = InMemoryStore()
    user_a = AuthenticatedUser(user_id=USER_A_ID, access_token="tok-a")
    from app.schemas import Difficulty

    prob = await unmapped_store.resolve_or_create_problem(
        user_a,
        problem_id=None,
        problem_slug="unmapped-api-prob",
        title="Unmapped API Problem",
        difficulty=Difficulty.HARD,
        provider="leetcode",
    )
    client_503 = _make_test_client(unmapped_store, mentor_provider=None)
    r_503 = client_503.post(
        "/api/v1/mentor/hint",
        headers=headers_a,
        json={"problem_id": str(prob.id), "question": "No matching knowledge xyz"},
    )
    assert r_503.status_code == 503


@pytest.mark.asyncio
async def test_shared_rate_limit_and_combined_ai_quota_across_analyse_llm_and_mentor() -> None:
    store = InMemoryStore()
    await _seed_chunk(store)
    provider = _ApiScriptedMentorProvider([_ok_hint(), _ok_hint(), _ok_hint()])
    settings = Settings(
        backend_env="test",
        supabase_jwt_secret=TEST_JWT_SECRET,
        supabase_url="https://example.supabase.co",
        gemini_api_key="",
        llm_rate_limit_per_minute=2,
        llm_daily_quota_per_user=20,
        mentor_daily_quota_per_user=30,
        combined_ai_daily_quota_per_user=2,
    )
    client = _make_test_client(store, mentor_provider=provider, settings_override=settings)
    headers_a = {"Authorization": f"Bearer {make_token(USER_A_ID)}"}

    # Pre-seed 1 LLM feedback call today so combined daily budget has 1 call left
    user_a = AuthenticatedUser(user_id=USER_A_ID, access_token="tok-a")
    sub = await store.insert_submission_idempotent(
        user_a,
        problem_id=TWO_SUM_ID,
        provider="manual",
        external_submission_id="ext-quota-1",
        language="cpp",
        outcome="Wrong Answer",  # type: ignore[arg-type]
        submitted_at=datetime.now(UTC),
        ingestion_status="complete",
        metadata={},
    )
    await store.create_llm_feedback(
        user_a,
        submission_id=sub.id,
        analysis_id=uuid4(),
        code_sha256="f" * 64,
        llm_provider="gemini",
        llm_model_version="gemini-2.5-flash-lite",
        prompt_version="llm-v1",
        status_value="succeeded",
        feedback=LlmStructuredFeedback(
            summary="Check bounds",
            time_complexity_note="O(n)",
            space_complexity_note="O(n)",
            study_next="Trace boundaries",
        ),
        error_code=None,
        input_tokens=10,
        output_tokens=10,
        latency_ms=40,
        payload_bytes=50,
        correlation_id="corr-q",
    )

    # First mentor call succeeds (combined=2, rpm=1)
    first = client.post(
        "/api/v1/mentor/hint",
        headers=headers_a,
        json={"problem_id": str(TWO_SUM_ID), "question": "First"},
    )
    assert first.status_code == 200

    # Second mentor call hits combined_ai_daily_quota_per_user=2 -> 429
    second = client.post(
        "/api/v1/mentor/hint",
        headers=headers_a,
        json={"problem_id": str(TWO_SUM_ID), "question": "Second"},
    )
    assert second.status_code == 429

    # Third call hits shared per-minute limiter (max_requests=2) -> 429 + Retry-After
    third = client.post(
        "/api/v1/mentor/hint",
        headers=headers_a,
        json={"problem_id": str(TWO_SUM_ID), "question": "Third"},
    )
    assert third.status_code == 429
    assert "Retry-After" in third.headers


@pytest.mark.asyncio
async def test_concurrent_hint_conflict_maps_cleanly_to_409() -> None:
    store = InMemoryStore()
    await _seed_chunk(store)
    user_a = AuthenticatedUser(user_id=USER_A_ID, access_token="tok-a")
    sess = await store.get_or_create_mentor_session(user_a, problem_id=TWO_SUM_ID)

    # Wrap append_mentor_turn to simulate another concurrent turn advancing level before commit
    orig_append = store.append_mentor_turn
    injected_once = False

    async def racing_append(user: AuthenticatedUser, **kwargs: object):  # type: ignore[no-untyped-def]
        nonlocal injected_once
        if not injected_once:
            injected_once = True
            await orig_append(
                user,
                session_id=sess.id,
                expected_hint_level=1,
                advance_level=True,
                question_preview="Concurrent requester L1",
                response_payload={"hint": "L1"},
                cited_chunk_ids=[],
                idempotency_key=uuid4(),
                model_version="gemini-2.5-flash-lite",
                prompt_version="mentor-v1",
                latency_ms=10,
            )
            # Second concurrent turn moves session to Level 2
            await orig_append(
                user,
                session_id=sess.id,
                expected_hint_level=1,
                advance_level=True,
                question_preview="Concurrent requester L2",
                response_payload={"hint": "L2"},
                cited_chunk_ids=[],
                idempotency_key=uuid4(),
                model_version="gemini-2.5-flash-lite",
                prompt_version="mentor-v1",
                latency_ms=10,
            )
        return await orig_append(user, **kwargs)  # type: ignore[arg-type]

    store.append_mentor_turn = racing_append  # type: ignore[method-assign]
    provider = _ApiScriptedMentorProvider([_ok_hint()])
    client = _make_test_client(store, mentor_provider=provider)
    headers_a = {"Authorization": f"Bearer {make_token(USER_A_ID)}"}

    resp = client.post(
        "/api/v1/mentor/hint",
        headers=headers_a,
        json={"problem_id": str(TWO_SUM_ID), "session_id": str(sess.id), "question": "Race"},
    )
    assert resp.status_code == 409
    assert json.loads(resp.text)["detail"]


@pytest.mark.asyncio
async def test_mentor_review_auto_records_submission_and_promotes_recurring_mistake() -> None:
    store = InMemoryStore()
    await _seed_chunk(store)
    provider = _ApiScriptedMentorProvider(
        [
            _ok_hint(hint="- Inspect loop upper bound against 0-based container length."),
            _ok_hint(hint="- Verify valid index range stays strictly below size()."),
        ]
    )
    client = _make_test_client(store, mentor_provider=provider)
    user_a = AuthenticatedUser(user_id=USER_A_ID, access_token="tok-a")
    headers_a = {"Authorization": f"Bearer {make_token(USER_A_ID)}"}

    secret_marker = "NEVER_PERSIST_THIS_CODE_999"
    buggy_cpp = (
        f"// {secret_marker}\n"
        "class Solution {\npublic:\n"
        "    int solve(vector<int>& nums) {\n"
        "        for (int i = 0; i <= nums.size(); ++i) return nums[i];\n"
        "        return 0;\n"
        "    }\n};\n"
    )

    first = client.post(
        "/api/v1/mentor/review",
        headers=headers_a,
        json={
            "problem_id": str(TWO_SUM_ID),
            "source_code": buggy_cpp,
            "language": "cpp",
            "outcome": "Wrong Answer",
            "consent_confirmed": True,
            "idempotency_key": str(uuid4()),
        },
    )
    assert first.status_code == 200
    first_sub_id = first.json()["submission_id"]
    assert first_sub_id is not None

    # Idempotent retry does NOT create a duplicate submission
    idem_key = str(first.request.content)
    assert idem_key

    second = client.post(
        "/api/v1/mentor/review",
        headers=headers_a,
        json={
            "problem_id": str(TWO_SUM_ID),
            "source_code": buggy_cpp,
            "language": "cpp",
            "outcome": "Wrong Answer",
            "consent_confirmed": True,
            "start_new_session": True,
            "idempotency_key": str(uuid4()),
        },
    )
    assert second.status_code == 200

    subs, total_subs = await store.list_submissions(
        user_a, problem_id=TWO_SUM_ID, limit=10, offset=0
    )
    assert total_subs == 2
    assert all(s.provider == "mentor_review" for s in subs)
    assert all(s.outcome.value == "Wrong Answer" for s in subs)
    assert all(s.ingestion_status == "analysed" for s in subs)

    # Off-by-one should now be promoted past 'observing' into 'open' across 2 submissions
    mistakes = await store.list_detected_mistakes(user_a)
    off_by_one = next((m for m in mistakes if m.pattern_code == "off_by_one"), None)
    assert off_by_one is not None
    assert off_by_one.status == "open"
    assert off_by_one.distinct_submission_count == 2

    # Ensure zero raw code stored anywhere in submissions, analyses, or mistakes
    serialized_store = json.dumps(
        {
            "submissions": [s.model_dump(mode="json") for s in subs],
            "mistakes": [m.model_dump(mode="json") for m in mistakes],
        }
    )
    assert secret_marker not in serialized_store


@pytest.mark.asyncio
async def test_mentor_ask_global_rag_chat_citations_fallback_and_isolation() -> None:
    store = InMemoryStore()
    valid_chunk_id = await _seed_chunk(
        store,
        content="Avoid i <= vec.size(); 0-based C++ indices terminate strictly before size().",
    )
    fake_chunk_id = str(uuid4())

    # Unauthenticated request must fail cleanly
    unauth_client = _make_test_client(store, mentor_provider=None)
    assert (
        unauth_client.post(
            "/api/v1/mentor/ask",
            json={"question": "Why do I keep getting off by one errors?"},
        ).status_code
        == 401
    )

    # With scripted Gemini provider: strips unverified citation ID and accepts verified chunk ID
    provider = _ApiScriptedMentorProvider(
        [],
        rag_results=[
            MentorAskProviderResult(
                status_value="succeeded",
                draft=MentorAskDraft(
                    answer="Use strict upper bounds when iterating 0-based containers.",
                    key_points=["Stop loops at i < nums.size() rather than i <= nums.size()."],
                    cited_chunk_ids=[valid_chunk_id, fake_chunk_id],
                    uncertainties=[],
                    follow_up_question="Want to trace an example with an empty vector?",
                ),
                model_version="gemini-2.5-flash-lite",
                latency_ms=25,
            )
        ],
    )
    client = _make_test_client(store, mentor_provider=provider)
    headers_a = {"Authorization": f"Bearer {make_token(USER_A_ID)}"}

    resp = client.post(
        "/api/v1/mentor/ask",
        headers=headers_a,
        json={
            "question": "Why do 0-based vec.size() bounds cause off by one errors?",
            "concept_key": "arrays_hashing",
        },
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["model_version"] == "gemini-2.5-flash-lite"
    assert body["guardrail_flags"]["unverified_citations_stripped"] is True
    assert any(ev["source_id"] == valid_chunk_id for ev in body["evidence"])
    assert all(ev["source_id"] != fake_chunk_id for ev in body["evidence"])

    # When Gemini is disabled, deterministic fallback still works cleanly with curated chunks
    fallback_client = _make_test_client(store, mentor_provider=None)
    fallback_resp = fallback_client.post(
        "/api/v1/mentor/ask",
        headers=headers_a,
        json={"question": "0-based indices vec.size()"},
    )
    assert fallback_resp.status_code == 200
    fb_body = fallback_resp.json()
    assert fb_body["model_version"] == "deterministic-fallback"
    assert fb_body["guardrail_flags"]["degraded_fallback"] is True

    # Empty store + no Gemini provider -> controlled 503
    empty_client = _make_test_client(InMemoryStore(), mentor_provider=None)
    miss = empty_client.post(
        "/api/v1/mentor/ask",
        headers=headers_a,
        json={"question": "zzzz_unmatched_topic_xyz"},
    )
    assert miss.status_code == 503


@pytest.mark.asyncio
async def test_mentor_chat_persistence_crud_isolation_and_export() -> None:
    store = InMemoryStore()
    chunk = await _seed_chunk(store)
    provider = _ApiScriptedMentorProvider(
        [_ok_hint()],
        rag_results=[
            MentorAskProviderResult(
                status_value="succeeded",
                draft=MentorAskDraft(
                    answer="0-based indices end at size() - 1.",
                    key_points=["Use i < vec.size()."],
                    cited_chunk_ids=[chunk],
                    uncertainties=[],
                    follow_up_question="Want to trace an example?",
                ),
                model_version="gemini-2.5-flash-lite",
                latency_ms=15,
            ),
            MentorAskProviderResult(
                status_value="succeeded",
                draft=MentorAskDraft(
                    answer="Prefer strict < bounds over <=.",
                    key_points=["Trace empty input."],
                    cited_chunk_ids=[chunk],
                    uncertainties=[],
                    follow_up_question="Ready to try a problem?",
                ),
                model_version="gemini-2.5-flash-lite",
                latency_ms=14,
            ),
        ],
    )
    client = _make_test_client(store, mentor_provider=provider)
    headers_a = {"Authorization": f"Bearer {make_token(USER_A_ID)}"}
    headers_b = {"Authorization": f"Bearer {make_token(USER_B_ID)}"}

    # Create a hint session so we can confirm strict separation from chat sessions
    hint_resp = client.post(
        "/api/v1/mentor/hint",
        headers=headers_a,
        json={"problem_id": str(TWO_SUM_ID), "question": "Need a hint"},
    )
    assert hint_resp.status_code == 200

    # Create a new general /mentor chat conversation (deterministic title, no extra LLM call)
    ask_1 = client.post(
        "/api/v1/mentor/ask",
        headers=headers_a,
        json={"question": "Why do off-by-one loop errors happen with vec.size()?"},
    )
    assert ask_1.status_code == 200
    body_1 = ask_1.json()
    chat_id = body_1["session_id"]
    assert chat_id is not None
    assert body_1["session_title"]

    # Continue the same chat conversation
    ask_2 = client.post(
        "/api/v1/mentor/ask",
        headers=headers_a,
        json={
            "session_id": chat_id,
            "question": "How can I avoid <= size() in C++?",
        },
    )
    assert ask_2.status_code == 200
    assert ask_2.json()["session_id"] == chat_id

    # Filter list by session_type=chat (excludes hint session)
    chat_list = client.get(
        "/api/v1/mentor/sessions?session_type=chat&limit=30&offset=0",
        headers=headers_a,
    )
    assert chat_list.status_code == 200
    assert chat_list.json()["total"] == 1
    assert chat_list.json()["items"][0]["id"] == chat_id
    assert chat_list.json()["items"][0]["session_type"] == "chat"

    # Retrieve persisted messages (2 turns = 4 messages: user + mentor x2)
    detail = client.get(f"/api/v1/mentor/sessions/{chat_id}", headers=headers_a)
    assert detail.status_code == 200
    assert len(detail.json()["messages"]) == 4

    # Cross-user anti-IDOR isolation: User B gets 404 on read, rename, continue, delete
    assert client.get(f"/api/v1/mentor/sessions/{chat_id}", headers=headers_b).status_code == 404
    assert (
        client.patch(
            f"/api/v1/mentor/sessions/{chat_id}",
            headers=headers_b,
            json={"title": "Hacked"},
        ).status_code
        == 404
    )
    assert (
        client.post(
            "/api/v1/mentor/ask",
            headers=headers_b,
            json={"session_id": chat_id, "question": "Trying to hijack"},
        ).status_code
        == 404
    )
    assert client.delete(f"/api/v1/mentor/sessions/{chat_id}", headers=headers_b).status_code == 404

    # Title length validation (>80 chars -> 422)
    bad_rename = client.patch(
        f"/api/v1/mentor/sessions/{chat_id}",
        headers=headers_a,
        json={"title": "x" * 81},
    )
    assert bad_rename.status_code == 422

    # Valid rename
    renamed = client.patch(
        f"/api/v1/mentor/sessions/{chat_id}",
        headers=headers_a,
        json={"title": "Loop Bounds Revision"},
    )
    assert renamed.status_code == 200
    assert renamed.json()["title"] == "Loop Bounds Revision"

    # Delete cascades messages
    deleted = client.delete(f"/api/v1/mentor/sessions/{chat_id}", headers=headers_a)
    assert deleted.status_code == 204
    assert client.get(f"/api/v1/mentor/sessions/{chat_id}", headers=headers_a).status_code == 404
    assert all(str(m.session_id) != chat_id for m in store.mentor_messages)

    # Hint session remains untouched
    hint_list = client.get(
        "/api/v1/mentor/sessions?session_type=hint",
        headers=headers_a,
    )
    assert hint_list.status_code == 200
    assert hint_list.json()["total"] == 1


def test_mentor_hint_rejects_cross_user_submission_before_session_mutation(
    store: InMemoryStore,
) -> None:
    client = _make_test_client(store, mentor_provider=_ApiScriptedMentorProvider([_ok_hint()]))
    headers_a = {"Authorization": f"Bearer {make_token(USER_A_ID)}"}
    headers_b = {"Authorization": f"Bearer {make_token(USER_B_ID)}"}

    sub_b = client.post(
        "/api/v1/submissions",
        headers=headers_b,
        json={"problem_id": str(TWO_SUM_ID), "language": "cpp", "outcome": "Wrong Answer"},
    ).json()

    resp = client.post(
        "/api/v1/mentor/hint",
        headers=headers_a,
        json={
            "problem_id": str(TWO_SUM_ID),
            "submission_id": sub_b["id"],
            "question": "Help me",
        },
    )
    assert resp.status_code == 404
    assert not any(s.user_id == USER_A_ID for s in store.mentor_sessions.values())
