"""Structured deterministic evidence formatting shared by submission analysis and Mentor."""

from __future__ import annotations

import json
from typing import Any

from app.schemas import DetectedMistakeResponse


def classify_mistake_evidence_label(mistake: DetectedMistakeResponse) -> str:
    """Prevent single failed attempts from being labeled as recurring weaknesses."""
    if mistake.status == "resolved":
        return "RESOLVED_HISTORICAL"
    if mistake.status == "observing" or mistake.distinct_submission_count < 2:
        return "SINGLE_SIGHTING_NOT_RECURRING"
    return "RECURRING_PATTERN"


def format_mistake_context_line(mistake: DetectedMistakeResponse) -> str:
    """Render one mistake record with explicit recurrence/evidence classification."""
    label = classify_mistake_evidence_label(mistake)
    return (
        f"- [{label}] pattern={mistake.pattern_code} status={mistake.status} "
        f"occurrences={mistake.occurrence_count} "
        f"distinct_submissions={mistake.distinct_submission_count} "
        f"clean_follow_ups={mistake.consecutive_clean_count} "
        f"confidence={mistake.confidence:.2f}"
    )


def format_deterministic_findings_json(
    source: Any,
    *,
    max_findings: int = 8,
    max_chars: int = 3200,
) -> str:
    """Serialize full structured deterministic analysis findings (not just pattern codes).

    Accepts either `AnalysisArtifact` (transient) or `SubmissionAnalysisResponse` (stored).
    """
    parse_status = getattr(source, "parse_status", "unknown")
    if hasattr(parse_status, "value"):
        parse_status = parse_status.value

    raw_findings = list(getattr(source, "findings", None) or [])[:max_findings]
    findings_payload: list[dict[str, Any]] = []
    for f in raw_findings:
        severity = getattr(f, "severity", "info")
        if hasattr(severity, "value"):
            severity = severity.value
        findings_payload.append(
            {
                "pattern_code": getattr(f, "pattern_code", ""),
                "severity": severity,
                "line_start": getattr(f, "line_start", None),
                "line_end": getattr(f, "line_end", None),
                "observed_evidence": getattr(f, "observed_evidence", ""),
                "inferred_risk": getattr(f, "inferred_risk", ""),
                "uncertainty_note": getattr(f, "uncertainty_note", ""),
                "confidence": round(float(getattr(f, "confidence", 0.0)), 3),
            }
        )

    features = getattr(source, "features", None)
    metrics_payload: dict[str, Any] = {}
    if features is not None:
        for attr in (
            "function_count",
            "max_function_lines",
            "loop_count",
            "max_loop_depth",
            "max_branch_depth",
            "nested_scan_count",
            "subscript_access_count",
            "code_lines",
            "comment_lines",
        ):
            val = getattr(features, attr, None)
            if val is not None:
                metrics_payload[attr] = val

    limitations = [str(lim) for lim in (getattr(source, "limitations", None) or [])[:4]]

    payload = {
        "parse_status": str(parse_status),
        "line_count": int(getattr(source, "line_count", 0) or 0),
        "confidence": round(float(getattr(source, "confidence", 0.0) or 0.0), 3),
        "findings": findings_payload,
        "metrics": metrics_payload,
        "limitations": limitations,
    }
    serialized = json.dumps(payload, separators=(",", ":"), ensure_ascii=False)
    if len(serialized) > max_chars:
        # Preserve structure by trimming verbose uncertainty notes first before truncating.
        for item in payload["findings"]:
            item["observed_evidence"] = str(item["observed_evidence"])[:160]
            item["inferred_risk"] = str(item["inferred_risk"])[:140]
            item["uncertainty_note"] = str(item["uncertainty_note"])[:120]
        serialized = json.dumps(payload, separators=(",", ":"), ensure_ascii=False)
    return serialized[:max_chars]
