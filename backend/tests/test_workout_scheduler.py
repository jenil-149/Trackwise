"""Tests for Stage 2 Adaptive Workout prioritization, workload cap, backlog & Stage 3 Analytics."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from uuid import uuid4

from fastapi.testclient import TestClient

from app.schemas import Difficulty, ProblemDetail
from tests.conftest import TWO_SUM_ID, USER_A_ID, USER_B_ID, make_token
from tests.fakes import InMemoryStore


def _seed_extra_arrays_problem(store: InMemoryStore) -> str:
    arrays_concept = store.concepts["arrays_hashing"]
    pid = uuid4()
    store.problems[pid] = ProblemDetail(
        id=pid,
        provider="leetcode",
        external_id="49",
        slug="group-anagrams",
        title="Group Anagrams",
        difficulty=Difficulty.MEDIUM,
        concepts=[arrays_concept],
    )
    return str(pid)


def test_workout_respects_workload_limit_preserves_backlog_and_defer_keeps_due_at(
    client: TestClient, store: InMemoryStore
) -> None:
    token_a = make_token(USER_A_ID)
    token_b = make_token(USER_B_ID)
    _seed_extra_arrays_problem(store)

    # Set daily_workload_limit=1 so excess due tasks appear in overdue_backlog cleanly
    patch_resp = client.patch(
        "/api/v1/me/profile",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"daily_workload_limit": 1, "timezone": "UTC"},
    )
    assert patch_resp.status_code == 200

    # Create unreflected Accepted solves on Two Sum & Sliding Window -> 2 due workout tasks
    client.post(
        "/api/v1/submissions",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"problem_id": str(TWO_SUM_ID), "language": "cpp", "outcome": "Accepted"},
    )
    sw_id = "00000000-0000-0000-0000-000000000102"
    client.post(
        "/api/v1/submissions",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"problem_id": sw_id, "language": "cpp", "outcome": "Accepted"},
    )

    workout_resp = client.get("/api/v1/workout", headers={"Authorization": f"Bearer {token_a}"})
    assert workout_resp.status_code == 200
    w = workout_resp.json()
    assert w["daily_workload_limit"] == 1
    assert len(w["due_today"]) == 1
    assert len(w["overdue_backlog"]) >= 1
    assert w["overdue_count"] == len(w["overdue_backlog"])

    first_task = w["due_today"][0]
    backlog_task = w["overdue_backlog"][0]

    # User B cannot act on User A's recommendation
    assert (
        client.post(
            f"/api/v1/recommendations/{first_task['id']}/start",
            headers={"Authorization": f"Bearer {token_b}"},
            json={},
        ).status_code
        == 404
    )

    # Pull backlog task manually
    pull_resp = client.post(
        "/api/v1/recommendations/pull",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"count": 1},
    )
    assert pull_resp.status_code == 200
    pulled_ids = [t["id"] for t in pull_resp.json()["due_today"]]
    assert backlog_task["id"] in pulled_ids

    # Defer preserves algorithm_due_at and only shifts scheduled_for_date
    orig_due_at = first_task["algorithm_due_at"]
    future_date = (datetime.now(UTC).date() + timedelta(days=3)).isoformat()
    defer_resp = client.post(
        f"/api/v1/recommendations/{first_task['id']}/defer",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"defer_until": future_date, "notes": "Need extra day"},
    )
    assert defer_resp.status_code == 200
    deferred = defer_resp.json()
    assert deferred["status"] == "deferred"
    assert deferred["scheduled_for_date"] == future_date
    assert deferred["algorithm_due_at"] == orig_due_at

    # Past defer_until rejected cleanly
    yesterday = (date.today() - timedelta(days=1)).isoformat()
    assert (
        client.post(
            f"/api/v1/recommendations/{backlog_task['id']}/defer",
            headers={"Authorization": f"Bearer {token_a}"},
            json={"defer_until": yesterday},
        ).status_code
        == 422
    )

    # Start + Complete backlog task -> subsequent transition returns 409
    assert (
        client.post(
            f"/api/v1/recommendations/{backlog_task['id']}/start",
            headers={"Authorization": f"Bearer {token_a}"},
            json={},
        ).status_code
        == 200
    )
    complete_resp = client.post(
        f"/api/v1/recommendations/{backlog_task['id']}/complete",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"notes": "Solved without hints"},
    )
    assert complete_resp.status_code == 200
    assert complete_resp.json()["status"] == "completed"

    assert (
        client.post(
            f"/api/v1/recommendations/{backlog_task['id']}/skip",
            headers={"Authorization": f"Bearer {token_a}"},
            json={},
        ).status_code
        == 409
    )

    # Analytics reflects outcomes & counts cleanly for User A while isolating User B
    analytics_a = client.get(
        "/api/v1/analytics?window_days=30", headers={"Authorization": f"Bearer {token_a}"}
    )
    assert analytics_a.status_code == 200
    a_body = analytics_a.json()
    assert a_body["recommendation_outcomes"]["completed"] == 1
    assert a_body["recommendation_outcomes"]["deferred"] == 1
    assert a_body["solve_independence_breakdown"]["total_submissions"] == 2

    analytics_b = client.get(
        "/api/v1/analytics?window_days=30", headers={"Authorization": f"Bearer {token_b}"}
    )
    assert analytics_b.status_code == 200
    assert analytics_b.json()["solve_independence_breakdown"]["total_submissions"] == 0


def test_workout_fallback_and_autosupersede_on_problem_mastered(
    client: TestClient, store: InMemoryStore
) -> None:
    from datetime import UTC, datetime, timedelta

    from app.learning.mastery import recompute_user_mastery
    from app.learning.recommendations import plan_recommendation_updates
    from app.schemas import ProblemStatus, SubmissionOutcome, SubmissionResponse

    token_a = make_token(USER_A_ID)
    arrays = store.concepts["arrays_hashing"]
    now = datetime(2026, 12, 15, 10, 0, tzinfo=UTC)

    # All problems in arrays_hashing are Attempted (no unseen New problem left)
    p_id = TWO_SUM_ID
    probs = {p_id: next(p for p in store.problems.values() if p.id == p_id)}
    probs[p_id] = probs[p_id].model_copy(update={"concepts": [arrays]})
    wa1 = SubmissionResponse(
        id=uuid4(),
        user_id=USER_A_ID,
        problem_id=p_id,
        provider="manual",
        language="cpp",
        outcome=SubmissionOutcome.WRONG_ANSWER,
        submitted_at=now - timedelta(days=2),
        ingestion_status="recorded",
        created_at=now - timedelta(days=2),
    )
    wa2 = SubmissionResponse(
        id=uuid4(),
        user_id=USER_A_ID,
        problem_id=p_id,
        provider="manual",
        language="cpp",
        outcome=SubmissionOutcome.WRONG_ANSWER,
        submitted_at=now - timedelta(days=1),
        ingestion_status="recorded",
        created_at=now - timedelta(days=1),
    )
    mastery_res = recompute_user_mastery(
        concepts=[arrays],
        problems_by_id=probs,
        submissions=[wa1, wa2],
        practice_events=[],
        analyses=[],
        mistakes=[],
        existing_concept_masteries={},
        now=now,
    )
    plan = plan_recommendation_updates(
        concepts=mastery_res.concept_masteries,
        problems_by_id=probs,
        problem_statuses={p_id: {"status": ProblemStatus.ATTEMPTED.value}},
        submissions=[wa1, wa2],
        practice_events=[],
        mistakes=[],
        existing_recommendations=[],
        timezone_name="UTC",
        now=now,
    )
    # Fallback 1 picks reinforcement recall on attempted problem without inventing duplicates
    assert len(plan.upsert_rows) == 1
    assert plan.upsert_rows[0]["action_type"] == "same_problem_recall"

    # Now verify API auto-superseding after reflection makes Two Sum Mastered
    sub_ok = client.post(
        "/api/v1/submissions",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"problem_id": str(TWO_SUM_ID), "language": "cpp", "outcome": "Accepted"},
    ).json()
    w_before = client.get("/api/v1/workout", headers={"Authorization": f"Bearer {token_a}"}).json()
    assert any(t["problem_id"] == str(TWO_SUM_ID) for t in w_before["due_today"])

    client.post(
        "/api/v1/practice-events",
        headers={"Authorization": f"Bearer {token_a}"},
        json={
            "problem_id": str(TWO_SUM_ID),
            "submission_id": sub_ok["id"],
            "independence_status": "independent",
            "confidence_score": 5,
            "can_explain_approach": True,
            "can_explain_complexity": True,
        },
    )
    w_after = client.get("/api/v1/workout", headers={"Authorization": f"Bearer {token_a}"}).json()
    assert all(t["problem_id"] != str(TWO_SUM_ID) for t in w_after["due_today"])


async def test_sync_and_build_workout_reuses_mastery_inputs_without_duplicate_read() -> None:
    from app.auth import AuthenticatedUser
    from app.learning.orchestrator import sync_and_build_workout

    store = InMemoryStore()
    mastery_calls = 0
    orig_list_masteries = store.list_concept_masteries

    async def spy_list_masteries(user):
        nonlocal mastery_calls
        mastery_calls += 1
        return await orig_list_masteries(user)

    store.list_concept_masteries = spy_list_masteries  # type: ignore[method-assign]
    user = AuthenticatedUser(user_id=USER_A_ID, access_token="tok", email="a@example.com")
    await sync_and_build_workout(store, user)
    assert mastery_calls == 0


def test_complete_recommendation_rejects_cross_user_practice_event(
    client: TestClient, store: InMemoryStore
) -> None:
    token_a = make_token(USER_A_ID)
    token_b = make_token(USER_B_ID)

    # User A creates a submission so a workout recommendation exists
    client.post(
        "/api/v1/submissions",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"problem_id": str(TWO_SUM_ID), "language": "cpp", "outcome": "Wrong Answer"},
    )
    workout_a = client.get("/api/v1/workout", headers={"Authorization": f"Bearer {token_a}"}).json()
    rec_id = workout_a["due_today"][0]["id"]

    # User B logs a practice event
    pe_b = client.post(
        "/api/v1/practice-events",
        headers={"Authorization": f"Bearer {token_b}"},
        json={
            "problem_id": str(TWO_SUM_ID),
            "independence_status": "independent",
            "confidence_score": 4,
        },
    ).json()

    # User A must get 404 when attempting to link User B's practice_event_id
    resp = client.post(
        f"/api/v1/recommendations/{rec_id}/complete",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"practice_event_id": pe_b["id"]},
    )
    assert resp.status_code == 404
