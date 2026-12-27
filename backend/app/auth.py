"""Server-side Supabase JWT verification.

Derives user_id strictly from the verified JWT 'sub' claim and never trusts
client-supplied user identifiers.
"""

import asyncio
import logging
from dataclasses import dataclass
from functools import lru_cache
from typing import Annotated
from uuid import UUID

import jwt
from fastapi import Depends, Header, HTTPException, status
from jwt import PyJWKClient

from app.config import Settings, get_settings, is_configured

logger = logging.getLogger("trackwise.auth")
_KNOWN_ALGS = frozenset({"HS256", "RS256", "ES256"})


def _log_auth_failure(reason: str, alg: str | None = None) -> None:
    safe_alg = alg if alg in _KNOWN_ALGS else "unknown"
    # Never log tokens, raw headers, emails, or claim payloads.
    logger.warning("auth_rejected reason=%s alg=%s", reason, safe_alg)


@dataclass(frozen=True, slots=True)
class AuthenticatedUser:
    user_id: UUID
    access_token: str
    email: str | None = None


@lru_cache(maxsize=4)
def _get_jwks_client(jwks_url: str) -> PyJWKClient:
    return PyJWKClient(jwks_url, cache_keys=True, timeout=5, lifespan=3600)


def verify_supabase_jwt(token: str, settings: Settings) -> AuthenticatedUser:
    """Verify a Supabase access token via HS256 secret or JWKS public keys."""
    if not token:
        _log_auth_failure("missing_token")
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing bearer token.",
        )

    try:
        header = jwt.get_unverified_header(token)
    except jwt.PyJWTError as exc:
        _log_auth_failure("malformed_header")
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Malformed authentication token.",
        ) from exc

    alg = header.get("alg", "")
    expected_issuer = (
        f"{settings.supabase_url.rstrip('/')}/auth/v1"
        if is_configured(settings.supabase_url)
        else None
    )
    decode_options = {"require": ["exp", "sub"]}
    try:
        if alg == "HS256":
            if not is_configured(settings.supabase_jwt_secret):
                if expected_issuer is not None:
                    # JWKS-only deployment: reject forged HS256 headers with 401 instead of 500.
                    _log_auth_failure("unsupported_alg", alg)
                    raise HTTPException(
                        status_code=status.HTTP_401_UNAUTHORIZED,
                        detail="Unsupported token signing algorithm.",
                    )
                _log_auth_failure("config_missing", alg)
                raise HTTPException(
                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    detail="HS256 JWT verification is not configured.",
                )
            payload = jwt.decode(
                token,
                settings.supabase_jwt_secret,
                algorithms=["HS256"],
                audience="authenticated",
                issuer=expected_issuer,
                options=decode_options,
            )
        elif alg in {"RS256", "ES256"}:
            if not is_configured(settings.supabase_url):
                _log_auth_failure("config_missing", alg)
                raise HTTPException(
                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    detail="SUPABASE_URL must be configured for JWKS verification.",
                )
            jwks_url = f"{settings.supabase_url.rstrip('/')}/auth/v1/.well-known/jwks.json"
            signing_key = _get_jwks_client(jwks_url).get_signing_key_from_jwt(token)
            payload = jwt.decode(
                token,
                signing_key.key,
                algorithms=[alg],
                audience="authenticated",
                issuer=expected_issuer,
                options=decode_options,
            )
        else:
            _log_auth_failure("unsupported_alg", str(alg) if isinstance(alg, str) else None)
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Unsupported token signing algorithm.",
            )

        sub = payload.get("sub")
        if not sub:
            _log_auth_failure("missing_sub", alg)
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Token missing subject claim.",
            )
        try:
            parsed_sub = UUID(str(sub))
        except ValueError as exc:
            _log_auth_failure("invalid_sub", alg)
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid or expired authentication token.",
            ) from exc
        return AuthenticatedUser(
            user_id=parsed_sub,
            access_token=token,
            email=payload.get("email"),
        )
    except HTTPException:
        raise
    except jwt.ExpiredSignatureError as exc:
        _log_auth_failure("expired_token", alg)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired authentication token.",
        ) from exc
    except jwt.InvalidAudienceError as exc:
        _log_auth_failure("invalid_audience", alg)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired authentication token.",
        ) from exc
    except jwt.InvalidSignatureError as exc:
        _log_auth_failure("invalid_signature", alg)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired authentication token.",
        ) from exc
    except jwt.InvalidIssuerError as exc:
        _log_auth_failure("invalid_issuer", alg)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired authentication token.",
        ) from exc
    except jwt.PyJWKClientError as exc:
        _log_auth_failure("jwks_error", alg)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired authentication token.",
        ) from exc
    except jwt.PyJWTError as exc:
        _log_auth_failure("invalid_token", alg)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired authentication token.",
        ) from exc


async def get_current_user(
    authorization: Annotated[str | None, Header()] = None,
    settings: Settings = Depends(get_settings),  # noqa: B008
) -> AuthenticatedUser:
    if not authorization or not authorization.lower().startswith("bearer "):
        _log_auth_failure("missing_header")
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authorization Bearer token required.",
        )
    token = authorization[7:].strip()
    return await asyncio.to_thread(verify_supabase_jwt, token, settings)
