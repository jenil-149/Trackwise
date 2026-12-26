"""FastAPI entrypoint for Trackwise backend."""

import asyncio
import contextvars
import hashlib
import json
import logging
import os
import threading
import time as monotonic_time
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime, time, timedelta
from typing import Annotated, Any
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx
from fastapi import BackgroundTasks, Depends, FastAPI, HTTPException, Query, Request, status
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.datastructures import Headers, MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.analysis import run_transient_analysis
from app.analysis.persistence import persist_transient_analysis_and_mistakes
from app.analysis.pipeline import canonicalize_source_code, utc_now
from app.analysis.providers.base import LLMProvider
from app.analysis.providers.llm_gemini import is_gemini_sdk_available
from app.analysis.types import MistakeStatus
from app.auth import AuthenticatedUser, get_current_user
from app.config import (
    Settings,
    get_settings,
    is_configured,
    is_embedding_configured,
    is_llm_configured,
)
from app.ingestion import ingest_json_batch, ingest_manual_submission, run_provider_sync
from app.learning.backfill import enrich_problems_with_curated_tags
from app.learning.orchestrator import (
    pull_additional_workout_tasks,
    recalculate_and_persist_mastery,
    sync_and_build_workout,
)
from app.learning.readiness import (
    READINESS_DISCLAIMER,
    READINESS_RUBRIC_VERSION,
    build_readiness_overview,
    evaluate_readiness_dimensions,
)
from app.mentor import MentorProvider, MentorService, build_optional_mentor_provider
from app.rag.embeddings import EmbeddingProvider, GeminiEmbeddingProvider
from app.rag.indexer import index_user_knowledge
from app.rag.retriever import HybridRetriever, build_optional_embedding_provider
from app.rate_limit import (
    AsyncUserLockPool,
    RateLimitExceededError,
    SlidingWindowRateLimiter,
    extract_client_ip,
)
from app.schemas import (
    AccountDeleteRequest,
    AccountDeleteResponse,
    AccountExportResponse,
    AnalyseLlmRequest,
    AnalyseSubmissionRequest,
    AnalyticsResponse,
    ConceptDetailResponse,
    ConceptListResponse,
    Difficulty,
    ExtensionPairingClaimRequest,
    ExtensionPairingClaimResponse,
    ExtensionPairingCreateRequest,
    ExtensionPairingCreateResponse,
    FeedbackCreateRequest,
    FeedbackResponse,
    JsonImportRequest,
    JsonImportResponse,
    KnowledgeChunkListResponse,
    KnowledgeIndexRequest,
    KnowledgeIndexResponse,
    KnowledgeSourceType,
    LearnerProfileResponse,
    LlmFeedbackResponse,
    MasteryState,
    MentorAskRequest,
    MentorAskResponse,
    MentorHintRequest,
    MentorReviewRequest,
    MentorSessionDetailResponse,
    MentorSessionListResponse,
    MentorSessionResponse,
    MentorSessionStatus,
    MentorSessionType,
    MentorSessionUpdateRequest,
    MentorTurnResponse,
    MistakeListResponse,
    PracticeEventCreate,
    PracticeEventListResponse,
    PracticeEventResponse,
    ProblemDetail,
    ProblemListResponse,
    ProblemResolveRequest,
    ProblemStatus,
    ProfileResponse,
    ProfileUpdate,
    ReadinessAssessRequest,
    ReadinessOverviewResponse,
    RecommendationActionRequest,
    RecommendationPullRequest,
    RecommendationResponse,
    SubmissionAnalysisHistoryResponse,
    SubmissionAnalysisResponse,
    SubmissionCreate,
    SubmissionListResponse,
    SubmissionResponse,
    SyncRequest,
    SyncResponse,
    SyncStateListResponse,
    WorkoutResponse,
)
from app.storage import SupabaseStore, TrackwiseStore

logger = logging.getLogger("trackwise.backend")
_correlation_id_ctx: contextvars.ContextVar[str] = contextvars.ContextVar(
    "correlation_id", default="-"
)


class _CorrelationIdFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        record.correlation_id = _correlation_id_ctx.get("-")
        return True


class _StructuredJsonFormatter(logging.Formatter):
    """Single-line JSON log formatter without leaking request bodies or credentials."""

    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, Any] = {
            "ts": datetime.fromtimestamp(record.created, tz=UTC).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "correlation_id": getattr(record, "correlation_id", "-"),
            "message": record.getMessage(),
        }
        if record.exc_info:
            payload["exc_type"] = record.exc_info[0].__name__ if record.exc_info[0] else "Exception"
        return json.dumps(payload, separators=(",", ":"))


def _configure_logging(level_name: str) -> None:
    level = getattr(logging, level_name.strip().upper(), logging.INFO)
    tw_logger = logging.getLogger("trackwise")
    tw_logger.setLevel(level)
    if not tw_logger.handlers:
        handler = logging.StreamHandler()
        handler.setFormatter(_StructuredJsonFormatter())
        handler.addFilter(_CorrelationIdFilter())
        tw_logger.addHandler(handler)
        tw_logger.propagate = False


def _read_process_rss_mb() -> float | None:
    try:
        with open("/proc/self/status", encoding="utf-8") as status_file:
            for line in status_file:
                if line.startswith("VmRSS:"):
                    return round(int(line.split()[1]) / 1024, 1)
    except (OSError, ValueError, IndexError):
        return None
    return None


_gemini_client_lock = threading.Lock()


def _get_shared_gemini_client(request: Request | None, api_key: str) -> Any | None:
    """Lazily create and reuse one google-genai Client per FastAPI app instance."""
    if request is None:
        return None
    key_hash = hashlib.sha256(api_key.encode("utf-8")).hexdigest()
    state = request.app.state
    with _gemini_client_lock:
        existing = getattr(state, "gemini_client", None)
        if existing is not None and getattr(state, "gemini_client_key_hash", None) == key_hash:
            return existing
        from google import genai

        client = genai.Client(api_key=api_key)
        state.gemini_client = client
        state.gemini_client_key_hash = key_hash
        return client


async def _close_gemini_client(client: Any | None) -> None:
    if client is None:
        return
    try:
        aio = getattr(client, "aio", None)
        if aio is not None and callable(getattr(aio, "aclose", None)):
            await aio.aclose()
    except Exception as exc:
        logger.warning("gemini_aio_aclose_failed error=%s", type(exc).__name__)
    try:
        if callable(getattr(client, "close", None)):
            client.close()
    except Exception as exc:
        logger.warning("gemini_close_failed error=%s", type(exc).__name__)


_REDACTED_FIELDS = frozenset({"source_code", "code_id", "code_id_hash", "encrypted_session", "iv"})


def _scrub_source_code(value: Any) -> Any:
    """Recursively redact sensitive payloads before returning validation errors."""
    if isinstance(value, dict):
        return {
            k: "[REDACTED]" if k in _REDACTED_FIELDS else _scrub_source_code(v)
            for k, v in value.items()
        }
    if isinstance(value, list):
        return [_scrub_source_code(item) for item in value]
    return value


class RequestGuardMiddleware:
    """Enforce request size limits (with or without Content-Length) and correlation IDs."""

    def __init__(self, app: ASGIApp, *, max_request_bytes: int) -> None:
        self.app = app
        self.max_request_bytes = max_request_bytes

    @staticmethod
    async def _send_error(
        send: Send,
        *,
        status_code: int,
        detail: str,
        correlation_id: str,
    ) -> None:
        response = JSONResponse(
            status_code=status_code,
            content={"detail": detail},
            headers={
                "X-Correlation-ID": correlation_id,
                "X-Content-Type-Options": "nosniff",
                "X-Frame-Options": "DENY",
                "Referrer-Policy": "strict-origin-when-cross-origin",
            },
        )
        await response({"type": "http"}, _empty_receive, send)

    async def _read_bounded_body(self, receive: Receive) -> tuple[bytes, bool]:
        chunks: list[bytes] = []
        total = 0
        while True:
            message = await receive()
            msg_type = message.get("type")
            if msg_type == "http.disconnect":
                break
            if msg_type != "http.request":
                continue
            chunk = message.get("body", b"")
            total += len(chunk)
            if total > self.max_request_bytes:
                return b"", True
            if chunk:
                chunks.append(chunk)
            if not message.get("more_body", False):
                break
        return b"".join(chunks), False

    @staticmethod
    def _replay_receive(body: bytes, downstream_receive: Receive) -> Receive:
        sent = False

        async def _receive() -> Message:
            nonlocal sent
            if not sent:
                sent = True
                return {"type": "http.request", "body": body, "more_body": False}
            return await downstream_receive()

        return _receive

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        headers = Headers(scope=scope)
        correlation_id = headers.get("x-correlation-id") or str(uuid.uuid4())
        raw_lengths = headers.getlist("content-length")

        parsed_length: int | None = None
        if raw_lengths:
            try:
                parsed_values = [int(value.strip()) for value in raw_lengths]
            except ValueError:
                await self._send_error(
                    send,
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Invalid Content-Length header.",
                    correlation_id=correlation_id,
                )
                return
            if any(v < 0 for v in parsed_values) or len(set(parsed_values)) > 1:
                await self._send_error(
                    send,
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Invalid Content-Length header.",
                    correlation_id=correlation_id,
                )
                return
            parsed_length = parsed_values[0]
            if parsed_length > self.max_request_bytes:
                await self._send_error(
                    send,
                    status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                    detail="Request payload exceeds maximum allowed size.",
                    correlation_id=correlation_id,
                )
                return

        app_receive = receive
        method = str(scope.get("method", "GET")).upper()
        should_read_body = (
            method in {"POST", "PUT", "PATCH"}
            or "transfer-encoding" in headers
            or (parsed_length is not None and parsed_length > 0)
        )
        if should_read_body:
            buffered_body, too_large = await self._read_bounded_body(receive)
            if too_large:
                await self._send_error(
                    send,
                    status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                    detail="Request payload exceeds maximum allowed size.",
                    correlation_id=correlation_id,
                )
                return
            app_receive = self._replay_receive(buffered_body, receive)

        req_start = monotonic_time.monotonic()
        status_code_holder = 500
        raw_path = str(scope.get("path", "/"))
        req_path = "".join(
            "?" if ord(ch) < 0x20 or ord(ch) == 0x7F else ch for ch in raw_path[:200]
        )

        async def send_with_observability(message: Message) -> None:
            nonlocal status_code_holder
            if message["type"] == "http.response.start":
                status_code_holder = int(message.get("status", 500))
                duration_ms = max(0.0, (monotonic_time.monotonic() - req_start) * 1000.0)
                resp_headers = MutableHeaders(scope=message)
                resp_headers["X-Correlation-ID"] = correlation_id
                resp_headers["X-Content-Type-Options"] = "nosniff"
                resp_headers["X-Frame-Options"] = "DENY"
                resp_headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
                resp_headers["Server-Timing"] = f"app;dur={duration_ms:.1f}"
            await send(message)

        token = _correlation_id_ctx.set(correlation_id)
        try:
            await self.app(scope, app_receive, send_with_observability)
        finally:
            duration_ms = max(0.0, (monotonic_time.monotonic() - req_start) * 1000.0)
            if raw_path not in {"/health", "/health/live", "/health/ready"}:
                log_fn = logger.warning if duration_ms >= 500.0 else logger.info
                log_fn(
                    "http_request method=%s path=%s status=%s duration_ms=%.1f",
                    method,
                    req_path,
                    status_code_holder,
                    duration_ms,
                )
            _correlation_id_ctx.reset(token)


async def _empty_receive() -> Message:
    return {"type": "http.disconnect"}


def get_store(request: Request, settings: Settings = Depends(get_settings)) -> TrackwiseStore:  # noqa: B008
    http_client = getattr(request.app.state, "http_client", None)
    return SupabaseStore(settings, http_client=http_client)


def get_llm_provider(settings: Settings = Depends(get_settings)) -> LLMProvider | None:  # noqa: B008
    if not is_llm_configured(settings):
        return None
    from app.analysis.providers.llm_gemini import GeminiLlmProvider, is_gemini_sdk_available

    if not is_gemini_sdk_available():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "message": (
                    "Optional Gemini SDK (google-genai) is not installed on the backend. "
                    "Deterministic Tree-sitter analysis remains active."
                ),
                "error_code": "llm_sdk_unavailable",
            },
        )
    return GeminiLlmProvider(
        api_key=settings.gemini_api_key,
        model_version=settings.gemini_model,
        timeout_seconds=settings.llm_timeout_seconds,
        max_output_tokens=settings.llm_max_output_tokens,
    )


def _attach_shared_gemini_client(provider: Any, request: Request, settings: Settings) -> Any:
    """Attach the app-scoped lazy google-genai client to a Gemini provider if unset."""
    if (
        provider is not None
        and getattr(provider, "_client", None) is None
        and hasattr(provider, "_client")
        and is_configured(settings.gemini_api_key)
    ):
        provider._client = _get_shared_gemini_client(request, settings.gemini_api_key)
    return provider


def _build_embedding_provider(settings: Settings) -> EmbeddingProvider:
    if not is_embedding_configured(settings):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "message": (
                    "Optional Gemini embedding provider is disabled or GEMINI_API_KEY "
                    "is not configured."
                ),
                "error_code": "embedding_not_configured",
            },
        )
    if not is_gemini_sdk_available():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "message": "Optional google-genai SDK is not installed on the backend.",
                "error_code": "embedding_sdk_unavailable",
            },
        )
    return GeminiEmbeddingProvider(
        api_key=settings.gemini_api_key,
        model_version=settings.embedding_model,
        embedding_version=settings.embedding_version,
        dimension=settings.embedding_dimension,
        timeout_seconds=settings.embedding_timeout_seconds,
        max_retries=settings.embedding_max_retries,
    )


def get_mentor_provider(
    request: Request,
    settings: Settings = Depends(get_settings),  # noqa: B008
) -> MentorProvider | None:
    if not is_llm_configured(settings) or not is_gemini_sdk_available():
        return None
    return build_optional_mentor_provider(
        settings, client=_get_shared_gemini_client(request, settings.gemini_api_key)
    )


def get_mentor_embedding_provider(
    request: Request,
    settings: Settings = Depends(get_settings),  # noqa: B008
) -> EmbeddingProvider | None:
    if not is_embedding_configured(settings) or not is_gemini_sdk_available():
        return None
    return build_optional_embedding_provider(
        settings, client=_get_shared_gemini_client(request, settings.gemini_api_key)
    )


@asynccontextmanager
async def _app_lifespan(app: FastAPI) -> AsyncIterator[None]:
    cfg: Settings = getattr(app.state, "settings", None) or get_settings()
    app.state.gemini_client = None
    app.state.gemini_client_key_hash = None
    app.state.ready_check_cache = None
    async with httpx.AsyncClient(
        timeout=httpx.Timeout(connect=3.0, read=10.0, write=10.0, pool=3.0),
        limits=httpx.Limits(
            max_connections=50,
            max_keepalive_connections=20,
            keepalive_expiry=30.0,
        ),
    ) as client:
        app.state.http_client = client
        logger.info(
            "backend_startup env=%s pid=%s rss_mb=%s supabase=%s service_role=%s gemini=%s",
            cfg.backend_env,
            os.getpid(),
            _read_process_rss_mb(),
            is_configured(cfg.supabase_url) and is_configured(cfg.supabase_publishable_key),
            is_configured(cfg.supabase_service_role_key),
            is_llm_configured(cfg),
        )
        try:
            yield
        finally:
            gemini_client = getattr(app.state, "gemini_client", None)
            app.state.gemini_client = None
            app.state.gemini_client_key_hash = None
            await _close_gemini_client(gemini_client)
            logger.info("backend_shutdown pid=%s rss_mb=%s", os.getpid(), _read_process_rss_mb())
    app.state.http_client = None


def create_app(settings: Settings | None = None) -> FastAPI:
    cfg = settings or get_settings()
    _configure_logging(cfg.log_level)
    app = FastAPI(
        title="Trackwise API",
        version="0.1.0",
        description="Adaptive coding intelligence and interview-readiness backend.",
        lifespan=_app_lifespan,
    )
    app.state.settings = cfg

    cors_regex = cfg.allowed_origin_regex.strip() or None
    app.add_middleware(
        CORSMiddleware,
        allow_origins=cfg.cors_origins,
        allow_origin_regex=cors_regex,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "X-Correlation-ID"],
        max_age=7200,
    )
    app.add_middleware(RequestGuardMiddleware, max_request_bytes=cfg.max_request_bytes)
    read_limiter = SlidingWindowRateLimiter(
        max_requests=cfg.read_rate_limit_per_minute,
        window_seconds=60,
        max_requests_per_day=cfg.read_rate_limit_per_day,
    )
    analysis_limiter = SlidingWindowRateLimiter(
        max_requests=cfg.analysis_rate_limit_per_minute,
        window_seconds=60,
        max_requests_per_day=cfg.analysis_rate_limit_per_day,
    )
    llm_limiter = SlidingWindowRateLimiter(
        max_requests=cfg.llm_rate_limit_per_minute,
        window_seconds=60,
    )
    embedding_limiter = SlidingWindowRateLimiter(
        max_requests=cfg.embedding_rate_limit_per_minute,
        window_seconds=60,
        max_requests_per_day=cfg.embedding_rate_limit_per_day,
    )
    pairing_limiter = SlidingWindowRateLimiter(
        max_requests=cfg.pairing_rate_limit_per_minute,
        window_seconds=60,
        max_requests_per_day=cfg.pairing_rate_limit_per_day,
    )
    pairing_claim_limiter = SlidingWindowRateLimiter(
        max_requests=cfg.pairing_claim_rate_limit_per_minute,
        window_seconds=60,
        max_requests_per_day=cfg.pairing_claim_rate_limit_per_day,
    )
    privacy_limiter = SlidingWindowRateLimiter(
        max_requests=cfg.account_privacy_rate_limit_per_minute,
        window_seconds=60,
        max_requests_per_day=cfg.account_privacy_rate_limit_per_day,
    )
    ai_user_locks = AsyncUserLockPool()
    enrichment_limit = 0 if cfg.backend_env == "test" else cfg.leetcode_tag_enrichment_max_per_sync

    async def enforce_read_limit(
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
    ) -> None:
        read_limiter.check_and_record(user.user_id)

    @app.exception_handler(RateLimitExceededError)
    async def rate_limit_exception_handler(
        request: Request, exc: RateLimitExceededError
    ) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            content={
                "detail": exc.detail,
                "error_code": exc.error_code,
                "retry_after": exc.retry_after,
            },
            headers=exc.headers,
        )

    @app.exception_handler(RequestValidationError)
    async def sanitized_validation_handler(
        request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        # Option C: never echo source_code payloads back inside validation error details.
        sanitized_errors = []
        for err in exc.errors():
            cleaned = dict(err)
            loc = cleaned.get("loc", ())
            if any(field in loc for field in _REDACTED_FIELDS):
                cleaned["input"] = (
                    "[REDACTED_SOURCE_CODE]" if "source_code" in loc else "[REDACTED]"
                )
            elif "input" in cleaned:
                cleaned["input"] = _scrub_source_code(cleaned["input"])
            sanitized_errors.append(cleaned)
        return JSONResponse(
            status_code=422,
            content={"detail": jsonable_encoder(sanitized_errors)},
        )

    @app.exception_handler(Exception)
    async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
        logger.error(
            "unhandled_exception method=%s path=%s error=%s",
            request.method,
            request.url.path,
            type(exc).__name__,
        )
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content={"detail": "Internal server error."},
        )

    @app.get("/health", tags=["system"])
    @app.get("/health/live", tags=["system"])
    async def health_live() -> dict[str, str]:
        return {"status": "ok", "service": "trackwise-backend", "version": "0.1.0"}

    @app.get("/health/ready", tags=["system"])
    async def health_ready(
        request: Request,
        settings: Annotated[Settings, Depends(get_settings)],
        deep: bool = Query(default=False),
    ) -> JSONResponse:
        checks: dict[str, str] = {
            "http_client": (
                "ok" if getattr(request.app.state, "http_client", None) is not None else "missing"
            ),
            "supabase_config": (
                "ok"
                if is_configured(settings.supabase_url)
                and is_configured(settings.supabase_publishable_key)
                else "missing"
            ),
        }
        ready = all(v == "ok" for v in checks.values())
        if deep and ready:
            now_mono = monotonic_time.monotonic()
            cached = getattr(request.app.state, "ready_check_cache", None)
            if cached is not None and (now_mono - cached[0]) < 30.0:
                checks["supabase_reachable"] = cached[1]
            else:
                http_client: httpx.AsyncClient = request.app.state.http_client
                probe_url = f"{settings.supabase_url.rstrip('/')}/rest/v1/"
                try:
                    probe = await http_client.get(
                        probe_url,
                        headers={"apikey": settings.supabase_publishable_key},
                        timeout=2.0,
                    )
                    reachable = "ok" if probe.status_code < 500 else f"error_{probe.status_code}"
                except httpx.HTTPError as exc:
                    logger.warning("readiness_probe_failed error=%s", type(exc).__name__)
                    reachable = "unreachable"
                request.app.state.ready_check_cache = (now_mono, reachable)
                checks["supabase_reachable"] = reachable
            ready = ready and checks["supabase_reachable"] == "ok"
        return JSONResponse(
            status_code=status.HTTP_200_OK if ready else status.HTTP_503_SERVICE_UNAVAILABLE,
            content={
                "status": "ready" if ready else "not_ready",
                "service": "trackwise-backend",
                "version": "0.1.0",
                "checks": checks,
            },
        )

    @app.get(
        "/api/v1/me/profile",
        response_model=ProfileResponse,
        tags=["profile"],
        dependencies=[Depends(enforce_read_limit)],
    )
    async def get_my_profile(
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
    ) -> ProfileResponse:
        return await store.get_or_create_profile(user)

    @app.patch(
        "/api/v1/me/profile",
        response_model=ProfileResponse,
        tags=["profile"],
        dependencies=[Depends(enforce_read_limit)],
    )
    async def update_my_profile(
        patch: ProfileUpdate,
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
    ) -> ProfileResponse:
        return await store.update_profile(user, patch)

    @app.get(
        "/api/v1/problems",
        response_model=ProblemListResponse,
        tags=["problems"],
        dependencies=[Depends(enforce_read_limit)],
    )
    async def list_problems(
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
        q: str | None = Query(default=None, max_length=120),
        slug: str | None = Query(default=None, max_length=160),
        difficulty: Difficulty | None = None,
        concept: str | None = Query(default=None, max_length=80),
        status_filter: Annotated[ProblemStatus | None, Query(alias="status")] = None,
        limit: int = Query(default=25, ge=1, le=100),
        offset: int = Query(default=0, ge=0),
    ) -> ProblemListResponse:
        items, total = await store.list_problems(
            user,
            query=q,
            difficulty=difficulty,
            concept_key=concept,
            limit=limit,
            offset=offset,
            slug=slug,
            status_filter=status_filter,
        )
        return ProblemListResponse(items=items, total=total, limit=limit, offset=offset)

    @app.post(
        "/api/v1/problems/resolve",
        response_model=ProblemDetail,
        tags=["problems"],
        dependencies=[Depends(enforce_read_limit)],
    )
    async def resolve_problem(
        payload: ProblemResolveRequest,
        request: Request,
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
    ) -> ProblemDetail:
        clean_slug = payload.problem_slug.strip().lower()
        raw_provider = payload.provider.strip().lower() or "leetcode"
        canonical_provider = (
            "leetcode"
            if raw_provider in {"leetcode", "leetcode_public", "leetcode_extension"}
            else raw_provider
        )
        summary = await store.resolve_or_create_problem(
            user,
            problem_id=None,
            problem_slug=clean_slug,
            title=payload.title,
            difficulty=payload.difficulty,
            provider=canonical_provider,
        )
        if not summary.concepts and enrichment_limit > 0 and summary.provider == "leetcode":
            await enrich_problems_with_curated_tags(
                store,
                user,
                problems=[summary],
                max_requests=1,
                http_client=getattr(request.app.state, "http_client", None),
            )
        return await store.get_problem(user, summary.id)

    @app.get(
        "/api/v1/problems/{problem_id}",
        response_model=ProblemDetail,
        tags=["problems"],
        dependencies=[Depends(enforce_read_limit)],
    )
    async def get_problem(
        problem_id: UUID,
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
    ) -> ProblemDetail:
        return await store.get_problem(user, problem_id)

    @app.get(
        "/api/v1/submissions",
        response_model=SubmissionListResponse,
        tags=["submissions"],
        dependencies=[Depends(enforce_read_limit)],
    )
    async def list_submissions(
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
        problem_id: UUID | None = None,
        limit: int = Query(default=25, ge=1, le=100),
        offset: int = Query(default=0, ge=0),
    ) -> SubmissionListResponse:
        items, total = await store.list_submissions(
            user, problem_id=problem_id, limit=limit, offset=offset
        )
        return SubmissionListResponse(items=items, total=total, limit=limit, offset=offset)

    @app.post(
        "/api/v1/submissions",
        response_model=SubmissionResponse,
        status_code=status.HTTP_201_CREATED,
        tags=["submissions"],
        dependencies=[Depends(enforce_read_limit)],
    )
    async def create_submission(
        payload: SubmissionCreate,
        request: Request,
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
    ) -> SubmissionResponse:
        return await ingest_manual_submission(
            store,
            user,
            payload,
            enrichment_limit=enrichment_limit,
            http_client=getattr(request.app.state, "http_client", None),
        )

    @app.post(
        "/api/v1/submissions/import-json",
        response_model=JsonImportResponse,
        tags=["submissions"],
        dependencies=[Depends(enforce_read_limit)],
    )
    async def import_submissions_json(
        payload: JsonImportRequest,
        request: Request,
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
    ) -> JsonImportResponse:
        return await ingest_json_batch(
            store,
            user,
            payload,
            enrichment_limit=enrichment_limit,
            http_client=getattr(request.app.state, "http_client", None),
        )

    @app.post(
        "/api/v1/sync/{provider}",
        response_model=SyncResponse,
        tags=["sync"],
        dependencies=[Depends(enforce_read_limit)],
    )
    async def sync_provider(
        provider: str,
        payload: SyncRequest,
        request: Request,
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
    ) -> SyncResponse:
        return await run_provider_sync(
            store,
            user,
            provider=provider,
            payload=payload,
            enrichment_limit=enrichment_limit,
            http_client=getattr(request.app.state, "http_client", None),
        )

    @app.post(
        "/api/v1/practice-events",
        response_model=PracticeEventResponse,
        status_code=status.HTTP_201_CREATED,
        tags=["practice"],
        dependencies=[Depends(enforce_read_limit)],
    )
    async def create_practice_event(
        payload: PracticeEventCreate,
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
    ) -> PracticeEventResponse:
        event = await store.create_practice_event(user, payload)
        await recalculate_and_persist_mastery(
            store,
            user,
            trigger_source_type="practice_event",
            trigger_source_id=event.id,
        )
        return event

    @app.get(
        "/api/v1/practice-events",
        response_model=PracticeEventListResponse,
        tags=["practice"],
        dependencies=[Depends(enforce_read_limit)],
    )
    async def list_practice_events(
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
        problem_id: UUID | None = None,
        limit: int = Query(default=25, ge=1, le=100),
        offset: int = Query(default=0, ge=0),
    ) -> PracticeEventListResponse:
        items, total = await store.list_practice_events(
            user, problem_id=problem_id, limit=limit, offset=offset
        )
        return PracticeEventListResponse(items=items, total=total, limit=limit, offset=offset)

    @app.get(
        "/api/v1/concepts",
        response_model=ConceptListResponse,
        tags=["problems"],
        dependencies=[Depends(enforce_read_limit)],
    )
    async def list_concepts(
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
    ) -> ConceptListResponse:
        return ConceptListResponse(items=await store.list_concepts(user))

    @app.get(
        "/api/v1/sync",
        response_model=SyncStateListResponse,
        tags=["sync"],
        dependencies=[Depends(enforce_read_limit)],
    )
    async def list_sync_states(
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
    ) -> SyncStateListResponse:
        return SyncStateListResponse(items=await store.list_sync_states(user))

    @app.post(
        "/api/v1/submissions/{submission_id}/analyse",
        response_model=SubmissionAnalysisResponse,
        status_code=status.HTTP_201_CREATED,
        tags=["analysis"],
    )
    async def analyse_submission(
        submission_id: UUID,
        payload: AnalyseSubmissionRequest,
        request: Request,
        background_tasks: BackgroundTasks,
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
    ) -> SubmissionAnalysisResponse:
        analysis_limiter.check_and_record(user.user_id)
        submission = await store.get_submission(user, submission_id)
        problem = await store.get_problem(user, submission.problem_id)

        artifact = await asyncio.to_thread(
            run_transient_analysis,
            language=payload.language or submission.language,
            source_code=payload.source_code,
            max_bytes=cfg.analysis_max_code_bytes,
        )
        analysis_id = uuid.uuid4()
        optional_embedder = (
            _attach_shared_gemini_client(_build_embedding_provider(cfg), request, cfg)
            if (
                cfg.backend_env != "test"
                and is_embedding_configured(cfg)
                and is_gemini_sdk_available()
                and artifact.findings
            )
            else None
        )
        created, related_patterns = await persist_transient_analysis_and_mistakes(
            store,
            user,
            analysis_id=analysis_id,
            submission=submission,
            problem=problem,
            artifact=artifact,
            settings=cfg,
            embedding_provider=optional_embedder,
            background_tasks=background_tasks,
            trigger_source_type="analysis",
        )

        return created.model_copy(
            update={
                "submission_outcome": submission.outcome,
                "related_historical_mistakes": related_patterns,
            }
        )

    @app.post(
        "/api/v1/submissions/{submission_id}/analyse-llm",
        response_model=LlmFeedbackResponse,
        status_code=status.HTTP_201_CREATED,
        tags=["analysis"],
    )
    async def analyse_submission_llm(
        submission_id: UUID,
        payload: AnalyseLlmRequest,
        request: Request,
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
        provider: Annotated[LLMProvider | None, Depends(get_llm_provider)],
        settings: Annotated[Settings, Depends(get_settings)],
    ) -> LlmFeedbackResponse:
        if provider is None:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Optional external LLM qualitative feedback is disabled or unconfigured.",
            )
        _attach_shared_gemini_client(provider, request, settings)

        submission = await store.get_submission(user, submission_id)
        analysis = await store.get_analysis(user, payload.analysis_id)
        if analysis.submission_id != submission.id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Referenced analysis_id does not belong to this submission.",
            )

        encoded = canonicalize_source_code(payload.source_code)
        if not encoded.strip():
            raise HTTPException(status_code=422, detail="Source code must not be empty.")
        if len(encoded) > settings.analysis_max_code_bytes:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail="Source code exceeds maximum transient analysis size.",
            )
        computed_sha256 = hashlib.sha256(encoded).hexdigest()
        if computed_sha256 != analysis.code_sha256:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={
                    "message": (
                        "Current editor code differs from the referenced local analysis. "
                        "Re-run deterministic analysis before requesting Gemini feedback."
                    ),
                    "error_code": "code_sha256_mismatch",
                    "expected_code_sha256": analysis.code_sha256,
                    "actual_code_sha256": computed_sha256,
                },
            )

        if not payload.force_refresh:
            cached = await store.find_cached_llm_feedback(
                user,
                analysis_id=analysis.id,
                code_sha256=computed_sha256,
                prompt_version=provider.prompt_version,
                llm_model_version=provider.model_version,
            )
            if cached is not None:
                return cached

        async def _check_llm_quota(llm_in_flight: int, mentor_in_flight: int) -> None:
            now_utc = datetime.now(UTC)
            day_start = datetime.combine(now_utc.date(), time.min, tzinfo=UTC)
            next_day = day_start + timedelta(days=1)
            day_retry_after = max(1, int((next_day - now_utc).total_seconds()))
            day_reset_at = int(next_day.timestamp())

            llm_limiter.check_and_record(user.user_id)
            daily_count, mentor_count = await asyncio.gather(
                store.count_user_llm_calls_since(user, day_start),
                store.count_user_mentor_calls_since(user, day_start),
            )
            if (daily_count + llm_in_flight) >= settings.llm_daily_quota_per_user:
                raise RateLimitExceededError(
                    limit=settings.llm_daily_quota_per_user,
                    remaining=0,
                    retry_after=day_retry_after,
                    reset_at=day_reset_at,
                    detail=(
                        f"Daily Gemini qualitative feedback quota "
                        f"({settings.llm_daily_quota_per_user}/day) reached."
                    ),
                )
            if (
                daily_count + mentor_count + llm_in_flight + mentor_in_flight
            ) >= settings.combined_ai_daily_quota_per_user:
                raise RateLimitExceededError(
                    limit=settings.combined_ai_daily_quota_per_user,
                    remaining=0,
                    retry_after=day_retry_after,
                    reset_at=day_reset_at,
                    detail=(
                        f"Combined daily AI quota "
                        f"({settings.combined_ai_daily_quota_per_user}/day) reached."
                    ),
                )

        async with ai_user_locks.reserve_ai_slot(
            user.user_id, kind="llm", check_fn=_check_llm_quota
        ):
            problem = await store.get_problem(user, submission.problem_id)
            from app.prompts import format_deterministic_findings_json

            det_summary = format_deterministic_findings_json(analysis)
            concept_keys = tuple(c.key for c in problem.concepts)
            canonical_text = encoded.decode("utf-8", errors="replace")
            result = await provider.generate_feedback(
                problem_title=problem.title,
                problem_difficulty=problem.difficulty.value,
                language=analysis.language,
                submission_outcome=submission.outcome.value,
                deterministic_summary=det_summary,
                source_code=canonical_text,
                line_count=analysis.line_count,
                concept_keys=concept_keys,
                use_few_shot=True,
            )
            saved = await store.create_llm_feedback(
                user,
                submission_id=submission.id,
                analysis_id=analysis.id,
                code_sha256=computed_sha256,
                llm_provider=provider.provider_name,
                llm_model_version=provider.model_version,
                prompt_version=provider.prompt_version,
                status_value=result.status_value,
                feedback=result.feedback,
                error_code=result.error_code,
                input_tokens=result.input_tokens,
                output_tokens=result.output_tokens,
                latency_ms=result.latency_ms,
                payload_bytes=len(encoded),
                correlation_id=_correlation_id_ctx.get(None),
            )
            if result.status_value != "succeeded":
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail={
                        "message": (
                            "Gemini qualitative feedback could not be completed. "
                            "Deterministic local analysis remains intact."
                        ),
                        "error_code": result.error_code or result.status_value,
                        "llm_feedback_id": str(saved.id),
                    },
                )
            return saved

    @app.get(
        "/api/v1/submissions/{submission_id}/analysis",
        response_model=SubmissionAnalysisHistoryResponse,
        tags=["analysis"],
        dependencies=[Depends(enforce_read_limit)],
    )
    async def get_submission_analysis(
        submission_id: UUID,
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
        settings: Annotated[Settings, Depends(get_settings)],
    ) -> SubmissionAnalysisHistoryResponse:
        submission, history, llm_history, all_mistakes = await asyncio.gather(
            store.get_submission(user, submission_id),
            store.list_submission_analyses(user, submission_id),
            store.list_llm_feedback_for_submission(user, submission_id),
            store.list_detected_mistakes(user),
        )
        analysis_ids = [item.id for item in history]
        llm_ids = [item.id for item in llm_history]
        analysis_feedback, finding_feedback, llm_target_feedback = await asyncio.gather(
            store.list_feedback_for_targets(user, target_type="analysis", target_ids=analysis_ids),
            store.list_feedback_for_targets(user, target_type="finding", target_ids=analysis_ids),
            store.list_feedback_for_targets(user, target_type="llm_feedback", target_ids=llm_ids),
        )
        all_feedback = [*analysis_feedback, *finding_feedback, *llm_target_feedback]
        latest = history[0] if history else None
        if latest is not None:
            latest_codes = {f.pattern_code for f in latest.findings}
            related = [
                m
                for m in all_mistakes
                if m.pattern_code in latest_codes and m.status != "observing"
            ]
            latest = latest.model_copy(
                update={
                    "submission_outcome": submission.outcome,
                    "related_historical_mistakes": related,
                    "feedback": [fb for fb in all_feedback if fb.target_id == latest.id],
                }
            )
        return SubmissionAnalysisHistoryResponse(
            submission=submission,
            latest=latest,
            history=history,
            feedback=all_feedback,
            llm_feedback=llm_history,
            llm_enabled=is_llm_configured(settings),
        )

    @app.get(
        "/api/v1/learner-profile",
        response_model=LearnerProfileResponse,
        tags=["mastery"],
        dependencies=[Depends(enforce_read_limit)],
    )
    async def get_learner_profile(
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
    ) -> LearnerProfileResponse:
        concepts, mistakes, prob_statuses = await asyncio.gather(
            store.list_concept_masteries(user),
            store.list_detected_mistakes(user),
            store.list_user_problem_statuses(user),
        )
        if not concepts or all(c.evidence_count == 0 for c in concepts):
            # Trigger lazy backfill if submissions/events exist without materialized mastery yet
            inputs = await store.load_user_mastery_inputs(user)
            if inputs["submissions"] or inputs["practice_events"] or inputs["analyses"]:
                result = await recalculate_and_persist_mastery(
                    store, user, trigger_source_type="backfill"
                )
                concepts = result.concept_masteries
                mistakes, prob_statuses = await asyncio.gather(
                    store.list_detected_mistakes(user),
                    store.list_user_problem_statuses(user),
                )

        active_mistakes = [m for m in mistakes if m.status in {"open", "reopened", "improving"}]
        mastered_count = sum(
            1 for st in prob_statuses.values() if st.get("status") == ProblemStatus.MASTERED.value
        )
        solved_count = sum(
            1 for st in prob_statuses.values() if st.get("status") == ProblemStatus.SOLVED.value
        )
        return LearnerProfileResponse(
            user_id=user.user_id,
            insufficient_evidence_count=sum(
                1 for c in concepts if c.mastery_state == MasteryState.INSUFFICIENT_EVIDENCE
            ),
            weak_count=sum(1 for c in concepts if c.mastery_state == MasteryState.WEAK),
            developing_count=sum(1 for c in concepts if c.mastery_state == MasteryState.DEVELOPING),
            proficient_count=sum(1 for c in concepts if c.mastery_state == MasteryState.PROFICIENT),
            strong_count=sum(1 for c in concepts if c.mastery_state == MasteryState.STRONG),
            concepts=concepts,
            active_mistake_patterns=active_mistakes,
            mastered_problem_count=mastered_count,
            solved_problem_count=solved_count,
        )

    @app.get(
        "/api/v1/learner-profile/concepts/{concept_key}",
        response_model=ConceptDetailResponse,
        tags=["mastery"],
        dependencies=[Depends(enforce_read_limit)],
    )
    async def get_concept_detail(
        concept_key: str,
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
    ) -> ConceptDetailResponse:
        concepts, masteries, all_mistakes = await asyncio.gather(
            store.list_concepts(user),
            store.list_concept_masteries(user),
            store.list_detected_mistakes(user),
        )
        concept = next((c for c in concepts if c.key == concept_key), None)
        if concept is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Concept not found.")
        mastery = next((m for m in masteries if m.concept_id == concept.id), None)
        if mastery is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Concept mastery not found."
            )
        history, evidence, (problems, _total) = await asyncio.gather(
            store.list_concept_mastery_history(user, concept.id, limit=50),
            store.list_mastery_evidence(user, concept_id=concept.id, limit=50),
            store.list_problems(
                user,
                query=None,
                difficulty=None,
                concept_key=concept.key,
                limit=50,
                offset=0,
            ),
        )
        related_mistakes = [
            m
            for m in all_mistakes
            if m.status != "observing"
            and any(
                isinstance(e, dict) and concept.key in (e.get("concept_keys") or [])
                for e in m.evidence_entries
            )
        ]
        return ConceptDetailResponse(
            concept=concept,
            mastery=mastery,
            history=history,
            recent_evidence=evidence,
            problems=problems,
            related_mistakes=related_mistakes,
        )

    @app.get(
        "/api/v1/workout",
        response_model=WorkoutResponse,
        tags=["workout"],
        dependencies=[Depends(enforce_read_limit)],
    )
    async def get_workout(
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
    ) -> WorkoutResponse:
        return await sync_and_build_workout(store, user)

    @app.post(
        "/api/v1/recommendations/pull",
        response_model=WorkoutResponse,
        tags=["workout"],
        dependencies=[Depends(enforce_read_limit)],
    )
    async def pull_recommendations(
        payload: RecommendationPullRequest,
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
    ) -> WorkoutResponse:
        _pulled, updated_workout = await pull_additional_workout_tasks(
            store, user, count=payload.count
        )
        return updated_workout

    @app.post(
        "/api/v1/recommendations/{recommendation_id}/{action}",
        response_model=RecommendationResponse,
        tags=["workout"],
        dependencies=[Depends(enforce_read_limit)],
    )
    async def transition_recommendation_action(
        recommendation_id: UUID,
        action: str,
        payload: RecommendationActionRequest,
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
    ) -> RecommendationResponse:
        if action not in {"start", "complete", "skip", "defer"}:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Unsupported recommendation action.",
            )
        if action == "defer":
            if payload.defer_until is None:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail="defer_until date is required when deferring a task.",
                )
            profile = await store.get_or_create_profile(user)
            try:
                tz = ZoneInfo(profile.timezone or "UTC")
            except ZoneInfoNotFoundError:
                tz = UTC
            local_today = datetime.now(UTC).astimezone(tz).date()
            if payload.defer_until < local_today:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail="defer_until cannot be in the past.",
                )

        if payload.submission_id is not None:
            await store.get_submission(user, payload.submission_id)

        updated = await store.transition_recommendation(
            user,
            recommendation_id=recommendation_id,
            action=action,
            submission_id=payload.submission_id,
            practice_event_id=payload.practice_event_id,
            defer_until=payload.defer_until,
            skip_reason=payload.skip_reason,
            notes=payload.notes,
        )
        return updated

    @app.get(
        "/api/v1/analytics",
        response_model=AnalyticsResponse,
        tags=["analytics"],
        dependencies=[Depends(enforce_read_limit)],
    )
    async def get_analytics(
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
        window_days: int = Query(default=30, ge=7, le=365),
    ) -> AnalyticsResponse:
        return await store.get_analytics(user, window_days=window_days)

    @app.get(
        "/api/v1/mistakes",
        response_model=MistakeListResponse,
        tags=["mistakes"],
        dependencies=[Depends(enforce_read_limit)],
    )
    async def list_mistakes(
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
        status_filter: Annotated[MistakeStatus | None, Query(alias="status")] = None,
    ) -> MistakeListResponse:
        items = await store.list_detected_mistakes(user, status_filter=status_filter)
        recurring = [m for m in items if m.status != "observing"]
        observing = [m for m in items if m.status == "observing"]
        return MistakeListResponse(
            recurring=recurring,
            observing=observing,
            total_recurring=len(recurring),
            total_observing=len(observing),
        )

    @app.post(
        "/api/v1/feedback",
        response_model=FeedbackResponse,
        status_code=status.HTTP_201_CREATED,
        tags=["feedback"],
        dependencies=[Depends(enforce_read_limit)],
    )
    async def submit_feedback(
        payload: FeedbackCreateRequest,
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
    ) -> FeedbackResponse:
        if payload.target_type in {"analysis", "finding"}:
            await store.get_analysis(user, payload.target_id)
        elif payload.target_type == "mistake_pattern":
            await store.get_detected_mistake(user, payload.target_id)
        elif payload.target_type == "recommendation":
            await store.get_recommendation(user, payload.target_id)
        elif payload.target_type == "llm_feedback":
            await store.get_llm_feedback(user, payload.target_id)
        return await store.upsert_feedback_label(user, payload)

    @app.get(
        "/api/v1/knowledge/chunks",
        response_model=KnowledgeChunkListResponse,
        tags=["knowledge"],
        dependencies=[Depends(enforce_read_limit)],
    )
    async def list_knowledge_chunks(
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
        category: str | None = None,
        source_type: KnowledgeSourceType | None = None,
        limit: Annotated[int, Query(ge=1, le=100)] = 20,
        offset: Annotated[int, Query(ge=0)] = 0,
    ) -> KnowledgeChunkListResponse:
        items, total = await store.list_knowledge_chunks(
            user,
            category=category,
            source_type=source_type,
            limit=limit,
            offset=offset,
        )
        return KnowledgeChunkListResponse(items=items, total=total, limit=limit, offset=offset)

    @app.post(
        "/api/v1/knowledge/index",
        response_model=KnowledgeIndexResponse,
        tags=["knowledge"],
    )
    async def index_knowledge(
        payload: KnowledgeIndexRequest,
        request: Request,
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
    ) -> KnowledgeIndexResponse:
        embedding_limiter.check_and_record(user.user_id)
        if payload.submission_id is not None:
            await store.get_submission(user, payload.submission_id)
        provider = _attach_shared_gemini_client(_build_embedding_provider(cfg), request, cfg)
        summary = await index_user_knowledge(
            store=store,
            provider=provider,
            user=user,
            include_analyses=payload.include_analyses,
            include_mistakes=payload.include_mistakes,
            submission_id=payload.submission_id,
            batch_size=cfg.embedding_batch_size,
        )
        return KnowledgeIndexResponse(
            status="completed" if summary.failed_count == 0 else "partial_failure",
            indexed_count=summary.indexed_count,
            skipped_existing_count=summary.skipped_existing_count,
            failed_count=summary.failed_count,
            embedding_model=provider.model_version,
            embedding_dimension=provider.dimension,
            message=(
                f"Indexed {summary.indexed_count} chunk(s), "
                f"skipped {summary.skipped_existing_count} unchanged, "
                f"failed {summary.failed_count}."
            ),
        )

    def _build_mentor_service(
        *,
        store: TrackwiseStore,
        settings: Settings,
        mentor_provider: MentorProvider | None,
        embedding_provider: EmbeddingProvider | None,
    ) -> MentorService:
        retriever = HybridRetriever(
            store,
            settings=settings,
            embedding_provider=embedding_provider,
        )
        return MentorService(
            store,
            settings=settings,
            retriever=retriever,
            mentor_provider=mentor_provider,
            embedding_provider=embedding_provider,
            rate_limiter=llm_limiter,
            ai_user_locks=ai_user_locks,
        )

    @app.post(
        "/api/v1/mentor/hint",
        response_model=MentorTurnResponse,
        tags=["mentor"],
    )
    async def request_mentor_hint(
        payload: MentorHintRequest,
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
        settings: Annotated[Settings, Depends(get_settings)],
        mentor_provider: Annotated[MentorProvider | None, Depends(get_mentor_provider)],
        embedding_provider: Annotated[
            EmbeddingProvider | None, Depends(get_mentor_embedding_provider)
        ],
    ) -> MentorTurnResponse:
        service = _build_mentor_service(
            store=store,
            settings=settings,
            mentor_provider=mentor_provider,
            embedding_provider=embedding_provider,
        )
        return await service.request_hint(
            user,
            problem_id=payload.problem_id,
            submission_id=payload.submission_id,
            session_id=payload.session_id,
            question=payload.question,
            advance_level=payload.advance_level,
            start_new_session=payload.start_new_session,
            idempotency_key=payload.idempotency_key,
        )

    @app.post(
        "/api/v1/mentor/review",
        response_model=MentorTurnResponse,
        tags=["mentor"],
    )
    async def request_mentor_review(
        payload: MentorReviewRequest,
        background_tasks: BackgroundTasks,
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
        settings: Annotated[Settings, Depends(get_settings)],
        mentor_provider: Annotated[MentorProvider | None, Depends(get_mentor_provider)],
        embedding_provider: Annotated[
            EmbeddingProvider | None, Depends(get_mentor_embedding_provider)
        ],
    ) -> MentorTurnResponse:
        service = _build_mentor_service(
            store=store,
            settings=settings,
            mentor_provider=mentor_provider,
            embedding_provider=embedding_provider,
        )
        return await service.review_code(
            user,
            problem_id=payload.problem_id,
            source_code=payload.source_code,
            language=payload.language,
            submission_id=payload.submission_id,
            session_id=payload.session_id,
            outcome=payload.outcome,
            question=payload.question,
            consent_confirmed=payload.consent_confirmed,
            advance_level=payload.advance_level,
            start_new_session=payload.start_new_session,
            idempotency_key=payload.idempotency_key,
            background_tasks=background_tasks,
        )

    @app.post(
        "/api/v1/mentor/ask",
        response_model=MentorAskResponse,
        tags=["mentor"],
    )
    async def ask_mentor_rag(
        payload: MentorAskRequest,
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
        settings: Annotated[Settings, Depends(get_settings)],
        mentor_provider: Annotated[MentorProvider | None, Depends(get_mentor_provider)],
        embedding_provider: Annotated[
            EmbeddingProvider | None, Depends(get_mentor_embedding_provider)
        ],
    ) -> MentorAskResponse:
        service = _build_mentor_service(
            store=store,
            settings=settings,
            mentor_provider=mentor_provider,
            embedding_provider=embedding_provider,
        )
        return await service.answer_rag_question(
            user,
            question=payload.question,
            session_id=payload.session_id,
            concept_key=payload.concept_key,
            problem_id=payload.problem_id,
            history=payload.history,
            idempotency_key=payload.idempotency_key,
        )

    @app.get(
        "/api/v1/mentor/sessions",
        response_model=MentorSessionListResponse,
        tags=["mentor"],
        dependencies=[Depends(enforce_read_limit)],
    )
    async def list_mentor_sessions(
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
        problem_id: UUID | None = None,
        status_filter: Annotated[MentorSessionStatus | None, Query(alias="status")] = None,
        session_type: MentorSessionType | None = None,
        limit: int = Query(default=30, ge=1, le=100),
        offset: int = Query(default=0, ge=0),
    ) -> MentorSessionListResponse:
        items, total = await store.list_mentor_sessions(
            user,
            problem_id=problem_id,
            status_value=status_filter,
            session_type=session_type,
            limit=limit,
            offset=offset,
        )
        return MentorSessionListResponse(items=items, total=total)

    @app.get(
        "/api/v1/mentor/sessions/{session_id}",
        response_model=MentorSessionDetailResponse,
        tags=["mentor"],
        dependencies=[Depends(enforce_read_limit)],
    )
    async def get_mentor_session_detail(
        session_id: UUID,
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
    ) -> MentorSessionDetailResponse:
        session = await store.get_mentor_session(user, session_id)
        if session is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Mentor session not found.",
            )
        messages = await store.list_mentor_messages(user, session_id=session.id)
        cited_ids: list[UUID] = []
        seen_cids: set[UUID] = set()
        for msg in messages:
            for cid in msg.cited_chunk_ids:
                if cid not in seen_cids:
                    seen_cids.add(cid)
                    cited_ids.append(cid)
        citations = await store.list_knowledge_chunks_by_ids(user, cited_ids)
        return MentorSessionDetailResponse(
            session=session,
            messages=messages,
            citations=citations,
        )

    @app.patch(
        "/api/v1/mentor/sessions/{session_id}",
        response_model=MentorSessionResponse,
        tags=["mentor"],
        dependencies=[Depends(enforce_read_limit)],
    )
    async def update_mentor_session(
        session_id: UUID,
        payload: MentorSessionUpdateRequest,
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
    ) -> MentorSessionResponse:
        updated = await store.update_mentor_session_status(
            user,
            session_id=session_id,
            status_value=payload.status,
            title=payload.title,
        )
        if updated is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Mentor session not found.",
            )
        return updated

    @app.delete(
        "/api/v1/mentor/sessions/{session_id}",
        status_code=status.HTTP_204_NO_CONTENT,
        tags=["mentor"],
        dependencies=[Depends(enforce_read_limit)],
    )
    async def delete_mentor_session(
        session_id: UUID,
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
    ) -> None:
        deleted = await store.delete_mentor_session(user, session_id=session_id)
        if not deleted:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Mentor session not found.",
            )

    # -----------------------------------------------------------------------
    # Sprint 6 — Interview Readiness, Extension Pairing, Export & Account Deletion
    # -----------------------------------------------------------------------

    @app.get(
        "/api/v1/readiness",
        response_model=ReadinessOverviewResponse,
        tags=["readiness"],
        dependencies=[Depends(enforce_read_limit)],
    )
    async def get_readiness(
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
        problem_id: UUID | None = None,
    ) -> ReadinessOverviewResponse:
        inputs, (mentor_sessions, _), prior_assessments = await asyncio.gather(
            store.load_user_mastery_inputs(user),
            store.list_mentor_sessions(user, limit=50),
            store.list_readiness_assessments(user, problem_id=problem_id, limit=25),
        )
        mastery_list = list(inputs["existing_concept_masteries"].values())
        evaluation = evaluate_readiness_dimensions(
            practice_events=inputs["practice_events"],
            analyses=inputs["analyses"],
            mistakes=inputs["mistakes"],
            concept_masteries=mastery_list,
            mentor_sessions=mentor_sessions,
            prior_assessments=prior_assessments,
        )
        return build_readiness_overview(
            dimensions=evaluation.dimensions,
            assessments=prior_assessments,
        )

    @app.post(
        "/api/v1/readiness/assess",
        response_model=ReadinessOverviewResponse,
        status_code=status.HTTP_201_CREATED,
        tags=["readiness"],
    )
    async def assess_readiness(
        payload: ReadinessAssessRequest,
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
    ) -> ReadinessOverviewResponse:
        analysis_limiter.check_and_record(user.user_id)
        resolved = await store.resolve_or_create_problem(
            user,
            problem_id=payload.problem_id,
            problem_slug=payload.problem_slug.strip().lower() if payload.problem_slug else None,
            title=payload.problem_title,
            difficulty=Difficulty.UNKNOWN,
            provider="leetcode",
        )
        transient_artifact = None
        if payload.source_code is not None and payload.source_code.strip():
            transient_artifact = await asyncio.to_thread(
                run_transient_analysis,
                language=payload.language,
                source_code=payload.source_code,
                max_bytes=cfg.analysis_max_code_bytes,
            )

        inputs, (mentor_sessions, _), prior_assessments = await asyncio.gather(
            store.load_user_mastery_inputs(user),
            store.list_mentor_sessions(user, limit=50),
            store.list_readiness_assessments(user, limit=25),
        )
        mastery_list = list(inputs["existing_concept_masteries"].values())

        evaluation = evaluate_readiness_dimensions(
            practice_events=inputs["practice_events"],
            analyses=inputs["analyses"],
            mistakes=inputs["mistakes"],
            concept_masteries=mastery_list,
            mentor_sessions=mentor_sessions,
            prior_assessments=prior_assessments,
            current_request=payload,
            transient_artifact=transient_artifact,
        )
        created = await store.create_readiness_assessment(
            user,
            problem_id=resolved.id,
            submission_id=payload.submission_id,
            assessment_scope="problem_explanation",
            source_trigger=payload.source_trigger,
            rubric_version=READINESS_RUBRIC_VERSION,
            dimension_scores=evaluation.dimension_scores,
            explanation_summary=evaluation.explanation_summary,
            strengths=evaluation.strengths,
            gaps=evaluation.gaps,
            recommended_actions=evaluation.recommended_actions,
            disclaimer=READINESS_DISCLAIMER,
        )
        updated_assessments = [created, *prior_assessments]
        return build_readiness_overview(
            dimensions=evaluation.dimensions,
            assessments=updated_assessments,
        )

    @app.post(
        "/api/v1/me/extension-pairing",
        response_model=ExtensionPairingCreateResponse,
        status_code=status.HTTP_201_CREATED,
        tags=["extension"],
    )
    async def create_extension_pairing(
        payload: ExtensionPairingCreateRequest,
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
    ) -> ExtensionPairingCreateResponse:
        pairing_limiter.check_and_record(user.user_id)
        expires_at = utc_now() + timedelta(seconds=max(60, cfg.pairing_code_ttl_seconds))
        return await store.create_extension_pairing_code(
            user,
            code_id_hash=payload.code_id_hash.lower(),
            encrypted_session=payload.encrypted_session,
            iv=payload.iv,
            expires_at=expires_at,
        )

    @app.post(
        "/api/v1/extension/pairing/claim",
        response_model=ExtensionPairingClaimResponse,
        tags=["extension"],
    )
    async def claim_extension_pairing(
        payload: ExtensionPairingClaimRequest,
        request: Request,
        store: Annotated[TrackwiseStore, Depends(get_store)],
    ) -> ExtensionPairingClaimResponse:
        client_host = extract_client_ip(request)
        bucket_id = uuid.uuid5(uuid.NAMESPACE_DNS, f"pairing:{client_host}")
        pairing_claim_limiter.check_and_record(bucket_id)
        code_id_hash = hashlib.sha256(payload.code_id.strip().encode("utf-8")).hexdigest()
        claimed = await store.claim_extension_pairing_code(code_id_hash=code_id_hash)
        if claimed is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Pairing code is invalid, expired, or already used.",
            )
        return claimed

    @app.get("/api/v1/me/export", response_model=AccountExportResponse, tags=["profile"])
    async def export_my_history(
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
    ) -> JSONResponse:
        privacy_limiter.check_and_record(user.user_id)
        export_doc = await store.export_user_learning_history(user)
        return JSONResponse(
            content=export_doc.model_dump(mode="json"),
            headers={
                "Content-Disposition": 'attachment; filename="trackwise-learning-history.json"'
            },
        )

    @app.post(
        "/api/v1/me/delete-account",
        response_model=AccountDeleteResponse,
        tags=["profile"],
    )
    async def delete_my_account(
        payload: AccountDeleteRequest,
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
    ) -> AccountDeleteResponse:
        privacy_limiter.check_and_record(user.user_id)
        return await store.delete_user_account_data(user, mode=payload.mode)

    return app


app = create_app()
