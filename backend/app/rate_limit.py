"""Lightweight per-user sliding-window rate limiter for analysis endpoints."""

from __future__ import annotations

import time
from collections import defaultdict, deque
from threading import Lock
from uuid import UUID

from fastapi import HTTPException, status

# ponytail: single-instance ceiling — replace with shared Redis limiter if scaling out horizontally.


class SlidingWindowRateLimiter:
    """Thread-safe per-user sliding-window limiter returning HTTP 429 on quota overflow."""

    def __init__(self, *, max_requests: int, window_seconds: int = 60) -> None:
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self._events: dict[UUID, deque[float]] = defaultdict(deque)
        self._lock = Lock()

    def check_and_record(self, user_id: UUID, *, now: float | None = None) -> None:
        if self.max_requests <= 0:
            return
        current = time.monotonic() if now is None else now
        cutoff = current - self.window_seconds
        with self._lock:
            bucket = self._events[user_id]
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            if len(bucket) >= self.max_requests:
                retry_after = max(1, int(self.window_seconds - (current - bucket[0])) + 1)
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Too many analysis requests. Please wait a moment before retrying.",
                    headers={"Retry-After": str(retry_after)},
                )
            bucket.append(current)
