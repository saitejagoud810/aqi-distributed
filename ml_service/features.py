"""Feature engineering shared by training and inference (keeps them consistent)."""
import math

import numpy as np

HORIZON = 6      # predict the next 6 hours
WINDOW = 24      # needs the last 24 hourly readings
LAGS = (1, 2, 3, 6, 12, 24)


def make_features(history: list[float], next_hour: int) -> list[float]:
    h = np.asarray(history[-WINDOW:], dtype=float)
    if len(h) < WINDOW:
        raise ValueError(f"need {WINDOW} readings, got {len(h)}")
    lags = [h[-k] for k in LAGS]
    return lags + [
        h[-6:].mean(),
        h.mean(),
        h[-6:].std(),
        h[-1] - h[-4],                       # 3-hour trend
        math.sin(2 * math.pi * next_hour / 24),
        math.cos(2 * math.pi * next_hour / 24),
    ]


def make_dataset(series: list[float], hours: list[int]):
    """Sliding windows over one hourly series -> (X, Y) with Y = next HORIZON values."""
    X, Y = [], []
    for t in range(WINDOW, len(series) - HORIZON + 1):
        X.append(make_features(series[:t], hours[t]))
        Y.append(series[t:t + HORIZON])
    return np.asarray(X), np.asarray(Y)
