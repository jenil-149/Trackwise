"""Unit and API tests for Stage 0 hygiene & Stage 1 deterministic mastery engine."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import uuid4

from fastapi.testclient import TestClient

from app.analysis.recurrence import MistakeStateSnapshot, apply_mistake_recurrence
from app.analysis.types import AnalysisFinding
from app.learning.mastery import recompute_user_mastery
from app.schemas import (
    ConceptSummary,
    Difficulty,
    IndependenceStatus,
    MasteryState,
    PracticeEventCreate,
    PracticeEventResponse,
    ProblemStatus,
    ProblemSummary,
    ProfileUpdate,
    SubmissionOutcome,
    SubmissionResponse,
)
from tests.conftest import TWO_SUM_ID, USER_A_ID, USER_B_ID, make_token


def test_profile_timezone_and_practice_event_contradiction_validation() -> None:
    assert ProfileUpdate(timezone="Asia/Kolkata").timezone == "Asia/Kolkata"
    try:
        ProfileUpdate(timezone="Mars/OlympusMons")
        raise AssertionError("Expected invalid timezone to fail validation")
    except ValueError:
        pass

    try:
        PracticeEventCreate(
            problem_id=TWO_SUM_ID,
            independence_status=IndependenceStatus.INDEPENDENT,
            confidence_score=5,
            hints_used_count=1,
        )
        raise AssertionError("Expected contradictory independent+hints to fail validation")
    except ValueError:
        pass


def test_recurrence_preserves_distinct_count_beyond_slice_window() -> None:
    sub1 = uuid4()
    prob = uuid4()
    t0 = datetime(2026, 12, 1, 10, 0, tzinfo=UTC)
    finding = AnalysisFinding(
        finding_key="off_by_one:L4",
        pattern_code="off_by_one",
        severity="high",
        line_start=4,
        line_end=4,
        observed_evidence="Loop uses <=",
        inferred_risk="Out of bounds",
        uncertainty_note="Static",
        confidence=0.8,
    )
    entries = [{"submission_id": str(uuid4())} for _ in range(25)]
    snap = MistakeStateSnapshot(
        pattern_code="off_by_one",
        status="open",
        occurrence_count=26,
        distinct_submission_count=26,
        consecutive_clean_count=0,
        first_submission_id=sub1,
        latest_submission_id=uuid4(),
        latest_analysis_id=uuid4(),
        evidence_entries=entries,
        transition_history=[],
        confidence=0.8,
        first_detected_at=t0,
        last_detected_at=t0,
    )
    res = apply_mistake_recurrence(
        existing_by_pattern={"off_by_one": snap},
        findings=[finding],
        parse_status="parsed",
        submission_id=sub1,
        analysis_id=uuid4(),
        problem_id=prob,
        problem_concept_keys=["arrays_hashing"],
        now=t0 + timedelta(days=1),
    )
    assert res.upserted_mistakes[0].distinct_submission_count == 26


def test_imported_accepted_never_grants_mastered_or_proficient_and_decay_recovers() -> None:
    c_id = uuid4()
    concept = ConceptSummary(id=c_id, key="arrays_hashing", name="Arrays & Hashing")
    p1_id, p2_id = uuid4(), uuid4()
    problems = {
        p1_id: ProblemSummary(
            id=p1_id,
            provider="leetcode",
            external_id="1",
            slug="two-sum",
            title="Two Sum",
            difficulty=Difficulty.EASY,
            concepts=[concept],
        ),
        p2_id: ProblemSummary(
            id=p2_id,
            provider="leetcode",
            external_id="49",
            slug="group-anagrams",
            title="Group Anagrams",
            difficulty=Difficulty.MEDIUM,
            concepts=[concept],
        ),
    }
    now = datetime(2026, 12, 15, 12, 0, tzinfo=UTC)

    # Imported Accepted alone across multiple problems -> Solved, NEVER Mastered;
    # concept remains insufficient_evidence
    subs_only = [
        SubmissionResponse(
            id=uuid4(),
            user_id=USER_A_ID,
            problem_id=p1_id,
            provider="leetcode_public",
            language="cpp",
            outcome=SubmissionOutcome.ACCEPTED,
            submitted_at=now - timedelta(days=2),
            ingestion_status="recorded",
            created_at=now - timedelta(days=2),
        ),
        SubmissionResponse(
            id=uuid4(),
            user_id=USER_A_ID,
            problem_id=p2_id,
            provider="leetcode_public",
            language="cpp",
            outcome=SubmissionOutcome.ACCEPTED,
            submitted_at=now - timedelta(days=1),
            ingestion_status="recorded",
            created_at=now - timedelta(days=1),
        ),
    ]
    res_unverified = recompute_user_mastery(
        concepts=[concept],
        problems_by_id=problems,
        submissions=subs_only,
        practice_events=[],
        analyses=[],
        mistakes=[],
        existing_concept_masteries={},
        now=now,
    )
    assert res_unverified.problem_status_by_id[p1_id] == ProblemStatus.SOLVED
    assert res_unverified.problem_status_by_id[p2_id] == ProblemStatus.SOLVED
    assert res_unverified.concept_masteries[0].mastery_state == MasteryState.INSUFFICIENT_EVIDENCE

    # Old Wrong Answer + 2 later verified independent reflections ->
    # old WA decays cleanly into Proficient & Mastered
    old_wa = SubmissionResponse(
        id=uuid4(),
        user_id=USER_A_ID,
        problem_id=p1_id,
        provider="manual",
        language="cpp",
        outcome=SubmissionOutcome.WRONG_ANSWER,
        submitted_at=now - timedelta(days=45),
        ingestion_status="recorded",
        created_at=now - timedelta(days=45),
    )
    events = [
        PracticeEventResponse(
            id=uuid4(),
            user_id=USER_A_ID,
            problem_id=p1_id,
            submission_id=subs_only[0].id,
            independence_status=IndependenceStatus.INDEPENDENT,
            confidence_score=5,
            hints_used_count=0,
            editorial_viewed=False,
            solution_viewed=False,
            external_help_used=False,
            can_explain_approach=True,
            can_explain_complexity=True,
            can_explain_edge_cases=True,
            created_at=now - timedelta(hours=10),
        ),
        PracticeEventResponse(
            id=uuid4(),
            user_id=USER_A_ID,
            problem_id=p2_id,
            submission_id=subs_only[1].id,
            independence_status=IndependenceStatus.INDEPENDENT,
            confidence_score=4,
            hints_used_count=0,
            editorial_viewed=False,
            solution_viewed=False,
            external_help_used=False,
            can_explain_approach=True,
            can_explain_complexity=True,
            can_explain_edge_cases=True,
            created_at=now - timedelta(hours=5),
        ),
    ]
    res_forward = recompute_user_mastery(
        concepts=[concept],
        problems_by_id=problems,
        submissions=[subs_only[1], old_wa, subs_only[0]],
        practice_events=[events[1], events[0]],
        analyses=[],
        mistakes=[],
        existing_concept_masteries={},
        now=now,
    )
    res_reverse = recompute_user_mastery(
        concepts=[concept],
        problems_by_id=problems,
        submissions=[old_wa, subs_only[0], subs_only[1]],
        practice_events=[events[0], events[1]],
        analyses=[],
        mistakes=[],
        existing_concept_masteries={},
        now=now,
    )
    assert res_forward.problem_status_by_id[p1_id] == ProblemStatus.MASTERED
    assert res_forward.problem_status_by_id[p2_id] == ProblemStatus.MASTERED
    assert res_forward.concept_masteries[0].mastery_state == MasteryState.PROFICIENT
    # Chronological order invariance
    assert (
        res_forward.concept_masteries[0].mastery_state
        == res_reverse.concept_masteries[0].mastery_state
    )
    assert (
        res_forward.concept_masteries[0].confidence == res_reverse.concept_masteries[0].confidence
    )


def test_learner_profile_and_concept_detail_api_isolation(client: TestClient) -> None:
    token_a = make_token(USER_A_ID)
    token_b = make_token(USER_B_ID)

    # User A logs an Accepted submission (no reflection yet -> insufficient_evidence)
    sub_resp = client.post(
        "/api/v1/submissions",
        headers={"Authorization": f"Bearer {token_a}"},
        json={
            "problem_id": str(TWO_SUM_ID),
            "language": "cpp",
            "outcome": "Accepted",
        },
    )
    assert sub_resp.status_code == 201
    sub_id = sub_resp.json()["id"]

    profile_a = client.get(
        "/api/v1/learner-profile", headers={"Authorization": f"Bearer {token_a}"}
    )
    assert profile_a.status_code == 200
    body_a = profile_a.json()
    assert body_a["insufficient_evidence_count"] >= 1
    assert body_a["proficient_count"] == 0
    assert body_a["mastered_problem_count"] == 0
    assert body_a["solved_problem_count"] == 1

    # Independent reflection -> Mastered problem, Developing concept (1 problem)
    pe_resp = client.post(
        "/api/v1/practice-events",
        headers={"Authorization": f"Bearer {token_a}"},
        json={
            "problem_id": str(TWO_SUM_ID),
            "submission_id": sub_id,
            "independence_status": "independent",
            "confidence_score": 5,
            "can_explain_approach": True,
            "can_explain_complexity": True,
        },
    )
    assert pe_resp.status_code == 201

    detail_a = client.get(
        "/api/v1/learner-profile/concepts/arrays_hashing",
        headers={"Authorization": f"Bearer {token_a}"},
    )
    assert detail_a.status_code == 200
    assert detail_a.json()["mastery"]["mastery_state"] == "developing"
    assert len(detail_a.json()["history"]) >= 1

    # User B remains isolated with zero User A evidence
    detail_b = client.get(
        "/api/v1/learner-profile/concepts/arrays_hashing",
        headers={"Authorization": f"Bearer {token_b}"},
    )
    assert detail_b.status_code == 200
    assert detail_b.json()["mastery"]["mastery_state"] == "insufficient_evidence"
    assert detail_b.json()["mastery"]["evidence_count"] == 0
