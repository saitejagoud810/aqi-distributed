"""Circuit Breaker failure-handling pattern (CS-520 requirement).

CLOSED    -> calls pass through; consecutive failures are counted.
OPEN      -> calls fail fast with CircuitOpenError until reset_timeout passes.
HALF_OPEN -> one trial call; success closes the circuit, failure re-opens it.
"""
import threading
import time


class CircuitOpenError(RuntimeError):
    pass


class CircuitBreaker:
    CLOSED, OPEN, HALF_OPEN = "CLOSED", "OPEN", "HALF_OPEN"

    def __init__(self, name: str, failure_threshold: int = 3, reset_timeout: float = 20.0, clock=time.monotonic):
        self.name = name
        self.failure_threshold = failure_threshold
        self.reset_timeout = reset_timeout
        self._clock = clock
        self._lock = threading.Lock()
        self._state = self.CLOSED
        self._failures = 0
        self._opened_at = 0.0

    @property
    def state(self) -> str:
        with self._lock:
            if self._state == self.OPEN and self._clock() - self._opened_at >= self.reset_timeout:
                self._state = self.HALF_OPEN
            return self._state

    def _before(self):
        if self.state == self.OPEN:
            raise CircuitOpenError(f"circuit '{self.name}' is open")

    def _on_success(self):
        with self._lock:
            self._failures = 0
            self._state = self.CLOSED

    def _on_failure(self):
        with self._lock:
            self._failures += 1
            if self._state == self.HALF_OPEN or self._failures >= self.failure_threshold:
                self._state = self.OPEN
                self._opened_at = self._clock()

    def call(self, fn, *args, **kwargs):
        self._before()
        try:
            result = fn(*args, **kwargs)
        except Exception:
            self._on_failure()
            raise
        self._on_success()
        return result

    async def acall(self, fn, *args, **kwargs):
        self._before()
        try:
            result = await fn(*args, **kwargs)
        except Exception:
            self._on_failure()
            raise
        self._on_success()
        return result

    def snapshot(self) -> dict:
        return {"name": self.name, "state": self.state, "failures": self._failures}
