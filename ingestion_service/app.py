"""Ingestion service.

Consumes  reading.raw.*        (queue 'ingestion.raw', competing consumers)
Validates, computes EPA AQI, stores in MongoDB (idempotent upsert)
Publishes reading.processed.<city>
REST:     GET /readings?city=&limit=   GET /averages?hours=   GET /health
"""
import logging
import os
import sys
import threading

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from fastapi import FastAPI, HTTPException, Query  # noqa: E402

from common.aqi import category, pm25_to_aqi  # noqa: E402
from common.cities import CITIES  # noqa: E402
from repository import make_repository  # noqa: E402

logging.basicConfig(level=logging.INFO, format="%(asctime)s ingestion %(levelname)s %(message)s")
log = logging.getLogger("ingestion")

repo = make_repository(os.getenv("MONGO_URL", "memory"))
app = FastAPI(title="Ingestion Service")


def process(event: dict, publish=None) -> dict | None:
    """Validate + enrich + store one raw reading. Returns the stored doc, or None if duplicate/invalid."""
    city = event.get("city")
    pm25 = event.get("pm25")
    if city not in CITIES or not isinstance(pm25, (int, float)) or not (0 <= pm25 < 1000) or not event.get("ts"):
        log.warning("rejected invalid reading: %s", event)
        return None
    aqi = pm25_to_aqi(float(pm25))
    doc = {
        "sensor_id": event["sensor_id"],
        "city": city,
        "ts": event["ts"],
        "pm25": round(float(pm25), 1),
        "aqi": aqi,
        "category": category(aqi)["name"],
        "weather": event.get("weather") or {},
        "source": event.get("source", "unknown"),
    }
    if not repo.insert_if_new(doc):
        return None
    if publish:
        publish(f"reading.processed.{city}", doc)
    return doc


def _start_consumer():
    from common.broker import Publisher, consume_forever

    pub = Publisher()  # owned by the consumer thread only
    consume_forever("ingestion.raw", ["reading.raw.*"], lambda e: process(e, pub.publish), prefetch=20)


@app.on_event("startup")
def startup():
    if os.getenv("RUN_CONSUMER", "1") == "1":
        threading.Thread(target=_start_consumer, daemon=True, name="consumer").start()


@app.get("/health")
def health():
    return {"status": "ok", "cities": repo.cities()}


@app.get("/readings")
def readings(city: str, limit: int = Query(48, ge=1, le=1000)):
    if city not in CITIES:
        raise HTTPException(404, f"unknown city {city}")
    return {"city": city, "readings": repo.recent(city, limit)}


@app.get("/averages")
def averages(hours: int = Query(24, ge=1, le=720)):
    return {"averages": repo.averages(hours)}
