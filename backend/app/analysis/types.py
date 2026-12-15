"""Typed domain structures for deterministic source code analysis."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

ParseStatus = Literal["parsed", "partial_syntax_error", "unsupported_language"]
Severity = Literal["info", "warning", "high"]
MistakeStatus = Literal["observing", "open", "improving", "resolved", "reopened"]
FeedbackTargetType = Literal[
    "analysis", "finding", "mistake_pattern", "recommendation", "llm_feedback"
]
FeedbackLabel = Literal["useful", "incorrect", "not_applicable"]

ANALYSER_VERSION = "cpp-ts-0.1.0"
RULE_SET_VERSION = "rules-0.1.0"


class ParseDiagnostic(BaseModel):
    model_config = ConfigDict(extra="forbid")

    line: int = Field(ge=1)
    column: int = Field(ge=1)
    end_line: int = Field(ge=1)
    message: str
    snippet_hint: str = ""


class ExtractedFeatures(BaseModel):
    model_config = ConfigDict(extra="forbid")

    function_count: int = Field(default=0, ge=0)
    max_function_lines: int = Field(default=0, ge=0)
    max_loop_depth: int = Field(default=0, ge=0)
    loop_count: int = Field(default=0, ge=0)
    max_branch_depth: int = Field(default=0, ge=0)
    recursive_functions: list[str] = Field(default_factory=list)
    has_recursion_base_case_guard: bool | None = None
    subscript_access_count: int = Field(default=0, ge=0)
    nested_scan_count: int = Field(default=0, ge=0)
    repeated_call_in_loop_count: int = Field(default=0, ge=0)
    size_subtraction_without_guard_count: int = Field(default=0, ge=0)
    single_letter_non_loop_identifiers: list[str] = Field(default_factory=list)
    comment_lines: int = Field(default=0, ge=0)
    code_lines: int = Field(default=0, ge=0)


class AnalysisFinding(BaseModel):
    model_config = ConfigDict(extra="forbid")

    finding_key: str = Field(min_length=1, max_length=120)
    pattern_code: str = Field(min_length=1, max_length=80)
    severity: Severity
    line_start: int | None = Field(default=None, ge=1)
    line_end: int | None = Field(default=None, ge=1)
    observed_evidence: str = Field(min_length=1)
    inferred_risk: str = Field(min_length=1)
    uncertainty_note: str = Field(min_length=1)
    confidence: float = Field(ge=0.0, le=1.0)


class AnalysisArtifact(BaseModel):
    """Pure output of deterministic code parsing and rule evaluation."""

    model_config = ConfigDict(extra="forbid")

    language: str
    analyser_version: str
    rule_set_version: str
    code_sha256: str = Field(min_length=64, max_length=64)
    code_bytes: int = Field(ge=1)
    line_count: int = Field(ge=1)
    parse_status: ParseStatus
    parse_errors: list[ParseDiagnostic] = Field(default_factory=list)
    features: ExtractedFeatures
    findings: list[AnalysisFinding] = Field(default_factory=list)
    limitations: list[str] = Field(default_factory=list)
    confidence: float = Field(ge=0.0, le=1.0)
