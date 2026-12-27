"""Submission ingestion adapters: manual entry, JSON batch import, and permitted metadata sync.

Enforces Option C (never persists raw source code), idempotent duplicate handling,
partial-field tracking without fabrication, and explicit deferral of session-cookie sync.
"""

import contextlib
import re
from datetime import UTC, datetime
from typing import Any

import httpx
from fastapi import HTTPException, status

from app.analysis.adapter import normalize_language as normalize_adapter_language
from app.auth import AuthenticatedUser
from app.learning import enrich_problems_with_curated_tags
from app.learning.orchestrator import recalculate_and_persist_mastery
from app.schemas import (
    Difficulty,
    JsonImportItem,
    JsonImportRequest,
    JsonImportResponse,
    ProblemSummary,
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
    return normalize_adapter_language(raw_language), False


_FORBIDDEN_METADATA_KEYS = frozenset({"code", "source_code", "raw_code", "submission_code"})


def _strip_forbidden_keys(value: Any, *, depth: int = 0) -> Any:
    if depth >= 8:
        return None
    if isinstance(value, dict):
        return {
            k: _strip_forbidden_keys(v, depth=depth + 1)
            for k, v in value.items()
            if str(k).lower() not in _FORBIDDEN_METADATA_KEYS
        }
    if isinstance(value, list):
        return [_strip_forbidden_keys(item, depth=depth + 1) for item in value]
    return value


def _sanitize_metadata(raw_metadata: dict[str, Any], missing_fields: list[str]) -> dict[str, Any]:
    # Defense-in-depth for Option C: strip any accidental raw-code keys recursively.
    clean = _strip_forbidden_keys(raw_metadata)
    if not isinstance(clean, dict):
        clean = {}
    if missing_fields:
        clean["missing_fields"] = sorted(set(missing_fields))
    return clean


async def ingest_manual_submission(
    store: TrackwiseStore,
    user: AuthenticatedUser,
    payload: SubmissionCreate,
    *,
    enrichment_limit: int = 0,
    graphql_transport: httpx.AsyncBaseTransport | None = None,
    http_client: httpx.AsyncClient | None = None,
) -> SubmissionResponse:
    problem_provider = (
        "leetcode"
        if payload.provider in {"leetcode", "leetcode_public", "leetcode_extension"}
        else payload.provider
    )
    problem_slug = payload.problem_slug.strip().lower() if payload.problem_slug else None
    problem = await store.resolve_or_create_problem(
        user,
        problem_id=payload.problem_id,
        problem_slug=problem_slug,
        title=None,
        difficulty=Difficulty.UNKNOWN,
        provider=problem_provider,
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
        if not problem.concepts and enrichment_limit > 0:
            await enrich_problems_with_curated_tags(
                store,
                user,
                problems=[problem],
                max_requests=enrichment_limit,
                transport=graphql_transport,
                http_client=http_client,
            )
        await recalculate_and_persist_mastery(
            store,
            user,
            trigger_source_type="submission",
            trigger_source_id=submission.id,
        )
    return submission


async def ingest_json_batch(
    store: TrackwiseStore,
    user: AuthenticatedUser,
    payload: JsonImportRequest,
    *,
    enrichment_limit: int = 0,
    graphql_transport: httpx.AsyncBaseTransport | None = None,
    http_client: httpx.AsyncClient | None = None,
) -> JsonImportResponse:
    return await _ingest_items(
        store,
        user,
        provider=payload.provider,
        items=payload.items,
        enrichment_limit=enrichment_limit,
        graphql_transport=graphql_transport,
        http_client=http_client,
    )


async def _ingest_items(
    store: TrackwiseStore,
    user: AuthenticatedUser,
    *,
    provider: str,
    items: list[JsonImportItem],
    enrichment_limit: int = 0,
    graphql_transport: httpx.AsyncBaseTransport | None = None,
    http_client: httpx.AsyncClient | None = None,
) -> JsonImportResponse:
    imported = 0
    duplicates = 0
    failed = 0
    errors: list[str] = []
    results: list[SubmissionResponse] = []
    untagged_problems: list[ProblemSummary] = []
    last_new_sub_id = None

    problem_provider = (
        "leetcode"
        if provider in {"leetcode", "leetcode_public", "leetcode_extension"}
        else provider
    )
    prepared: list[tuple[int, str, dict[str, Any]]] = []
    specs: list[dict[str, Any]] = []
    for idx, item in enumerate(items):
        slug = item.problem_slug.strip().lower()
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
        specs.append(
            {
                "problem_slug": slug,
                "title": item.problem_title,
                "difficulty": item.difficulty,
                "provider": problem_provider,
            }
        )
        prepared.append(
            (
                idx,
                slug,
                {
                    "provider": provider,
                    "external_submission_id": item.external_submission_id,
                    "language": language,
                    "outcome": outcome,
                    "submitted_at": submitted_at,
                    "ingestion_status": "partial" if missing else "recorded",
                    "metadata": _sanitize_metadata(item.metadata, missing),
                },
            )
        )

    resolved_problems: dict[str, ProblemSummary] = {}
    if specs:
        try:
            resolved_problems = await store.bulk_resolve_or_create_problems(user, specs=specs)
        except HTTPException as exc:
            if exc.status_code not in {400, 422}:
                raise
            # Isolate bad problem spec without failing the entire batch.
            seen_slugs: set[str] = set()
            for spec in specs:
                slug = spec["problem_slug"]
                if slug in seen_slugs:
                    continue
                seen_slugs.add(slug)
                with contextlib.suppress(HTTPException):
                    resolved_problems[slug] = await store.resolve_or_create_problem(
                        user,
                        problem_id=None,
                        problem_slug=slug,
                        title=spec["title"],
                        difficulty=spec["difficulty"],
                        provider=spec["provider"],
                    )

    ready_entries: list[tuple[int, ProblemSummary, dict[str, Any]]] = []
    for idx, slug, row_data in prepared:
        problem = resolved_problems.get(slug)
        if problem is None:
            failed += 1
            errors.append(f"Item {idx}: Failed to resolve problem '{slug}'.")
            continue
        ready_entries.append((idx, problem, {**row_data, "problem_id": problem.id}))

    status_updates: list[tuple[Any, SubmissionOutcome, datetime]] = []
    if ready_entries:
        chunk_size = 50
        for start in range(0, len(ready_entries), chunk_size):
            chunk = ready_entries[start : start + chunk_size]
            chunk_rows = [row for _idx, _prob, row in chunk]
            try:
                saved_subs = await store.bulk_insert_submissions_idempotent(user, rows=chunk_rows)
                pairs = [
                    (prob, sub) for (_idx, prob, _row), sub in zip(chunk, saved_subs, strict=True)
                ]
            except HTTPException as exc:
                if exc.status_code not in {400, 409, 422}:
                    raise
                pairs = []
                for idx, prob, row in chunk:
                    try:
                        sub = await store.insert_submission_idempotent(
                            user,
                            problem_id=row["problem_id"],
                            provider=row["provider"],
                            external_submission_id=row["external_submission_id"],
                            language=row["language"],
                            outcome=row["outcome"],
                            submitted_at=row["submitted_at"],
                            ingestion_status=row["ingestion_status"],
                            metadata=row["metadata"],
                        )
                        pairs.append((prob, sub))
                    except HTTPException as row_exc:
                        failed += 1
                        errors.append(f"Item {idx}: {row_exc.detail}")

            for prob, sub in pairs:
                if sub.deduplicated:
                    duplicates += 1
                else:
                    imported += 1
                    last_new_sub_id = sub.id
                    if not prob.concepts:
                        untagged_problems.append(prob)
                    status_updates.append((prob.id, sub.outcome, sub.submitted_at))
                results.append(sub)

    if status_updates:
        await store.bulk_update_problem_statuses(user, updates=status_updates)

    if untagged_problems and enrichment_limit > 0:
        await enrich_problems_with_curated_tags(
            store,
            user,
            problems=untagged_problems,
            max_requests=enrichment_limit,
            transport=graphql_transport,
            http_client=http_client,
        )
    if imported > 0:
        await recalculate_and_persist_mastery(
            store,
            user,
            trigger_source_type="submission",
            trigger_source_id=last_new_sub_id,
        )

    return JsonImportResponse(
        imported_count=imported,
        duplicate_count=duplicates,
        failed_count=failed,
        errors=errors,
        submissions=results,
    )


ALLOWED_SYNC_PROVIDERS = {"leetcode_public", "json_import", "leetcode_extension"}
_LEETCODE_GRAPHQL_URL = "https://leetcode.com/graphql"
_LEETCODE_USERNAME_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_RECENT_SUBMISSIONS_QUERY = """
query recentPublicSubmissions($username: String!, $limit: Int!) {
  matchedUser(username: $username) {
    username
  }
  recentSubmissionList(username: $username, limit: $limit) {
    id
    title
    titleSlug
    timestamp
    statusDisplay
    lang
  }
  recentAcSubmissionList(username: $username, limit: $limit) {
    id
    title
    titleSlug
    timestamp
  }
}
"""


async def fetch_leetcode_public_submissions(
    *,
    username: str,
    limit: int = 20,
    transport: httpx.AsyncBaseTransport | None = None,
    http_client: httpx.AsyncClient | None = None,
) -> list[JsonImportItem]:
    """Fetch permitted public recent submissions for a LeetCode handle (no cookies/code)."""
    clean_username = username.strip()
    if not _LEETCODE_USERNAME_RE.match(clean_username):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="LeetCode username may contain only letters, numbers, '-' and '_'.",
        )

    headers = {
        "Content-Type": "application/json",
        "Origin": "https://leetcode.com",
        "Referer": "https://leetcode.com",
        "User-Agent": (
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36"
        ),
    }
    json_body = {
        "query": _RECENT_SUBMISSIONS_QUERY,
        "variables": {"username": clean_username, "limit": limit},
    }
    try:
        if http_client is not None and transport is None:
            resp = await http_client.post(_LEETCODE_GRAPHQL_URL, headers=headers, json=json_body)
        else:
            async with httpx.AsyncClient(timeout=10.0, transport=transport) as client:
                resp = await client.post(_LEETCODE_GRAPHQL_URL, headers=headers, json=json_body)
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Unable to reach LeetCode public GraphQL API.",
        ) from exc

    if resp.status_code == status.HTTP_429_TOO_MANY_REQUESTS:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="LeetCode public API rate-limited this request; retry shortly.",
        )
    if resp.status_code >= 400:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"LeetCode public GraphQL returned status {resp.status_code}.",
        )

    try:
        body = resp.json()
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Unexpected non-JSON response from LeetCode public GraphQL API.",
        ) from exc
    data = body.get("data") if isinstance(body, dict) else None
    if not isinstance(data, dict):
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Unexpected response from LeetCode public GraphQL API.",
        )

    if data.get("matchedUser") is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"LeetCode user '{clean_username}' was not found or is not public.",
        )

    raw_recent = list(data.get("recentSubmissionList") or [])
    raw_ac = list(data.get("recentAcSubmissionList") or [])
    seen_ids: set[str] = set()
    items: list[JsonImportItem] = []

    for entry, default_status in [
        *((e, None) for e in raw_recent),
        *((e, "Accepted") for e in raw_ac),
    ]:
        if not isinstance(entry, dict):
            continue
        slug = str(entry.get("titleSlug") or "").strip().lower()
        if not slug:
            continue
        raw_ts = entry.get("timestamp")
        submitted_at: datetime | None = None
        if raw_ts is not None:
            try:
                submitted_at = datetime.fromtimestamp(int(str(raw_ts)), tz=UTC)
            except ValueError:
                submitted_at = None
        ext_id = str(entry.get("id") or f"{slug}-{raw_ts or 'unknown'}")
        if ext_id in seen_ids:
            continue
        seen_ids.add(ext_id)
        items.append(
            JsonImportItem(
                problem_slug=slug,
                problem_title=entry.get("title"),
                external_submission_id=ext_id,
                language=entry.get("lang"),
                outcome=entry.get("statusDisplay") or default_status,
                submitted_at=submitted_at,
                metadata={
                    "source": "leetcode_graphql_public",
                    "leetcode_username": clean_username,
                },
            )
        )
    return items


async def run_provider_sync(
    store: TrackwiseStore,
    user: AuthenticatedUser,
    *,
    provider: str,
    payload: SyncRequest,
    graphql_transport: httpx.AsyncBaseTransport | None = None,
    enrichment_limit: int = 0,
    http_client: httpx.AsyncClient | None = None,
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

    sync_items = list(payload.items)
    fetched_handle = payload.username.strip() if payload.username else None
    if normalized_provider == "leetcode_public" and fetched_handle and not sync_items:
        try:
            sync_items = await fetch_leetcode_public_submissions(
                username=fetched_handle,
                limit=payload.limit,
                transport=graphql_transport,
                http_client=http_client,
            )
        except HTTPException as exc:
            await store.upsert_sync_state(
                user,
                provider=normalized_provider,
                cursor=resume_cursor,
                status_value="failed",
                last_error=str(exc.detail),
                last_synced_at=existing_state.get("last_synced_at") if existing_state else None,
            )
            raise

    batch = await _ingest_items(
        store,
        user,
        provider=normalized_provider,
        items=sync_items,
        enrichment_limit=enrichment_limit,
        graphql_transport=graphql_transport,
        http_client=http_client,
    )
    default_cursor = (
        f"{fetched_handle}:{datetime.now(UTC).isoformat()}"
        if fetched_handle
        else f"cursor-{datetime.now(UTC).isoformat()}"
    )
    next_cursor = (
        f"{fetched_handle}:{datetime.now(UTC).isoformat()}"
        if fetched_handle
        else (payload.cursor or resume_cursor or default_cursor)
    )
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
            f"Synced {batch.imported_count} public submission(s) for '{fetched_handle}'."
            if fetched_handle
            else (
                "Public metadata sync completed. Private unsuccessful submission histories "
                "unavailable from public endpoints can be logged via manual or JSON import."
            )
        ),
    )
