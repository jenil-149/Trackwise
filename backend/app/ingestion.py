"""Submission ingestion adapters: manual entry, JSON batch import, and permitted metadata sync.

Enforces Option C (never persists raw source code), idempotent duplicate handling,
partial-field tracking without fabrication, and explicit deferral of session-cookie sync.
"""

from datetime import UTC, datetime
from typing import Any

from fastapi import HTTPException, status

from app.auth import AuthenticatedUser
from app.schemas import (
    Difficulty,
    JsonImportItem,
    JsonImportRequest,
    JsonImportResponse,
    SubmissionCreate,
    SubmissionOutcome,
    SubmissionResponse,
    SyncRequest,
    SyncResponse,
)
from app.storage import TrackwiseStore

_OUTCOME_MAP: dict[str, SubmissionOutcome] = {
    "accepted": SubmissionOutcome.ACCEPTED,
    "ac": SubmissionOutcome.ACCEPTED,
    "wrong answer": SubmissionOutcome.WRONG_ANSWER,
    "wa": SubmissionOutcome.WRONG_ANSWER,
    "time limit exceeded": SubmissionOutcome.TIME_LIMIT_EXCEEDED,
    "tle": SubmissionOutcome.TIME_LIMIT_EXCEEDED,
    "runtime error": SubmissionOutcome.RUNTIME_ERROR,
    "re": SubmissionOutcome.RUNTIME_ERROR,
    "compilation error": SubmissionOutcome.COMPILATION_ERROR,
    "compile error": SubmissionOutcome.COMPILATION_ERROR,
    "ce": SubmissionOutcome.COMPILATION_ERROR,
}


def normalize_outcome(raw_outcome: str | None) -> tuple[SubmissionOutcome, bool]:
    if not raw_outcome or not raw_outcome.strip():
        return SubmissionOutcome.UNKNOWN, True
    key = raw_outcome.strip().lower()
    if key in _OUTCOME_MAP:
        return _OUTCOME_MAP[key], False
    return SubmissionOutcome.UNKNOWN, True


def normalize_language(raw_language: str | None) -> tuple[str, bool]:
    if not raw_language or not raw_language.strip():
        return "unknown", True
    normalized = raw_language.strip().lower()
    aliases = {"c++": "cpp", "c++17": "cpp", "c++20": "cpp", "py": "python", "python3": "python"}
    return aliases.get(normalized, normalized), False


def _sanitize_metadata(raw_metadata: dict[str, Any], missing_fields: list[str]) -> dict[str, Any]:
    # Defense-in-depth for Option C: strip any accidental raw-code keys from metadata.
    forbidden_keys = {"code", "source_code", "raw_code", "submission_code"}
    clean = {k: v for k, v in raw_metadata.items() if k.lower() not in forbidden_keys}
    if missing_fields:
        clean["missing_fields"] = sorted(set(missing_fields))
    return clean


async def ingest_manual_submission(
    store: TrackwiseStore,
    user: AuthenticatedUser,
    payload: SubmissionCreate,
) -> SubmissionResponse:
    problem = await store.resolve_or_create_problem(
        user,
        problem_id=payload.problem_id,
        problem_slug=payload.problem_slug,
        title=None,
        difficulty=Difficulty.UNKNOWN,
        provider=payload.provider,
    )
    missing: list[str] = []
    language, lang_missing = normalize_language(payload.language)
    if lang_missing:
        missing.append("language")
    if payload.submitted_at is None:
        missing.append("submitted_at")
    submitted_at = payload.submitted_at or datetime.now(UTC)

    submission = await store.insert_submission_idempotent(
        user,
        problem_id=problem.id,
        provider=payload.provider,
        external_submission_id=payload.external_submission_id,
        language=language,
        outcome=payload.outcome,
        submitted_at=submitted_at,
        ingestion_status="partial" if missing else "recorded",
        metadata=_sanitize_metadata(payload.metadata, missing),
    )
    if not submission.deduplicated:
        await store.update_problem_status_from_submission(
            user,
            problem_id=problem.id,
            outcome=submission.outcome,
            submitted_at=submission.submitted_at,
        )
    return submission


async def ingest_json_batch(
    store: TrackwiseStore,
    user: AuthenticatedUser,
    payload: JsonImportRequest,
) -> JsonImportResponse:
    return await _ingest_items(
        store,
        user,
        provider=payload.provider,
        items=payload.items,
    )


async def _ingest_items(
    store: TrackwiseStore,
    user: AuthenticatedUser,
    *,
    provider: str,
    items: list[JsonImportItem],
) -> JsonImportResponse:
    imported = 0
    duplicates = 0
    failed = 0
    errors: list[str] = []
    results: list[SubmissionResponse] = []

    for idx, item in enumerate(items):
        try:
            problem = await store.resolve_or_create_problem(
                user,
                problem_id=None,
                problem_slug=item.problem_slug.strip().lower(),
                title=item.problem_title,
                difficulty=item.difficulty,
                provider=provider,
            )
            missing: list[str] = []
            language, lang_missing = normalize_language(item.language)
            if lang_missing:
                missing.append("language")
            outcome, outcome_missing = normalize_outcome(item.outcome)
            if outcome_missing:
                missing.append("outcome")
            if item.submitted_at is None:
                missing.append("submitted_at")
            submitted_at = item.submitted_at or datetime.now(UTC)

            sub = await store.insert_submission_idempotent(
                user,
                problem_id=problem.id,
                provider=provider,
                external_submission_id=item.external_submission_id,
                language=language,
                outcome=outcome,
                submitted_at=submitted_at,
                ingestion_status="partial" if missing else "recorded",
                metadata=_sanitize_metadata(item.metadata, missing),
            )
            if sub.deduplicated:
                duplicates += 1
            else:
                imported += 1
                await store.update_problem_status_from_submission(
                    user,
                    problem_id=problem.id,
                    outcome=sub.outcome,
                    submitted_at=sub.submitted_at,
                )
            results.append(sub)
        except HTTPException as exc:
            failed += 1
            errors.append(f"Item {idx}: {exc.detail}")

    return JsonImportResponse(
        imported_count=imported,
        duplicate_count=duplicates,
        failed_count=failed,
        errors=errors,
        submissions=results,
    )


ALLOWED_SYNC_PROVIDERS = {"leetcode_public", "json_import"}


async def run_provider_sync(
    store: TrackwiseStore,
    user: AuthenticatedUser,
    *,
    provider: str,
    payload: SyncRequest,
) -> SyncResponse:
    normalized_provider = provider.strip().lower()
    if normalized_provider in {"leetcode_cookie", "leetcode_session"}:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "Session-cookie LeetCode sync is deferred pending terms and security review. "
                "Use manual entry, JSON import, or permitted public metadata sync."
            ),
        )
    if normalized_provider not in ALLOWED_SYNC_PROVIDERS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported sync provider '{provider}'.",
        )

    existing_state = await store.get_sync_state(user, normalized_provider)
    resume_cursor = payload.cursor or (existing_state.get("cursor") if existing_state else None)

    await store.upsert_sync_state(
        user,
        provider=normalized_provider,
        cursor=resume_cursor,
        status_value="running",
        last_error=None,
        last_synced_at=existing_state.get("last_synced_at") if existing_state else None,
    )

    if payload.simulate_failure:
        await store.upsert_sync_state(
            user,
            provider=normalized_provider,
            cursor=resume_cursor,
            status_value="failed",
            last_error="Simulated sync interruption; resume from preserved cursor.",
            last_synced_at=existing_state.get("last_synced_at") if existing_state else None,
        )
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Sync interrupted; cursor preserved for safe retry.",
        )

    batch = await _ingest_items(
        store,
        user,
        provider=normalized_provider,
        items=payload.items,
    )
    next_cursor = payload.cursor or resume_cursor or f"cursor-{datetime.now(UTC).isoformat()}"
    await store.upsert_sync_state(
        user,
        provider=normalized_provider,
        cursor=next_cursor,
        status_value="succeeded",
        last_error=None,
        last_synced_at=datetime.now(UTC),
    )

    return SyncResponse(
        provider=normalized_provider,
        status="succeeded",
        cursor=next_cursor,
        imported_count=batch.imported_count,
        duplicate_count=batch.duplicate_count,
        message=(
            "Public metadata sync completed. Private unsuccessful submission histories "
            "unavailable from public endpoints can be logged via manual or JSON import."
        ),
    )
