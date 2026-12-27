"""MockTransport tests for SupabaseStore and regression checks for InMemoryStore."""

from uuid import UUID

import httpx

from app.auth import AuthenticatedUser
from app.config import Settings
from app.schemas import Difficulty, ProblemStatus
from app.storage import SupabaseStore
from tests.conftest import USER_A_ID
from tests.fakes import InMemoryStore


def _test_settings() -> Settings:
    return Settings(
        backend_env="test",
        supabase_url="https://example.supabase.co",
        supabase_publishable_key="sb_publishable_test",
        supabase_service_role_key="sb_secret_test",
    )


def _test_user() -> AuthenticatedUser:
    return AuthenticatedUser(user_id=USER_A_ID, access_token="user-jwt-token")


async def test_supabase_list_problems_applies_db_concept_filter_and_exact_total() -> None:
    captured_requests: list[httpx.Request] = []
    prob_id = "00000000-0000-0000-0000-000000000101"
    c1_id = "00000000-0000-0000-0000-000000000201"
    c2_id = "00000000-0000-0000-0000-000000000202"

    def handler(request: httpx.Request) -> httpx.Response:
        captured_requests.append(request)
        if request.url.path == "/rest/v1/problems":
            return httpx.Response(
                200,
                headers={"content-range": "1-1/5"},
                json=[
                    {
                        "id": prob_id,
                        "provider": "leetcode",
                        "external_id": "1",
                        "slug": "two-sum",
                        "title": "Two Sum",
                        "difficulty": "Easy",
                        "external_url": "https://leetcode.com/problems/two-sum/",
                        "problem_concepts": [
                            {
                                "concepts": {
                                    "id": c1_id,
                                    "key": "arrays_hashing",
                                    "name": "Arrays & Hashing",
                                    "description": None,
                                }
                            },
                            {
                                "concepts": {
                                    "id": c2_id,
                                    "key": "two_pointers",
                                    "name": "Two Pointers",
                                    "description": None,
                                }
                            },
                        ],
                        "filter_pc": [{"concepts": {"key": "arrays_hashing"}}],
                    }
                ],
            )
        if request.url.path == "/rest/v1/user_problem_status":
            return httpx.Response(
                200,
                json=[{"problem_id": prob_id, "status": "Solved"}],
            )
        raise AssertionError(f"Unexpected request path: {request.url.path}")

    store = SupabaseStore(_test_settings(), transport=httpx.MockTransport(handler))
    items, total = await store.list_problems(
        _test_user(),
        query=None,
        difficulty=Difficulty.EASY,
        concept_key="arrays_hashing",
        limit=1,
        offset=1,
    )

    assert len(items) == 1
    assert total == 5
    assert items[0].user_status == ProblemStatus.SOLVED
    assert [c.key for c in items[0].concepts] == ["arrays_hashing", "two_pointers"]

    problems_req = captured_requests[0]
    select_param = problems_req.url.params["select"]
    assert "filter_pc:problem_concepts!inner(concepts!inner(key))" in select_param
    assert problems_req.url.params["filter_pc.concepts.key"] == "eq.arrays_hashing"
    assert problems_req.url.params["difficulty"] == "eq.Easy"
    assert problems_req.url.params["limit"] == "1"
    assert problems_req.url.params["offset"] == "1"


async def test_supabase_list_problems_without_concept_omits_inner_filter() -> None:
    captured_requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured_requests.append(request)
        if request.url.path == "/rest/v1/problems":
            return httpx.Response(200, headers={"content-range": "*/0"}, json=[])
        if request.url.path == "/rest/v1/user_problem_status":
            return httpx.Response(200, json=[])
        raise AssertionError(f"Unexpected request path: {request.url.path}")

    store = SupabaseStore(_test_settings(), transport=httpx.MockTransport(handler))
    items, total = await store.list_problems(
        _test_user(),
        query=None,
        difficulty=None,
        concept_key=None,
        limit=25,
        offset=0,
    )

    assert items == []
    assert total == 0
    assert "filter_pc.concepts.key" not in captured_requests[0].url.params
    assert "filter_pc:" not in captured_requests[0].url.params["select"]


async def test_supabase_resolve_or_create_problem_passes_on_conflict_params() -> None:
    captured_requests: list[httpx.Request] = []
    created_id = "00000000-0000-0000-0000-000000000999"

    def handler(request: httpx.Request) -> httpx.Response:
        captured_requests.append(request)
        if request.method == "GET" and request.url.path == "/rest/v1/problems":
            return httpx.Response(200, json=[])
        if request.method == "POST" and request.url.path == "/rest/v1/problems":
            return httpx.Response(
                201,
                json=[
                    {
                        "id": created_id,
                        "provider": "leetcode",
                        "external_id": "merge-intervals",
                        "slug": "merge-intervals",
                        "title": "Merge Intervals",
                        "difficulty": "Medium",
                        "external_url": None,
                    }
                ],
            )
        raise AssertionError(f"Unexpected request: {request.method} {request.url}")

    store = SupabaseStore(_test_settings(), transport=httpx.MockTransport(handler))
    result = await store.resolve_or_create_problem(
        _test_user(),
        problem_id=None,
        problem_slug="merge-intervals",
        title="Merge Intervals",
        difficulty=Difficulty.MEDIUM,
        provider="leetcode",
    )

    assert result.id == UUID(created_id)
    assert result.slug == "merge-intervals"
    assert len(captured_requests) == 2

    upsert_req = captured_requests[1]
    assert upsert_req.url.params["on_conflict"] == "provider,external_id"
    assert upsert_req.headers["prefer"] == "return=representation,resolution=ignore-duplicates"
    assert upsert_req.headers["authorization"] == "Bearer sb_secret_test"
    assert captured_requests[0].url.params["slug"] == "eq.merge-intervals"


async def test_supabase_resolve_or_create_conflict_rereads_existing_row() -> None:
    captured_requests: list[httpx.Request] = []
    canonical_id = "00000000-0000-0000-0000-000000000777"
    get_calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal get_calls
        captured_requests.append(request)
        if request.method == "GET" and request.url.path == "/rest/v1/problems":
            get_calls += 1
            if get_calls == 1:
                return httpx.Response(200, json=[])
            return httpx.Response(
                200,
                json=[
                    {
                        "id": canonical_id,
                        "provider": "leetcode",
                        "external_id": "merge-intervals",
                        "slug": "merge-intervals",
                        "title": "Canonical Title",
                        "difficulty": "Medium",
                        "external_url": "https://leetcode.com/problems/merge-intervals/",
                        "problem_concepts": [],
                    }
                ],
            )
        if request.method == "POST" and request.url.path == "/rest/v1/problems":
            return httpx.Response(200, json=[])
        raise AssertionError(f"Unexpected request: {request.method} {request.url}")

    store = SupabaseStore(_test_settings(), transport=httpx.MockTransport(handler))
    result = await store.resolve_or_create_problem(
        _test_user(),
        problem_id=None,
        problem_slug="merge-intervals",
        title="Spoofed Title",
        difficulty=Difficulty.HARD,
        provider="leetcode",
    )
    assert result.id == UUID(canonical_id)
    assert result.title == "Canonical Title"
    assert result.difficulty == Difficulty.MEDIUM
    assert captured_requests[1].headers["prefer"] == (
        "return=representation,resolution=ignore-duplicates"
    )


async def test_in_memory_store_list_and_resolve_unchanged() -> None:
    store = InMemoryStore()
    user = _test_user()

    items, total = await store.list_problems(
        user,
        query=None,
        difficulty=None,
        concept_key="arrays_hashing",
        limit=10,
        offset=0,
    )
    assert total == 1
    assert len(items) == 1
    assert items[0].slug == "two-sum"

    existing = await store.resolve_or_create_problem(
        user,
        problem_id=None,
        problem_slug="two-sum",
        title=None,
        difficulty=Difficulty.EASY,
        provider="leetcode",
    )
    assert existing.slug == "two-sum"

    created = await store.resolve_or_create_problem(
        user,
        problem_id=None,
        problem_slug="new-problem-slug",
        title=None,
        difficulty=Difficulty.HARD,
        provider="json_import",
    )
    assert created.slug == "new-problem-slug"
    assert created.title == "New Problem Slug"


async def test_supabase_upsert_sync_state_accepts_iso_string_timestamp() -> None:
    import json

    captured_body: dict[str, object] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        if request.method == "POST" and request.url.path == "/rest/v1/sync_state":
            captured_body.update(json.loads(request.content.decode("utf-8")))
            return httpx.Response(200, json=[dict(captured_body)])
        raise AssertionError(f"Unexpected request: {request.method} {request.url}")

    store = SupabaseStore(_test_settings(), transport=httpx.MockTransport(handler))
    res = await store.upsert_sync_state(
        _test_user(),
        provider="leetcode_public",
        cursor="jenil:2026-12-18",
        status_value="running",
        last_error=None,
        last_synced_at="2026-12-18T12:00:00+00:00",
    )
    assert res["last_synced_at"] == "2026-12-18T12:00:00+00:00"


async def test_supabase_list_problems_sanitizes_postgrest_or_filter() -> None:
    captured_or: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/rest/v1/problems":
            if "or" in request.url.params:
                captured_or.append(request.url.params["or"])
            return httpx.Response(200, json=[], headers={"content-range": "0-0/0"})
        if request.url.path == "/rest/v1/user_problem_status":
            return httpx.Response(200, json=[])
        raise AssertionError(f"Unexpected request: {request.method} {request.url}")

    store = SupabaseStore(_test_settings(), transport=httpx.MockTransport(handler))
    await store.list_problems(
        _test_user(),
        query='two*),id.neq.00000000,title.ilike.(*sum"',
        difficulty=None,
        concept_key=None,
        limit=10,
        offset=0,
    )
    assert len(captured_or) == 1
    or_expr = captured_or[0]
    assert or_expr.count("(") == 1
    assert or_expr.count(")") == 1
    assert '"' not in or_expr
    assert "id neq" in or_expr


async def test_supabase_status_mapping_preserves_upstream_semantics() -> None:
    import pytest
    from fastapi import HTTPException

    cases = [
        (400, 400),
        (401, 401),
        (403, 403),
        (404, 404),
        (409, 409),
        (429, 429),
        (500, 502),
        (502, 502),
        (503, 503),
        (504, 503),
    ]
    for upstream_status, expected_status in cases:

        def handler(_request: httpx.Request, code: int = upstream_status) -> httpx.Response:
            return httpx.Response(code, json={"code": "PGRST_ERR", "message": "secret detail"})

        store = SupabaseStore(_test_settings(), transport=httpx.MockTransport(handler))
        with pytest.raises(HTTPException) as exc_info:
            await store.list_concepts(_test_user())
        assert exc_info.value.status_code == expected_status
        assert "PGRST_ERR" not in str(exc_info.value.detail)
        assert "secret detail" not in str(exc_info.value.detail)


async def test_supabase_retries_get_once_on_stale_connection_but_not_post() -> None:
    import pytest
    from fastapi import HTTPException

    get_attempts = 0

    def get_handler(_request: httpx.Request) -> httpx.Response:
        nonlocal get_attempts
        get_attempts += 1
        if get_attempts == 1:
            raise httpx.RemoteProtocolError("Server disconnected without sending a response.")
        return httpx.Response(200, json=[])

    store = SupabaseStore(_test_settings(), transport=httpx.MockTransport(get_handler))
    assert await store.list_concepts(_test_user()) == []
    assert get_attempts == 2

    post_attempts = 0

    def post_handler(_request: httpx.Request) -> httpx.Response:
        nonlocal post_attempts
        post_attempts += 1
        raise httpx.RemoteProtocolError("Connection dropped mid-POST")

    post_store = SupabaseStore(_test_settings(), transport=httpx.MockTransport(post_handler))
    with pytest.raises(HTTPException) as post_exc:
        await post_store.create_extension_pairing_code(
            _test_user(),
            code_id_hash="a" * 64,
            encrypted_session="cipher",
            iv="iv-12bytes",
            expires_at=__import__("datetime").datetime.now(__import__("datetime").UTC),
        )
    assert post_exc.value.status_code == 503
    assert post_attempts == 1

    def timeout_handler(_request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("timed out")

    timeout_store = SupabaseStore(_test_settings(), transport=httpx.MockTransport(timeout_handler))
    with pytest.raises(HTTPException) as timeout_exc:
        await timeout_store.list_concepts(_test_user())
    assert timeout_exc.value.status_code == 503
    assert timeout_exc.value.headers == {"Retry-After": "2"}


async def test_supabase_load_user_mastery_inputs_fetches_concepts_once() -> None:
    concept_calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal concept_calls
        if request.url.path == "/rest/v1/concepts":
            concept_calls += 1
        return httpx.Response(200, json=[])

    store = SupabaseStore(_test_settings(), transport=httpx.MockTransport(handler))
    inputs = await store.load_user_mastery_inputs(_test_user())
    assert inputs["concepts"] == []
    assert concept_calls == 1


async def test_supabase_catalog_ttl_cache_and_invalidation(monkeypatch) -> None:
    from contextlib import asynccontextmanager
    from uuid import uuid4

    from app.storage import _problem_concept_counts_cache, clear_catalog_caches

    clear_catalog_caches()
    calls = 0
    cid = str(uuid4())

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        if request.url.path == "/rest/v1/concepts":
            return httpx.Response(
                200,
                json=[{"id": cid, "key": "dp", "name": "Dynamic Programming", "description": None}],
            )
        if request.url.path == "/rest/v1/problem_concepts":
            return httpx.Response(200, json=[])
        if request.url.path == "/rest/v1/problems":
            return httpx.Response(200, json=[{"id": str(uuid4())}])
        return httpx.Response(200, json=[])

    mock_client = httpx.AsyncClient(transport=httpx.MockTransport(handler))

    @asynccontextmanager
    async def fake_client(self):
        yield mock_client

    from app.schemas import Difficulty

    cfg = _test_settings().model_copy(update={"supabase_service_role_key": "sr-test-key"})
    store = SupabaseStore(cfg)
    assert store._transport is None
    monkeypatch.setattr(SupabaseStore, "_client", fake_client)
    try:
        first = await store.list_concepts(_test_user())
        second = await store.list_concepts(_test_user())
        assert len(first) == 1
        assert second == first
        assert calls == 1

        # Mutating returned copy must not corrupt cached list
        first.clear()
        third = await store.list_concepts(_test_user())
        assert len(third) == 1
        assert calls == 1

        # Enrichment invalidates cached problem-concept counts even if problem PATCH fails
        _problem_concept_counts_cache[store._rest_url] = (1e12, {cid: 5})
        counts_copy = await store._get_problem_concept_counts(mock_client, _test_user())
        counts_copy["corrupted"] = 999
        assert "corrupted" not in _problem_concept_counts_cache[store._rest_url][1]
        enriched = await store.apply_problem_enrichment(
            _test_user(),
            problem_id=uuid4(),
            concept_ids=[uuid4()],
            difficulty=Difficulty.EASY,
            topic_tag_slugs=["dp"],
        )
        assert enriched is True
        assert store._rest_url not in _problem_concept_counts_cache

        clear_catalog_caches()
        await store.list_concepts(_test_user())
        assert calls >= 2
    finally:
        clear_catalog_caches()
        await mock_client.aclose()


async def test_apply_problem_enrichment_invalidates_cache_on_patch_failure(monkeypatch) -> None:
    from contextlib import asynccontextmanager
    from uuid import uuid4

    import pytest
    from fastapi import HTTPException

    from app.schemas import Difficulty
    from app.storage import _problem_concept_counts_cache, clear_catalog_caches

    clear_catalog_caches()

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/rest/v1/problem_concepts":
            return httpx.Response(201, json=[])
        if request.url.path == "/rest/v1/problems":
            return httpx.Response(500, json={"message": "boom"})
        return httpx.Response(200, json=[])

    mock_client = httpx.AsyncClient(transport=httpx.MockTransport(handler))

    @asynccontextmanager
    async def fake_client(self):
        yield mock_client

    cfg = _test_settings().model_copy(update={"supabase_service_role_key": "sr-test-key"})
    store = SupabaseStore(cfg)
    monkeypatch.setattr(SupabaseStore, "_client", fake_client)
    try:
        _problem_concept_counts_cache[store._rest_url] = (1e12, {str(uuid4()): 2})
        with pytest.raises(HTTPException):
            await store.apply_problem_enrichment(
                _test_user(),
                problem_id=uuid4(),
                concept_ids=[uuid4()],
                difficulty=Difficulty.EASY,
                topic_tag_slugs=["dp"],
            )
        assert store._rest_url not in _problem_concept_counts_cache
    finally:
        clear_catalog_caches()
        await mock_client.aclose()


async def test_supabase_load_user_mastery_inputs_skips_analyses_when_requested() -> None:
    requested_paths: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requested_paths.append(request.url.path)
        return httpx.Response(200, json=[])

    store = SupabaseStore(_test_settings(), transport=httpx.MockTransport(handler))
    inputs = await store.load_user_mastery_inputs(_test_user(), include_analyses=False)
    assert inputs["analyses"] == []
    assert not any(p.endswith("/submission_analyses") for p in requested_paths)


async def test_supabase_locked_writes_and_rpcs_use_service_role_and_user_id() -> None:
    import json
    from uuid import uuid4

    captured: list[httpx.Request] = []
    now_iso = "2026-12-27T12:00:00Z"
    uid = _test_user().user_id
    pid = uuid4()
    sid = uuid4()
    aid = uuid4()
    rid = uuid4()
    sess_id = uuid4()

    def handler(request: httpx.Request) -> httpx.Response:
        captured.append(request)
        path = request.url.path
        if path == "/rest/v1/rpc/rpc_commit_mastery_recalculation":
            return httpx.Response(200, json={"mastery_upserted": 1})
        if path == "/rest/v1/rpc/rpc_sync_recommendations":
            return httpx.Response(200, json=1)
        if path in {"/rest/v1/rpc/rpc_transition_recommendation", "/rest/v1/recommendations"}:
            rec_row = {
                "id": str(rid),
                "user_id": str(uid),
                "action_type": "concept_revision",
                "status": "in_progress",
                "priority_tier": 1,
                "priority_score": 10.0,
                "reason": "test",
                "evidence_refs": [],
                "scheduled_for_date": "2026-12-27",
                "manual_pulled": False,
                "is_exploratory": False,
                "dedup_key": "k",
                "created_at": now_iso,
                "updated_at": now_iso,
            }
            return httpx.Response(200, json=[rec_row] if request.method == "GET" else rec_row)
        if path == "/rest/v1/llm_feedback":
            return httpx.Response(
                201,
                json=[
                    {
                        "id": str(uuid4()),
                        "user_id": str(uid),
                        "submission_id": str(sid),
                        "analysis_id": str(aid),
                        "code_sha256": "a" * 64,
                        "llm_provider": "gemini",
                        "llm_model_version": "gemini-2.5-flash-lite",
                        "prompt_version": "llm-v2",
                        "status": "succeeded",
                        "feedback": None,
                        "error_code": None,
                        "consent_confirmed": True,
                        "payload_bytes": 10,
                        "created_at": now_iso,
                    }
                ],
            )
        if path in {"/rest/v1/rpc/get_or_create_mentor_session", "/rest/v1/mentor_sessions"}:
            return httpx.Response(
                200,
                json=[
                    {
                        "id": str(sess_id),
                        "user_id": str(uid),
                        "problem_id": str(pid),
                        "session_type": "hint",
                        "current_hint_level": 1,
                        "status": "active",
                        "created_at": now_iso,
                        "updated_at": now_iso,
                    }
                ],
            )
        if path == "/rest/v1/rpc/append_mentor_chat_turn":
            return httpx.Response(
                200,
                json={
                    "session": {
                        "id": str(sess_id),
                        "user_id": str(uid),
                        "problem_id": None,
                        "session_type": "chat",
                        "current_hint_level": 1,
                        "status": "active",
                        "created_at": now_iso,
                        "updated_at": now_iso,
                    },
                    "mentor_message": {
                        "id": str(uuid4()),
                        "session_id": str(sess_id),
                        "user_id": str(uid),
                        "role": "mentor",
                        "hint_level": None,
                        "response_payload": {},
                        "cited_chunk_ids": [],
                        "created_at": now_iso,
                    },
                    "idempotent_replay": False,
                },
            )
        return httpx.Response(200, json=[])

    store = SupabaseStore(_test_settings(), transport=httpx.MockTransport(handler))
    user = _test_user()

    await store.commit_mastery_recalculation(
        user,
        evidence_rows=[],
        problem_statuses=[],
        concept_mastery_rows=[],
        history_rows=[],
    )
    await store.sync_recommendations(user, supersede_ids=[], upsert_rows=[])
    await store.transition_recommendation(user, recommendation_id=rid, action="start")
    await store.create_llm_feedback(
        user,
        submission_id=sid,
        analysis_id=aid,
        code_sha256="a" * 64,
        llm_provider="gemini",
        llm_model_version="gemini-2.5-flash-lite",
        prompt_version="llm-v2",
        status_value="succeeded",
        feedback=None,
        error_code=None,
        input_tokens=1,
        output_tokens=1,
        latency_ms=10,
        payload_bytes=10,
        correlation_id="cid",
    )
    await store.get_or_create_mentor_session(user, problem_id=pid)
    await store.create_chat_session(user, title="Chat")
    await store.update_mentor_session_status(user, session_id=sess_id, title="Updated")
    await store.delete_mentor_session(user, session_id=sess_id)
    await store.append_chat_turn(
        user,
        session_id=sess_id,
        question_preview="hi",
        response_payload={},
        cited_chunk_ids=[],
        idempotency_key=None,
        model_version="m",
        prompt_version="p",
        latency_ms=1,
    )
    await store.delete_user_account_data(user, mode="learning_data_only")

    assert captured
    for req in captured:
        if req.method == "GET":
            assert req.headers["authorization"] == "Bearer user-jwt-token"
            continue
        assert req.headers["authorization"] == "Bearer sb_secret_test", (
            f"Expected service_role header on {req.method} {req.url.path}"
        )
        if req.url.path.startswith("/rest/v1/rpc/"):
            body = json.loads(req.content.decode("utf-8"))
            assert body.get("p_user_id") == str(uid), f"Missing p_user_id on {req.url.path}"
        elif req.method in {"PATCH", "DELETE"}:
            assert req.url.params.get("user_id") == f"eq.{uid}", (
                f"Missing user_id filter on {req.method} {req.url.path}"
            )
