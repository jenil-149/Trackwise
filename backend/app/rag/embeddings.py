"""Embedding provider abstraction & Gemini Embedding 001 (768d) adapter.

Uses lazy SDK imports matching `llm_gemini.py` so Trackwise boots and runs
all non-embedding features cleanly even when Gemini is disabled/unconfigured.
"""

from __future__ import annotations

import asyncio
import logging
import math
import random
from typing import Any, Protocol

from app.analysis.providers.llm_gemini import is_gemini_sdk_available

logger = logging.getLogger("trackwise.embeddings")

DEFAULT_EMBEDDING_MODEL = "gemini-embedding-001"
DEFAULT_EMBEDDING_DIMENSION = 768
DEFAULT_EMBEDDING_VERSION = "emb-v1"


class EmbeddingError(RuntimeError):
    """Structured embedding generation error carrying machine-readable code."""

    def __init__(self, code: str, message: str, *, retryable: bool = False) -> None:
        super().__init__(message)
        self.code = code
        self.retryable = retryable


def validate_embedding_vector(
    vector: list[float] | tuple[float, ...],
    *,
    expected_dim: int = DEFAULT_EMBEDDING_DIMENSION,
) -> list[float]:
    """Validate finite numeric values, exact dimensionality, and non-zero magnitude."""
    if len(vector) != expected_dim:
        raise EmbeddingError(
            "embedding_dimension_mismatch",
            f"Expected {expected_dim}-dimensional embedding vector, got {len(vector)}.",
            retryable=False,
        )
    cleaned: list[float] = []
    norm_sq = 0.0
    for val in vector:
        if isinstance(val, bool) or not isinstance(val, (int, float)):
            raise EmbeddingError(
                "embedding_invalid_value",
                "Embedding vector contains non-numeric component.",
                retryable=False,
            )
        fval = float(val)
        if not math.isfinite(fval):
            raise EmbeddingError(
                "embedding_non_finite",
                "Embedding vector contains NaN or Inf.",
                retryable=False,
            )
        norm_sq += fval * fval
        cleaned.append(fval)

    if norm_sq <= 0.0:
        raise EmbeddingError(
            "embedding_zero_vector",
            "Embedding vector has zero magnitude.",
            retryable=False,
        )
    return cleaned


def _is_transient_error(exc: Exception) -> bool:
    if isinstance(exc, (TimeoutError, asyncio.TimeoutError)):
        return True
    status_code = getattr(exc, "status_code", None) or getattr(exc, "code", None)
    if isinstance(status_code, int) and (status_code == 429 or status_code >= 500):
        return True
    msg = str(exc).lower()
    return any(
        token in msg
        for token in (
            "429",
            "rate limit",
            "resource_exhausted",
            "503",
            "502",
            "500",
            "timeout",
            "temporarily unavailable",
        )
    )


class EmbeddingProvider(Protocol):
    provider_name: str
    model_version: str
    embedding_version: str
    dimension: int

    async def embed_texts(self, texts: list[str]) -> list[list[float]]: ...


class GeminiEmbeddingProvider:
    """Google GenAI `gemini-embedding-001` adapter outputting validated 768d vectors."""

    provider_name = "google"

    def __init__(
        self,
        *,
        api_key: str,
        model_version: str = DEFAULT_EMBEDDING_MODEL,
        embedding_version: str = DEFAULT_EMBEDDING_VERSION,
        dimension: int = DEFAULT_EMBEDDING_DIMENSION,
        timeout_seconds: float = 12.0,
        max_retries: int = 3,
        base_backoff_seconds: float = 0.4,
        client: Any | None = None,
    ) -> None:
        self._api_key = api_key
        self.model_version = model_version
        self.embedding_version = embedding_version
        self.dimension = dimension
        self._timeout_seconds = timeout_seconds
        self._max_retries = max(1, max_retries)
        self._base_backoff_seconds = base_backoff_seconds
        self._client = client

    def _get_client(self) -> Any:
        if self._client is None:
            if not is_gemini_sdk_available():
                raise EmbeddingError(
                    "embedding_sdk_unavailable",
                    "google-genai SDK is not installed on the backend.",
                    retryable=False,
                )
            from google import genai

            self._client = genai.Client(api_key=self._api_key)
        return self._client

    def _embed_sync(self, texts: list[str]) -> Any:
        from google.genai import types

        client = self._get_client()
        return client.models.embed_content(
            model=self.model_version,
            contents=texts,
            config=types.EmbedContentConfig(output_dimensionality=self.dimension),
        )

    async def _call_embed_provider(self, texts: list[str]) -> Any:
        client = self._get_client()
        aio_models = getattr(getattr(client, "aio", None), "models", None)
        aio_embed = getattr(aio_models, "embed_content", None)
        if callable(aio_embed):
            from google.genai import types

            return await aio_embed(
                model=self.model_version,
                contents=texts,
                config=types.EmbedContentConfig(output_dimensionality=self.dimension),
            )
        # Compatibility fallback for synchronous fake clients used in unit tests.
        return await asyncio.to_thread(self._embed_sync, texts)

    def _extract_vectors(self, response: Any, expected_count: int) -> list[list[float]]:
        raw_embeddings = getattr(response, "embeddings", None)
        if raw_embeddings is None and isinstance(response, dict):
            raw_embeddings = response.get("embeddings")
        if not isinstance(raw_embeddings, list) or len(raw_embeddings) != expected_count:
            actual = len(raw_embeddings) if isinstance(raw_embeddings, list) else 0
            raise EmbeddingError(
                "embedding_count_mismatch",
                f"Expected {expected_count} embeddings, got {actual}.",
                retryable=False,
            )

        validated: list[list[float]] = []
        for item in raw_embeddings:
            values = getattr(item, "values", None)
            if values is None and isinstance(item, dict):
                values = item.get("values")
            if values is None:
                raise EmbeddingError(
                    "embedding_missing_values",
                    "Embedding response entry missing numeric values.",
                    retryable=False,
                )
            validated.append(validate_embedding_vector(values, expected_dim=self.dimension))
        return validated

    async def embed_texts(self, texts: list[str]) -> list[list[float]]:
        if not texts:
            return []

        last_exc: Exception | None = None
        for attempt in range(1, self._max_retries + 1):
            try:
                response = await asyncio.wait_for(
                    self._call_embed_provider(texts),
                    timeout=self._timeout_seconds,
                )
                return self._extract_vectors(response, len(texts))
            except EmbeddingError as exc:
                last_exc = exc
                if not exc.retryable or attempt >= self._max_retries:
                    raise
            except Exception as exc:
                last_exc = exc
                if not _is_transient_error(exc) or attempt >= self._max_retries:
                    raise EmbeddingError(
                        "embedding_provider_error",
                        f"Embedding request failed: {type(exc).__name__}",
                        retryable=False,
                    ) from exc

            delay = self._base_backoff_seconds * (2 ** (attempt - 1)) + random.uniform(0.0, 0.1)
            logger.warning(
                "embedding_retry attempt=%s max=%s delay=%.2fs error=%s",
                attempt,
                self._max_retries,
                delay,
                type(last_exc).__name__,
            )
            await asyncio.sleep(delay)

        raise EmbeddingError(
            "embedding_retries_exhausted",
            "Embedding retries exhausted.",
            retryable=False,
        )
