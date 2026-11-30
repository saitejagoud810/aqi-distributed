"""API Gateway + WebSocket push + static front-end.

REST (JWT-protected when AUTH_ENABLED=1):
    POST /api/login                 -> {token}
    GET  /api/config                -> cities, auth flag
    GET  /api/history/{city}        -> ingestion /readings
    GET  /api/averages              -> ingestion /averages
    GET  /api/forecast/{city}       -> ml /forecast/{city}
    GET  /api/status                -> circuit breakers, bulkheads, clients
WebSocket:
    /ws?token=...                   -> live 'reading' and 'prediction' events

Failure handling: each downstream has its own Circuit Breaker and its own Bulkhead
(a bounded semaphore), so a slow ML service cannot use up capacity for ingestion calls.
"""
import asyncio
import hmac
import logging
import os
import sys
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import httpx  # noqa: E402
import jwt  # noqa: E402
from fastapi import Depends, FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect  # noqa: E402
from fastapi.responses import JSONResponse  # noqa: E402
from fastapi.staticfiles import StaticFiles  # noqa: E402
from pydantic import BaseModel  # noqa: E402

from common.cities import CITIES  # noqa: E402
from common.circuit_breaker import CircuitBreaker, CircuitOpenError  # noqa: E402

logging.basicConfig(level=logging.INFO, format="%(asctime)s gateway %(levelname)s %(message)s")
log = logging.getLogger("gateway")

INGESTION_URL = os.getenv("INGESTION_URL", "http://localhost:8001")
ML_URL = os.getenv("ML_URL", "http://localhost:8002")
AUTH_ENABLED = os.getenv("AUTH_ENABLED", "1") == "1"
JWT_SECRET = os.getenv("JWT_SECRET", "dev-only-secret-change-me-in-dot-env-file")
DEMO_USER = os.getenv("DEMO_USER", "demo")
DEMO_PASSWORD = os.getenv("DEMO_PASSWORD", "aqi-demo-2026")
FRONTEND_DIR = os.getenv("FRONTEND_DIR", os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "frontend"))


# ---------------- Bulkhead ----------------
class BulkheadFullError(RuntimeError):
    pass


class Bulkhead:
    def __init__(self, name: str, max_concurrent: int, max_wait: float = 0.5):
        self.name, self.max_concurrent, self.max_wait = name, max_concurrent, max_wait
        self._sem = asyncio.Semaphore(max_concurrent)
        self.in_use = 0

    async def run(self, coro_fn):
        try:
            await asyncio.wait_for(self._sem.acquire(), timeout=self.max_wait)
        except asyncio.TimeoutError:
            raise BulkheadFullError(f"bulkhead '{self.name}' is full")
        self.in_use += 1
        try:
            return await coro_fn()
        finally:
            self.in_use -= 1
            self._sem.release()

    def snapshot(self):
        return {"name": self.name, "in_use": self.in_use, "max": self.max_concurrent}


class Downstream:
    """One remote service = one HTTP client + one circuit breaker + one bulkhead."""

    def __init__(self, name: str, base_url: str, max_concurrent: int, transport=None):
        self.name = name
        self.client = httpx.AsyncClient(base_url=base_url, timeout=4.0, transport=transport)
        self.breaker = CircuitBreaker(name, failure_threshold=3, reset_timeout=15)
        self.bulkhead = Bulkhead(name, max_concurrent)

    async def get(self, path: str, **params):
        async def _call():
            r = await self.client.get(path, params=params)
            if r.status_code == 404:
                return None  # a normal "not found" should not trip the breaker
            r.raise_for_status()
            return r.json()

        return await self.bulkhead.run(lambda: self.breaker.acall(_call))


ingestion = Downstream("ingestion", INGESTION_URL, max_concurrent=20)
ml = Downstream("ml", ML_URL, max_concurrent=8)


# ---------------- Security (JWT) ----------------
def issue_token(username: str) -> str:
    return jwt.encode({"sub": username, "exp": int(time.time()) + 8 * 3600}, JWT_SECRET, algorithm="HS256")


def verify_token(token: str | None) -> str:
    if not AUTH_ENABLED:
        return "anonymous"
    if not token:
        raise HTTPException(401, "missing token")
    try:
        return jwt.decode(token, JWT_SECRET, algorithms=["HS256"])["sub"]
    except jwt.PyJWTError:
        raise HTTPException(401, "invalid or expired token")


def require_user(request: Request) -> str:
    auth = request.headers.get("authorization", "")
    return verify_token(auth[7:] if auth.lower().startswith("bearer ") else None)


# ---------------- WebSocket hub (Observer) ----------------
class Hub:
    def __init__(self):
        self.clients: set[WebSocket] = set()

    async def broadcast(self, message: dict):
        dead = []
        for ws in list(self.clients):
            try:
                await ws.send_json(message)
            except Exception:  # noqa: BLE001
                dead.append(ws)
        for ws in dead:
            self.clients.discard(ws)


hub = Hub()
app = FastAPI(title="AQI Gateway")


@app.exception_handler(CircuitOpenError)
async def _circuit_open(_req, exc):
    return JSONResponse({"error": "circuit_open", "detail": str(exc)}, status_code=503)


@app.exception_handler(BulkheadFullError)
async def _bulkhead_full(_req, exc):
    return JSONResponse({"error": "bulkhead_full", "detail": str(exc)}, status_code=503)


@app.exception_handler(httpx.HTTPError)
async def _downstream_error(_req, exc):
    return JSONResponse({"error": "downstream_error", "detail": str(exc)}, status_code=502)


def _start_broker_listener(loop: asyncio.AbstractEventLoop):
    from common.broker import consume_forever

    def handle(event: dict):
        kind = "prediction" if "forecast" in event else "reading"
        asyncio.run_coroutine_threadsafe(hub.broadcast({"type": kind, "data": event}), loop)

    # exclusive queue: every gateway replica receives every event (fan-out)
    consume_forever("", ["reading.processed.*", "prediction.*"], handle, exclusive=True, prefetch=50)


@app.on_event("startup")
async def startup():
    log.info("Dashboard ready: open http://localhost:8000 in your browser (user: %s)", DEMO_USER if AUTH_ENABLED else "no login")
    if os.getenv("RUN_BROKER_LISTENER", "1") == "1":
        loop = asyncio.get_running_loop()
        threading.Thread(target=_start_broker_listener, args=(loop,), daemon=True).start()


class LoginRequest(BaseModel):
    username: str
    password: str


@app.post("/api/login")
def login(body: LoginRequest):
    ok_user = hmac.compare_digest(body.username, DEMO_USER)
    ok_pass = hmac.compare_digest(body.password, DEMO_PASSWORD)
    if not (ok_user and ok_pass):
        raise HTTPException(401, "wrong username or password")
    return {"token": issue_token(body.username)}


@app.get("/api/config")
def config():
    return {"auth_enabled": AUTH_ENABLED, "cities": CITIES}


@app.get("/api/history/{city}")
async def history(city: str, limit: int = 48, _user: str = Depends(require_user)):
    if city not in CITIES:
        raise HTTPException(404, "unknown city")
    return await ingestion.get("/readings", city=city, limit=limit)


@app.get("/api/averages")
async def averages(hours: int = 24, _user: str = Depends(require_user)):
    return await ingestion.get("/averages", hours=hours)


@app.get("/api/forecast/{city}")
async def forecast(city: str, _user: str = Depends(require_user)):
    if city not in CITIES:
        raise HTTPException(404, "unknown city")
    doc = await ml.get(f"/forecast/{city}")
    if doc is None:
        raise HTTPException(404, "no forecast yet")
    return doc


@app.get("/api/status")
async def status(_user: str = Depends(require_user)):
    model = None
    try:
        model = await ml.get("/model")
    except Exception:  # noqa: BLE001
        pass
    return {
        "breakers": [ingestion.breaker.snapshot(), ml.breaker.snapshot()],
        "bulkheads": [ingestion.bulkhead.snapshot(), ml.bulkhead.snapshot()],
        "ws_clients": len(hub.clients),
        "model": model,
    }


@app.websocket("/ws")
async def ws_endpoint(ws: WebSocket):
    try:
        verify_token(ws.query_params.get("token"))
    except HTTPException:
        await ws.close(code=4401)
        return
    await ws.accept()
    hub.clients.add(ws)
    try:
        while True:
            await ws.receive_text()  # keepalive pings from the browser
    except WebSocketDisconnect:
        pass
    finally:
        hub.clients.discard(ws)


if os.path.isdir(FRONTEND_DIR):
    app.mount("/", StaticFiles(directory=FRONTEND_DIR, html=True), name="frontend")
