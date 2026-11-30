"""Train the PM2.5 forecaster.

    python train.py                 # simulated history (no API key needed)
    python train.py --openaq        # real hourly history from OpenAQ v3 (needs OPENAQ_API_KEY)

Saves models/model.joblib with test metrics vs. the persistence baseline.
"""
import argparse
import json
import os
import sys
from datetime import datetime

import joblib
import numpy as np
from sklearn.ensemble import RandomForestRegressor
from sklearn.metrics import mean_absolute_error

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from common.cities import CITIES  # noqa: E402
from common.simulator import CitySimulator  # noqa: E402
from features import HORIZON, WINDOW, make_dataset  # noqa: E402


def simulated_series(city: str, hours: int, seed: int):
    sim = CitySimulator(city, seed=seed)
    series, hrs = [], []
    for t in range(hours):
        h = t % 24
        series.append(sim.step(h)["pm25"])
        hrs.append(h)
    return series, hrs


def openaq_series(city: str, hours: int):
    sys.path.insert(0, os.path.join(ROOT, "sensor_service"))
    from sources import OpenAQAdapter

    rows = OpenAQAdapter(os.environ["OPENAQ_API_KEY"]).history(city, hours)
    series = [r["pm25"] for r in rows]
    hrs = [datetime.fromisoformat(r["ts"].replace("Z", "+00:00")).hour for r in rows]
    return series, hrs


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--openaq", action="store_true")
    ap.add_argument("--hours", type=int, default=24 * 150)
    ap.add_argument("--out", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "models", "model.joblib"))
    args = ap.parse_args()

    X_tr, Y_tr, X_te, Y_te = [], [], [], []
    for i, city in enumerate(CITIES):
        series, hrs = openaq_series(city, args.hours) if args.openaq else simulated_series(city, args.hours, seed=100 + i)
        X, Y = make_dataset(series, hrs)
        split = int(len(X) * 0.8)  # time-ordered split: no future leakage
        X_tr.append(X[:split]); Y_tr.append(Y[:split])
        X_te.append(X[split:]); Y_te.append(Y[split:])
        print(f"{city}: {len(X)} samples")

    X_tr, Y_tr, X_te, Y_te = map(np.concatenate, (X_tr, Y_tr, X_te, Y_te))
    model = RandomForestRegressor(n_estimators=120, max_depth=14, min_samples_leaf=3, n_jobs=-1, random_state=42)
    model.fit(X_tr, Y_tr)

    pred = model.predict(X_te)
    persistence = np.repeat(X_te[:, [0]], HORIZON, axis=1)  # feature 0 = lag-1
    metrics = {
        "trained_at": datetime.utcnow().isoformat() + "Z",
        "data": "openaq" if args.openaq else "simulated",
        "train_samples": int(len(X_tr)),
        "test_samples": int(len(X_te)),
        "window_hours": WINDOW,
        "horizon_hours": HORIZON,
        "mae_model_by_hour": [round(mean_absolute_error(Y_te[:, h], pred[:, h]), 2) for h in range(HORIZON)],
        "mae_persistence_by_hour": [round(mean_absolute_error(Y_te[:, h], persistence[:, h]), 2) for h in range(HORIZON)],
    }
    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    joblib.dump({"model": model, "metrics": metrics}, args.out, compress=3)
    print(json.dumps(metrics, indent=2))


if __name__ == "__main__":
    main()
