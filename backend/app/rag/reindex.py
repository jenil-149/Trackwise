"""CLI tool to seed curated DSA/rubric docs or re-embed chunks on model upgrades.

Usage:
    cd backend && uv run python -m app.rag.reindex --curated-only
"""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
from pathlib import Path
from typing import Any

from app.config import get_settings, is_embedding_configured
from app.rag.chunker import build_curated_doc_chunks
from app.rag.embeddings import GeminiEmbeddingProvider
from app.rag.indexer import KnowledgeIndexer
from app.storage import SupabaseStore

logger = logging.getLogger("trackwise.rag.reindex")
_DEFAULT_SEED_PATH = Path(__file__).resolve().parent / "seed_docs" / "curated_knowledge.json"


async def run_curated_reindex(
    *,
    seed_path: Path = _DEFAULT_SEED_PATH,
    model_override: str | None = None,
    version_override: str | None = None,
) -> int:
    settings = get_settings()
    if not is_embedding_configured(settings):
        raise RuntimeError(
            "GEMINI_API_KEY must be configured before running curated knowledge re-indexing."
        )

    docs: list[dict[str, Any]] = json.loads(seed_path.read_text(encoding="utf-8"))
    drafts = build_curated_doc_chunks(docs)
    provider = GeminiEmbeddingProvider(
        api_key=settings.gemini_api_key,
        model_version=model_override or settings.embedding_model,
        embedding_version=version_override or settings.embedding_version,
        dimension=settings.embedding_dimension,
        timeout_seconds=settings.embedding_timeout_seconds,
        max_retries=settings.embedding_max_retries,
    )
    store = SupabaseStore(settings)
    indexer = KnowledgeIndexer(
        store=store, provider=provider, batch_size=settings.embedding_batch_size
    )
    summary = await indexer.index_drafts(drafts, user=None, curated_mode=True)
    logger.info(
        "curated_reindex_complete indexed=%s skipped=%s failed=%s",
        summary.indexed_count,
        summary.skipped_existing_count,
        summary.failed_count,
    )
    return 0 if summary.failed_count == 0 else 1


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Seed or re-embed Trackwise curated knowledge chunks."
    )
    parser.add_argument(
        "--curated-only",
        action="store_true",
        default=True,
        help="Embed curated DSA & interview rubric seed docs into global knowledge_chunks.",
    )
    parser.add_argument("--seed-file", type=Path, default=_DEFAULT_SEED_PATH)
    parser.add_argument("--model", type=str, default=None)
    parser.add_argument("--version", type=str, default=None)
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO)
    return asyncio.run(
        run_curated_reindex(
            seed_path=args.seed_file,
            model_override=args.model,
            version_override=args.version,
        )
    )


if __name__ == "__main__":
    raise SystemExit(main())
