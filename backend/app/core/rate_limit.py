"""In-memory sliding-window and cooldown rate limiter."""

from __future__ import annotations

import threading
import time
from collections import defaultdict, deque


class RateLimitExceededError(Exception):
    """Raised when an operation exceeds its configured rate limit."""

    def __init__(self, retry_after_seconds: int) -> None:
        self.retry_after_seconds = max(1, retry_after_seconds)
        super().__init__(
            f"Too many requests. Please try again in {self.retry_after_seconds} seconds."
        )


class ResendRateLimiter:
    """Thread-safe per-key cooldown and hourly sliding-window rate limiter."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._events: dict[str, deque[float]] = defaultdict(deque)

    def check_and_record(
        self,
        key: str,
        *,
        cooldown_seconds: int,
        max_per_hour: int,
        now: float | None = None,
    ) -> None:
        """Raise RateLimitExceededError if key exceeds cooldown or hourly quota."""
        current = time.monotonic() if now is None else now
        window_start = current - 3600.0

        with self._lock:
            timestamps = self._events[key]
            while timestamps and timestamps[0] <= window_start:
                timestamps.popleft()

            if timestamps:
                elapsed_since_last = current - timestamps[-1]
                if elapsed_since_last < cooldown_seconds:
                    retry_after = int(cooldown_seconds - elapsed_since_last) + 1
                    raise RateLimitExceededError(retry_after)

            if len(timestamps) >= max_per_hour:
                retry_after = int(3600.0 - (current - timestamps[0])) + 1
                raise RateLimitExceededError(retry_after)

            timestamps.append(current)

    def record_only(self, key: str, *, now: float | None = None) -> None:
        """Record an initial send (e.g. during registration) without failing."""
        current = time.monotonic() if now is None else now
        window_start = current - 3600.0
        with self._lock:
            timestamps = self._events[key]
            while timestamps and timestamps[0] <= window_start:
                timestamps.popleft()
            timestamps.append(current)

    def clear(self) -> None:
        """Reset all tracked rate-limit buckets (for testing)."""
        with self._lock:
            self._events.clear()


resend_rate_limiter = ResendRateLimiter()
