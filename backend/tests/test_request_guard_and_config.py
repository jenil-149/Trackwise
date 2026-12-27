"""Tests for RequestGuardMiddleware (size/header limits) and Settings env precedence."""

import json
from pathlib import Path

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.auth import verify_supabase_jwt
from app.config import _DEFAULT_ENV_FILES, Settings
from app.main import create_app, get_store
from app.storage import SupabaseStore
from tests.conftest import TEST_JWT_SECRET, TWO_SUM_ID, USER_A_ID, make_token
from tests.fakes import InMemoryStore


def _make_small_limit_app(max_bytes: int = 256):
    settings = Settings(
        backend_env="test",
        supabase_jwt_secret=TEST_JWT_SECRET,
        supabase_url="https://example.supabase.co",
        max_request_bytes=max_bytes,
    )
    app = create_app(settings)
    store = InMemoryStore()
    app.dependency_overrides[get_store] = lambda: store
    from app.config import get_settings

    app.dependency_overrides[get_settings] = lambda: settings
    return app


async def _call_asgi(
    app,
    *,
    method: str,
    path: str,
    headers: list[tuple[bytes, bytes]],
    chunks: list[bytes],
) -> tuple[int, dict[str, str], bytes]:
    idx = 0

    async def receive():
        nonlocal idx
        if idx < len(chunks):
            chunk = chunks[idx]
            idx += 1
            return {
                "type": "http.request",
                "body": chunk,
                "more_body": idx < len(chunks),
            }
        return {"type": "http.request", "body": b"", "more_body": False}

    status_code = 0
    resp_headers: dict[str, str] = {}
    body_parts: list[bytes] = []

    async def send(message):
        nonlocal status_code, resp_headers
        if message["type"] == "http.response.start":
            status_code = message["status"]
            resp_headers = {
                k.decode("latin-1").lower(): v.decode("latin-1")
                for k, v in message.get("headers", [])
            }
        elif message["type"] == "http.response.body":
            body_parts.append(message.get("body", b""))

    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": method,
        "scheme": "http",
        "path": path,
        "raw_path": path.encode("ascii"),
        "query_string": b"",
        "headers": headers,
        "client": ("127.0.0.1", 12345),
        "server": ("testserver", 80),
    }
    await app(scope, receive, send)
    return status_code, resp_headers, b"".join(body_parts)


@pytest.mark.parametrize("bad_length", [b"abc", b"-10", b""])
async def test_malformed_content_length_returns_400_with_correlation_id(bad_length: bytes) -> None:
    app = _make_small_limit_app(max_bytes=512)
    status_code, headers, body = await _call_asgi(
        app,
        method="POST",
        path="/api/v1/submissions",
        headers=[
            (b"content-length", bad_length),
            (b"x-correlation-id", b"cid-malformed-1"),
        ],
        chunks=[b"{}"],
    )
    assert status_code == 400
    assert headers["x-correlation-id"] == "cid-malformed-1"
    assert json.loads(body)["detail"] == "Invalid Content-Length header."


async def test_conflicting_content_length_headers_return_400() -> None:
    app = _make_small_limit_app(max_bytes=512)
    status_code, headers, _ = await _call_asgi(
        app,
        method="POST",
        path="/api/v1/submissions",
        headers=[
            (b"content-length", b"10"),
            (b"content-length", b"20"),
            (b"x-correlation-id", b"cid-conflict-1"),
        ],
        chunks=[b"{}"],
    )
    assert status_code == 400
    assert headers["x-correlation-id"] == "cid-conflict-1"
    assert headers["x-content-type-options"] == "nosniff"
    assert headers["x-frame-options"] == "DENY"
    assert headers["referrer-policy"] == "strict-origin-when-cross-origin"


def test_security_headers_attached_to_normal_responses() -> None:
    app = _make_small_limit_app()
    client = TestClient(app)
    resp = client.get("/health")
    assert resp.status_code == 200
    assert resp.headers["x-content-type-options"] == "nosniff"
    assert resp.headers["x-frame-options"] == "DENY"
    assert resp.headers["referrer-policy"] == "strict-origin-when-cross-origin"


def test_oversized_content_length_returns_413_and_preserves_correlation_id() -> None:
    app = _make_small_limit_app(max_bytes=100)
    client = TestClient(app)
    token = make_token(USER_A_ID)

    resp = client.post(
        "/api/v1/submissions",
        headers={
            "Authorization": f"Bearer {token}",
            "X-Correlation-ID": "cid-large-header",
        },
        json={
            "problem_id": str(TWO_SUM_ID),
            "language": "cpp",
            "outcome": "Accepted",
            "metadata": {"pad": "x" * 200},
        },
    )
    assert resp.status_code == 413
    assert resp.headers["X-Correlation-ID"] == "cid-large-header"


def test_chunked_request_without_content_length_enforces_limit_and_replays_body() -> None:
    app = _make_small_limit_app(max_bytes=256)
    client = TestClient(app)
    token = make_token(USER_A_ID)

    small_payload = json.dumps(
        {
            "problem_id": str(TWO_SUM_ID),
            "language": "cpp",
            "outcome": "Accepted",
        }
    ).encode("utf-8")
    midpoint = len(small_payload) // 2

    ok_resp = client.post(
        "/api/v1/submissions",
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
            "X-Correlation-ID": "cid-chunked-ok",
        },
        content=iter([small_payload[:midpoint], small_payload[midpoint:]]),
    )
    assert ok_resp.status_code == 201
    assert ok_resp.headers["X-Correlation-ID"] == "cid-chunked-ok"
    assert ok_resp.json()["problem_id"] == str(TWO_SUM_ID)

    oversized_resp = client.post(
        "/api/v1/submissions",
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
            "X-Correlation-ID": "cid-chunked-big",
        },
        content=iter([b"{" + b"a" * 150, b"b" * 150 + b"}"]),
    )
    assert oversized_resp.status_code == 413
    assert oversized_resp.headers["X-Correlation-ID"] == "cid-chunked-big"


async def test_streamed_body_exceeding_declared_small_content_length_returns_413() -> None:
    app = _make_small_limit_app(max_bytes=64)
    token = make_token(USER_A_ID)

    status_code, headers, _ = await _call_asgi(
        app,
        method="POST",
        path="/api/v1/submissions",
        headers=[
            (b"authorization", f"Bearer {token}".encode("ascii")),
            (b"content-type", b"application/json"),
            (b"content-length", b"10"),
            (b"x-correlation-id", b"cid-spoof-cl"),
        ],
        chunks=[b'{"pad":"' + b"x" * 128 + b'"}'],
    )
    assert status_code == 413
    assert headers["x-correlation-id"] == "cid-spoof-cl"


def test_settings_supports_root_and_backend_env_with_os_env_precedence(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    root_dir = tmp_path / "repo"
    backend_dir = root_dir / "backend"
    backend_dir.mkdir(parents=True)

    root_env = root_dir / ".env"
    backend_env = backend_dir / ".env"
    root_env.write_text(
        "BACKEND_ENV=from_root\nLOG_LEVEL=WARNING\nALLOWED_ORIGINS=http://root.local\n",
        encoding="utf-8",
    )
    backend_env.write_text(
        "BACKEND_ENV=from_backend\nLOG_LEVEL=DEBUG\n",
        encoding="utf-8",
    )

    monkeypatch.delenv("BACKEND_ENV", raising=False)
    monkeypatch.delenv("ALLOWED_ORIGINS", raising=False)
    monkeypatch.setenv("LOG_LEVEL", "ERROR")
    settings = Settings(_env_file=(root_env, backend_env))

    assert settings.allowed_origins == "http://root.local"
    assert settings.backend_env == "from_backend"
    assert settings.log_level == "ERROR"

    expected_backend_dir = Path(__file__).resolve().parent.parent
    expected_env_files = (
        expected_backend_dir.parent / ".env",
        expected_backend_dir / ".env",
    )
    assert expected_env_files == _DEFAULT_ENV_FILES


def test_placeholder_supabase_credentials_raise_clear_setup_errors() -> None:
    placeholder_settings = Settings(
        backend_env="test",
        supabase_url="https://your-project-ref.supabase.co",
        supabase_publishable_key="sb_publishable_replace_me",
        supabase_service_role_key="sb_secret_replace_me",
        supabase_jwt_secret="replace_with_jwt_secret_if_hs256_or_use_jwks",
    )

    with pytest.raises(HTTPException) as store_exc:
        SupabaseStore(placeholder_settings)
    assert store_exc.value.status_code == 500
    assert "must be configured" in str(store_exc.value.detail)

    token = make_token(USER_A_ID)
    with pytest.raises(HTTPException) as auth_exc:
        verify_supabase_jwt(token, placeholder_settings)
    assert auth_exc.value.status_code == 500
    assert "not configured" in str(auth_exc.value.detail)


def test_health_live_and_ready_endpoints() -> None:
    from app.config import get_settings

    # Ready when Supabase URL and publishable key are configured
    app_ok = _make_small_limit_app()
    configured = Settings(
        backend_env="test",
        supabase_url="https://example.supabase.co",
        supabase_publishable_key="sb_publishable_test_key",
    )
    app_ok.dependency_overrides[get_settings] = lambda: configured
    with TestClient(app_ok) as client:
        assert client.get("/health").status_code == 200
        live = client.get("/health/live")
        assert live.status_code == 200
        assert live.json()["status"] == "ok"
        assert "x-correlation-id" in {k.lower() for k in live.headers}

        ready = client.get("/health/ready")
        assert ready.status_code == 200
        assert ready.json()["status"] == "ready"
        assert ready.json()["checks"] == {"http_client": "ok", "supabase_config": "ok"}

    # Not ready (503) when Supabase config is missing; /health/live stays 200
    missing = Settings(
        backend_env="test",
        supabase_url="",
        supabase_publishable_key="",
    )
    app_missing = create_app(missing)
    app_missing.dependency_overrides[get_settings] = lambda: missing
    with TestClient(app_missing) as client:
        assert client.get("/health/live").status_code == 200
        not_ready = client.get("/health/ready")
        assert not_ready.status_code == 503
        assert not_ready.json()["status"] == "not_ready"
        assert not_ready.json()["checks"]["supabase_config"] == "missing"


async def test_health_ready_deep_probe_is_cached_and_handles_unreachable() -> None:
    import httpx

    from app.config import get_settings
    from app.main import _close_gemini_client

    configured = Settings(
        backend_env="test",
        supabase_url="https://example.supabase.co",
        supabase_publishable_key="sb_publishable_test_key",
    )
    app = create_app(configured)
    app.dependency_overrides[get_settings] = lambda: configured
    probe_calls = 0

    def handler(_request: httpx.Request) -> httpx.Response:
        nonlocal probe_calls
        probe_calls += 1
        return httpx.Response(200, json={})

    with TestClient(app) as client:
        app.state.http_client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
        try:
            r1 = client.get("/health/ready?deep=true")
            r2 = client.get("/health/ready?deep=true")
            assert r1.status_code == 200
            assert r2.status_code == 200
            assert r1.json()["checks"]["supabase_reachable"] == "ok"
            assert probe_calls == 1
        finally:
            await app.state.http_client.aclose()

    await _close_gemini_client(None)


def test_shared_gemini_client_reused_and_closed_on_shutdown(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from types import SimpleNamespace

    from app.main import _get_shared_gemini_client

    created = 0
    closed_sync = 0
    closed_async = 0

    class FakeAio:
        async def aclose(self) -> None:
            nonlocal closed_async
            closed_async += 1

    class FakeClient:
        def __init__(self, *, api_key: str) -> None:
            nonlocal created
            created += 1
            self.aio = FakeAio()

        def close(self) -> None:
            nonlocal closed_sync
            closed_sync += 1

    import google

    monkeypatch.setattr(google, "genai", SimpleNamespace(Client=FakeClient), raising=False)
    app = create_app(Settings(backend_env="test"))
    with TestClient(app):
        fake_req = SimpleNamespace(app=app)
        c1 = _get_shared_gemini_client(fake_req, "fake-key-1")  # type: ignore[arg-type]
        c2 = _get_shared_gemini_client(fake_req, "fake-key-1")  # type: ignore[arg-type]
        assert c1 is c2
        assert created == 1
    assert closed_async == 1
    assert closed_sync == 1


def test_structured_json_log_formatter_includes_correlation_id() -> None:
    import logging

    from app.main import _correlation_id_ctx, _StructuredJsonFormatter

    formatter = _StructuredJsonFormatter()
    token = _correlation_id_ctx.set("cid-test-json")
    try:
        record = logging.LogRecord(
            name="trackwise.test",
            level=logging.WARNING,
            pathname=__file__,
            lineno=1,
            msg="upstream_check status=%s",
            args=(503,),
            exc_info=None,
        )
        record.correlation_id = _correlation_id_ctx.get("-")
        parsed = json.loads(formatter.format(record))
    finally:
        _correlation_id_ctx.reset(token)

    assert parsed["correlation_id"] == "cid-test-json"
    assert parsed["level"] == "WARNING"
    assert parsed["logger"] == "trackwise.test"
    assert parsed["message"] == "upstream_check status=503"
    assert "ts" in parsed


def test_server_timing_header_and_cors_max_age_and_request_log(caplog) -> None:
    import logging

    settings = Settings(
        backend_env="test",
        supabase_jwt_secret=TEST_JWT_SECRET,
        supabase_url="https://example.supabase.co",
        cors_origins=["https://trackwise.example"],
    )
    app = create_app(settings)
    store = InMemoryStore()
    app.dependency_overrides[get_store] = lambda: store
    from app.config import get_settings

    app.dependency_overrides[get_settings] = lambda: settings

    with TestClient(app) as client, caplog.at_level(logging.INFO, logger="trackwise.api"):
        preflight = client.options(
            "/api/v1/problems",
            headers={
                "Origin": "https://trackwise.example",
                "Access-Control-Request-Method": "GET",
            },
        )
        assert preflight.headers.get("access-control-max-age") == "7200"

        token = make_token(USER_A_ID)
        resp = client.get(
            "/api/v1/problems?q=secret-query",
            headers={"Authorization": f"Bearer {token}"},
        )
        assert resp.status_code == 200
        server_timing = resp.headers.get("server-timing", "")
        assert server_timing.startswith("app;dur=")
        dur_ms = float(server_timing.split("=", 1)[1])
        assert dur_ms >= 0.0

    req_logs = [rec.getMessage() for rec in caplog.records if "http_request" in rec.getMessage()]
    assert req_logs
    assert "path=/api/v1/problems" in req_logs[-1]
    assert "secret-query" not in req_logs[-1]


async def test_request_log_sanitizes_control_chars_and_logs_non_exact_health_prefix(caplog) -> None:
    import logging

    app = _make_small_limit_app(max_bytes=512)
    with caplog.at_level(logging.INFO, logger="trackwise.api"):
        await _call_asgi(
            app,
            method="GET",
            path="/healthcheck\r\nFAKE_LOG",
            headers=[],
            chunks=[],
        )
        await _call_asgi(
            app,
            method="GET",
            path="/health/live",
            headers=[],
            chunks=[],
        )

    req_logs = [rec.getMessage() for rec in caplog.records if "http_request" in rec.getMessage()]
    assert len(req_logs) == 1
    assert "path=/healthcheck??FAKE_LOG" in req_logs[0]
    assert "\r" not in req_logs[0]
    assert "\n" not in req_logs[0]
