"""Typed Pydantic v2 request and response schemas for Sprint 1."""

from datetime import date, datetime
from enum import StrEnum
from typing import Any, Literal
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.analysis.types import (
    AnalysisFinding,
    ExtractedFeatures,
    FeedbackLabel,
    FeedbackTargetType,
    MistakeStatus,
    ParseDiagnostic,
    ParseStatus,
)


class ProblemStatus(StrEnum):
    NEW = "New"
    ATTEMPTED = "Attempted"
    SOLVED = "Solved"
    MASTERED = "Mastered"


class Difficulty(StrEnum):
    EASY = "Easy"
    MEDIUM = "Medium"
    HARD = "Hard"
    UNKNOWN = "Unknown"


class SubmissionOutcome(StrEnum):
    ACCEPTED = "Accepted"
    WRONG_ANSWER = "Wrong Answer"
    TIME_LIMIT_EXCEEDED = "Time Limit Exceeded"
    RUNTIME_ERROR = "Runtime Error"
    COMPILATION_ERROR = "Compilation Error"
    UNKNOWN = "Unknown"


class IndependenceStatus(StrEnum):
    INDEPENDENT = "independent"
    HINT_ASSISTED = "hint_assisted"
    SOLUTION_ASSISTED = "solution_assisted"
    EXTERNAL_HELP = "external_help"


class PreferredLanguage(StrEnum):
    CPP = "cpp"
    PYTHON = "python"
    TYPESCRIPT = "typescript"
    JAVA = "java"
    OTHER = "other"


class ProfileResponse(BaseModel):
    user_id: UUID
    display_name: str | None = None
    timezone: str = "UTC"
    daily_workload_limit: int = 3
    preferred_language: PreferredLanguage = PreferredLanguage.CPP
    created_at: datetime
    updated_at: datetime


class ProfileUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    display_name: str | None = Field(default=None, max_length=100)
    timezone: str | None = Field(default=None, min_length=1, max_length=64)
    daily_workload_limit: int | None = Field(default=None, ge=1, le=20)
    preferred_language: PreferredLanguage | None = None

    @field_validator("timezone")
    @classmethod
    def validate_timezone(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        try:
            ZoneInfo(cleaned)
        except ZoneInfoNotFoundError as exc:
            raise ValueError("Invalid IANA timezone identifier.") from exc
        return cleaned


class ConceptSummary(BaseModel):
    id: UUID
    key: str
    name: str
    description: str | None = None


class ProblemSummary(BaseModel):
    id: UUID
    provider: str
    external_id: str
    slug: str
    title: str
    difficulty: Difficulty
    external_url: str | None = None
    concepts: list[ConceptSummary] = Field(default_factory=list)
    user_status: ProblemStatus = ProblemStatus.NEW


class ProblemDetail(ProblemSummary):
    metadata: dict[str, Any] = Field(default_factory=dict)
    first_attempted_at: datetime | None = None
    last_attempted_at: datetime | None = None
    mastered_at: datetime | None = None


class ProblemListResponse(BaseModel):
    items: list[ProblemSummary]
    total: int
    limit: int
    offset: int


class SubmissionCreate(BaseModel):
    """Manual submission record. Option C: never accepts or stores raw source code."""

    model_config = ConfigDict(extra="forbid")

    problem_id: UUID | None = None
    problem_slug: str | None = Field(default=None, min_length=1, max_length=200)
    provider: str = Field(default="manual", min_length=1, max_length=40)
    external_submission_id: str | None = Field(default=None, min_length=1, max_length=128)
    language: str = Field(default="cpp", min_length=1, max_length=40)
    outcome: SubmissionOutcome = SubmissionOutcome.UNKNOWN
    submitted_at: datetime | None = None
    metadata: dict[str, Any] = Field(default_factory=dict)


class SubmissionResponse(BaseModel):
    id: UUID
    user_id: UUID
    problem_id: UUID
    provider: str
    external_submission_id: str | None = None
    language: str
    outcome: SubmissionOutcome
    submitted_at: datetime
    ingestion_status: str
    metadata: dict[str, Any] = Field(default_factory=dict)
    created_at: datetime
    deduplicated: bool = False


class SubmissionListResponse(BaseModel):
    items: list[SubmissionResponse]
    total: int
    limit: int
    offset: int


class JsonImportItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    problem_slug: str = Field(min_length=1, max_length=200)
    problem_title: str | None = Field(default=None, max_length=250)
    difficulty: Difficulty = Difficulty.UNKNOWN
    external_submission_id: str | None = Field(default=None, max_length=128)
    language: str | None = Field(default=None, max_length=40)
    outcome: str | None = Field(default=None, max_length=64)
    submitted_at: datetime | None = None
    metadata: dict[str, Any] = Field(default_factory=dict)


class JsonImportRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    provider: str = Field(default="json_import", min_length=1, max_length=40)
    items: list[JsonImportItem] = Field(min_length=1, max_length=200)


class JsonImportResponse(BaseModel):
    imported_count: int
    duplicate_count: int
    failed_count: int
    errors: list[str] = Field(default_factory=list)
    submissions: list[SubmissionResponse] = Field(default_factory=list)


class SyncRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    username: str | None = Field(default=None, min_length=1, max_length=64)
    limit: int = Field(default=50, ge=1, le=50)
    cursor: str | None = Field(default=None, max_length=256)
    items: list[JsonImportItem] = Field(default_factory=list, max_length=200)
    simulate_failure: bool = False


class SyncResponse(BaseModel):
    provider: str
    status: str
    cursor: str | None = None
    imported_count: int
    duplicate_count: int
    message: str


class PracticeEventCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    problem_id: UUID
    submission_id: UUID | None = None
    independence_status: IndependenceStatus
    confidence_score: int = Field(ge=1, le=5)
    hints_used_count: int = Field(default=0, ge=0, le=50)
    editorial_viewed: bool = False
    solution_viewed: bool = False
    external_help_used: bool = False
    can_explain_approach: bool | None = None
    can_explain_complexity: bool | None = None
    can_explain_edge_cases: bool | None = None
    notes: str | None = Field(default=None, max_length=2000)

    @model_validator(mode="after")
    def validate_independence_flags(self) -> "PracticeEventCreate":
        if self.independence_status == IndependenceStatus.INDEPENDENT and (
            self.hints_used_count > 0
            or self.editorial_viewed
            or self.solution_viewed
            or self.external_help_used
        ):
            raise ValueError(
                "independent status cannot be combined with hints, editorial, "
                "solution, or external help."
            )
        return self


class PracticeEventResponse(BaseModel):
    id: UUID
    user_id: UUID
    problem_id: UUID
    submission_id: UUID | None = None
    independence_status: IndependenceStatus
    confidence_score: int
    hints_used_count: int
    editorial_viewed: bool
    solution_viewed: bool
    external_help_used: bool
    can_explain_approach: bool | None = None
    can_explain_complexity: bool | None = None
    can_explain_edge_cases: bool | None = None
    notes: str | None = None
    created_at: datetime


class ConceptListResponse(BaseModel):
    items: list[ConceptSummary]


class PracticeEventListResponse(BaseModel):
    items: list[PracticeEventResponse]
    total: int
    limit: int
    offset: int


class SyncStateResponse(BaseModel):
    provider: str
    cursor: str | None = None
    status: str
    last_error: str | None = None
    last_synced_at: datetime | None = None
    updated_at: datetime | None = None


class SyncStateListResponse(BaseModel):
    items: list[SyncStateResponse]


class AnalyseSubmissionRequest(BaseModel):
    """Explicit analysis trigger payload. Option C: source_code is disposed after parsing."""

    model_config = ConfigDict(extra="forbid")

    source_code: str = Field(min_length=1, max_length=65_536)
    language: str | None = Field(default=None, min_length=1, max_length=32)


class FeedbackResponse(BaseModel):
    id: UUID
    user_id: UUID
    target_type: FeedbackTargetType
    target_id: UUID
    finding_key: str = ""
    label: FeedbackLabel
    note: str | None = None
    consent_for_eval: bool = False
    created_at: datetime
    updated_at: datetime


class FeedbackCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    target_type: FeedbackTargetType
    target_id: UUID
    finding_key: str = Field(default="", max_length=120)
    label: FeedbackLabel
    note: str | None = Field(default=None, max_length=1000)
    consent_for_eval: bool = False


class DetectedMistakeResponse(BaseModel):
    id: UUID
    user_id: UUID
    pattern_code: str
    pattern_label: str | None = None
    pattern_category: str | None = None
    pattern_description: str | None = None
    status: MistakeStatus
    occurrence_count: int
    distinct_submission_count: int
    consecutive_clean_count: int
    first_submission_id: UUID
    latest_submission_id: UUID
    latest_analysis_id: UUID
    evidence_entries: list[dict[str, Any]] = Field(default_factory=list)
    transition_history: list[dict[str, Any]] = Field(default_factory=list)
    confidence: float
    first_detected_at: datetime
    last_detected_at: datetime
    updated_at: datetime


class MistakeListResponse(BaseModel):
    recurring: list[DetectedMistakeResponse]
    observing: list[DetectedMistakeResponse]
    total_recurring: int
    total_observing: int


class SubmissionAnalysisResponse(BaseModel):
    id: UUID
    user_id: UUID
    submission_id: UUID
    problem_id: UUID
    language: str
    analyser_version: str
    rule_set_version: str
    code_sha256: str
    code_bytes: int
    line_count: int
    parse_status: ParseStatus
    parse_errors: list[ParseDiagnostic] = Field(default_factory=list)
    features: ExtractedFeatures
    findings: list[AnalysisFinding] = Field(default_factory=list)
    limitations: list[str] = Field(default_factory=list)
    confidence: float
    created_at: datetime
    submission_outcome: SubmissionOutcome | None = None
    related_historical_mistakes: list[DetectedMistakeResponse] = Field(default_factory=list)
    feedback: list[FeedbackResponse] = Field(default_factory=list)


class SubmissionAnalysisHistoryResponse(BaseModel):
    submission: SubmissionResponse
    latest: SubmissionAnalysisResponse | None = None
    history: list[SubmissionAnalysisResponse] = Field(default_factory=list)
    feedback: list[FeedbackResponse] = Field(default_factory=list)
    llm_feedback: list["LlmFeedbackResponse"] = Field(default_factory=list)
    llm_enabled: bool = False


class MasteryState(StrEnum):
    INSUFFICIENT_EVIDENCE = "insufficient_evidence"
    WEAK = "weak"
    DEVELOPING = "developing"
    PROFICIENT = "proficient"
    STRONG = "strong"


class ActionType(StrEnum):
    SAME_PROBLEM_RECALL = "same_problem_recall"
    CONCEPT_REVISION = "concept_revision"
    TRANSFER_PRACTICE = "transfer_practice"
    EXPLANATION_PRACTICE = "explanation_practice"


class RecommendationStatus(StrEnum):
    PENDING = "pending"
    IN_PROGRESS = "in_progress"
    COMPLETED = "completed"
    SKIPPED = "skipped"
    DEFERRED = "deferred"
    SUPERSEDED = "superseded"


class TopicTagMappingRow(BaseModel):
    provider: str
    tag_slug: str
    tag_name: str
    concept_id: UUID | None = None
    concept_key: str | None = None
    priority: int = 100
    is_active: bool = True


class MasteryEvidenceItem(BaseModel):
    id: UUID | None = None
    problem_id: UUID
    concept_id: UUID | None = None
    source_type: str
    source_id: UUID
    event_at: datetime
    signal_kind: str
    weight: float
    payload: dict[str, Any] = Field(default_factory=dict)
    rule_version: str


class ConceptMasterySummary(BaseModel):
    concept_id: UUID
    concept_key: str
    concept_name: str
    description: str | None = None
    mastery_state: MasteryState = MasteryState.INSUFFICIENT_EVIDENCE
    confidence: float | None = None
    evidence_count: int = 0
    verified_evidence_count: int = 0
    unreflected_accepted_count: int = 0
    distinct_problem_count: int = 0
    last_assessed_at: datetime | None = None
    rule_version: str = "mastery-0.1.0"
    evidence_summary: dict[str, Any] = Field(default_factory=dict)
    mapped_problem_count: int = 0
    active_mistake_count: int = 0


class ConceptMasteryHistoryEntry(BaseModel):
    id: UUID
    previous_state: MasteryState | None = None
    new_state: MasteryState
    reason: str
    evidence_refs: list[str] = Field(default_factory=list)
    rule_version: str
    trigger_source_type: str | None = None
    trigger_source_id: UUID | None = None
    recorded_at: datetime


class LearnerProfileResponse(BaseModel):
    user_id: UUID
    insufficient_evidence_count: int
    weak_count: int
    developing_count: int
    proficient_count: int
    strong_count: int
    concepts: list[ConceptMasterySummary] = Field(default_factory=list)
    active_mistake_patterns: list[DetectedMistakeResponse] = Field(default_factory=list)
    mastered_problem_count: int = 0
    solved_problem_count: int = 0


class ConceptDetailResponse(BaseModel):
    concept: ConceptSummary
    mastery: ConceptMasterySummary
    history: list[ConceptMasteryHistoryEntry] = Field(default_factory=list)
    recent_evidence: list[MasteryEvidenceItem] = Field(default_factory=list)
    problems: list[ProblemSummary] = Field(default_factory=list)
    related_mistakes: list[DetectedMistakeResponse] = Field(default_factory=list)


class RecommendationResponse(BaseModel):
    id: UUID
    user_id: UUID
    problem_id: UUID | None = None
    problem_slug: str | None = None
    problem_title: str | None = None
    problem_difficulty: Difficulty | None = None
    external_url: str | None = None
    concept_id: UUID | None = None
    concept_key: str | None = None
    concept_name: str | None = None
    action_type: ActionType
    status: RecommendationStatus
    priority_tier: int
    priority_score: float
    reason: str
    evidence_refs: list[str] = Field(default_factory=list)
    algorithm_due_at: datetime | None = None
    scheduled_for_date: date
    manual_pulled: bool = False
    is_exploratory: bool = False
    started_at: datetime | None = None
    completed_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class WorkoutResponse(BaseModel):
    daily_workload_limit: int
    due_today: list[RecommendationResponse] = Field(default_factory=list)
    overdue_backlog: list[RecommendationResponse] = Field(default_factory=list)
    overdue_count: int = 0
    due_today_count: int = 0
    completed_today_count: int = 0
    remaining_capacity: int = 0
    empty_state_message: str | None = None
    timezone: str = "UTC"


class RecommendationPullRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    count: int = Field(default=1, ge=1, le=5)


class RecommendationActionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    submission_id: UUID | None = None
    practice_event_id: UUID | None = None
    defer_until: date | None = None
    skip_reason: str | None = Field(default=None, max_length=240)
    notes: str | None = Field(default=None, max_length=1000)


class AnalyticsDailyPoint(BaseModel):
    date: str
    submissions: int = 0
    accepted: int = 0
    reflections: int = 0


class AnalyticsResponse(BaseModel):
    window_days: int
    timezone: str
    problem_status_counts: dict[str, int] = Field(default_factory=dict)
    concept_mastery_counts: dict[str, int] = Field(default_factory=dict)
    mistake_lifecycle_counts: dict[str, int] = Field(default_factory=dict)
    solve_independence_breakdown: dict[str, int] = Field(default_factory=dict)
    recommendation_outcomes: dict[str, int] = Field(default_factory=dict)
    daily_series: list[AnalyticsDailyPoint] = Field(default_factory=list)


class LlmIssueItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    line_start: int | None = Field(default=None, ge=1)
    line_end: int | None = Field(default=None, ge=1)
    category: str = Field(min_length=1, max_length=60)
    severity: Literal["low", "medium", "high"] | None = None
    confidence: float | None = Field(default=None, ge=0.0, le=1.0)
    evidence_refs: list[str] = Field(default_factory=list, max_length=6)
    title: str = Field(min_length=1, max_length=120)
    explanation: str = Field(min_length=1, max_length=600)
    causal_explanation: str | None = Field(default=None, max_length=600)
    suggestion: str = Field(min_length=1, max_length=600)


class LlmStructuredFeedback(BaseModel):
    model_config = ConfigDict(extra="forbid")

    summary: str = Field(min_length=1, max_length=800)
    prerequisite_check: str | None = Field(default=None, max_length=500)
    root_cause_hypothesis: str | None = Field(default=None, max_length=600)
    time_complexity_note: str = Field(min_length=1, max_length=400)
    space_complexity_note: str = Field(min_length=1, max_length=400)
    readability_and_style: list[str] = Field(default_factory=list, max_length=8)
    edge_cases: list[str] = Field(default_factory=list, max_length=8)
    issues: list[LlmIssueItem] = Field(default_factory=list, max_length=10)
    study_next: str = Field(min_length=1, max_length=400)
    advisory_note: str = Field(
        default=(
            "Qualitative feedback is advisory and independent of deterministic concept mastery."
        ),
        max_length=300,
    )


LlmFeedbackStatus = Literal["succeeded", "failed", "timeout", "rate_limited", "validation_failed"]


class LlmFeedbackResponse(BaseModel):
    id: UUID
    user_id: UUID
    submission_id: UUID
    analysis_id: UUID
    code_sha256: str
    llm_provider: str
    llm_model_version: str
    prompt_version: str
    status: LlmFeedbackStatus
    feedback: LlmStructuredFeedback | None = None
    error_code: str | None = None
    consent_confirmed: bool
    input_tokens: int | None = None
    output_tokens: int | None = None
    latency_ms: int | None = None
    payload_bytes: int | None = None
    correlation_id: str | None = None
    created_at: datetime
    cached: bool = False


class AnalyseLlmRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    analysis_id: UUID
    source_code: str = Field(min_length=1, max_length=65_536)
    consent_confirmed: Literal[True]
    force_refresh: bool = False


class KnowledgeSourceType(StrEnum):
    DSA_CURATED = "dsa_curated"
    INTERVIEW_RUBRIC = "interview_rubric"
    VERIFIED_FINDING = "verified_finding"
    AGGREGATED_MISTAKE = "aggregated_mistake"


class KnowledgeChunkResponse(BaseModel):
    id: UUID
    user_id: UUID | None = None
    source_type: KnowledgeSourceType
    source_id: str | None = None
    category: str
    title: str | None = None
    content: str
    content_hash: str
    metadata: dict[str, Any] = Field(default_factory=dict)
    embedding_model: str
    embedding_version: str
    is_verified: bool
    created_at: datetime
    updated_at: datetime


class KnowledgeChunkListResponse(BaseModel):
    items: list[KnowledgeChunkResponse]
    total: int
    limit: int
    offset: int


class KnowledgeIndexRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    include_analyses: bool = True
    include_mistakes: bool = True
    submission_id: UUID | None = None


class KnowledgeIndexResponse(BaseModel):
    status: str
    indexed_count: int
    skipped_existing_count: int
    failed_count: int
    embedding_model: str
    embedding_dimension: int
    message: str


class MentorSessionStatus(StrEnum):
    ACTIVE = "active"
    COMPLETED = "completed"
    ABANDONED = "abandoned"


class MentorSessionType(StrEnum):
    HINT = "hint"
    CHAT = "chat"


class MentorMessageRole(StrEnum):
    USER = "user"
    MENTOR = "mentor"


class MentorEvidenceSourceType(StrEnum):
    KNOWLEDGE_CHUNK = "knowledge_chunk"
    SUBMISSION_ANALYSIS = "submission_analysis"
    MISTAKE_PATTERN = "mistake_pattern"
    CONCEPT_MASTERY = "concept_mastery"


class MentorEvidenceItem(BaseModel):
    source_type: MentorEvidenceSourceType
    source_id: str
    label: str = Field(min_length=1, max_length=240)
    excerpt: str = Field(min_length=1, max_length=600)


class MentorGuardrailFlags(BaseModel):
    leakage_blocked_and_rewritten: bool = False
    sparse_only_retrieval: bool = False
    degraded_fallback: bool = False
    unverified_citations_stripped: bool = False


class HybridRetrievedChunk(BaseModel):
    chunk_id: UUID
    user_id: UUID | None = None
    source_type: KnowledgeSourceType
    source_id: str | None = None
    category: str
    title: str | None = None
    content: str
    metadata: dict[str, Any] = Field(default_factory=dict)
    is_verified: bool
    dense_rank: int | None = None
    sparse_rank: int | None = None
    rrf_score: float
    rerank_score: float = 0.0
    updated_at: datetime


class MentorSessionResponse(BaseModel):
    id: UUID
    user_id: UUID
    problem_id: UUID | None = None
    submission_id: UUID | None = None
    session_type: MentorSessionType = MentorSessionType.HINT
    title: str | None = None
    concept_key: str | None = None
    current_hint_level: int = Field(ge=1, le=5)
    status: MentorSessionStatus
    created_at: datetime
    updated_at: datetime


class MentorMessageResponse(BaseModel):
    id: UUID
    session_id: UUID
    user_id: UUID
    role: MentorMessageRole
    hint_level: int | None = Field(default=None, ge=1, le=5)
    question_preview: str | None = None
    response_payload: dict[str, Any] = Field(default_factory=dict)
    cited_chunk_ids: list[UUID] = Field(default_factory=list)
    idempotency_key: UUID | None = None
    model_version: str | None = None
    prompt_version: str | None = None
    latency_ms: int | None = None
    created_at: datetime


class MentorTurnResult(BaseModel):
    session: MentorSessionResponse
    mentor_message: MentorMessageResponse
    idempotent_replay: bool = False


class MentorTurnResponse(BaseModel):
    """Canonical Mentor turn response returned by /api/v1/mentor/hint and /review."""

    session_id: UUID
    message_id: UUID
    problem_id: UUID
    submission_id: UUID | None = None
    hint_level: int = Field(ge=1, le=5)
    max_hint_level: int = 5
    summary: str
    hint: str
    evidence: list[MentorEvidenceItem] = Field(default_factory=list)
    uncertainties: list[str] = Field(default_factory=list)
    next_step_question: str
    solution_revealed: bool = False
    guardrail_flags: MentorGuardrailFlags = Field(default_factory=MentorGuardrailFlags)
    model_version: str
    prompt_version: str = "mentor-v1"
    latency_ms: int = 0
    idempotent_replay: bool = False


class MentorHintRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    problem_id: UUID
    submission_id: UUID | None = None
    session_id: UUID | None = None
    question: str | None = Field(default=None, max_length=1000)
    advance_level: bool = True
    start_new_session: bool = False
    idempotency_key: UUID | None = None


class MentorReviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    problem_id: UUID
    submission_id: UUID | None = None
    session_id: UUID | None = None
    source_code: str = Field(min_length=1, max_length=65_536)
    language: str = Field(default="cpp", min_length=1, max_length=32)
    outcome: SubmissionOutcome | None = None
    question: str | None = Field(default=None, max_length=1000)
    consent_confirmed: Literal[True]
    advance_level: bool = True
    start_new_session: bool = False
    idempotency_key: UUID | None = None


class MentorAskHistoryTurn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    role: MentorMessageRole
    text: str = Field(min_length=1, max_length=600)


class MentorAskRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    question: str = Field(min_length=3, max_length=1000)
    session_id: UUID | None = None
    concept_key: str | None = Field(default=None, max_length=80)
    problem_id: UUID | None = None
    history: list[MentorAskHistoryTurn] = Field(default_factory=list, max_length=6)
    idempotency_key: UUID | None = None


class MentorAskResponse(BaseModel):
    """Response from global cross-concept Hybrid RAG Q&A chat."""

    session_id: UUID | None = None
    session_title: str | None = None
    answer: str
    key_points: list[str] = Field(default_factory=list)
    evidence: list[MentorEvidenceItem] = Field(default_factory=list)
    uncertainties: list[str] = Field(default_factory=list)
    follow_up_question: str
    guardrail_flags: MentorGuardrailFlags = Field(default_factory=MentorGuardrailFlags)
    model_version: str
    prompt_version: str = "rag-qa-v1"
    latency_ms: int = 0


class MentorSessionUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: Literal[MentorSessionStatus.COMPLETED, MentorSessionStatus.ABANDONED] | None = None
    title: str | None = Field(default=None, min_length=1, max_length=80)

    @model_validator(mode="after")
    def _require_any_field(self) -> "MentorSessionUpdateRequest":
        if self.status is None and self.title is None:
            raise ValueError("Provide at least one of status or title to update.")
        return self


class MentorSessionListResponse(BaseModel):
    items: list[MentorSessionResponse]
    total: int


class MentorSessionDetailResponse(BaseModel):
    session: MentorSessionResponse
    messages: list[MentorMessageResponse]
    citations: list[KnowledgeChunkResponse] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# Sprint 6 — Interview Readiness, Problem Resolve, Extension Pairing, Export & Deletion
# ---------------------------------------------------------------------------


class ReadinessDimensionKey(StrEnum):
    APPROACH_SELECTION = "approach_selection"
    CORRECTNESS_REASONING = "correctness_reasoning"
    COMPLEXITY_REASONING = "complexity_reasoning"
    EDGE_CASE_HANDLING = "edge_case_handling"
    CODE_READABILITY = "code_readability"
    DECOMPOSITION = "decomposition"
    INDEPENDENCE = "independence"
    COMMUNICATION = "communication"


class ReadinessStatus(StrEnum):
    INSUFFICIENT_EVIDENCE = "insufficient_evidence"
    NEEDS_WORK = "needs_work"
    DEVELOPING = "developing"
    READY = "ready"


class ReadinessSourceTrigger(StrEnum):
    WEB_EXPLANATION = "web_explanation"
    EXTENSION_EXPLAIN = "extension_explain"
    PORTFOLIO_SYNC = "portfolio_sync"
    RECALCULATION = "recalculation"


class ReadinessDimensionFeedback(BaseModel):
    dimension: ReadinessDimensionKey
    label: str
    rubric_description: str
    status: ReadinessStatus
    score: int | None = Field(default=None, ge=0, le=4)
    evidence_count: int = Field(default=0, ge=0)
    strengths: list[str] = Field(default_factory=list)
    gaps: list[str] = Field(default_factory=list)
    recommended_next_action: str
    evidence_refs: list[str] = Field(default_factory=list)


class ReadinessAssessRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    problem_id: UUID | None = None
    problem_slug: str | None = Field(default=None, min_length=1, max_length=160)
    problem_title: str | None = Field(default=None, min_length=1, max_length=200)
    submission_id: UUID | None = None
    source_trigger: ReadinessSourceTrigger = ReadinessSourceTrigger.WEB_EXPLANATION
    approach_summary: str | None = Field(default=None, max_length=2000)
    correctness_invariant: str | None = Field(default=None, max_length=2000)
    time_complexity: str | None = Field(default=None, max_length=300)
    space_complexity: str | None = Field(default=None, max_length=300)
    edge_cases: list[str] = Field(default_factory=list, max_length=12)
    communication_notes: str | None = Field(default=None, max_length=2000)
    source_code: str | None = Field(default=None, max_length=65_536)
    language: str = Field(default="cpp", min_length=1, max_length=32)
    consent_confirmed: bool = False

    @model_validator(mode="after")
    def validate_target_and_code_consent(self) -> "ReadinessAssessRequest":
        if not self.problem_id and not (self.problem_slug and self.problem_slug.strip()):
            raise ValueError("Either problem_id or problem_slug is required.")
        if self.source_code is not None and self.source_code.strip() and not self.consent_confirmed:
            raise ValueError(
                "consent_confirmed must be true when submitting transient source_code."
            )
        has_explanation = any(
            [
                bool(self.approach_summary and self.approach_summary.strip()),
                bool(self.correctness_invariant and self.correctness_invariant.strip()),
                bool(self.time_complexity and self.time_complexity.strip()),
                bool(self.space_complexity and self.space_complexity.strip()),
                bool(any(item.strip() for item in self.edge_cases)),
                bool(self.communication_notes and self.communication_notes.strip()),
            ]
        )
        if not has_explanation and not (self.source_code and self.source_code.strip()):
            raise ValueError("Provide explanation notes or consented source_code to assess.")
        return self


class ReadinessAssessmentRecord(BaseModel):
    id: UUID
    user_id: UUID
    problem_id: UUID | None = None
    submission_id: UUID | None = None
    assessment_scope: Literal["overall", "problem_explanation"]
    source_trigger: ReadinessSourceTrigger
    rubric_version: str
    dimension_scores: dict[str, dict[str, Any]] = Field(default_factory=dict)
    explanation_summary: dict[str, Any] = Field(default_factory=dict)
    strengths: list[str] = Field(default_factory=list)
    gaps: list[str] = Field(default_factory=list)
    recommended_actions: list[str] = Field(default_factory=list)
    disclaimer: str
    created_at: datetime
    updated_at: datetime


class ReadinessOverviewResponse(BaseModel):
    rubric_version: str
    disclaimer: str
    ready_count: int = 0
    developing_count: int = 0
    needs_work_count: int = 0
    insufficient_evidence_count: int = 8
    dimensions: list[ReadinessDimensionFeedback]
    recent_assessments: list[ReadinessAssessmentRecord] = Field(default_factory=list)
    latest_assessment: ReadinessAssessmentRecord | None = None


class ProblemResolveRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    provider: str = Field(default="leetcode", min_length=1, max_length=40)
    problem_slug: str = Field(min_length=1, max_length=160)
    title: str | None = Field(default=None, min_length=1, max_length=200)
    difficulty: Difficulty = Difficulty.UNKNOWN


class ExtensionPairingCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code_id_hash: str = Field(pattern=r"^[0-9a-f]{64}$")
    encrypted_session: str = Field(min_length=1, max_length=16_384)
    iv: str = Field(min_length=1, max_length=128)


class ExtensionPairingCreateResponse(BaseModel):
    id: UUID
    expires_at: datetime


class ExtensionPairingClaimRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code_id: str = Field(min_length=16, max_length=256)


class ExtensionPairingClaimResponse(BaseModel):
    encrypted_session: str
    iv: str
    expires_at: datetime


class AccountExportResponse(BaseModel):
    export_version: str = "export-v1"
    exported_at: datetime
    user_id: UUID
    privacy_note: str = (
        "Includes Trackwise structured learning records and mentor message summaries. "
        "Raw source code submissions are never persisted or included."
    )
    profile: ProfileResponse | None = None
    problem_statuses: list[dict[str, Any]] = Field(default_factory=list)
    submissions: list[SubmissionResponse] = Field(default_factory=list)
    submission_analyses: list[SubmissionAnalysisResponse] = Field(default_factory=list)
    detected_mistakes: list[DetectedMistakeResponse] = Field(default_factory=list)
    practice_events: list[PracticeEventResponse] = Field(default_factory=list)
    concept_mastery: list[ConceptMasterySummary] = Field(default_factory=list)
    concept_mastery_history: list[ConceptMasteryHistoryEntry] = Field(default_factory=list)
    recommendations: list[RecommendationResponse] = Field(default_factory=list)
    recommendation_outcomes: list[dict[str, Any]] = Field(default_factory=list)
    mentor_sessions: list[MentorSessionResponse] = Field(default_factory=list)
    mentor_messages: list[MentorMessageResponse] = Field(default_factory=list)
    readiness_assessments: list[ReadinessAssessmentRecord] = Field(default_factory=list)
    feedback_labels: list[FeedbackResponse] = Field(default_factory=list)
    sync_states: list[SyncStateResponse] = Field(default_factory=list)


class AccountDeleteRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    confirmation_text: Literal["DELETE MY ACCOUNT"]
    mode: Literal["full_account", "learning_data_only"] = "full_account"


class AccountDeleteResponse(BaseModel):
    status: Literal["completed", "partial_failure"]
    mode: Literal["full_account", "learning_data_only"]
    deleted_tables: list[str] = Field(default_factory=list)
    failed_steps: list[str] = Field(default_factory=list)
    auth_deleted: bool = False
    limitations: list[str] = Field(default_factory=list)


SubmissionAnalysisHistoryResponse.model_rebuild()
