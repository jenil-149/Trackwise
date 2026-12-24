"""Lightweight per-user / per-IP sliding-window rate limiters and AI concurrency guards.

Single-instance in-memory implementation designed behind a small protocol so a
shared Redis backend can be swapped in later without changing endpoint contracts.
"""

from __future__ import annotations

import asyncio
import ipaddress
import time
from collections import defaultdict, deque
from threading import Lock
from typing import Protocol
from uuid import UUID

from fastapi import HTTPException, Request, status

RateLimitKey = UUID | str


class RateLimitExceededError(HTTPException):
    """HTTP 429 error carrying standard Retry-After and X-RateLimit-* headers."""

    def __init__(
        self,
        *,
        limit: int,
        remaining: int,
        retry_after: int,
        reset_at: int,
        detail: str = "Rate limit exceeded",
        error_code: str = "rate_limit_exceeded",
    ) -> None:
        self.error_code = error_code
        self.retry_after = max(1, retry_after)
        self.limit = max(1, limit)
        self.remaining = max(0, remaining)
        self.reset_at = reset_at
        headers = {
            "Retry-After": str(self.retry_after),
            "X-RateLimit-Limit": str(self.limit),
            "X-RateLimit-Remaining": str(self.remaining),
            "X-RateLimit-Reset": str(self.reset_at),
        }
        super().__init__(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=detail,
            headers=headers,
        )


class RateLimiterBackend(Protocol):
    """Backend contract for single-instance or future Redis rate limiters."""

    def check_and_record(self, key: RateLimitKey, *, now: float | None = None) -> None: ...


class SlidingWindowRateLimiter:
    """Thread-safe sliding-window limiter supporting one or more time windows."""

    _CLEANUP_INTERVAL = 256

    def __init__(
        self,
        *,
        max_requests: int,
        window_seconds: int = 60,
        max_requests_per_day: int = 0,
        day_window_seconds: int = 86_400,
    ) -> None:
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self.max_requests_per_day = max_requests_per_day
        self.day_window_seconds = day_window_seconds
        self._short_events: dict[RateLimitKey, deque[float]] = defaultdict(deque)
        self._day_events: dict[RateLimitKey, deque[float]] = defaultdict(deque)
        self._lock = Lock()
        self._ops = 0

    def _prune_bucket(self, bucket: deque[float], cutoff: float) -> None:
        while bucket and bucket[0] <= cutoff:
            bucket.popleft()

    def _cleanup_stale_keys(self, current: float) -> None:
        short_cutoff = current - self.window_seconds
        for k in list(self._short_events):
            bucket = self._short_events[k]
            self._prune_bucket(bucket, short_cutoff)
            if not bucket:
                del self._short_events[k]
        day_cutoff = current - self.day_window_seconds
        for k in list(self._day_events):
            bucket = self._day_events[k]
            self._prune_bucket(bucket, day_cutoff)
            if not bucket:
                del self._day_events[k]

    def check_and_record(self, key: RateLimitKey, *, now: float | None = None) -> None:
        if self.max_requests <= 0 and self.max_requests_per_day <= 0:
            return
        current = time.monotonic() if now is None else now
        wall_now = int(time.time())

        with self._lock:
            self._ops += 1
            if self._ops % self._CLEANUP_INTERVAL == 0:
                self._cleanup_stale_keys(current)

            short_bucket = self._short_events[key]
            day_bucket = self._day_events[key]

            if self.max_requests > 0:
                self._prune_bucket(short_bucket, current - self.window_seconds)
                if len(short_bucket) >= self.max_requests:
                    retry_after = max(1, int(self.window_seconds - (current - short_bucket[0])) + 1)
                    raise RateLimitExceededError(
                        limit=self.max_requests,
                        remaining=0,
                        retry_after=retry_after,
                        reset_at=wall_now + retry_after,
                    )

            if self.max_requests_per_day > 0:
                self._prune_bucket(day_bucket, current - self.day_window_seconds)
                if len(day_bucket) >= self.max_requests_per_day:
                    retry_after = max(
                        1, int(self.day_window_seconds - (current - day_bucket[0])) + 1
                    )
                    raise RateLimitExceededError(
                        limit=self.max_requests_per_day,
                        remaining=0,
                        retry_after=retry_after,
                        reset_at=wall_now + retry_after,
                    )

            if self.max_requests > 0:
                short_bucket.append(current)
            if self.max_requests_per_day > 0:
                day_bucket.append(current)


class AsyncUserLockPool:
    """Per-user asyncio locks to prevent concurrent requests racing past AI quotas."""

    def __init__(self, *, max_entries: int = 2048) -> None:
        self._locks: dict[UUID, asyncio.Lock] = {}
        self._max_entries = max_entries

    def get_lock(self, user_id: UUID) -> asyncio.Lock:
        lock = self._locks.get(user_id)
        if lock is None:
            if len(self._locks) >= self._max_entries:
                idle_keys = [k for k, v in self._locks.items() if not v.locked()]
                for k in idle_keys[: max(1, len(idle_keys) // 2)]:
                    del self._locks[k]
            lock = asyncio.Lock()
            self._locks[user_id] = lock
        return lock


def extract_client_ip(request: Request) -> str:
    """Extract caller IP safely from X-Forwarded-For or socket client host."""
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        candidate = forwarded.split(",")[0].strip()
        try:
            ipaddress.ip_address(candidate)
            return candidate
        except ValueError:
            pass
    if request.client and request.client.host:
        return request.client.host
    return "unknown"
