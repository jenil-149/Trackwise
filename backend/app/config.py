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
    }
)


def is_configured(value: str) -> bool:
    """Return True when a setting value is non-empty and not an .env.example placeholder."""
    cleaned = value.strip()
    return bool(cleaned) and cleaned not in _PLACEHOLDER_VALUES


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
    max_request_bytes: int = 1_048_576  # 1 MiB request cap
    analysis_max_code_bytes: int = 65_536  # 64 KiB transient code cap
    analysis_rate_limit_per_minute: int = 12

    @property
    def cors_origins(self) -> list[str]:
        return [origin.strip() for origin in self.allowed_origins.split(",") if origin.strip()]


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
