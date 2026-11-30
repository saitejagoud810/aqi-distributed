"""Sensor service: turns real air-quality + weather data (or the simulator) into reading events.

Run several replicas with different SENSOR_CITIES to act as distributed field sensors.

SENSOR_MODE=live (default)  : real hourly PM2.5 on the real clock. Uses OpenAQ v3 if
                              OPENAQ_API_KEY is set, otherwise Open-Meteo (no key needed).
                              Weather always comes from Open-Meteo. Falls back to the
                              simulator while the data source's circuit breaker is open.
SENSOR_MODE=simulated       : 1 tick = 1 simulated hour, every SIM_TICK_SECONDS (fast demo).
"""
import logging
import os
import sys
import time
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from common.broker import Publisher  # noqa: E402
from common.cities import CITIES, sensor_id  # noqa: E402
from common.circuit_breaker import CircuitBreaker, CircuitOpenError  # noqa: E402
from common.simulator import CitySimulator  # noqa: E402
from sources import OpenAQAdapter, OpenMeteoAdapter, OpenMeteoAirQualityAdapter  # noqa: E402

logging.basicConfig(level=logging.INFO, format="%(asctime)s sensor %(levelname)s %(message)s")
log = logging.getLogger("sensor")

MODE = os.getenv("SENSOR_MODE", "live")
CITY_LIST = [c.strip() for c in os.getenv("SENSOR_CITIES", ",".join(CITIES)).split(",") if c.strip()]
SIM_TICK_SECONDS = float(os.getenv("SIM_TICK_SECONDS", "4"))
LIVE_POLL_SECONDS = float(os.getenv("LIVE_POLL_SECONDS", os.getenv("OPENAQ_POLL_SECONDS", "300")))
BACKFILL_HOURS = int(os.getenv("BACKFILL_HOURS", "48"))


def iso(dt: datetime) -> str:
    return dt.replace(microsecond=0).isoformat().replace("+00:00", "Z")


def make_event(city: str, ts: str, pm25: float, weather: dict, source: str) -> dict:
    return {
        "sensor_id": sensor_id(city),
        "city": city,
        "ts": ts,
        "pm25": pm25,
        "weather": weather,
        "source": source,
    }


def run_simulated(pub: Publisher):
    sims = {c: CitySimulator(c) for c in CITY_LIST}
    clock = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0) - timedelta(hours=BACKFILL_HOURS)

    def tick():
        nonlocal clock
        clock += timedelta(hours=1)
        for city, sim in sims.items():
            s = sim.step(clock.hour)
            pub.publish(f"reading.raw.{city}", make_event(city, iso(clock), s["pm25"], s["weather"], "simulated"))

    log.info("backfilling %d simulated hours for %s", BACKFILL_HOURS, CITY_LIST)
    for _ in range(BACKFILL_HOURS):
        tick()
    while True:
        time.sleep(SIM_TICK_SECONDS)
        tick()
        log.info("tick %s", iso(clock))


def run_live(pub: Publisher):
    key = os.getenv("OPENAQ_API_KEY", "")
    if key:
        aq, src = OpenAQAdapter(key), "openaq"
    else:
        aq, src = OpenMeteoAirQualityAdapter(), "open-meteo"
    log.info("live mode: PM2.5 from %s", src)
    wx = OpenMeteoAdapter()
    aq_breaker = CircuitBreaker(src, failure_threshold=3, reset_timeout=120)
    wx_breaker = CircuitBreaker("open-meteo", failure_threshold=3, reset_timeout=120)
    sims = {c: CitySimulator(c) for c in CITY_LIST}

    for city in CITY_LIST:
        try:
            rows = aq_breaker.call(aq.history, city, BACKFILL_HOURS)
            for r in rows:
                pub.publish(f"reading.raw.{city}", make_event(city, r["ts"], r["pm25"], {}, src))
            log.info("backfilled %d real hours for %s from %s", len(rows), city, src)
        except Exception as e:  # noqa: BLE001
            log.warning("backfill failed for %s: %s", city, e)

    while True:
        for city in CITY_LIST:
            try:
                weather = wx_breaker.call(wx.current, city)
            except Exception as e:  # noqa: BLE001
                log.warning("weather unavailable for %s: %s", city, e)
                weather = {}
            try:
                latest = aq_breaker.call(aq.latest, city)
                if latest:
                    pub.publish(f"reading.raw.{city}", make_event(city, latest["ts"], latest["pm25"], weather, src))
                continue
            except CircuitOpenError:
                log.warning("%s circuit OPEN - using simulator for %s", src, city)
            except Exception as e:  # noqa: BLE001
                log.warning("%s call failed for %s: %s", src, city, e)
                continue
            now = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
            s = sims[city].step(now.hour)
            pub.publish(f"reading.raw.{city}", make_event(city, iso(now), s["pm25"], weather or s["weather"], "simulated-fallback"))
        # sleep in small steps so the broker heartbeat keeps flowing
        end = time.time() + LIVE_POLL_SECONDS
        while time.time() < end:
            pub.process_events()
            time.sleep(5)


if __name__ == "__main__":
    unknown = [c for c in CITY_LIST if c not in CITIES]
    if unknown:
        raise SystemExit(f"unknown cities: {unknown}")
    publisher = Publisher()
    log.info("starting sensor mode=%s cities=%s", MODE, CITY_LIST)
    (run_simulated if MODE == "simulated" else run_live)(publisher)
