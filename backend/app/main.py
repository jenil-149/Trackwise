"""FastAPI entrypoint for Trackwise backend."""

import logging
import uuid
from typing import Annotated
from uuid import UUID

from fastapi import Depends, FastAPI, Query, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.datastructures import Headers, MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.auth import AuthenticatedUser, get_current_user
from app.config import Settings, get_settings
from app.ingestion import ingest_json_batch, ingest_manual_submission, run_provider_sync
from app.schemas import (
    Difficulty,
    JsonImportRequest,
    JsonImportResponse,
    PracticeEventCreate,
    PracticeEventResponse,
    ProblemDetail,
    ProblemListResponse,
    ProfileResponse,
    ProfileUpdate,
    SubmissionCreate,
    SubmissionListResponse,
    SubmissionResponse,
    SyncRequest,
    SyncResponse,
)
from app.storage import SupabaseStore, TrackwiseStore

logger = logging.getLogger("trackwise.backend")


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
            headers={"X-Correlation-ID": correlation_id},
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

        async def send_with_correlation(message: Message) -> None:
            if message["type"] == "http.response.start":
                resp_headers = MutableHeaders(scope=message)
                resp_headers["X-Correlation-ID"] = correlation_id
            await send(message)

        await self.app(scope, app_receive, send_with_correlation)


async def _empty_receive() -> Message:
    return {"type": "http.disconnect"}


def get_store(settings: Settings = Depends(get_settings)) -> TrackwiseStore:  # noqa: B008
    return SupabaseStore(settings)


def create_app(settings: Settings | None = None) -> FastAPI:
    cfg = settings or get_settings()
    app = FastAPI(
        title="Trackwise API",
        version="0.1.0",
        description="Adaptive coding intelligence and interview-readiness backend.",
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=cfg.cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "X-Correlation-ID"],
    )
    app.add_middleware(RequestGuardMiddleware, max_request_bytes=cfg.max_request_bytes)

    @app.get("/health", tags=["system"])
    async def health() -> dict[str, str]:
        return {"status": "ok", "service": "trackwise-backend", "version": "0.1.0"}

    @app.get("/api/v1/me/profile", response_model=ProfileResponse, tags=["profile"])
    async def get_my_profile(
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
    ) -> ProfileResponse:
        return await store.get_or_create_profile(user)

    @app.patch("/api/v1/me/profile", response_model=ProfileResponse, tags=["profile"])
    async def update_my_profile(
        patch: ProfileUpdate,
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
    ) -> ProfileResponse:
        return await store.update_profile(user, patch)

    @app.get("/api/v1/problems", response_model=ProblemListResponse, tags=["problems"])
    async def list_problems(
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
        q: str | None = Query(default=None, max_length=120),
        difficulty: Difficulty | None = None,
        concept: str | None = Query(default=None, max_length=80),
        limit: int = Query(default=25, ge=1, le=100),
        offset: int = Query(default=0, ge=0),
    ) -> ProblemListResponse:
        items, total = await store.list_problems(
            user, query=q, difficulty=difficulty, concept_key=concept, limit=limit, offset=offset
        )
        return ProblemListResponse(items=items, total=total, limit=limit, offset=offset)

    @app.get("/api/v1/problems/{problem_id}", response_model=ProblemDetail, tags=["problems"])
    async def get_problem(
        problem_id: UUID,
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
    ) -> ProblemDetail:
        return await store.get_problem(user, problem_id)

    @app.get("/api/v1/submissions", response_model=SubmissionListResponse, tags=["submissions"])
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
    )
    async def create_submission(
        payload: SubmissionCreate,
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
    ) -> SubmissionResponse:
        return await ingest_manual_submission(store, user, payload)

    @app.post(
        "/api/v1/submissions/import-json",
        response_model=JsonImportResponse,
        tags=["submissions"],
    )
    async def import_submissions_json(
        payload: JsonImportRequest,
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
    ) -> JsonImportResponse:
        return await ingest_json_batch(store, user, payload)

    @app.post("/api/v1/sync/{provider}", response_model=SyncResponse, tags=["sync"])
    async def sync_provider(
        provider: str,
        payload: SyncRequest,
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
    ) -> SyncResponse:
        return await run_provider_sync(store, user, provider=provider, payload=payload)

    @app.post(
        "/api/v1/practice-events",
        response_model=PracticeEventResponse,
        status_code=status.HTTP_201_CREATED,
        tags=["practice"],
    )
    async def create_practice_event(
        payload: PracticeEventCreate,
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
    ) -> PracticeEventResponse:
        return await store.create_practice_event(user, payload)

    @app.get("/api/v1/practice-events", tags=["practice"])
    async def list_practice_events(
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
        problem_id: UUID | None = None,
        limit: int = Query(default=25, ge=1, le=100),
        offset: int = Query(default=0, ge=0),
    ) -> dict[str, object]:
        items, total = await store.list_practice_events(
            user, problem_id=problem_id, limit=limit, offset=offset
        )
        return {"items": items, "total": total, "limit": limit, "offset": offset}

    return app


app = create_app()
