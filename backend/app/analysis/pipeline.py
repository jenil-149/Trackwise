"""Option C transient code-analysis pipeline (zero source code persistence)."""

from __future__ import annotations

from datetime import UTC, datetime

from fastapi import HTTPException, status

from app.analysis.adapter import get_language_adapter
from app.analysis.types import AnalysisArtifact


def canonicalize_source_code(source_code: str) -> bytes:
    """Normalize line endings to LF and encode as UTF-8 for deterministic SHA-256 & AST parity."""
    return source_code.replace("\r\n", "\n").replace("\r", "\n").encode("utf-8")


def run_transient_analysis(*, language: str, source_code: str, max_bytes: int) -> AnalysisArtifact:
    """Parse and evaluate source_code in memory, clearing transient buffers before returning."""
    raw_buffer: bytearray | None = None
    try:
        encoded = canonicalize_source_code(source_code)
        if not encoded.strip():
            raise HTTPException(
                status_code=422,
                detail="Source code must not be empty.",
            )
        if len(encoded) > max_bytes:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail=f"Source code exceeds maximum transient analysis size ({max_bytes} bytes).",
            )
        raw_buffer = bytearray(encoded)
        adapter = get_language_adapter(language)
        return adapter.analyse(bytes(raw_buffer))
    finally:
        if raw_buffer is not None:
            raw_buffer[:] = b"\x00" * len(raw_buffer)
            raw_buffer.clear()


def utc_now() -> datetime:
    return datetime.now(UTC)
