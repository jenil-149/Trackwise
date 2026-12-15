"""Deterministic Adaptive Workout scheduler & priority queue builder (Stage 2)."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from app.schemas import (
    ActionType,
    ConceptMasterySummary,
    DetectedMistakeResponse,
    MasteryState,
    PracticeEventResponse,
    ProblemStatus,
    ProblemSummary,
    RecommendationResponse,
    RecommendationStatus,
    SubmissionOutcome,
    SubmissionResponse,
    WorkoutResponse,
)


@dataclass
class RecommendationSyncPlan:
    supersede_ids: list[UUID]
    upsert_rows: list[dict[str, Any]]


def _resolve_tz(timezone_name: str | None) -> tuple[ZoneInfo | Any, str]:
    cleaned = (timezone_name or "UTC").strip() or "UTC"
    try:
        return ZoneInfo(cleaned), cleaned
    except ZoneInfoNotFoundError:
        return UTC, "UTC"


def _spaced_interval_days(state: MasteryState, verified_count: int) -> int:
    if state == MasteryState.WEAK:
        return 1
    if state == MasteryState.DEVELOPING:
        return 3 if verified_count >= 2 else 1
    if state == MasteryState.PROFICIENT:
        return 14 if verified_count >= 3 else 7
    if state == MasteryState.STRONG:
        return 30
    return 1


def plan_recommendation_updates(
    *,
    concepts: list[ConceptMasterySummary],
    problems_by_id: dict[UUID, ProblemSummary],
    problem_statuses: dict[UUID, dict[str, Any]],
    submissions: list[SubmissionResponse],
    practice_events: list[PracticeEventResponse],
    mistakes: list[DetectedMistakeResponse],
    existing_recommendations: list[RecommendationResponse],
    timezone_name: str,
    now: datetime,
) -> RecommendationSyncPlan:
    """Compute desired active recommendations and supersede obsolete ones deterministically."""
    tz, _ = _resolve_tz(timezone_name)
    now_utc = now.astimezone(UTC)
    local_today = now_utc.astimezone(tz).date()

    reflected_submission_ids = {
        pe.submission_id for pe in practice_events if pe.submission_id is not None
    }
    accepted_by_problem: dict[UUID, list[SubmissionResponse]] = {}
    last_sub_by_problem: dict[UUID, SubmissionResponse] = {}
    for sub in sorted(submissions, key=lambda s: s.submitted_at):
        last_sub_by_problem[sub.problem_id] = sub
        if sub.outcome == SubmissionOutcome.ACCEPTED:
            accepted_by_problem.setdefault(sub.problem_id, []).append(sub)

    problems_by_concept: dict[UUID, list[ProblemSummary]] = {c.concept_id: [] for c in concepts}
    for prob in sorted(problems_by_id.values(), key=lambda p: p.title):
        for c in prob.concepts:
            problems_by_concept.setdefault(c.id, []).append(prob)

    active_mistakes_by_concept_key: dict[str, list[DetectedMistakeResponse]] = {}
    for mistake in mistakes:
        if mistake.status not in {"open", "reopened"}:
            continue
        for entry in mistake.evidence_entries:
            if not isinstance(entry, dict):
                continue
            for key in entry.get("concept_keys") or []:
                if key:
                    active_mistakes_by_concept_key.setdefault(str(key), []).append(mistake)

    def _prob_status(pid: UUID) -> ProblemStatus:
        raw = problem_statuses.get(pid, {}).get("status")
        return ProblemStatus(str(raw)) if raw else ProblemStatus.NEW

    # Auto-supersede recommendations whose target problem is already Mastered (unless regression)
    mastery_by_cid = {c.concept_id: c for c in concepts}
    supersede_ids: list[UUID] = []
    for rec in existing_recommendations:
        if rec.status not in {
            RecommendationStatus.PENDING,
            RecommendationStatus.IN_PROGRESS,
            RecommendationStatus.DEFERRED,
        }:
            continue
        if rec.problem_id is not None and _prob_status(rec.problem_id) == ProblemStatus.MASTERED:
            c_summary = mastery_by_cid.get(rec.concept_id) if rec.concept_id else None
            if (
                c_summary is None
                or c_summary.mastery_state != MasteryState.WEAK
                or rec.action_type in {ActionType.SAME_PROBLEM_RECALL, ActionType.TRANSFER_PRACTICE}
            ):
                supersede_ids.append(rec.id)

    # Avoid emitting duplicate problem recommendations or resurrecting just-completed items today
    recent_completed_problems = {
        rec.problem_id
        for rec in existing_recommendations
        if rec.problem_id is not None
        and rec.status == RecommendationStatus.COMPLETED
        and rec.completed_at is not None
        and rec.completed_at.astimezone(tz).date() >= local_today
    }
    recently_skipped_problems = {
        rec.problem_id
        for rec in existing_recommendations
        if rec.problem_id is not None
        and rec.status == RecommendationStatus.SKIPPED
        and rec.completed_at is not None
        and rec.completed_at.astimezone(tz).date() >= local_today - timedelta(days=2)
    }
    blocked_problems = recent_completed_problems | recently_skipped_problems

    candidate_rows: list[dict[str, Any]] = []
    chosen_problem_ids: set[UUID] = set()

    def _add_candidate(
        *,
        problem: ProblemSummary | None,
        concept: ConceptMasterySummary | None,
        action_type: ActionType,
        priority_tier: int,
        priority_score: float,
        reason: str,
        evidence_refs: list[str],
        due_at: datetime,
        is_exploratory: bool = False,
    ) -> bool:
        if problem is not None:
            if problem.id in chosen_problem_ids or problem.id in blocked_problems:
                return False
            chosen_problem_ids.add(problem.id)
            dedup_key = f"problem:{problem.id}:{action_type.value}"
        elif concept is not None:
            dedup_key = f"concept:{concept.concept_id}:{action_type.value}"
        else:
            return False

        sched_date = due_at.astimezone(tz).date()
        if sched_date < local_today:
            sched_date = local_today
        candidate_rows.append(
            {
                "problem_id": str(problem.id) if problem else None,
                "concept_id": str(concept.concept_id) if concept else None,
                "action_type": action_type.value,
                "status": "pending",
                "priority_tier": priority_tier,
                "priority_score": round(priority_score, 3),
                "reason": reason,
                "evidence_refs": evidence_refs,
                "algorithm_due_at": due_at.astimezone(UTC).isoformat(),
                "scheduled_for_date": sched_date.isoformat(),
                "manual_pulled": False,
                "is_exploratory": is_exploratory,
                "dedup_key": dedup_key,
            }
        )
        return True

    # Pass 1: Tier 1 & Tier 2 — Overdue regressions, weak concepts, and active mistakes
    for c_sum in concepts:
        c_mistakes = active_mistakes_by_concept_key.get(c_sum.concept_key, [])
        reopened = [m for m in c_mistakes if m.status == "reopened"]
        c_problems = problems_by_concept.get(c_sum.concept_id, [])

        is_weak_or_mistake = c_sum.mastery_state == MasteryState.WEAK or bool(c_mistakes)
        if not is_weak_or_mistake:
            continue

        due_base = c_sum.last_assessed_at or (now_utc - timedelta(days=1))
        if reopened:
            # Tier 1: Overdue regression (strictly highest priority)
            target_prob = next(
                (p for p in c_problems if _prob_status(p.id) != ProblemStatus.MASTERED),
                c_problems[0] if c_problems else None,
            )
            refs = [f"mistake:{m.pattern_code}" for m in reopened]
            if _add_candidate(
                problem=target_prob,
                concept=c_sum,
                action_type=ActionType.SAME_PROBLEM_RECALL,
                priority_tier=1,
                priority_score=100.0 + len(reopened) * 10.0,
                reason=(
                    f"Regression alert in {c_sum.concept_name}: "
                    f"reopened '{reopened[0].pattern_code.replace('_', ' ')}' pattern."
                ),
                evidence_refs=refs,
                due_at=min(due_base, now_utc - timedelta(days=1)),
            ):
                continue

        # Tier 2: Weak concept — unseen transfer problem first, deterministic fallback if none
        unseen = [
            p
            for p in c_problems
            if _prob_status(p.id) == ProblemStatus.NEW and p.id not in blocked_problems
        ]
        if unseen:
            target_prob = unseen[0]
            _add_candidate(
                problem=target_prob,
                concept=c_sum,
                action_type=ActionType.TRANSFER_PRACTICE,
                priority_tier=2,
                priority_score=85.0 + c_sum.active_mistake_count * 5.0,
                reason=(
                    f"Practice unseen {c_sum.concept_name} transfer problem to address weakness."
                ),
                evidence_refs=[f"concept:{c_sum.concept_key}"],
                due_at=due_base,
            )
            continue

        # Fallback 1: previously attempted / solved (non-mastered) problem requiring reinforcement
        reinforcement = [
            p
            for p in c_problems
            if _prob_status(p.id) in {ProblemStatus.ATTEMPTED, ProblemStatus.SOLVED}
            and p.id not in blocked_problems
        ]
        if reinforcement:
            target_prob = reinforcement[0]
            _add_candidate(
                problem=target_prob,
                concept=c_sum,
                action_type=ActionType.SAME_PROBLEM_RECALL,
                priority_tier=2,
                priority_score=78.0,
                reason=(
                    f"Reinforce {c_sum.concept_name} on '{target_prob.title}' "
                    "(no unseen transfer problem remaining)."
                ),
                evidence_refs=[f"concept:{c_sum.concept_key}", f"problem:{target_prob.slug}"],
                due_at=due_base,
            )

    # Pass 2: Tier 2/3 — Unreflected Accepted solves needing calibration (explanation practice)
    for prob in sorted(problems_by_id.values(), key=lambda p: p.title):
        if _prob_status(prob.id) != ProblemStatus.SOLVED or prob.id in blocked_problems:
            continue
        acc_subs = accepted_by_problem.get(prob.id, [])
        if not acc_subs:
            continue
        has_any_reflection = any(s.id in reflected_submission_ids for s in acc_subs) or any(
            pe.problem_id == prob.id for pe in practice_events
        )
        if has_any_reflection:
            continue
        primary_concept = mastery_by_cid.get(prob.concepts[0].id) if prob.concepts else None
        due_at = acc_subs[-1].submitted_at
        _add_candidate(
            problem=prob,
            concept=primary_concept,
            action_type=ActionType.EXPLANATION_PRACTICE,
            priority_tier=3,
            priority_score=70.0,
            reason=(
                f"Log a reflection on '{prob.title}' so Accepted outcome counts as "
                "verified mastery evidence."
            ),
            evidence_refs=[f"submission:{acc_subs[-1].id}"],
            due_at=due_at,
        )

    # Pass 3: Tier 3 & 4 — Developing concepts + due Proficient/Strong spaced reviews
    for c_sum in concepts:
        if c_sum.mastery_state not in {
            MasteryState.DEVELOPING,
            MasteryState.PROFICIENT,
            MasteryState.STRONG,
        }:
            continue
        c_problems = problems_by_concept.get(c_sum.concept_id, [])
        if not c_problems:
            continue
        interval = _spaced_interval_days(c_sum.mastery_state, c_sum.verified_evidence_count)
        last_at = c_sum.last_assessed_at or now_utc
        due_at = last_at + timedelta(days=interval)
        if due_at.astimezone(tz).date() > local_today + timedelta(days=2):
            continue

        is_due_now = due_at.astimezone(tz).date() <= local_today
        tier = 3 if c_sum.mastery_state == MasteryState.DEVELOPING else 4
        unseen = [
            p
            for p in c_problems
            if _prob_status(p.id) == ProblemStatus.NEW and p.id not in blocked_problems
        ]
        reinforcement = [
            p
            for p in c_problems
            if _prob_status(p.id) in {ProblemStatus.ATTEMPTED, ProblemStatus.SOLVED}
            and p.id not in blocked_problems
        ]
        target = unseen[0] if unseen else (reinforcement[0] if reinforcement else None)
        if target is None:
            continue
        action = ActionType.TRANSFER_PRACTICE if unseen else ActionType.SAME_PROBLEM_RECALL
        _add_candidate(
            problem=target,
            concept=c_sum,
            action_type=action,
            priority_tier=tier,
            priority_score=(68.0 if is_due_now else 52.0) + (5.0 if tier == 3 else 0.0),
            reason=(
                f"Scheduled {c_sum.mastery_state.value} review for {c_sum.concept_name} "
                f"on '{target.title}'."
            ),
            evidence_refs=[f"concept:{c_sum.concept_key}"],
            due_at=due_at,
        )

    # Pass 4: Tier 5 — Exploratory calibration for Insufficient Evidence (only when <= 2 active)
    if len(candidate_rows) < 2:
        for c_sum in concepts:
            if c_sum.mastery_state != MasteryState.INSUFFICIENT_EVIDENCE:
                continue
            c_problems = problems_by_concept.get(c_sum.concept_id, [])
            unseen = [
                p
                for p in c_problems
                if _prob_status(p.id) == ProblemStatus.NEW and p.id not in blocked_problems
            ]
            reinforce = [
                p
                for p in c_problems
                if _prob_status(p.id) != ProblemStatus.MASTERED and p.id not in blocked_problems
            ]
            target = unseen[0] if unseen else (reinforce[0] if reinforce else None)
            if target is None:
                continue
            _add_candidate(
                problem=target,
                concept=c_sum,
                action_type=ActionType.CONCEPT_REVISION,
                priority_tier=5,
                priority_score=30.0,
                reason=(
                    f"Exploratory calibration in {c_sum.concept_name}: "
                    "not enough verified evidence yet."
                ),
                evidence_refs=[f"concept:{c_sum.concept_key}"],
                due_at=now_utc,
                is_exploratory=True,
            )
            if len(candidate_rows) >= 2:
                break

    return RecommendationSyncPlan(supersede_ids=supersede_ids, upsert_rows=candidate_rows)


def build_workout_view(
    *,
    recommendations: list[RecommendationResponse],
    daily_workload_limit: int,
    timezone_name: str,
    now: datetime,
) -> WorkoutResponse:
    """Partition active tasks into workload-capped due_today and explicit overdue_backlog."""
    tz, tz_name = _resolve_tz(timezone_name)
    now_utc = now.astimezone(UTC)
    local_today = now_utc.astimezone(tz).date()

    completed_today_count = sum(
        1
        for rec in recommendations
        if rec.status == RecommendationStatus.COMPLETED
        and rec.completed_at is not None
        and rec.completed_at.astimezone(tz).date() == local_today
    )
    remaining_capacity = max(0, daily_workload_limit - completed_today_count)

    # Visible due queue: active non-deferred OR deferred whose defer date arrived OR manual_pulled
    eligible: list[RecommendationResponse] = []
    for rec in recommendations:
        if rec.status in {RecommendationStatus.PENDING, RecommendationStatus.IN_PROGRESS}:
            if rec.scheduled_for_date <= local_today or rec.manual_pulled:
                eligible.append(rec)
        elif rec.status == RecommendationStatus.DEFERRED and (
            rec.scheduled_for_date <= local_today or rec.manual_pulled
        ):
            eligible.append(rec)

    eligible.sort(
        key=lambda r: (
            0 if r.status == RecommendationStatus.IN_PROGRESS else 1,
            0 if r.manual_pulled else 1,
            r.priority_tier,
            -r.priority_score,
            r.algorithm_due_at or datetime.max.replace(tzinfo=UTC),
            r.created_at,
        )
    )

    pinned = [
        r for r in eligible if r.status == RecommendationStatus.IN_PROGRESS or r.manual_pulled
    ]
    pinned_ids = {r.id for r in pinned}
    other_eligible = [r for r in eligible if r.id not in pinned_ids]

    extra_slots = max(0, remaining_capacity - len(pinned))
    due_today = [*pinned, *other_eligible[:extra_slots]]
    overflow = other_eligible[extra_slots:]

    # Overdue backlog includes all overflow tasks that are overdue or due today (never dropped!)
    overdue_backlog: list[RecommendationResponse] = []
    for rec in overflow:
        is_overdue = (
            rec.algorithm_due_at is not None
            and rec.algorithm_due_at.astimezone(tz).date() <= local_today
        )
        if is_overdue or rec.scheduled_for_date <= local_today:
            overdue_backlog.append(rec)

    empty_msg: str | None = None
    if not due_today and not overdue_backlog:
        if completed_today_count > 0:
            empty_msg = (
                f"Daily workload limit ({daily_workload_limit}) reached or queue complete for "
                "today. Pull extra practice only if you want bonus review."
            )
        else:
            empty_msg = (
                "No suitable adaptive workout tasks are pending right now. Log submissions or "
                "reflections to calibrate your next practice set."
            )

    return WorkoutResponse(
        daily_workload_limit=daily_workload_limit,
        due_today=due_today,
        overdue_backlog=overdue_backlog,
        overdue_count=len(overdue_backlog),
        due_today_count=len(due_today),
        completed_today_count=completed_today_count,
        remaining_capacity=remaining_capacity,
        empty_state_message=empty_msg,
        timezone=tz_name,
    )
