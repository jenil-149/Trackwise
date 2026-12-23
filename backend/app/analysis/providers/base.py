"""Provider-agnostic interface for optional qualitative LLM code feedback."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol

from app.schemas import LlmFeedbackStatus, LlmStructuredFeedback

LLM_PROMPT_VERSION = "llm-v2"
LEGACY_LLM_PROMPT_VERSION = "llm-v1"


@dataclass(frozen=True)
class LlmProviderResult:
    status_value: LlmFeedbackStatus
    feedback: LlmStructuredFeedback | None
    error_code: str | None = None
    input_tokens: int | None = None
    output_tokens: int | None = None
    latency_ms: int | None = None


class LLMProvider(Protocol):
    provider_name: str
    model_version: str
    prompt_version: str

    async def generate_feedback(
        self,
        *,
        problem_title: str,
        problem_difficulty: str,
        language: str,
        submission_outcome: str,
        deterministic_summary: str,
        source_code: str,
        line_count: int,
        concept_keys: tuple[str, ...] = (),
        use_few_shot: bool = True,
    ) -> LlmProviderResult: ...
