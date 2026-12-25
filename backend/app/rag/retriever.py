"""Hybrid RAG Retriever (Dense pgvector + Sparse PostgreSQL FTS + RRF + Metadata Reranking)."""

from __future__ import annotations

import logging
import math
import re
import time
from dataclasses import dataclass, field
from typing import Any
from uuid import UUID

from app.analysis.providers.llm_gemini import is_gemini_sdk_available
from app.auth import AuthenticatedUser
from app.config import Settings, is_embedding_configured
from app.rag.embeddings import (
    DEFAULT_EMBEDDING_DIMENSION,
    DEFAULT_EMBEDDING_MODEL,
    DEFAULT_EMBEDDING_VERSION,
    EmbeddingProvider,
    GeminiEmbeddingProvider,
    validate_embedding_vector,
)
from app.schemas import (
    HybridRetrievedChunk,
    KnowledgeSourceType,
    MentorEvidenceItem,
    MentorEvidenceSourceType,
)
from app.storage import TrackwiseStore

logger = logging.getLogger("trackwise.rag.retriever")

_AUTO_PROVIDER: Any = object()
_MAX_SPARSE_TERMS = 12
_MAX_DENSE_QUERY_CHARS = 512
_MAX_EVIDENCE_EXCERPT_CHARS = 320
_CONCEPT_BOOST = 0.015
_ACTIVE_MISTAKE_BOOST = 0.020
_OPEN_MISTAKE_STATUS_BOOST = 0.006
_SAME_PROBLEM_BOOST = 0.008
_RESOLVED_MISTAKE_DEMOTION = -0.004

_FTS_STOPWORDS = frozenset(
    {
        "a",
        "an",
        "and",
        "are",
        "as",
        "at",
        "be",
        "by",
        "can",
        "could",
        "do",
        "does",
        "for",
        "from",
        "get",
        "got",
        "how",
        "i",
        "if",
        "in",
        "into",
        "is",
        "it",
        "my",
        "not",
        "of",
        "on",
        "or",
        "should",
        "so",
        "that",
        "the",
        "their",
        "this",
        "to",
        "was",
        "we",
        "were",
        "what",
        "when",
        "where",
        "which",
        "why",
        "with",
        "you",
    }
)


@dataclass(frozen=True)
class HybridRetrievalResult:
    """Bounded, verified hybrid retrieval output ready for grounded Mentor generation."""

    chunks: list[HybridRetrievedChunk] = field(default_factory=list)
    evidence: list[MentorEvidenceItem] = field(default_factory=list)
    allowed_chunk_ids: tuple[str, ...] = ()
    sparse_only: bool = False
    embedding_failed: bool = False
    rpc_failed: bool = False
    degraded_reason: str | None = None
    embedding_latency_ms: int | None = None
    retrieval_latency_ms: int | None = None


def build_optional_embedding_provider(
    settings: Settings, *, client: Any | None = None
) -> EmbeddingProvider | None:
    """Return GeminiEmbeddingProvider when configured and SDK-available, else None."""
    if not is_embedding_configured(settings) or not is_gemini_sdk_available():
        return None
    return GeminiEmbeddingProvider(
        api_key=settings.gemini_api_key,
        model_version=settings.embedding_model,
        embedding_version=settings.embedding_version,
        dimension=settings.embedding_dimension,
        timeout_seconds=settings.embedding_timeout_seconds,
        max_retries=settings.embedding_max_retries,
        client=client,
    )


def _extract_fts_keywords(text: str) -> list[str]:
    seen: set[str] = set()
    ordered: list[str] = []
    for raw_tok in re.findall(r"[a-zA-Z0-9_]+", text.lower()):
        if len(raw_tok) < 2 or raw_tok in _FTS_STOPWORDS or raw_tok in seen:
            continue
        seen.add(raw_tok)
        ordered.append(raw_tok)
    return ordered


def build_retrieval_queries(
    *,
    query_text: str = "",
    problem_title: str | None = None,
    concept_keys: list[str] | None = None,
    active_mistake_patterns: list[str] | None = None,
) -> tuple[str, str]:
    """Build sanitized sparse OR-keyword query and bounded semantic dense query."""
    clean_question = " ".join((query_text or "").split()).strip()
    clean_title = " ".join((problem_title or "").split()).strip()
    concepts = [c.strip() for c in (concept_keys or []) if c and c.strip()]
    mistakes = [m.strip() for m in (active_mistake_patterns or []) if m and m.strip()]

    sparse_terms: list[str] = []
    seen_terms: set[str] = set()
    for source in (
        clean_question,
        " ".join(mistakes),
        " ".join(concepts),
        clean_title,
    ):
        for kw in _extract_fts_keywords(source):
            if kw not in seen_terms:
                seen_terms.add(kw)
                sparse_terms.append(kw)
            if len(sparse_terms) >= _MAX_SPARSE_TERMS:
                break
        if len(sparse_terms) >= _MAX_SPARSE_TERMS:
            break

    if not sparse_terms and not clean_question:
        return "", ""

    sparse_query = (
        " OR ".join(sparse_terms)
        if len(sparse_terms) > 1
        else (sparse_terms[0] if sparse_terms else clean_question)
    )

    dense_parts: list[str] = []
    if clean_question:
        dense_parts.append(clean_question)
    if clean_title:
        dense_parts.append(f"Problem: {clean_title}")
    if concepts:
        dense_parts.append(f"Concepts: {', '.join(concepts[:6])}")
    if mistakes:
        dense_parts.append(f"Recurring mistakes: {', '.join(mistakes[:6])}")

    dense_query = " | ".join(dense_parts)[:_MAX_DENSE_QUERY_CHARS].strip()
    return sparse_query, dense_query


def _truncate_excerpt(text: str, limit: int = _MAX_EVIDENCE_EXCERPT_CHARS) -> str:
    compact = " ".join(text.split()).strip()
    if len(compact) <= limit:
        return compact
    return compact[: limit - 3].rstrip() + "..."


def _is_valid_owned_chunk(row: Any, caller_user_id: UUID) -> bool:
    if not isinstance(row, HybridRetrievedChunk):
        return False
    if not isinstance(row.chunk_id, UUID):
        return False
    if not isinstance(row.content, str) or not row.content.strip():
        return False
    if not math.isfinite(row.rrf_score):
        return False
    # Strict isolation: private chunks belong strictly to caller; global chunks must be verified
    if row.user_id is None:
        return bool(row.is_verified)
    return row.user_id == caller_user_id


def _normalize_dedup_key(chunk: HybridRetrievedChunk) -> tuple[str, str]:
    normalized_content = " ".join(chunk.content.lower().split())[:200]
    return (chunk.source_type.value, normalized_content)


def _compute_rerank_score(
    chunk: HybridRetrievedChunk,
    *,
    concept_set: set[str],
    active_mistake_set: set[str],
    problem_id: UUID | None,
) -> float:
    score = float(chunk.rrf_score)
    meta = chunk.metadata if isinstance(chunk.metadata, dict) else {}

    raw_concepts = meta.get("concept_keys")
    chunk_concepts: set[str] = set()
    if isinstance(raw_concepts, list):
        chunk_concepts = {str(item).strip().lower() for item in raw_concepts if str(item).strip()}
    if chunk.category.strip().lower() in concept_set or bool(chunk_concepts & concept_set):
        score += _CONCEPT_BOOST

    pattern_code = str(meta.get("pattern_code") or "").strip().lower()
    category_lower = chunk.category.strip().lower()
    if pattern_code in active_mistake_set or category_lower in active_mistake_set:
        score += _ACTIVE_MISTAKE_BOOST

    mistake_status = str(meta.get("mistake_status") or "").strip().lower()
    if mistake_status in {"open", "reopened"}:
        score += _OPEN_MISTAKE_STATUS_BOOST
    elif mistake_status == "resolved" and active_mistake_set:
        score += _RESOLVED_MISTAKE_DEMOTION

    if problem_id is not None and str(meta.get("problem_id") or "") == str(problem_id):
        score += _SAME_PROBLEM_BOOST

    return round(score, 8)


def _build_evidence_item(chunk: HybridRetrievedChunk) -> MentorEvidenceItem:
    title = chunk.title or chunk.category.replace("_", " ").title()
    if chunk.user_id is None:
        prefix = (
            "Curated pattern note"
            if chunk.source_type == KnowledgeSourceType.DSA_CURATED
            else "Curated rubric note"
        )
    elif chunk.source_type == KnowledgeSourceType.AGGREGATED_MISTAKE:
        prefix = "Observed recurring mistake"
    else:
        prefix = "Observed past analysis"

    label = _truncate_excerpt(f"{prefix}: {title}", limit=240)
    excerpt = _truncate_excerpt(chunk.content, limit=_MAX_EVIDENCE_EXCERPT_CHARS)
    return MentorEvidenceItem(
        source_type=MentorEvidenceSourceType.KNOWLEDGE_CHUNK,
        source_id=str(chunk.chunk_id),
        label=label,
        excerpt=excerpt,
    )


class HybridRetriever:
    """Executes single-round Hybrid RAG retrieval (768d pgvector + Postgres FTS + RRF + Rerank)."""

    def __init__(
        self,
        store: TrackwiseStore,
        *,
        settings: Settings | None = None,
        embedding_provider: EmbeddingProvider | None = _AUTO_PROVIDER,
    ) -> None:
        self._store = store
        self._settings = settings or Settings()
        if embedding_provider is _AUTO_PROVIDER:
            self._embedding_provider = build_optional_embedding_provider(self._settings)
        else:
            self._embedding_provider = embedding_provider

    async def retrieve(
        self,
        user: AuthenticatedUser,
        *,
        query_text: str = "",
        problem_id: UUID | None = None,
        problem_title: str | None = None,
        concept_keys: list[str] | None = None,
        active_mistake_patterns: list[str] | None = None,
        category: str | None = None,
        source_types: list[KnowledgeSourceType] | None = None,
        match_count: int = 6,
        rrf_k: int = 60,
    ) -> HybridRetrievalResult:
        clamped_limit = max(1, min(int(match_count), 20))
        clamped_k = max(1, min(int(rrf_k), 200))

        sparse_query, dense_query = build_retrieval_queries(
            query_text=query_text,
            problem_title=problem_title,
            concept_keys=concept_keys,
            active_mistake_patterns=active_mistake_patterns,
        )
        if not sparse_query and not dense_query:
            return HybridRetrievalResult(
                chunks=[],
                evidence=[],
                allowed_chunk_ids=(),
                sparse_only=True,
                degraded_reason="empty_query",
            )

        embedding_model = (
            getattr(self._embedding_provider, "model_version", None)
            or self._settings.embedding_model
            or DEFAULT_EMBEDDING_MODEL
        )
        embedding_version = (
            getattr(self._embedding_provider, "embedding_version", None)
            or self._settings.embedding_version
            or DEFAULT_EMBEDDING_VERSION
        )
        expected_dim = int(
            getattr(self._embedding_provider, "dimension", None)
            or self._settings.embedding_dimension
            or DEFAULT_EMBEDDING_DIMENSION
        )

        query_embedding: list[float] | None = None
        sparse_only = self._embedding_provider is None
        embedding_failed = False
        degraded_reason: str | None = "embedding_provider_unavailable" if sparse_only else None
        embedding_latency_ms: int | None = None

        if self._embedding_provider is not None and dense_query:
            emb_start = time.monotonic()
            try:
                vectors = await self._embedding_provider.embed_texts([dense_query])
                embedding_latency_ms = max(0, int((time.monotonic() - emb_start) * 1000))
                if not vectors:
                    raise ValueError("Empty embedding response")
                query_embedding = validate_embedding_vector(vectors[0], expected_dim=expected_dim)
            except Exception as exc:
                embedding_latency_ms = max(0, int((time.monotonic() - emb_start) * 1000))
                logger.warning(
                    "hybrid_retrieval_embedding_fallback user=%s error=%s",
                    user.user_id,
                    type(exc).__name__,
                )
                query_embedding = None
                sparse_only = True
                embedding_failed = True
                degraded_reason = "embedding_failed_sparse_fallback"

        rpc_match_count = min(20, max(clamped_limit * 2, clamped_limit))
        rpc_start = time.monotonic()
        try:
            raw_candidates = await self._store.hybrid_search_knowledge_chunks(
                user,
                query_text=sparse_query or dense_query,
                query_embedding=query_embedding,
                category=category,
                source_types=source_types,
                embedding_model=embedding_model,
                embedding_version=embedding_version,
                match_count=rpc_match_count,
                rrf_k=clamped_k,
            )
        except Exception as exc:
            retrieval_latency_ms = max(0, int((time.monotonic() - rpc_start) * 1000))
            logger.warning(
                "hybrid_retrieval_rpc_failed user=%s error=%s",
                user.user_id,
                type(exc).__name__,
            )
            return HybridRetrievalResult(
                chunks=[],
                evidence=[],
                allowed_chunk_ids=(),
                sparse_only=sparse_only,
                embedding_failed=embedding_failed,
                rpc_failed=True,
                degraded_reason="retrieval_rpc_failed",
                embedding_latency_ms=embedding_latency_ms,
                retrieval_latency_ms=retrieval_latency_ms,
            )
        retrieval_latency_ms = max(0, int((time.monotonic() - rpc_start) * 1000))

        if not isinstance(raw_candidates, list):
            raw_candidates = []

        concept_set = {c.strip().lower() for c in (concept_keys or []) if c and c.strip()}
        active_mistake_set = {
            m.strip().lower() for m in (active_mistake_patterns or []) if m and m.strip()
        }

        deduped_by_id: dict[UUID, HybridRetrievedChunk] = {}
        for row in raw_candidates:
            if not _is_valid_owned_chunk(row, user.user_id):
                continue
            rerank_score = _compute_rerank_score(
                row,
                concept_set=concept_set,
                active_mistake_set=active_mistake_set,
                problem_id=problem_id,
            )
            scored_chunk = row.model_copy(update={"rerank_score": rerank_score})
            prev = deduped_by_id.get(scored_chunk.chunk_id)
            if prev is None or (
                scored_chunk.rerank_score,
                scored_chunk.rrf_score,
            ) > (prev.rerank_score, prev.rrf_score):
                deduped_by_id[scored_chunk.chunk_id] = scored_chunk

        # Secondary deduplication on identical normalized content/source_type
        deduped_by_content: dict[tuple[str, str], HybridRetrievedChunk] = {}
        for chunk in deduped_by_id.values():
            ckey = _normalize_dedup_key(chunk)
            prev = deduped_by_content.get(ckey)
            if prev is None or (
                chunk.rerank_score,
                chunk.rrf_score,
                bool(chunk.is_verified),
            ) > (prev.rerank_score, prev.rrf_score, bool(prev.is_verified)):
                deduped_by_content[ckey] = chunk

        ranked = sorted(
            deduped_by_content.values(),
            key=lambda c: (
                -c.rerank_score,
                -c.rrf_score,
                not c.is_verified,
                -c.updated_at.timestamp(),
                str(c.chunk_id),
            ),
        )[:clamped_limit]

        evidence = [_build_evidence_item(chunk) for chunk in ranked]
        allowed_ids = tuple(str(chunk.chunk_id) for chunk in ranked)
        if not ranked and degraded_reason is None:
            degraded_reason = "no_matching_chunks"

        return HybridRetrievalResult(
            chunks=ranked,
            evidence=evidence,
            allowed_chunk_ids=allowed_ids,
            sparse_only=sparse_only,
            embedding_failed=embedding_failed,
            rpc_failed=False,
            degraded_reason=degraded_reason,
            embedding_latency_ms=embedding_latency_ms,
            retrieval_latency_ms=retrieval_latency_ms,
        )
