"""Shared orchestration helpers connecting ingestion, mastery, and adaptive workout."""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from app.auth import AuthenticatedUser
from app.learning.mastery import MasteryComputationResult, recompute_user_mastery
from app.learning.recommendations import build_workout_view, plan_recommendation_updates
from app.schemas import RecommendationResponse, WorkoutResponse
from app.storage import TrackwiseStore


async def recalculate_and_persist_mastery(
    store: TrackwiseStore,
    user: AuthenticatedUser,
    *,
    trigger_source_type: str | None = None,
    trigger_source_id: UUID | None = None,
    now: datetime | None = None,
) -> MasteryComputationResult:
    """Load user inputs, run deterministic mastery reducer, and persist atomically."""
    inputs = await store.load_user_mastery_inputs(user)
    current_time = now or datetime.now(UTC)
    result = recompute_user_mastery(
        concepts=inputs["concepts"],
        problems_by_id=inputs["problems_by_id"],
        submissions=inputs["submissions"],
        practice_events=inputs["practice_events"],
        analyses=inputs["analyses"],
        mistakes=inputs["mistakes"],
        existing_concept_masteries=inputs["existing_concept_masteries"],
        now=current_time,
        trigger_source_type=trigger_source_type,
        trigger_source_id=trigger_source_id,
    )
    await store.commit_mastery_recalculation(
        user,
        evidence_rows=result.evidence_rows,
        problem_statuses=result.problem_statuses,
        concept_mastery_rows=result.concept_mastery_rows,
        history_rows=result.history_rows,
    )
    return result


async def _sync_and_load_workout_state(
    store: TrackwiseStore,
    user: AuthenticatedUser,
    *,
    now: datetime,
) -> tuple[Any, list[RecommendationResponse], WorkoutResponse]:
    profile, inputs, existing_recs = await asyncio.gather(
        store.get_or_create_profile(user),
        store.load_user_mastery_inputs(user, include_analyses=False),
        store.list_recommendations(user),
    )
    mastery_map = inputs["existing_concept_masteries"]
    masteries = [mastery_map[c.id] for c in inputs["concepts"] if c.id in mastery_map]

    sync_plan = plan_recommendation_updates(
        concepts=masteries,
        problems_by_id=inputs["problems_by_id"],
        problem_statuses=inputs["existing_problem_statuses"],
        submissions=inputs["submissions"],
        practice_events=inputs["practice_events"],
        mistakes=inputs["mistakes"],
        existing_recommendations=existing_recs,
        timezone_name=profile.timezone,
        now=now,
    )
    if sync_plan.supersede_ids or sync_plan.upsert_rows:
        await store.sync_recommendations(
            user,
            supersede_ids=sync_plan.supersede_ids,
            upsert_rows=sync_plan.upsert_rows,
        )
        refreshed_recs = await store.list_recommendations(user)
    else:
        refreshed_recs = existing_recs
    workout = build_workout_view(
        recommendations=refreshed_recs,
        daily_workload_limit=profile.daily_workload_limit,
        timezone_name=profile.timezone,
        now=now,
    )
    return profile, refreshed_recs, workout


async def sync_and_build_workout(
    store: TrackwiseStore,
    user: AuthenticatedUser,
    *,
    now: datetime | None = None,
) -> WorkoutResponse:
    """Reconcile adaptive workout recommendations against latest mastery and build today's view."""
    current_time = now or datetime.now(UTC)
    _profile, _recs, workout = await _sync_and_load_workout_state(store, user, now=current_time)
    return workout


async def pull_additional_workout_tasks(
    store: TrackwiseStore,
    user: AuthenticatedUser,
    *,
    count: int = 1,
    now: datetime | None = None,
) -> tuple[list[RecommendationResponse], WorkoutResponse]:
    """Manually pull up to `count` top backlog/upcoming tasks into today's active workout."""
    current_time = now or datetime.now(UTC)
    profile, all_recs, workout = await _sync_and_load_workout_state(store, user, now=current_time)

    candidates: list[RecommendationResponse] = list(workout.overdue_backlog)
    if len(candidates) < count:
        seen = {r.id for r in candidates} | {r.id for r in workout.due_today}
        for rec in all_recs:
            if rec.id not in seen and rec.status.value in {"pending", "deferred"}:
                candidates.append(rec)
                seen.add(rec.id)

    due_today_ids = {r.id for r in workout.due_today}
    pulled: list[RecommendationResponse] = []
    from app.learning.recommendations import _resolve_tz

    tz, _ = _resolve_tz(profile.timezone)
    local_today = current_time.astimezone(tz).date()

    for rec in candidates:
        if rec.id in due_today_ids:
            continue
        updated = await store.transition_recommendation(
            user,
            recommendation_id=rec.id,
            action="pull",
            pull_date=local_today,
        )
        pulled.append(updated)
        if len(pulled) >= count:
            break

    refreshed_recs = await store.list_recommendations(user)
    updated_workout = build_workout_view(
        recommendations=refreshed_recs,
        daily_workload_limit=profile.daily_workload_limit,
        timezone_name=profile.timezone,
        now=current_time,
    )
    return pulled, updated_workout
