"""In-memory TrackwiseStore fake for isolated unit and API contract tests."""

import math
import re
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from typing import Any
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import HTTPException, status

from app.analysis.recurrence import MistakeStateSnapshot
from app.analysis.types import AnalysisArtifact, FeedbackTargetType
from app.auth import AuthenticatedUser
from app.schemas import (
    AccountDeleteResponse,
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
    SubmissionAnalysisResponse,
    SubmissionOutcome,
    SubmissionResponse,
    SyncStateResponse,
    TopicTagMappingRow,
)
from app.storage import (
    _as_datetime,
    _build_deletion_limitations,
    _derive_problem_status,
    _detected_to_snapshot,
    _row_to_knowledge_chunk,
    _row_to_recommendation,
)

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
            if submission_id is not None and not any(
                s.id == submission_id and s.user_id == user.user_id for s in self.submissions
            ):
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Submission not found.",
                )
            if practice_event_id is not None and not any(
                e.id == practice_event_id and e.user_id == user.user_id
                for e in self.practice_events
            ):
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Practice event not found.",
                )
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
