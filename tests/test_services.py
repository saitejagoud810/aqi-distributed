"""Unit/integration tests that run without RabbitMQ or MongoDB.

    pip install -r requirements-dev.txt
    pytest -q
"""
import importlib
import os
import sys

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
os.environ.update(MONGO_URL="memory", RUN_CONSUMER="0", RUN_WORKER="0", RUN_BROKER_LISTENER="0")

from common.aqi import category, pm25_to_aqi  # noqa: E402
from common.circuit_breaker import CircuitBreaker, CircuitOpenError  # noqa: E402


def load(service_dir, module):
    """Import a service module with its own folder on sys.path (services share file names)."""
    path = os.path.join(ROOT, service_dir)
    sys.path.insert(0, path)
    for name in ("app", "repository", "strategies", "features", "sources"):
        sys.modules.pop(name, None)
    try:
        return importlib.import_module(module)
    finally:
        sys.path.remove(path)


# ---------- common ----------
@pytest.mark.parametrize("pm, aqi", [(0, 0), (9.0, 50), (9.1, 51), (35.4, 100), (35.5, 101), (55.4, 150), (100, 182), (400, 500)])
def test_aqi_breakpoints(pm, aqi):
    assert pm25_to_aqi(pm) == aqi


def test_category_names():
    assert category(40)["name"] == "Good"
    assert category(120)["name"] == "Unhealthy for Sensitive Groups"


def test_circuit_breaker_opens_and_recovers():
    now = [0.0]
    cb = CircuitBreaker("x", failure_threshold=2, reset_timeout=10, clock=lambda: now[0])

    def boom():
        raise IOError("down")

    for _ in range(2):
        with pytest.raises(IOError):
            cb.call(boom)
    assert cb.state == "OPEN"
    with pytest.raises(CircuitOpenError):
        cb.call(lambda: 1)
    now[0] = 11
    assert cb.state == "HALF_OPEN"
    assert cb.call(lambda: 42) == 42
    assert cb.state == "CLOSED"


def test_weather_code_mapping():
    sources = load("sensor_service", "sources")
    assert sources.weather_code_to_condition(0) == "sunny"
    assert sources.weather_code_to_condition(45) == "fog"
    assert sources.weather_code_to_condition(63) == "rain"
    assert sources.weather_code_to_condition(73) == "snow"
    assert sources.weather_code_to_condition(95) == "storm"


# ---------- ingestion ----------
def test_ingestion_is_idempotent_and_serves_rest():
    from fastapi.testclient import TestClient

    app = load("ingestion_service", "app")
    published = []
    ev = {"sensor_id": "sensor-chicago", "city": "chicago", "ts": "2026-09-28T10:00:00Z", "pm25": 12.0, "weather": {"condition": "rain"}}
    assert app.process(ev, lambda k, d: published.append(k))["aqi"] == 56
    assert app.process(ev, lambda k, d: published.append(k)) is None  # duplicate
    assert app.process({**ev, "pm25": -3}) is None  # invalid
    assert published == ["reading.processed.chicago"]

    client = TestClient(app.app)
    rows = client.get("/readings", params={"city": "chicago"}).json()["readings"]
    assert len(rows) == 1 and rows[0]["category"] == "Moderate"
    assert client.get("/averages").json()["averages"]["chicago"]["avg_aqi"] == 56
    assert client.get("/readings", params={"city": "paris"}).status_code == 404


# ---------- ML ----------
def test_forecast_strategies():
    strategies = load("ml_service", "strategies")
    history = [10 + (i % 5) for i in range(30)]
    for s in (strategies.PersistenceStrategy(), strategies.MovingAverageStrategy()):
        out = s.predict(history, 3)
        assert len(out["mean"]) == 6
    f = strategies.Forecaster(strategies.build_strategy("random_forest"))
    name, out = f.forecast(history, 3)
    assert name in ("random_forest", "persistence")
    assert all(lo <= m <= hi for lo, m, hi in zip(out["low"], out["mean"], out["high"]))
    # too little history -> baseline
    assert f.forecast(history[:5], 3)[0] == "persistence"


def test_ml_predict_endpoint():
    from fastapi.testclient import TestClient

    app = load("ml_service", "app")
    client = TestClient(app.app)
    hist = [{"ts": f"2026-09-27T{h:02d}:00:00Z", "pm25": 20 + h % 4} for h in range(24)]
    body = client.post("/predict", json={"city": "carbondale", "history": hist}).json()
    assert len(body["forecast"]) == 6
    assert body["forecast"][0]["ts"] == "2026-09-28T00:00:00Z"


# ---------- gateway ----------
@pytest.fixture()
def gateway():
    import httpx

    gw = load("gateway", "app")
    calls = {"n": 0}

    def handler(request):
        calls["n"] += 1
        if request.url.path == "/readings":
            return httpx.Response(200, json={"city": "chicago", "readings": []})
        return httpx.Response(500)

    gw.ingestion.client = httpx.AsyncClient(base_url="http://ingestion", transport=httpx.MockTransport(handler))
    gw.ml.client = httpx.AsyncClient(base_url="http://ml", transport=httpx.MockTransport(handler))
    return gw, calls


def test_gateway_requires_jwt(gateway):
    from fastapi.testclient import TestClient

    gw, _ = gateway
    c = TestClient(gw.app)
    assert c.get("/api/history/chicago").status_code == 401
    assert c.post("/api/login", json={"username": "demo", "password": "nope"}).status_code == 401
    token = c.post("/api/login", json={"username": "demo", "password": "aqi-demo-2026"}).json()["token"]
    r = c.get("/api/history/chicago", headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 200


def test_gateway_circuit_breaker_fails_fast(gateway):
    from fastapi.testclient import TestClient

    gw, calls = gateway
    c = TestClient(gw.app)
    token = c.post("/api/login", json={"username": "demo", "password": "aqi-demo-2026"}).json()["token"]
    h = {"Authorization": f"Bearer {token}"}
    codes = [c.get("/api/forecast/chicago", headers=h).status_code for _ in range(5)]
    assert codes[:3] == [502, 502, 502]      # real failures reach the ML service
    assert codes[3:] == [503, 503]           # then the breaker opens and fails fast
    assert calls["n"] == 3                   # no extra load on the broken service


def test_openaq_history_requests_recent_window_and_picks_active_station():
    sources = load("sensor_service", "sources")
    a = sources.OpenAQAdapter("key")
    calls = []

    def fake_get(path, **params):
        calls.append((path, params))
        if path == "/locations":
            return {"results": [
                {"id": 1, "datetimeLast": {"utc": "2023-01-01T00:00:00Z"}, "sensors": [{"id": 11, "parameter": {"name": "pm25"}}]},
                {"id": 2, "datetimeLast": {"utc": "2026-11-30T20:00:00Z"}, "sensors": [{"id": 22, "parameter": {"name": "pm25"}}]},
            ]}
        return {"results": [
            {"value": 9.0, "period": {"datetimeTo": {"utc": "2026-11-30T20:00:00Z"}}},
            {"value": 8.0, "period": {"datetimeTo": {"utc": "2026-11-30T19:00:00Z"}}},
        ]}

    a._get = fake_get
    rows = a.history("chicago", 48)
    path, params = calls[-1]
    assert path == "/sensors/22/hours"                    # the station that reported most recently
    assert "datetime_from" in params and "datetime_to" in params
    assert [r["ts"] for r in rows] == ["2026-11-30T19:00:00Z", "2026-11-30T20:00:00Z"]


def test_open_meteo_air_quality_keeps_only_past_hours(monkeypatch):
    from datetime import datetime, timedelta, timezone

    sources = load("sensor_service", "sources")
    now = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    times = [(now + timedelta(hours=h)).strftime("%Y-%m-%dT%H:%M") for h in (-2, -1, 0, 1, 2)]

    class Resp:
        def raise_for_status(self): pass
        def json(self): return {"hourly": {"time": times, "pm2_5": [5.0, None, 7.5, 9.0, 9.5]}}

    monkeypatch.setattr(sources.requests, "get", lambda *a, **k: Resp())
    a = sources.OpenMeteoAirQualityAdapter()
    assert a.latest("chicago") == {"pm25": 7.5, "ts": times[2] + ":00Z"}   # current hour, not the forecast
    assert [r["pm25"] for r in a.history("chicago", 48)] == [5.0, 7.5]     # null hour skipped
