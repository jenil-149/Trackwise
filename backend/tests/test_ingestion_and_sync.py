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

    # simulate_failure must not exist in production sync schema (extra="forbid" -> 422)
    sim_resp = client.post(
        "/api/v1/sync/leetcode_public",
        headers={"Authorization": f"Bearer {token}"},
        json={"cursor": "page-2", "simulate_failure": True, "items": []},
    )
    assert sim_resp.status_code == 422

    # Real provider interruption via mocked transport returns 503 and preserves cursor
    import asyncio

    import httpx
    import pytest
    from fastapi import HTTPException

    from app.auth import AuthenticatedUser
    from app.ingestion import run_provider_sync
    from app.schemas import SyncRequest
    from tests.fakes import InMemoryStore

    local_store = InMemoryStore()
    user = AuthenticatedUser(user_id=USER_A_ID, access_token=token)
    with pytest.raises(HTTPException) as fail_exc:
        asyncio.run(
            run_provider_sync(
                local_store,
                user,
                provider="leetcode_public",
                payload=SyncRequest(username="octocat", cursor="page-2"),
                graphql_transport=httpx.MockTransport(lambda _req: httpx.Response(429)),
            )
        )
    assert fail_exc.value.status_code == 503

    # Retry resumes from saved cursor cleanly
    retry_resp = asyncio.run(
        run_provider_sync(
            local_store,
            user,
            provider="leetcode_public",
            payload=SyncRequest(
                items=[
                    {
                        "problem_slug": "two-sum",
                        "external_submission_id": "pub-101",
                        "language": "cpp",
                        "outcome": "Accepted",
                        "submitted_at": "2026-12-11T08:00:00Z",
                    }
                ]
            ),
        )
    )
    assert retry_resp.cursor == "page-2"
    assert retry_resp.imported_count == 1

    # Non-JSON HTTP 200 GraphQL response returns 502 instead of crashing with JSONDecodeError
    with pytest.raises(HTTPException) as bad_json_exc:
        asyncio.run(
            run_provider_sync(
                local_store,
                user,
                provider="leetcode_public",
                payload=SyncRequest(username="octocat"),
                graphql_transport=httpx.MockTransport(
                    lambda _req: httpx.Response(200, text="<html>challenge</html>")
                ),
            )
        )
    assert bad_json_exc.value.status_code == 502

    # Nested forbidden raw-code keys are stripped recursively from submission metadata
    nested_resp = client.post(
        "/api/v1/submissions",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "problem_id": str(TWO_SUM_ID),
            "language": "cpp",
            "outcome": "Accepted",
            "metadata": {
                "safe": "ok",
                "nested": {"source_code": "secret", "note": "keep"},
                "items": [{"code": "drop", "label": "a"}],
            },
        },
    )
    assert nested_resp.status_code == 201
    meta = nested_resp.json()["metadata"]
    assert meta["safe"] == "ok"
    assert meta["nested"] == {"note": "keep"}
    assert meta["items"] == [{"label": "a"}]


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


async def test_supabase_bulk_ingestion_query_count_null_ids_dedup_and_option_c() -> None:
    import json
    from datetime import UTC, datetime, timedelta
    from uuid import uuid4

    import httpx

    from app.auth import AuthenticatedUser
    from app.config import Settings
    from app.ingestion import ingest_json_batch
    from app.schemas import JsonImportItem, JsonImportRequest
    from app.storage import SupabaseStore

    user = AuthenticatedUser(user_id=USER_A_ID, access_token="user-jwt-token")
    settings = Settings(
        backend_env="test",
        supabase_url="https://example.supabase.co",
        supabase_publishable_key="pk-test",
        supabase_service_role_key="sr-test",
    )

    known_pid = str(uuid4())
    existing_sub_id = str(uuid4())
    now = datetime(2026, 12, 20, 12, 0, tzinfo=UTC)
    http_calls: list[tuple[str, str]] = []
    inserted_payloads: list[dict] = []
    problems_by_slug: dict[str, dict] = {
        "two-sum": {
            "id": known_pid,
            "provider": "leetcode",
            "external_id": "two-sum",
            "slug": "two-sum",
            "title": "Two Sum",
            "difficulty": "Easy",
            "external_url": "https://leetcode.com/problems/two-sum/",
            "problem_concepts": [],
        }
    }
    subs_by_ext: dict[str, dict] = {
        "ext-existing": {
            "id": existing_sub_id,
            "user_id": str(USER_A_ID),
            "problem_id": known_pid,
            "provider": "json_import",
            "external_submission_id": "ext-existing",
            "language": "cpp",
            "outcome": "Wrong Answer",
            "submitted_at": (now - timedelta(days=1)).isoformat(),
            "ingestion_status": "recorded",
            "metadata": {},
            "created_at": now.isoformat(),
        }
    }
    statuses: dict[str, dict] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        http_calls.append((request.method, request.url.path))
        if request.url.path == "/rest/v1/problems" and request.method == "GET":
            assert request.headers.get("Authorization") == "Bearer user-jwt-token"
            return httpx.Response(200, json=list(problems_by_slug.values()))
        if request.url.path == "/rest/v1/problems" and request.method == "POST":
            body = json.loads(request.content)
            out = []
            for row in body:
                rec = {"id": str(uuid4()), **row}
                problems_by_slug[row["slug"]] = {**rec, "problem_concepts": []}
                out.append(rec)
            return httpx.Response(201, json=out)
        if request.url.path == "/rest/v1/submissions" and request.method == "GET":
            assert f"eq.{USER_A_ID}" in str(request.url)
            assert request.headers.get("Authorization") == "Bearer user-jwt-token"
            return httpx.Response(200, json=list(subs_by_ext.values()))
        if request.url.path == "/rest/v1/submissions" and request.method == "POST":
            body = json.loads(request.content)
            rows = body if isinstance(body, list) else [body]
            inserted_payloads.extend(rows)
            out = []
            for row in rows:
                rec = {"id": str(uuid4()), **row, "created_at": now.isoformat()}
                if row.get("external_submission_id"):
                    subs_by_ext[row["external_submission_id"]] = rec
                out.append(rec)
            return httpx.Response(201, json=out)
        if request.url.path == "/rest/v1/user_problem_status" and request.method == "GET":
            assert f"eq.{USER_A_ID}" in str(request.url)
            return httpx.Response(200, json=list(statuses.values()))
        if request.url.path == "/rest/v1/user_problem_status" and request.method == "POST":
            body = json.loads(request.content)
            for row in body:
                statuses[row["problem_id"]] = row
            return httpx.Response(201, json=body)
        return httpx.Response(200, json=[])

    # Build 100 items: 1 existing dup, 1 intra-batch dup, 2 null external_submission_id rows,
    # 96 unique new submissions across 5 problem slugs (including forbidden Option C keys).
    items: list[JsonImportItem] = [
        JsonImportItem(
            problem_slug="two-sum",
            external_submission_id="ext-existing",
            language="cpp",
            outcome="Wrong Answer",
            submitted_at=now,
        ),
        JsonImportItem(
            problem_slug="two-sum",
            external_submission_id="ext-new-1",
            language="cpp",
            outcome="Accepted",
            submitted_at=now,
            metadata={"source_code": "int main(){}", "code": "x", "runtime_ms": 2},
        ),
        JsonImportItem(
            problem_slug="two-sum",
            external_submission_id="ext-new-1",  # intra-batch duplicate
            language="cpp",
            outcome="Accepted",
            submitted_at=now,
        ),
        JsonImportItem(
            problem_slug="two-sum",
            external_submission_id=None,  # null ID #1 - must insert
            language="cpp",
            outcome="Wrong Answer",
            submitted_at=now + timedelta(minutes=1),
        ),
        JsonImportItem(
            problem_slug="two-sum",
            external_submission_id=None,  # null ID #2 - must insert (never deduped)
            language="cpp",
            outcome="Wrong Answer",
            submitted_at=now + timedelta(minutes=2),
        ),
    ]
    for i in range(95):
        items.append(
            JsonImportItem(
                problem_slug=f"prob-{i % 5}",
                external_submission_id=f"ext-batch-{i}",
                language="cpp",
                outcome="Wrong Answer",
                submitted_at=now + timedelta(seconds=i),
            )
        )

    store = SupabaseStore(settings, transport=httpx.MockTransport(handler))
    resp = await ingest_json_batch(
        store,
        user,
        JsonImportRequest(provider="json_import", items=items),
        enrichment_limit=0,
    )
    assert resp.imported_count == 98
    assert resp.duplicate_count == 2
    assert resp.failed_count == 0
    # Bulk path must stay well under 25 calls total (including mastery recomputation reads).
    sub_posts = [c for c in http_calls if c == ("POST", "/rest/v1/submissions")]
    assert len(sub_posts) == 2  # 98 rows chunked at 50 -> 2 bulk POSTs (not 98!)
    prob_gets = [c for c in http_calls if c == ("GET", "/rest/v1/problems")]
    assert len(prob_gets) <= 3  # bulk resolve + mastery load (not 100!)
    # Option C: forbidden code keys stripped on every inserted row
    for row in inserted_payloads:
        meta = row.get("metadata") or {}
        assert "source_code" not in meta
        assert "code" not in meta
        assert "raw_code" not in meta
        assert "submission_code" not in meta
    # Status invariant: two-sum got Accepted earlier + WA later -> stays Solved, never Mastered
    assert statuses[known_pid]["status"] == "Solved"


async def test_bulk_insert_409_race_conflict_and_400_partial_failure_fallback() -> None:
    import json
    from datetime import UTC, datetime
    from uuid import uuid4

    import httpx

    from app.auth import AuthenticatedUser
    from app.config import Settings
    from app.ingestion import ingest_json_batch
    from app.schemas import JsonImportItem, JsonImportRequest, SubmissionOutcome
    from app.storage import SupabaseStore

    user = AuthenticatedUser(user_id=USER_A_ID, access_token="jwt-a")
    settings = Settings(
        backend_env="test",
        supabase_url="https://example.supabase.co",
        supabase_publishable_key="pk",
        supabase_service_role_key="sr",
    )
    pid = uuid4()
    now = datetime(2026, 12, 20, 12, 0, tzinfo=UTC)

    # 1. Simulate 409 race conflict on bulk POST where ext-race already exists on retry GET.
    race_sub = {
        "id": str(uuid4()),
        "user_id": str(USER_A_ID),
        "problem_id": str(pid),
        "provider": "json_import",
        "external_submission_id": "ext-race",
        "language": "cpp",
        "outcome": "Accepted",
        "submitted_at": now.isoformat(),
        "ingestion_status": "recorded",
        "metadata": {},
        "created_at": now.isoformat(),
    }
    post_count = 0

    def race_handler(request: httpx.Request) -> httpx.Response:
        nonlocal post_count
        if request.url.path == "/rest/v1/submissions" and request.method == "GET":
            if "eq.ext-race" in str(request.url):
                return httpx.Response(200, json=[race_sub])
            return httpx.Response(200, json=[])
        if request.url.path == "/rest/v1/submissions" and request.method == "POST":
            post_count += 1
            body = json.loads(request.content)
            if isinstance(body, list):
                return httpx.Response(409, json={"code": "23505", "message": "duplicate key"})
            if body.get("external_submission_id") == "ext-race":
                return httpx.Response(409, json={"code": "23505", "message": "duplicate key"})
            return httpx.Response(
                201,
                json=[{"id": str(uuid4()), **body, "created_at": now.isoformat()}],
            )
        return httpx.Response(200, json=[])

    race_store = SupabaseStore(settings, transport=httpx.MockTransport(race_handler))
    res = await race_store.bulk_insert_submissions_idempotent(
        user,
        rows=[
            {
                "problem_id": pid,
                "provider": "json_import",
                "external_submission_id": "ext-race",
                "language": "cpp",
                "outcome": SubmissionOutcome.ACCEPTED,
                "submitted_at": now,
                "ingestion_status": "recorded",
                "metadata": {},
            },
            {
                "problem_id": pid,
                "provider": "json_import",
                "external_submission_id": "ext-ok",
                "language": "cpp",
                "outcome": SubmissionOutcome.WRONG_ANSWER,
                "submitted_at": now,
                "ingestion_status": "recorded",
                "metadata": {},
            },
        ],
    )
    assert len(res) == 2
    assert res[0].deduplicated is True
    assert res[1].deduplicated is False
    assert post_count >= 2  # bulk 409 + single insert fallback

    # 2. Simulate 400 partial row failure inside _ingest_items: valid row commits, bad row fails.
    def partial_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/rest/v1/problems" and request.method == "GET":
            return httpx.Response(
                200,
                json=[
                    {
                        "id": str(pid),
                        "provider": "leetcode",
                        "external_id": "two-sum",
                        "slug": "two-sum",
                        "title": "Two Sum",
                        "difficulty": "Easy",
                        "external_url": "https://leetcode.com/problems/two-sum/",
                        "problem_concepts": [],
                    }
                ],
            )
        if request.url.path == "/rest/v1/submissions" and request.method == "POST":
            body = json.loads(request.content)
            if isinstance(body, list):
                return httpx.Response(400, json={"message": "invalid row in chunk"})
            if body.get("external_submission_id") == "bad-row":
                return httpx.Response(400, json={"message": "bad row"})
            return httpx.Response(
                201,
                json=[{"id": str(uuid4()), **body, "created_at": now.isoformat()}],
            )
        return httpx.Response(200, json=[])

    partial_store = SupabaseStore(settings, transport=httpx.MockTransport(partial_handler))
    batch_res = await ingest_json_batch(
        partial_store,
        user,
        JsonImportRequest(
            provider="json_import",
            items=[
                JsonImportItem(
                    problem_slug="two-sum",
                    external_submission_id="good-row",
                    language="cpp",
                    outcome="Accepted",
                    submitted_at=now,
                ),
                JsonImportItem(
                    problem_slug="two-sum",
                    external_submission_id="bad-row",
                    language="cpp",
                    outcome="Accepted",
                    submitted_at=now,
                ),
            ],
        ),
    )
    assert batch_res.imported_count == 1
    assert batch_res.failed_count == 1
    assert len(batch_res.errors) == 1
    assert "Item 1" in batch_res.errors[0]


async def test_bulk_status_preserves_mastered_and_cross_user_isolation(store) -> None:
    from datetime import UTC, datetime, timedelta

    from app.auth import AuthenticatedUser
    from app.schemas import ProblemStatus, SubmissionOutcome
    from tests.conftest import USER_B_ID

    user_a = AuthenticatedUser(user_id=USER_A_ID, access_token="tok-a")
    user_b = AuthenticatedUser(user_id=USER_B_ID, access_token="tok-b")
    t0 = datetime(2026, 12, 10, 10, 0, tzinfo=UTC)

    # Mark TWO_SUM as Mastered for User A
    store.user_problem_status[(USER_A_ID, TWO_SUM_ID)] = {
        "status": ProblemStatus.MASTERED.value,
        "first_attempted_at": t0,
        "last_attempted_at": t0,
        "mastered_at": t0,
    }
    await store.bulk_update_problem_statuses(
        user_a,
        updates=[
            (TWO_SUM_ID, SubmissionOutcome.WRONG_ANSWER, t0 + timedelta(days=2)),
            (TWO_SUM_ID, SubmissionOutcome.ACCEPTED, t0 + timedelta(days=1)),
        ],
    )
    assert store.user_problem_status[(USER_A_ID, TWO_SUM_ID)]["status"] == "Mastered"
    assert store.user_problem_status[(USER_A_ID, TWO_SUM_ID)]["mastered_at"] == t0
    assert (USER_B_ID, TWO_SUM_ID) not in store.user_problem_status

    # Same external_submission_id for User A and User B never collides
    rows_a = await store.bulk_insert_submissions_idempotent(
        user_a,
        rows=[
            {
                "problem_id": TWO_SUM_ID,
                "provider": "json_import",
                "external_submission_id": "shared-ext-1",
                "language": "cpp",
                "outcome": SubmissionOutcome.ACCEPTED,
                "submitted_at": t0,
                "ingestion_status": "recorded",
                "metadata": {},
            }
        ],
    )
    rows_b = await store.bulk_insert_submissions_idempotent(
        user_b,
        rows=[
            {
                "problem_id": TWO_SUM_ID,
                "provider": "json_import",
                "external_submission_id": "shared-ext-1",
                "language": "cpp",
                "outcome": SubmissionOutcome.WRONG_ANSWER,
                "submitted_at": t0,
                "ingestion_status": "recorded",
                "metadata": {},
            }
        ],
    )
    assert rows_a[0].deduplicated is False
    assert rows_b[0].deduplicated is False
    assert rows_a[0].id != rows_b[0].id


def test_migration_0013_analytics_rpc_and_fk_indexes_invariants() -> None:
    from pathlib import Path

    sql = (
        Path(__file__).resolve().parents[2]
        / "supabase"
        / "migrations"
        / "0013_analytics_rpc_and_fk_indexes.sql"
    ).read_text()
    assert "SECURITY INVOKER" in sql
    assert "SET search_path = ''" in sql
    assert "ERRCODE = '42501'" in sql
    assert "REVOKE ALL ON FUNCTION public.rpc_get_analytics(integer) FROM PUBLIC;" in sql
    assert "GRANT EXECUTE ON FUNCTION public.rpc_get_analytics(integer) TO authenticated;" in sql
    assert "UNION ALL" in sql
    assert "reflected_subs" in sql
    assert "DROP INDEX" not in sql.upper()
    for key in (
        "'window_days'",
        "'timezone'",
        "'problem_status_counts'",
        "'concept_mastery_counts'",
        "'mistake_lifecycle_counts'",
        "'solve_independence_breakdown'",
        "'recommendation_outcomes'",
        "'daily_series'",
    ):
        assert key in sql
    assert "idx_llm_feedback_analysis_user_sha" in sql
    assert "idx_readiness_assessments_problem_id" in sql
    assert "idx_readiness_assessments_submission_id" in sql


async def test_leetcode_extension_provider_normalizes_to_canonical_leetcode(store) -> None:
    from datetime import UTC, datetime

    from app.auth import AuthenticatedUser
    from app.ingestion import ingest_manual_submission, run_provider_sync
    from app.schemas import (
        JsonImportItem,
        SubmissionCreate,
        SubmissionOutcome,
        SyncRequest,
    )

    user = AuthenticatedUser(user_id=USER_A_ID, access_token="tok")
    now = datetime(2026, 12, 20, 12, 0, tzinfo=UTC)

    # Single-submission path (extension direct POST /api/v1/submissions with problem_slug)
    sub = await ingest_manual_submission(
        store,
        user,
        SubmissionCreate(
            problem_slug="Merge-Intervals",
            provider="leetcode_extension",
            external_submission_id="ext-norm-1",
            language="cpp",
            outcome=SubmissionOutcome.ACCEPTED,
            submitted_at=now,
        ),
    )
    prob = await store.get_problem(user, sub.problem_id)
    assert prob.provider == "leetcode"
    assert prob.slug == "merge-intervals"
    assert sub.provider == "leetcode_extension"

    # Batched retry sync path (/api/v1/sync/leetcode_extension) shares dedup key & canonical problem
    sync_res = await run_provider_sync(
        store,
        user,
        provider="leetcode_extension",
        payload=SyncRequest(
            items=[
                JsonImportItem(
                    problem_slug="merge-intervals",
                    external_submission_id="ext-norm-1",
                    language="cpp",
                    outcome="Accepted",
                    submitted_at=now,
                ),
                JsonImportItem(
                    problem_slug="merge-intervals",
                    external_submission_id="ext-norm-2",
                    language="cpp",
                    outcome="Wrong Answer",
                    submitted_at=now,
                ),
            ]
        ),
    )
    assert sync_res.duplicate_count == 1
    assert sync_res.imported_count == 1
    matching_probs = [p for p in store.problems.values() if p.slug == "merge-intervals"]
    assert len(matching_probs) == 1
    assert matching_probs[0].provider == "leetcode"
