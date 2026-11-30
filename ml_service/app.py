"""ML service.

REST API (process `ml-api`):
    POST /predict            {city, history:[{ts, pm25}, ...]} -> 6-hour forecast
    GET  /forecast/{city}    latest stored forecast for a city
    GET  /model              active strategy + training metrics

Worker (process `ml-worker`, run with `python app.py worker`, scale with replicas):
    consumes reading.processed.*  on the shared queue 'ml.work'  (competing consumers)
    GET ingestion /readings        (REST, behind a circuit breaker)
    stores the forecast, publishes prediction.<city>
"""
import logging
import os
import sys
import threading
from datetime import datetime, timedelta

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import requests  # noqa: E402
from fastapi import FastAPI, HTTPException  # noqa: E402
from pydantic import BaseModel  # noqa: E402

from common.aqi import category, pm25_to_aqi  # noqa: E402
from common.cities import CITIES  # noqa: E402
from common.circuit_breaker import CircuitBreaker  # noqa: E402
from strategies import Forecaster  # noqa: E402

logging.basicConfig(level=logging.INFO, format="%(asctime)s ml %(levelname)s %(message)s")
log = logging.getLogger("ml")

INGESTION_URL = os.getenv("INGESTION_URL", "http://localhost:8001")
forecaster = Forecaster()


# ---------- prediction store (owned by this service) ----------
class PredictionStore:
    def __init__(self, url: str):
        self._mem: dict[str, dict] = {}
        self._lock = threading.Lock()
        self.col = None
        if url != "memory":
            from pymongo import MongoClient

            self.col = MongoClient(url, serverSelectionTimeoutMS=5000)["aq_ml"]["predictions"]
            self.col.create_index([("city", 1), ("base_ts", 1)], unique=True)

    def save(self, doc: dict):
        if self.col is not None:
            self.col.update_one({"city": doc["city"], "base_ts": doc["base_ts"]}, {"$set": doc}, upsert=True)
        else:
            with self._lock:
                cur = self._mem.get(doc["city"])
                if cur is None or doc["base_ts"] >= cur["base_ts"]:
                    self._mem[doc["city"]] = doc

    def latest(self, city: str) -> dict | None:
        if self.col is not None:
            return self.col.find_one({"city": city}, {"_id": 0}, sort=[("base_ts", -1)])
        with self._lock:
            return self._mem.get(city)


store = PredictionStore(os.getenv("MONGO_URL", "memory"))


def build_forecast(city: str, history: list[dict]) -> dict:
    history = sorted(history, key=lambda r: r["ts"])
    values = [float(r["pm25"]) for r in history]
    last_ts = datetime.fromisoformat(history[-1]["ts"].replace("Z", "+00:00"))
    model_name, out = forecaster.forecast(values, (last_ts.hour + 1) % 24)
    points = []
    for i, (m, lo, hi) in enumerate(zip(out["mean"], out["low"], out["high"]), start=1):
        aqi = pm25_to_aqi(m)
        points.append({
            "ts": (last_ts + timedelta(hours=i)).isoformat().replace("+00:00", "Z"),
            "pm25": m, "pm25_low": lo, "pm25_high": hi,
            "aqi": aqi, "aqi_low": pm25_to_aqi(lo), "aqi_high": pm25_to_aqi(hi),
            "category": category(aqi)["name"],
        })
    return {"city": city, "model": model_name, "base_ts": history[-1]["ts"], "forecast": points}


# ---------- REST API ----------
app = FastAPI(title="ML Service")


class Point(BaseModel):
    ts: str
    pm25: float


class PredictRequest(BaseModel):
    city: str
    history: list[Point]


@app.get("/health")
def health():
    return {"status": "ok", "model": forecaster.primary.name}


@app.get("/model")
def model_info():
    return {"strategy": forecaster.primary.name, "metrics": getattr(forecaster.primary, "metrics", {})}


@app.post("/predict")
def predict(req: PredictRequest):
    if not req.history:
        raise HTTPException(422, "history is empty")
    return build_forecast(req.city, [p.model_dump() for p in req.history])


@app.get("/forecast/{city}")
def latest_forecast(city: str):
    if city not in CITIES:
        raise HTTPException(404, f"unknown city {city}")
    doc = store.latest(city)
    if not doc:
        raise HTTPException(404, "no forecast yet")
    return doc


# ---------- worker ----------
ingestion_breaker = CircuitBreaker("ingestion", failure_threshold=3, reset_timeout=15)


def fetch_history(city: str) -> list[dict]:
    def _get():
        r = requests.get(f"{INGESTION_URL}/readings", params={"city": city, "limit": 48}, timeout=5)
        r.raise_for_status()
        return r.json()["readings"]

    return ingestion_breaker.call(_get)


def run_worker():
    from common.broker import Publisher, consume_forever

    pub = Publisher()

    def handle(event: dict):
        city = event["city"]
        history = fetch_history(city)
        if not history:
            return
        doc = build_forecast(city, history)
        store.save(doc)
        pub.publish(f"prediction.{city}", doc)

    consume_forever("ml.work", ["reading.processed.*"], handle, prefetch=5)


@app.on_event("startup")
def startup():
    if os.getenv("RUN_WORKER", "0") == "1":
        threading.Thread(target=run_worker, daemon=True, name="worker").start()


if __name__ == "__main__" and len(sys.argv) > 1 and sys.argv[1] == "worker":
    run_worker()
