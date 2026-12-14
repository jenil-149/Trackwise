"""FastAPI entrypoint for Trackwise backend."""

import logging
import uuid
from typing import Annotated
from uuid import UUID

from fastapi import Depends, FastAPI, Query, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.datastructures import Headers, MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.analysis import apply_mistake_recurrence, run_transient_analysis
from app.analysis.pipeline import utc_now
from app.analysis.types import MistakeStatus
from app.auth import AuthenticatedUser, get_current_user
from app.config import Settings, get_settings
from app.ingestion import ingest_json_batch, ingest_manual_submission, run_provider_sync
from app.rate_limit import SlidingWindowRateLimiter
from app.schemas import (
    AnalyseSubmissionRequest,
    ConceptListResponse,
    Difficulty,
    FeedbackCreateRequest,
    FeedbackResponse,
    JsonImportRequest,
    JsonImportResponse,
    MistakeListResponse,
    PracticeEventCreate,
    PracticeEventResponse,
    ProblemDetail,
    ProblemListResponse,
    ProfileResponse,
    ProfileUpdate,
    SubmissionAnalysisHistoryResponse,
    SubmissionAnalysisResponse,
    SubmissionCreate,
    SubmissionListResponse,
    SubmissionResponse,
    SyncRequest,
    SyncResponse,
    SyncStateListResponse,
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
    analysis_limiter = SlidingWindowRateLimiter(
        max_requests=cfg.analysis_rate_limit_per_minute,
        window_seconds=60,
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
            if "source_code" in loc:
                cleaned["input"] = "[REDACTED_SOURCE_CODE]"
            elif isinstance(cleaned.get("input"), dict) and "source_code" in cleaned["input"]:
                redacted_dict = dict(cleaned["input"])
                redacted_dict["source_code"] = "[REDACTED_SOURCE_CODE]"
                cleaned["input"] = redacted_dict
            sanitized_errors.append(cleaned)
        return JSONResponse(
            status_code=422,
            content={"detail": sanitized_errors},
        )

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

    @app.get("/api/v1/concepts", response_model=ConceptListResponse, tags=["problems"])
    async def list_concepts(
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
    ) -> ConceptListResponse:
        return ConceptListResponse(items=await store.list_concepts(user))

    @app.get("/api/v1/sync", response_model=SyncStateListResponse, tags=["sync"])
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
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
    ) -> SubmissionAnalysisResponse:
        analysis_limiter.check_and_record(user.user_id)
        submission = await store.get_submission(user, submission_id)
        problem = await store.get_problem(user, submission.problem_id)

        artifact = run_transient_analysis(
            language=payload.language or submission.language,
            source_code=payload.source_code,
            max_bytes=cfg.analysis_max_code_bytes,
        )
        analysis_id = uuid.uuid4()
        created = await store.create_submission_analysis(
            user,
            analysis_id=analysis_id,
            submission=submission,
            artifact=artifact,
        )
        await store.mark_submission_analysed(user, submission.id)

        existing_by_pattern = await store.list_mistake_snapshots_by_pattern(user)
        recurrence_result = apply_mistake_recurrence(
            existing_by_pattern=existing_by_pattern,
            findings=artifact.findings,
            parse_status=artifact.parse_status,
            submission_id=submission.id,
            analysis_id=analysis_id,
            problem_id=submission.problem_id,
            problem_concept_keys=[c.key for c in problem.concepts],
            now=utc_now(),
        )
        updated_mistakes = await store.upsert_detected_mistakes(
            user, recurrence_result.upserted_mistakes
        )
        updated_by_pattern = {item.pattern_code: item for item in updated_mistakes}
        related_patterns = [
            updated_by_pattern[snap.pattern_code]
            for snap in recurrence_result.related_historical_patterns
            if snap.pattern_code in updated_by_pattern
        ]

        return created.model_copy(
            update={
                "submission_outcome": submission.outcome,
                "related_historical_mistakes": related_patterns,
            }
        )

    @app.get(
        "/api/v1/submissions/{submission_id}/analysis",
        response_model=SubmissionAnalysisHistoryResponse,
        tags=["analysis"],
    )
    async def get_submission_analysis(
        submission_id: UUID,
        user: Annotated[AuthenticatedUser, Depends(get_current_user)],
        store: Annotated[TrackwiseStore, Depends(get_store)],
    ) -> SubmissionAnalysisHistoryResponse:
        submission = await store.get_submission(user, submission_id)
        history = await store.list_submission_analyses(user, submission_id)
        analysis_ids = [item.id for item in history]
        analysis_feedback = await store.list_feedback_for_targets(
            user, target_type="analysis", target_ids=analysis_ids
        )
        finding_feedback = await store.list_feedback_for_targets(
            user, target_type="finding", target_ids=analysis_ids
        )
        all_feedback = [*analysis_feedback, *finding_feedback]
        latest = history[0] if history else None
        if latest is not None:
            latest_codes = {f.pattern_code for f in latest.findings}
            all_mistakes = await store.list_detected_mistakes(user)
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
        )

    @app.get("/api/v1/mistakes", response_model=MistakeListResponse, tags=["mistakes"])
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
        return await store.upsert_feedback_label(user, payload)

    return app


app = create_app()
