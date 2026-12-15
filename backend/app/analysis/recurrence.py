"""Deterministic mistake memory & recurrence state machine (FR-050 to FR-053).

Invariant: a single sighting stays 'observing' and NEVER becomes a recurring weakness
until repeated distinct evidence (>= 2 distinct submissions) is recorded.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Any
from uuid import UUID

from app.analysis.types import AnalysisFinding, MistakeStatus, ParseStatus

RECURRENCE_THRESHOLD = 2
CLEAN_STREAK_TO_IMPROVING = 1
CLEAN_STREAK_TO_RESOLVED = 2
NON_RECURRING_TAXONOMY_CODES = frozenset({"syntax_parse_issue"})


@dataclass
class MistakeStateSnapshot:
    pattern_code: str
    status: MistakeStatus
    occurrence_count: int
    distinct_submission_count: int
    consecutive_clean_count: int
    first_submission_id: UUID
    latest_submission_id: UUID
    latest_analysis_id: UUID
    evidence_entries: list[dict[str, Any]]
    transition_history: list[dict[str, Any]]
    confidence: float
    first_detected_at: datetime
    last_detected_at: datetime


@dataclass
class RecurrenceUpdateResult:
    upserted_mistakes: list[MistakeStateSnapshot]
    related_historical_patterns: list[MistakeStateSnapshot]


def _extract_seen_submissions(entries: list[dict[str, Any]]) -> set[str]:
    return {
        str(entry["submission_id"])
        for entry in entries
        if isinstance(entry, dict) and entry.get("submission_id")
    }


def _extract_seen_problems_and_concepts(
    entries: list[dict[str, Any]],
) -> tuple[set[str], set[str]]:
    problems: set[str] = set()
    concepts: set[str] = set()
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        if entry.get("problem_id"):
            problems.add(str(entry["problem_id"]))
        raw_concepts = entry.get("concept_keys") or []
        if isinstance(raw_concepts, list):
            for key in raw_concepts:
                if key:
                    concepts.add(str(key))
    return problems, concepts


def apply_mistake_recurrence(
    *,
    existing_by_pattern: dict[str, MistakeStateSnapshot],
    findings: list[AnalysisFinding],
    parse_status: ParseStatus,
    submission_id: UUID,
    analysis_id: UUID,
    problem_id: UUID,
    problem_concept_keys: list[str],
    now: datetime,
) -> RecurrenceUpdateResult:
    """Compute next mistake memory states cleanly without side effects."""
    grouped_findings: dict[str, list[AnalysisFinding]] = {}
    for finding in findings:
        if finding.pattern_code in NON_RECURRING_TAXONOMY_CODES:
            continue
        grouped_findings.setdefault(finding.pattern_code, []).append(finding)

    upserted: list[MistakeStateSnapshot] = []
    related_historical: list[MistakeStateSnapshot] = []
    now_iso = now.isoformat()
    sub_str = str(submission_id)
    prob_str = str(problem_id)
    concept_set = {c for c in problem_concept_keys if c}

    # 1. Process newly detected patterns in this submission
    for pattern_code, pattern_findings in grouped_findings.items():
        primary = max(pattern_findings, key=lambda item: item.confidence)
        evidence_item: dict[str, Any] = {
            "submission_id": sub_str,
            "analysis_id": str(analysis_id),
            "problem_id": prob_str,
            "concept_keys": sorted(concept_set),
            "finding_key": primary.finding_key,
            "observed_evidence": primary.observed_evidence,
            "confidence": primary.confidence,
            "detected_at": now_iso,
        }

        existing = existing_by_pattern.get(pattern_code)
        if existing is None:
            snapshot = MistakeStateSnapshot(
                pattern_code=pattern_code,
                status="observing",
                occurrence_count=1,
                distinct_submission_count=1,
                consecutive_clean_count=0,
                first_submission_id=submission_id,
                latest_submission_id=submission_id,
                latest_analysis_id=analysis_id,
                evidence_entries=[evidence_item],
                transition_history=[
                    {
                        "from_status": None,
                        "to_status": "observing",
                        "reason": (
                            "First sighting recorded; requires >= 2 distinct submissions "
                            "to promote."
                        ),
                        "submission_id": sub_str,
                        "analysis_id": str(analysis_id),
                        "at": now_iso,
                    }
                ],
                confidence=primary.confidence,
                first_detected_at=now,
                last_detected_at=now,
            )
            upserted.append(snapshot)
            continue

        related_historical.append(existing)
        seen_subs = _extract_seen_submissions(existing.evidence_entries)
        is_new_submission = (
            sub_str not in seen_subs
            and str(existing.first_submission_id) != sub_str
            and str(existing.latest_submission_id) != sub_str
        )
        deduped_entries = [
            entry
            for entry in existing.evidence_entries
            if not (isinstance(entry, dict) and str(entry.get("submission_id")) == sub_str)
        ]
        updated_entries = [*deduped_entries, evidence_item][-50:]
        new_distinct_count = existing.distinct_submission_count + (1 if is_new_submission else 0)
        next_status: MistakeStatus = existing.status
        transitions = list(existing.transition_history)

        if existing.status == "observing" and new_distinct_count >= RECURRENCE_THRESHOLD:
            next_status = "open"
            transitions.append(
                {
                    "from_status": "observing",
                    "to_status": "open",
                    "reason": (
                        f"Observed across {new_distinct_count} distinct submissions; "
                        "promoted to open recurring weakness."
                    ),
                    "submission_id": sub_str,
                    "analysis_id": str(analysis_id),
                    "at": now_iso,
                }
            )
        elif existing.status in {"improving", "resolved"} and is_new_submission:
            next_status = "reopened"
            transitions.append(
                {
                    "from_status": existing.status,
                    "to_status": "reopened",
                    "reason": (
                        "Pattern re-appeared in a subsequent submission after "
                        "improvement or resolution."
                    ),
                    "submission_id": sub_str,
                    "analysis_id": str(analysis_id),
                    "at": now_iso,
                }
            )

        upserted.append(
            MistakeStateSnapshot(
                pattern_code=pattern_code,
                status=next_status,
                occurrence_count=existing.occurrence_count + 1,
                distinct_submission_count=new_distinct_count,
                consecutive_clean_count=0,
                first_submission_id=existing.first_submission_id,
                latest_submission_id=submission_id,
                latest_analysis_id=analysis_id,
                evidence_entries=updated_entries,
                transition_history=transitions[-20:],
                confidence=round((existing.confidence + primary.confidence) / 2.0, 3),
                first_detected_at=existing.first_detected_at,
                last_detected_at=now,
            )
        )

    # 2. Evaluate clean progression only when parsing succeeded cleanly
    if parse_status == "parsed":
        for pattern_code, existing in existing_by_pattern.items():
            if pattern_code in grouped_findings:
                continue
            if existing.status not in {"open", "reopened", "improving"}:
                continue

            seen_subs = _extract_seen_submissions(existing.evidence_entries)
            if sub_str in seen_subs:
                continue

            seen_probs, seen_concepts = _extract_seen_problems_and_concepts(
                existing.evidence_entries
            )
            shares_scope = (prob_str in seen_probs) or bool(concept_set & seen_concepts)
            if not shares_scope:
                continue

            next_clean = existing.consecutive_clean_count + 1
            next_status = existing.status
            transitions = list(existing.transition_history)

            if existing.status in {"open", "reopened"} and next_clean >= CLEAN_STREAK_TO_IMPROVING:
                next_status = "improving"
                transitions.append(
                    {
                        "from_status": existing.status,
                        "to_status": "improving",
                        "reason": (
                            f"Clean parsed submission on related problem/concept without "
                            f"'{pattern_code}' ({next_clean} clean streak)."
                        ),
                        "submission_id": sub_str,
                        "analysis_id": str(analysis_id),
                        "at": now_iso,
                    }
                )
            elif existing.status == "improving" and next_clean >= CLEAN_STREAK_TO_RESOLVED:
                next_status = "resolved"
                transitions.append(
                    {
                        "from_status": "improving",
                        "to_status": "resolved",
                        "reason": (
                            f"Two consecutive clean parsed submissions on related problem/concept "
                            f"without '{pattern_code}'."
                        ),
                        "submission_id": sub_str,
                        "analysis_id": str(analysis_id),
                        "at": now_iso,
                    }
                )

            if next_status != existing.status or next_clean != existing.consecutive_clean_count:
                upserted.append(
                    MistakeStateSnapshot(
                        pattern_code=pattern_code,
                        status=next_status,
                        occurrence_count=existing.occurrence_count,
                        distinct_submission_count=existing.distinct_submission_count,
                        consecutive_clean_count=next_clean,
                        first_submission_id=existing.first_submission_id,
                        latest_submission_id=existing.latest_submission_id,
                        latest_analysis_id=existing.latest_analysis_id,
                        evidence_entries=existing.evidence_entries,
                        transition_history=transitions[-20:],
                        confidence=existing.confidence,
                        first_detected_at=existing.first_detected_at,
                        last_detected_at=existing.last_detected_at,
                    )
                )

    return RecurrenceUpdateResult(
        upserted_mistakes=upserted,
        related_historical_patterns=related_historical,
    )
