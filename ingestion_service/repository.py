"""Repository pattern: the service talks to ReadingRepository, not to MongoDB directly.

MongoReadingRepository  - production (docker-compose)
MemoryReadingRepository - tests / running without Mongo (MONGO_URL=memory)
"""
import threading
from abc import ABC, abstractmethod
from datetime import datetime, timedelta


def _parse(ts: str) -> datetime:
    return datetime.fromisoformat(ts.replace("Z", "+00:00"))


class ReadingRepository(ABC):
    @abstractmethod
    def insert_if_new(self, doc: dict) -> bool:
        """Idempotent insert keyed on (sensor_id, ts). Returns True if the doc was new."""

    @abstractmethod
    def recent(self, city: str, limit: int) -> list[dict]:
        """Newest `limit` readings for a city, returned oldest -> newest."""

    @abstractmethod
    def cities(self) -> list[str]: ...

    def averages(self, hours: int) -> dict:
        out = {}
        for city in self.cities():
            rows = self.recent(city, 1000)
            if not rows:
                continue
            cutoff = _parse(rows[-1]["ts"]) - timedelta(hours=hours)
            window = [r for r in rows if _parse(r["ts"]) > cutoff]
            out[city] = {
                "hours": hours,
                "count": len(window),
                "avg_pm25": round(sum(r["pm25"] for r in window) / len(window), 1),
                "avg_aqi": round(sum(r["aqi"] for r in window) / len(window)),
                "max_aqi": max(r["aqi"] for r in window),
            }
        return out


class MemoryReadingRepository(ReadingRepository):
    def __init__(self):
        self._rows: dict[tuple, dict] = {}
        self._lock = threading.Lock()  # explicit lock: consumer thread + API threads

    def insert_if_new(self, doc):
        key = (doc["sensor_id"], doc["ts"])
        with self._lock:
            if key in self._rows:
                return False
            self._rows[key] = dict(doc)
            return True

    def recent(self, city, limit):
        with self._lock:
            rows = sorted((r for r in self._rows.values() if r["city"] == city), key=lambda r: r["ts"])
        return [dict(r) for r in rows[-limit:]]

    def cities(self):
        with self._lock:
            return sorted({r["city"] for r in self._rows.values()})


class MongoReadingRepository(ReadingRepository):
    def __init__(self, url: str, db: str = "aq_ingestion"):
        from pymongo import ASCENDING, DESCENDING, MongoClient

        self._desc = DESCENDING
        self.col = MongoClient(url, serverSelectionTimeoutMS=5000)[db]["readings"]
        # Unique index gives idempotency: redelivered messages cannot create duplicates.
        self.col.create_index([("sensor_id", ASCENDING), ("ts", ASCENDING)], unique=True)
        self.col.create_index([("city", ASCENDING), ("ts", DESCENDING)])

    def insert_if_new(self, doc):
        res = self.col.update_one(
            {"sensor_id": doc["sensor_id"], "ts": doc["ts"]},
            {"$setOnInsert": doc},
            upsert=True,
        )
        return res.upserted_id is not None

    def recent(self, city, limit):
        rows = list(self.col.find({"city": city}, {"_id": 0}).sort("ts", self._desc).limit(limit))
        return rows[::-1]

    def cities(self):
        return sorted(self.col.distinct("city"))


def make_repository(url: str) -> ReadingRepository:
    return MemoryReadingRepository() if url == "memory" else MongoReadingRepository(url)
