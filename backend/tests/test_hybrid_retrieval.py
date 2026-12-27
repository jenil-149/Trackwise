"""Stage 2 tests for Hybrid RAG Retriever (dense + sparse RRF + rerank + guardrails)."""

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

import httpx
import pytest
from fastapi import HTTPException

from app.auth import AuthenticatedUser
from app.config import Settings
from app.rag import (
    EmbeddingError,
    HybridRetrievalResult,
    HybridRetriever,
    build_retrieval_queries,
)
from app.schemas import HybridRetrievedChunk, KnowledgeSourceType, MentorEvidenceSourceType
from app.storage import SupabaseStore
from tests.conftest import TWO_SUM_ID, USER_A_ID, USER_B_ID
from tests.fakes import InMemoryStore


class _StubEmbeddingProvider:
    provider_name = "stub"
    model_version = "gemini-embedding-001"
    embedding_version = "emb-v1"
    dimension = 768

    def __init__(
        self,
        *,
        vector: list[float] | None = None,
        exc: Exception | None = None,
    ) -> None:
        self._vector = vector or ([1.0] + [0.0] * 767)
        self._exc = exc
        self.calls: list[list[str]] = []

    async def embed_texts(self, texts: list[str]) -> list[list[float]]:
        self.calls.append(list(texts))
        if self._exc is not None:
            raise self._exc
        return [self._vector for _ in texts]


def _vec(
    primary_idx: int, weight: float = 1.0, secondary_idx: int = 10, sec_w: float = 0.0
) -> list[float]:
    v = [0.0] * 768
    v[primary_idx] = weight
    if sec_w:
        v[secondary_idx] = sec_w
    return v


@pytest.mark.asyncio
async def test_hybrid_dense_and_rrf_scoring_with_single_embedding_and_db_call() -> None:
    store = InMemoryStore()
    user_a = AuthenticatedUser(user_id=USER_A_ID, access_token="tok-a")

    # Chunk 1: strong dense match, no keyword match -> dense only
    # Chunk 2: strong dense + keyword match -> highest RRF score!
    # Chunk 3: weak dense, strong keyword match -> sparse boost only
    await store.upsert_curated_knowledge_chunks(
        [
            {
                "source_type": "dsa_curated",
                "source_id": "dense-only",
                "category": "general",
                "title": "Vector Geometry Guide",
                "content": "Abstract spatial property for general search techniques.",
                "content_hash": "1" * 64,
                "embedding": _vec(0, 1.0),
                "metadata": {"concept_keys": ["graphs"]},
                "embedding_model": "gemini-embedding-001",
                "embedding_version": "emb-v1",
                "is_verified": True,
            },
            {
                "source_type": "dsa_curated",
                "source_id": "hybrid-both",
                "category": "sliding_window",
                "title": "Sliding Window Shrink Loop",
                "content": (
                    "Evict invalid elements with a while loop to keep sliding window invariant."
                ),
                "content_hash": "2" * 64,
                "embedding": _vec(0, 0.9, secondary_idx=1, sec_w=0.1),
                "metadata": {"concept_keys": ["sliding_window"]},
                "embedding_model": "gemini-embedding-001",
                "embedding_version": "emb-v1",
                "is_verified": True,
            },
            {
                "source_type": "dsa_curated",
                "source_id": "sparse-only",
                "category": "other",
                "title": "Pointer Shrink Note",
                "content": "Check pointer bounds inside sliding loop invariant check.",
                "content_hash": "3" * 64,
                "embedding": _vec(5, 1.0),
                "metadata": {"concept_keys": ["two_pointers"]},
                "embedding_model": "gemini-embedding-001",
                "embedding_version": "emb-v1",
                "is_verified": True,
            },
        ]
    )

    emb = _StubEmbeddingProvider(vector=_vec(0, 1.0))
    retriever = HybridRetriever(
        store, settings=Settings(backend_env="test"), embedding_provider=emb
    )

    result = await retriever.retrieve(
        user_a,
        query_text="why does my sliding window loop break?",
        match_count=3,
    )

    assert isinstance(result, HybridRetrievalResult)
    assert len(emb.calls) == 1
    assert result.sparse_only is False
    assert result.embedding_failed is False
    assert result.rpc_failed is False
    assert result.chunks[0].source_id == "hybrid-both"
    assert result.chunks[0].dense_rank is not None
    assert result.chunks[0].sparse_rank is not None
    assert len(result.evidence) == len(result.chunks)
    assert all(ev.source_type == MentorEvidenceSourceType.KNOWLEDGE_CHUNK for ev in result.evidence)
    assert set(result.allowed_chunk_ids) == {str(c.chunk_id) for c in result.chunks}


@pytest.mark.asyncio
async def test_sparse_only_fallback_when_embeddings_unconfigured_or_failing() -> None:
    store = InMemoryStore()
    user_a = AuthenticatedUser(user_id=USER_A_ID, access_token="tok-a")

    await store.upsert_curated_knowledge_chunks(
        [
            {
                "source_type": "dsa_curated",
                "source_id": "hash-map-note",
                "category": "arrays_hashing",
                "title": "Complement Hash Map",
                "content": "Replace nested linear scans with unordered_map lookup for complements.",
                "content_hash": "4" * 64,
                "embedding": _vec(2, 1.0),
                "metadata": {"concept_keys": ["arrays_hashing"]},
                "embedding_model": "gemini-embedding-001",
                "embedding_version": "emb-v1",
                "is_verified": True,
            }
        ]
    )

    # Case A: Gemini disabled / unconfigured
    disabled_retriever = HybridRetriever(
        store, settings=Settings(backend_env="test", gemini_api_key="")
    )
    res_disabled = await disabled_retriever.retrieve(
        user_a,
        query_text="complement lookup nested scan",
        match_count=4,
    )
    assert res_disabled.sparse_only is True
    assert res_disabled.embedding_failed is False
    assert res_disabled.degraded_reason == "embedding_provider_unavailable"
    assert len(res_disabled.chunks) == 1
    assert res_disabled.chunks[0].source_id == "hash-map-note"

    # Case B: Embedding provider throws EmbeddingError
    failing_emb = _StubEmbeddingProvider(
        exc=EmbeddingError("embedding_provider_error", "timeout", retryable=True)
    )
    failing_retriever = HybridRetriever(
        store, settings=Settings(backend_env="test"), embedding_provider=failing_emb
    )
    res_failed = await failing_retriever.retrieve(
        user_a,
        query_text="unordered_map complement lookup",
        match_count=4,
    )
    assert len(failing_emb.calls) == 1
    assert res_failed.sparse_only is True
    assert res_failed.embedding_failed is True
    assert res_failed.degraded_reason == "embedding_failed_sparse_fallback"
    assert res_failed.chunks[0].source_id == "hash-map-note"

    # Case C: Provider returns invalid 384d vector instead of 768d -> rejected & falls back cleanly
    bad_dim_emb = _StubEmbeddingProvider(vector=[0.5] * 384)
    bad_dim_retriever = HybridRetriever(
        store, settings=Settings(backend_env="test"), embedding_provider=bad_dim_emb
    )
    res_bad_dim = await bad_dim_retriever.retrieve(
        user_a,
        query_text="unordered_map complement lookup",
        match_count=4,
    )
    assert res_bad_dim.sparse_only is True
    assert res_bad_dim.embedding_failed is True
    assert len(res_bad_dim.chunks) == 1


@pytest.mark.asyncio
async def test_metadata_reranking_boosts_problem_concepts_and_active_mistakes() -> None:
    user_a = AuthenticatedUser(user_id=USER_A_ID, access_token="tok-a")
    now = datetime.now(UTC)

    # All 3 have identical base RRF score via stub store, differing only in metadata
    chunk_generic = HybridRetrievedChunk(
        chunk_id=UUID("00000000-0000-0000-0000-000000000001"),
        user_id=None,
        source_type=KnowledgeSourceType.DSA_CURATED,
        source_id="generic",
        category="graphs",
        title="Generic Graph Note",
        content="Use visited set in DFS.",
        metadata={"concept_keys": ["graphs"]},
        is_verified=True,
        dense_rank=1,
        sparse_rank=None,
        rrf_score=0.016,
        updated_at=now,
    )
    chunk_resolved_mistake = HybridRetrievedChunk(
        chunk_id=UUID("00000000-0000-0000-0000-000000000002"),
        user_id=USER_A_ID,
        source_type=KnowledgeSourceType.AGGREGATED_MISTAKE,
        source_id="mistake-old",
        category="off_by_one",
        title="Resolved Mistake Note",
        content="Old resolved off_by_one pattern.",
        metadata={"pattern_code": "off_by_one", "mistake_status": "resolved"},
        is_verified=True,
        dense_rank=1,
        sparse_rank=None,
        rrf_score=0.016,
        updated_at=now,
    )
    chunk_active_problem = HybridRetrievedChunk(
        chunk_id=UUID("00000000-0000-0000-0000-000000000003"),
        user_id=USER_A_ID,
        source_type=KnowledgeSourceType.VERIFIED_FINDING,
        source_id="finding-active",
        category="off_by_one",
        title="Observed Active Loop Finding",
        content="Loop upper bound uses <= size() in Two Sum.",
        metadata={
            "concept_keys": ["arrays_hashing"],
            "pattern_code": "off_by_one",
            "mistake_status": "reopened",
            "problem_id": str(TWO_SUM_ID),
        },
        is_verified=True,
        dense_rank=1,
        sparse_rank=None,
        rrf_score=0.016,
        updated_at=now,
    )

    class _MockStore:
        async def hybrid_search_knowledge_chunks(
            self, user: AuthenticatedUser, **_: Any
        ) -> list[Any]:
            return [chunk_generic, chunk_resolved_mistake, chunk_active_problem]

    retriever = HybridRetriever(
        _MockStore(),  # type: ignore[arg-type]
        settings=Settings(backend_env="test"),
        embedding_provider=None,
    )
    result = await retriever.retrieve(
        user_a,
        query_text="off by one loop",
        problem_id=TWO_SUM_ID,
        concept_keys=["arrays_hashing"],
        active_mistake_patterns=["off_by_one"],
        match_count=5,
    )

    assert [c.source_id for c in result.chunks] == [
        "finding-active",
        "mistake-old",
        "generic",
    ]
    assert (
        result.chunks[0].rerank_score
        > result.chunks[1].rerank_score
        > result.chunks[2].rerank_score
    )


@pytest.mark.asyncio
async def test_duplicate_filtering_ownership_defense_and_malformed_rows() -> None:
    user_a = AuthenticatedUser(user_id=USER_A_ID, access_token="tok-a")
    now = datetime.now(UTC)
    dup_id = uuid4()

    valid_chunk = HybridRetrievedChunk(
        chunk_id=dup_id,
        user_id=USER_A_ID,
        source_type=KnowledgeSourceType.VERIFIED_FINDING,
        source_id="valid-1",
        category="off_by_one",
        title="Valid User A Finding",
        content="Loop bounds check observed in prior submission.",
        metadata={"concept_keys": ["arrays_hashing"]},
        is_verified=True,
        dense_rank=2,
        sparse_rank=2,
        rrf_score=0.030,
        updated_at=now,
    )
    # Exact same content under a second ID must deduplicate
    duplicate_content_chunk = valid_chunk.model_copy(
        update={"chunk_id": uuid4(), "rrf_score": 0.015}
    )
    # Cross-user row leaked by hypothetical buggy SQL must be blocked by Python defense-in-depth
    other_user_chunk = valid_chunk.model_copy(
        update={
            "chunk_id": uuid4(),
            "user_id": USER_B_ID,
            "content": "Private User B secret insight.",
        }
    )
    # Unverified global chunk must also be blocked
    unverified_curated = valid_chunk.model_copy(
        update={
            "chunk_id": uuid4(),
            "user_id": None,
            "source_type": KnowledgeSourceType.DSA_CURATED,
            "is_verified": False,
            "content": "Unverified curated content must be rejected.",
        }
    )
    malformed_nan = valid_chunk.model_copy(update={"chunk_id": uuid4(), "rrf_score": float("nan")})

    class _DirtyStore:
        async def hybrid_search_knowledge_chunks(
            self, user: AuthenticatedUser, **_: Any
        ) -> list[Any]:
            return [
                valid_chunk,
                valid_chunk.model_copy(update={"rrf_score": 0.032}),
                duplicate_content_chunk,
                other_user_chunk,
                unverified_curated,
                malformed_nan,
                {"not": "a chunk"},
                "corrupt",
            ]

    retriever = HybridRetriever(
        _DirtyStore(),  # type: ignore[arg-type]
        settings=Settings(backend_env="test"),
        embedding_provider=None,
    )
    result = await retriever.retrieve(user_a, query_text="loop bounds", match_count=6)

    assert len(result.chunks) == 1
    assert result.chunks[0].chunk_id == dup_id
    assert result.chunks[0].rrf_score == pytest.approx(0.032)
    assert result.allowed_chunk_ids == (str(dup_id),)


@pytest.mark.asyncio
async def test_empty_queries_empty_results_rpc_failures_and_tie_breaking() -> None:
    store = InMemoryStore()
    user_a = AuthenticatedUser(user_id=USER_A_ID, access_token="tok-a")
    emb = _StubEmbeddingProvider()

    # Empty query skips embedding AND DB calls completely
    retriever = HybridRetriever(
        store, settings=Settings(backend_env="test"), embedding_provider=emb
    )
    empty_res = await retriever.retrieve(user_a, query_text="   ")
    assert empty_res.chunks == []
    assert empty_res.degraded_reason == "empty_query"
    assert emb.calls == []

    # Valid query with no matches returns clean empty result
    none_res = await retriever.retrieve(user_a, query_text="nonexistent_algorithm_xyz")
    assert none_res.chunks == []
    assert none_res.degraded_reason == "no_matching_chunks"
    assert none_res.rpc_failed is False

    # RPC failure returns rpc_failed=True without raising unhandled 500
    class _BrokenRpcStore:
        async def hybrid_search_knowledge_chunks(
            self, user: AuthenticatedUser, **_: Any
        ) -> list[Any]:
            raise HTTPException(status_code=502, detail="Supabase timeout")

    broken_retriever = HybridRetriever(
        _BrokenRpcStore(),  # type: ignore[arg-type]
        settings=Settings(backend_env="test"),
        embedding_provider=None,
    )
    rpc_err_res = await broken_retriever.retrieve(user_a, query_text="binary search bounds")
    assert rpc_err_res.chunks == []
    assert rpc_err_res.rpc_failed is True
    assert rpc_err_res.degraded_reason == "retrieval_rpc_failed"

    # Deterministic tie-breaking across identical RRF scores
    t1 = datetime.now(UTC)
    t2 = t1 - timedelta(seconds=10)
    c_verified_newer = HybridRetrievedChunk(
        chunk_id=UUID("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"),
        user_id=None,
        source_type=KnowledgeSourceType.DSA_CURATED,
        source_id="c1",
        category="binary_search",
        title="Verified Newer",
        content="Check mid boundary overflow with low + (high - low) / 2.",
        metadata={},
        is_verified=True,
        dense_rank=1,
        sparse_rank=1,
        rrf_score=0.032,
        updated_at=t1,
    )
    c_verified_older = c_verified_newer.model_copy(
        update={
            "chunk_id": UUID("99999999-9999-9999-9999-999999999999"),
            "source_id": "c2",
            "content": "Always guard right pointer inclusivity.",
            "updated_at": t2,
        }
    )

    class _TieStore:
        async def hybrid_search_knowledge_chunks(
            self, user: AuthenticatedUser, **_: Any
        ) -> list[Any]:
            return [c_verified_older, c_verified_newer]

    tie_retriever = HybridRetriever(
        _TieStore(),  # type: ignore[arg-type]
        settings=Settings(backend_env="test"),
        embedding_provider=None,
    )
    r1 = await tie_retriever.retrieve(user_a, query_text="binary search")
    r2 = await tie_retriever.retrieve(user_a, query_text="binary search")
    assert [c.source_id for c in r1.chunks] == ["c1", "c2"]
    assert [c.chunk_id for c in r1.chunks] == [c.chunk_id for c in r2.chunks]


@pytest.mark.asyncio
async def test_retriever_with_supabase_store_mock_issues_single_rpc_and_builds_or_fts_query() -> (
    None
):
    now_iso = datetime.now(UTC).isoformat()
    rpc_calls: list[dict[str, Any]] = []
    cid = uuid4()

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/rest/v1/rpc/hybrid_search_knowledge_chunks":
            import json

            payload = json.loads(request.content.decode("utf-8"))
            rpc_calls.append(payload)
            return httpx.Response(
                200,
                json=[
                    {
                        "id": str(cid),
                        "user_id": None,
                        "source_type": "dsa_curated",
                        "source_id": "curated-sliding",
                        "category": "sliding_window",
                        "title": "Sliding Window Shrink",
                        "content": (
                            "Use while loop to restore window validity before updating answer."
                        ),
                        "metadata": {"concept_keys": ["sliding_window"]},
                        "is_verified": True,
                        "dense_rank": 1,
                        "sparse_rank": 1,
                        "rrf_score": 0.0327868,
                        "updated_at": now_iso,
                    }
                ],
            )
        return httpx.Response(404)

    settings = Settings(
        backend_env="test",
        supabase_url="https://example.supabase.co",
        supabase_publishable_key="sb_publishable_test",
        supabase_service_role_key="sb_secret_test",
    )
    store = SupabaseStore(settings, transport=httpx.MockTransport(handler))
    emb = _StubEmbeddingProvider(vector=_vec(3, 1.0))
    retriever = HybridRetriever(store, settings=settings, embedding_provider=emb)
    user_a = AuthenticatedUser(user_id=USER_A_ID, access_token="jwt-user-a")

    sparse_q, dense_q = build_retrieval_queries(
        query_text="Why did my loop shrink fail?",
        problem_title="Shortest Subarray",
        concept_keys=["sliding_window"],
        active_mistake_patterns=["off_by_one"],
    )
    assert " OR " in sparse_q
    assert "off_by_one" in sparse_q
    assert "Problem: Shortest Subarray" in dense_q

    result = await retriever.retrieve(
        user_a,
        query_text="Why did my loop shrink fail?",
        problem_title="Shortest Subarray",
        concept_keys=["sliding_window"],
        active_mistake_patterns=["off_by_one"],
        match_count=6,
    )

    assert len(rpc_calls) == 1
    assert len(emb.calls) == 1
    assert rpc_calls[0]["p_query_embedding"] is not None
    assert " OR " in rpc_calls[0]["p_query_text"]
    assert len(result.chunks) == 1
    assert result.chunks[0].chunk_id == cid
