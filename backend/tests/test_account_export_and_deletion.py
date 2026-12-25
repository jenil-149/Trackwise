"""Tests for FR-004 account deletion, FR-005 history export, pairing codes, and CORS."""

from __future__ import annotations

import hashlib
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import uuid4

import httpx
from fastapi.testclient import TestClient

from app.auth import AuthenticatedUser
from app.config import Settings
from app.main import create_app
from app.schemas import ReadinessSourceTrigger
from app.storage import InMemoryStore, SupabaseStore
from tests.conftest import TWO_SUM_ID, USER_A_ID, USER_B_ID, make_token


def test_export_includes_mentor_messages_readiness_and_isolates_users(
    client: TestClient, store: InMemoryStore
) -> None:
    import asyncio

    token_a = make_token(USER_A_ID)
    token_b = make_token(USER_B_ID)
    user_a = AuthenticatedUser(user_id=USER_A_ID, access_token=token_a)
    user_b = AuthenticatedUser(user_id=USER_B_ID, access_token=token_b)

    async def _seed() -> None:
        sess_a = await store.get_or_create_mentor_session(user_a, problem_id=TWO_SUM_ID)
        await store.append_mentor_turn(
            user_a,
            session_id=sess_a.id,
            expected_hint_level=1,
            advance_level=True,
            question_preview="How do I avoid O(n^2)?",
            response_payload={
                "summary": "Consider complement lookup",
                "hint": "Track seen values.",
            },
            cited_chunk_ids=[],
            idempotency_key=uuid4(),
            model_version="deterministic-fallback",
            prompt_version="mentor-v1",
            latency_ms=12,
        )
        sess_b = await store.get_or_create_mentor_session(user_b, problem_id=TWO_SUM_ID)
        await store.append_mentor_turn(
            user_b,
            session_id=sess_b.id,
            expected_hint_level=1,
            advance_level=True,
            question_preview="User B private question",
            response_payload={"summary": "User B private hint"},
            cited_chunk_ids=[],
            idempotency_key=uuid4(),
            model_version="deterministic-fallback",
            prompt_version="mentor-v1",
            latency_ms=10,
        )
        await store.create_readiness_assessment(
            user_a,
            problem_id=TWO_SUM_ID,
            submission_id=None,
            assessment_scope="problem_explanation",
            source_trigger=ReadinessSourceTrigger.WEB_EXPLANATION,
            rubric_version="readiness-0.1.0",
            dimension_scores={"approach_selection": {"status": "developing", "score": 3}},
            explanation_summary={"approach_summary": "Hash map complement"},
            strengths=["Clear pattern"],
            gaps=[],
            recommended_actions=[],
            disclaimer="Rubric only",
        )

    asyncio.run(_seed())

    res = client.get("/api/v1/me/export", headers={"Authorization": f"Bearer {token_a}"})
    assert res.status_code == 200
    assert 'attachment; filename="trackwise-learning-history.json"' in res.headers.get(
        "content-disposition", ""
    )
    doc = res.json()
    assert doc["user_id"] == str(USER_A_ID)
    assert len(doc["mentor_sessions"]) == 1
    assert len(doc["mentor_messages"]) == 2
    assert len(doc["readiness_assessments"]) == 1
    assert "User B private" not in res.text


def test_account_deletion_modes_confirmation_guard_and_partial_failure(
    client: TestClient, store: InMemoryStore
) -> None:
    import asyncio

    token_a = make_token(USER_A_ID)
    token_b = make_token(USER_B_ID)
    user_a = AuthenticatedUser(user_id=USER_A_ID, access_token=token_a)
    user_b = AuthenticatedUser(user_id=USER_B_ID, access_token=token_b)

    async def _seed_both() -> None:
        await store.get_or_create_profile(user_a)
        await store.get_or_create_profile(user_b)
        await store.create_readiness_assessment(
            user_a,
            problem_id=TWO_SUM_ID,
            submission_id=None,
            assessment_scope="overall",
            source_trigger=ReadinessSourceTrigger.PORTFOLIO_SYNC,
            rubric_version="readiness-0.1.0",
            dimension_scores={},
            explanation_summary={},
            strengths=[],
            gaps=[],
            recommended_actions=[],
            disclaimer="Rubric only",
        )
        await store.create_readiness_assessment(
            user_b,
            problem_id=TWO_SUM_ID,
            submission_id=None,
            assessment_scope="overall",
            source_trigger=ReadinessSourceTrigger.PORTFOLIO_SYNC,
            rubric_version="readiness-0.1.0",
            dimension_scores={},
            explanation_summary={},
            strengths=[],
            gaps=[],
            recommended_actions=[],
            disclaimer="Rubric only",
        )

    asyncio.run(_seed_both())

    bad_confirm = client.post(
        "/api/v1/me/delete-account",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"confirmation_text": "delete please", "mode": "learning_data_only"},
    )
    assert bad_confirm.status_code == 422

    # Simulated partial failure (table + auth delete failure) reports partial_failure cleanly
    store.simulate_delete_failures.add("sync_state")
    store.simulate_auth_delete_failure = True
    partial_res = client.post(
        "/api/v1/me/delete-account",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"confirmation_text": "DELETE MY ACCOUNT", "mode": "full_account"},
    )
    assert partial_res.status_code == 200
    partial_body = partial_res.json()
    assert partial_body["status"] == "partial_failure"
    assert partial_body["auth_deleted"] is False
    assert "sync_state:simulated_error" in partial_body["failed_steps"]
    assert "auth_user_delete:simulated_provider_error" in partial_body["failed_steps"]

    # Clean retry completes full_account deletion while preserving User B
    store.simulate_delete_failures.clear()
    store.simulate_auth_delete_failure = False
    ok_res = client.post(
        "/api/v1/me/delete-account",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"confirmation_text": "DELETE MY ACCOUNT", "mode": "full_account"},
    )
    assert ok_res.status_code == 200
    ok_body = ok_res.json()
    assert ok_body["status"] == "completed"
    assert ok_body["auth_deleted"] is True
    assert len(ok_body["limitations"]) >= 2

    # User B records are untouched
    res_b = client.get("/api/v1/me/export", headers={"Authorization": f"Bearer {token_b}"})
    assert res_b.status_code == 200
    assert len(res_b.json()["readiness_assessments"]) == 1


def test_supabase_full_account_deletion_requires_service_role_key() -> None:
    import asyncio

    import pytest
    from fastapi import HTTPException

    cfg = Settings(
        backend_env="test",
        supabase_url="https://example.supabase.co",
        supabase_publishable_key="sb_publishable_test_key",
        supabase_service_role_key="",
    )
    sb_store = SupabaseStore(cfg)
    user_a = AuthenticatedUser(user_id=USER_A_ID, access_token="token-a")
    with pytest.raises(HTTPException) as exc_info:
        asyncio.run(sb_store.delete_user_account_data(user_a, mode="full_account"))
    assert exc_info.value.status_code == 503


def test_extension_pairing_is_single_use_and_cors_regex_disabled_by_default(
    client: TestClient,
    store: InMemoryStore,
) -> None:
    import asyncio

    token_a = make_token(USER_A_ID)
    raw_code_id = "pair-code-id-1234567890abcdef"
    code_hash = hashlib.sha256(raw_code_id.encode("utf-8")).hexdigest()

    # Unauthenticated creation is rejected cleanly
    unauth = client.post(
        "/api/v1/me/extension-pairing",
        json={
            "code_id_hash": code_hash,
            "encrypted_session": "aes-gcm-ciphertext-base64",
            "iv": "iv-base64-12bytes",
        },
    )
    assert unauth.status_code == 401

    # Invalid pairing code input is rejected and scrubbed from 422 errors
    secret_code_id = "bad"
    bad_claim = client.post(
        "/api/v1/extension/pairing/claim",
        json={"code_id": secret_code_id},
    )
    assert bad_claim.status_code == 422
    assert f'"{secret_code_id}"' not in bad_claim.text

    # Unknown pairing code returns 404
    unknown = client.post(
        "/api/v1/extension/pairing/claim",
        json={"code_id": "unknown-code-id-1234567890abcdef"},
    )
    assert unknown.status_code == 404

    created = client.post(
        "/api/v1/me/extension-pairing",
        headers={"Authorization": f"Bearer {token_a}"},
        json={
            "code_id_hash": code_hash,
            "encrypted_session": "aes-gcm-ciphertext-base64",
            "iv": "iv-base64-12bytes",
        },
    )
    assert created.status_code == 201

    claim_1 = client.post(
        "/api/v1/extension/pairing/claim",
        json={"code_id": raw_code_id},
    )
    assert claim_1.status_code == 200
    assert claim_1.json()["encrypted_session"] == "aes-gcm-ciphertext-base64"

    # Second claim fails cleanly (single-use + wiped)
    claim_2 = client.post(
        "/api/v1/extension/pairing/claim",
        json={"code_id": raw_code_id},
    )
    assert claim_2.status_code == 404

    # Expired pairing code cannot be claimed
    expired_raw = "expired-pair-code-id-1234567890abcd"
    expired_hash = hashlib.sha256(expired_raw.encode("utf-8")).hexdigest()
    asyncio.run(
        store.create_extension_pairing_code(
            AuthenticatedUser(user_id=USER_A_ID, access_token=token_a),
            code_id_hash=expired_hash,
            encrypted_session="expired-ciphertext",
            iv="iv-expired-bytes",
            expires_at=datetime.now(UTC) - timedelta(seconds=5),
        )
    )
    expired_claim = client.post(
        "/api/v1/extension/pairing/claim",
        json={"code_id": expired_raw},
    )
    assert expired_claim.status_code == 404

    # Default CORS denies unknown extension origins unless explicitly configured
    default_app = create_app(Settings(backend_env="test"))
    default_client = TestClient(default_app)
    cors_blocked = default_client.options(
        "/health",
        headers={
            "Origin": "chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            "Access-Control-Request-Method": "GET",
        },
    )
    assert "access-control-allow-origin" not in cors_blocked.headers


def test_supabase_pairing_handles_db_errors_and_migration_wipe_constraint() -> None:
    import asyncio

    import pytest
    from fastapi import HTTPException

    migrations_dir = Path(__file__).resolve().parents[2] / "supabase" / "migrations"
    sql_0010 = (migrations_dir / "0010_readiness_and_exports.sql").read_text(encoding="utf-8")
    sql_0012 = (migrations_dir / "0012_fix_extension_pairing_constraints.sql").read_text(
        encoding="utf-8"
    )
    # Regression guard for pairing 400 fix: consumed rows with wiped iv='' must satisfy CHECK.
    assert "consumed_at IS NOT NULL OR char_length(iv) BETWEEN 1 AND 128" in sql_0010
    assert "DROP CONSTRAINT IF EXISTS extension_pairing_codes_iv_check" in sql_0012
    assert "consumed_at IS NOT NULL OR char_length(iv) BETWEEN 1 AND 128" in sql_0012
    assert "DROP CONSTRAINT IF EXISTS extension_pairing_codes_encrypted_session_check" in sql_0012
    assert "BETWEEN 1 AND 16384" in sql_0012

    def _bad_400_handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            400,
            json={"code": "23514", "message": "new row violates check constraint"},
        )

    cfg = Settings(
        backend_env="test",
        supabase_url="https://example.supabase.co",
        supabase_publishable_key="sb_publishable_test_key",
        supabase_service_role_key="sb_secret_test_service_key",
    )
    sb_store = SupabaseStore(cfg, transport=httpx.MockTransport(_bad_400_handler))
    with pytest.raises(HTTPException) as exc_info:
        asyncio.run(sb_store.claim_extension_pairing_code(code_id_hash="a" * 64))
    assert exc_info.value.status_code == 400
    assert "Database request failed (400)" in str(exc_info.value.detail)
    assert "23514" not in str(exc_info.value.detail)

    no_sr_store = SupabaseStore(
        Settings(
            backend_env="test",
            supabase_url="https://example.supabase.co",
            supabase_publishable_key="sb_publishable_test_key",
            supabase_service_role_key="",
        )
    )
    with pytest.raises(HTTPException) as no_sr_exc:
        asyncio.run(no_sr_store.claim_extension_pairing_code(code_id_hash="a" * 64))
    assert no_sr_exc.value.status_code == 503


async def test_concurrent_pairing_redemption_succeeds_exactly_once() -> None:
    import asyncio

    store = InMemoryStore()
    user_a = AuthenticatedUser(user_id=USER_A_ID, access_token=make_token(USER_A_ID))
    code_hash = hashlib.sha256(b"concurrent-pair-code-1234567890").hexdigest()
    await store.create_extension_pairing_code(
        user_a,
        code_id_hash=code_hash,
        encrypted_session="cipher-once",
        iv="iv-once-12bytes",
        expires_at=datetime.now(UTC) + timedelta(minutes=5),
    )

    results = await asyncio.gather(
        store.claim_extension_pairing_code(code_id_hash=code_hash),
        store.claim_extension_pairing_code(code_id_hash=code_hash),
        store.claim_extension_pairing_code(code_id_hash=code_hash),
    )
    claimed = [item for item in results if item is not None]
    assert len(claimed) == 1
    assert claimed[0].encrypted_session == "cipher-once"
    assert store.extension_pairing_codes[code_hash]["encrypted_session"] == ""
    assert store.extension_pairing_codes[code_hash]["iv"] == ""
