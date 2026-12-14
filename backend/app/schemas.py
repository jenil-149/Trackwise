"""Typed Pydantic v2 request and response schemas for Sprint 1."""

from datetime import datetime
from enum import StrEnum
from typing import Any
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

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
    limit: int = Field(default=20, ge=1, le=20)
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
