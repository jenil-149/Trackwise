"""Trackwise Sprint 5 AI Mentor package (policy, guardrails, Gemini provider, orchestration)."""

from app.mentor.policy import (
    LEVEL_SPECS,
    MAX_HINT_LEVEL,
    MENTOR_PROMPT_VERSION,
    MIN_HINT_LEVEL,
    LeakageCheckResult,
    MentorAskDraft,
    MentorModelDraft,
    build_mentor_system_instruction,
    detect_solution_leakage,
    format_concise_hint,
    resolve_target_hint_level,
    sanitize_untrusted_text,
    validate_cited_chunk_ids,
    wrap_untrusted_block,
)
from app.mentor.provider import (
    GeminiMentorProvider,
    MentorAskProviderResult,
    MentorProvider,
    MentorProviderResult,
    build_optional_mentor_provider,
)
from app.mentor.service import MentorService, MentorTurnResponse

__all__ = [
    "GeminiMentorProvider",
    "LEVEL_SPECS",
    "LeakageCheckResult",
    "MAX_HINT_LEVEL",
    "MENTOR_PROMPT_VERSION",
    "MIN_HINT_LEVEL",
    "MentorAskDraft",
    "MentorAskProviderResult",
    "MentorModelDraft",
    "MentorProvider",
    "MentorProviderResult",
    "MentorService",
    "MentorTurnResponse",
    "build_mentor_system_instruction",
    "build_optional_mentor_provider",
    "detect_solution_leakage",
    "format_concise_hint",
    "resolve_target_hint_level",
    "sanitize_untrusted_text",
    "validate_cited_chunk_ids",
    "wrap_untrusted_block",
]
