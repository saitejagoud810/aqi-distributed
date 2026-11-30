"""Design pattern: STRATEGY (+ a small FACTORY).

Every forecaster exposes the same interface, so the ML service can switch models with
the MODEL_STRATEGY env var, and falls back to Persistence when history is too short.
"""
import os
from abc import ABC, abstractmethod

import numpy as np

from features import HORIZON, WINDOW, make_features

MODEL_PATH = os.getenv("MODEL_PATH", os.path.join(os.path.dirname(__file__), "models", "model.joblib"))


class ForecastStrategy(ABC):
    name = "base"
    min_history = 1

    @abstractmethod
    def predict(self, history: list[float], next_hour: int) -> dict:
        """Return {"mean": [HORIZON floats], "low": [...], "high": [...]} in ug/m3."""


class PersistenceStrategy(ForecastStrategy):
    """Baseline: tomorrow looks like now."""
    name = "persistence"

    def predict(self, history, next_hour):
        last = float(history[-1])
        mean = [last] * HORIZON
        spread = [last * 0.08 * (i + 1) for i in range(HORIZON)]
        return {"mean": mean, "low": [m - s for m, s in zip(mean, spread)], "high": [m + s for m, s in zip(mean, spread)]}


class MovingAverageStrategy(ForecastStrategy):
    name = "moving_average"
    min_history = 6

    def predict(self, history, next_hour):
        h = np.asarray(history[-6:], dtype=float)
        mean = [float(h.mean())] * HORIZON
        sd = float(h.std()) or 1.0
        return {"mean": mean, "low": [m - sd for m in mean], "high": [m + sd for m in mean]}


class RandomForestStrategy(ForecastStrategy):
    """Multi-output RandomForest. The spread across trees gives a p10-p90 band."""
    name = "random_forest"
    min_history = WINDOW

    def __init__(self, path: str = MODEL_PATH):
        import joblib

        bundle = joblib.load(path)
        self.model = bundle["model"]
        self.metrics = bundle.get("metrics", {})

    def predict(self, history, next_hour):
        x = np.asarray([make_features(history, next_hour)])
        per_tree = np.stack([t.predict(x)[0] for t in self.model.estimators_])  # (trees, HORIZON)
        return {
            "mean": self.model.predict(x)[0].tolist(),
            "low": np.percentile(per_tree, 10, axis=0).tolist(),
            "high": np.percentile(per_tree, 90, axis=0).tolist(),
        }


def build_strategy(name: str | None = None) -> ForecastStrategy:
    name = name or os.getenv("MODEL_STRATEGY", "random_forest")
    if name == "random_forest":
        try:
            return RandomForestStrategy()
        except FileNotFoundError:
            return PersistenceStrategy()
    return {"persistence": PersistenceStrategy, "moving_average": MovingAverageStrategy}[name]()


class Forecaster:
    """Picks the configured strategy, or the baseline when there is not enough history."""

    def __init__(self, strategy: ForecastStrategy | None = None):
        self.primary = strategy or build_strategy()
        self.fallback = PersistenceStrategy()

    def forecast(self, history: list[float], next_hour: int) -> tuple[str, dict]:
        s = self.primary if len(history) >= self.primary.min_history else self.fallback
        out = s.predict(history, next_hour)
        clip = lambda v: [round(max(0.0, x), 1) for x in v]  # noqa: E731
        return s.name, {k: clip(v) for k, v in out.items()}
