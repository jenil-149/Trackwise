"""MockTransport tests for SupabaseStore and regression checks for InMemoryStore."""

from uuid import UUID

import httpx

from app.auth import AuthenticatedUser
from app.config import Settings
from app.schemas import Difficulty, ProblemStatus
from app.storage import InMemoryStore, SupabaseStore
from tests.conftest import USER_A_ID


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
    assert upsert_req.headers["prefer"] == "return=representation,resolution=merge-duplicates"
    assert upsert_req.headers["authorization"] == "Bearer sb_secret_test"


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
