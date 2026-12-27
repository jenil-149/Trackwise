"""Pytest fixtures for isolated FastAPI contract and invariant tests."""

from datetime import UTC, datetime, timedelta
from uuid import UUID

import jwt
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app, get_store
from tests.fakes import InMemoryStore

TEST_JWT_SECRET = "test-only-hs256-secret-that-is-at-least-32-bytes"
USER_A_ID = UUID("11111111-1111-1111-1111-111111111111")
USER_B_ID = UUID("22222222-2222-2222-2222-222222222222")
TWO_SUM_ID = UUID("00000000-0000-0000-0000-000000000101")


def make_token(user_id: UUID, *, expired: bool = False) -> str:
    now = datetime.now(UTC)
    exp = now - timedelta(minutes=5) if expired else now + timedelta(hours=1)
    return jwt.encode(
        {
            "sub": str(user_id),
            "aud": "authenticated",
            "iss": "https://example.supabase.co/auth/v1",
            "role": "authenticated",
            "email": f"{user_id.hex[:6]}@example.com",
            "exp": int(exp.timestamp()),
        },
        TEST_JWT_SECRET,
        algorithm="HS256",
    )


@pytest.fixture
def store() -> InMemoryStore:
    return InMemoryStore()


@pytest.fixture
def client(store: InMemoryStore) -> TestClient:
    settings = Settings(
        backend_env="test",
        supabase_jwt_secret=TEST_JWT_SECRET,
        supabase_url="https://example.supabase.co",
    )
    app = create_app(settings)
    app.dependency_overrides[get_store] = lambda: store
    from app.config import get_settings

    app.dependency_overrides[get_settings] = lambda: settings
    return TestClient(app)
