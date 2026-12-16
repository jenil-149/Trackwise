"""Asynchronous knowledge indexing pipeline with idempotent deduplication and retries."""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any
from uuid import UUID

from app.auth import AuthenticatedUser
from app.rag.chunker import (
    KnowledgeChunkDraft,
    build_analysis_finding_chunks,
    build_recurring_mistake_chunk,
)
from app.rag.embeddings import EmbeddingError, EmbeddingProvider, validate_embedding_vector
from app.schemas import KnowledgeSourceType, SubmissionAnalysisResponse

logger = logging.getLogger("trackwise.rag.indexer")


@dataclass(frozen=True)
class IndexingSummary:
    indexed_count: int
    skipped_existing_count: int
    failed_count: int


def _format_pgvector_literal(vec: list[float]) -> str:
    return "[" + ",".join(f"{v:.8g}" for v in vec) + "]"


class KnowledgeIndexer:
    """Deduplicates, embeds, validates, and stores structured knowledge chunks."""

    def __init__(
        self,
        *,
        store: Any,
        provider: EmbeddingProvider,
        batch_size: int = 20,
    ) -> None:
        self._store = store
        self._provider = provider
        self._batch_size = max(1, min(batch_size, 50))

    async def index_drafts(
        self,
        drafts: list[KnowledgeChunkDraft],
        *,
        user: AuthenticatedUser | None = None,
        curated_mode: bool = False,
    ) -> IndexingSummary:
        if not drafts:
            return IndexingSummary(indexed_count=0, skipped_existing_count=0, failed_count=0)

        # In-memory dedup by (user_id, source_type, content_hash)
        deduped: list[KnowledgeChunkDraft] = []
        seen_keys: set[tuple[str, str, str]] = set()
        for draft in drafts:
            if curated_mode and draft.user_id is not None:
                raise ValueError("Curated indexing requires user_id=None.")
            if not curated_mode and (user is None or draft.user_id != user.user_id):
                raise PermissionError("Knowledge chunk ownership mismatch.")
            key = (str(draft.user_id or ""), draft.source_type.value, draft.content_hash)
            if key not in seen_keys:
                seen_keys.add(key)
                deduped.append(draft)

        # Skip drafts already indexed with matching model + embedding_version
        existing_keys: set[tuple[str, str]] = await self._store.get_existing_chunk_signatures(
            user=user,
            curated_mode=curated_mode,
            embedding_model=self._provider.model_version,
            embedding_version=self._provider.embedding_version,
        )
        pending = [
            draft
            for draft in deduped
            if (draft.source_type.value, draft.content_hash) not in existing_keys
        ]
        skipped = len(deduped) - len(pending)
        if not pending:
            return IndexingSummary(indexed_count=0, skipped_existing_count=skipped, failed_count=0)

        indexed = 0
        failed = 0
        for start in range(0, len(pending), self._batch_size):
            batch = pending[start : start + self._batch_size]
            try:
                vectors = await self._provider.embed_texts([item.content for item in batch])
            except EmbeddingError as exc:
                logger.warning("rag_batch_embed_failed code=%s count=%s", exc.code, len(batch))
                failed += len(batch)
                continue

            if len(vectors) != len(batch):
                failed += len(batch)
                continue

            rows_payload: list[dict[str, Any]] = []
            for draft, vec in zip(batch, vectors, strict=True):
                validated = validate_embedding_vector(vec, expected_dim=self._provider.dimension)
                rows_payload.append(
                    {
                        "source_type": draft.source_type.value,
                        "source_id": draft.source_id,
                        "category": draft.category,
                        "title": draft.title,
                        "content": draft.content,
                        "content_hash": draft.content_hash,
                        "embedding": _format_pgvector_literal(validated),
                        "metadata": draft.metadata,
                        "embedding_model": self._provider.model_version,
                        "embedding_version": self._provider.embedding_version,
                        "is_verified": draft.is_verified,
                    }
                )

            if curated_mode:
                saved = await self._store.upsert_curated_knowledge_chunks(rows_payload)
            else:
                saved = await self._store.upsert_user_knowledge_chunks(user, rows_payload)
            indexed += len(saved)

        return IndexingSummary(
            indexed_count=indexed,
            skipped_existing_count=skipped,
            failed_count=failed,
        )


async def index_analysis_background(
    *,
    store: Any,
    provider: EmbeddingProvider,
    user: AuthenticatedUser,
    analysis: SubmissionAnalysisResponse,
    problem_title: str,
    concept_keys: list[str],
    batch_size: int = 20,
) -> IndexingSummary:
    """Non-blocking background helper invoked after submission AST analysis succeeds."""
    try:
        drafts = build_analysis_finding_chunks(
            analysis,
            problem_title=problem_title,
            concept_keys=concept_keys,
        )
        if not drafts:
            return IndexingSummary(indexed_count=0, skipped_existing_count=0, failed_count=0)
        indexer = KnowledgeIndexer(store=store, provider=provider, batch_size=batch_size)
        return await indexer.index_drafts(drafts, user=user, curated_mode=False)
    except Exception as exc:  # pragma: no cover - defensive guard for background tasks
        logger.warning("index_analysis_background_failed error=%s", type(exc).__name__)
        return IndexingSummary(indexed_count=0, skipped_existing_count=0, failed_count=1)


async def index_user_knowledge(
    *,
    store: Any,
    provider: EmbeddingProvider,
    user: AuthenticatedUser,
    include_analyses: bool = True,
    include_mistakes: bool = True,
    submission_id: UUID | None = None,
    batch_size: int = 20,
) -> IndexingSummary:
    """Collect verified user analyses & mistakes (owner-scoped) and index idempotently."""
    drafts: list[KnowledgeChunkDraft] = []

    if include_analyses:
        records = await store.list_user_analysis_sources_for_indexing(
            user,
            submission_id=submission_id,
        )
        for item in records:
            drafts.extend(
                build_analysis_finding_chunks(
                    item["analysis"],
                    problem_title=item["problem_title"],
                    concept_keys=item["concept_keys"],
                )
            )

    if include_mistakes and submission_id is None:
        mistakes = await store.list_detected_mistakes(user)
        for m in mistakes:
            if m.occurrence_count >= 1:
                draft = build_recurring_mistake_chunk(m)
                if (
                    draft is not None
                    and draft.source_type == KnowledgeSourceType.AGGREGATED_MISTAKE
                ):
                    drafts.append(draft)

    indexer = KnowledgeIndexer(store=store, provider=provider, batch_size=batch_size)
    return await indexer.index_drafts(drafts, user=user, curated_mode=False)
