"""Sprint 4 tests: structured RAG chunking, 768d embeddings, dedup, ownership, and RLS."""

from __future__ import annotations

import json
import math
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace
from uuid import UUID, uuid4

import httpx
import pytest
from fastapi.testclient import TestClient

from app.analysis.types import (
    AnalysisFinding,
    ExtractedFeatures,
)
from app.auth import AuthenticatedUser
from app.config import Settings, get_settings
from app.main import create_app, get_store
from app.rag.chunker import (
    build_analysis_finding_chunks,
    build_curated_doc_chunks,
    build_recurring_mistake_chunk,
    compute_content_hash,
)
from app.rag.embeddings import (
    EmbeddingError,
    GeminiEmbeddingProvider,
    validate_embedding_vector,
)
from app.rag.indexer import KnowledgeIndexer, index_user_knowledge
from app.schemas import (
    DetectedMistakeResponse,
    KnowledgeSourceType,
    SubmissionAnalysisResponse,
    SubmissionOutcome,
)
from app.storage import SupabaseStore
from tests.conftest import TEST_JWT_SECRET, TWO_SUM_ID, USER_A_ID, USER_B_ID, make_token
from tests.fakes import InMemoryStore

_UNIT_768 = [1.0 / math.sqrt(768)] * 768


def _sample_analysis(*, user_id: UUID = USER_A_ID) -> SubmissionAnalysisResponse:
    return SubmissionAnalysisResponse(
        id=uuid4(),
        user_id=user_id,
        submission_id=uuid4(),
        problem_id=TWO_SUM_ID,
        language="cpp",
        analyser_version="cpp-ts-0.1.0",
        rule_set_version="rules-0.1.0",
        code_sha256="b" * 64,
        code_bytes=180,
        line_count=12,
        parse_status="parsed",
        parse_errors=[],
        features=ExtractedFeatures(
            function_count=1,
            max_function_lines=10,
            max_loop_depth=2,
            loop_count=2,
            max_branch_depth=1,
            recursive_functions=[],
            has_recursion_base_case_guard=None,
            subscript_access_count=2,
            nested_scan_count=1,
            repeated_call_in_loop_count=1,
            size_subtraction_without_guard_count=0,
            single_letter_non_loop_identifiers=[],
            comment_lines=0,
            code_lines=10,
        ),
        findings=[
            AnalysisFinding(
                finding_key="off_by_one:L4",
                pattern_code="off_by_one",
                severity="high",
                line_start=4,
                line_end=7,
                observed_evidence="Loop upper bound uses '<=' against '.size()'.",
                inferred_risk="Potential out-of-bounds read on final iteration.",
                uncertainty_note="Static AST checks cannot confirm intentional -1 indexing.",
                confidence=0.84,
            )
        ],
        limitations=[],
        confidence=0.84,
        created_at=datetime.now(UTC),
        submission_outcome=SubmissionOutcome.WRONG_ANSWER,
    )


def test_chunker_builds_atomic_insight_chunks_without_raw_code() -> None:
    analysis = _sample_analysis()
    drafts = build_analysis_finding_chunks(
        analysis,
        problem_title="Two Sum",
        concept_keys=["arrays_hashing"],
    )
    assert len(drafts) == 1
    chunk = drafts[0]
    assert chunk.source_type == KnowledgeSourceType.VERIFIED_FINDING
    assert chunk.category == "off_by_one"
    assert "Observed evidence:" in chunk.content
    assert "Uncertainty:" in chunk.content
    assert "class Solution" not in chunk.content
    assert len(chunk.content_hash) == 64

    mistake = DetectedMistakeResponse(
        id=uuid4(),
        user_id=USER_A_ID,
        pattern_code="off_by_one",
        pattern_label="Off-by-One Risk",
        pattern_category="correctness",
        pattern_description="Loop upper bound may exceed container size.",
        status="open",
        occurrence_count=3,
        distinct_submission_count=2,
        consecutive_clean_count=0,
        first_submission_id=uuid4(),
        latest_submission_id=uuid4(),
        latest_analysis_id=analysis.id,
        confidence=0.85,
        first_detected_at=datetime.now(UTC),
        last_detected_at=datetime.now(UTC),
        updated_at=datetime.now(UTC),
    )
    m_chunk = build_recurring_mistake_chunk(mistake)
    assert m_chunk is not None
    assert m_chunk.source_type == KnowledgeSourceType.AGGREGATED_MISTAKE
    assert "3 occurrence(s)" in m_chunk.content


def test_curated_seed_docs_chunk_cleanly_and_dedup_hash_is_normalized() -> None:
    seed_path = (
        Path(__file__).resolve().parent.parent
        / "app"
        / "rag"
        / "seed_docs"
        / "curated_knowledge.json"
    )
    docs = json.loads(seed_path.read_text(encoding="utf-8"))
    chunks = build_curated_doc_chunks(docs)
    assert len(chunks) >= 5
    assert all(c.user_id is None and c.is_verified for c in chunks)

    h1 = compute_content_hash(
        source_type=KnowledgeSourceType.DSA_CURATED,
        source_id="x",
        category="arrays",
        content="Use   unordered_map\nfor O(1) lookup.",
    )
    h2 = compute_content_hash(
        source_type=KnowledgeSourceType.DSA_CURATED,
        source_id="x",
        category="arrays",
        content="Use unordered_map for O(1) lookup.",
    )
    assert h1 == h2


def test_validate_embedding_vector_rejects_wrong_dim_non_finite_and_zero() -> None:
    assert len(validate_embedding_vector(_UNIT_768, expected_dim=768)) == 768

    with pytest.raises(EmbeddingError) as exc_dim:
        validate_embedding_vector([0.1] * 384, expected_dim=768)
    assert exc_dim.value.code == "embedding_dimension_mismatch"

    bad_nan = list(_UNIT_768)
    bad_nan[10] = float("nan")
    with pytest.raises(EmbeddingError) as exc_nan:
        validate_embedding_vector(bad_nan, expected_dim=768)
    assert exc_nan.value.code == "embedding_non_finite"

    with pytest.raises(EmbeddingError) as exc_zero:
        validate_embedding_vector([0.0] * 768, expected_dim=768)
    assert exc_zero.value.code == "embedding_zero_vector"


async def test_gemini_embedding_provider_retries_transient_errors_and_enforces_768d() -> None:
    calls = 0

    class FakeModels:
        def embed_content(self, *, model: str, contents: list[str], config: object) -> object:
            nonlocal calls
            calls += 1
            assert model == "gemini-embedding-001"
            assert config.output_dimensionality == 768
            if calls == 1:
                raise RuntimeError("429 rate limit exceeded")
            return SimpleNamespace(
                embeddings=[SimpleNamespace(values=list(_UNIT_768)) for _ in contents]
            )

    provider = GeminiEmbeddingProvider(
        api_key="fake-key",
        max_retries=3,
        base_backoff_seconds=0.001,
        client=SimpleNamespace(models=FakeModels()),
    )
    vecs = await provider.embed_texts(["chunk one", "chunk two"])
    assert calls == 2
    assert len(vecs) == 2
    assert len(vecs[0]) == 768


async def test_indexer_deduplicates_and_enforces_source_ownership() -> None:
    store = InMemoryStore()
    embed_calls = 0

    class CountingProvider:
        provider_name = "fake"
        model_version = "gemini-embedding-001"
        embedding_version = "emb-v1"
        dimension = 768

        async def embed_texts(self, texts: list[str]) -> list[list[float]]:
            nonlocal embed_calls
            embed_calls += 1
            return [list(_UNIT_768) for _ in texts]

    analysis = _sample_analysis(user_id=USER_A_ID)
    drafts = build_analysis_finding_chunks(
        analysis, problem_title="Two Sum", concept_keys=["arrays"]
    )
    user_a = AuthenticatedUser(user_id=USER_A_ID, access_token="tok-a")
    user_b = AuthenticatedUser(user_id=USER_B_ID, access_token="tok-b")

    indexer = KnowledgeIndexer(store=store, provider=CountingProvider())
    first = await indexer.index_drafts(drafts, user=user_a)
    assert first.indexed_count == 1
    assert first.skipped_existing_count == 0
    assert embed_calls == 1

    # Idempotent repeat skips embedding API completely
    second = await indexer.index_drafts(drafts, user=user_a)
    assert second.indexed_count == 0
    assert second.skipped_existing_count == 1
    assert embed_calls == 1

    # Cross-user ownership rejected
    with pytest.raises(PermissionError):
        await indexer.index_drafts(drafts, user=user_b)


async def test_indexer_handles_provider_failure_without_corrupting_store() -> None:
    store = InMemoryStore()

    class FailingProvider:
        provider_name = "fake"
        model_version = "gemini-embedding-001"
        embedding_version = "emb-v1"
        dimension = 768

        async def embed_texts(self, texts: list[str]) -> list[list[float]]:
            raise EmbeddingError("embedding_provider_error", "Simulated 503", retryable=False)

    store.analyses.append(_sample_analysis(user_id=USER_A_ID))
    user_a = AuthenticatedUser(user_id=USER_A_ID, access_token="tok-a")
    summary = await index_user_knowledge(store=store, provider=FailingProvider(), user=user_a)
    assert summary.indexed_count == 0
    assert summary.failed_count == 1
    assert len(store.knowledge_chunks) == 0


def test_knowledge_endpoints_enforce_auth_isolation_and_optional_config(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    store = InMemoryStore()
    settings_disabled = Settings(
        backend_env="test",
        supabase_jwt_secret=TEST_JWT_SECRET,
        supabase_url="https://example.supabase.co",
        gemini_api_key="",
    )
    app_disabled = create_app(settings_disabled)
    app_disabled.dependency_overrides[get_store] = lambda: store
    app_disabled.dependency_overrides[get_settings] = lambda: settings_disabled
    disabled_client = TestClient(app_disabled)

    token_a = make_token(USER_A_ID)
    token_b = make_token(USER_B_ID)

    # Without GEMINI_API_KEY, manual indexing returns controlled 503
    res_unconfigured = disabled_client.post(
        "/api/v1/knowledge/index",
        headers={"Authorization": f"Bearer {token_a}"},
        json={},
    )
    assert res_unconfigured.status_code == 503
    assert res_unconfigured.json()["detail"]["error_code"] == "embedding_not_configured"

    # Seed curated global chunk + User A private analysis
    import asyncio

    asyncio.run(
        store.upsert_curated_knowledge_chunks(
            [
                {
                    "source_type": "dsa_curated",
                    "source_id": "arrays_lookup",
                    "category": "arrays_hashing",
                    "title": "Arrays lookup",
                    "content": "Replace repeated linear scans with hash map lookups.",
                    "content_hash": "c" * 64,
                    "embedding": "[" + ",".join(["0.1"] * 768) + "]",
                    "metadata": {},
                    "embedding_model": "gemini-embedding-001",
                    "embedding_version": "emb-v1",
                    "is_verified": True,
                }
            ]
        )
    )
    analysis_a = _sample_analysis(user_id=USER_A_ID)
    store.analyses.append(analysis_a)

    # Enable provider via fake client in app.rag.embeddings
    class FakeProvider:
        provider_name = "google"
        model_version = "gemini-embedding-001"
        embedding_version = "emb-v1"
        dimension = 768

        async def embed_texts(self, texts: list[str]) -> list[list[float]]:
            return [list(_UNIT_768) for _ in texts]

    monkeypatch.setattr("app.main._build_embedding_provider", lambda _cfg: FakeProvider())
    settings_enabled = Settings(
        backend_env="test",
        supabase_jwt_secret=TEST_JWT_SECRET,
        supabase_url="https://example.supabase.co",
        gemini_api_key="test-gemini-key",
    )
    app_enabled = create_app(settings_enabled)
    app_enabled.dependency_overrides[get_store] = lambda: store
    app_enabled.dependency_overrides[get_settings] = lambda: settings_enabled
    enabled_client = TestClient(app_enabled)

    # User A indexes their own analysis findings
    idx_res = enabled_client.post(
        "/api/v1/knowledge/index",
        headers={"Authorization": f"Bearer {token_a}"},
        json={},
    )
    assert idx_res.status_code == 200
    assert idx_res.json()["indexed_count"] == 1
    assert idx_res.json()["embedding_dimension"] == 768

    # User A sees both curated + their private chunk
    list_a = enabled_client.get(
        "/api/v1/knowledge/chunks",
        headers={"Authorization": f"Bearer {token_a}"},
    )
    assert list_a.status_code == 200
    assert list_a.json()["total"] == 2

    # User B ONLY sees verified global curated chunk, NEVER User A's private chunk
    list_b = enabled_client.get(
        "/api/v1/knowledge/chunks",
        headers={"Authorization": f"Bearer {token_b}"},
    )
    assert list_b.status_code == 200
    assert list_b.json()["total"] == 1
    assert list_b.json()["items"][0]["user_id"] is None

    # User B cannot request indexing for User A's submission_id
    cross_idx = enabled_client.post(
        "/api/v1/knowledge/index",
        headers={"Authorization": f"Bearer {token_b}"},
        json={"submission_id": str(analysis_a.submission_id)},
    )
    assert cross_idx.status_code == 404


async def test_supabase_store_knowledge_rpc_and_list_contract() -> None:
    captured: list[httpx.Request] = []
    now_iso = datetime.now(UTC).isoformat()

    def handler(request: httpx.Request) -> httpx.Response:
        captured.append(request)
        if request.url.path == "/rest/v1/rpc/upsert_user_knowledge_chunks":
            return httpx.Response(
                200,
                json=[
                    {
                        "id": str(uuid4()),
                        "user_id": str(USER_A_ID),
                        "source_type": "verified_finding",
                        "source_id": "ana-1:off_by_one:L4",
                        "category": "off_by_one",
                        "title": "Two Sum: off_by_one",
                        "content": "Observed loop upper bound issue in lines 4-7.",
                        "content_hash": "d" * 64,
                        "metadata": {},
                        "embedding_model": "gemini-embedding-001",
                        "embedding_version": "emb-v1",
                        "is_verified": True,
                        "created_at": now_iso,
                        "updated_at": now_iso,
                    }
                ],
            )
        if request.url.path == "/rest/v1/knowledge_chunks":
            return httpx.Response(200, headers={"content-range": "0-0/1"}, json=[])
        return httpx.Response(404)

    transport = httpx.MockTransport(handler)
    settings = Settings(
        backend_env="test",
        supabase_url="https://example.supabase.co",
        supabase_publishable_key="sb_publishable_test",
        supabase_service_role_key="sb_secret_test",
    )
    store = SupabaseStore(settings, transport=transport)
    user_a = AuthenticatedUser(user_id=USER_A_ID, access_token="jwt-user-a")

    saved = await store.upsert_user_knowledge_chunks(
        user_a,
        [{"source_type": "verified_finding", "content_hash": "d" * 64}],
    )
    assert len(saved) == 1
    assert captured[0].headers["Authorization"] == "Bearer jwt-user-a"

    _, total = await store.list_knowledge_chunks(
        user_a, category="off_by_one", source_type=KnowledgeSourceType.VERIFIED_FINDING
    )
    assert total == 1
    assert "embedding," not in captured[1].url.params["select"]


def test_migration_0007_declares_pgvector_fts_hnsw_and_rls() -> None:
    sql_path = (
        Path(__file__).resolve().parents[2]
        / "supabase"
        / "migrations"
        / "0007_knowledge_chunks_pgvector.sql"
    )
    sql = sql_path.read_text(encoding="utf-8")
    assert "CREATE EXTENSION IF NOT EXISTS vector" in sql
    assert "VECTOR(768)" in sql
    assert "TSVECTOR GENERATED ALWAYS" in sql
    assert "USING hnsw" in sql
    assert "USING GIN (fts)" in sql
    assert "knowledge_chunks_dedup_idx" in sql
    assert "ENABLE ROW LEVEL SECURITY" in sql
    assert "TO authenticated" in sql

    hotfix_sql = (
        Path(__file__).resolve().parents[2]
        / "supabase"
        / "migrations"
        / "0008_fix_vector_search_path.sql"
    ).read_text(encoding="utf-8")
    assert "SET search_path = public, extensions;" in hotfix_sql


async def test_gemini_embedding_provider_uses_native_aio_retries_and_cancels_on_timeout(
    monkeypatch,
) -> None:
    import asyncio

    import app.rag.embeddings as emb_mod

    to_thread_called = False
    orig_to_thread = asyncio.to_thread

    async def spy_to_thread(*args, **kwargs):
        nonlocal to_thread_called
        to_thread_called = True
        return await orig_to_thread(*args, **kwargs)

    monkeypatch.setattr(emb_mod.asyncio, "to_thread", spy_to_thread)

    # 1. Native aio path with transient 429 then 768d success
    attempts = 0

    class FakeAioModels:
        async def embed_content(self, *, model, contents, config):
            nonlocal attempts
            attempts += 1
            assert config.output_dimensionality == 768
            if attempts == 1:
                err = RuntimeError("429 resource_exhausted")
                err.status_code = 429  # type: ignore[attr-defined]
                raise err
            return SimpleNamespace(embeddings=[SimpleNamespace(values=_UNIT_768) for _ in contents])

    fake_aio_client = SimpleNamespace(aio=SimpleNamespace(models=FakeAioModels()))
    provider = GeminiEmbeddingProvider(
        api_key="fake",
        base_backoff_seconds=0.001,
        max_retries=2,
        client=fake_aio_client,
    )
    vecs = await provider.embed_texts(["hello"])
    assert len(vecs) == 1 and len(vecs[0]) == 768
    assert attempts == 2
    assert to_thread_called is False  # Never pinned a threadpool worker

    # 2. Timeout cancels underlying async embed coroutine cleanly
    cancelled = False

    class HangingAioModels:
        async def embed_content(self, *, model, contents, config):
            nonlocal cancelled
            try:
                await asyncio.sleep(5.0)
            except asyncio.CancelledError:
                cancelled = True
                raise

    hanging_client = SimpleNamespace(aio=SimpleNamespace(models=HangingAioModels()))
    timeout_provider = GeminiEmbeddingProvider(
        api_key="fake",
        timeout_seconds=0.03,
        max_retries=1,
        base_backoff_seconds=0.001,
        client=hanging_client,
    )
    with pytest.raises(EmbeddingError) as exc_info:
        await timeout_provider.embed_texts(["slow"])
    assert exc_info.value.code == "embedding_provider_error"
    assert "TimeoutError" in str(exc_info.value)
    assert cancelled is True

    # 3. Sync-only fake client falls back cleanly to asyncio.to_thread
    class SyncOnlyModels:
        def embed_content(self, *, model, contents, config):
            return SimpleNamespace(embeddings=[SimpleNamespace(values=_UNIT_768) for _ in contents])

    sync_client = SimpleNamespace(models=SyncOnlyModels())
    sync_provider = GeminiEmbeddingProvider(api_key="fake", client=sync_client)
    fallback_vecs = await sync_provider.embed_texts(["fallback"])
    assert len(fallback_vecs) == 1 and len(fallback_vecs[0]) == 768
    assert to_thread_called is True
