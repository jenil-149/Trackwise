"""End-to-end RLS integration tests against a running local Supabase stack."""

from __future__ import annotations

import json
import os
import shutil
import socket
import subprocess
from datetime import UTC, datetime
from uuid import UUID, uuid4

import httpx
import pytest
from fastapi.testclient import TestClient

from app.auth import AuthenticatedUser
from app.config import Settings
from app.main import create_app
from app.schemas import (
    Difficulty,
    IndependenceStatus,
    PracticeEventCreate,
    ProblemStatus,
    ProfileUpdate,
    SubmissionOutcome,
)
from app.storage import SupabaseStore


def _is_port_open(host: str, port: int) -> bool:
    try:
        with socket.create_connection((host, port), timeout=0.5):
            return True
    except OSError:
        return False


def _load_local_supabase_config() -> dict[str, str] | None:
    env_url = os.environ.get("TRACKWISE_LOCAL_SUPABASE_URL")
    env_pub = os.environ.get("TRACKWISE_LOCAL_SUPABASE_PUBLISHABLE_KEY")
    env_secret = os.environ.get("TRACKWISE_LOCAL_SUPABASE_SERVICE_ROLE_KEY")
    env_jwt = os.environ.get("TRACKWISE_LOCAL_SUPABASE_JWT_SECRET", "")
    if env_url and env_pub and env_secret:
        return {
            "API_URL": env_url,
            "PUBLISHABLE_KEY": env_pub,
            "SERVICE_ROLE_KEY": env_secret,
            "JWT_SECRET": env_jwt,
        }

    if not _is_port_open("127.0.0.1", 54321):
        return None

    cmd = ["supabase", "status", "-o", "json"]
    if shutil.which("supabase") is None:
        if shutil.which("npx") is None:
            return None
        cmd = ["npx", "--yes", "supabase", "status", "-o", "json"]

    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=20, check=False)
    if proc.returncode != 0:
        return None

    start = proc.stdout.find("{")
    end = proc.stdout.rfind("}")
    if start == -1 or end == -1 or end < start:
        return None

    data = json.loads(proc.stdout[start : end + 1])
    api_url = data.get("API_URL")
    pub_key = data.get("PUBLISHABLE_KEY") or data.get("ANON_KEY")
    srv_key = data.get("SERVICE_ROLE_KEY") or data.get("SECRET_KEY")
    if api_url and pub_key and srv_key:
        return {
            "API_URL": str(api_url),
            "PUBLISHABLE_KEY": str(pub_key),
            "SERVICE_ROLE_KEY": str(srv_key),
            "JWT_SECRET": str(data.get("JWT_SECRET", "")),
        }
    return None


@pytest.fixture
def local_supabase() -> dict[str, str]:
    cfg = _load_local_supabase_config()
    if cfg is None:
        if os.environ.get("TRACKWISE_REQUIRE_RLS_TESTS") == "1":
            pytest.fail("TRACKWISE_REQUIRE_RLS_TESTS=1 but local Supabase is not running.")
        pytest.skip(
            "Local Supabase is not running; start with 'npx supabase start' to execute RLS tests."
        )
    return cfg


async def _create_and_login_user(
    client: httpx.AsyncClient,
    *,
    api_url: str,
    publishable_key: str,
    service_role_key: str,
    email: str,
    password: str,
) -> AuthenticatedUser:
    create_resp = await client.post(
        f"{api_url}/auth/v1/admin/users",
        headers={
            "apikey": service_role_key,
            "Authorization": f"Bearer {service_role_key}",
            "Content-Type": "application/json",
        },
        json={"email": email, "password": password, "email_confirm": True},
    )
    assert create_resp.status_code in {200, 201}, create_resp.text
    user_id = UUID(create_resp.json()["id"])

    login_resp = await client.post(
        f"{api_url}/auth/v1/token",
        params={"grant_type": "password"},
        headers={"apikey": publishable_key, "Content-Type": "application/json"},
        json={"email": email, "password": password},
    )
    assert login_resp.status_code == 200, login_resp.text
    access_token = login_resp.json()["access_token"]
    return AuthenticatedUser(user_id=user_id, access_token=access_token, email=email)


async def test_local_supabase_rls_user_isolation_and_anon_denial(
    local_supabase: dict[str, str],
) -> None:
    api_url = local_supabase["API_URL"].rstrip("/")
    pub_key = local_supabase["PUBLISHABLE_KEY"]
    srv_key = local_supabase["SERVICE_ROLE_KEY"]
    jwt_secret = local_supabase["JWT_SECRET"]

    settings = Settings(
        backend_env="test",
        supabase_url=api_url,
        supabase_publishable_key=pub_key,
        supabase_service_role_key=srv_key,
        supabase_jwt_secret=jwt_secret,
    )
    store = SupabaseStore(settings)

    run_id = uuid4().hex[:8]
    user_a: AuthenticatedUser | None = None
    user_b: AuthenticatedUser | None = None

    async with httpx.AsyncClient(timeout=15.0) as client:
        try:
            user_a = await _create_and_login_user(
                client,
                api_url=api_url,
                publishable_key=pub_key,
                service_role_key=srv_key,
                email=f"rls-a-{run_id}@example.com",
                password="Trackwise-Test-Password-123!",
            )
            user_b = await _create_and_login_user(
                client,
                api_url=api_url,
                publishable_key=pub_key,
                service_role_key=srv_key,
                email=f"rls-b-{run_id}@example.com",
                password="Trackwise-Test-Password-123!",
            )

            # 1. User A accesses own profile, catalog (with DB concept filter), and records
            profile_a = await store.update_profile(
                user_a, ProfileUpdate(display_name=f"Alice {run_id}")
            )
            assert profile_a.user_id == user_a.user_id
            assert profile_a.display_name == f"Alice {run_id}"

            problems, total_filtered = await store.list_problems(
                user_a,
                query=None,
                difficulty=Difficulty.EASY,
                concept_key="arrays_hashing",
                limit=10,
                offset=0,
            )
            assert total_filtered >= 1
            two_sum = next(p for p in problems if p.slug == "two-sum")

            sub_a = await store.insert_submission_idempotent(
                user_a,
                problem_id=two_sum.id,
                provider="manual",
                external_submission_id=f"rls-ext-{run_id}",
                language="cpp",
                outcome=SubmissionOutcome.ACCEPTED,
                submitted_at=datetime.now(UTC),
                ingestion_status="recorded",
                metadata={},
            )
            await store.update_problem_status_from_submission(
                user_a,
                problem_id=two_sum.id,
                outcome=SubmissionOutcome.ACCEPTED,
                submitted_at=sub_a.submitted_at,
            )
            problem_detail = await store.get_problem(user_a, two_sum.id)
            assert problem_detail.user_status == ProblemStatus.SOLVED

            event_a = await store.create_practice_event(
                user_a,
                PracticeEventCreate(
                    problem_id=two_sum.id,
                    submission_id=sub_a.id,
                    independence_status=IndependenceStatus.INDEPENDENT,
                    confidence_score=4,
                    notes="RLS owner write",
                ),
            )
            assert event_a.user_id == user_a.user_id

            await store.upsert_sync_state(
                user_a,
                provider="leetcode_public",
                cursor=f"cursor-{run_id}",
                status_value="succeeded",
                last_error=None,
                last_synced_at=datetime.now(UTC),
            )

            subs_a, total_subs_a = await store.list_submissions(
                user_a, problem_id=None, limit=20, offset=0
            )
            assert total_subs_a == 1
            assert subs_a[0].id == sub_a.id

            # 2. User B cannot read, insert for, update, or delete User A's private records
            subs_b, total_subs_b = await store.list_submissions(
                user_b, problem_id=None, limit=20, offset=0
            )
            assert subs_b == []
            assert total_subs_b == 0

            events_b, total_events_b = await store.list_practice_events(
                user_b, problem_id=None, limit=20, offset=0
            )
            assert events_b == []
            assert total_events_b == 0

            assert await store.get_sync_state(user_b, "leetcode_public") is None

            b_headers = {
                "apikey": pub_key,
                "Authorization": f"Bearer {user_b.access_token}",
                "Content-Type": "application/json",
            }
            prof_peek = await client.get(
                f"{api_url}/rest/v1/profiles",
                headers=b_headers,
                params={"user_id": f"eq.{user_a.user_id}", "select": "*"},
            )
            assert prof_peek.status_code == 200
            assert prof_peek.json() == []

            sub_peek = await client.get(
                f"{api_url}/rest/v1/submissions",
                headers=b_headers,
                params={"user_id": f"eq.{user_a.user_id}", "select": "*"},
            )
            assert sub_peek.status_code == 200
            assert sub_peek.json() == []

            spoof_insert = await client.post(
                f"{api_url}/rest/v1/submissions",
                headers=b_headers,
                json={
                    "user_id": str(user_a.user_id),
                    "problem_id": str(two_sum.id),
                    "provider": "manual",
                    "language": "cpp",
                    "outcome": "Accepted",
                    "submitted_at": datetime.now(UTC).isoformat(),
                },
            )
            assert spoof_insert.status_code in {401, 403}

            spoof_patch = await client.patch(
                f"{api_url}/rest/v1/profiles",
                headers={**b_headers, "Prefer": "return=representation"},
                params={"user_id": f"eq.{user_a.user_id}"},
                json={"display_name": "Tampered"},
            )
            assert spoof_patch.status_code == 200
            assert spoof_patch.json() == []

            spoof_delete = await client.delete(
                f"{api_url}/rest/v1/submissions",
                headers={**b_headers, "Prefer": "return=representation"},
                params={"id": f"eq.{sub_a.id}"},
            )
            assert spoof_delete.status_code == 200
            assert spoof_delete.json() == []

            # Confirm User A's records remained intact
            assert (await store.get_or_create_profile(user_a)).display_name == f"Alice {run_id}"
            assert (await store.list_submissions(user_a, problem_id=None, limit=20, offset=0))[
                1
            ] == 1

            # 3. Unauthenticated (anon) callers cannot read or mutate protected tables
            anon_headers = {"apikey": pub_key, "Content-Type": "application/json"}
            for table in (
                "profiles",
                "submissions",
                "practice_events",
                "user_problem_status",
                "sync_state",
                "problems",
                "topic_tag_mappings",
                "mastery_evidence_events",
                "concept_mastery",
                "concept_mastery_history",
                "recommendations",
                "recommendation_outcomes",
                "llm_feedback",
            ):
                anon_get = await client.get(
                    f"{api_url}/rest/v1/{table}",
                    headers=anon_headers,
                    params={"select": "*"},
                )
                assert anon_get.status_code == 200
                assert anon_get.json() == []

            # 4. Sprint 3 mastery + recommendation RPC isolation
            from app.learning.orchestrator import recalculate_and_persist_mastery

            await recalculate_and_persist_mastery(
                store, user_a, trigger_source_type="submission", trigger_source_id=sub_a.id
            )
            assert (await store.list_concept_masteries(user_b))[0].evidence_count == 0
            analytics_b = await store.get_analytics(user_b, window_days=30)
            assert analytics_b.solve_independence_breakdown.get("total_submissions", 0) == 0

            anon_post = await client.post(
                f"{api_url}/rest/v1/profiles",
                headers=anon_headers,
                json={"user_id": str(user_a.user_id), "display_name": "Anon"},
            )
            assert anon_post.status_code in {401, 403}

            api_client = TestClient(create_app(settings))
            assert api_client.get("/api/v1/me/profile").status_code == 401
            assert api_client.get("/api/v1/submissions").status_code == 401
        finally:
            admin_headers = {
                "apikey": srv_key,
                "Authorization": f"Bearer {srv_key}",
            }
            for usr in (user_a, user_b):
                if usr is not None:
                    await client.delete(
                        f"{api_url}/auth/v1/admin/users/{usr.user_id}",
                        headers=admin_headers,
                    )
