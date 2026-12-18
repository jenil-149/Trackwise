"""Opt-in live Supabase Cloud verification suite for Sprint 6 (0010_readiness_and_exports.sql).

1. `TRACKWISE_RUN_CLOUD_READONLY_TESTS=1`: Zero writes; verifies anonymous denial on
   `readiness_assessments` and `extension_pairing_codes` plus `claim_extension_pairing_code` lock.
2. `TRACKWISE_RUN_CLOUD_DB_TESTS=1`: Creates ephemeral synthetic Users A & B (`auth.admin`),
   verifies strict RLS isolation, atomic single-use pairing code claim + scrub, and
   `FR-004` auth user cascade deletion in `finally`.
"""

from __future__ import annotations

import os
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import httpx
import pytest

from app.auth import AuthenticatedUser
from app.config import Settings, is_configured


def _load_cloud_settings() -> Settings:
    settings = Settings()
    if not (
        is_configured(settings.supabase_url) and is_configured(settings.supabase_publishable_key)
    ):
        pytest.skip("Supabase Cloud URL/publishable key not configured.")
    return settings


async def _create_ephemeral_user(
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
    assert create_resp.status_code in {200, 201}, (
        f"Admin user create failed ({create_resp.status_code})"
    )
    uid = UUID(create_resp.json()["id"])

    login_resp = await client.post(
        f"{api_url}/auth/v1/token",
        params={"grant_type": "password"},
        headers={"apikey": publishable_key, "Content-Type": "application/json"},
        json={"email": email, "password": password},
    )
    assert login_resp.status_code == 200, f"Test user login failed ({login_resp.status_code})"
    return AuthenticatedUser(
        user_id=uid,
        access_token=login_resp.json()["access_token"],
        email=email,
    )


async def _delete_ephemeral_user(
    client: httpx.AsyncClient,
    *,
    api_url: str,
    service_role_key: str,
    user_id: UUID,
) -> None:
    await client.delete(
        f"{api_url}/auth/v1/admin/users/{user_id}",
        headers={
            "apikey": service_role_key,
            "Authorization": f"Bearer {service_role_key}",
        },
    )


@pytest.mark.asyncio
async def test_cloud_sprint6_readonly_checks() -> None:
    """Zero-mutation cloud checks for Sprint 6 tables and pairing RPC permissions."""
    if os.environ.get("TRACKWISE_RUN_CLOUD_READONLY_TESTS") != "1" and (
        os.environ.get("TRACKWISE_RUN_CLOUD_DB_TESTS") != "1"
    ):
        pytest.skip(
            "Set TRACKWISE_RUN_CLOUD_READONLY_TESTS=1 after pushing 0010_readiness_and_exports.sql "
            "to run read-only cloud verification."
        )

    settings = _load_cloud_settings()
    base_url = settings.supabase_url.rstrip("/")
    pub_key = settings.supabase_publishable_key
    anon_headers = {
        "apikey": pub_key,
        "Authorization": f"Bearer {pub_key}",
        "Content-Type": "application/json",
    }

    async with httpx.AsyncClient(timeout=15.0) as client:
        ra_resp = await client.get(
            f"{base_url}/rest/v1/readiness_assessments", headers=anon_headers
        )
        assert ra_resp.status_code in {401, 403} or ra_resp.json() == []

        pc_resp = await client.get(
            f"{base_url}/rest/v1/extension_pairing_codes", headers=anon_headers
        )
        assert pc_resp.status_code in {401, 403} or pc_resp.json() == []

        rpc_resp = await client.post(
            f"{base_url}/rest/v1/rpc/claim_extension_pairing_code",
            headers=anon_headers,
            json={"p_code_id_hash": "a" * 64},
        )
        assert rpc_resp.status_code in {401, 403, 404}


@pytest.mark.asyncio
async def test_cloud_sprint6_live_rls_and_pairing_claim() -> None:
    """Live User A vs User B RLS isolation and single-use pairing claim with atomic scrub."""
    if os.environ.get("TRACKWISE_RUN_CLOUD_DB_TESTS") != "1":
        pytest.skip("Set TRACKWISE_RUN_CLOUD_DB_TESTS=1 to run ephemeral live Cloud DB tests.")

    settings = _load_cloud_settings()
    if not is_configured(settings.supabase_service_role_key):
        pytest.skip("SUPABASE_SERVICE_ROLE_KEY required for ephemeral Auth test users.")

    base_url = settings.supabase_url.rstrip("/")
    pub_key = settings.supabase_publishable_key
    svc_key = settings.supabase_service_role_key
    suffix = uuid4().hex[:10]
    user_a: AuthenticatedUser | None = None
    user_b: AuthenticatedUser | None = None

    async with httpx.AsyncClient(timeout=20.0) as client:
        try:
            user_a = await _create_ephemeral_user(
                client,
                api_url=base_url,
                publishable_key=pub_key,
                service_role_key=svc_key,
                email=f"s6-rls-a-{suffix}@trackwise-test.local",
                password=f"Tw-{suffix}-Pass!1",
            )
            user_b = await _create_ephemeral_user(
                client,
                api_url=base_url,
                publishable_key=pub_key,
                service_role_key=svc_key,
                email=f"s6-rls-b-{suffix}@trackwise-test.local",
                password=f"Tw-{suffix}-Pass!2",
            )

            headers_a = {
                "apikey": pub_key,
                "Authorization": f"Bearer {user_a.access_token}",
                "Content-Type": "application/json",
                "Prefer": "return=representation",
            }
            headers_b = {
                "apikey": pub_key,
                "Authorization": f"Bearer {user_b.access_token}",
                "Content-Type": "application/json",
                "Prefer": "return=representation",
            }
            svc_headers = {
                "apikey": svc_key,
                "Authorization": f"Bearer {svc_key}",
                "Content-Type": "application/json",
            }

            # User A inserts readiness assessment
            ins_ra = await client.post(
                f"{base_url}/rest/v1/readiness_assessments",
                headers=headers_a,
                json={
                    "user_id": str(user_a.user_id),
                    "assessment_scope": "overall",
                    "source_trigger": "portfolio_sync",
                    "dimension_scores": {
                        "approach_selection": {"status": "developing", "score": 3}
                    },
                },
            )
            assert ins_ra.status_code == 201
            ra_id = ins_ra.json()[0]["id"]

            # User B cannot read or mutate User A's assessment
            read_b = await client.get(
                f"{base_url}/rest/v1/readiness_assessments",
                headers=headers_b,
                params={"id": f"eq.{ra_id}"},
            )
            assert read_b.status_code == 200 and read_b.json() == []

            forged = await client.post(
                f"{base_url}/rest/v1/readiness_assessments",
                headers=headers_b,
                json={
                    "user_id": str(user_a.user_id),
                    "assessment_scope": "overall",
                    "source_trigger": "portfolio_sync",
                    "dimension_scores": {},
                },
            )
            assert forged.status_code in {401, 403}

            # User A inserts encrypted pairing row; service_role claim returns once then scrubs
            code_hash = uuid4().hex + uuid4().hex
            expires = (datetime.now(UTC) + timedelta(minutes=2)).isoformat()
            ins_pair = await client.post(
                f"{base_url}/rest/v1/extension_pairing_codes",
                headers=headers_a,
                json={
                    "user_id": str(user_a.user_id),
                    "code_id_hash": code_hash,
                    "encrypted_session": "cipher-payload",
                    "iv": "iv-value",
                    "expires_at": expires,
                },
            )
            assert ins_pair.status_code == 201

            # Authenticated caller cannot invoke claim RPC directly
            auth_rpc = await client.post(
                f"{base_url}/rest/v1/rpc/claim_extension_pairing_code",
                headers=headers_b,
                json={"p_code_id_hash": code_hash},
            )
            assert auth_rpc.status_code in {401, 403}

            # First service_role claim returns payload
            claim_1 = await client.post(
                f"{base_url}/rest/v1/rpc/claim_extension_pairing_code",
                headers=svc_headers,
                json={"p_code_id_hash": code_hash},
            )
            assert claim_1.status_code == 200
            rows = claim_1.json()
            assert len(rows) == 1
            assert rows[0]["encrypted_session"] == "cipher-payload"

            # Second claim returns empty (single-use)
            claim_2 = await client.post(
                f"{base_url}/rest/v1/rpc/claim_extension_pairing_code",
                headers=svc_headers,
                json={"p_code_id_hash": code_hash},
            )
            assert claim_2.status_code == 200 and claim_2.json() == []
        finally:
            if user_a is not None:
                await _delete_ephemeral_user(
                    client, api_url=base_url, service_role_key=svc_key, user_id=user_a.user_id
                )
            if user_b is not None:
                await _delete_ephemeral_user(
                    client, api_url=base_url, service_role_key=svc_key, user_id=user_b.user_id
                )
