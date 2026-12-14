"""Unit tests for the deterministic mistake recurrence state machine (FR-051 & FR-052)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import uuid4

from app.analysis.recurrence import MistakeStateSnapshot, apply_mistake_recurrence
from app.analysis.types import AnalysisFinding


def _finding(pattern_code: str, *, line: int = 10) -> AnalysisFinding:
    return AnalysisFinding(
        finding_key=f"{pattern_code}:L{line}",
        pattern_code=pattern_code,
        severity="warning",
        line_start=line,
        line_end=line,
        observed_evidence=f"Observed {pattern_code} at line {line}.",
        inferred_risk=f"Potential {pattern_code} issue.",
        uncertainty_note="Static heuristic only.",
        confidence=0.75,
    )


def test_single_failure_remains_observing_and_reanalysis_does_not_inflate() -> None:
    sub1 = uuid4()
    prob1 = uuid4()
    t0 = datetime(2026, 12, 14, 12, 0, tzinfo=UTC)

    res1 = apply_mistake_recurrence(
        existing_by_pattern={},
        findings=[_finding("off_by_one")],
        parse_status="parsed",
        submission_id=sub1,
        analysis_id=uuid4(),
        problem_id=prob1,
        problem_concept_keys=["arrays-hashing"],
        now=t0,
    )
    assert len(res1.upserted_mistakes) == 1
    state = res1.upserted_mistakes[0]
    assert state.status == "observing"
    assert state.distinct_submission_count == 1
    assert res1.related_historical_patterns == []

    # Re-analysing the same submission keeps distinct_submission_count == 1 -> still observing
    res_repeat = apply_mistake_recurrence(
        existing_by_pattern={"off_by_one": state},
        findings=[_finding("off_by_one")],
        parse_status="parsed",
        submission_id=sub1,
        analysis_id=uuid4(),
        problem_id=prob1,
        problem_concept_keys=["arrays-hashing"],
        now=t0 + timedelta(minutes=2),
    )
    assert res_repeat.upserted_mistakes[0].status == "observing"
    assert res_repeat.upserted_mistakes[0].distinct_submission_count == 1


def test_recurrence_lifecycle_open_improving_resolved_reopened() -> None:
    prob1 = uuid4()
    sub1, sub2, sub3, sub4, sub5 = uuid4(), uuid4(), uuid4(), uuid4(), uuid4()
    t0 = datetime(2026, 12, 14, 12, 0, tzinfo=UTC)

    # Sighting 1 -> observing
    r1 = apply_mistake_recurrence(
        existing_by_pattern={},
        findings=[_finding("off_by_one"), _finding("syntax_parse_issue", line=1)],
        parse_status="parsed",
        submission_id=sub1,
        analysis_id=uuid4(),
        problem_id=prob1,
        problem_concept_keys=["binary-search"],
        now=t0,
    )
    # syntax_parse_issue should not create recurring learner weakness rows
    assert [m.pattern_code for m in r1.upserted_mistakes] == ["off_by_one"]
    s_map: dict[str, MistakeStateSnapshot] = {m.pattern_code: m for m in r1.upserted_mistakes}
    assert s_map["off_by_one"].status == "observing"

    # Sighting 2 (distinct submission) -> open
    r2 = apply_mistake_recurrence(
        existing_by_pattern=s_map,
        findings=[_finding("off_by_one")],
        parse_status="parsed",
        submission_id=sub2,
        analysis_id=uuid4(),
        problem_id=prob1,
        problem_concept_keys=["binary-search"],
        now=t0 + timedelta(minutes=5),
    )
    assert len(r2.related_historical_patterns) == 1
    s_map = {m.pattern_code: m for m in r2.upserted_mistakes}
    assert s_map["off_by_one"].status == "open"
    assert s_map["off_by_one"].distinct_submission_count == 2

    # Clean parsed submission 1 on shared concept -> improving
    r3 = apply_mistake_recurrence(
        existing_by_pattern=s_map,
        findings=[],
        parse_status="parsed",
        submission_id=sub3,
        analysis_id=uuid4(),
        problem_id=uuid4(),
        problem_concept_keys=["binary-search"],
        now=t0 + timedelta(minutes=10),
    )
    s_map = {m.pattern_code: m for m in r3.upserted_mistakes}
    assert s_map["off_by_one"].status == "improving"
    assert s_map["off_by_one"].consecutive_clean_count == 1

    # Clean parsed submission 2 on shared concept -> resolved
    r4 = apply_mistake_recurrence(
        existing_by_pattern=s_map,
        findings=[],
        parse_status="parsed",
        submission_id=sub4,
        analysis_id=uuid4(),
        problem_id=uuid4(),
        problem_concept_keys=["binary-search"],
        now=t0 + timedelta(minutes=15),
    )
    s_map = {m.pattern_code: m for m in r4.upserted_mistakes}
    assert s_map["off_by_one"].status == "resolved"
    assert s_map["off_by_one"].consecutive_clean_count == 2

    # Regression on new submission -> reopened
    r5 = apply_mistake_recurrence(
        existing_by_pattern=s_map,
        findings=[_finding("off_by_one")],
        parse_status="parsed",
        submission_id=sub5,
        analysis_id=uuid4(),
        problem_id=prob1,
        problem_concept_keys=["binary-search"],
        now=t0 + timedelta(minutes=20),
    )
    s_map = {m.pattern_code: m for m in r5.upserted_mistakes}
    assert s_map["off_by_one"].status == "reopened"
    assert s_map["off_by_one"].consecutive_clean_count == 0
    assert s_map["off_by_one"].distinct_submission_count == 3
