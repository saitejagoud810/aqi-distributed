# Distributed Air Quality Monitoring & Prediction

CS-412 / CS-520 Mini Term Project (SIUC). Sensors stream PM2.5 and weather readings for **Carbondale, St. Louis and Chicago** through RabbitMQ. An ML service forecasts the next 6 hours. An animated dashboard (a cozy living room whose window shows each city's weather) displays the live AQI.

![architecture](docs/architecture.svg)

## Team

| Member | Part |
|---|---|
| Sai Teja | Data pipeline: sensors, RabbitMQ, ingestion service, MongoDB, Docker Compose |
| Ajay Kumar | ML module: features, Random Forest model, forecast workers |
| Sravya Nyalapatla | API gateway, JWT login, circuit breaker and bulkhead, dashboard |

Instructor: Dr. Koushik Sinha · Southern Illinois University Carbondale · Fall 2026

## Run it

```bash
cp .env.example .env          # optional: add OPENAQ_API_KEY for real data
docker compose up --build
```

| URL | What |
|---|---|
| http://localhost:8000 | Dashboard. Login: `demo` / `aqi-demo-2026` |
| http://localhost:15672 | RabbitMQ UI (guest / guest): watch queues and message rates |
| http://localhost:8001/docs | Ingestion REST API (Swagger) |
| http://localhost:8002/docs | ML REST API (Swagger) |

**Front-end only:** open `frontend/index.html` directly (or add `?demo=1`). When no gateway answers, the page switches to a browser demo that simulates the same data.

**Tests (no Docker needed):** `pip install -r requirements-dev.txt && python ml_service/train.py && pytest -q`

### Data modes
- `SENSOR_MODE=live` (default): **real hourly PM2.5 on the real clock, no sign-up needed.** Without a key it uses the free Open-Meteo air quality API (based on the CAMS global model, ~45 km grid). With `OPENAQ_API_KEY` set it uses OpenAQ v3 station data instead (free key: https://explore.openaq.org/register). Weather always comes from Open-Meteo. New readings and forecasts arrive about once an hour, because the sources are hourly. If the data source keeps failing, its circuit breaker opens and the sensor falls back to the simulator.
- `SENSOR_MODE=simulated`: 1 simulated hour every `SIM_TICK_SECONDS` (4 s), so the timeline moves visibly in a short demo. Timestamps run ahead of real time.
- The dashboard status (top right) always says which data you are seeing.
- Retrain on real OpenAQ history: `OPENAQ_API_KEY=... python ml_service/train.py --openaq`

## Components

| Service | Tech | Job |
|---|---|---|
| `sensor-south`, `sensor-north` | Python, pika | Two sensor nodes (distributed). They read OpenAQ/Open-Meteo through **adapters** and publish `reading.raw.<city>` |
| `rabbitmq` | RabbitMQ topic exchange `aq.events` | Message broker |
| `ingestion` | FastAPI, MongoDB | Validates readings, computes the EPA AQI, stores them (idempotent), publishes `reading.processed.<city>`. REST: `/readings`, `/averages` |
| `ml-worker` ×2 | scikit-learn | **Competing consumers** on queue `ml.work`. Fetches history over REST, forecasts, stores, publishes `prediction.<city>` |
| `ml-api` | FastAPI | `POST /predict`, `GET /forecast/{city}`, `GET /model` |
| `gateway` | FastAPI, JWT, WebSocket | Single entry point for the UI. Circuit breaker + bulkhead per downstream. Pushes live events over `/ws` |
| `frontend` | HTML/CSS/Canvas/SVG | Animated room, 5 weather scenes, timeline, averages, city cards, Run/Pause/Reset |
| `mongo` | MongoDB 7 | `aq_ingestion.readings`, `aq_ml.predictions` (each service owns its own data) |

### ML module
A multi-output **RandomForestRegressor** predicts PM2.5 for +1…+6 h from lags (1, 2, 3, 6, 12, 24 h), rolling means/std, the 3-hour trend and hour-of-day (sin/cos). The spread across trees gives a p10–p90 band, which the dashboard draws as the forecast band. It uses a time-ordered 80/20 split, and test MAE is printed at training time and served at `/model`. On simulated data it beats the persistence baseline at every horizon (e.g. +6 h: 5.7 vs 7.7 µg/m³).

## Requirement checklist (for the presentation)

| Requirement | Where |
|---|---|
| Front-end UI | `frontend/` |
| ≥ 2 back-end modules, one ML | sensor, ingestion, ML, gateway (`ml_service/`) |
| Database | MongoDB (`ingestion_service/repository.py`, `ml_service/app.py`) |
| Message system | RabbitMQ topic exchange (`common/broker.py`) |
| REST between modules | gateway → ingestion/ML, ML worker → ingestion `/readings` |
| **Architectural pattern** | **Microservices** + event-driven messaging; API Gateway |
| **Software design patterns** | **Adapter** (`sensor_service/sources.py`: OpenAQ/Open-Meteo → internal schema) · **Strategy + Factory** (`ml_service/strategies.py`: RandomForest / MovingAverage / Persistence, chosen by `MODEL_STRATEGY`) · **Observer** (pub/sub + WebSocket `Hub`) · **Repository** (`ingestion_service/repository.py`) |
| **Communication patterns** | Asynchronous **publish/subscribe** (RabbitMQ topic routing) · synchronous **request/response** (REST) · **server push** (WebSocket) |
| **Concurrency & coordination** | **Competing consumers** (2 ML workers share `ml.work`, `prefetch` limits in-flight work) · **message acknowledgements** (ack after processing, so a crashed worker's message is redelivered) · **idempotent writes** (unique index on `(sensor_id, ts)` makes redeliveries harmless) · MongoDB document-level atomic upserts · explicit `threading.Lock` in the in-memory repository · fan-out with an exclusive queue per gateway replica |
| **Consistency model** | **Eventual consistency.** The readings DB is the source of truth. Forecasts, averages and the dashboard catch up a moment later. Each service owns its data (database-per-service), with no distributed transactions |
| CS-520: **Failure handling** | **Circuit Breaker** (`common/circuit_breaker.py`) on gateway → ingestion/ML, ML worker → ingestion, sensor → OpenAQ (with simulator fallback) · **Bulkhead** (`gateway/app.py`): a separate bounded semaphore per downstream, so a slow ML service cannot starve ingestion calls |
| CS-520: **Security** | **Authentication** with JWT (HS256, 8 h expiry) on every `/api/*` route and the WebSocket. Constant-time credential check. Set `JWT_SECRET` in `.env` |

### Demo script ideas
1. Open the RabbitMQ UI and show the message rates on `ingestion.raw` and `ml.work`.
2. `docker compose stop ml-api` → the forecast calls fail, then the breaker opens and the gateway answers `503 circuit_open` immediately (`/api/status`). Run `docker compose start ml-api`, and about 15 s later the breaker half-opens and recovers.
3. `docker compose stop ml-worker` → readings keep flowing (loose coupling). The queued messages are processed after a restart.
4. Pause the dashboard: live WebSocket events are buffered and applied when you press Run.

## Dashboard notes
- **Scenes:** Sunny, Rainy, Snowy, Foggy, Thunderstorm. **Auto** uses the selected city's reported weather and local time of day. The chips force a scene, each at a fixed time of day.
- Same three friends and the same room in every scene. Only the weather, clothing (tees → sweaters → scarves → jackets → hoodies) and lighting change. Lightning makes them flinch.
- **Timeline:** past 24 h (colored by AQI category) slides left as new hours arrive. The glowing "now" dot pulses. The dashed forecast fades in with its p10–p90 band. Rain ripples, snowflakes and lightning flashes play on the hologram. Hover to see values.
- **Run / Pause / Reset:** Space pauses, R resets. Pause freezes every canvas and CSS animation. Reset reloads the weather and replays the charts from their start state.
- **Layout:** solid-color city cards (green = Good, yellow = Moderate, orange = Unhealthy for Sensitive Groups, red = Unhealthy…), the "AQI Trend" panel (Past / Now / Forecast), "Average AQI Levels" (hourly bars and a dashed 24 h average line) and the Reset / Pause / Run buttons. Click a card to switch city.
- **Photo mode (optional):** put photo-realistic backgrounds in `frontend/assets/scenes/` and the illustration is replaced, with rain, snow, fog and lightning still animated over the window. See `frontend/assets/scenes/README.md` for setup.
- AQI colors follow the EPA scale: Good (green), Moderate (yellow), Unhealthy for Sensitive Groups (orange), Unhealthy (red), Very Unhealthy (purple).
