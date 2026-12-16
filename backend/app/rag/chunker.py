"""Structured, semantic, error-aware, AST-assisted chunk builder.

Each produced KnowledgeChunkDraft represents ONE independent learning insight
(curated DSA concept guide, interview rubric standard, verified AST finding,
or aggregated recurring mistake summary). Raw user source code is NEVER included.
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass, field
from typing import Any
from uuid import UUID

from app.schemas import (
    DetectedMistakeResponse,
    KnowledgeSourceType,
    SubmissionAnalysisResponse,
)

CHUNK_SCHEMA_VERSION = "chunk-v1"
_MIN_CHUNK_CHARS = 20
_MAX_CHUNK_CHARS = 4000


@dataclass(frozen=True)
class KnowledgeChunkDraft:
    """Single self-contained knowledge chunk ready for deduplication & embedding."""

    user_id: UUID | None
    source_type: KnowledgeSourceType
    source_id: str | None
    category: str
    title: str
    content: str
    content_hash: str
    metadata: dict[str, Any] = field(default_factory=dict)
    is_verified: bool = True


def _normalize_text(text: str) -> str:
    return " ".join(text.split()).strip()


def _clamp_content(text: str) -> str:
    cleaned = _normalize_text(text)
    if len(cleaned) > _MAX_CHUNK_CHARS:
        cleaned = cleaned[: _MAX_CHUNK_CHARS - 3].rstrip() + "..."
    return cleaned


def compute_content_hash(
    *,
    source_type: KnowledgeSourceType | str,
    source_id: str | None,
    category: str,
    content: str,
) -> str:
    """Return canonical lowercase SHA-256 hex digest for deduplication."""
    normalized = _normalize_text(content)
    payload = f"{str(source_type)}|{source_id or ''}|{category.strip()}|{normalized}"
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def build_analysis_finding_chunks(
    analysis: SubmissionAnalysisResponse,
    *,
    problem_title: str,
    concept_keys: list[str] | None = None,
) -> list[KnowledgeChunkDraft]:
    """Convert structured AST findings into one atomic insight chunk per finding.

    Raw source code is never accepted or persisted; only deterministic AST metrics,
    line ranges, observed evidence, inferred risk, and uncertainty notes are indexed.
    """
    drafts: list[KnowledgeChunkDraft] = []
    concepts = sorted({c.strip() for c in (concept_keys or []) if c and c.strip()})
    outcome = str(analysis.submission_outcome or "Recorded")
    features = analysis.features
    ast_context = (
        f"Language: {analysis.language}; Outcome: {outcome}; "
        f"Lines: {analysis.line_count}; Loop depth: {features.max_loop_depth}; "
        f"Loops: {features.loop_count}; Nested scans: {features.nested_scan_count}."
    )

    for finding in analysis.findings:
        line_range = (
            f"lines {finding.line_start}-{finding.line_end}"
            if finding.line_start is not None and finding.line_end is not None
            else (f"line {finding.line_start}" if finding.line_start is not None else "code span")
        )
        concept_label = ", ".join(concepts) if concepts else "general_dsa"
        severity_str = str(finding.severity)
        body = (
            f"Problem: {problem_title} (Concepts: {concept_label}). "
            f"{ast_context} "
            f"Pattern '{finding.pattern_code}' ({severity_str}) at {line_range}. "
            f"Observed evidence: {finding.observed_evidence} "
            f"Possible risk: {finding.inferred_risk} "
            f"Uncertainty: {finding.uncertainty_note}"
        )
        content = _clamp_content(body)
        if len(content) < _MIN_CHUNK_CHARS:
            continue

        category = finding.pattern_code
        source_id = f"{analysis.id}:{finding.finding_key}"
        title = f"{problem_title}: {finding.pattern_code} ({line_range})"
        metadata: dict[str, Any] = {
            "analysis_id": str(analysis.id),
            "submission_id": str(analysis.submission_id),
            "problem_id": str(analysis.problem_id),
            "problem_title": problem_title,
            "concept_keys": concepts,
            "pattern_code": finding.pattern_code,
            "finding_key": finding.finding_key,
            "severity": severity_str,
            "language": analysis.language,
            "submission_outcome": outcome,
            "line_range": [finding.line_start, finding.line_end],
            "confidence": round(float(finding.confidence), 3),
            "ast_metrics": {
                "max_loop_depth": features.max_loop_depth,
                "loop_count": features.loop_count,
                "nested_scan_count": features.nested_scan_count,
            },
            "chunk_schema_version": CHUNK_SCHEMA_VERSION,
        }
        drafts.append(
            KnowledgeChunkDraft(
                user_id=analysis.user_id,
                source_type=KnowledgeSourceType.VERIFIED_FINDING,
                source_id=source_id,
                category=category,
                title=title,
                content=content,
                content_hash=compute_content_hash(
                    source_type=KnowledgeSourceType.VERIFIED_FINDING,
                    source_id=source_id,
                    category=category,
                    content=content,
                ),
                metadata=metadata,
                is_verified=True,
            )
        )

    return drafts


def build_recurring_mistake_chunk(mistake: DetectedMistakeResponse) -> KnowledgeChunkDraft | None:
    """Convert an aggregated recurring mistake pattern into a self-contained chunk."""
    label = mistake.pattern_label or mistake.pattern_code.replace("_", " ").title()
    category = mistake.pattern_category or mistake.pattern_code
    description = mistake.pattern_description or ""
    body = (
        f"Recurring mistake pattern '{label}' (code: {mistake.pattern_code}, "
        f"category: {category}). Current lifecycle state: {mistake.status}. "
        f"Observed across {mistake.occurrence_count} occurrence(s) in "
        f"{mistake.distinct_submission_count} distinct submission(s) with "
        f"{mistake.consecutive_clean_count} consecutive clean follow-ups "
        f"(confidence: {mistake.confidence:.2f}). {description}"
    )
    content = _clamp_content(body)
    if len(content) < _MIN_CHUNK_CHARS:
        return None

    source_id = str(mistake.id)
    title = f"Recurring mistake: {label} ({mistake.status})"
    metadata: dict[str, Any] = {
        "mistake_id": str(mistake.id),
        "pattern_code": mistake.pattern_code,
        "mistake_status": str(mistake.status),
        "occurrence_count": mistake.occurrence_count,
        "distinct_submission_count": mistake.distinct_submission_count,
        "consecutive_clean_count": mistake.consecutive_clean_count,
        "confidence": round(float(mistake.confidence), 3),
        "chunk_schema_version": CHUNK_SCHEMA_VERSION,
    }
    return KnowledgeChunkDraft(
        user_id=mistake.user_id,
        source_type=KnowledgeSourceType.AGGREGATED_MISTAKE,
        source_id=source_id,
        category=category,
        title=title,
        content=content,
        content_hash=compute_content_hash(
            source_type=KnowledgeSourceType.AGGREGATED_MISTAKE,
            source_id=source_id,
            category=category,
            content=content,
        ),
        metadata=metadata,
        is_verified=True,
    )


def build_curated_doc_chunks(docs: list[dict[str, Any]]) -> list[KnowledgeChunkDraft]:
    """Convert curated DSA/interview-rubric entries into verified global chunks."""
    drafts: list[KnowledgeChunkDraft] = []
    for doc in docs:
        raw_type = str(doc.get("source_type", "dsa_curated"))
        source_type = KnowledgeSourceType(raw_type)
        if source_type not in {
            KnowledgeSourceType.DSA_CURATED,
            KnowledgeSourceType.INTERVIEW_RUBRIC,
        }:
            raise ValueError(f"Curated corpus cannot use user source_type '{raw_type}'.")

        source_id = str(doc.get("source_id") or "").strip() or None
        category = str(doc.get("category") or "general").strip()
        title = str(doc.get("title") or "").strip() or "Curated Learning Insight"
        sections = doc.get("insights")
        items = sections if isinstance(sections, list) and sections else [doc.get("content", "")]

        for idx, raw_item in enumerate(items):
            content = _clamp_content(str(raw_item))
            if len(content) < _MIN_CHUNK_CHARS:
                continue
            item_source_id = f"{source_id}:{idx}" if source_id and len(items) > 1 else source_id
            base_meta = doc.get("metadata") if isinstance(doc.get("metadata"), dict) else {}
            metadata = {
                **base_meta,
                "chunk_index": idx,
                "chunk_schema_version": CHUNK_SCHEMA_VERSION,
            }
            drafts.append(
                KnowledgeChunkDraft(
                    user_id=None,
                    source_type=source_type,
                    source_id=item_source_id,
                    category=category,
                    title=title,
                    content=content,
                    content_hash=compute_content_hash(
                        source_type=source_type,
                        source_id=item_source_id,
                        category=category,
                        content=content,
                    ),
                    metadata=metadata,
                    is_verified=True,
                )
            )
    return drafts
