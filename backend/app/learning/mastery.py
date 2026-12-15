"""Deterministic Problem Mastery and Concept Mastery calculation engine.

Non-negotiable invariants:
1. Imported Accepted submissions alone NEVER grant Mastered or Proficient/Strong.
2. Problem Activity Status (New/Attempted/Solved/Mastered) stays separate from Concept Mastery
   (insufficient_evidence/weak/developing/proficient/strong).
3. Historical Wrong Answer failures decay smoothly with time and verified progress rather than
   permanently locking a concept in 'weak'.
4. Chronological ordering guarantees identical results regardless of bulk import order.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from app.learning.evidence import MASTERY_RULE_VERSION, build_evidence_events_for_user
from app.schemas import (
    ConceptMasterySummary,
    ConceptSummary,
    DetectedMistakeResponse,
    MasteryEvidenceItem,
    MasteryState,
    PracticeEventResponse,
    ProblemStatus,
    ProblemSummary,
    SubmissionAnalysisResponse,
    SubmissionOutcome,
    SubmissionResponse,
)

_HALF_LIFE_DAYS = 21.0


@dataclass
class MasteryComputationResult:
    evidence_rows: list[dict[str, Any]]
    problem_statuses: list[dict[str, Any]]
    concept_masteries: list[ConceptMasterySummary]
    concept_mastery_rows: list[dict[str, Any]]
    history_rows: list[dict[str, Any]]
    problem_status_by_id: dict[UUID, ProblemStatus] = field(default_factory=dict)


def _active_mistakes_by_problem_and_concept(
    *,
    mistakes: list[DetectedMistakeResponse],
    problems_by_id: dict[UUID, ProblemSummary],
) -> tuple[dict[UUID, list[DetectedMistakeResponse]], dict[str, list[DetectedMistakeResponse]]]:
    by_problem: dict[UUID, list[DetectedMistakeResponse]] = {}
    by_concept_key: dict[str, list[DetectedMistakeResponse]] = {}
    for mistake in mistakes:
        if mistake.status not in {"open", "reopened"}:
            continue
        touched_problems: set[UUID] = set()
        touched_concepts: set[str] = set()
        for entry in mistake.evidence_entries:
            if not isinstance(entry, dict):
                continue
            raw_pid = entry.get("problem_id")
            if raw_pid:
                try:
                    pid = UUID(str(raw_pid))
                    touched_problems.add(pid)
                    if pid in problems_by_id:
                        for c in problems_by_id[pid].concepts:
                            touched_concepts.add(c.key)
                except ValueError:
                    pass
            raw_keys = entry.get("concept_keys") or []
            if isinstance(raw_keys, list):
                for key in raw_keys:
                    if key:
                        touched_concepts.add(str(key))
        for pid in touched_problems:
            by_problem.setdefault(pid, []).append(mistake)
        for key in touched_concepts:
            by_concept_key.setdefault(key, []).append(mistake)
    return by_problem, by_concept_key


def _compute_problem_statuses(
    *,
    submissions: list[SubmissionResponse],
    practice_events: list[PracticeEventResponse],
    analyses: list[SubmissionAnalysisResponse],
    active_mistakes_by_problem: dict[UUID, list[DetectedMistakeResponse]],
) -> tuple[list[dict[str, Any]], dict[UUID, ProblemStatus]]:
    by_problem_events: dict[UUID, list[tuple[datetime, int, str, Any]]] = {}
    for sub in submissions:
        by_problem_events.setdefault(sub.problem_id, []).append(
            (sub.submitted_at.astimezone(UTC), 1, str(sub.id), ("submission", sub))
        )
    for pe in practice_events:
        by_problem_events.setdefault(pe.problem_id, []).append(
            (pe.created_at.astimezone(UTC), 2, str(pe.id), ("practice_event", pe))
        )
    for ana in analyses:
        by_problem_events.setdefault(ana.problem_id, []).append(
            (ana.created_at.astimezone(UTC), 3, str(ana.id), ("analysis", ana))
        )

    rows: list[dict[str, Any]] = []
    status_by_id: dict[UUID, ProblemStatus] = {}
    for problem_id, timeline in by_problem_events.items():
        timeline.sort(key=lambda item: (item[0], item[1], item[2]))
        first_at: datetime | None = None
        last_at: datetime | None = None
        mastered_at: datetime | None = None
        has_accepted = False
        current = ProblemStatus.NEW
        has_active_problem_mistake = bool(active_mistakes_by_problem.get(problem_id))

        for event_at, _ord, _eid, (kind, obj) in timeline:
            if first_at is None or event_at < first_at:
                first_at = event_at
            if last_at is None or event_at > last_at:
                last_at = event_at

            if kind == "submission":
                sub: SubmissionResponse = obj
                if sub.outcome == SubmissionOutcome.ACCEPTED:
                    has_accepted = True
                    if current != ProblemStatus.MASTERED:
                        current = ProblemStatus.SOLVED
                elif sub.outcome in {
                    SubmissionOutcome.WRONG_ANSWER,
                    SubmissionOutcome.TIME_LIMIT_EXCEEDED,
                    SubmissionOutcome.RUNTIME_ERROR,
                    SubmissionOutcome.COMPILATION_ERROR,
                }:
                    if current == ProblemStatus.MASTERED:
                        # Regression demotes Mastered -> Solved so recall practice resumes
                        current = ProblemStatus.SOLVED
                        mastered_at = None
                    elif current == ProblemStatus.NEW:
                        current = ProblemStatus.ATTEMPTED
                else:
                    if current == ProblemStatus.NEW:
                        current = ProblemStatus.ATTEMPTED

            elif kind == "practice_event":
                pe: PracticeEventResponse = obj
                clean_indep = (
                    pe.independence_status.value == "independent"
                    and pe.hints_used_count == 0
                    and not pe.editorial_viewed
                    and not pe.solution_viewed
                    and not pe.external_help_used
                )
                explanations = (
                    pe.can_explain_approach,
                    pe.can_explain_complexity,
                    pe.can_explain_edge_cases,
                )
                explanation_ready = all(flag is not False for flag in explanations) and any(
                    flag is True for flag in explanations
                )
                if (
                    has_accepted
                    and clean_indep
                    and pe.confidence_score >= 4
                    and explanation_ready
                    and not has_active_problem_mistake
                ):
                    current = ProblemStatus.MASTERED
                    mastered_at = event_at
                elif current == ProblemStatus.MASTERED and (
                    pe.confidence_score <= 2 or pe.solution_viewed or pe.external_help_used
                ):
                    current = ProblemStatus.SOLVED
                    mastered_at = None

        status_by_id[problem_id] = current
        rows.append(
            {
                "problem_id": str(problem_id),
                "status": current.value,
                "first_attempted_at": first_at.isoformat() if first_at else None,
                "last_attempted_at": last_at.isoformat() if last_at else None,
                "mastered_at": mastered_at.isoformat() if mastered_at else None,
            }
        )
    return rows, status_by_id


def _classify_concept(
    *,
    concept: ConceptSummary,
    concept_events: list[MasteryEvidenceItem],
    active_mistakes: list[DetectedMistakeResponse],
    mapped_problem_count: int,
    now: datetime,
) -> tuple[ConceptMasterySummary, str]:
    now_utc = now.astimezone(UTC)
    evidence_count = len(concept_events)
    unreflected_accepted_count = sum(
        1 for ev in concept_events if ev.signal_kind == "accepted_unreflected"
    )
    verified_events = [
        ev
        for ev in concept_events
        if ev.source_type == "practice_event" or ev.signal_kind == "clean_ast_analysis"
    ]
    verified_evidence_count = len(verified_events)
    independent_verified_events = [
        ev for ev in concept_events if ev.signal_kind == "verified_independent_reflection"
    ]
    independent_verified_count = len(independent_verified_events)

    distinct_problems = {
        ev.problem_id for ev in concept_events if ev.signal_kind != "unknown_outcome"
    }
    verified_distinct_problems = {ev.problem_id for ev in verified_events}

    # Timestamps of independent verified reflections used to decay older Wrong Answers
    indep_timestamps = [ev.event_at.astimezone(UTC) for ev in independent_verified_events]

    pos_score = 0.0
    neg_score = 0.0
    unreflected_credit = 0.0
    confidence_ratings: list[int] = []
    last_assessed_at: datetime | None = None
    last_verified_at: datetime | None = None

    for ev in concept_events:
        ev_at = ev.event_at.astimezone(UTC)
        if last_assessed_at is None or ev_at > last_assessed_at:
            last_assessed_at = ev_at
        age_days = max(0.0, (now_utc - ev_at).total_seconds() / 86400.0)
        decay = 0.5 ** (age_days / _HALF_LIFE_DAYS)

        if ev.signal_kind == "verified_independent_reflection":
            pos_score += 1.0 * max(0.35, decay)
            if last_verified_at is None or ev_at > last_verified_at:
                last_verified_at = ev_at
        elif ev.signal_kind == "independent_partial_confidence":
            pos_score += 0.65 * max(0.30, decay)
            if last_verified_at is None or ev_at > last_verified_at:
                last_verified_at = ev_at
        elif ev.signal_kind == "assisted_reflection":
            pos_score += 0.38 * max(0.25, decay)
            if last_verified_at is None or ev_at > last_verified_at:
                last_verified_at = ev_at
        elif ev.signal_kind == "clean_ast_analysis":
            pos_score += 0.45 * max(0.30, decay)
            if last_verified_at is None or ev_at > last_verified_at:
                last_verified_at = ev_at
        elif ev.signal_kind == "accepted_with_reflection":
            pos_score += 0.25 * max(0.25, decay)
        elif ev.signal_kind == "accepted_unreflected":
            # Capped tiny bump only; imported Accepted alone never establishes proficiency
            unreflected_credit = min(0.15, unreflected_credit + 0.05 * max(0.20, decay))
        elif ev.signal_kind == "unsuccessful_attempt":
            later_indep = sum(1 for ts in indep_timestamps if ts > ev_at)
            supersession = 0.25 if later_indep >= 2 else (0.55 if later_indep == 1 else 1.0)
            neg_score += ev.weight * decay * supersession
        elif ev.signal_kind == "ast_findings_detected":
            later_indep = sum(1 for ts in indep_timestamps if ts > ev_at)
            supersession = 0.35 if later_indep >= 1 else 1.0
            neg_score += 0.35 * decay * supersession

        if ev.source_type == "practice_event":
            raw_conf = ev.payload.get("confidence_score")
            if isinstance(raw_conf, int):
                confidence_ratings.append(raw_conf)

    pos_score += unreflected_credit
    reopened_count = sum(1 for m in active_mistakes if m.status == "reopened")
    active_mistake_count = len(active_mistakes)
    neg_score += active_mistake_count * 0.65 + reopened_count * 0.35

    score = pos_score / (pos_score + neg_score + 0.85) if (pos_score + neg_score) > 0 else 0.0

    avg_verified_conf = (
        sum(confidence_ratings) / len(confidence_ratings) if confidence_ratings else 0.0
    )
    days_since_verified = (
        max(0.0, (now_utc - last_verified_at).total_seconds() / 86400.0)
        if last_verified_at is not None
        else 999.0
    )
    unsuccessful_count = sum(1 for ev in concept_events if ev.signal_kind == "unsuccessful_attempt")

    if verified_evidence_count == 0:
        if active_mistake_count > 0 or (unsuccessful_count >= 2 and neg_score >= 1.05):
            state = MasteryState.WEAK
            reason = (
                f"{unsuccessful_count} recent unsuccessful attempt(s) without verified mastery."
            )
            conf_val: float | None = round(min(0.75, 0.35 + 0.1 * unsuccessful_count), 3)
        elif unreflected_accepted_count > 0:
            state = MasteryState.INSUFFICIENT_EVIDENCE
            reason = (
                f"{unreflected_accepted_count} imported/unreflected Accepted submission(s) "
                "recorded; reflection or verified practice is required before mastery assessment."
            )
            conf_val = round(min(0.30, 0.15 + 0.05 * unreflected_accepted_count), 3)
        else:
            state = MasteryState.INSUFFICIENT_EVIDENCE
            reason = (
                "Insufficient evidence: complete a practice reflection or clean analysis "
                "to calibrate this concept."
            )
            conf_val = 0.15 if evidence_count > 0 else None
    else:
        if reopened_count > 0 or (active_mistake_count > 0 and score < 0.58) or score < 0.36:
            state = MasteryState.WEAK
            reason = (
                f"Active mistake regression ({active_mistake_count}) or low recent success ratio."
                if active_mistake_count > 0
                else "Recent practice signals indicate recurring difficulty on this concept."
            )
        elif (
            active_mistake_count > 0
            or independent_verified_count < 2
            or len(verified_distinct_problems) < 2
            or score < 0.60
        ):
            state = MasteryState.DEVELOPING
            reason = (
                "Building consistency: complete verified independent solves across at least "
                "two distinct problems with no active mistakes."
            )
        elif (
            score >= 0.78
            and independent_verified_count >= 3
            and len(verified_distinct_problems) >= 3
            and avg_verified_conf >= 4.0
            and days_since_verified <= 45.0
        ):
            state = MasteryState.STRONG
            reason = (
                f"Strong independent mastery demonstrated across "
                f"{len(verified_distinct_problems)} distinct problems."
            )
        else:
            state = MasteryState.PROFICIENT
            reason = (
                f"Proficient independent execution across "
                f"{len(verified_distinct_problems)} distinct problems."
            )
        conf_val = round(min(0.98, 0.30 + 0.12 * verified_evidence_count + 0.20 * score), 3)

    summary_payload = {
        "score": round(score, 3),
        "positive_weight": round(pos_score, 3),
        "negative_weight": round(neg_score, 3),
        "independent_verified_count": independent_verified_count,
        "verified_distinct_problem_count": len(verified_distinct_problems),
        "unsuccessful_count": unsuccessful_count,
        "active_mistake_count": active_mistake_count,
        "avg_verified_confidence": round(avg_verified_conf, 2),
    }
    return (
        ConceptMasterySummary(
            concept_id=concept.id,
            concept_key=concept.key,
            concept_name=concept.name,
            description=concept.description,
            mastery_state=state,
            confidence=conf_val,
            evidence_count=evidence_count,
            verified_evidence_count=verified_evidence_count,
            unreflected_accepted_count=unreflected_accepted_count,
            distinct_problem_count=len(distinct_problems),
            last_assessed_at=last_assessed_at,
            rule_version=MASTERY_RULE_VERSION,
            evidence_summary=summary_payload,
            mapped_problem_count=mapped_problem_count,
            active_mistake_count=active_mistake_count,
        ),
        reason,
    )


def recompute_user_mastery(
    *,
    concepts: list[ConceptSummary],
    problems_by_id: dict[UUID, ProblemSummary],
    submissions: list[SubmissionResponse],
    practice_events: list[PracticeEventResponse],
    analyses: list[SubmissionAnalysisResponse],
    mistakes: list[DetectedMistakeResponse],
    existing_concept_masteries: dict[UUID, ConceptMasterySummary],
    now: datetime,
    trigger_source_type: str | None = None,
    trigger_source_id: UUID | None = None,
) -> MasteryComputationResult:
    """Run deterministic, order-invariant Problem + Concept Mastery computation."""
    evidence_events = build_evidence_events_for_user(
        problems_by_id=problems_by_id,
        submissions=submissions,
        practice_events=practice_events,
        analyses=analyses,
        mistakes=mistakes,
    )
    evidence_rows = [
        {
            "problem_id": str(ev.problem_id),
            "concept_id": str(ev.concept_id) if ev.concept_id else None,
            "source_type": ev.source_type,
            "source_id": str(ev.source_id),
            "event_at": ev.event_at.astimezone(UTC).isoformat(),
            "signal_kind": ev.signal_kind,
            "weight": ev.weight,
            "payload": ev.payload,
            "rule_version": ev.rule_version,
        }
        for ev in evidence_events
    ]

    by_problem_mistakes, by_concept_mistakes = _active_mistakes_by_problem_and_concept(
        mistakes=mistakes, problems_by_id=problems_by_id
    )
    problem_statuses, status_by_id = _compute_problem_statuses(
        submissions=submissions,
        practice_events=practice_events,
        analyses=analyses,
        active_mistakes_by_problem=by_problem_mistakes,
    )

    events_by_concept: dict[UUID, list[MasteryEvidenceItem]] = {}
    for ev in evidence_events:
        if ev.concept_id is not None:
            events_by_concept.setdefault(ev.concept_id, []).append(ev)

    mapped_counts: dict[UUID, int] = {c.id: 0 for c in concepts}
    for prob in problems_by_id.values():
        for c in prob.concepts:
            if c.id in mapped_counts:
                mapped_counts[c.id] += 1

    concept_masteries: list[ConceptMasterySummary] = []
    concept_mastery_rows: list[dict[str, Any]] = []
    history_rows: list[dict[str, Any]] = []

    for concept in sorted(concepts, key=lambda c: c.name):
        c_events = events_by_concept.get(concept.id, [])
        c_mistakes = by_concept_mistakes.get(concept.key, [])
        summary, reason = _classify_concept(
            concept=concept,
            concept_events=c_events,
            active_mistakes=c_mistakes,
            mapped_problem_count=mapped_counts.get(concept.id, 0),
            now=now,
        )
        concept_masteries.append(summary)

        existing = existing_concept_masteries.get(concept.id)
        prev_state = existing.mastery_state if existing else None
        should_persist_row = summary.evidence_count > 0 or existing is not None
        if should_persist_row:
            concept_mastery_rows.append(
                {
                    "concept_id": str(summary.concept_id),
                    "mastery_state": summary.mastery_state.value,
                    "confidence": summary.confidence,
                    "evidence_count": summary.evidence_count,
                    "verified_evidence_count": summary.verified_evidence_count,
                    "unreflected_accepted_count": summary.unreflected_accepted_count,
                    "distinct_problem_count": summary.distinct_problem_count,
                    "last_assessed_at": (
                        summary.last_assessed_at.astimezone(UTC).isoformat()
                        if summary.last_assessed_at
                        else None
                    ),
                    "rule_version": summary.rule_version,
                    "evidence_summary": summary.evidence_summary,
                }
            )
            if prev_state != summary.mastery_state and summary.evidence_count > 0:
                refs = [f"{ev.source_type}:{ev.source_id}" for ev in c_events[-10:]]
                history_rows.append(
                    {
                        "concept_id": str(summary.concept_id),
                        "previous_state": prev_state.value if prev_state else None,
                        "new_state": summary.mastery_state.value,
                        "reason": reason,
                        "evidence_refs": refs,
                        "rule_version": summary.rule_version,
                        "trigger_source_type": trigger_source_type,
                        "trigger_source_id": str(trigger_source_id) if trigger_source_id else None,
                        "recorded_at": now.astimezone(UTC).isoformat(),
                    }
                )

    return MasteryComputationResult(
        evidence_rows=evidence_rows,
        problem_statuses=problem_statuses,
        concept_masteries=concept_masteries,
        concept_mastery_rows=concept_mastery_rows,
        history_rows=history_rows,
        problem_status_by_id=status_by_id,
    )
