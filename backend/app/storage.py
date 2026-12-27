"""Supabase PostgREST storage adapter (RLS-enforced)."""

import asyncio
import logging
import re
import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, date, datetime
from typing import Any, Protocol
from uuid import UUID

import httpx
from fastapi import HTTPException, status

from app.analysis.recurrence import MistakeStateSnapshot
from app.analysis.types import AnalysisArtifact, FeedbackTargetType
from app.auth import AuthenticatedUser
from app.config import Settings, is_configured
from app.schemas import (
    AccountDeleteResponse,
    ActionType,
    AnalyticsDailyPoint,
    AnalyticsResponse,
    ConceptMasteryHistoryEntry,
    ConceptMasterySummary,
    ConceptSummary,
    DetectedMistakeResponse,
    Difficulty,
    ExtensionPairingClaimResponse,
    ExtensionPairingCreateResponse,
    FeedbackCreateRequest,
    FeedbackResponse,
    HybridRetrievedChunk,
    KnowledgeChunkResponse,
    KnowledgeSourceType,
    LlmFeedbackResponse,
    LlmStructuredFeedback,
    MasteryEvidenceItem,
    MasteryState,
    MentorMessageResponse,
    MentorMessageRole,
    MentorSessionResponse,
    MentorSessionStatus,
    MentorSessionType,
    MentorTurnResult,
    MistakeStatus,
    PracticeEventCreate,
    PracticeEventResponse,
    ProblemDetail,
    ProblemStatus,
    ProblemSummary,
    ProfileResponse,
    ProfileUpdate,
    ReadinessAssessmentRecord,
    ReadinessSourceTrigger,
    RecommendationResponse,
    RecommendationStatus,
    SubmissionAnalysisResponse,
    SubmissionOutcome,
    SubmissionResponse,
    SyncStateResponse,
    TopicTagMappingRow,
)

logger = logging.getLogger("trackwise.storage")
_POSTGREST_RESERVED_RE = re.compile(r"[(),.\"*\\]+")
_CATALOG_CACHE_TTL_SECONDS = 300.0
# Global authenticated-read catalog caches only (never user-owned rows or code).
_concepts_cache: dict[str, tuple[float, list["ConceptSummary"]]] = {}
_topic_mappings_cache: dict[str, tuple[float, list["TopicTagMappingRow"]]] = {}
_problem_concept_counts_cache: dict[str, tuple[float, dict[str, int]]] = {}


def clear_catalog_caches() -> None:
    """Clear in-process global catalog TTL caches (used by tests or post-seed hooks)."""
    _concepts_cache.clear()
    _topic_mappings_cache.clear()
    _problem_concept_counts_cache.clear()


_BULK_CHUNK_SIZE = 50


def _chunked(seq: list[Any], size: int = _BULK_CHUNK_SIZE) -> list[list[Any]]:
    return [seq[i : i + size] for i in range(0, len(seq), size)]


def _postgrest_in_list(values: list[str]) -> str:
    formatted: list[str] = []
    reserved = {",", "(", ")", '"', chr(92), " ", chr(9), chr(10)}
    for val in values:
        if any(ch in reserved for ch in val):
            escaped = val.replace(chr(92), chr(92) * 2).replace('"', chr(92) + '"')
            formatted.append(f'"{escaped}"')
        else:
            formatted.append(val)
    return f"({','.join(formatted)})"


class TrackwiseStore(Protocol):
    async def get_or_create_profile(self, user: AuthenticatedUser) -> ProfileResponse: ...
    async def update_profile(
        self, user: AuthenticatedUser, patch: ProfileUpdate
    ) -> ProfileResponse: ...
    async def list_problems(
        self,
        user: AuthenticatedUser,
        query: str | None,
        difficulty: Difficulty | None,
        concept_key: str | None,
        limit: int,
        offset: int,
        slug: str | None = None,
        status_filter: ProblemStatus | None = None,
    ) -> tuple[list[ProblemSummary], int]: ...
    async def get_problem(self, user: AuthenticatedUser, problem_id: UUID) -> ProblemDetail: ...
    async def resolve_or_create_problem(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID | None,
        problem_slug: str | None,
        title: str | None,
        difficulty: Difficulty,
        provider: str,
    ) -> ProblemSummary: ...
    async def insert_submission_idempotent(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID,
        provider: str,
        external_submission_id: str | None,
        language: str,
        outcome: SubmissionOutcome,
        submitted_at: datetime,
        ingestion_status: str,
        metadata: dict[str, Any],
    ) -> SubmissionResponse: ...
    async def list_submissions(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID | None,
        limit: int,
        offset: int,
    ) -> tuple[list[SubmissionResponse], int]: ...
    async def update_problem_status_from_submission(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID,
        outcome: SubmissionOutcome,
        submitted_at: datetime,
    ) -> None: ...
    async def bulk_resolve_or_create_problems(
        self,
        user: AuthenticatedUser,
        *,
        specs: list[dict[str, Any]],
    ) -> dict[str, ProblemSummary]: ...
    async def bulk_insert_submissions_idempotent(
        self,
        user: AuthenticatedUser,
        *,
        rows: list[dict[str, Any]],
    ) -> list[SubmissionResponse]: ...
    async def bulk_update_problem_statuses(
        self,
        user: AuthenticatedUser,
        *,
        updates: list[tuple[UUID, SubmissionOutcome, datetime]],
    ) -> None: ...
    async def create_practice_event(
        self, user: AuthenticatedUser, payload: PracticeEventCreate
    ) -> PracticeEventResponse: ...
    async def list_practice_events(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID | None,
        limit: int,
        offset: int,
    ) -> tuple[list[PracticeEventResponse], int]: ...
    async def get_sync_state(
        self, user: AuthenticatedUser, provider: str
    ) -> dict[str, Any] | None: ...
    async def list_sync_states(self, user: AuthenticatedUser) -> list[SyncStateResponse]: ...
    async def list_concepts(self, user: AuthenticatedUser) -> list[ConceptSummary]: ...
    async def get_submission(
        self, user: AuthenticatedUser, submission_id: UUID
    ) -> SubmissionResponse: ...
    async def mark_submission_analysed(
        self, user: AuthenticatedUser, submission_id: UUID
    ) -> None: ...
    async def create_submission_analysis(
        self,
        user: AuthenticatedUser,
        *,
        analysis_id: UUID,
        submission: SubmissionResponse,
        artifact: AnalysisArtifact,
    ) -> SubmissionAnalysisResponse: ...
    async def list_submission_analyses(
        self, user: AuthenticatedUser, submission_id: UUID
    ) -> list[SubmissionAnalysisResponse]: ...
    async def get_analysis(
        self, user: AuthenticatedUser, analysis_id: UUID
    ) -> SubmissionAnalysisResponse: ...
    async def list_detected_mistakes(
        self, user: AuthenticatedUser, *, status_filter: MistakeStatus | None = None
    ) -> list[DetectedMistakeResponse]: ...
    async def get_detected_mistake(
        self, user: AuthenticatedUser, mistake_id: UUID
    ) -> DetectedMistakeResponse: ...
    async def list_mistake_snapshots_by_pattern(
        self, user: AuthenticatedUser
    ) -> dict[str, MistakeStateSnapshot]: ...
    async def upsert_detected_mistakes(
        self, user: AuthenticatedUser, snapshots: list[MistakeStateSnapshot]
    ) -> list[DetectedMistakeResponse]: ...
    async def upsert_feedback_label(
        self, user: AuthenticatedUser, payload: FeedbackCreateRequest
    ) -> FeedbackResponse: ...
    async def list_feedback_for_targets(
        self,
        user: AuthenticatedUser,
        *,
        target_type: FeedbackTargetType,
        target_ids: list[UUID],
    ) -> list[FeedbackResponse]: ...
    async def upsert_sync_state(
        self,
        user: AuthenticatedUser,
        *,
        provider: str,
        cursor: str | None,
        status_value: str,
        last_error: str | None,
        last_synced_at: datetime | str | None,
    ) -> dict[str, Any]: ...
    async def list_topic_tag_mappings(
        self, user: AuthenticatedUser, *, provider: str = "leetcode"
    ) -> list[TopicTagMappingRow]: ...
    async def apply_problem_enrichment(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID,
        concept_ids: list[UUID],
        difficulty: Difficulty | None,
        topic_tag_slugs: list[str],
    ) -> bool: ...
    async def load_user_mastery_inputs(
        self, user: AuthenticatedUser, *, include_analyses: bool = True
    ) -> dict[str, Any]: ...
    async def commit_mastery_recalculation(
        self,
        user: AuthenticatedUser,
        *,
        evidence_rows: list[dict[str, Any]],
        problem_statuses: list[dict[str, Any]],
        concept_mastery_rows: list[dict[str, Any]],
        history_rows: list[dict[str, Any]],
    ) -> dict[str, Any]: ...
    async def list_concept_masteries(
        self, user: AuthenticatedUser
    ) -> list[ConceptMasterySummary]: ...
    async def list_concept_mastery_history(
        self, user: AuthenticatedUser, concept_id: UUID, *, limit: int = 50
    ) -> list[ConceptMasteryHistoryEntry]: ...
    async def list_mastery_evidence(
        self, user: AuthenticatedUser, *, concept_id: UUID | None = None, limit: int = 50
    ) -> list[MasteryEvidenceItem]: ...
    async def list_user_problem_statuses(
        self, user: AuthenticatedUser
    ) -> dict[UUID, dict[str, Any]]: ...
    async def list_recommendations(
        self, user: AuthenticatedUser, *, statuses: tuple[str, ...] | None = None
    ) -> list[RecommendationResponse]: ...
    async def get_recommendation(
        self, user: AuthenticatedUser, recommendation_id: UUID
    ) -> RecommendationResponse: ...
    async def sync_recommendations(
        self,
        user: AuthenticatedUser,
        *,
        supersede_ids: list[UUID],
        upsert_rows: list[dict[str, Any]],
    ) -> int: ...
    async def transition_recommendation(
        self,
        user: AuthenticatedUser,
        *,
        recommendation_id: UUID,
        action: str,
        submission_id: UUID | None = None,
        practice_event_id: UUID | None = None,
        defer_until: date | None = None,
        skip_reason: str | None = None,
        notes: str | None = None,
        pull_date: date | None = None,
    ) -> RecommendationResponse: ...
    async def get_analytics(
        self, user: AuthenticatedUser, *, window_days: int
    ) -> AnalyticsResponse: ...
    async def list_llm_feedback_for_submission(
        self, user: AuthenticatedUser, submission_id: UUID
    ) -> list[LlmFeedbackResponse]: ...
    async def get_llm_feedback(
        self, user: AuthenticatedUser, llm_feedback_id: UUID
    ) -> LlmFeedbackResponse: ...
    async def count_user_llm_calls_since(self, user: AuthenticatedUser, since: datetime) -> int: ...
    async def find_cached_llm_feedback(
        self,
        user: AuthenticatedUser,
        *,
        analysis_id: UUID,
        code_sha256: str,
        prompt_version: str,
        llm_model_version: str,
    ) -> LlmFeedbackResponse | None: ...
    async def create_llm_feedback(
        self,
        user: AuthenticatedUser,
        *,
        submission_id: UUID,
        analysis_id: UUID,
        code_sha256: str,
        llm_provider: str,
        llm_model_version: str,
        prompt_version: str,
        status_value: str,
        feedback: LlmStructuredFeedback | None,
        error_code: str | None,
        input_tokens: int | None,
        output_tokens: int | None,
        latency_ms: int | None,
        payload_bytes: int,
        correlation_id: str | None,
    ) -> LlmFeedbackResponse: ...
    async def get_existing_chunk_signatures(
        self,
        *,
        user: AuthenticatedUser | None,
        curated_mode: bool,
        embedding_model: str,
        embedding_version: str,
    ) -> set[tuple[str, str]]: ...
    async def upsert_user_knowledge_chunks(
        self, user: AuthenticatedUser, chunks: list[dict[str, Any]]
    ) -> list[KnowledgeChunkResponse]: ...
    async def upsert_curated_knowledge_chunks(
        self, chunks: list[dict[str, Any]]
    ) -> list[KnowledgeChunkResponse]: ...
    async def list_knowledge_chunks(
        self,
        user: AuthenticatedUser,
        *,
        category: str | None = None,
        source_type: KnowledgeSourceType | None = None,
        limit: int = 20,
        offset: int = 0,
    ) -> tuple[list[KnowledgeChunkResponse], int]: ...
    async def list_user_analysis_sources_for_indexing(
        self, user: AuthenticatedUser, *, submission_id: UUID | None = None
    ) -> list[dict[str, Any]]: ...
    async def hybrid_search_knowledge_chunks(
        self,
        user: AuthenticatedUser,
        *,
        query_text: str = "",
        query_embedding: list[float] | None = None,
        category: str | None = None,
        source_types: list[KnowledgeSourceType] | None = None,
        embedding_model: str = "gemini-embedding-001",
        embedding_version: str = "emb-v1",
        match_count: int = 8,
        rrf_k: int = 60,
    ) -> list[HybridRetrievedChunk]: ...
    async def list_knowledge_chunks_by_ids(
        self, user: AuthenticatedUser, chunk_ids: list[UUID]
    ) -> list[KnowledgeChunkResponse]: ...
    async def get_or_create_mentor_session(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID,
        submission_id: UUID | None = None,
        start_new_session: bool = False,
    ) -> MentorSessionResponse: ...
    async def get_mentor_session(
        self, user: AuthenticatedUser, session_id: UUID
    ) -> MentorSessionResponse | None: ...
    async def list_mentor_sessions(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID | None = None,
        status_value: MentorSessionStatus | None = None,
        session_type: MentorSessionType | None = None,
        limit: int = 20,
        offset: int = 0,
    ) -> tuple[list[MentorSessionResponse], int]: ...
    async def create_chat_session(
        self,
        user: AuthenticatedUser,
        *,
        title: str,
        concept_key: str | None = None,
        problem_id: UUID | None = None,
    ) -> MentorSessionResponse: ...
    async def update_mentor_session_status(
        self,
        user: AuthenticatedUser,
        *,
        session_id: UUID,
        status_value: MentorSessionStatus | None = None,
        title: str | None = None,
    ) -> MentorSessionResponse | None: ...
    async def delete_mentor_session(self, user: AuthenticatedUser, *, session_id: UUID) -> bool: ...
    async def append_chat_turn(
        self,
        user: AuthenticatedUser,
        *,
        session_id: UUID,
        question_preview: str,
        response_payload: dict[str, Any],
        cited_chunk_ids: list[UUID],
        idempotency_key: UUID | None,
        model_version: str | None,
        prompt_version: str | None,
        latency_ms: int | None,
    ) -> MentorTurnResult: ...
    async def append_mentor_turn(
        self,
        user: AuthenticatedUser,
        *,
        session_id: UUID,
        expected_hint_level: int | None,
        advance_level: bool,
        question_preview: str | None,
        response_payload: dict[str, Any],
        cited_chunk_ids: list[UUID],
        idempotency_key: UUID | None,
        model_version: str | None,
        prompt_version: str | None,
        latency_ms: int | None,
    ) -> MentorTurnResult: ...
    async def list_mentor_messages(
        self, user: AuthenticatedUser, *, session_id: UUID
    ) -> list[MentorMessageResponse]: ...
    async def count_user_mentor_calls_since(
        self, user: AuthenticatedUser, since: datetime
    ) -> int: ...
    async def list_readiness_assessments(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID | None = None,
        limit: int = 20,
    ) -> list[ReadinessAssessmentRecord]: ...
    async def create_readiness_assessment(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID | None,
        submission_id: UUID | None,
        assessment_scope: str,
        source_trigger: ReadinessSourceTrigger,
        rubric_version: str,
        dimension_scores: dict[str, dict[str, Any]],
        explanation_summary: dict[str, Any],
        strengths: list[str],
        gaps: list[str],
        recommended_actions: list[str],
        disclaimer: str,
    ) -> ReadinessAssessmentRecord: ...
    async def create_extension_pairing_code(
        self,
        user: AuthenticatedUser,
        *,
        code_id_hash: str,
        encrypted_session: str,
        iv: str,
        expires_at: datetime,
    ) -> ExtensionPairingCreateResponse: ...
    async def claim_extension_pairing_code(
        self, *, code_id_hash: str
    ) -> ExtensionPairingClaimResponse | None: ...
    async def delete_user_account_data(
        self, user: AuthenticatedUser, *, mode: str
    ) -> AccountDeleteResponse: ...


class _ResilientSupabaseClient:
    """Thin wrapper giving all PostgREST calls transport-error mapping and 1 safe GET retry."""

    def __init__(self, inner: httpx.AsyncClient) -> None:
        self._inner = inner

    async def _call(self, method: str, url: str, *args: Any, **kwargs: Any) -> httpx.Response:
        retryable = method in {"GET", "HEAD"}
        for attempt in (1, 2):
            try:
                return await getattr(self._inner, method.lower())(url, *args, **kwargs)
            except (httpx.RemoteProtocolError, httpx.ConnectError) as exc:
                if retryable and attempt == 1:
                    logger.warning(
                        "supabase_transport_retry method=%s error=%s",
                        method,
                        type(exc).__name__,
                    )
                    continue
                logger.warning(
                    "supabase_transport_error method=%s error=%s",
                    method,
                    type(exc).__name__,
                )
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail="Database temporarily unavailable; retry shortly.",
                    headers={"Retry-After": "2"},
                ) from exc
            except httpx.TimeoutException as exc:
                logger.warning(
                    "supabase_timeout method=%s error=%s",
                    method,
                    type(exc).__name__,
                )
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail="Database request timed out; retry shortly.",
                    headers={"Retry-After": "2"},
                ) from exc
            except httpx.TransportError as exc:
                logger.warning(
                    "supabase_transport_error method=%s error=%s",
                    method,
                    type(exc).__name__,
                )
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail="Database temporarily unavailable; retry shortly.",
                    headers={"Retry-After": "2"},
                ) from exc
        raise AssertionError("Unreachable retry loop exit")

    async def get(self, url: str, *args: Any, **kwargs: Any) -> httpx.Response:
        return await self._call("GET", url, *args, **kwargs)

    async def head(self, url: str, *args: Any, **kwargs: Any) -> httpx.Response:
        return await self._call("HEAD", url, *args, **kwargs)

    async def post(self, url: str, *args: Any, **kwargs: Any) -> httpx.Response:
        return await self._call("POST", url, *args, **kwargs)

    async def patch(self, url: str, *args: Any, **kwargs: Any) -> httpx.Response:
        return await self._call("PATCH", url, *args, **kwargs)

    async def put(self, url: str, *args: Any, **kwargs: Any) -> httpx.Response:
        return await self._call("PUT", url, *args, **kwargs)

    async def delete(self, url: str, *args: Any, **kwargs: Any) -> httpx.Response:
        return await self._call("DELETE", url, *args, **kwargs)


class SupabaseStore:
    """Calls Supabase PostgREST using the user's JWT so Postgres RLS applies on every query."""

    def __init__(
        self,
        settings: Settings,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
        http_client: httpx.AsyncClient | None = None,
    ) -> None:
        if not is_configured(settings.supabase_url) or not is_configured(
            settings.supabase_publishable_key
        ):
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Supabase URL and publishable key must be configured.",
            )
        self._rest_url = f"{settings.supabase_url.rstrip('/')}/rest/v1"
        self._auth_admin_url = f"{settings.supabase_url.rstrip('/')}/auth/v1/admin"
        self._publishable_key = settings.supabase_publishable_key
        self._service_role_key = settings.supabase_service_role_key
        self._transport = transport
        self._http_client = http_client

    @asynccontextmanager
    async def _client(self, *, raw: bool = False) -> AsyncIterator[Any]:
        if self._http_client is not None and self._transport is None:
            yield self._http_client if raw else _ResilientSupabaseClient(self._http_client)
            return
        timeout = httpx.Timeout(connect=3.0, read=10.0, write=10.0, pool=3.0)
        async with httpx.AsyncClient(timeout=timeout, transport=self._transport) as client:
            yield client if raw else _ResilientSupabaseClient(client)

    def _user_headers(
        self, user: AuthenticatedUser, extra: dict[str, str] | None = None
    ) -> dict[str, str]:
        headers = {
            "apikey": self._publishable_key,
            "Authorization": f"Bearer {user.access_token}",
            "Content-Type": "application/json",
        }
        if extra:
            headers.update(extra)
        return headers

    def _service_headers(self, extra: dict[str, str] | None = None) -> dict[str, str]:
        if not is_configured(self._service_role_key):
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Server database write requires SUPABASE_SERVICE_ROLE_KEY.",
            )
        headers = {
            "apikey": self._service_role_key,
            "Authorization": f"Bearer {self._service_role_key}",
            "Content-Type": "application/json",
        }
        if extra:
            headers.update(extra)
        return headers

    @staticmethod
    def _raise_for_supabase(resp: httpx.Response) -> None:
        if resp.status_code >= 400:
            code = ""
            message = ""
            try:
                body = resp.json()
                if isinstance(body, dict):
                    code = str(body.get("code") or "")[:40]
                    message = str(body.get("message") or "")[:160]
            except Exception:
                pass
            logger.warning(
                "Supabase PostgREST error status=%s path=%s code=%s message=%s",
                resp.status_code,
                resp.request.url.path if resp.request else "unknown",
                code,
                message,
            )
            detail = f"Database request failed ({resp.status_code})."
            if resp.status_code == status.HTTP_401_UNAUTHORIZED:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Authentication rejected by database service.",
                )
            if resp.status_code == status.HTTP_403_FORBIDDEN:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Access denied by database policy.",
                )
            if resp.status_code == status.HTTP_404_NOT_FOUND:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Requested database resource was not found.",
                )
            if resp.status_code == status.HTTP_409_CONFLICT:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Database conflict occurred.",
                )
            if resp.status_code == status.HTTP_429_TOO_MANY_REQUESTS:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Database rate limit reached; retry shortly.",
                    headers={"Retry-After": "2"},
                )
            if resp.status_code in {status.HTTP_400_BAD_REQUEST, 422}:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=detail,
                )
            if resp.status_code in {
                status.HTTP_503_SERVICE_UNAVAILABLE,
                status.HTTP_504_GATEWAY_TIMEOUT,
            }:
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail=f"Database temporarily unavailable ({resp.status_code}).",
                    headers={"Retry-After": "2"},
                )
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=detail,
            )

    async def get_or_create_profile(self, user: AuthenticatedUser) -> ProfileResponse:
        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/profiles",
                headers=self._user_headers(user),
                params={"user_id": f"eq.{user.user_id}", "select": "*"},
            )
            self._raise_for_supabase(resp)
            rows = resp.json()
            if rows:
                return ProfileResponse(**rows[0])

            create_resp = await client.post(
                f"{self._rest_url}/profiles",
                headers=self._user_headers(
                    user,
                    {"Prefer": "return=representation,resolution=merge-duplicates"},
                ),
                json={"user_id": str(user.user_id)},
            )
            self._raise_for_supabase(create_resp)
            return ProfileResponse(**create_resp.json()[0])

    async def update_profile(
        self, user: AuthenticatedUser, patch: ProfileUpdate
    ) -> ProfileResponse:
        profile = await self.get_or_create_profile(user)
        update_data = patch.model_dump(exclude_none=True, mode="json")
        if not update_data:
            return profile
        async with self._client() as client:
            resp = await client.patch(
                f"{self._rest_url}/profiles",
                headers=self._user_headers(user, {"Prefer": "return=representation"}),
                params={"user_id": f"eq.{user.user_id}"},
                json=update_data,
            )
            self._raise_for_supabase(resp)
            rows = resp.json()
            if not rows:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND, detail="Profile not found."
                )
            return ProfileResponse(**rows[0])

    async def list_problems(
        self,
        user: AuthenticatedUser,
        query: str | None,
        difficulty: Difficulty | None,
        concept_key: str | None,
        limit: int,
        offset: int,
        slug: str | None = None,
        status_filter: ProblemStatus | None = None,
    ) -> tuple[list[ProblemSummary], int]:
        problem_select = (
            "id,provider,external_id,slug,title,difficulty,external_url,"
            "problem_concepts(concepts(id,key,name,description))"
        )
        if concept_key:
            problem_select = (
                f"{problem_select},filter_pc:problem_concepts!inner(concepts!inner(key))"
            )
        if status_filter is not None:
            fetch_limit = 1000
            fetch_offset = 0
        else:
            fetch_limit = limit
            fetch_offset = offset
        params: dict[str, str] = {
            "select": problem_select,
            "order": "title.asc",
            "limit": str(fetch_limit),
            "offset": str(fetch_offset),
        }
        if difficulty:
            params["difficulty"] = f"eq.{difficulty.value}"
        if concept_key:
            params["filter_pc.concepts.key"] = f"eq.{concept_key}"
        if slug:
            params["slug"] = f"eq.{slug.strip().lower()}"
        if query:
            safe_q = _POSTGREST_RESERVED_RE.sub(" ", query).strip()
            safe_q = " ".join(safe_q.split())
            if safe_q:
                params["or"] = f"(title.ilike.*{safe_q}*,slug.ilike.*{safe_q}*)"

        async with self._client() as client:
            if status_filter is not None:
                rows: list[dict[str, Any]] = []
                page_offset = 0
                while True:
                    page_params = {**params, "limit": str(fetch_limit), "offset": str(page_offset)}
                    page_resp = await client.get(
                        f"{self._rest_url}/problems",
                        headers=self._user_headers(user),
                        params=page_params,
                    )
                    self._raise_for_supabase(page_resp)
                    batch = page_resp.json()
                    rows.extend(batch)
                    if len(batch) < fetch_limit:
                        break
                    page_offset += fetch_limit
                resp = page_resp
            else:
                resp, status_resp = await asyncio.gather(
                    client.get(
                        f"{self._rest_url}/problems",
                        headers=self._user_headers(user, {"Prefer": "count=exact"}),
                        params=params,
                    ),
                    client.get(
                        f"{self._rest_url}/user_problem_status",
                        headers=self._user_headers(user),
                        params={"user_id": f"eq.{user.user_id}", "select": "problem_id,status"},
                    ),
                )
                self._raise_for_supabase(resp)
                self._raise_for_supabase(status_resp)
                rows = resp.json()
                status_map = {
                    row["problem_id"]: ProblemStatus(row["status"]) for row in status_resp.json()
                }

            if status_filter is not None:
                status_resp = await client.get(
                    f"{self._rest_url}/user_problem_status",
                    headers=self._user_headers(user),
                    params={"user_id": f"eq.{user.user_id}", "select": "problem_id,status"},
                )
                self._raise_for_supabase(status_resp)
                status_map = {
                    row["problem_id"]: ProblemStatus(row["status"]) for row in status_resp.json()
                }

        items: list[ProblemSummary] = []
        for row in rows:
            concepts = [
                ConceptSummary(**pc["concepts"])
                for pc in row.get("problem_concepts", [])
                if pc.get("concepts")
            ]
            items.append(
                ProblemSummary(
                    id=UUID(row["id"]),
                    provider=row["provider"],
                    external_id=row["external_id"],
                    slug=row["slug"],
                    title=row["title"],
                    difficulty=Difficulty(row["difficulty"]),
                    external_url=row.get("external_url"),
                    concepts=concepts,
                    user_status=status_map.get(row["id"], ProblemStatus.NEW),
                )
            )
        if status_filter is not None:
            matched = [item for item in items if item.user_status == status_filter]
            return matched[offset : offset + limit], len(matched)
        total = len(items)
        content_range = resp.headers.get("content-range", "")
        if "/" in content_range:
            try:
                total = int(content_range.split("/")[-1])
            except ValueError:
                total = len(items)
        return items, total

    async def get_problem(self, user: AuthenticatedUser, problem_id: UUID) -> ProblemDetail:
        detail_select = (
            "id,provider,external_id,slug,title,difficulty,external_url,metadata,"
            "problem_concepts(concepts(id,key,name,description))"
        )
        async with self._client() as client:
            resp, st_resp = await asyncio.gather(
                client.get(
                    f"{self._rest_url}/problems",
                    headers=self._user_headers(user),
                    params={"id": f"eq.{problem_id}", "select": detail_select},
                ),
                client.get(
                    f"{self._rest_url}/user_problem_status",
                    headers=self._user_headers(user),
                    params={
                        "user_id": f"eq.{user.user_id}",
                        "problem_id": f"eq.{problem_id}",
                        "select": "status,first_attempted_at,last_attempted_at,mastered_at",
                    },
                ),
            )
            self._raise_for_supabase(resp)
            rows = resp.json()
            if not rows:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND, detail="Problem not found."
                )
            row = rows[0]
            self._raise_for_supabase(st_resp)
            st_rows = st_resp.json()

        st_row = st_rows[0] if st_rows else {}
        concepts = [
            ConceptSummary(**pc["concepts"])
            for pc in row.get("problem_concepts", [])
            if pc.get("concepts")
        ]
        return ProblemDetail(
            id=UUID(row["id"]),
            provider=row["provider"],
            external_id=row["external_id"],
            slug=row["slug"],
            title=row["title"],
            difficulty=Difficulty(row["difficulty"]),
            external_url=row.get("external_url"),
            metadata=row.get("metadata") or {},
            concepts=concepts,
            user_status=ProblemStatus(st_row["status"]) if st_row else ProblemStatus.NEW,
            first_attempted_at=st_row.get("first_attempted_at"),
            last_attempted_at=st_row.get("last_attempted_at"),
            mastered_at=st_row.get("mastered_at"),
        )

    async def resolve_or_create_problem(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID | None,
        problem_slug: str | None,
        title: str | None,
        difficulty: Difficulty,
        provider: str,
    ) -> ProblemSummary:
        if problem_id:
            detail = await self.get_problem(user, problem_id)
            return ProblemSummary(**detail.model_dump())

        if not problem_slug:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Either problem_id or problem_slug is required.",
            )

        summary_select = (
            "id,provider,external_id,slug,title,difficulty,external_url,"
            "problem_concepts(concepts(id,key,name,description))"
        )
        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/problems",
                headers=self._user_headers(user),
                params={
                    "slug": f"eq.{problem_slug}",
                    "select": summary_select,
                },
            )
            self._raise_for_supabase(resp)
            rows = resp.json()
            if rows:
                row = next((r for r in rows if r.get("provider") == provider), rows[0])
                concepts = [
                    ConceptSummary(**pc["concepts"])
                    for pc in row.get("problem_concepts", [])
                    if pc.get("concepts")
                ]
                return ProblemSummary(
                    id=UUID(row["id"]),
                    provider=row["provider"],
                    external_id=row["external_id"],
                    slug=row["slug"],
                    title=row["title"],
                    difficulty=Difficulty(row["difficulty"]),
                    external_url=row.get("external_url"),
                    concepts=concepts,
                    user_status=ProblemStatus.NEW,
                )

            # Insert canonical problem record without overwriting existing global rows on conflict
            clean_title = title or problem_slug.replace("-", " ").title()
            external_url = (
                f"https://leetcode.com/problems/{problem_slug}/"
                if provider in {"leetcode", "leetcode_public", "leetcode_extension"}
                else None
            )
            upsert_resp = await client.post(
                f"{self._rest_url}/problems",
                headers=self._service_headers(
                    {"Prefer": "return=representation,resolution=ignore-duplicates"}
                ),
                params={"on_conflict": "provider,external_id"},
                json={
                    "provider": provider,
                    "external_id": problem_slug,
                    "slug": problem_slug,
                    "title": clean_title,
                    "difficulty": difficulty.value,
                    "external_url": external_url,
                    "metadata": {"source": "import_resolved"},
                },
            )
            self._raise_for_supabase(upsert_resp)
            inserted_rows = upsert_resp.json()
            if inserted_rows:
                row = inserted_rows[0]
                return ProblemSummary(**row, concepts=[], user_status=ProblemStatus.NEW)

            # Concurrent insert won the unique constraint: fetch existing canonical row.
            reread_resp = await client.get(
                f"{self._rest_url}/problems",
                headers=self._user_headers(user),
                params={
                    "provider": f"eq.{provider}",
                    "external_id": f"eq.{problem_slug}",
                    "select": summary_select,
                },
            )
            self._raise_for_supabase(reread_resp)
            reread_rows = reread_resp.json()
            if not reread_rows:
                raise HTTPException(
                    status_code=status.HTTP_502_BAD_GATEWAY,
                    detail="Failed to resolve canonical problem record.",
                )
            row = reread_rows[0]
            concepts = [
                ConceptSummary(**pc["concepts"])
                for pc in row.get("problem_concepts", [])
                if pc.get("concepts")
            ]
            return ProblemSummary(
                id=UUID(row["id"]),
                provider=row["provider"],
                external_id=row["external_id"],
                slug=row["slug"],
                title=row["title"],
                difficulty=Difficulty(row["difficulty"]),
                external_url=row.get("external_url"),
                concepts=concepts,
                user_status=ProblemStatus.NEW,
            )

    async def insert_submission_idempotent(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID,
        provider: str,
        external_submission_id: str | None,
        language: str,
        outcome: SubmissionOutcome,
        submitted_at: datetime,
        ingestion_status: str,
        metadata: dict[str, Any],
    ) -> SubmissionResponse:
        async with self._client() as client:
            if external_submission_id:
                existing = await client.get(
                    f"{self._rest_url}/submissions",
                    headers=self._user_headers(user),
                    params={
                        "user_id": f"eq.{user.user_id}",
                        "provider": f"eq.{provider}",
                        "external_submission_id": f"eq.{external_submission_id}",
                        "select": "*",
                    },
                )
                self._raise_for_supabase(existing)
                existing_rows = existing.json()
                if existing_rows:
                    return SubmissionResponse(**existing_rows[0], deduplicated=True)

            resp = await client.post(
                f"{self._rest_url}/submissions",
                headers=self._user_headers(user, {"Prefer": "return=representation"}),
                json={
                    "user_id": str(user.user_id),
                    "problem_id": str(problem_id),
                    "provider": provider,
                    "external_submission_id": external_submission_id,
                    "language": language,
                    "outcome": outcome.value,
                    "submitted_at": submitted_at.astimezone(UTC).isoformat(),
                    "ingestion_status": ingestion_status,
                    "metadata": metadata,
                },
            )
            if resp.status_code == 409 and external_submission_id:
                existing = await client.get(
                    f"{self._rest_url}/submissions",
                    headers=self._user_headers(user),
                    params={
                        "user_id": f"eq.{user.user_id}",
                        "provider": f"eq.{provider}",
                        "external_submission_id": f"eq.{external_submission_id}",
                        "select": "*",
                    },
                )
                self._raise_for_supabase(existing)
                existing_rows = existing.json()
                if existing_rows:
                    return SubmissionResponse(**existing_rows[0], deduplicated=True)
            self._raise_for_supabase(resp)
            return SubmissionResponse(**resp.json()[0], deduplicated=False)

    async def list_submissions(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID | None,
        limit: int,
        offset: int,
    ) -> tuple[list[SubmissionResponse], int]:
        params: dict[str, str] = {
            "user_id": f"eq.{user.user_id}",
            "order": "submitted_at.desc",
            "limit": str(limit),
            "offset": str(offset),
            "select": "*",
        }
        if problem_id:
            params["problem_id"] = f"eq.{problem_id}"
        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/submissions",
                headers=self._user_headers(user, {"Prefer": "count=exact"}),
                params=params,
            )
            self._raise_for_supabase(resp)
            rows = resp.json()
        items = [SubmissionResponse(**row) for row in rows]
        total = len(items)
        content_range = resp.headers.get("content-range", "")
        if "/" in content_range:
            try:
                total = int(content_range.split("/")[-1])
            except ValueError:
                total = len(items)
        return items, total

    async def update_problem_status_from_submission(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID,
        outcome: SubmissionOutcome,
        submitted_at: datetime,
    ) -> None:
        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/user_problem_status",
                headers=self._user_headers(user),
                params={
                    "user_id": f"eq.{user.user_id}",
                    "problem_id": f"eq.{problem_id}",
                    "select": "*",
                },
            )
            self._raise_for_supabase(resp)
            rows = resp.json()
            current = rows[0] if rows else None

            # Invariant: Accepted advances Attempted/New -> Solved, NEVER Mastered.
            # Existing Mastered status is preserved until reflection/mastery engine evaluates it.
            next_status = _derive_problem_status(
                current_status=ProblemStatus(current["status"]) if current else ProblemStatus.NEW,
                outcome=outcome,
            )
            first_at = (
                current["first_attempted_at"]
                if current and current.get("first_attempted_at")
                else submitted_at.astimezone(UTC).isoformat()
            )

            upsert_resp = await client.post(
                f"{self._rest_url}/user_problem_status",
                headers=self._user_headers(user, {"Prefer": "resolution=merge-duplicates"}),
                params={"on_conflict": "user_id,problem_id"},
                json={
                    "user_id": str(user.user_id),
                    "problem_id": str(problem_id),
                    "status": next_status.value,
                    "first_attempted_at": first_at,
                    "last_attempted_at": submitted_at.astimezone(UTC).isoformat(),
                },
            )
            self._raise_for_supabase(upsert_resp)

    async def bulk_resolve_or_create_problems(
        self,
        user: AuthenticatedUser,
        *,
        specs: list[dict[str, Any]],
    ) -> dict[str, ProblemSummary]:
        unique_specs: dict[str, dict[str, Any]] = {}
        for spec in specs:
            slug = str(spec["problem_slug"]).strip().lower()
            if slug and slug not in unique_specs:
                unique_specs[slug] = {**spec, "problem_slug": slug}
        if not unique_specs:
            return {}

        summary_select = (
            "id,provider,external_id,slug,title,difficulty,external_url,"
            "problem_concepts(concepts(id,key,name,description))"
        )
        resolved: dict[str, ProblemSummary] = {}
        all_slugs = list(unique_specs.keys())

        async with self._client() as client:
            for slug_chunk in _chunked(all_slugs):
                resp = await client.get(
                    f"{self._rest_url}/problems",
                    headers=self._user_headers(user),
                    params={
                        "slug": f"in.{_postgrest_in_list(slug_chunk)}",
                        "select": summary_select,
                    },
                )
                self._raise_for_supabase(resp)
                for row in resp.json():
                    concepts = [
                        ConceptSummary(**pc["concepts"])
                        for pc in row.get("problem_concepts", [])
                        if pc.get("concepts")
                    ]
                    slug = str(row["slug"]).strip().lower()
                    spec = unique_specs.get(slug)
                    existing = resolved.get(slug)
                    if spec is not None and (
                        existing is None
                        or (
                            existing.provider != str(spec["provider"])
                            and row["provider"] == str(spec["provider"])
                        )
                    ):
                        resolved[slug] = ProblemSummary(
                            id=UUID(row["id"]),
                            provider=row["provider"],
                            external_id=row["external_id"],
                            slug=slug,
                            title=row["title"],
                            difficulty=Difficulty(row["difficulty"]),
                            external_url=row.get("external_url"),
                            concepts=concepts,
                            user_status=ProblemStatus.NEW,
                        )

            missing_slugs = [slug for slug in all_slugs if slug not in resolved]
            for slug_chunk in _chunked(missing_slugs):
                payload: list[dict[str, Any]] = []
                for slug in slug_chunk:
                    spec = unique_specs[slug]
                    provider = str(spec["provider"])
                    difficulty = spec["difficulty"]
                    clean_title = spec.get("title") or slug.replace("-", " ").title()
                    external_url = (
                        f"https://leetcode.com/problems/{slug}/"
                        if provider in {"leetcode", "leetcode_public", "leetcode_extension"}
                        else None
                    )
                    payload.append(
                        {
                            "provider": provider,
                            "external_id": slug,
                            "slug": slug,
                            "title": clean_title,
                            "difficulty": difficulty.value
                            if isinstance(difficulty, Difficulty)
                            else str(difficulty),
                            "external_url": external_url,
                            "metadata": {"source": "import_resolved"},
                        }
                    )
                upsert_resp = await client.post(
                    f"{self._rest_url}/problems",
                    headers=self._service_headers(
                        {"Prefer": "return=representation,resolution=ignore-duplicates"}
                    ),
                    params={"on_conflict": "provider,external_id"},
                    json=payload,
                )
                self._raise_for_supabase(upsert_resp)
                for row in upsert_resp.json():
                    slug = str(row["slug"]).strip().lower()
                    resolved[slug] = ProblemSummary(
                        **row, concepts=[], user_status=ProblemStatus.NEW
                    )
                unresolved_chunk = [slug for slug in slug_chunk if slug not in resolved]
                if unresolved_chunk:
                    reread_resp = await client.get(
                        f"{self._rest_url}/problems",
                        headers=self._user_headers(user),
                        params={
                            "slug": f"in.{_postgrest_in_list(unresolved_chunk)}",
                            "select": summary_select,
                        },
                    )
                    self._raise_for_supabase(reread_resp)
                    for row in reread_resp.json():
                        slug = str(row["slug"]).strip().lower()
                        spec = unique_specs.get(slug)
                        existing = resolved.get(slug)
                        if spec is not None and (
                            existing is None
                            or (
                                existing.provider != str(spec["provider"])
                                and row["provider"] == str(spec["provider"])
                            )
                        ):
                            concepts = [
                                ConceptSummary(**pc["concepts"])
                                for pc in row.get("problem_concepts", [])
                                if pc.get("concepts")
                            ]
                            resolved[slug] = ProblemSummary(
                                id=UUID(row["id"]),
                                provider=row["provider"],
                                external_id=row["external_id"],
                                slug=slug,
                                title=row["title"],
                                difficulty=Difficulty(row["difficulty"]),
                                external_url=row.get("external_url"),
                                concepts=concepts,
                                user_status=ProblemStatus.NEW,
                            )

        return resolved

    async def bulk_insert_submissions_idempotent(
        self,
        user: AuthenticatedUser,
        *,
        rows: list[dict[str, Any]],
    ) -> list[SubmissionResponse]:
        if not rows:
            return []

        results: list[SubmissionResponse | None] = [None] * len(rows)
        existing_by_key: dict[tuple[str, str], SubmissionResponse] = {}
        ext_ids_by_provider: dict[str, list[str]] = {}
        for row in rows:
            ext_id = row.get("external_submission_id")
            if ext_id:
                provider = str(row["provider"])
                ext_ids_by_provider.setdefault(provider, [])
                if ext_id not in ext_ids_by_provider[provider]:
                    ext_ids_by_provider[provider].append(str(ext_id))

        async with self._client() as client:
            for provider, ext_ids in ext_ids_by_provider.items():
                for id_chunk in _chunked(ext_ids):
                    existing = await client.get(
                        f"{self._rest_url}/submissions",
                        headers=self._user_headers(user),
                        params={
                            "user_id": f"eq.{user.user_id}",
                            "provider": f"eq.{provider}",
                            "external_submission_id": f"in.{_postgrest_in_list(id_chunk)}",
                            "select": "*",
                        },
                    )
                    self._raise_for_supabase(existing)
                    for item in existing.json():
                        key = (str(item["provider"]), str(item["external_submission_id"]))
                        existing_by_key[key] = SubmissionResponse(**item, deduplicated=True)

            # Determine which rows need INSERT vs immediate dedup (existing DB or earlier in batch).
            to_insert: list[tuple[int, dict[str, Any], tuple[str, str] | None]] = []
            duplicate_of: list[tuple[int, tuple[str, str]]] = []
            seen_new_keys: set[tuple[str, str]] = set()
            for idx, row in enumerate(rows):
                ext_id = row.get("external_submission_id")
                provider = str(row["provider"])
                if ext_id:
                    key = (provider, str(ext_id))
                    if key in existing_by_key:
                        results[idx] = existing_by_key[key]
                        continue
                    if key in seen_new_keys:
                        duplicate_of.append((idx, key))
                        continue
                    seen_new_keys.add(key)
                    to_insert.append((idx, row, key))
                else:
                    # Null external_submission_id rows are never deduplicated.
                    to_insert.append((idx, row, None))

            created_by_key: dict[tuple[str, str], SubmissionResponse] = {}
            for chunk in _chunked(to_insert):
                payload = [
                    {
                        "user_id": str(user.user_id),
                        "problem_id": str(row["problem_id"]),
                        "provider": str(row["provider"]),
                        "external_submission_id": row.get("external_submission_id"),
                        "language": str(row["language"]),
                        "outcome": row["outcome"].value
                        if isinstance(row["outcome"], SubmissionOutcome)
                        else str(row["outcome"]),
                        "submitted_at": row["submitted_at"].astimezone(UTC).isoformat(),
                        "ingestion_status": str(row["ingestion_status"]),
                        "metadata": row["metadata"],
                    }
                    for _idx, row, _key in chunk
                ]
                resp = await client.post(
                    f"{self._rest_url}/submissions",
                    headers=self._user_headers(user, {"Prefer": "return=representation"}),
                    json=payload,
                )
                if resp.status_code == 409:
                    # Concurrent insert race on at least one item: retry chunk per-row idempotently.
                    for idx, row, key in chunk:
                        sub = await self.insert_submission_idempotent(
                            user,
                            problem_id=row["problem_id"],
                            provider=str(row["provider"]),
                            external_submission_id=row.get("external_submission_id"),
                            language=str(row["language"]),
                            outcome=row["outcome"],
                            submitted_at=row["submitted_at"],
                            ingestion_status=str(row["ingestion_status"]),
                            metadata=row["metadata"],
                        )
                        results[idx] = sub
                        if key is not None and key not in created_by_key:
                            created_by_key[key] = sub
                    continue

                self._raise_for_supabase(resp)
                returned_rows = resp.json()
                if len(returned_rows) != len(chunk):
                    raise HTTPException(
                        status_code=status.HTTP_502_BAD_GATEWAY,
                        detail="Bulk submission insert returned unexpected row count.",
                    )
                # Map non-null external IDs deterministically; null-ID rows match in order.
                returned_by_key: dict[tuple[str, str], SubmissionResponse] = {}
                returned_null_rows: list[SubmissionResponse] = []
                for ret in returned_rows:
                    sub = SubmissionResponse(**ret, deduplicated=False)
                    if sub.external_submission_id:
                        returned_by_key[(sub.provider, sub.external_submission_id)] = sub
                    else:
                        returned_null_rows.append(sub)
                null_cursor = 0
                for idx, _row, key in chunk:
                    if key is not None:
                        sub = returned_by_key[key]
                        results[idx] = sub
                        created_by_key[key] = sub
                    else:
                        results[idx] = returned_null_rows[null_cursor]
                        null_cursor += 1

        for idx, key in duplicate_of:
            results[idx] = created_by_key[key].model_copy(update={"deduplicated": True})

        return [r for r in results if r is not None]

    async def bulk_update_problem_statuses(
        self,
        user: AuthenticatedUser,
        *,
        updates: list[tuple[UUID, SubmissionOutcome, datetime]],
    ) -> None:
        if not updates:
            return

        grouped: dict[UUID, list[tuple[SubmissionOutcome, datetime]]] = {}
        for problem_id, outcome, submitted_at in updates:
            grouped.setdefault(problem_id, []).append((outcome, submitted_at))
        for items in grouped.values():
            items.sort(key=lambda pair: pair[1])

        problem_ids = list(grouped.keys())
        current_by_pid: dict[UUID, dict[str, Any]] = {}
        async with self._client() as client:
            for pid_chunk in _chunked(problem_ids):
                resp = await client.get(
                    f"{self._rest_url}/user_problem_status",
                    headers=self._user_headers(user),
                    params={
                        "user_id": f"eq.{user.user_id}",
                        "problem_id": f"in.{_postgrest_in_list([str(p) for p in pid_chunk])}",
                        "select": "*",
                    },
                )
                self._raise_for_supabase(resp)
                for row in resp.json():
                    current_by_pid[UUID(str(row["problem_id"]))] = row

            upsert_rows: list[dict[str, Any]] = []
            for pid, pid_updates in grouped.items():
                current = current_by_pid.get(pid)
                next_status = ProblemStatus(current["status"]) if current else ProblemStatus.NEW
                for outcome, _submitted_at in pid_updates:
                    next_status = _derive_problem_status(
                        current_status=next_status,
                        outcome=outcome,
                    )
                first_at = (
                    current["first_attempted_at"]
                    if current and current.get("first_attempted_at")
                    else pid_updates[0][1].astimezone(UTC).isoformat()
                )
                last_at = pid_updates[-1][1].astimezone(UTC).isoformat()
                upsert_rows.append(
                    {
                        "user_id": str(user.user_id),
                        "problem_id": str(pid),
                        "status": next_status.value,
                        "first_attempted_at": first_at,
                        "last_attempted_at": last_at,
                    }
                )

            for row_chunk in _chunked(upsert_rows):
                upsert_resp = await client.post(
                    f"{self._rest_url}/user_problem_status",
                    headers=self._user_headers(user, {"Prefer": "resolution=merge-duplicates"}),
                    params={"on_conflict": "user_id,problem_id"},
                    json=row_chunk,
                )
                self._raise_for_supabase(upsert_resp)

    async def create_practice_event(
        self, user: AuthenticatedUser, payload: PracticeEventCreate
    ) -> PracticeEventResponse:
        async with self._client() as client:
            if payload.submission_id is not None:
                sub_resp = await client.get(
                    f"{self._rest_url}/submissions",
                    headers=self._user_headers(user),
                    params={
                        "id": f"eq.{payload.submission_id}",
                        "user_id": f"eq.{user.user_id}",
                        "select": "id,problem_id",
                    },
                )
                self._raise_for_supabase(sub_resp)
                sub_rows = sub_resp.json()
                if not sub_rows:
                    raise HTTPException(
                        status_code=status.HTTP_404_NOT_FOUND,
                        detail="Submission not found.",
                    )
                if str(sub_rows[0]["problem_id"]) != str(payload.problem_id):
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Submission does not belong to the specified problem.",
                    )
            resp = await client.post(
                f"{self._rest_url}/practice_events",
                headers=self._user_headers(user, {"Prefer": "return=representation"}),
                json={
                    "user_id": str(user.user_id),
                    **payload.model_dump(mode="json"),
                },
            )
            self._raise_for_supabase(resp)
            return PracticeEventResponse(**resp.json()[0])

    async def list_practice_events(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID | None,
        limit: int,
        offset: int,
    ) -> tuple[list[PracticeEventResponse], int]:
        params: dict[str, str] = {
            "user_id": f"eq.{user.user_id}",
            "order": "created_at.desc",
            "limit": str(limit),
            "offset": str(offset),
            "select": "*",
        }
        if problem_id:
            params["problem_id"] = f"eq.{problem_id}"
        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/practice_events",
                headers=self._user_headers(user, {"Prefer": "count=exact"}),
                params=params,
            )
            self._raise_for_supabase(resp)
            rows = resp.json()
        items = [PracticeEventResponse(**row) for row in rows]
        total = len(items)
        content_range = resp.headers.get("content-range", "")
        if "/" in content_range:
            try:
                total = int(content_range.split("/")[-1])
            except ValueError:
                total = len(items)
        return items, total

    async def get_sync_state(self, user: AuthenticatedUser, provider: str) -> dict[str, Any] | None:
        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/sync_state",
                headers=self._user_headers(user),
                params={
                    "user_id": f"eq.{user.user_id}",
                    "provider": f"eq.{provider}",
                    "select": "*",
                },
            )
            self._raise_for_supabase(resp)
            rows = resp.json()
            return rows[0] if rows else None

    async def upsert_sync_state(
        self,
        user: AuthenticatedUser,
        *,
        provider: str,
        cursor: str | None,
        status_value: str,
        last_error: str | None,
        last_synced_at: datetime | str | None,
    ) -> dict[str, Any]:
        if isinstance(last_synced_at, datetime):
            formatted_last_synced: str | None = last_synced_at.astimezone(UTC).isoformat()
        elif isinstance(last_synced_at, str) and last_synced_at.strip():
            formatted_last_synced = last_synced_at.strip()
        else:
            formatted_last_synced = None
        async with self._client() as client:
            resp = await client.post(
                f"{self._rest_url}/sync_state",
                headers=self._user_headers(
                    user,
                    {"Prefer": "return=representation,resolution=merge-duplicates"},
                ),
                params={"on_conflict": "user_id,provider"},
                json={
                    "user_id": str(user.user_id),
                    "provider": provider,
                    "cursor": cursor,
                    "status": status_value,
                    "last_error": last_error,
                    "last_synced_at": formatted_last_synced,
                },
            )
            self._raise_for_supabase(resp)
            return resp.json()[0]

    async def list_concepts(self, user: AuthenticatedUser) -> list[ConceptSummary]:
        now_mono = time.monotonic()
        if self._transport is None:
            cached = _concepts_cache.get(self._rest_url)
            if cached is not None and (now_mono - cached[0]) < _CATALOG_CACHE_TTL_SECONDS:
                return list(cached[1])
        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/concepts",
                headers=self._user_headers(user),
                params={"select": "id,key,name,description", "order": "name.asc"},
            )
            self._raise_for_supabase(resp)
            items = [ConceptSummary(**row) for row in resp.json()]
        if self._transport is None:
            _concepts_cache[self._rest_url] = (now_mono, items)
        return list(items)

    async def list_sync_states(self, user: AuthenticatedUser) -> list[SyncStateResponse]:
        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/sync_state",
                headers=self._user_headers(user),
                params={
                    "user_id": f"eq.{user.user_id}",
                    "select": "provider,cursor,status,last_error,last_synced_at,updated_at",
                    "order": "updated_at.desc",
                },
            )
            self._raise_for_supabase(resp)
            return [SyncStateResponse(**row) for row in resp.json()]

    async def get_submission(
        self, user: AuthenticatedUser, submission_id: UUID
    ) -> SubmissionResponse:
        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/submissions",
                headers=self._user_headers(user),
                params={
                    "id": f"eq.{submission_id}",
                    "user_id": f"eq.{user.user_id}",
                    "select": "*",
                },
            )
            self._raise_for_supabase(resp)
            rows = resp.json()
            if not rows:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND, detail="Submission not found."
                )
            return SubmissionResponse(**rows[0])

    async def mark_submission_analysed(self, user: AuthenticatedUser, submission_id: UUID) -> None:
        async with self._client() as client:
            resp = await client.patch(
                f"{self._rest_url}/submissions",
                headers=self._user_headers(user),
                params={"id": f"eq.{submission_id}", "user_id": f"eq.{user.user_id}"},
                json={"ingestion_status": "analysed"},
            )
            self._raise_for_supabase(resp)

    async def create_submission_analysis(
        self,
        user: AuthenticatedUser,
        *,
        analysis_id: UUID,
        submission: SubmissionResponse,
        artifact: AnalysisArtifact,
    ) -> SubmissionAnalysisResponse:
        payload = {
            "id": str(analysis_id),
            "user_id": str(user.user_id),
            "submission_id": str(submission.id),
            "problem_id": str(submission.problem_id),
            "language": artifact.language,
            "analyser_version": artifact.analyser_version,
            "rule_set_version": artifact.rule_set_version,
            "code_sha256": artifact.code_sha256,
            "code_bytes": artifact.code_bytes,
            "line_count": artifact.line_count,
            "parse_status": artifact.parse_status,
            "parse_errors": [err.model_dump(mode="json") for err in artifact.parse_errors],
            "features": artifact.features.model_dump(mode="json"),
            "findings": [f.model_dump(mode="json") for f in artifact.findings],
            "limitations": list(artifact.limitations),
            "confidence": artifact.confidence,
        }
        async with self._client() as client:
            resp = await client.post(
                f"{self._rest_url}/submission_analyses",
                headers=self._user_headers(user, {"Prefer": "return=representation"}),
                json=payload,
            )
            self._raise_for_supabase(resp)
            return _row_to_analysis(resp.json()[0])

    async def list_submission_analyses(
        self, user: AuthenticatedUser, submission_id: UUID
    ) -> list[SubmissionAnalysisResponse]:
        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/submission_analyses",
                headers=self._user_headers(user),
                params={
                    "submission_id": f"eq.{submission_id}",
                    "user_id": f"eq.{user.user_id}",
                    "order": "created_at.desc",
                    "select": "*",
                },
            )
            self._raise_for_supabase(resp)
            return [_row_to_analysis(row) for row in resp.json()]

    async def get_analysis(
        self, user: AuthenticatedUser, analysis_id: UUID
    ) -> SubmissionAnalysisResponse:
        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/submission_analyses",
                headers=self._user_headers(user),
                params={
                    "id": f"eq.{analysis_id}",
                    "user_id": f"eq.{user.user_id}",
                    "select": "*",
                },
            )
            self._raise_for_supabase(resp)
            rows = resp.json()
            if not rows:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND, detail="Analysis not found."
                )
            return _row_to_analysis(rows[0])

    async def list_detected_mistakes(
        self, user: AuthenticatedUser, *, status_filter: MistakeStatus | None = None
    ) -> list[DetectedMistakeResponse]:
        params: dict[str, str] = {
            "user_id": f"eq.{user.user_id}",
            "select": "*,mistake_patterns(label,category,description)",
            "order": "last_detected_at.desc",
        }
        if status_filter:
            params["status"] = f"eq.{status_filter}"
        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/detected_mistakes",
                headers=self._user_headers(user),
                params=params,
            )
            self._raise_for_supabase(resp)
            return [_row_to_detected_mistake(row) for row in resp.json()]

    async def get_detected_mistake(
        self, user: AuthenticatedUser, mistake_id: UUID
    ) -> DetectedMistakeResponse:
        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/detected_mistakes",
                headers=self._user_headers(user),
                params={
                    "id": f"eq.{mistake_id}",
                    "user_id": f"eq.{user.user_id}",
                    "select": "*,mistake_patterns(label,category,description)",
                },
            )
            self._raise_for_supabase(resp)
            rows = resp.json()
            if not rows:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND, detail="Mistake record not found."
                )
            return _row_to_detected_mistake(rows[0])

    async def list_mistake_snapshots_by_pattern(
        self, user: AuthenticatedUser
    ) -> dict[str, MistakeStateSnapshot]:
        items = await self.list_detected_mistakes(user)
        return {item.pattern_code: _detected_to_snapshot(item) for item in items}

    async def upsert_detected_mistakes(
        self, user: AuthenticatedUser, snapshots: list[MistakeStateSnapshot]
    ) -> list[DetectedMistakeResponse]:
        if not snapshots:
            return []
        payload = [_snapshot_to_row(user.user_id, snap) for snap in snapshots]
        async with self._client() as client:
            resp = await client.post(
                f"{self._rest_url}/detected_mistakes",
                headers=self._user_headers(
                    user,
                    {"Prefer": "return=representation,resolution=merge-duplicates"},
                ),
                params={"on_conflict": "user_id,pattern_code"},
                json=payload,
            )
            self._raise_for_supabase(resp)
            return [_row_to_detected_mistake(row) for row in resp.json()]

    async def upsert_feedback_label(
        self, user: AuthenticatedUser, payload: FeedbackCreateRequest
    ) -> FeedbackResponse:
        async with self._client() as client:
            resp = await client.post(
                f"{self._rest_url}/feedback_labels",
                headers=self._user_headers(
                    user,
                    {"Prefer": "return=representation,resolution=merge-duplicates"},
                ),
                params={"on_conflict": "user_id,target_type,target_id,finding_key"},
                json={
                    "user_id": str(user.user_id),
                    "target_type": payload.target_type,
                    "target_id": str(payload.target_id),
                    "finding_key": payload.finding_key,
                    "label": payload.label,
                    "note": payload.note,
                    "consent_for_eval": payload.consent_for_eval,
                },
            )
            self._raise_for_supabase(resp)
            return FeedbackResponse(**resp.json()[0])

    async def list_feedback_for_targets(
        self,
        user: AuthenticatedUser,
        *,
        target_type: FeedbackTargetType,
        target_ids: list[UUID],
    ) -> list[FeedbackResponse]:
        if not target_ids:
            return []
        joined_ids = ",".join(str(tid) for tid in target_ids)
        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/feedback_labels",
                headers=self._user_headers(user),
                params={
                    "user_id": f"eq.{user.user_id}",
                    "target_type": f"eq.{target_type}",
                    "target_id": f"in.({joined_ids})",
                    "order": "updated_at.desc",
                    "select": "*",
                },
            )
            self._raise_for_supabase(resp)
            return [FeedbackResponse(**row) for row in resp.json()]

    async def _fetch_all_user_rows(
        self,
        client: httpx.AsyncClient,
        *,
        user: AuthenticatedUser,
        table: str,
        select: str,
        params: dict[str, str] | None = None,
        order: str | None = None,
    ) -> list[dict[str, Any]]:
        rows: list[dict[str, Any]] = []
        offset = 0
        page_size = 1000
        while True:
            query_params: dict[str, str] = {
                "select": select,
                "limit": str(page_size),
                "offset": str(offset),
            }
            if params:
                query_params.update(params)
            if order:
                query_params["order"] = order
            resp = await client.get(
                f"{self._rest_url}/{table}",
                headers=self._user_headers(user),
                params=query_params,
            )
            self._raise_for_supabase(resp)
            batch = resp.json()
            rows.extend(batch)
            if len(batch) < page_size:
                break
            offset += page_size
        return rows

    async def list_topic_tag_mappings(
        self, user: AuthenticatedUser, *, provider: str = "leetcode"
    ) -> list[TopicTagMappingRow]:
        cache_key = f"{self._rest_url}|{provider}"
        now_mono = time.monotonic()
        if self._transport is None:
            cached = _topic_mappings_cache.get(cache_key)
            if cached is not None and (now_mono - cached[0]) < _CATALOG_CACHE_TTL_SECONDS:
                return list(cached[1])
        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/topic_tag_mappings",
                headers=self._user_headers(user),
                params={
                    "provider": f"eq.{provider}",
                    "is_active": "eq.true",
                    "select": (
                        "provider,tag_slug,tag_name,concept_id,priority,is_active,concepts(key)"
                    ),
                    "order": "priority.asc,tag_slug.asc",
                },
            )
            self._raise_for_supabase(resp)
            items: list[TopicTagMappingRow] = []
            for row in resp.json():
                c_meta = row.get("concepts") if isinstance(row.get("concepts"), dict) else {}
                items.append(
                    TopicTagMappingRow(
                        provider=row["provider"],
                        tag_slug=row["tag_slug"],
                        tag_name=row["tag_name"],
                        concept_id=UUID(row["concept_id"]) if row.get("concept_id") else None,
                        concept_key=c_meta.get("key") if c_meta else None,
                        priority=int(row.get("priority", 100)),
                        is_active=bool(row.get("is_active", True)),
                    )
                )
        if self._transport is None:
            _topic_mappings_cache[cache_key] = (now_mono, items)
        return list(items)

    async def apply_problem_enrichment(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID,
        concept_ids: list[UUID],
        difficulty: Difficulty | None,
        topic_tag_slugs: list[str],
    ) -> bool:
        if not is_configured(self._service_role_key):
            return False
        async with self._client() as client:
            if concept_ids:
                pc_resp = await client.post(
                    f"{self._rest_url}/problem_concepts",
                    headers=self._service_headers({"Prefer": "resolution=ignore-duplicates"}),
                    params={"on_conflict": "problem_id,concept_id"},
                    json=[
                        {
                            "problem_id": str(problem_id),
                            "concept_id": str(cid),
                            "weight": 1.0,
                        }
                        for cid in concept_ids
                    ],
                )
                self._raise_for_supabase(pc_resp)
                _problem_concept_counts_cache.pop(self._rest_url, None)
            patch_body: dict[str, Any] = {
                "metadata": {
                    "source": "leetcode_enriched",
                    "topic_tags": topic_tag_slugs,
                    "tag_enrichment_attempted": True,
                }
            }
            if difficulty is not None and difficulty != Difficulty.UNKNOWN:
                patch_body["difficulty"] = difficulty.value
            p_resp = await client.patch(
                f"{self._rest_url}/problems",
                headers=self._service_headers(),
                params={"id": f"eq.{problem_id}"},
                json=patch_body,
            )
            self._raise_for_supabase(p_resp)
            return True

    async def load_user_mastery_inputs(
        self, user: AuthenticatedUser, *, include_analyses: bool = True
    ) -> dict[str, Any]:
        async with self._client() as client:
            (
                concepts,
                raw_problems,
                raw_statuses,
                raw_subs,
                raw_events,
                raw_analyses,
                mistakes,
                cm_rows,
                mapped_counts,
            ) = await asyncio.gather(
                self.list_concepts(user),
                self._fetch_all_user_rows(
                    client,
                    user=user,
                    table="problems",
                    select=(
                        "id,provider,external_id,slug,title,difficulty,external_url,"
                        "problem_concepts(concepts(id,key,name,description))"
                    ),
                    order="title.asc",
                ),
                self._fetch_all_user_rows(
                    client,
                    user=user,
                    table="user_problem_status",
                    select="problem_id,status,first_attempted_at,last_attempted_at,mastered_at",
                    params={"user_id": f"eq.{user.user_id}"},
                ),
                self._fetch_all_user_rows(
                    client,
                    user=user,
                    table="submissions",
                    select="*",
                    params={"user_id": f"eq.{user.user_id}"},
                    order="submitted_at.asc",
                ),
                self._fetch_all_user_rows(
                    client,
                    user=user,
                    table="practice_events",
                    select="*",
                    params={"user_id": f"eq.{user.user_id}"},
                    order="created_at.asc",
                ),
                self._fetch_all_user_rows(
                    client,
                    user=user,
                    table="submission_analyses",
                    select="*",
                    params={"user_id": f"eq.{user.user_id}"},
                    order="created_at.asc",
                )
                if include_analyses
                else asyncio.sleep(0, result=[]),
                self.list_detected_mistakes(user),
                self._fetch_all_user_rows(
                    client,
                    user=user,
                    table="concept_mastery",
                    select="*",
                    params={"user_id": f"eq.{user.user_id}"},
                ),
                self._get_problem_concept_counts(client, user),
            )
            status_map = {row["problem_id"]: row for row in raw_statuses}
            problems_by_id: dict[UUID, ProblemSummary] = {}
            for row in raw_problems:
                pid = UUID(str(row["id"]))
                st = status_map.get(str(pid), {})
                prob_concepts = [
                    ConceptSummary(**pc["concepts"])
                    for pc in row.get("problem_concepts", [])
                    if pc.get("concepts")
                ]
                problems_by_id[pid] = ProblemSummary(
                    id=pid,
                    provider=row["provider"],
                    external_id=row["external_id"],
                    slug=row["slug"],
                    title=row["title"],
                    difficulty=Difficulty(row["difficulty"]),
                    external_url=row.get("external_url"),
                    concepts=prob_concepts,
                    user_status=ProblemStatus(st["status"]) if st else ProblemStatus.NEW,
                )
            existing_masteries = _build_concept_mastery_summaries(concepts, cm_rows, mapped_counts)

        return {
            "concepts": concepts,
            "problems_by_id": problems_by_id,
            "submissions": [SubmissionResponse(**r) for r in raw_subs],
            "practice_events": [PracticeEventResponse(**r) for r in raw_events],
            "analyses": [_row_to_analysis(r) for r in raw_analyses],
            "mistakes": mistakes,
            "existing_concept_masteries": {m.concept_id: m for m in existing_masteries},
            "existing_problem_statuses": {UUID(k): v for k, v in status_map.items()},
        }

    async def commit_mastery_recalculation(
        self,
        user: AuthenticatedUser,
        *,
        evidence_rows: list[dict[str, Any]],
        problem_statuses: list[dict[str, Any]],
        concept_mastery_rows: list[dict[str, Any]],
        history_rows: list[dict[str, Any]],
    ) -> dict[str, Any]:
        async with self._client() as client:
            resp = await client.post(
                f"{self._rest_url}/rpc/rpc_commit_mastery_recalculation",
                headers=self._service_headers(),
                json={
                    "p_user_id": str(user.user_id),
                    "p_evidence_rows": evidence_rows,
                    "p_problem_statuses": problem_statuses,
                    "p_concept_masteries": concept_mastery_rows,
                    "p_history_rows": history_rows,
                },
            )
            self._raise_for_supabase(resp)
            data = resp.json()
            return data if isinstance(data, dict) else {}

    async def list_concept_masteries(self, user: AuthenticatedUser) -> list[ConceptMasterySummary]:
        return await self._list_concept_masteries(user, concepts=None)

    async def _get_problem_concept_counts(
        self, client: httpx.AsyncClient, user: AuthenticatedUser
    ) -> dict[str, int]:
        now_mono = time.monotonic()
        if self._transport is None:
            cached = _problem_concept_counts_cache.get(self._rest_url)
            if cached is not None and (now_mono - cached[0]) < _CATALOG_CACHE_TTL_SECONDS:
                return dict(cached[1])
        pc_rows = await self._fetch_all_user_rows(
            client,
            user=user,
            table="problem_concepts",
            select="concept_id,problem_id",
        )
        mapped_counts: dict[str, int] = {}
        for row in pc_rows:
            cid_str = str(row["concept_id"])
            mapped_counts[cid_str] = mapped_counts.get(cid_str, 0) + 1
        if self._transport is None:
            _problem_concept_counts_cache[self._rest_url] = (now_mono, mapped_counts)
        return dict(mapped_counts)

    async def _list_concept_masteries(
        self,
        user: AuthenticatedUser,
        *,
        concepts: list[ConceptSummary] | None = None,
    ) -> list[ConceptMasterySummary]:
        async with self._client() as client:
            if concepts is not None:
                resolved_concepts = concepts
                cm_rows, mapped_counts = await asyncio.gather(
                    self._fetch_all_user_rows(
                        client,
                        user=user,
                        table="concept_mastery",
                        select="*",
                        params={"user_id": f"eq.{user.user_id}"},
                    ),
                    self._get_problem_concept_counts(client, user),
                )
            else:
                resolved_concepts, cm_rows, mapped_counts = await asyncio.gather(
                    self.list_concepts(user),
                    self._fetch_all_user_rows(
                        client,
                        user=user,
                        table="concept_mastery",
                        select="*",
                        params={"user_id": f"eq.{user.user_id}"},
                    ),
                    self._get_problem_concept_counts(client, user),
                )
        return _build_concept_mastery_summaries(resolved_concepts, cm_rows, mapped_counts)

    async def list_concept_mastery_history(
        self, user: AuthenticatedUser, concept_id: UUID, *, limit: int = 50
    ) -> list[ConceptMasteryHistoryEntry]:
        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/concept_mastery_history",
                headers=self._user_headers(user),
                params={
                    "user_id": f"eq.{user.user_id}",
                    "concept_id": f"eq.{concept_id}",
                    "order": "recorded_at.desc",
                    "limit": str(limit),
                    "select": "*",
                },
            )
            self._raise_for_supabase(resp)
            items: list[ConceptMasteryHistoryEntry] = []
            for row in resp.json():
                items.append(
                    ConceptMasteryHistoryEntry(
                        id=UUID(str(row["id"])),
                        previous_state=(
                            MasteryState(row["previous_state"])
                            if row.get("previous_state")
                            else None
                        ),
                        new_state=MasteryState(row["new_state"]),
                        reason=row["reason"],
                        evidence_refs=[str(x) for x in (row.get("evidence_refs") or [])],
                        rule_version=row["rule_version"],
                        trigger_source_type=row.get("trigger_source_type"),
                        trigger_source_id=(
                            UUID(str(row["trigger_source_id"]))
                            if row.get("trigger_source_id")
                            else None
                        ),
                        recorded_at=row["recorded_at"],
                    )
                )
            return items

    async def list_mastery_evidence(
        self, user: AuthenticatedUser, *, concept_id: UUID | None = None, limit: int = 50
    ) -> list[MasteryEvidenceItem]:
        params: dict[str, str] = {
            "user_id": f"eq.{user.user_id}",
            "order": "event_at.desc",
            "limit": str(limit),
            "select": "*",
        }
        if concept_id is not None:
            params["concept_id"] = f"eq.{concept_id}"
        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/mastery_evidence_events",
                headers=self._user_headers(user),
                params=params,
            )
            self._raise_for_supabase(resp)
            return [
                MasteryEvidenceItem(
                    id=UUID(str(row["id"])),
                    problem_id=UUID(str(row["problem_id"])),
                    concept_id=UUID(str(row["concept_id"])) if row.get("concept_id") else None,
                    source_type=row["source_type"],
                    source_id=UUID(str(row["source_id"])),
                    event_at=row["event_at"],
                    signal_kind=row["signal_kind"],
                    weight=float(row["weight"]),
                    payload=row.get("payload") or {},
                    rule_version=row["rule_version"],
                )
                for row in resp.json()
            ]

    async def list_user_problem_statuses(
        self, user: AuthenticatedUser
    ) -> dict[UUID, dict[str, Any]]:
        async with self._client() as client:
            rows = await self._fetch_all_user_rows(
                client,
                user=user,
                table="user_problem_status",
                select="problem_id,status,first_attempted_at,last_attempted_at,mastered_at",
                params={"user_id": f"eq.{user.user_id}"},
            )
            return {UUID(str(row["problem_id"])): row for row in rows}

    async def list_recommendations(
        self, user: AuthenticatedUser, *, statuses: tuple[str, ...] | None = None
    ) -> list[RecommendationResponse]:
        params: dict[str, str] = {
            "user_id": f"eq.{user.user_id}",
            "select": ("*,problems(slug,title,difficulty,external_url),concepts(key,name)"),
            "order": "priority_tier.asc,priority_score.desc,created_at.asc",
        }
        if statuses:
            params["status"] = f"in.({','.join(statuses)})"
        async with self._client() as client:
            rows = await self._fetch_all_user_rows(
                client,
                user=user,
                table="recommendations",
                select=params["select"],
                params={k: v for k, v in params.items() if k not in {"select", "order"}},
                order=params["order"],
            )
            return [_row_to_recommendation(row) for row in rows]

    async def get_recommendation(
        self, user: AuthenticatedUser, recommendation_id: UUID
    ) -> RecommendationResponse:
        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/recommendations",
                headers=self._user_headers(user),
                params={
                    "id": f"eq.{recommendation_id}",
                    "user_id": f"eq.{user.user_id}",
                    "select": "*,problems(slug,title,difficulty,external_url),concepts(key,name)",
                },
            )
            self._raise_for_supabase(resp)
            rows = resp.json()
            if not rows:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Recommendation not found.",
                )
            return _row_to_recommendation(rows[0])

    async def sync_recommendations(
        self,
        user: AuthenticatedUser,
        *,
        supersede_ids: list[UUID],
        upsert_rows: list[dict[str, Any]],
    ) -> int:
        async with self._client() as client:
            resp = await client.post(
                f"{self._rest_url}/rpc/rpc_sync_recommendations",
                headers=self._service_headers(),
                json={
                    "p_user_id": str(user.user_id),
                    "p_supersede_ids": [str(rid) for rid in supersede_ids],
                    "p_upsert_rows": upsert_rows,
                },
            )
            self._raise_for_supabase(resp)
            val = resp.json()
            return int(val) if isinstance(val, int) else 0

    async def transition_recommendation(
        self,
        user: AuthenticatedUser,
        *,
        recommendation_id: UUID,
        action: str,
        submission_id: UUID | None = None,
        practice_event_id: UUID | None = None,
        defer_until: date | None = None,
        skip_reason: str | None = None,
        notes: str | None = None,
        pull_date: date | None = None,
    ) -> RecommendationResponse:
        async with self._client() as client:
            if action == "complete" and practice_event_id is not None:
                pe_resp = await client.get(
                    f"{self._rest_url}/practice_events",
                    headers=self._user_headers(user),
                    params={
                        "id": f"eq.{practice_event_id}",
                        "user_id": f"eq.{user.user_id}",
                        "select": "id",
                        "limit": "1",
                    },
                )
                self._raise_for_supabase(pe_resp)
                if not pe_resp.json():
                    raise HTTPException(
                        status_code=status.HTTP_404_NOT_FOUND,
                        detail="Practice event not found.",
                    )
            resp = await client.post(
                f"{self._rest_url}/rpc/rpc_transition_recommendation",
                headers=self._service_headers(),
                json={
                    "p_user_id": str(user.user_id),
                    "p_recommendation_id": str(recommendation_id),
                    "p_action": action,
                    "p_submission_id": str(submission_id) if submission_id else None,
                    "p_practice_event_id": str(practice_event_id) if practice_event_id else None,
                    "p_defer_until": defer_until.isoformat() if defer_until else None,
                    "p_skip_reason": skip_reason,
                    "p_notes": notes,
                    "p_pull_date": pull_date.isoformat() if pull_date else None,
                },
            )
            if resp.status_code >= 400:
                pg_code = ""
                try:
                    err_body = resp.json()
                    if isinstance(err_body, dict):
                        pg_code = str(err_body.get("code") or "")
                except Exception:
                    pass
                if pg_code == "P0002":
                    raise HTTPException(
                        status_code=status.HTTP_404_NOT_FOUND,
                        detail="Recommendation not found.",
                    )
                if pg_code == "P0001":
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail="Recommendation has already been finalized.",
                    )
                if pg_code == "22023":
                    raise HTTPException(
                        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                        detail="Invalid recommendation transition arguments.",
                    )
                self._raise_for_supabase(resp)
        return await self.get_recommendation(user, recommendation_id)

    async def get_analytics(
        self, user: AuthenticatedUser, *, window_days: int
    ) -> AnalyticsResponse:
        async with self._client() as client:
            resp = await client.post(
                f"{self._rest_url}/rpc/rpc_get_analytics",
                headers=self._user_headers(user),
                json={"p_window_days": window_days},
            )
            self._raise_for_supabase(resp)
            data = resp.json()
            series = [AnalyticsDailyPoint(**pt) for pt in (data.get("daily_series") or [])]
            return AnalyticsResponse(
                window_days=int(data["window_days"]),
                timezone=str(data.get("timezone") or "UTC"),
                problem_status_counts=data.get("problem_status_counts") or {},
                concept_mastery_counts=data.get("concept_mastery_counts") or {},
                mistake_lifecycle_counts=data.get("mistake_lifecycle_counts") or {},
                solve_independence_breakdown=data.get("solve_independence_breakdown") or {},
                recommendation_outcomes=data.get("recommendation_outcomes") or {},
                daily_series=series,
            )

    async def list_llm_feedback_for_submission(
        self, user: AuthenticatedUser, submission_id: UUID
    ) -> list[LlmFeedbackResponse]:
        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/llm_feedback",
                headers=self._user_headers(user),
                params={
                    "user_id": f"eq.{user.user_id}",
                    "submission_id": f"eq.{submission_id}",
                    "order": "created_at.desc",
                    "select": "*",
                },
            )
            self._raise_for_supabase(resp)
            return [_row_to_llm_feedback(r) for r in resp.json()]

    async def get_llm_feedback(
        self, user: AuthenticatedUser, llm_feedback_id: UUID
    ) -> LlmFeedbackResponse:
        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/llm_feedback",
                headers=self._user_headers(user),
                params={
                    "id": f"eq.{llm_feedback_id}",
                    "user_id": f"eq.{user.user_id}",
                    "select": "*",
                },
            )
            self._raise_for_supabase(resp)
            rows = resp.json()
            if not rows:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="LLM feedback record not found.",
                )
            return _row_to_llm_feedback(rows[0])

    async def count_user_llm_calls_since(self, user: AuthenticatedUser, since: datetime) -> int:
        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/llm_feedback",
                headers=self._user_headers(user, {"Prefer": "count=exact"}),
                params={
                    "user_id": f"eq.{user.user_id}",
                    "created_at": f"gte.{since.astimezone(UTC).isoformat()}",
                    "status": "in.(succeeded,failed,timeout,validation_failed)",
                    "select": "id",
                    "limit": "1",
                },
            )
            self._raise_for_supabase(resp)
            content_range = resp.headers.get("content-range", "")
            if "/" in content_range:
                try:
                    return int(content_range.split("/")[-1])
                except ValueError:
                    pass
            return len(resp.json())

    async def find_cached_llm_feedback(
        self,
        user: AuthenticatedUser,
        *,
        analysis_id: UUID,
        code_sha256: str,
        prompt_version: str,
        llm_model_version: str,
    ) -> LlmFeedbackResponse | None:
        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/llm_feedback",
                headers=self._user_headers(user),
                params={
                    "user_id": f"eq.{user.user_id}",
                    "analysis_id": f"eq.{analysis_id}",
                    "code_sha256": f"eq.{code_sha256}",
                    "prompt_version": f"eq.{prompt_version}",
                    "llm_model_version": f"eq.{llm_model_version}",
                    "status": "eq.succeeded",
                    "order": "created_at.desc",
                    "limit": "1",
                    "select": "*",
                },
            )
            self._raise_for_supabase(resp)
            rows = resp.json()
            if not rows:
                return None
            return _row_to_llm_feedback(rows[0], cached=True)

    async def create_llm_feedback(
        self,
        user: AuthenticatedUser,
        *,
        submission_id: UUID,
        analysis_id: UUID,
        code_sha256: str,
        llm_provider: str,
        llm_model_version: str,
        prompt_version: str,
        status_value: str,
        feedback: LlmStructuredFeedback | None,
        error_code: str | None,
        input_tokens: int | None,
        output_tokens: int | None,
        latency_ms: int | None,
        payload_bytes: int,
        correlation_id: str | None,
    ) -> LlmFeedbackResponse:
        async with self._client() as client:
            resp = await client.post(
                f"{self._rest_url}/llm_feedback",
                headers=self._service_headers({"Prefer": "return=representation"}),
                json={
                    "user_id": str(user.user_id),
                    "submission_id": str(submission_id),
                    "analysis_id": str(analysis_id),
                    "code_sha256": code_sha256,
                    "llm_provider": llm_provider,
                    "llm_model_version": llm_model_version,
                    "prompt_version": prompt_version,
                    "status": status_value,
                    "feedback": feedback.model_dump(mode="json") if feedback else None,
                    "error_code": error_code,
                    "consent_confirmed": True,
                    "input_tokens": input_tokens,
                    "output_tokens": output_tokens,
                    "latency_ms": latency_ms,
                    "payload_bytes": payload_bytes,
                    "correlation_id": correlation_id,
                },
            )
            self._raise_for_supabase(resp)
            return _row_to_llm_feedback(resp.json()[0])

    async def get_existing_chunk_signatures(
        self,
        *,
        user: AuthenticatedUser | None,
        curated_mode: bool,
        embedding_model: str,
        embedding_version: str,
    ) -> set[tuple[str, str]]:
        params: dict[str, str] = {
            "select": "source_type,content_hash",
            "embedding_model": f"eq.{embedding_model}",
            "embedding_version": f"eq.{embedding_version}",
        }
        if curated_mode:
            params["user_id"] = "is.null"
            headers = self._service_headers()
        else:
            if user is None:
                return set()
            params["user_id"] = f"eq.{user.user_id}"
            headers = self._user_headers(user)
        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/knowledge_chunks",
                headers=headers,
                params=params,
            )
            self._raise_for_supabase(resp)
            return {(str(row["source_type"]), str(row["content_hash"])) for row in resp.json()}

    async def upsert_user_knowledge_chunks(
        self, user: AuthenticatedUser, chunks: list[dict[str, Any]]
    ) -> list[KnowledgeChunkResponse]:
        if not chunks:
            return []
        async with self._client() as client:
            resp = await client.post(
                f"{self._rest_url}/rpc/upsert_user_knowledge_chunks",
                headers=self._user_headers(user),
                json={"p_chunks": chunks},
            )
            self._raise_for_supabase(resp)
            rows = resp.json() if isinstance(resp.json(), list) else []
            return [_row_to_knowledge_chunk(row) for row in rows]

    async def upsert_curated_knowledge_chunks(
        self, chunks: list[dict[str, Any]]
    ) -> list[KnowledgeChunkResponse]:
        if not chunks:
            return []
        async with self._client() as client:
            resp = await client.post(
                f"{self._rest_url}/rpc/upsert_curated_knowledge_chunks",
                headers=self._service_headers(),
                json={"p_chunks": chunks},
            )
            self._raise_for_supabase(resp)
            rows = resp.json() if isinstance(resp.json(), list) else []
            return [_row_to_knowledge_chunk(row) for row in rows]

    async def list_knowledge_chunks(
        self,
        user: AuthenticatedUser,
        *,
        category: str | None = None,
        source_type: KnowledgeSourceType | None = None,
        limit: int = 20,
        offset: int = 0,
    ) -> tuple[list[KnowledgeChunkResponse], int]:
        params: dict[str, str] = {
            "select": (
                "id,user_id,source_type,source_id,category,title,content,content_hash,"
                "metadata,embedding_model,embedding_version,is_verified,created_at,updated_at"
            ),
            "order": "created_at.desc",
            "limit": str(limit),
            "offset": str(offset),
        }
        if category:
            params["category"] = f"eq.{category}"
        if source_type:
            params["source_type"] = f"eq.{source_type.value}"
        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/knowledge_chunks",
                headers=self._user_headers(user, {"Prefer": "count=exact"}),
                params=params,
            )
            self._raise_for_supabase(resp)
            items = [_row_to_knowledge_chunk(row) for row in resp.json()]
            total = len(items)
            content_range = resp.headers.get("content-range", "")
            if "/" in content_range:
                try:
                    total = int(content_range.split("/")[-1])
                except ValueError:
                    total = len(items)
            return items, total

    async def list_user_analysis_sources_for_indexing(
        self, user: AuthenticatedUser, *, submission_id: UUID | None = None
    ) -> list[dict[str, Any]]:
        params: dict[str, str] = {
            "select": ("*,submissions(outcome),problems(title,problem_concepts(concepts(key)))"),
            "user_id": f"eq.{user.user_id}",
            "order": "created_at.desc",
            "limit": "50",
        }
        if submission_id is not None:
            params["submission_id"] = f"eq.{submission_id}"
        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/submission_analyses",
                headers=self._user_headers(user),
                params=params,
            )
            self._raise_for_supabase(resp)
            out: list[dict[str, Any]] = []
            for row in resp.json():
                analysis = _row_to_analysis(row)
                sub_meta = row.get("submissions")
                if isinstance(sub_meta, dict) and sub_meta.get("outcome"):
                    analysis = analysis.model_copy(
                        update={"submission_outcome": sub_meta["outcome"]}
                    )
                prob_meta = row.get("problems")
                title = prob_meta.get("title") if isinstance(prob_meta, dict) else "Coding Problem"
                concept_keys: list[str] = []
                if isinstance(prob_meta, dict):
                    for pc in prob_meta.get("problem_concepts") or []:
                        c_obj = pc.get("concepts") if isinstance(pc, dict) else None
                        if isinstance(c_obj, dict) and c_obj.get("key"):
                            concept_keys.append(str(c_obj["key"]))
                out.append(
                    {
                        "analysis": analysis,
                        "problem_title": str(title or "Coding Problem"),
                        "concept_keys": concept_keys,
                    }
                )
            return out

    async def hybrid_search_knowledge_chunks(
        self,
        user: AuthenticatedUser,
        *,
        query_text: str = "",
        query_embedding: list[float] | None = None,
        category: str | None = None,
        source_types: list[KnowledgeSourceType] | None = None,
        embedding_model: str = "gemini-embedding-001",
        embedding_version: str = "emb-v1",
        match_count: int = 8,
        rrf_k: int = 60,
    ) -> list[HybridRetrievedChunk]:
        payload: dict[str, Any] = {
            "p_query_text": query_text,
            "p_query_embedding": (
                f"[{','.join(f'{v:.8f}' for v in query_embedding)}]"
                if query_embedding is not None
                else None
            ),
            "p_category": category,
            "p_source_types": [st.value for st in source_types] if source_types else None,
            "p_embedding_model": embedding_model,
            "p_embedding_version": embedding_version,
            "p_match_count": max(1, min(match_count, 20)),
            "p_rrf_k": max(1, min(rrf_k, 200)),
        }
        async with self._client() as client:
            resp = await client.post(
                f"{self._rest_url}/rpc/hybrid_search_knowledge_chunks",
                headers=self._user_headers(user),
                json=payload,
            )
            self._raise_for_supabase(resp)
            rows = resp.json() if isinstance(resp.json(), list) else []
            return [_row_to_hybrid_chunk(row) for row in rows]

    async def list_knowledge_chunks_by_ids(
        self, user: AuthenticatedUser, chunk_ids: list[UUID]
    ) -> list[KnowledgeChunkResponse]:
        if not chunk_ids:
            return []
        joined = ",".join(str(cid) for cid in chunk_ids)
        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/knowledge_chunks",
                headers=self._user_headers(user),
                params={
                    "select": (
                        "id,user_id,source_type,source_id,category,title,content,content_hash,"
                        "metadata,embedding_model,embedding_version,is_verified,created_at,updated_at"
                    ),
                    "id": f"in.({joined})",
                },
            )
            self._raise_for_supabase(resp)
            return [_row_to_knowledge_chunk(row) for row in resp.json()]

    async def get_or_create_mentor_session(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID,
        submission_id: UUID | None = None,
        start_new_session: bool = False,
    ) -> MentorSessionResponse:
        async with self._client() as client:
            resp = await client.post(
                f"{self._rest_url}/rpc/get_or_create_mentor_session",
                headers=self._service_headers(),
                json={
                    "p_user_id": str(user.user_id),
                    "p_problem_id": str(problem_id),
                    "p_submission_id": str(submission_id) if submission_id else None,
                    "p_start_new_session": start_new_session,
                },
            )
            if resp.status_code >= 400:
                pg_code = ""
                try:
                    err_body = resp.json()
                    if isinstance(err_body, dict):
                        pg_code = str(err_body.get("code") or "")
                except Exception:
                    pass
                if pg_code == "P0002":
                    raise HTTPException(
                        status_code=status.HTTP_404_NOT_FOUND,
                        detail="Submission not found for problem.",
                    )
            self._raise_for_supabase(resp)
            rows = resp.json()
            if not isinstance(rows, list) or not rows:
                raise HTTPException(
                    status_code=status.HTTP_502_BAD_GATEWAY,
                    detail="Mentor session creation returned empty response.",
                )
            return _row_to_mentor_session(rows[0])

    async def get_mentor_session(
        self, user: AuthenticatedUser, session_id: UUID
    ) -> MentorSessionResponse | None:
        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/mentor_sessions",
                headers=self._user_headers(user),
                params={
                    "select": "*",
                    "id": f"eq.{session_id}",
                    "user_id": f"eq.{user.user_id}",
                    "limit": "1",
                },
            )
            self._raise_for_supabase(resp)
            rows = resp.json()
            return _row_to_mentor_session(rows[0]) if rows else None

    async def list_mentor_sessions(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID | None = None,
        status_value: MentorSessionStatus | None = None,
        session_type: MentorSessionType | None = None,
        limit: int = 20,
        offset: int = 0,
    ) -> tuple[list[MentorSessionResponse], int]:
        params: dict[str, str] = {
            "select": "*",
            "user_id": f"eq.{user.user_id}",
            "order": "updated_at.desc,id.desc",
            "limit": str(max(1, min(limit, 100))),
            "offset": str(max(0, offset)),
        }
        if problem_id is not None:
            params["problem_id"] = f"eq.{problem_id}"
        if status_value is not None:
            params["status"] = f"eq.{status_value.value}"
        if session_type is not None:
            params["session_type"] = f"eq.{session_type.value}"
        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/mentor_sessions",
                headers=self._user_headers(user, {"Prefer": "count=exact"}),
                params=params,
            )
            self._raise_for_supabase(resp)
            items = [_row_to_mentor_session(r) for r in resp.json()]
            total = len(items)
            content_range = resp.headers.get("content-range", "")
            if "/" in content_range:
                try:
                    total = int(content_range.split("/")[-1])
                except ValueError:
                    total = len(items)
            return items, total

    async def create_chat_session(
        self,
        user: AuthenticatedUser,
        *,
        title: str,
        concept_key: str | None = None,
        problem_id: UUID | None = None,
    ) -> MentorSessionResponse:
        clean_title = title.strip()[:80] or "New conversation"
        payload: dict[str, Any] = {
            "user_id": str(user.user_id),
            "session_type": MentorSessionType.CHAT.value,
            "title": clean_title,
            "concept_key": concept_key,
            "problem_id": str(problem_id) if problem_id else None,
            "current_hint_level": 1,
            "status": MentorSessionStatus.ACTIVE.value,
        }
        async with self._client() as client:
            resp = await client.post(
                f"{self._rest_url}/mentor_sessions",
                headers=self._service_headers({"Prefer": "return=representation"}),
                json=payload,
            )
            self._raise_for_supabase(resp)
            rows = resp.json()
            return _row_to_mentor_session(rows[0])

    async def update_mentor_session_status(
        self,
        user: AuthenticatedUser,
        *,
        session_id: UUID,
        status_value: MentorSessionStatus | None = None,
        title: str | None = None,
    ) -> MentorSessionResponse | None:
        patch: dict[str, Any] = {}
        if status_value is not None:
            patch["status"] = status_value.value
        if title is not None:
            patch["title"] = title.strip()[:80]
        if not patch:
            return await self.get_mentor_session(user, session_id)
        async with self._client() as client:
            resp = await client.patch(
                f"{self._rest_url}/mentor_sessions",
                headers=self._service_headers({"Prefer": "return=representation"}),
                params={"id": f"eq.{session_id}", "user_id": f"eq.{user.user_id}"},
                json=patch,
            )
            self._raise_for_supabase(resp)
            rows = resp.json()
            return _row_to_mentor_session(rows[0]) if rows else None

    async def delete_mentor_session(self, user: AuthenticatedUser, *, session_id: UUID) -> bool:
        async with self._client() as client:
            resp = await client.delete(
                f"{self._rest_url}/mentor_sessions",
                headers=self._service_headers({"Prefer": "return=representation"}),
                params={"id": f"eq.{session_id}", "user_id": f"eq.{user.user_id}"},
            )
            self._raise_for_supabase(resp)
            return bool(resp.json())

    async def append_chat_turn(
        self,
        user: AuthenticatedUser,
        *,
        session_id: UUID,
        question_preview: str,
        response_payload: dict[str, Any],
        cited_chunk_ids: list[UUID],
        idempotency_key: UUID | None,
        model_version: str | None,
        prompt_version: str | None,
        latency_ms: int | None,
    ) -> MentorTurnResult:
        async with self._client() as client:
            resp = await client.post(
                f"{self._rest_url}/rpc/append_mentor_chat_turn",
                headers=self._service_headers(),
                json={
                    "p_user_id": str(user.user_id),
                    "p_session_id": str(session_id),
                    "p_question_preview": question_preview,
                    "p_response_payload": response_payload,
                    "p_cited_chunk_ids": [str(cid) for cid in cited_chunk_ids],
                    "p_idempotency_key": str(idempotency_key) if idempotency_key else None,
                    "p_model_version": model_version,
                    "p_prompt_version": prompt_version,
                    "p_latency_ms": latency_ms,
                },
            )
            if resp.status_code in {400, 404} and "not found" in resp.text.lower():
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Chat session not found.",
                )
            self._raise_for_supabase(resp)
            data = resp.json()
            return MentorTurnResult(
                session=_row_to_mentor_session(data["session"]),
                mentor_message=_row_to_mentor_message(data["mentor_message"]),
                idempotent_replay=bool(data.get("idempotent_replay", False)),
            )

    async def append_mentor_turn(
        self,
        user: AuthenticatedUser,
        *,
        session_id: UUID,
        expected_hint_level: int | None,
        advance_level: bool,
        question_preview: str | None,
        response_payload: dict[str, Any],
        cited_chunk_ids: list[UUID],
        idempotency_key: UUID | None,
        model_version: str | None,
        prompt_version: str | None,
        latency_ms: int | None,
    ) -> MentorTurnResult:
        async with self._client() as client:
            resp = await client.post(
                f"{self._rest_url}/rpc/append_mentor_turn",
                headers=self._service_headers(),
                json={
                    "p_user_id": str(user.user_id),
                    "p_session_id": str(session_id),
                    "p_expected_hint_level": expected_hint_level,
                    "p_advance_level": advance_level,
                    "p_question_preview": question_preview,
                    "p_response_payload": response_payload,
                    "p_cited_chunk_ids": [str(cid) for cid in cited_chunk_ids],
                    "p_idempotency_key": str(idempotency_key) if idempotency_key else None,
                    "p_model_version": model_version,
                    "p_prompt_version": prompt_version,
                    "p_latency_ms": latency_ms,
                },
            )
            if resp.status_code >= 400:
                msg = ""
                try:
                    body = resp.json()
                    if isinstance(body, dict):
                        msg = str(body.get("message") or "")
                except Exception:
                    pass
                if "not found" in msg.lower():
                    raise HTTPException(
                        status_code=status.HTTP_404_NOT_FOUND,
                        detail="Mentor session not found.",
                    )
                if "conflict" in msg.lower() or "not active" in msg.lower():
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail="Mentor session state changed or is no longer active.",
                    )
                self._raise_for_supabase(resp)
            data = resp.json()
            return MentorTurnResult(
                session=_row_to_mentor_session(data["session"]),
                mentor_message=_row_to_mentor_message(data["mentor_message"]),
                idempotent_replay=bool(data.get("idempotent_replay", False)),
            )

    async def list_mentor_messages(
        self, user: AuthenticatedUser, *, session_id: UUID
    ) -> list[MentorMessageResponse]:
        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/mentor_messages",
                headers=self._user_headers(user),
                params={
                    "select": "*",
                    "session_id": f"eq.{session_id}",
                    "user_id": f"eq.{user.user_id}",
                    "order": "created_at.asc",
                },
            )
            self._raise_for_supabase(resp)
            return [_row_to_mentor_message(r) for r in resp.json()]

    async def count_user_mentor_calls_since(self, user: AuthenticatedUser, since: datetime) -> int:
        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/mentor_messages",
                headers=self._user_headers(user, {"Prefer": "count=exact"}),
                params={
                    "user_id": f"eq.{user.user_id}",
                    "role": "eq.mentor",
                    "created_at": f"gte.{since.astimezone(UTC).isoformat()}",
                    "model_version": "neq.deterministic-fallback",
                    "select": "id",
                    "limit": "1",
                },
            )
            self._raise_for_supabase(resp)
            content_range = resp.headers.get("content-range", "")
            if "/" in content_range:
                try:
                    return int(content_range.split("/")[-1])
                except ValueError:
                    pass
            return len(resp.json())

    async def list_readiness_assessments(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID | None = None,
        limit: int = 20,
    ) -> list[ReadinessAssessmentRecord]:
        params: dict[str, str] = {
            "user_id": f"eq.{user.user_id}",
            "order": "created_at.desc",
            "limit": str(limit),
            "select": "*",
        }
        if problem_id is not None:
            params["problem_id"] = f"eq.{problem_id}"
        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/readiness_assessments",
                headers=self._user_headers(user),
                params=params,
            )
            self._raise_for_supabase(resp)
            return [_row_to_readiness_assessment(r) for r in resp.json()]

    async def create_readiness_assessment(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID | None,
        submission_id: UUID | None,
        assessment_scope: str,
        source_trigger: ReadinessSourceTrigger,
        rubric_version: str,
        dimension_scores: dict[str, dict[str, Any]],
        explanation_summary: dict[str, Any],
        strengths: list[str],
        gaps: list[str],
        recommended_actions: list[str],
        disclaimer: str,
    ) -> ReadinessAssessmentRecord:
        payload = {
            "user_id": str(user.user_id),
            "problem_id": str(problem_id) if problem_id else None,
            "submission_id": str(submission_id) if submission_id else None,
            "assessment_scope": assessment_scope,
            "source_trigger": source_trigger.value,
            "rubric_version": rubric_version,
            "dimension_scores": dimension_scores,
            "explanation_summary": explanation_summary,
            "strengths": strengths,
            "gaps": gaps,
            "recommended_actions": recommended_actions,
            "disclaimer": disclaimer,
        }
        async with self._client() as client:
            resp = await client.post(
                f"{self._rest_url}/readiness_assessments",
                headers=self._user_headers(user, {"Prefer": "return=representation"}),
                json=payload,
            )
            self._raise_for_supabase(resp)
            return _row_to_readiness_assessment(resp.json()[0])

    async def create_extension_pairing_code(
        self,
        user: AuthenticatedUser,
        *,
        code_id_hash: str,
        encrypted_session: str,
        iv: str,
        expires_at: datetime,
    ) -> ExtensionPairingCreateResponse:
        async with self._client() as client:
            resp = await client.post(
                f"{self._rest_url}/extension_pairing_codes",
                headers=self._user_headers(user, {"Prefer": "return=representation"}),
                json={
                    "user_id": str(user.user_id),
                    "code_id_hash": code_id_hash,
                    "encrypted_session": encrypted_session,
                    "iv": iv,
                    "expires_at": expires_at.astimezone(UTC).isoformat(),
                },
            )
            self._raise_for_supabase(resp)
            row = resp.json()[0]
            return ExtensionPairingCreateResponse(
                id=UUID(str(row["id"])),
                expires_at=_as_datetime(row["expires_at"]),
            )

    async def claim_extension_pairing_code(
        self, *, code_id_hash: str
    ) -> ExtensionPairingClaimResponse | None:
        if not is_configured(self._service_role_key):
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="One-time extension pairing requires SUPABASE_SERVICE_ROLE_KEY.",
            )
        async with self._client() as client:
            resp = await client.post(
                f"{self._rest_url}/rpc/claim_extension_pairing_code",
                headers=self._service_headers(),
                json={"p_code_id_hash": code_id_hash},
            )
            self._raise_for_supabase(resp)
            rows = resp.json()
            if not rows:
                return None
            row = rows[0]
            return ExtensionPairingClaimResponse(
                encrypted_session=str(row["encrypted_session"]),
                iv=str(row["iv"]),
                expires_at=_as_datetime(row["expires_at"]),
            )

    async def delete_user_account_data(
        self, user: AuthenticatedUser, *, mode: str
    ) -> AccountDeleteResponse:
        # Both deletion modes remove rows from server-owned locked tables via service_role.
        if not is_configured(self._service_role_key):
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Account deletion requires SUPABASE_SERVICE_ROLE_KEY on the server.",
            )

        deleted_tables: list[str] = []
        failed_steps: list[str] = []
        auth_deleted = False

        async with self._client(raw=True) as client:
            for table in _USER_OWNED_DELETE_ORDER:
                try:
                    resp = await client.delete(
                        f"{self._rest_url}/{table}",
                        headers=self._service_headers(),
                        params={"user_id": f"eq.{user.user_id}"},
                    )
                    if resp.status_code >= 400:
                        failed_steps.append(f"{table}:{resp.status_code}")
                    else:
                        deleted_tables.append(table)
                except httpx.HTTPError as exc:
                    failed_steps.append(f"{table}:{exc.__class__.__name__}")

            if mode == "full_account":
                try:
                    auth_resp = await client.delete(
                        f"{self._auth_admin_url}/users/{user.user_id}",
                        headers={
                            "apikey": self._service_role_key,
                            "Authorization": f"Bearer {self._service_role_key}",
                        },
                    )
                    if auth_resp.status_code in {200, 204, 404}:
                        auth_deleted = True
                    else:
                        failed_steps.append(f"auth_user_delete:{auth_resp.status_code}")
                except httpx.HTTPError as exc:
                    failed_steps.append(f"auth_user_delete:{exc.__class__.__name__}")

        limitations = _build_deletion_limitations(mode=mode, auth_deleted=auth_deleted)
        status_value = "partial_failure" if failed_steps else "completed"
        return AccountDeleteResponse(
            status=status_value,
            mode="full_account" if mode == "full_account" else "learning_data_only",
            deleted_tables=deleted_tables,
            failed_steps=failed_steps,
            auth_deleted=auth_deleted,
            limitations=limitations,
        )


def _build_concept_mastery_summaries(
    resolved_concepts: list[ConceptSummary],
    cm_rows: list[dict[str, Any]],
    mapped_counts: dict[str, int],
) -> list[ConceptMasterySummary]:
    cm_by_cid = {str(r["concept_id"]): r for r in cm_rows}
    summaries: list[ConceptMasterySummary] = []
    for concept in resolved_concepts:
        cid_str = str(concept.id)
        row = cm_by_cid.get(cid_str)
        ev_summary = (row.get("evidence_summary") or {}) if row else {}
        summaries.append(
            ConceptMasterySummary(
                concept_id=concept.id,
                concept_key=concept.key,
                concept_name=concept.name,
                description=concept.description,
                mastery_state=(
                    MasteryState(row["mastery_state"])
                    if row
                    else MasteryState.INSUFFICIENT_EVIDENCE
                ),
                confidence=(
                    float(row["confidence"]) if row and row.get("confidence") is not None else None
                ),
                evidence_count=int(row["evidence_count"]) if row else 0,
                verified_evidence_count=int(row["verified_evidence_count"]) if row else 0,
                unreflected_accepted_count=int(row["unreflected_accepted_count"]) if row else 0,
                distinct_problem_count=int(row["distinct_problem_count"]) if row else 0,
                last_assessed_at=row.get("last_assessed_at") if row else None,
                rule_version=row["rule_version"] if row else "mastery-0.1.0",
                evidence_summary=ev_summary,
                mapped_problem_count=mapped_counts.get(cid_str, 0),
                active_mistake_count=int(ev_summary.get("active_mistake_count", 0)),
            )
        )
    return summaries


def _row_to_knowledge_chunk(row: dict[str, Any]) -> KnowledgeChunkResponse:
    return KnowledgeChunkResponse(
        id=UUID(str(row["id"])),
        user_id=UUID(str(row["user_id"])) if row.get("user_id") else None,
        source_type=KnowledgeSourceType(row["source_type"]),
        source_id=row.get("source_id"),
        category=str(row["category"]),
        title=row.get("title"),
        content=str(row["content"]),
        content_hash=str(row["content_hash"]),
        metadata=row.get("metadata") if isinstance(row.get("metadata"), dict) else {},
        embedding_model=str(row["embedding_model"]),
        embedding_version=str(row["embedding_version"]),
        is_verified=bool(row.get("is_verified", False)),
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


def _row_to_hybrid_chunk(row: dict[str, Any]) -> HybridRetrievedChunk:
    return HybridRetrievedChunk(
        chunk_id=UUID(str(row["id"])),
        user_id=UUID(str(row["user_id"])) if row.get("user_id") else None,
        source_type=KnowledgeSourceType(row["source_type"]),
        source_id=row.get("source_id"),
        category=str(row["category"]),
        title=row.get("title"),
        content=str(row["content"]),
        metadata=row.get("metadata") if isinstance(row.get("metadata"), dict) else {},
        is_verified=bool(row.get("is_verified", False)),
        dense_rank=int(row["dense_rank"]) if row.get("dense_rank") is not None else None,
        sparse_rank=int(row["sparse_rank"]) if row.get("sparse_rank") is not None else None,
        rrf_score=float(row.get("rrf_score") or 0.0),
        rerank_score=float(row.get("rrf_score") or 0.0),
        updated_at=_as_datetime(row["updated_at"]),
    )


def _row_to_mentor_session(row: dict[str, Any]) -> MentorSessionResponse:
    raw_type = row.get("session_type") or MentorSessionType.HINT.value
    return MentorSessionResponse(
        id=UUID(str(row["id"])),
        user_id=UUID(str(row["user_id"])),
        problem_id=UUID(str(row["problem_id"])) if row.get("problem_id") else None,
        submission_id=UUID(str(row["submission_id"])) if row.get("submission_id") else None,
        session_type=MentorSessionType(raw_type),
        title=row.get("title"),
        concept_key=row.get("concept_key"),
        current_hint_level=int(row["current_hint_level"]),
        status=MentorSessionStatus(row["status"]),
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


def _row_to_mentor_message(row: dict[str, Any]) -> MentorMessageResponse:
    raw_cited = row.get("cited_chunk_ids") or []
    return MentorMessageResponse(
        id=UUID(str(row["id"])),
        session_id=UUID(str(row["session_id"])),
        user_id=UUID(str(row["user_id"])),
        role=MentorMessageRole(row["role"]),
        hint_level=int(row["hint_level"]) if row.get("hint_level") is not None else None,
        question_preview=row.get("question_preview"),
        response_payload=row.get("response_payload")
        if isinstance(row.get("response_payload"), dict)
        else {},
        cited_chunk_ids=[UUID(str(cid)) for cid in raw_cited],
        idempotency_key=UUID(str(row["idempotency_key"])) if row.get("idempotency_key") else None,
        model_version=row.get("model_version"),
        prompt_version=row.get("prompt_version"),
        latency_ms=int(row["latency_ms"]) if row.get("latency_ms") is not None else None,
        created_at=row["created_at"],
    )


def _row_to_readiness_assessment(row: dict[str, Any]) -> ReadinessAssessmentRecord:
    return ReadinessAssessmentRecord(
        id=UUID(str(row["id"])),
        user_id=UUID(str(row["user_id"])),
        problem_id=UUID(str(row["problem_id"])) if row.get("problem_id") else None,
        submission_id=UUID(str(row["submission_id"])) if row.get("submission_id") else None,
        assessment_scope=(
            "overall" if row["assessment_scope"] == "overall" else "problem_explanation"
        ),
        source_trigger=ReadinessSourceTrigger(row["source_trigger"]),
        rubric_version=str(row["rubric_version"]),
        dimension_scores=row.get("dimension_scores")
        if isinstance(row.get("dimension_scores"), dict)
        else {},
        explanation_summary=row.get("explanation_summary")
        if isinstance(row.get("explanation_summary"), dict)
        else {},
        strengths=[str(x) for x in (row.get("strengths") or [])],
        gaps=[str(x) for x in (row.get("gaps") or [])],
        recommended_actions=[str(x) for x in (row.get("recommended_actions") or [])],
        disclaimer=str(row["disclaimer"]),
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


_USER_OWNED_DELETE_ORDER: tuple[str, ...] = (
    "extension_pairing_codes",
    "readiness_assessments",
    "mentor_messages",
    "mentor_sessions",
    "knowledge_chunks",
    "llm_feedback",
    "recommendation_outcomes",
    "recommendations",
    "concept_mastery_history",
    "concept_mastery",
    "mastery_evidence_events",
    "feedback_labels",
    "detected_mistakes",
    "submission_analyses",
    "practice_events",
    "submissions",
    "user_problem_status",
    "sync_state",
    "profiles",
)


def _build_deletion_limitations(*, mode: str, auth_deleted: bool) -> list[str]:
    notes = [
        "External submissions hosted on LeetCode remain on LeetCode and are not modified.",
        "Trackwise never stores raw source code; historical transient Gemini calls (if triggered) "
        "remain subject to Google Gemini API retention terms.",
    ]
    if mode == "learning_data_only":
        notes.append(
            "Authentication credentials remain active; signing in starts with a clean history."
        )
    elif not auth_deleted:
        notes.append(
            "Application records were processed, but deleting your auth identity encountered an "
            "external provider error and should be retried."
        )
    return notes


def _as_datetime(value: datetime | str) -> datetime:
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=UTC)
    parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=UTC)


def _row_to_recommendation(row: dict[str, Any]) -> RecommendationResponse:
    p_meta = row.get("problems") if isinstance(row.get("problems"), dict) else {}
    c_meta = row.get("concepts") if isinstance(row.get("concepts"), dict) else {}
    raw_diff = p_meta.get("difficulty") if p_meta else row.get("problem_difficulty")
    return RecommendationResponse(
        id=UUID(str(row["id"])),
        user_id=UUID(str(row["user_id"])),
        problem_id=UUID(str(row["problem_id"])) if row.get("problem_id") else None,
        problem_slug=p_meta.get("slug") if p_meta else row.get("problem_slug"),
        problem_title=p_meta.get("title") if p_meta else row.get("problem_title"),
        problem_difficulty=Difficulty(raw_diff) if raw_diff else None,
        external_url=p_meta.get("external_url") if p_meta else row.get("external_url"),
        concept_id=UUID(str(row["concept_id"])) if row.get("concept_id") else None,
        concept_key=c_meta.get("key") if c_meta else row.get("concept_key"),
        concept_name=c_meta.get("name") if c_meta else row.get("concept_name"),
        action_type=ActionType(row["action_type"]),
        status=RecommendationStatus(row["status"]),
        priority_tier=int(row["priority_tier"]),
        priority_score=float(row["priority_score"]),
        reason=row["reason"],
        evidence_refs=[str(x) for x in (row.get("evidence_refs") or [])],
        algorithm_due_at=row.get("algorithm_due_at"),
        scheduled_for_date=row["scheduled_for_date"],
        manual_pulled=bool(row.get("manual_pulled", False)),
        is_exploratory=bool(row.get("is_exploratory", False)),
        started_at=row.get("started_at"),
        completed_at=row.get("completed_at"),
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


def _row_to_llm_feedback(row: dict[str, Any], *, cached: bool = False) -> LlmFeedbackResponse:
    raw_fb = row.get("feedback")
    structured = LlmStructuredFeedback(**raw_fb) if isinstance(raw_fb, dict) else None
    return LlmFeedbackResponse(
        id=UUID(str(row["id"])),
        user_id=UUID(str(row["user_id"])),
        submission_id=UUID(str(row["submission_id"])),
        analysis_id=UUID(str(row["analysis_id"])),
        code_sha256=str(row["code_sha256"]),
        llm_provider=str(row["llm_provider"]),
        llm_model_version=str(row["llm_model_version"]),
        prompt_version=str(row["prompt_version"]),
        status=row["status"],
        feedback=structured,
        error_code=row.get("error_code"),
        consent_confirmed=bool(row.get("consent_confirmed", True)),
        input_tokens=row.get("input_tokens"),
        output_tokens=row.get("output_tokens"),
        latency_ms=row.get("latency_ms"),
        payload_bytes=row.get("payload_bytes"),
        correlation_id=row.get("correlation_id"),
        created_at=row["created_at"],
        cached=cached,
    )


def _row_to_analysis(row: dict[str, Any]) -> SubmissionAnalysisResponse:
    return SubmissionAnalysisResponse(
        id=UUID(str(row["id"])),
        user_id=UUID(str(row["user_id"])),
        submission_id=UUID(str(row["submission_id"])),
        problem_id=UUID(str(row["problem_id"])),
        language=str(row["language"]),
        analyser_version=str(row["analyser_version"]),
        rule_set_version=str(row["rule_set_version"]),
        code_sha256=str(row["code_sha256"]),
        code_bytes=int(row["code_bytes"]),
        line_count=int(row["line_count"]),
        parse_status=row["parse_status"],
        parse_errors=row.get("parse_errors") or [],
        features=row.get("features") or {},
        findings=row.get("findings") or [],
        limitations=row.get("limitations") or [],
        confidence=float(row["confidence"]),
        created_at=row["created_at"],
    )


def _row_to_detected_mistake(row: dict[str, Any]) -> DetectedMistakeResponse:
    pattern = row.get("mistake_patterns")
    pattern_meta = pattern if isinstance(pattern, dict) else {}
    return DetectedMistakeResponse(
        id=UUID(str(row["id"])),
        user_id=UUID(str(row["user_id"])),
        pattern_code=str(row["pattern_code"]),
        pattern_label=pattern_meta.get("label") or row.get("pattern_label"),
        pattern_category=pattern_meta.get("category") or row.get("pattern_category"),
        pattern_description=pattern_meta.get("description") or row.get("pattern_description"),
        status=row["status"],
        occurrence_count=int(row["occurrence_count"]),
        distinct_submission_count=int(row["distinct_submission_count"]),
        consecutive_clean_count=int(row["consecutive_clean_count"]),
        first_submission_id=UUID(str(row["first_submission_id"])),
        latest_submission_id=UUID(str(row["latest_submission_id"])),
        latest_analysis_id=UUID(str(row["latest_analysis_id"])),
        evidence_entries=row.get("evidence_entries") or [],
        transition_history=row.get("transition_history") or [],
        confidence=float(row["confidence"]),
        first_detected_at=row["first_detected_at"],
        last_detected_at=row["last_detected_at"],
        updated_at=row["updated_at"],
    )


def _detected_to_snapshot(item: DetectedMistakeResponse) -> MistakeStateSnapshot:
    return MistakeStateSnapshot(
        pattern_code=item.pattern_code,
        status=item.status,
        occurrence_count=item.occurrence_count,
        distinct_submission_count=item.distinct_submission_count,
        consecutive_clean_count=item.consecutive_clean_count,
        first_submission_id=item.first_submission_id,
        latest_submission_id=item.latest_submission_id,
        latest_analysis_id=item.latest_analysis_id,
        evidence_entries=item.evidence_entries,
        transition_history=item.transition_history,
        confidence=item.confidence,
        first_detected_at=item.first_detected_at,
        last_detected_at=item.last_detected_at,
    )


def _snapshot_to_row(user_id: UUID, snap: MistakeStateSnapshot) -> dict[str, Any]:
    return {
        "user_id": str(user_id),
        "pattern_code": snap.pattern_code,
        "status": snap.status,
        "occurrence_count": snap.occurrence_count,
        "distinct_submission_count": snap.distinct_submission_count,
        "consecutive_clean_count": snap.consecutive_clean_count,
        "first_submission_id": str(snap.first_submission_id),
        "latest_submission_id": str(snap.latest_submission_id),
        "latest_analysis_id": str(snap.latest_analysis_id),
        "evidence_entries": snap.evidence_entries,
        "transition_history": snap.transition_history,
        "confidence": snap.confidence,
        "first_detected_at": snap.first_detected_at.astimezone(UTC).isoformat(),
        "last_detected_at": snap.last_detected_at.astimezone(UTC).isoformat(),
    }


def _derive_problem_status(
    *, current_status: ProblemStatus, outcome: SubmissionOutcome
) -> ProblemStatus:
    """Separate Accepted from Mastered: Accepted sets Solved, never Mastered."""
    if current_status == ProblemStatus.MASTERED:
        return ProblemStatus.MASTERED
    if outcome == SubmissionOutcome.ACCEPTED:
        return ProblemStatus.SOLVED
    if current_status == ProblemStatus.SOLVED:
        return ProblemStatus.SOLVED
    return ProblemStatus.ATTEMPTED
