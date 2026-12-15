"""Optional external LLM provider protocol and lazy adapters."""

from app.analysis.providers.base import LLM_PROMPT_VERSION, LLMProvider, LlmProviderResult

__all__ = [
    "LLM_PROMPT_VERSION",
    "LLMProvider",
    "LlmProviderResult",
]
