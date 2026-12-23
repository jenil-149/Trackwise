"""Reusable prompt engineering helpers: evidence serialization & few-shot selection."""

from app.prompts.context import (
    classify_mistake_evidence_label,
    format_deterministic_findings_json,
    format_mistake_context_line,
)
from app.prompts.few_shot import (
    FEW_SHOT_LIBRARY,
    FewShotExample,
    FewShotTask,
    format_few_shot_block,
    select_few_shot_examples,
)

__all__ = [
    "FEW_SHOT_LIBRARY",
    "FewShotExample",
    "FewShotTask",
    "classify_mistake_evidence_label",
    "format_deterministic_findings_json",
    "format_few_shot_block",
    "format_mistake_context_line",
    "select_few_shot_examples",
]
