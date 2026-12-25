"""Gemini Mentor provider adapter reusing lazy google-genai SDK loading and structured JSON."""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any, Protocol

from app.analysis.providers.llm_gemini import call_gemini_json, is_gemini_sdk_available
from app.config import Settings, is_llm_configured
from app.mentor.policy import (
    MENTOR_PROMPT_VERSION,
    RAG_QA_PROMPT_VERSION,
    MentorAskDraft,
    MentorModelDraft,
    build_mentor_system_instruction,
    build_rag_qa_system_instruction,
)

logger = logging.getLogger("trackwise.mentor.provider")


@dataclass(frozen=True)
class MentorProviderResult:
    status_value: str  # "succeeded" | "failed" | "timeout" | "validation_failed"
    draft: MentorModelDraft | None
    model_version: str
    prompt_version: str = MENTOR_PROMPT_VERSION
    error_code: str | None = None
    input_tokens: int | None = None
    output_tokens: int | None = None
    latency_ms: int = 0


@dataclass(frozen=True)
class MentorAskProviderResult:
    status_value: str  # "succeeded" | "failed" | "timeout" | "validation_failed"
    draft: MentorAskDraft | None
    model_version: str
    prompt_version: str = RAG_QA_PROMPT_VERSION
    error_code: str | None = None
    latency_ms: int = 0


class MentorProvider(Protocol):
    provider_name: str
    model_version: str
    prompt_version: str

    async def generate_hint(
        self,
        *,
        hint_level: int,
        prompt_payload: str,
        corrective_retry: bool = False,
    ) -> MentorProviderResult: ...


class GeminiMentorProvider:
    """Lazy google-genai adapter enforcing structured MentorModelDraft responses."""

    provider_name = "gemini"
    prompt_version = MENTOR_PROMPT_VERSION

    def __init__(
        self,
        *,
        api_key: str,
        model_version: str = "gemini-2.5-flash-lite",
        timeout_seconds: float = 15.0,
        max_output_tokens: int = 1024,
        client: Any | None = None,
    ) -> None:
        self._api_key = api_key
        self.model_version = model_version
        self._timeout_seconds = timeout_seconds
        self._max_output_tokens = max_output_tokens
        self._client = client

    def _get_client(self) -> Any:
        if self._client is None:
            from google import genai

            self._client = genai.Client(api_key=self._api_key)
        return self._client

    async def _generate_raw(
        self,
        *,
        system_instruction: str,
        prompt_payload: str,
        schema_cls: Any,
    ) -> tuple[str, Any | None, str | None, int | None, int | None, int]:
        try:
            client = self._get_client()
        except (ImportError, ModuleNotFoundError):
            logger.warning("google-genai SDK unavailable during mentor request")
            return ("failed", None, "mentor_sdk_unavailable", None, None, 0)
        return await call_gemini_json(
            client=client,
            model_version=self.model_version,
            system_instruction=system_instruction,
            contents=prompt_payload,
            schema_cls=schema_cls,
            timeout_seconds=self._timeout_seconds,
            max_output_tokens=self._max_output_tokens,
            logger_obj=logger,
            error_prefix="mentor_",
        )

    async def generate_hint(
        self,
        *,
        hint_level: int,
        prompt_payload: str,
        corrective_retry: bool = False,
    ) -> MentorProviderResult:
        system_instruction = build_mentor_system_instruction(
            hint_level=hint_level,
            corrective_retry=corrective_retry,
        )
        status_val, parsed, err_code, in_tok, out_tok, latency_ms = await self._generate_raw(
            system_instruction=system_instruction,
            prompt_payload=prompt_payload,
            schema_cls=MentorModelDraft,
        )
        return MentorProviderResult(
            status_value=status_val,
            draft=parsed,
            model_version=self.model_version,
            error_code=err_code,
            input_tokens=in_tok,
            output_tokens=out_tok,
            latency_ms=latency_ms,
        )

    async def generate_rag_answer(
        self,
        *,
        prompt_payload: str,
        corrective_retry: bool = False,
    ) -> MentorAskProviderResult:
        system_instruction = build_rag_qa_system_instruction(corrective_retry=corrective_retry)
        status_val, parsed, err_code, _in_tok, _out_tok, latency_ms = await self._generate_raw(
            system_instruction=system_instruction,
            prompt_payload=prompt_payload,
            schema_cls=MentorAskDraft,
        )
        return MentorAskProviderResult(
            status_value=status_val,
            draft=parsed,
            model_version=self.model_version,
            error_code=err_code,
            latency_ms=latency_ms,
        )


def build_optional_mentor_provider(
    settings: Settings, *, client: Any | None = None
) -> MentorProvider | None:
    """Return GeminiMentorProvider when LLM is configured and SDK installed, else None."""
    if not is_llm_configured(settings) or not is_gemini_sdk_available():
        return None
    return GeminiMentorProvider(
        api_key=settings.gemini_api_key,
        model_version=settings.gemini_model,
        timeout_seconds=settings.mentor_timeout_seconds,
        max_output_tokens=settings.llm_max_output_tokens,
        client=client,
    )
