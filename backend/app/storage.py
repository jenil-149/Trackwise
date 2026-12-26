"""Storage layer: Supabase PostgREST adapter (RLS-enforced) and InMemoryStore for tests."""

import asyncio
import logging
import math
import re
import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from typing import Any, Protocol
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx
from fastapi import HTTPException, status

from app.analysis.recurrence import MistakeStateSnapshot
from app.analysis.types import AnalysisArtifact, FeedbackTargetType
from app.auth import AuthenticatedUser
from app.config import Settings, is_configured
from app.schemas import (
    AccountDeleteResponse,
    AccountExportResponse,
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
    PreferredLanguage,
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
    async def export_user_learning_history(
        self, user: AuthenticatedUser
    ) -> AccountExportResponse: ...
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
                detail="Server catalog upsert requires SUPABASE_SERVICE_ROLE_KEY.",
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
                params={"slug": f"eq.{problem_slug}", "select": summary_select},
            )
            self._raise_for_supabase(resp)
            rows = resp.json()
            if rows:
                row = rows[0]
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

            # Upsert canonical problem record via server service role if unknown slug imported
            clean_title = title or problem_slug.replace("-", " ").title()
            external_url = (
                f"https://leetcode.com/problems/{problem_slug}/"
                if provider in {"leetcode", "leetcode_public", "leetcode_extension"}
                else None
            )
            upsert_resp = await client.post(
                f"{self._rest_url}/problems",
                headers=self._service_headers(
                    {"Prefer": "return=representation,resolution=merge-duplicates"}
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
            row = upsert_resp.json()[0]
            return ProblemSummary(**row, concepts=[], user_status=ProblemStatus.NEW)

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
                    if slug not in resolved:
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
                        {"Prefer": "return=representation,resolution=merge-duplicates"}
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
                headers=self._user_headers(user),
                json={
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
                headers=self._user_headers(user),
                json={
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
            resp = await client.post(
                f"{self._rest_url}/rpc/rpc_transition_recommendation",
                headers=self._user_headers(user),
                json={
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
                headers=self._user_headers(user, {"Prefer": "return=representation"}),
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
                headers=self._user_headers(user),
                json={
                    "p_problem_id": str(problem_id),
                    "p_submission_id": str(submission_id) if submission_id else None,
                    "p_start_new_session": start_new_session,
                },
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
                headers=self._user_headers(user, {"Prefer": "return=representation"}),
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
                headers=self._user_headers(user, {"Prefer": "return=representation"}),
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
                headers=self._user_headers(user, {"Prefer": "return=representation"}),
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
                headers=self._user_headers(user),
                json={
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
                headers=self._user_headers(user),
                json={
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

    async def export_user_learning_history(self, user: AuthenticatedUser) -> AccountExportResponse:
        sem = asyncio.Semaphore(6)

        async def _bounded(coro: Any) -> Any:
            async with sem:
                return await coro

        async with self._client() as client:
            (
                profile,
                mistakes,
                export_concepts,
                export_cm_rows,
                export_mapped_counts,
                recommendations,
                sync_states,
                submission_rows,
                practice_rows,
                session_rows,
                readiness_rows,
                prob_status_rows,
                analysis_rows,
                history_rows,
                outcome_rows,
                mentor_msg_rows,
                feedback_rows,
            ) = await asyncio.gather(
                _bounded(self.get_or_create_profile(user)),
                _bounded(self.list_detected_mistakes(user)),
                _bounded(self.list_concepts(user)),
                _bounded(
                    self._fetch_all_user_rows(
                        client,
                        user=user,
                        table="concept_mastery",
                        select="*",
                        params={"user_id": f"eq.{user.user_id}"},
                    )
                ),
                _bounded(self._get_problem_concept_counts(client, user)),
                _bounded(self.list_recommendations(user)),
                _bounded(self.list_sync_states(user)),
                _bounded(
                    self._fetch_all_user_rows(
                        client,
                        user=user,
                        table="submissions",
                        select="*",
                        params={"user_id": f"eq.{user.user_id}"},
                        order="submitted_at.desc",
                    )
                ),
                _bounded(
                    self._fetch_all_user_rows(
                        client,
                        user=user,
                        table="practice_events",
                        select="*",
                        params={"user_id": f"eq.{user.user_id}"},
                        order="created_at.desc",
                    )
                ),
                _bounded(
                    self._fetch_all_user_rows(
                        client,
                        user=user,
                        table="mentor_sessions",
                        select="*",
                        params={"user_id": f"eq.{user.user_id}"},
                        order="updated_at.desc,id.desc",
                    )
                ),
                _bounded(
                    self._fetch_all_user_rows(
                        client,
                        user=user,
                        table="readiness_assessments",
                        select="*",
                        params={"user_id": f"eq.{user.user_id}"},
                        order="created_at.desc",
                    )
                ),
                _bounded(
                    self._fetch_all_user_rows(
                        client,
                        user=user,
                        table="user_problem_status",
                        select="*",
                        params={"user_id": f"eq.{user.user_id}"},
                    )
                ),
                _bounded(
                    self._fetch_all_user_rows(
                        client,
                        user=user,
                        table="submission_analyses",
                        select="*",
                        params={"user_id": f"eq.{user.user_id}"},
                        order="created_at.desc",
                    )
                ),
                _bounded(
                    self._fetch_all_user_rows(
                        client,
                        user=user,
                        table="concept_mastery_history",
                        select="*",
                        params={"user_id": f"eq.{user.user_id}"},
                        order="recorded_at.desc",
                    )
                ),
                _bounded(
                    self._fetch_all_user_rows(
                        client,
                        user=user,
                        table="recommendation_outcomes",
                        select="*",
                        params={"user_id": f"eq.{user.user_id}"},
                        order="recorded_at.desc",
                    )
                ),
                _bounded(
                    self._fetch_all_user_rows(
                        client,
                        user=user,
                        table="mentor_messages",
                        select="*",
                        params={"user_id": f"eq.{user.user_id}"},
                        order="created_at.asc",
                    )
                ),
                _bounded(
                    self._fetch_all_user_rows(
                        client,
                        user=user,
                        table="feedback_labels",
                        select="*",
                        params={"user_id": f"eq.{user.user_id}"},
                        order="created_at.desc",
                    )
                ),
            )

        concept_mastery = _build_concept_mastery_summaries(
            export_concepts, export_cm_rows, export_mapped_counts
        )
        return AccountExportResponse(
            exported_at=datetime.now(UTC),
            user_id=user.user_id,
            profile=profile,
            problem_statuses=prob_status_rows,
            submissions=[SubmissionResponse(**r) for r in submission_rows],
            submission_analyses=[_row_to_analysis(r) for r in analysis_rows],
            detected_mistakes=mistakes,
            practice_events=[PracticeEventResponse(**r) for r in practice_rows],
            concept_mastery=concept_mastery,
            concept_mastery_history=[
                ConceptMasteryHistoryEntry(
                    id=UUID(str(r["id"])),
                    previous_state=MasteryState(r["previous_state"])
                    if r.get("previous_state")
                    else None,
                    new_state=MasteryState(r["new_state"]),
                    reason=str(r["reason"]),
                    evidence_refs=[str(x) for x in (r.get("evidence_refs") or [])],
                    rule_version=str(r["rule_version"]),
                    trigger_source_type=r.get("trigger_source_type"),
                    trigger_source_id=UUID(str(r["trigger_source_id"]))
                    if r.get("trigger_source_id")
                    else None,
                    recorded_at=r["recorded_at"],
                )
                for r in history_rows
            ],
            recommendations=recommendations,
            recommendation_outcomes=outcome_rows,
            mentor_sessions=[_row_to_mentor_session(r) for r in session_rows],
            mentor_messages=[_row_to_mentor_message(r) for r in mentor_msg_rows],
            readiness_assessments=[_row_to_readiness_assessment(r) for r in readiness_rows],
            feedback_labels=[FeedbackResponse(**r) for r in feedback_rows],
            sync_states=sync_states,
        )

    async def delete_user_account_data(
        self, user: AuthenticatedUser, *, mode: str
    ) -> AccountDeleteResponse:
        if mode == "full_account" and not is_configured(self._service_role_key):
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=(
                    "Full account deletion requires SUPABASE_SERVICE_ROLE_KEY on the server. "
                    "Use learning_data_only mode to clear your learning history."
                ),
            )

        deleted_tables: list[str] = []
        failed_steps: list[str] = []
        auth_deleted = False

        async with self._client(raw=True) as client:
            for table in _USER_OWNED_DELETE_ORDER:
                try:
                    resp = await client.delete(
                        f"{self._rest_url}/{table}",
                        headers=self._user_headers(user),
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


_STOPWORDS = frozenset(
    {
        "a",
        "an",
        "and",
        "are",
        "as",
        "at",
        "be",
        "by",
        "do",
        "for",
        "from",
        "how",
        "if",
        "in",
        "into",
        "is",
        "it",
        "my",
        "of",
        "on",
        "or",
        "so",
        "that",
        "the",
        "this",
        "to",
        "was",
        "we",
        "were",
        "what",
        "why",
        "with",
    }
)


def _english_tokens(text: str) -> set[str]:
    return {
        tok
        for tok in re.findall(r"[a-z0-9_]+", text.lower())
        if len(tok) >= 2 and tok not in _STOPWORDS
    }


def _cosine_similarity(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b, strict=True))
    norm_a = math.sqrt(sum(x * x for x in a))
    norm_b = math.sqrt(sum(y * y for y in b))
    if norm_a == 0.0 or norm_b == 0.0:
        return 0.0
    return dot / (norm_a * norm_b)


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


@dataclass
class InMemoryStore:
    """Deterministic in-memory store for isolated unit and API contract tests."""

    profiles: dict[UUID, ProfileResponse] = field(default_factory=dict)
    concepts: dict[str, ConceptSummary] = field(default_factory=dict)
    problems: dict[UUID, ProblemDetail] = field(default_factory=dict)
    user_problem_status: dict[tuple[UUID, UUID], dict[str, Any]] = field(default_factory=dict)
    submissions: list[SubmissionResponse] = field(default_factory=list)
    practice_events: list[PracticeEventResponse] = field(default_factory=list)
    sync_states: dict[tuple[UUID, str], dict[str, Any]] = field(default_factory=dict)
    analyses: list[SubmissionAnalysisResponse] = field(default_factory=list)
    detected_mistakes: dict[tuple[UUID, str], DetectedMistakeResponse] = field(default_factory=dict)
    feedback_labels: dict[tuple[UUID, str, UUID, str], FeedbackResponse] = field(
        default_factory=dict
    )
    topic_tag_mappings: list[TopicTagMappingRow] = field(default_factory=list)
    mastery_evidence: dict[tuple[UUID, str, UUID, UUID | None], MasteryEvidenceItem] = field(
        default_factory=dict
    )
    concept_mastery: dict[tuple[UUID, UUID], ConceptMasterySummary] = field(default_factory=dict)
    concept_mastery_history: list[tuple[UUID, UUID, ConceptMasteryHistoryEntry]] = field(
        default_factory=list
    )
    recommendations: dict[UUID, dict[str, Any]] = field(default_factory=dict)
    recommendation_outcomes: dict[UUID, dict[str, Any]] = field(default_factory=dict)
    llm_feedback: list[LlmFeedbackResponse] = field(default_factory=list)
    knowledge_chunks: dict[tuple[UUID | None, str, str], dict[str, Any]] = field(
        default_factory=dict
    )
    mentor_sessions: dict[UUID, MentorSessionResponse] = field(default_factory=dict)
    mentor_messages: list[MentorMessageResponse] = field(default_factory=list)
    readiness_assessments: list[ReadinessAssessmentRecord] = field(default_factory=list)
    extension_pairing_codes: dict[str, dict[str, Any]] = field(default_factory=dict)
    simulate_delete_failures: set[str] = field(default_factory=set)
    simulate_auth_delete_failure: bool = False

    def __post_init__(self) -> None:
        if not self.problems:
            c1 = ConceptSummary(id=uuid4(), key="arrays_hashing", name="Arrays & Hashing")
            c2 = ConceptSummary(id=uuid4(), key="sliding_window", name="Sliding Window")
            self.concepts[c1.key] = c1
            self.concepts[c2.key] = c2
            p1_id = UUID("00000000-0000-0000-0000-000000000101")
            p2_id = UUID("00000000-0000-0000-0000-000000000102")
            self.problems[p1_id] = ProblemDetail(
                id=p1_id,
                provider="leetcode",
                external_id="1",
                slug="two-sum",
                title="Two Sum",
                difficulty=Difficulty.EASY,
                external_url="https://leetcode.com/problems/two-sum/",
                concepts=[c1],
            )
            self.problems[p2_id] = ProblemDetail(
                id=p2_id,
                provider="leetcode",
                external_id="3",
                slug="longest-substring-without-repeating-characters",
                title="Longest Substring Without Repeating Characters",
                difficulty=Difficulty.MEDIUM,
                external_url="https://leetcode.com/problems/longest-substring-without-repeating-characters/",
                concepts=[c2],
            )
        if not self.topic_tag_mappings:
            default_tag_pairs = [
                ("array", "Array", "arrays_hashing", 200),
                ("hash-table", "Hash Table", "arrays_hashing", 90),
                ("prefix-sum", "Prefix Sum", "arrays_hashing", 95),
                ("sliding-window", "Sliding Window", "sliding_window", 60),
                ("two-pointers", "Two Pointers", "two_pointers", 70),
                ("binary-search", "Binary Search", "binary_search", 60),
                ("dynamic-programming", "Dynamic Programming", "dynamic_programming", 55),
                ("math", "Math", None, 999),
                ("string", "String", None, 999),
            ]
            for slug, name, key, prio in default_tag_pairs:
                concept = self.concepts.get(key) if key else None
                self.topic_tag_mappings.append(
                    TopicTagMappingRow(
                        provider="leetcode",
                        tag_slug=slug,
                        tag_name=name,
                        concept_id=concept.id if concept else None,
                        concept_key=concept.key if concept else None,
                        priority=prio,
                        is_active=True,
                    )
                )

    async def get_or_create_profile(self, user: AuthenticatedUser) -> ProfileResponse:
        if user.user_id not in self.profiles:
            now = datetime.now(UTC)
            self.profiles[user.user_id] = ProfileResponse(
                user_id=user.user_id,
                display_name=None,
                timezone="UTC",
                daily_workload_limit=3,
                preferred_language=PreferredLanguage.CPP,
                created_at=now,
                updated_at=now,
            )
        return self.profiles[user.user_id]

    async def update_profile(
        self, user: AuthenticatedUser, patch: ProfileUpdate
    ) -> ProfileResponse:
        current = await self.get_or_create_profile(user)
        updated = current.model_copy(
            update={**patch.model_dump(exclude_none=True), "updated_at": datetime.now(UTC)}
        )
        self.profiles[user.user_id] = updated
        return updated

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
        filtered: list[ProblemSummary] = []
        q_lower = query.lower().strip() if query else None
        slug_lower = slug.lower().strip() if slug else None
        for prob in self.problems.values():
            if difficulty and prob.difficulty != difficulty:
                continue
            if concept_key and all(c.key != concept_key for c in prob.concepts):
                continue
            if slug_lower and prob.slug.lower() != slug_lower:
                continue
            if q_lower and q_lower not in prob.title.lower() and q_lower not in prob.slug.lower():
                continue
            st = self.user_problem_status.get((user.user_id, prob.id), {})
            resolved_status = ProblemStatus(st["status"]) if st else ProblemStatus.NEW
            if status_filter is not None and resolved_status != status_filter:
                continue
            filtered.append(
                ProblemSummary(
                    id=prob.id,
                    provider=prob.provider,
                    external_id=prob.external_id,
                    slug=prob.slug,
                    title=prob.title,
                    difficulty=prob.difficulty,
                    external_url=prob.external_url,
                    concepts=prob.concepts,
                    user_status=resolved_status,
                )
            )
        filtered.sort(key=lambda item: item.title)
        return filtered[offset : offset + limit], len(filtered)

    async def get_problem(self, user: AuthenticatedUser, problem_id: UUID) -> ProblemDetail:
        prob = self.problems.get(problem_id)
        if not prob:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Problem not found.")
        st = self.user_problem_status.get((user.user_id, problem_id), {})
        return prob.model_copy(
            update={
                "user_status": ProblemStatus(st["status"]) if st else ProblemStatus.NEW,
                "first_attempted_at": st.get("first_attempted_at"),
                "last_attempted_at": st.get("last_attempted_at"),
                "mastered_at": st.get("mastered_at"),
            }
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
        for prob in self.problems.values():
            if prob.slug == problem_slug:
                return ProblemSummary(**prob.model_dump())
        new_id = uuid4()
        new_prob = ProblemDetail(
            id=new_id,
            provider=provider,
            external_id=problem_slug,
            slug=problem_slug,
            title=title or problem_slug.replace("-", " ").title(),
            difficulty=difficulty,
            external_url=f"https://leetcode.com/problems/{problem_slug}/"
            if provider == "leetcode"
            else None,
        )
        self.problems[new_id] = new_prob
        return ProblemSummary(**new_prob.model_dump())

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
        if external_submission_id:
            for existing in self.submissions:
                if (
                    existing.user_id == user.user_id
                    and existing.provider == provider
                    and existing.external_submission_id == external_submission_id
                ):
                    return existing.model_copy(update={"deduplicated": True})

        created = SubmissionResponse(
            id=uuid4(),
            user_id=user.user_id,
            problem_id=problem_id,
            provider=provider,
            external_submission_id=external_submission_id,
            language=language,
            outcome=outcome,
            submitted_at=submitted_at.astimezone(UTC),
            ingestion_status=ingestion_status,
            metadata=metadata,
            created_at=datetime.now(UTC),
            deduplicated=False,
        )
        self.submissions.append(created)
        return created

    async def list_submissions(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID | None,
        limit: int,
        offset: int,
    ) -> tuple[list[SubmissionResponse], int]:
        rows = [
            s
            for s in self.submissions
            if s.user_id == user.user_id and (problem_id is None or s.problem_id == problem_id)
        ]
        rows.sort(key=lambda s: s.submitted_at, reverse=True)
        return rows[offset : offset + limit], len(rows)

    async def update_problem_status_from_submission(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID,
        outcome: SubmissionOutcome,
        submitted_at: datetime,
    ) -> None:
        key = (user.user_id, problem_id)
        existing = self.user_problem_status.get(key)
        current_status = ProblemStatus(existing["status"]) if existing else ProblemStatus.NEW
        next_status = _derive_problem_status(current_status=current_status, outcome=outcome)
        self.user_problem_status[key] = {
            "status": next_status.value,
            "first_attempted_at": existing["first_attempted_at"] if existing else submitted_at,
            "last_attempted_at": submitted_at,
            "mastered_at": existing.get("mastered_at") if existing else None,
        }

    async def bulk_resolve_or_create_problems(
        self,
        user: AuthenticatedUser,
        *,
        specs: list[dict[str, Any]],
    ) -> dict[str, ProblemSummary]:
        resolved: dict[str, ProblemSummary] = {}
        for spec in specs:
            slug = str(spec["problem_slug"]).strip().lower()
            if not slug or slug in resolved:
                continue
            resolved[slug] = await self.resolve_or_create_problem(
                user,
                problem_id=None,
                problem_slug=slug,
                title=spec.get("title"),
                difficulty=spec["difficulty"],
                provider=str(spec["provider"]),
            )
        return resolved

    async def bulk_insert_submissions_idempotent(
        self,
        user: AuthenticatedUser,
        *,
        rows: list[dict[str, Any]],
    ) -> list[SubmissionResponse]:
        results: list[SubmissionResponse] = []
        for row in rows:
            results.append(
                await self.insert_submission_idempotent(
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
            )
        return results

    async def bulk_update_problem_statuses(
        self,
        user: AuthenticatedUser,
        *,
        updates: list[tuple[UUID, SubmissionOutcome, datetime]],
    ) -> None:
        grouped: dict[UUID, list[tuple[SubmissionOutcome, datetime]]] = {}
        for problem_id, outcome, submitted_at in updates:
            grouped.setdefault(problem_id, []).append((outcome, submitted_at))
        for problem_id, items in grouped.items():
            items.sort(key=lambda pair: pair[1])
            for outcome, submitted_at in items:
                await self.update_problem_status_from_submission(
                    user,
                    problem_id=problem_id,
                    outcome=outcome,
                    submitted_at=submitted_at,
                )

    async def create_practice_event(
        self, user: AuthenticatedUser, payload: PracticeEventCreate
    ) -> PracticeEventResponse:
        if payload.problem_id not in self.problems:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Problem not found.")
        if payload.submission_id is not None:
            matched_sub = next(
                (
                    s
                    for s in self.submissions
                    if s.id == payload.submission_id and s.user_id == user.user_id
                ),
                None,
            )
            if matched_sub is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND, detail="Submission not found."
                )
            if matched_sub.problem_id != payload.problem_id:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Submission does not belong to the specified problem.",
                )
        event = PracticeEventResponse(
            id=uuid4(),
            user_id=user.user_id,
            **payload.model_dump(),
            created_at=datetime.now(UTC),
        )
        self.practice_events.append(event)
        return event

    async def list_practice_events(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID | None,
        limit: int,
        offset: int,
    ) -> tuple[list[PracticeEventResponse], int]:
        rows = [
            e
            for e in self.practice_events
            if e.user_id == user.user_id and (problem_id is None or e.problem_id == problem_id)
        ]
        rows.sort(key=lambda e: e.created_at, reverse=True)
        return rows[offset : offset + limit], len(rows)

    async def get_sync_state(self, user: AuthenticatedUser, provider: str) -> dict[str, Any] | None:
        return self.sync_states.get((user.user_id, provider))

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
        state = {
            "user_id": str(user.user_id),
            "provider": provider,
            "cursor": cursor,
            "status": status_value,
            "last_error": last_error,
            "last_synced_at": last_synced_at,
        }
        self.sync_states[(user.user_id, provider)] = state
        return state

    async def list_concepts(self, user: AuthenticatedUser) -> list[ConceptSummary]:
        items = list(self.concepts.values())
        items.sort(key=lambda item: item.name)
        return items

    async def list_sync_states(self, user: AuthenticatedUser) -> list[SyncStateResponse]:
        items: list[SyncStateResponse] = []
        for (uid, _provider), raw in self.sync_states.items():
            if uid != user.user_id:
                continue
            items.append(
                SyncStateResponse(
                    provider=str(raw["provider"]),
                    cursor=raw.get("cursor"),
                    status=str(raw["status"]),
                    last_error=raw.get("last_error"),
                    last_synced_at=raw.get("last_synced_at"),
                )
            )
        return items

    async def get_submission(
        self, user: AuthenticatedUser, submission_id: UUID
    ) -> SubmissionResponse:
        for sub in self.submissions:
            if sub.id == submission_id and sub.user_id == user.user_id:
                return sub
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Submission not found.")

    async def mark_submission_analysed(self, user: AuthenticatedUser, submission_id: UUID) -> None:
        for idx, sub in enumerate(self.submissions):
            if sub.id == submission_id and sub.user_id == user.user_id:
                self.submissions[idx] = sub.model_copy(update={"ingestion_status": "analysed"})
                return

    async def create_submission_analysis(
        self,
        user: AuthenticatedUser,
        *,
        analysis_id: UUID,
        submission: SubmissionResponse,
        artifact: AnalysisArtifact,
    ) -> SubmissionAnalysisResponse:
        created = SubmissionAnalysisResponse(
            id=analysis_id,
            user_id=user.user_id,
            submission_id=submission.id,
            problem_id=submission.problem_id,
            language=artifact.language,
            analyser_version=artifact.analyser_version,
            rule_set_version=artifact.rule_set_version,
            code_sha256=artifact.code_sha256,
            code_bytes=artifact.code_bytes,
            line_count=artifact.line_count,
            parse_status=artifact.parse_status,
            parse_errors=artifact.parse_errors,
            features=artifact.features,
            findings=artifact.findings,
            limitations=artifact.limitations,
            confidence=artifact.confidence,
            created_at=datetime.now(UTC),
        )
        self.analyses.append(created)
        return created

    async def list_submission_analyses(
        self, user: AuthenticatedUser, submission_id: UUID
    ) -> list[SubmissionAnalysisResponse]:
        items = [
            a
            for a in self.analyses
            if a.user_id == user.user_id and a.submission_id == submission_id
        ]
        items.sort(key=lambda a: a.created_at, reverse=True)
        return items

    async def get_analysis(
        self, user: AuthenticatedUser, analysis_id: UUID
    ) -> SubmissionAnalysisResponse:
        for item in self.analyses:
            if item.id == analysis_id and item.user_id == user.user_id:
                return item
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Analysis not found.")

    async def list_detected_mistakes(
        self, user: AuthenticatedUser, *, status_filter: MistakeStatus | None = None
    ) -> list[DetectedMistakeResponse]:
        items = [
            item
            for (uid, _), item in self.detected_mistakes.items()
            if uid == user.user_id and (status_filter is None or item.status == status_filter)
        ]
        items.sort(key=lambda item: item.last_detected_at, reverse=True)
        return items

    async def get_detected_mistake(
        self, user: AuthenticatedUser, mistake_id: UUID
    ) -> DetectedMistakeResponse:
        for (uid, _), item in self.detected_mistakes.items():
            if uid == user.user_id and item.id == mistake_id:
                return item
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Mistake record not found."
        )

    async def list_mistake_snapshots_by_pattern(
        self, user: AuthenticatedUser
    ) -> dict[str, MistakeStateSnapshot]:
        items = await self.list_detected_mistakes(user)
        return {item.pattern_code: _detected_to_snapshot(item) for item in items}

    async def upsert_detected_mistakes(
        self, user: AuthenticatedUser, snapshots: list[MistakeStateSnapshot]
    ) -> list[DetectedMistakeResponse]:
        updated: list[DetectedMistakeResponse] = []
        now = datetime.now(UTC)
        for snap in snapshots:
            existing = self.detected_mistakes.get((user.user_id, snap.pattern_code))
            record = DetectedMistakeResponse(
                id=existing.id if existing else uuid4(),
                user_id=user.user_id,
                pattern_code=snap.pattern_code,
                pattern_label=snap.pattern_code.replace("_", " ").title(),
                pattern_category="deterministic",
                status=snap.status,
                occurrence_count=snap.occurrence_count,
                distinct_submission_count=snap.distinct_submission_count,
                consecutive_clean_count=snap.consecutive_clean_count,
                first_submission_id=snap.first_submission_id,
                latest_submission_id=snap.latest_submission_id,
                latest_analysis_id=snap.latest_analysis_id,
                evidence_entries=snap.evidence_entries,
                transition_history=snap.transition_history,
                confidence=snap.confidence,
                first_detected_at=snap.first_detected_at,
                last_detected_at=snap.last_detected_at,
                updated_at=now,
            )
            self.detected_mistakes[(user.user_id, snap.pattern_code)] = record
            updated.append(record)
        return updated

    async def upsert_feedback_label(
        self, user: AuthenticatedUser, payload: FeedbackCreateRequest
    ) -> FeedbackResponse:
        key = (user.user_id, payload.target_type, payload.target_id, payload.finding_key)
        existing = self.feedback_labels.get(key)
        now = datetime.now(UTC)
        record = FeedbackResponse(
            id=existing.id if existing else uuid4(),
            user_id=user.user_id,
            target_type=payload.target_type,
            target_id=payload.target_id,
            finding_key=payload.finding_key,
            label=payload.label,
            note=payload.note,
            consent_for_eval=payload.consent_for_eval,
            created_at=existing.created_at if existing else now,
            updated_at=now,
        )
        self.feedback_labels[key] = record
        return record

    async def list_feedback_for_targets(
        self,
        user: AuthenticatedUser,
        *,
        target_type: FeedbackTargetType,
        target_ids: list[UUID],
    ) -> list[FeedbackResponse]:
        target_set = set(target_ids)
        return [
            item
            for item in self.feedback_labels.values()
            if item.user_id == user.user_id
            and item.target_type == target_type
            and item.target_id in target_set
        ]

    async def list_topic_tag_mappings(
        self, user: AuthenticatedUser, *, provider: str = "leetcode"
    ) -> list[TopicTagMappingRow]:
        return [m for m in self.topic_tag_mappings if m.provider == provider and m.is_active]

    async def apply_problem_enrichment(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID,
        concept_ids: list[UUID],
        difficulty: Difficulty | None,
        topic_tag_slugs: list[str],
    ) -> bool:
        prob = self.problems.get(problem_id)
        if prob is None:
            return False
        by_cid = {c.id: c for c in self.concepts.values()}
        attached = [by_cid[cid] for cid in concept_ids if cid in by_cid]
        existing_ids = {c.id for c in prob.concepts}
        merged_concepts = list(prob.concepts)
        for c in attached:
            if c.id not in existing_ids:
                merged_concepts.append(c)
                existing_ids.add(c.id)
        new_diff = (
            difficulty
            if difficulty is not None
            and difficulty != Difficulty.UNKNOWN
            and prob.difficulty == Difficulty.UNKNOWN
            else prob.difficulty
        )
        new_meta = {
            **prob.metadata,
            "source": "leetcode_enriched",
            "topic_tags": topic_tag_slugs,
            "tag_enrichment_attempted": True,
        }
        self.problems[problem_id] = prob.model_copy(
            update={"concepts": merged_concepts, "difficulty": new_diff, "metadata": new_meta}
        )
        return True

    async def load_user_mastery_inputs(
        self, user: AuthenticatedUser, *, include_analyses: bool = True
    ) -> dict[str, Any]:
        concepts = sorted(self.concepts.values(), key=lambda c: c.name)
        problems_by_id: dict[UUID, ProblemSummary] = {}
        existing_statuses: dict[UUID, dict[str, Any]] = {}
        for pid, prob in self.problems.items():
            st = self.user_problem_status.get((user.user_id, pid), {})
            if st:
                existing_statuses[pid] = st
            problems_by_id[pid] = ProblemSummary(
                id=prob.id,
                provider=prob.provider,
                external_id=prob.external_id,
                slug=prob.slug,
                title=prob.title,
                difficulty=prob.difficulty,
                external_url=prob.external_url,
                concepts=prob.concepts,
                user_status=ProblemStatus(st["status"]) if st else ProblemStatus.NEW,
            )
        subs = [s for s in self.submissions if s.user_id == user.user_id]
        events = [e for e in self.practice_events if e.user_id == user.user_id]
        analyses = (
            [a for a in self.analyses if a.user_id == user.user_id] if include_analyses else []
        )
        mistakes = await self.list_detected_mistakes(user)
        existing_masteries = {
            cid: summary
            for (uid, cid), summary in self.concept_mastery.items()
            if uid == user.user_id
        }
        return {
            "concepts": concepts,
            "problems_by_id": problems_by_id,
            "submissions": subs,
            "practice_events": events,
            "analyses": analyses,
            "mistakes": mistakes,
            "existing_concept_masteries": existing_masteries,
            "existing_problem_statuses": existing_statuses,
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
        for row in evidence_rows:
            cid = UUID(row["concept_id"]) if row.get("concept_id") else None
            sid = UUID(row["source_id"])
            pid = UUID(row["problem_id"])
            key = (user.user_id, row["source_type"], sid, cid)
            existing = self.mastery_evidence.get(key)
            self.mastery_evidence[key] = MasteryEvidenceItem(
                id=existing.id if existing else uuid4(),
                problem_id=pid,
                concept_id=cid,
                source_type=row["source_type"],
                source_id=sid,
                event_at=datetime.fromisoformat(row["event_at"]),
                signal_kind=row["signal_kind"],
                weight=float(row["weight"]),
                payload=row.get("payload") or {},
                rule_version=row["rule_version"],
            )

        for pst in problem_statuses:
            pid = UUID(pst["problem_id"])
            cur = self.user_problem_status.get((user.user_id, pid), {})
            first_at = (
                datetime.fromisoformat(pst["first_attempted_at"])
                if pst.get("first_attempted_at")
                else None
            )
            last_at = (
                datetime.fromisoformat(pst["last_attempted_at"])
                if pst.get("last_attempted_at")
                else None
            )
            mastered_at = (
                datetime.fromisoformat(pst["mastered_at"]) if pst.get("mastered_at") else None
            )
            if cur.get("first_attempted_at") and first_at:
                first_at = min(cur["first_attempted_at"], first_at)
            if cur.get("last_attempted_at") and last_at:
                last_at = max(cur["last_attempted_at"], last_at)
            self.user_problem_status[(user.user_id, pid)] = {
                "status": pst["status"],
                "first_attempted_at": first_at or cur.get("first_attempted_at"),
                "last_attempted_at": last_at or cur.get("last_attempted_at"),
                "mastered_at": mastered_at,
            }

        by_cid = {c.id: c for c in self.concepts.values()}
        for cm in concept_mastery_rows:
            cid = UUID(cm["concept_id"])
            concept = by_cid.get(cid)
            if concept is None:
                continue
            mapped_count = sum(
                1 for prob in self.problems.values() if any(c.id == cid for c in prob.concepts)
            )
            ev_sum = cm.get("evidence_summary") or {}
            self.concept_mastery[(user.user_id, cid)] = ConceptMasterySummary(
                concept_id=cid,
                concept_key=concept.key,
                concept_name=concept.name,
                description=concept.description,
                mastery_state=MasteryState(cm["mastery_state"]),
                confidence=cm.get("confidence"),
                evidence_count=int(cm.get("evidence_count", 0)),
                verified_evidence_count=int(cm.get("verified_evidence_count", 0)),
                unreflected_accepted_count=int(cm.get("unreflected_accepted_count", 0)),
                distinct_problem_count=int(cm.get("distinct_problem_count", 0)),
                last_assessed_at=(
                    datetime.fromisoformat(cm["last_assessed_at"])
                    if cm.get("last_assessed_at")
                    else None
                ),
                rule_version=cm["rule_version"],
                evidence_summary=ev_sum,
                mapped_problem_count=mapped_count,
                active_mistake_count=int(ev_sum.get("active_mistake_count", 0)),
            )

        for hr in history_rows:
            cid = UUID(hr["concept_id"])
            entry = ConceptMasteryHistoryEntry(
                id=uuid4(),
                previous_state=(
                    MasteryState(hr["previous_state"]) if hr.get("previous_state") else None
                ),
                new_state=MasteryState(hr["new_state"]),
                reason=hr["reason"],
                evidence_refs=[str(x) for x in (hr.get("evidence_refs") or [])],
                rule_version=hr["rule_version"],
                trigger_source_type=hr.get("trigger_source_type"),
                trigger_source_id=(
                    UUID(hr["trigger_source_id"]) if hr.get("trigger_source_id") else None
                ),
                recorded_at=datetime.fromisoformat(hr["recorded_at"]),
            )
            self.concept_mastery_history.append((user.user_id, cid, entry))

        return {
            "evidence_upserted": len(evidence_rows),
            "mastery_upserted": len(concept_mastery_rows),
            "history_inserted": len(history_rows),
        }

    async def list_concept_masteries(self, user: AuthenticatedUser) -> list[ConceptMasterySummary]:
        result: list[ConceptMasterySummary] = []
        for concept in sorted(self.concepts.values(), key=lambda c: c.name):
            existing = self.concept_mastery.get((user.user_id, concept.id))
            mapped_count = sum(
                1
                for prob in self.problems.values()
                if any(c.id == concept.id for c in prob.concepts)
            )
            if existing is not None:
                result.append(existing.model_copy(update={"mapped_problem_count": mapped_count}))
            else:
                result.append(
                    ConceptMasterySummary(
                        concept_id=concept.id,
                        concept_key=concept.key,
                        concept_name=concept.name,
                        description=concept.description,
                        mapped_problem_count=mapped_count,
                    )
                )
        return result

    async def list_concept_mastery_history(
        self, user: AuthenticatedUser, concept_id: UUID, *, limit: int = 50
    ) -> list[ConceptMasteryHistoryEntry]:
        items = [
            entry
            for (uid, cid, entry) in self.concept_mastery_history
            if uid == user.user_id and cid == concept_id
        ]
        items.sort(key=lambda e: e.recorded_at, reverse=True)
        return items[:limit]

    async def list_mastery_evidence(
        self, user: AuthenticatedUser, *, concept_id: UUID | None = None, limit: int = 50
    ) -> list[MasteryEvidenceItem]:
        items = [
            ev
            for (uid, _st, _sid, cid), ev in self.mastery_evidence.items()
            if uid == user.user_id and (concept_id is None or cid == concept_id)
        ]
        items.sort(key=lambda ev: ev.event_at, reverse=True)
        return items[:limit]

    async def list_user_problem_statuses(
        self, user: AuthenticatedUser
    ) -> dict[UUID, dict[str, Any]]:
        return {
            pid: st for (uid, pid), st in self.user_problem_status.items() if uid == user.user_id
        }

    async def list_recommendations(
        self, user: AuthenticatedUser, *, statuses: tuple[str, ...] | None = None
    ) -> list[RecommendationResponse]:
        items: list[RecommendationResponse] = []
        by_cid = {c.id: c for c in self.concepts.values()}
        for row in self.recommendations.values():
            if row["user_id"] != str(user.user_id):
                continue
            if statuses and row["status"] not in statuses:
                continue
            pid = UUID(row["problem_id"]) if row.get("problem_id") else None
            cid = UUID(row["concept_id"]) if row.get("concept_id") else None
            prob = self.problems.get(pid) if pid else None
            concept = by_cid.get(cid) if cid else None
            enriched = {
                **row,
                "problem_slug": prob.slug if prob else None,
                "problem_title": prob.title if prob else None,
                "problem_difficulty": prob.difficulty.value if prob else None,
                "external_url": prob.external_url if prob else None,
                "concept_key": concept.key if concept else None,
                "concept_name": concept.name if concept else None,
            }
            items.append(_row_to_recommendation(enriched))
        items.sort(key=lambda r: (r.priority_tier, -r.priority_score, r.created_at))
        return items

    async def get_recommendation(
        self, user: AuthenticatedUser, recommendation_id: UUID
    ) -> RecommendationResponse:
        items = await self.list_recommendations(user)
        for item in items:
            if item.id == recommendation_id:
                return item
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Recommendation not found."
        )

    async def sync_recommendations(
        self,
        user: AuthenticatedUser,
        *,
        supersede_ids: list[UUID],
        upsert_rows: list[dict[str, Any]],
    ) -> int:
        now = datetime.now(UTC)
        sup_set = set(supersede_ids)
        for rid, rec in self.recommendations.items():
            if (
                rec["user_id"] == str(user.user_id)
                and rid in sup_set
                and rec["status"] in {"pending", "in_progress", "deferred"}
            ):
                rec["status"] = "superseded"
                rec["updated_at"] = now

        count = 0
        active_by_dedup = {
            rec["dedup_key"]: rec
            for rec in self.recommendations.values()
            if rec["user_id"] == str(user.user_id)
            and rec["status"] in {"pending", "in_progress", "deferred"}
        }
        for item in upsert_rows:
            dedup = item["dedup_key"]
            if dedup in active_by_dedup:
                rec = active_by_dedup[dedup]
                rec["priority_tier"] = int(item["priority_tier"])
                rec["priority_score"] = float(item["priority_score"])
                rec["reason"] = item["reason"]
                rec["evidence_refs"] = item.get("evidence_refs") or []
                rec["updated_at"] = now
                if item.get("algorithm_due_at"):
                    new_due = datetime.fromisoformat(item["algorithm_due_at"])
                    old_due = rec.get("algorithm_due_at")
                    rec["algorithm_due_at"] = (
                        min(old_due, new_due) if isinstance(old_due, datetime) else new_due
                    )
            else:
                rid = uuid4()
                algo_due = (
                    datetime.fromisoformat(item["algorithm_due_at"])
                    if item.get("algorithm_due_at")
                    else None
                )
                sched_val = item["scheduled_for_date"]
                sched_date = (
                    date.fromisoformat(sched_val) if isinstance(sched_val, str) else sched_val
                )
                rec = {
                    "id": str(rid),
                    "user_id": str(user.user_id),
                    "problem_id": item.get("problem_id"),
                    "concept_id": item.get("concept_id"),
                    "action_type": item["action_type"],
                    "status": item.get("status", "pending"),
                    "priority_tier": int(item["priority_tier"]),
                    "priority_score": float(item.get("priority_score", 0)),
                    "reason": item["reason"],
                    "evidence_refs": item.get("evidence_refs") or [],
                    "algorithm_due_at": algo_due,
                    "scheduled_for_date": sched_date,
                    "manual_pulled": bool(item.get("manual_pulled", False)),
                    "is_exploratory": bool(item.get("is_exploratory", False)),
                    "dedup_key": dedup,
                    "started_at": None,
                    "completed_at": None,
                    "created_at": now,
                    "updated_at": now,
                }
                self.recommendations[rid] = rec
                active_by_dedup[dedup] = rec
            count += 1
        return count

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
        rec = self.recommendations.get(recommendation_id)
        if rec is None or rec["user_id"] != str(user.user_id):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Recommendation not found."
            )
        if rec["status"] in {"completed", "skipped", "superseded"}:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Recommendation has already been finalized.",
            )
        now = datetime.now(UTC)
        if action == "start":
            if rec["status"] != "in_progress":
                rec["status"] = "in_progress"
                rec["started_at"] = rec.get("started_at") or now
                rec["updated_at"] = now
        elif action == "pull":
            rec["manual_pulled"] = True
            if rec["status"] == "deferred":
                rec["status"] = "pending"
            rec["scheduled_for_date"] = pull_date or now.date()
            rec["updated_at"] = now
        elif action == "complete":
            rec["status"] = "completed"
            rec["started_at"] = rec.get("started_at") or now
            rec["completed_at"] = now
            rec["updated_at"] = now
            self.recommendation_outcomes[recommendation_id] = {
                "user_id": str(user.user_id),
                "recommendation_id": str(recommendation_id),
                "outcome_status": "completed",
                "submission_id": str(submission_id) if submission_id else None,
                "practice_event_id": str(practice_event_id) if practice_event_id else None,
                "notes": notes,
                "recorded_at": now,
            }
        elif action == "skip":
            rec["status"] = "skipped"
            rec["completed_at"] = now
            rec["updated_at"] = now
            self.recommendation_outcomes[recommendation_id] = {
                "user_id": str(user.user_id),
                "recommendation_id": str(recommendation_id),
                "outcome_status": "skipped",
                "skip_reason": skip_reason,
                "notes": notes,
                "recorded_at": now,
            }
        elif action == "defer":
            if defer_until is None:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail="defer_until date is required.",
                )
            rec["status"] = "deferred"
            rec["scheduled_for_date"] = defer_until
            rec["manual_pulled"] = False
            rec["updated_at"] = now
            self.recommendation_outcomes[recommendation_id] = {
                "user_id": str(user.user_id),
                "recommendation_id": str(recommendation_id),
                "outcome_status": "deferred",
                "defer_until": defer_until,
                "notes": notes,
                "recorded_at": now,
            }
        else:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=f"Unsupported action: {action}",
            )
        return await self.get_recommendation(user, recommendation_id)

    async def list_recommendation_outcomes(
        self, user: AuthenticatedUser, *, since: datetime | None = None
    ) -> list[dict[str, Any]]:
        rows = [
            o
            for o in self.recommendation_outcomes.values()
            if o["user_id"] == str(user.user_id) and (since is None or o["recorded_at"] >= since)
        ]
        rows.sort(key=lambda o: o["recorded_at"], reverse=True)
        return rows

    async def get_analytics(
        self, user: AuthenticatedUser, *, window_days: int
    ) -> AnalyticsResponse:
        from datetime import timedelta

        days = min(max(window_days, 7), 365)
        profile = await self.get_or_create_profile(user)
        try:
            tz = ZoneInfo(profile.timezone or "UTC")
            tz_name = profile.timezone or "UTC"
        except ZoneInfoNotFoundError:
            tz = UTC
            tz_name = "UTC"
        since = datetime.now(UTC) - timedelta(days=days)

        p_counts = {"New": 0, "Attempted": 0, "Solved": 0, "Mastered": 0}
        for (uid, _pid), st in self.user_problem_status.items():
            if uid == user.user_id:
                key = str(st["status"])
                if key in p_counts:
                    p_counts[key] += 1

        c_counts = {
            "insufficient_evidence": 0,
            "weak": 0,
            "developing": 0,
            "proficient": 0,
            "strong": 0,
        }
        masteries = await self.list_concept_masteries(user)
        for m in masteries:
            c_counts[m.mastery_state.value] += 1

        m_counts = {"observing": 0, "open": 0, "improving": 0, "resolved": 0, "reopened": 0}
        for (uid, _code), m in self.detected_mistakes.items():
            if uid == user.user_id and m.status in m_counts:
                m_counts[m.status] += 1

        subs_win = [
            s for s in self.submissions if s.user_id == user.user_id and s.submitted_at >= since
        ]
        events_win = [
            e for e in self.practice_events if e.user_id == user.user_id and e.created_at >= since
        ]
        reflected_sub_ids = {
            e.submission_id
            for e in self.practice_events
            if e.user_id == user.user_id and e.submission_id is not None
        }
        indep_ref = sum(
            1
            for e in events_win
            if e.independence_status.value == "independent"
            and e.hints_used_count == 0
            and not e.editorial_viewed
            and not e.solution_viewed
            and not e.external_help_used
        )
        assist_ref = len(events_win) - indep_ref
        solve_breakdown = {
            "independent_reflections": indep_ref,
            "assisted_reflections": assist_ref,
            "total_submissions": len(subs_win),
            "accepted_submissions": sum(
                1 for s in subs_win if s.outcome == SubmissionOutcome.ACCEPTED
            ),
            "unreflected_accepted_submissions": sum(
                1
                for s in subs_win
                if s.outcome == SubmissionOutcome.ACCEPTED and s.id not in reflected_sub_ids
            ),
        }

        outcomes = await self.list_recommendation_outcomes(user, since=since)
        rec_counts = {"completed": 0, "skipped": 0, "deferred": 0}
        for o in outcomes:
            st = str(o["outcome_status"])
            if st in rec_counts:
                rec_counts[st] += 1

        buckets: dict[str, dict[str, int]] = {}
        for s in subs_win:
            d_str = s.submitted_at.astimezone(tz).date().isoformat()
            entry = buckets.setdefault(d_str, {"submissions": 0, "accepted": 0, "reflections": 0})
            entry["submissions"] += 1
            if s.outcome == SubmissionOutcome.ACCEPTED:
                entry["accepted"] += 1
        for e in events_win:
            d_str = e.created_at.astimezone(tz).date().isoformat()
            entry = buckets.setdefault(d_str, {"submissions": 0, "accepted": 0, "reflections": 0})
            entry["reflections"] += 1

        series = [AnalyticsDailyPoint(date=d_key, **buckets[d_key]) for d_key in sorted(buckets)]
        return AnalyticsResponse(
            window_days=days,
            timezone=tz_name,
            problem_status_counts=p_counts,
            concept_mastery_counts=c_counts,
            mistake_lifecycle_counts=m_counts,
            solve_independence_breakdown=solve_breakdown,
            recommendation_outcomes=rec_counts,
            daily_series=series,
        )

    async def list_llm_feedback_for_submission(
        self, user: AuthenticatedUser, submission_id: UUID
    ) -> list[LlmFeedbackResponse]:
        items = [
            item
            for item in self.llm_feedback
            if item.user_id == user.user_id and item.submission_id == submission_id
        ]
        items.sort(key=lambda item: item.created_at, reverse=True)
        return items

    async def get_llm_feedback(
        self, user: AuthenticatedUser, llm_feedback_id: UUID
    ) -> LlmFeedbackResponse:
        for item in self.llm_feedback:
            if item.user_id == user.user_id and item.id == llm_feedback_id:
                return item
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="LLM feedback record not found."
        )

    async def count_user_llm_calls_since(self, user: AuthenticatedUser, since: datetime) -> int:
        return sum(
            1
            for item in self.llm_feedback
            if item.user_id == user.user_id
            and item.created_at >= since
            and item.status in {"succeeded", "failed", "timeout", "validation_failed"}
        )

    async def find_cached_llm_feedback(
        self,
        user: AuthenticatedUser,
        *,
        analysis_id: UUID,
        code_sha256: str,
        prompt_version: str,
        llm_model_version: str,
    ) -> LlmFeedbackResponse | None:
        matches = [
            item
            for item in self.llm_feedback
            if item.user_id == user.user_id
            and item.analysis_id == analysis_id
            and item.code_sha256 == code_sha256
            and item.prompt_version == prompt_version
            and item.llm_model_version == llm_model_version
            and item.status == "succeeded"
        ]
        if not matches:
            return None
        matches.sort(key=lambda item: item.created_at, reverse=True)
        return matches[0].model_copy(update={"cached": True})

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
        record = LlmFeedbackResponse(
            id=uuid4(),
            user_id=user.user_id,
            submission_id=submission_id,
            analysis_id=analysis_id,
            code_sha256=code_sha256,
            llm_provider=llm_provider,
            llm_model_version=llm_model_version,
            prompt_version=prompt_version,
            status=status_value,  # type: ignore[arg-type]
            feedback=feedback,
            error_code=error_code,
            consent_confirmed=True,
            input_tokens=input_tokens,
            output_tokens=output_tokens,
            latency_ms=latency_ms,
            payload_bytes=payload_bytes,
            correlation_id=correlation_id,
            created_at=datetime.now(UTC),
        )
        self.llm_feedback.append(record)
        return record

    async def get_existing_chunk_signatures(
        self,
        *,
        user: AuthenticatedUser | None,
        curated_mode: bool,
        embedding_model: str,
        embedding_version: str,
    ) -> set[tuple[str, str]]:
        target_uid = None if curated_mode else (user.user_id if user else None)
        if not curated_mode and target_uid is None:
            return set()
        return {
            (row["source_type"], row["content_hash"])
            for (uid, _, _), row in self.knowledge_chunks.items()
            if uid == target_uid
            and row["embedding_model"] == embedding_model
            and row["embedding_version"] == embedding_version
        }

    async def upsert_user_knowledge_chunks(
        self, user: AuthenticatedUser, chunks: list[dict[str, Any]]
    ) -> list[KnowledgeChunkResponse]:
        saved: list[KnowledgeChunkResponse] = []
        now = datetime.now(UTC)
        for item in chunks:
            key = (user.user_id, str(item["source_type"]), str(item["content_hash"]))
            existing = self.knowledge_chunks.get(key)
            row_id = UUID(str(existing["id"])) if existing else uuid4()
            created_at = existing["created_at"] if existing else now
            record = {
                "id": str(row_id),
                "user_id": str(user.user_id),
                "source_type": str(item["source_type"]),
                "source_id": item.get("source_id"),
                "category": str(item["category"]),
                "title": item.get("title"),
                "content": str(item["content"]),
                "content_hash": str(item["content_hash"]),
                "embedding": item.get("embedding"),
                "metadata": item.get("metadata") or {},
                "embedding_model": str(item["embedding_model"]),
                "embedding_version": str(item["embedding_version"]),
                "is_verified": bool(item.get("is_verified", True)),
                "created_at": created_at,
                "updated_at": now,
            }
            self.knowledge_chunks[key] = record
            saved.append(_row_to_knowledge_chunk(record))
        return saved

    async def upsert_curated_knowledge_chunks(
        self, chunks: list[dict[str, Any]]
    ) -> list[KnowledgeChunkResponse]:
        saved: list[KnowledgeChunkResponse] = []
        now = datetime.now(UTC)
        for item in chunks:
            key = (None, str(item["source_type"]), str(item["content_hash"]))
            existing = self.knowledge_chunks.get(key)
            row_id = UUID(str(existing["id"])) if existing else uuid4()
            created_at = existing["created_at"] if existing else now
            record = {
                "id": str(row_id),
                "user_id": None,
                "source_type": str(item["source_type"]),
                "source_id": item.get("source_id"),
                "category": str(item["category"]),
                "title": item.get("title"),
                "content": str(item["content"]),
                "content_hash": str(item["content_hash"]),
                "embedding": item.get("embedding"),
                "metadata": item.get("metadata") or {},
                "embedding_model": str(item["embedding_model"]),
                "embedding_version": str(item["embedding_version"]),
                "is_verified": bool(item.get("is_verified", True)),
                "created_at": created_at,
                "updated_at": now,
            }
            self.knowledge_chunks[key] = record
            saved.append(_row_to_knowledge_chunk(record))
        return saved

    async def list_knowledge_chunks(
        self,
        user: AuthenticatedUser,
        *,
        category: str | None = None,
        source_type: KnowledgeSourceType | None = None,
        limit: int = 20,
        offset: int = 0,
    ) -> tuple[list[KnowledgeChunkResponse], int]:
        rows: list[KnowledgeChunkResponse] = []
        for (uid, _, _), row in self.knowledge_chunks.items():
            if uid is None and row.get("is_verified"):
                pass
            elif uid != user.user_id:
                continue
            if category and row["category"] != category:
                continue
            if source_type and row["source_type"] != source_type.value:
                continue
            rows.append(_row_to_knowledge_chunk(row))
        rows.sort(key=lambda r: r.created_at, reverse=True)
        return rows[offset : offset + limit], len(rows)

    async def list_user_analysis_sources_for_indexing(
        self, user: AuthenticatedUser, *, submission_id: UUID | None = None
    ) -> list[dict[str, Any]]:
        sub_map = {s.id: s for s in self.submissions if s.user_id == user.user_id}
        out: list[dict[str, Any]] = []
        for analysis in self.analyses:
            if analysis.user_id != user.user_id:
                continue
            if submission_id is not None and analysis.submission_id != submission_id:
                continue
            prob = self.problems.get(analysis.problem_id)
            sub = sub_map.get(analysis.submission_id)
            enriched = analysis.model_copy(
                update={"submission_outcome": sub.outcome if sub else analysis.submission_outcome}
            )
            out.append(
                {
                    "analysis": enriched,
                    "problem_title": prob.title if prob else "Coding Problem",
                    "concept_keys": [c.key for c in prob.concepts] if prob else [],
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
        cleaned_query = query_text.strip()
        if not cleaned_query and query_embedding is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Either query_text or query_embedding must be provided.",
            )
        clamped_limit = max(1, min(match_count, 20))
        clamped_k = max(1, min(rrf_k, 200))
        allowed_types = {st.value for st in source_types} if source_types else None

        eligible: list[dict[str, Any]] = []
        for (uid, _, _), row in self.knowledge_chunks.items():
            if not ((uid is None and row.get("is_verified")) or uid == user.user_id):
                continue
            if category and row["category"] != category:
                continue
            if allowed_types and row["source_type"] not in allowed_types:
                continue
            eligible.append(row)

        dense_ranks: dict[str, int] = {}
        if query_embedding is not None:
            dense_scored: list[tuple[float, bool, float, str]] = []
            for row in eligible:
                if (
                    row.get("embedding_model") != embedding_model
                    or row.get("embedding_version") != embedding_version
                ):
                    continue
                emb = row.get("embedding")
                if not isinstance(emb, list) or len(emb) != len(query_embedding):
                    continue
                sim = _cosine_similarity(query_embedding, emb)
                updated_ts = _as_datetime(row["updated_at"]).timestamp()
                dense_scored.append(
                    (-sim, not bool(row.get("is_verified", False)), -updated_ts, str(row["id"]))
                )
            dense_scored.sort()
            for rank_idx, (_, _, _, cid) in enumerate(dense_scored[:25], start=1):
                dense_ranks[cid] = rank_idx

        sparse_ranks: dict[str, int] = {}
        query_tokens = _english_tokens(cleaned_query)
        if query_tokens:
            sparse_scored: list[tuple[float, bool, float, str]] = []
            for row in eligible:
                title_tokens = _english_tokens(str(row.get("title") or ""))
                content_tokens = _english_tokens(str(row.get("content") or ""))
                title_hits = len(query_tokens & title_tokens)
                content_hits = len(query_tokens & content_tokens)
                score = (2.0 * title_hits) + (1.0 * content_hits)
                if score <= 0.0:
                    continue
                updated_ts = _as_datetime(row["updated_at"]).timestamp()
                sparse_scored.append(
                    (-score, not bool(row.get("is_verified", False)), -updated_ts, str(row["id"]))
                )
            sparse_scored.sort()
            for rank_idx, (_, _, _, cid) in enumerate(sparse_scored[:25], start=1):
                sparse_ranks[cid] = rank_idx

        by_id = {str(row["id"]): row for row in eligible}
        fused: list[tuple[float, bool, float, str, HybridRetrievedChunk]] = []
        for cid in set(dense_ranks) | set(sparse_ranks):
            row = by_id[cid]
            d_rank = dense_ranks.get(cid)
            s_rank = sparse_ranks.get(cid)
            rrf = (1.0 / (clamped_k + d_rank) if d_rank else 0.0) + (
                1.0 / (clamped_k + s_rank) if s_rank else 0.0
            )
            updated_dt = _as_datetime(row["updated_at"])
            chunk = HybridRetrievedChunk(
                chunk_id=UUID(cid),
                user_id=UUID(str(row["user_id"])) if row.get("user_id") else None,
                source_type=KnowledgeSourceType(row["source_type"]),
                source_id=row.get("source_id"),
                category=str(row["category"]),
                title=row.get("title"),
                content=str(row["content"]),
                metadata=row.get("metadata") if isinstance(row.get("metadata"), dict) else {},
                is_verified=bool(row.get("is_verified", False)),
                dense_rank=d_rank,
                sparse_rank=s_rank,
                rrf_score=rrf,
                rerank_score=rrf,
                updated_at=updated_dt,
            )
            fused.append((-rrf, not chunk.is_verified, -updated_dt.timestamp(), cid, chunk))
        fused.sort(key=lambda item: (item[0], item[1], item[2], item[3]))
        return [item[4] for item in fused[:clamped_limit]]

    async def list_knowledge_chunks_by_ids(
        self, user: AuthenticatedUser, chunk_ids: list[UUID]
    ) -> list[KnowledgeChunkResponse]:
        if not chunk_ids:
            return []
        wanted = set(chunk_ids)
        out: list[KnowledgeChunkResponse] = []
        for (uid, _, _), row in self.knowledge_chunks.items():
            if UUID(str(row["id"])) not in wanted:
                continue
            if (uid is None and row.get("is_verified")) or uid == user.user_id:
                out.append(_row_to_knowledge_chunk(row))
        return out

    async def get_or_create_mentor_session(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID,
        submission_id: UUID | None = None,
        start_new_session: bool = False,
    ) -> MentorSessionResponse:
        now = datetime.now(UTC)
        if start_new_session:
            for sid, sess in list(self.mentor_sessions.items()):
                if (
                    sess.user_id == user.user_id
                    and sess.problem_id == problem_id
                    and sess.status == MentorSessionStatus.ACTIVE
                ):
                    self.mentor_sessions[sid] = sess.model_copy(
                        update={"status": MentorSessionStatus.ABANDONED, "updated_at": now}
                    )
        else:
            for sid, sess in list(self.mentor_sessions.items()):
                if (
                    sess.user_id == user.user_id
                    and sess.problem_id == problem_id
                    and sess.status == MentorSessionStatus.ACTIVE
                ):
                    if submission_id is not None and sess.submission_id != submission_id:
                        updated = sess.model_copy(
                            update={"submission_id": submission_id, "updated_at": now}
                        )
                        self.mentor_sessions[sid] = updated
                        return updated
                    return sess

        session = MentorSessionResponse(
            id=uuid4(),
            user_id=user.user_id,
            problem_id=problem_id,
            submission_id=submission_id,
            current_hint_level=1,
            status=MentorSessionStatus.ACTIVE,
            created_at=now,
            updated_at=now,
        )
        self.mentor_sessions[session.id] = session
        return session

    async def get_mentor_session(
        self, user: AuthenticatedUser, session_id: UUID
    ) -> MentorSessionResponse | None:
        sess = self.mentor_sessions.get(session_id)
        if sess is None or sess.user_id != user.user_id:
            return None
        return sess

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
        rows = [
            s
            for s in self.mentor_sessions.values()
            if s.user_id == user.user_id
            and (problem_id is None or s.problem_id == problem_id)
            and (status_value is None or s.status == status_value)
            and (session_type is None or s.session_type == session_type)
        ]
        rows.sort(key=lambda s: (s.updated_at, str(s.id)), reverse=True)
        bounded_offset = max(0, offset)
        bounded_limit = max(1, min(limit, 100))
        return rows[bounded_offset : bounded_offset + bounded_limit], len(rows)

    async def create_chat_session(
        self,
        user: AuthenticatedUser,
        *,
        title: str,
        concept_key: str | None = None,
        problem_id: UUID | None = None,
    ) -> MentorSessionResponse:
        now = datetime.now(UTC)
        session = MentorSessionResponse(
            id=uuid4(),
            user_id=user.user_id,
            problem_id=problem_id,
            submission_id=None,
            session_type=MentorSessionType.CHAT,
            title=title.strip()[:80] or "New conversation",
            concept_key=concept_key,
            current_hint_level=1,
            status=MentorSessionStatus.ACTIVE,
            created_at=now,
            updated_at=now,
        )
        self.mentor_sessions[session.id] = session
        return session

    async def update_mentor_session_status(
        self,
        user: AuthenticatedUser,
        *,
        session_id: UUID,
        status_value: MentorSessionStatus | None = None,
        title: str | None = None,
    ) -> MentorSessionResponse | None:
        sess = self.mentor_sessions.get(session_id)
        if sess is None or sess.user_id != user.user_id:
            return None
        updates: dict[str, Any] = {"updated_at": datetime.now(UTC)}
        if status_value is not None:
            updates["status"] = status_value
        if title is not None:
            updates["title"] = title.strip()[:80]
        updated = sess.model_copy(update=updates)
        self.mentor_sessions[session_id] = updated
        return updated

    async def delete_mentor_session(self, user: AuthenticatedUser, *, session_id: UUID) -> bool:
        sess = self.mentor_sessions.get(session_id)
        if sess is None or sess.user_id != user.user_id:
            return False
        del self.mentor_sessions[session_id]
        self.mentor_messages = [m for m in self.mentor_messages if m.session_id != session_id]
        return True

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
        sess = self.mentor_sessions.get(session_id)
        if (
            sess is None
            or sess.user_id != user.user_id
            or sess.session_type != MentorSessionType.CHAT
        ):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Chat session not found.",
            )
        if idempotency_key is not None:
            for msg in self.mentor_messages:
                if (
                    msg.session_id == session_id
                    and msg.idempotency_key == idempotency_key
                    and msg.role == MentorMessageRole.MENTOR
                ):
                    return MentorTurnResult(
                        session=sess,
                        mentor_message=msg,
                        idempotent_replay=True,
                    )
        now = datetime.now(UTC)
        clean_q = question_preview.strip()[:1000]
        user_msg = MentorMessageResponse(
            id=uuid4(),
            session_id=session_id,
            user_id=user.user_id,
            role=MentorMessageRole.USER,
            hint_level=None,
            question_preview=clean_q,
            response_payload={},
            cited_chunk_ids=[],
            created_at=now,
        )
        mentor_msg = MentorMessageResponse(
            id=uuid4(),
            session_id=session_id,
            user_id=user.user_id,
            role=MentorMessageRole.MENTOR,
            hint_level=None,
            question_preview=None,
            response_payload=response_payload,
            cited_chunk_ids=list(cited_chunk_ids),
            idempotency_key=idempotency_key,
            model_version=model_version,
            prompt_version=prompt_version,
            latency_ms=latency_ms,
            created_at=now,
        )
        self.mentor_messages.extend([user_msg, mentor_msg])
        updated_sess = sess.model_copy(update={"updated_at": now})
        self.mentor_sessions[session_id] = updated_sess
        return MentorTurnResult(
            session=updated_sess,
            mentor_message=mentor_msg,
            idempotent_replay=False,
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
        sess = self.mentor_sessions.get(session_id)
        if sess is None or sess.user_id != user.user_id:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Mentor session not found.",
            )
        if sess.status != MentorSessionStatus.ACTIVE:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Mentor session is no longer active.",
            )

        if idempotency_key is not None:
            for msg in self.mentor_messages:
                if (
                    msg.session_id == session_id
                    and msg.role == MentorMessageRole.MENTOR
                    and msg.idempotency_key == idempotency_key
                ):
                    return MentorTurnResult(
                        session=sess,
                        mentor_message=msg,
                        idempotent_replay=True,
                    )

        if expected_hint_level is not None and sess.current_hint_level != expected_hint_level:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Mentor session state changed concurrently. Refresh and retry.",
            )

        has_mentor_msg = any(
            m.session_id == session_id and m.role == MentorMessageRole.MENTOR
            for m in self.mentor_messages
        )
        if not has_mentor_msg:
            target_level = 1
        elif advance_level:
            target_level = min(sess.current_hint_level + 1, 5)
        else:
            target_level = sess.current_hint_level

        now = datetime.now(UTC)
        clean_question = (question_preview or "").strip()[:1000] or None
        if clean_question is not None:
            self.mentor_messages.append(
                MentorMessageResponse(
                    id=uuid4(),
                    session_id=session_id,
                    user_id=user.user_id,
                    role=MentorMessageRole.USER,
                    hint_level=target_level,
                    question_preview=clean_question,
                    response_payload={},
                    cited_chunk_ids=[],
                    idempotency_key=None,
                    model_version=None,
                    prompt_version=None,
                    latency_ms=None,
                    created_at=now,
                )
            )

        updated_sess = sess.model_copy(
            update={"current_hint_level": target_level, "updated_at": now}
        )
        self.mentor_sessions[session_id] = updated_sess

        mentor_msg = MentorMessageResponse(
            id=uuid4(),
            session_id=session_id,
            user_id=user.user_id,
            role=MentorMessageRole.MENTOR,
            hint_level=target_level,
            question_preview=None,
            response_payload=dict(response_payload),
            cited_chunk_ids=list(cited_chunk_ids),
            idempotency_key=idempotency_key,
            model_version=model_version,
            prompt_version=prompt_version,
            latency_ms=latency_ms,
            created_at=now,
        )
        self.mentor_messages.append(mentor_msg)
        return MentorTurnResult(session=updated_sess, mentor_message=mentor_msg)

    async def list_mentor_messages(
        self, user: AuthenticatedUser, *, session_id: UUID
    ) -> list[MentorMessageResponse]:
        msgs = [
            m
            for m in self.mentor_messages
            if m.session_id == session_id and m.user_id == user.user_id
        ]
        msgs.sort(key=lambda m: m.created_at)
        return msgs

    async def count_user_mentor_calls_since(self, user: AuthenticatedUser, since: datetime) -> int:
        return sum(
            1
            for m in self.mentor_messages
            if m.user_id == user.user_id
            and m.role == MentorMessageRole.MENTOR
            and m.created_at >= since
            and m.model_version != "deterministic-fallback"
        )

    async def list_readiness_assessments(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID | None = None,
        limit: int = 20,
    ) -> list[ReadinessAssessmentRecord]:
        items = [
            rec
            for rec in self.readiness_assessments
            if rec.user_id == user.user_id and (problem_id is None or rec.problem_id == problem_id)
        ]
        items.sort(key=lambda r: r.created_at, reverse=True)
        return items[:limit]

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
        now = datetime.now(UTC)
        rec = ReadinessAssessmentRecord(
            id=uuid4(),
            user_id=user.user_id,
            problem_id=problem_id,
            submission_id=submission_id,
            assessment_scope="overall" if assessment_scope == "overall" else "problem_explanation",
            source_trigger=source_trigger,
            rubric_version=rubric_version,
            dimension_scores=dimension_scores,
            explanation_summary=explanation_summary,
            strengths=strengths,
            gaps=gaps,
            recommended_actions=recommended_actions,
            disclaimer=disclaimer,
            created_at=now,
            updated_at=now,
        )
        self.readiness_assessments.append(rec)
        return rec

    async def create_extension_pairing_code(
        self,
        user: AuthenticatedUser,
        *,
        code_id_hash: str,
        encrypted_session: str,
        iv: str,
        expires_at: datetime,
    ) -> ExtensionPairingCreateResponse:
        now = datetime.now(UTC)
        row_id = uuid4()
        self.extension_pairing_codes[code_id_hash] = {
            "id": row_id,
            "user_id": user.user_id,
            "code_id_hash": code_id_hash,
            "encrypted_session": encrypted_session,
            "iv": iv,
            "expires_at": expires_at,
            "consumed_at": None,
            "created_at": now,
        }
        return ExtensionPairingCreateResponse(id=row_id, expires_at=expires_at)

    async def claim_extension_pairing_code(
        self, *, code_id_hash: str
    ) -> ExtensionPairingClaimResponse | None:
        now = datetime.now(UTC)
        row = self.extension_pairing_codes.get(code_id_hash)
        if not row or row["consumed_at"] is not None or row["expires_at"] <= now:
            return None
        enc = str(row["encrypted_session"])
        iv = str(row["iv"])
        expires_at = row["expires_at"]
        row["consumed_at"] = now
        row["encrypted_session"] = ""
        row["iv"] = ""
        return ExtensionPairingClaimResponse(
            encrypted_session=enc,
            iv=iv,
            expires_at=expires_at,
        )

    async def export_user_learning_history(self, user: AuthenticatedUser) -> AccountExportResponse:
        profile = self.profiles.get(user.user_id)
        prob_statuses = [
            {"problem_id": str(pid), **val}
            for (uid, pid), val in self.user_problem_status.items()
            if uid == user.user_id
        ]
        submissions, _ = await self.list_submissions(user, problem_id=None, limit=1000, offset=0)
        analyses = [a for a in self.analyses if a.user_id == user.user_id]
        mistakes = await self.list_detected_mistakes(user)
        practice_events, _ = await self.list_practice_events(
            user, problem_id=None, limit=1000, offset=0
        )
        concept_mastery = await self.list_concept_masteries(user)
        history = [
            entry for uid, _cid, entry in self.concept_mastery_history if uid == user.user_id
        ]
        recommendations = await self.list_recommendations(user)
        outcomes = [
            val
            for val in self.recommendation_outcomes.values()
            if val.get("user_id") == str(user.user_id)
        ]
        sessions, _ = await self.list_mentor_sessions(user, limit=100)
        mentor_msgs = sorted(
            [m for m in self.mentor_messages if m.user_id == user.user_id],
            key=lambda m: m.created_at,
        )
        readiness = await self.list_readiness_assessments(user, limit=100)
        feedbacks = [f for f in self.feedback_labels.values() if f.user_id == user.user_id]
        sync_states = await self.list_sync_states(user)

        return AccountExportResponse(
            exported_at=datetime.now(UTC),
            user_id=user.user_id,
            profile=profile,
            problem_statuses=prob_statuses,
            submissions=submissions,
            submission_analyses=analyses,
            detected_mistakes=mistakes,
            practice_events=practice_events,
            concept_mastery=concept_mastery,
            concept_mastery_history=history,
            recommendations=recommendations,
            recommendation_outcomes=outcomes,
            mentor_sessions=sessions,
            mentor_messages=mentor_msgs,
            readiness_assessments=readiness,
            feedback_labels=feedbacks,
            sync_states=sync_states,
        )

    async def delete_user_account_data(
        self, user: AuthenticatedUser, *, mode: str
    ) -> AccountDeleteResponse:
        deleted_tables: list[str] = []
        failed_steps: list[str] = []

        def _run_step(table: str, fn: Any) -> None:
            if table in self.simulate_delete_failures:
                failed_steps.append(f"{table}:simulated_error")
                return
            fn()
            deleted_tables.append(table)

        _run_step(
            "extension_pairing_codes",
            lambda: [
                self.extension_pairing_codes.pop(k)
                for k, v in list(self.extension_pairing_codes.items())
                if v.get("user_id") == user.user_id
            ],
        )
        _run_step(
            "readiness_assessments",
            lambda: setattr(
                self,
                "readiness_assessments",
                [r for r in self.readiness_assessments if r.user_id != user.user_id],
            ),
        )
        _run_step(
            "mentor_messages",
            lambda: setattr(
                self,
                "mentor_messages",
                [m for m in self.mentor_messages if m.user_id != user.user_id],
            ),
        )
        _run_step(
            "mentor_sessions",
            lambda: [
                self.mentor_sessions.pop(sid)
                for sid, s in list(self.mentor_sessions.items())
                if s.user_id == user.user_id
            ],
        )
        _run_step(
            "knowledge_chunks",
            lambda: [
                self.knowledge_chunks.pop(k)
                for k in list(self.knowledge_chunks.keys())
                if k[0] == user.user_id
            ],
        )
        _run_step(
            "llm_feedback",
            lambda: setattr(
                self,
                "llm_feedback",
                [f for f in self.llm_feedback if f.user_id != user.user_id],
            ),
        )
        _run_step(
            "recommendation_outcomes",
            lambda: [
                self.recommendation_outcomes.pop(k)
                for k, v in list(self.recommendation_outcomes.items())
                if v.get("user_id") == str(user.user_id)
            ],
        )
        _run_step(
            "recommendations",
            lambda: [
                self.recommendations.pop(k)
                for k, v in list(self.recommendations.items())
                if v.get("user_id") == str(user.user_id)
            ],
        )
        _run_step(
            "concept_mastery_history",
            lambda: setattr(
                self,
                "concept_mastery_history",
                [row for row in self.concept_mastery_history if row[0] != user.user_id],
            ),
        )
        _run_step(
            "concept_mastery",
            lambda: [
                self.concept_mastery.pop(k)
                for k in list(self.concept_mastery.keys())
                if k[0] == user.user_id
            ],
        )
        _run_step(
            "mastery_evidence_events",
            lambda: [
                self.mastery_evidence.pop(k)
                for k in list(self.mastery_evidence.keys())
                if k[0] == user.user_id
            ],
        )
        _run_step(
            "feedback_labels",
            lambda: [
                self.feedback_labels.pop(k)
                for k in list(self.feedback_labels.keys())
                if k[0] == user.user_id
            ],
        )
        _run_step(
            "detected_mistakes",
            lambda: [
                self.detected_mistakes.pop(k)
                for k in list(self.detected_mistakes.keys())
                if k[0] == user.user_id
            ],
        )
        _run_step(
            "submission_analyses",
            lambda: setattr(
                self,
                "analyses",
                [a for a in self.analyses if a.user_id != user.user_id],
            ),
        )
        _run_step(
            "practice_events",
            lambda: setattr(
                self,
                "practice_events",
                [e for e in self.practice_events if e.user_id != user.user_id],
            ),
        )
        _run_step(
            "submissions",
            lambda: setattr(
                self,
                "submissions",
                [s for s in self.submissions if s.user_id != user.user_id],
            ),
        )
        _run_step(
            "user_problem_status",
            lambda: [
                self.user_problem_status.pop(k)
                for k in list(self.user_problem_status.keys())
                if k[0] == user.user_id
            ],
        )
        _run_step(
            "sync_state",
            lambda: [
                self.sync_states.pop(k)
                for k in list(self.sync_states.keys())
                if k[0] == user.user_id
            ],
        )
        _run_step("profiles", lambda: self.profiles.pop(user.user_id, None))

        auth_deleted = False
        if mode == "full_account":
            if self.simulate_auth_delete_failure:
                failed_steps.append("auth_user_delete:simulated_provider_error")
            else:
                auth_deleted = True

        limitations = _build_deletion_limitations(mode=mode, auth_deleted=auth_deleted)
        return AccountDeleteResponse(
            status="partial_failure" if failed_steps else "completed",
            mode="full_account" if mode == "full_account" else "learning_data_only",
            deleted_tables=deleted_tables,
            failed_steps=failed_steps,
            auth_deleted=auth_deleted,
            limitations=limitations,
        )
