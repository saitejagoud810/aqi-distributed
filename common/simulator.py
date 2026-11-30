"""Deterministic air-quality + weather simulator.

Used by the sensor service when no OpenAQ key is set (or the OpenAQ circuit is open)
and by ml_service/train.py to create a training set when real history is unavailable.
"""
import math
import random

# Baseline PM2.5 (ug/m3) roughly matching the demo story:
# Carbondale moderate, St. Louis orange (USG), Chicago good.
BASELINE = {"carbondale": 14.0, "st_louis": 38.0, "chicago": 6.5}

CONDITIONS = ["sunny", "rain", "snow", "fog", "storm"]
_TRANSITIONS = {
    "sunny": {"sunny": 0.80, "rain": 0.08, "fog": 0.06, "storm": 0.03, "snow": 0.03},
    "rain": {"rain": 0.65, "sunny": 0.15, "storm": 0.12, "fog": 0.08},
    "snow": {"snow": 0.75, "sunny": 0.15, "fog": 0.10},
    "fog": {"fog": 0.60, "sunny": 0.30, "rain": 0.10},
    "storm": {"storm": 0.55, "rain": 0.35, "sunny": 0.10},
}


class CitySimulator:
    def __init__(self, city: str, seed: int = 7):
        self.city = city
        self.rng = random.Random(f"{city}-{seed}")
        self.base = BASELINE.get(city, 12.0)
        self.noise = 0.0
        self.condition = "sunny"
        self.spike = 0.0

    def _next_condition(self):
        options = _TRANSITIONS[self.condition]
        r, acc = self.rng.random(), 0.0
        for cond, p in options.items():
            acc += p
            if r <= acc:
                self.condition = cond
                return
        self.condition = next(iter(options))

    def step(self, hour: int) -> dict:
        """Advance one simulated hour and return {pm25, weather}."""
        self._next_condition()
        # Diurnal pattern: morning rush + evening inversion peaks.
        diurnal = 1 + 0.25 * math.exp(-((hour - 8) ** 2) / 6) + 0.35 * math.exp(-((hour - 20) ** 2) / 8)
        # AR(1) noise keeps the series autocorrelated (learnable).
        self.noise = 0.8 * self.noise + self.rng.gauss(0, 0.12)
        if self.rng.random() < 0.02:
            self.spike = self.rng.uniform(0.5, 1.2)  # e.g. a fire / traffic event
        self.spike *= 0.85
        washout = {"rain": 0.75, "storm": 0.6, "snow": 0.85, "fog": 1.2, "sunny": 1.0}[self.condition]
        pm25 = max(0.5, self.base * diurnal * washout * (1 + self.noise + self.spike))

        is_day = 6 <= hour < 19
        temp = {"snow": -3, "fog": 8, "rain": 12, "storm": 18, "sunny": 22}[self.condition]
        weather = {
            "condition": self.condition,
            "temp_c": round(temp + self.rng.uniform(-3, 3) + (3 if is_day else -2), 1),
            "humidity": round(min(100, {"rain": 88, "storm": 92, "fog": 97, "snow": 80, "sunny": 45}[self.condition] + self.rng.uniform(-5, 5))),
            "wind_kmh": round({"storm": 38, "rain": 16, "snow": 14, "fog": 4, "sunny": 10}[self.condition] + self.rng.uniform(-4, 4), 1),
            "is_day": is_day,
        }
        return {"pm25": round(pm25, 1), "weather": weather}
