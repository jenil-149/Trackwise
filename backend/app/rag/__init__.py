"""Trackwise Sprint 4 RAG knowledge chunking, embedding, and indexing package."""

from app.rag.chunker import (
    KnowledgeChunkDraft,
    build_analysis_finding_chunks,
    build_curated_doc_chunks,
    build_recurring_mistake_chunk,
    compute_content_hash,
)
from app.rag.embeddings import (
    EmbeddingError,
    EmbeddingProvider,
    GeminiEmbeddingProvider,
    validate_embedding_vector,
)
from app.rag.indexer import KnowledgeIndexer, index_user_knowledge
from app.rag.retriever import (
    HybridRetrievalResult,
    HybridRetriever,
    build_optional_embedding_provider,
    build_retrieval_queries,
)

__all__ = [
    "EmbeddingError",
    "EmbeddingProvider",
    "GeminiEmbeddingProvider",
    "HybridRetrievalResult",
    "HybridRetriever",
    "KnowledgeChunkDraft",
    "KnowledgeIndexer",
    "build_analysis_finding_chunks",
    "build_curated_doc_chunks",
    "build_optional_embedding_provider",
    "build_recurring_mistake_chunk",
    "build_retrieval_queries",
    "compute_content_hash",
    "index_user_knowledge",
    "validate_embedding_vector",
]
