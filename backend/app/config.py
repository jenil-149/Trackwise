"""Application settings loaded from environment variables."""

from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

_BACKEND_DIR = Path(__file__).resolve().parent.parent
_DEFAULT_ENV_FILES = (
    _BACKEND_DIR.parent / ".env",
    _BACKEND_DIR / ".env",
)


_PLACEHOLDER_VALUES = frozenset(
    {
        "https://your-project-ref.supabase.co",
        "sb_publishable_replace_me",
        "sb_secret_replace_me",
        "replace_with_jwt_secret_if_hs256_or_use_jwks",
        "replace_with_gemini_api_key",
    }
)


def is_configured(value: str) -> bool:
    """Return True when a setting value is non-empty and not an .env.example placeholder."""
    cleaned = value.strip()
    return bool(cleaned) and cleaned not in _PLACEHOLDER_VALUES


def is_llm_configured(settings: "Settings") -> bool:
    """Return True when optional external LLM qualitative feedback is enabled and keyed."""
    return settings.llm_provider.strip().lower() == "gemini" and is_configured(
        settings.gemini_api_key
    )


def is_embedding_configured(settings: "Settings") -> bool:
    """Return True when Gemini embeddings are enabled and configured."""
    return settings.embedding_provider.strip().lower() in {
        "google",
        "gemini",
    } and is_configured(settings.gemini_api_key)


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=_DEFAULT_ENV_FILES,
        env_file_encoding="utf-8",
        extra="ignore",
    )

    backend_env: str = "development"
    backend_port: int = 8000
    log_level: str = "INFO"

    supabase_url: str = ""
    supabase_publishable_key: str = ""
    supabase_service_role_key: str = ""
    supabase_jwt_secret: str = ""

    allowed_origins: str = "http://localhost:3000"
    allowed_origin_regex: str = ""
    max_request_bytes: int = 1_048_576  # 1 MiB request cap
    analysis_max_code_bytes: int = 65_536  # 64 KiB transient code cap
    read_rate_limit_per_minute: int = 60
    read_rate_limit_per_day: int = 2000
    analysis_rate_limit_per_minute: int = 20
    analysis_rate_limit_per_day: int = 100
    pairing_code_ttl_seconds: int = 120
    pairing_rate_limit_per_minute: int = 5
    pairing_rate_limit_per_day: int = 10
    pairing_claim_rate_limit_per_minute: int = 10
    pairing_claim_rate_limit_per_day: int = 30
    account_privacy_rate_limit_per_minute: int = 3
    account_privacy_rate_limit_per_day: int = 5

    # Optional Sprint 3 LLM qualitative feedback & enrichment settings
    llm_provider: str = "gemini"
    gemini_api_key: str = ""
    gemini_model: str = "gemini-2.5-flash-lite"
    llm_timeout_seconds: float = 12.0
    llm_max_output_tokens: int = 1024
    llm_rate_limit_per_minute: int = 5
    llm_daily_quota_per_user: int = 20
    mentor_daily_quota_per_user: int = 30
    combined_ai_daily_quota_per_user: int = 45
    mentor_timeout_seconds: float = 15.0
    mentor_max_question_chars: int = 1000
    mentor_max_history_turns: int = 6
    mentor_max_retrieved_chunks: int = 8
    leetcode_tag_enrichment_max_per_sync: int = 25

    # Sprint 4 Knowledge Chunks & Gemini Embeddings (768d)
    embedding_provider: str = "google"
    embedding_model: str = "gemini-embedding-001"
    embedding_dimension: int = 768
    embedding_version: str = "emb-v1"
    embedding_timeout_seconds: float = 12.0
    embedding_batch_size: int = 20
    embedding_max_retries: int = 3
    embedding_rate_limit_per_minute: int = 10
    embedding_rate_limit_per_day: int = 60

    @property
    def cors_origins(self) -> list[str]:
        return [origin.strip() for origin in self.allowed_origins.split(",") if origin.strip()]


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
