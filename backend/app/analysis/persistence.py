"""Shared Option C analysis + mistake recurrence + mastery persistence helper."""

from __future__ import annotations

from fastapi import BackgroundTasks

from app.analysis.pipeline import utc_now
from app.analysis.recurrence import apply_mistake_recurrence
from app.analysis.types import AnalysisArtifact
from app.auth import AuthenticatedUser
from app.config import Settings, is_embedding_configured
from app.learning.orchestrator import recalculate_and_persist_mastery
from app.rag.embeddings import EmbeddingProvider
from app.rag.indexer import index_analysis_background
from app.schemas import (
    DetectedMistakeResponse,
    ProblemSummary,
    SubmissionAnalysisResponse,
    SubmissionResponse,
)
from app.storage import TrackwiseStore


async def persist_transient_analysis_and_mistakes(
    store: TrackwiseStore,
    user: AuthenticatedUser,
    *,
    analysis_id,
    submission: SubmissionResponse,
    problem: ProblemSummary,
    artifact: AnalysisArtifact,
    settings: Settings,
    embedding_provider: EmbeddingProvider | None = None,
    background_tasks: BackgroundTasks | None = None,
    trigger_source_type: str = "analysis",
) -> tuple[SubmissionAnalysisResponse, list[DetectedMistakeResponse]]:
    """Persist Option C AST findings, update recurring mistake patterns, and refresh mastery."""
    created = await store.create_submission_analysis(
        user,
        analysis_id=analysis_id,
        submission=submission,
        artifact=artifact,
    )
    await store.mark_submission_analysed(user, submission.id)

    existing_by_pattern = await store.list_mistake_snapshots_by_pattern(user)
    recurrence_result = apply_mistake_recurrence(
        existing_by_pattern=existing_by_pattern,
        findings=artifact.findings,
        parse_status=artifact.parse_status,
        submission_id=submission.id,
        analysis_id=analysis_id,
        problem_id=submission.problem_id,
        problem_concept_keys=[c.key for c in problem.concepts],
        now=utc_now(),
    )
    updated_mistakes = await store.upsert_detected_mistakes(
        user, recurrence_result.upserted_mistakes
    )
    updated_by_pattern = {item.pattern_code: item for item in updated_mistakes}
    related_patterns = [
        updated_by_pattern[snap.pattern_code]
        for snap in recurrence_result.related_historical_patterns
        if snap.pattern_code in updated_by_pattern
        and updated_by_pattern[snap.pattern_code].status != "observing"
    ]

    await recalculate_and_persist_mastery(
        store,
        user,
        trigger_source_type=trigger_source_type,
        trigger_source_id=created.id,
    )

    if (
        background_tasks is not None
        and embedding_provider is not None
        and settings.backend_env != "test"
        and is_embedding_configured(settings)
        and artifact.findings
    ):
        background_tasks.add_task(
            index_analysis_background,
            store=store,
            provider=embedding_provider,
            user=user,
            analysis=created.model_copy(update={"submission_outcome": submission.outcome}),
            problem_title=problem.title,
            concept_keys=[c.key for c in problem.concepts],
            batch_size=settings.embedding_batch_size,
        )

    return created, related_patterns
