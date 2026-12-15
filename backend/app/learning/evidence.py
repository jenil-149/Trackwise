"""Traceable mastery evidence ledger builder for deterministic mastery evaluation."""

from __future__ import annotations

from datetime import UTC
from uuid import UUID

from app.schemas import (
    DetectedMistakeResponse,
    MasteryEvidenceItem,
    PracticeEventResponse,
    ProblemSummary,
    SubmissionAnalysisResponse,
    SubmissionOutcome,
    SubmissionResponse,
)

MASTERY_RULE_VERSION = "mastery-0.1.0"

_SOURCE_ORDER: dict[str, int] = {
    "submission": 1,
    "analysis": 2,
    "practice_event": 3,
    "mistake_transition": 4,
    "recommendation_outcome": 5,
}


def build_evidence_events_for_user(
    *,
    problems_by_id: dict[UUID, ProblemSummary],
    submissions: list[SubmissionResponse],
    practice_events: list[PracticeEventResponse],
    analyses: list[SubmissionAnalysisResponse],
    mistakes: list[DetectedMistakeResponse],
) -> list[MasteryEvidenceItem]:
    """Convert raw learner interactions into a chronologically sortable evidence ledger."""
    reflected_submission_ids = {
        pe.submission_id for pe in practice_events if pe.submission_id is not None
    }
    events: list[MasteryEvidenceItem] = []

    for sub in submissions:
        problem = problems_by_id.get(sub.problem_id)
        concept_ids: list[UUID | None] = (
            [c.id for c in problem.concepts] if problem and problem.concepts else [None]
        )
        if sub.outcome == SubmissionOutcome.ACCEPTED:
            is_reflected = sub.id in reflected_submission_ids
            signal_kind = "accepted_with_reflection" if is_reflected else "accepted_unreflected"
            weight = 0.65 if is_reflected else 0.35
        elif sub.outcome in {
            SubmissionOutcome.WRONG_ANSWER,
            SubmissionOutcome.TIME_LIMIT_EXCEEDED,
            SubmissionOutcome.RUNTIME_ERROR,
            SubmissionOutcome.COMPILATION_ERROR,
        }:
            signal_kind = "unsuccessful_attempt"
            weight = 0.70 if sub.outcome == SubmissionOutcome.WRONG_ANSWER else 0.55
        else:
            signal_kind = "unknown_outcome"
            weight = 0.15

        payload = {
            "provider": sub.provider,
            "outcome": sub.outcome.value,
            "language": sub.language,
            "reflected": sub.id in reflected_submission_ids,
        }
        for concept_id in concept_ids:
            events.append(
                MasteryEvidenceItem(
                    problem_id=sub.problem_id,
                    concept_id=concept_id,
                    source_type="submission",
                    source_id=sub.id,
                    event_at=sub.submitted_at,
                    signal_kind=signal_kind,
                    weight=weight,
                    payload=payload,
                    rule_version=MASTERY_RULE_VERSION,
                )
            )

    for pe in practice_events:
        problem = problems_by_id.get(pe.problem_id)
        concept_ids = [c.id for c in problem.concepts] if problem and problem.concepts else [None]
        clean_indep = (
            pe.independence_status.value == "independent"
            and pe.hints_used_count == 0
            and not pe.editorial_viewed
            and not pe.solution_viewed
            and not pe.external_help_used
        )
        explained_ok = (
            pe.can_explain_approach is not False
            and pe.can_explain_complexity is not False
            and pe.can_explain_edge_cases is not False
        )
        if clean_indep and pe.confidence_score >= 4 and explained_ok:
            signal_kind = "verified_independent_reflection"
            weight = 1.0
        elif clean_indep:
            signal_kind = "independent_partial_confidence"
            weight = 0.75
        else:
            signal_kind = "assisted_reflection"
            weight = 0.45 if pe.independence_status.value == "hint_assisted" else 0.30

        payload = {
            "independence_status": pe.independence_status.value,
            "confidence_score": pe.confidence_score,
            "hints_used_count": pe.hints_used_count,
            "editorial_viewed": pe.editorial_viewed,
            "solution_viewed": pe.solution_viewed,
            "external_help_used": pe.external_help_used,
            "can_explain_approach": pe.can_explain_approach,
            "can_explain_complexity": pe.can_explain_complexity,
            "can_explain_edge_cases": pe.can_explain_edge_cases,
            "submission_id": str(pe.submission_id) if pe.submission_id else None,
        }
        for concept_id in concept_ids:
            events.append(
                MasteryEvidenceItem(
                    problem_id=pe.problem_id,
                    concept_id=concept_id,
                    source_type="practice_event",
                    source_id=pe.id,
                    event_at=pe.created_at,
                    signal_kind=signal_kind,
                    weight=weight,
                    payload=payload,
                    rule_version=MASTERY_RULE_VERSION,
                )
            )

    for ana in analyses:
        problem = problems_by_id.get(ana.problem_id)
        concept_ids = [c.id for c in problem.concepts] if problem and problem.concepts else [None]
        non_syntax = [f for f in ana.findings if f.pattern_code != "syntax_parse_issue"]
        high_risk = [f for f in non_syntax if f.severity == "high"]
        if ana.parse_status == "parsed" and not non_syntax:
            signal_kind = "clean_ast_analysis"
            weight = 0.50
        elif non_syntax:
            signal_kind = "ast_findings_detected"
            weight = min(1.0, 0.35 + 0.2 * len(non_syntax))
        else:
            signal_kind = "partial_or_unsupported_analysis"
            weight = 0.20

        payload = {
            "submission_id": str(ana.submission_id),
            "parse_status": ana.parse_status,
            "finding_count": len(non_syntax),
            "high_risk_count": len(high_risk),
            "pattern_codes": sorted({f.pattern_code for f in non_syntax}),
        }
        for concept_id in concept_ids:
            events.append(
                MasteryEvidenceItem(
                    problem_id=ana.problem_id,
                    concept_id=concept_id,
                    source_type="analysis",
                    source_id=ana.id,
                    event_at=ana.created_at,
                    signal_kind=signal_kind,
                    weight=weight,
                    payload=payload,
                    rule_version=MASTERY_RULE_VERSION,
                )
            )

    events.sort(
        key=lambda ev: (
            ev.event_at.astimezone(UTC),
            _SOURCE_ORDER.get(ev.source_type, 9),
            str(ev.source_id),
            str(ev.concept_id or ""),
        )
    )
    return events
