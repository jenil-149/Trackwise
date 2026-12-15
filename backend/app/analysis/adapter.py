"""Language-independent adapter protocol and registry for deterministic code analysis."""

from __future__ import annotations

import hashlib
from typing import Protocol

from app.analysis.types import (
    RULE_SET_VERSION,
    AnalysisArtifact,
    ExtractedFeatures,
)

_LANGUAGE_ALIASES: dict[str, str] = {
    "c++": "cpp",
    "c++17": "cpp",
    "c++20": "cpp",
    "cpp": "cpp",
    "cc": "cpp",
    "cxx": "cpp",
    "cpp17": "cpp",
    "cpp20": "cpp",
    "python3": "python",
    "py": "python",
}


class LanguageAdapter(Protocol):
    language: str
    analyser_version: str
    rule_set_version: str

    def analyse(self, source_bytes: bytes) -> AnalysisArtifact: ...


class UnsupportedLanguageAdapter:
    """Explicit fallback for languages without a registered AST adapter."""

    def __init__(self, language: str) -> None:
        self.language = language
        self.analyser_version = f"metadata-only-{language}-0.1.0"
        self.rule_set_version = RULE_SET_VERSION

    def analyse(self, source_bytes: bytes) -> AnalysisArtifact:
        text = source_bytes.decode("utf-8", errors="replace")
        lines = text.splitlines() or [text]
        non_empty = sum(1 for line in lines if line.strip())
        return AnalysisArtifact(
            language=self.language,
            analyser_version=self.analyser_version,
            rule_set_version=self.rule_set_version,
            code_sha256=hashlib.sha256(source_bytes).hexdigest(),
            code_bytes=len(source_bytes),
            line_count=max(len(lines), 1),
            parse_status="unsupported_language",
            parse_errors=[],
            features=ExtractedFeatures(code_lines=non_empty),
            findings=[],
            limitations=[
                (
                    f"Deterministic AST parsing currently supports C++ (cpp); "
                    f"'{self.language}' was inspected for byte/line metadata only."
                )
            ],
            confidence=0.15,
        )


def normalize_language(raw: str) -> str:
    cleaned = raw.strip().lower()
    return _LANGUAGE_ALIASES.get(cleaned, cleaned or "unknown")


def get_language_adapter(language: str) -> LanguageAdapter:
    normalized = normalize_language(language)
    if normalized == "cpp":
        from app.analysis.cpp_adapter import CppTreeSitterAdapter

        return CppTreeSitterAdapter()
    return UnsupportedLanguageAdapter(normalized)
