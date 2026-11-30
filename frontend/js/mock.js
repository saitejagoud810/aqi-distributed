/* Browser-only demo backend. Used when the page is opened without the gateway
 * (e.g. double-clicking index.html) or with ?demo=1. It mirrors
 * common/simulator.py so the demo behaves like the real pipeline.
 */
(function () {
  const CITIES = {
    carbondale: { name: "Carbondale", state: "IL" },
    st_louis: { name: "St. Louis", state: "MO" },
    chicago: { name: "Chicago", state: "IL" },
  };
  const BASELINE = { carbondale: 14, st_louis: 38, chicago: 6.5 };
  const TRANSITIONS = {
    sunny: { sunny: 0.8, rain: 0.08, fog: 0.06, storm: 0.03, snow: 0.03 },
    rain: { rain: 0.65, sunny: 0.15, storm: 0.12, fog: 0.08 },
    snow: { snow: 0.75, sunny: 0.15, fog: 0.1 },
    fog: { fog: 0.6, sunny: 0.3, rain: 0.1 },
    storm: { storm: 0.55, rain: 0.35, sunny: 0.1 },
  };
  const BP = [[0, 9, 0, 50], [9.1, 35.4, 51, 100], [35.5, 55.4, 101, 150], [55.5, 125.4, 151, 200], [125.5, 225.4, 201, 300], [225.5, 325.4, 301, 500]];
  const CATS = [[50, "Good", "good"], [100, "Moderate", "moderate"], [150, "Unhealthy for Sensitive Groups", "usg"], [200, "Unhealthy", "unhealthy"], [300, "Very Unhealthy", "very"], [500, "Hazardous", "hazard"]];

  function pm25ToAqi(pm) {
    const c = Math.floor(Math.max(0, pm) * 10) / 10;
    for (const [lo, hi, ilo, ihi] of BP) if (c <= hi) return Math.round(((ihi - ilo) / (hi - lo)) * (c - lo) + ilo);
    return 500;
  }
  function category(aqi) {
    for (const [up, name, key] of CATS) if (aqi <= up) return { name, key };
    return { name: "Hazardous", key: "hazard" };
  }

  function rng(seed) {
    return function () {
      seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const gauss = (r) => Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());

  class CitySim {
    constructor(city, seed) {
      this.city = city; this.r = rng(seed); this.base = BASELINE[city];
      this.noise = 0; this.spike = 0; this.condition = "sunny";
    }
    step(hour) {
      const opts = TRANSITIONS[this.condition]; let x = this.r(), acc = 0;
      for (const k in opts) { acc += opts[k]; if (x <= acc) { this.condition = k; break; } }
      const diurnal = 1 + 0.25 * Math.exp(-((hour - 8) ** 2) / 6) + 0.35 * Math.exp(-((hour - 20) ** 2) / 8);
      this.noise = 0.8 * this.noise + gauss(this.r) * 0.12;
      if (this.r() < 0.02) this.spike = 0.5 + this.r() * 0.7;
      this.spike *= 0.85;
      const wash = { rain: 0.75, storm: 0.6, snow: 0.85, fog: 1.2, sunny: 1 }[this.condition];
      const pm25 = Math.max(0.5, this.base * diurnal * wash * (1 + this.noise + this.spike));
      const isDay = hour >= 6 && hour < 19;
      const temp = { snow: -3, fog: 8, rain: 12, storm: 18, sunny: 22 }[this.condition] + (isDay ? 3 : -2) + (this.r() - 0.5) * 4;
      return { pm25: Math.round(pm25 * 10) / 10, weather: { condition: this.condition, temp_c: Math.round(temp * 10) / 10, is_day: isDay } };
    }
  }

  class MockBackend {
    constructor() { this.reset(); }
    reset() {
      this.sims = Object.fromEntries(Object.keys(CITIES).map((c, i) => [c, new CitySim(c, 11 + i * 7)]));
      const now = new Date(); now.setMinutes(0, 0, 0);
      this.clock = new Date(now.getTime() - 48 * 3600e3);
      this.readings = Object.fromEntries(Object.keys(CITIES).map((c) => [c, []]));
      for (let i = 0; i < 48; i++) this.tick();
    }
    tick() {
      this.clock = new Date(this.clock.getTime() + 3600e3);
      const events = [];
      for (const [city, sim] of Object.entries(this.sims)) {
        const s = sim.step(this.clock.getHours());
        const aqi = pm25ToAqi(s.pm25);
        const doc = { city, sensor_id: `sensor-${city}`, ts: this.clock.toISOString(), pm25: s.pm25, aqi, category: category(aqi).name, weather: s.weather, source: "browser-demo" };
        this.readings[city].push(doc);
        if (this.readings[city].length > 200) this.readings[city].shift();
        events.push({ type: "reading", data: doc });
        events.push({ type: "prediction", data: this.forecast(city) });
      }
      return events;
    }
    history(city, limit = 48) { return this.readings[city].slice(-limit); }
    forecast(city) {
      // light-weight stand-in for the RandomForest: persistence blended with yesterday's shape
      const h = this.readings[city];
      const last = h[h.length - 1];
      const pts = [];
      for (let i = 1; i <= 6; i++) {
        const yday = h[h.length - 24 + i - 1] || last;
        const m = 0.65 * last.pm25 + 0.35 * yday.pm25;
        const spread = m * 0.07 * (i + 1);
        const aqi = pm25ToAqi(m);
        pts.push({ ts: new Date(new Date(last.ts).getTime() + i * 3600e3).toISOString(), pm25: m, aqi,
          aqi_low: pm25ToAqi(Math.max(0, m - spread)), aqi_high: pm25ToAqi(m + spread), category: category(aqi).name });
      }
      return { city, model: "browser-demo", base_ts: last.ts, forecast: pts };
    }
    averages(hours = 24) {
      const out = {};
      for (const [city, rows] of Object.entries(this.readings)) {
        const w = rows.slice(-hours);
        out[city] = { hours, count: w.length, avg_aqi: Math.round(w.reduce((s, r) => s + r.aqi, 0) / w.length), avg_pm25: +(w.reduce((s, r) => s + r.pm25, 0) / w.length).toFixed(1) };
      }
      return out;
    }
  }

  window.AQ = { CITIES, pm25ToAqi, category, MockBackend };
})();
