"""Data sources for the sensor service.

Design pattern: ADAPTER. OpenAQ and Open-Meteo return very different JSON; each adapter
converts its API's response into the one internal shape the rest of the system uses:
    {"pm25": float, "ts": ISO-8601 str}      (air quality)
    {"condition", "temp_c", "humidity", "wind_kmh", "is_day"}   (weather)
"""
from abc import ABC, abstractmethod
from datetime import datetime, timedelta, timezone

import requests

from common.cities import CITIES

PM25_PARAMETER_ID = 2  # OpenAQ parameter id for pm25


class AirQualitySource(ABC):
    @abstractmethod
    def latest(self, city: str) -> dict | None: ...

    def history(self, city: str, hours: int) -> list[dict]:
        return []


class WeatherSource(ABC):
    @abstractmethod
    def current(self, city: str) -> dict: ...


class OpenAQAdapter(AirQualitySource):
    BASE = "https://api.openaq.org/v3"

    def __init__(self, api_key: str, radius_m: int = 25000, timeout: float = 10):
        self.session = requests.Session()
        self.session.headers.update({"X-API-Key": api_key, "Accept": "application/json"})
        self.radius_m = radius_m
        self.timeout = timeout
        self._sensor_cache: dict[str, tuple[int, int]] = {}  # city -> (location_id, sensor_id)

    def _get(self, path: str, **params) -> dict:
        r = self.session.get(f"{self.BASE}{path}", params=params, timeout=self.timeout)
        r.raise_for_status()
        return r.json()

    def _pm25_sensor(self, city: str) -> tuple[int, int]:
        if city not in self._sensor_cache:
            c = CITIES[city]
            data = self._get(
                "/locations",
                coordinates=f"{c['lat']},{c['lon']}",
                radius=self.radius_m,
                parameters_id=PM25_PARAMETER_ID,
                limit=25,
            )
            # Pick the PM2.5 sensor whose station reported most recently,
            # so we don't lock onto an offline station.
            best = None
            for loc in data.get("results", []):
                last = (loc.get("datetimeLast") or {}).get("utc") or ""
                for sensor in loc.get("sensors", []):
                    if sensor.get("parameter", {}).get("name") == "pm25" and (best is None or last > best[0]):
                        best = (last, loc["id"], sensor["id"])
            if best is None:
                raise LookupError(f"no PM2.5 sensor within {self.radius_m} m of {city}")
            self._sensor_cache[city] = (best[1], best[2])
        return self._sensor_cache[city]

    def latest(self, city: str) -> dict | None:
        location_id, sensor_id = self._pm25_sensor(city)
        data = self._get(f"/locations/{location_id}/latest")
        for row in data.get("results", []):
            if row.get("sensorsId") == sensor_id and row.get("value") is not None:
                return {"pm25": float(row["value"]), "ts": row["datetime"]["utc"]}
        return None

    def history(self, city: str, hours: int) -> list[dict]:
        _, sensor_id = self._pm25_sensor(city)
        now = datetime.now(timezone.utc).replace(microsecond=0)
        # Ask for the most recent window explicitly; without datetime_from the API
        # does not promise recent hours.
        data = self._get(
            f"/sensors/{sensor_id}/hours",
            datetime_from=(now - timedelta(hours=hours)).isoformat(),
            datetime_to=now.isoformat(),
            limit=min(hours + 24, 1000),
        )
        rows = []
        for row in data.get("results", []):
            ts = row.get("period", {}).get("datetimeTo", {}).get("utc")
            if ts and row.get("value") is not None and row["value"] >= 0:
                rows.append({"pm25": float(row["value"]), "ts": ts})
        rows.sort(key=lambda r: r["ts"])
        return rows[-hours:]


def weather_code_to_condition(code: int) -> str:
    """WMO weather code -> one of the five dashboard scenes."""
    if code in (45, 48):
        return "fog"
    if 95 <= code <= 99:
        return "storm"
    if 71 <= code <= 77 or code in (85, 86):
        return "snow"
    if 51 <= code <= 67 or 80 <= code <= 82:
        return "rain"
    return "sunny"


class OpenMeteoAirQualityAdapter(AirQualitySource):
    """Real hourly PM2.5 with no API key (Open-Meteo, based on the CAMS global model, ~45 km grid)."""

    URL = "https://air-quality-api.open-meteo.com/v1/air-quality"

    def __init__(self, timeout: float = 10):
        self.timeout = timeout

    def _hours(self, city: str, past_days: int) -> list[dict]:
        c = CITIES[city]
        r = requests.get(
            self.URL,
            params={"latitude": c["lat"], "longitude": c["lon"], "hourly": "pm2_5",
                    "past_days": past_days, "forecast_days": 1, "timezone": "GMT"},
            timeout=self.timeout,
        )
        r.raise_for_status()
        hourly = r.json()["hourly"]
        now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M")
        rows = []
        for t, v in zip(hourly["time"], hourly["pm2_5"]):
            # the response also contains model forecast hours; keep only hours up to now
            if v is not None and v >= 0 and t <= now:
                rows.append({"pm25": float(v), "ts": t + ":00Z"})
        return rows

    def latest(self, city: str) -> dict | None:
        rows = self._hours(city, past_days=1)
        return rows[-1] if rows else None

    def history(self, city: str, hours: int) -> list[dict]:
        return self._hours(city, past_days=min(92, hours // 24 + 1))[-hours:]


class OpenMeteoAdapter(WeatherSource):
    """Open-Meteo is free and needs no API key."""

    URL = "https://api.open-meteo.com/v1/forecast"

    def __init__(self, timeout: float = 10):
        self.timeout = timeout

    def current(self, city: str) -> dict:
        c = CITIES[city]
        r = requests.get(
            self.URL,
            params={
                "latitude": c["lat"],
                "longitude": c["lon"],
                "current": "temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code,is_day",
            },
            timeout=self.timeout,
        )
        r.raise_for_status()
        cur = r.json()["current"]
        return {
            "condition": weather_code_to_condition(int(cur["weather_code"])),
            "temp_c": cur["temperature_2m"],
            "humidity": cur["relative_humidity_2m"],
            "wind_kmh": cur["wind_speed_10m"],
            "is_day": bool(cur["is_day"]),
        }


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
