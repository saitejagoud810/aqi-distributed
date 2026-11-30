/* Hand-drawn canvas charts (no chart library) so weather effects can play on them. */
(function () {
  const CAT_COLOR = { good: "#3ddc84", moderate: "#ffd54a", usg: "#ff9f43", unhealthy: "#ff5252", very: "#b366ff", hazard: "#c2185b" };
  const colorFor = (aqi) => CAT_COLOR[AQ.category(aqi).key];
  const ease = (cur, target, dt, speed = 6) => cur + (target - cur) * Math.min(1, dt * speed);

  function fitCanvas(canvas, pixelScale) {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    const s = Math.min(3, Math.max(1, pixelScale));
    canvas.width = Math.round(w * s); canvas.height = Math.round(h * s);
  }

  class TimelineChart {
    constructor(canvas) {
      this.canvas = canvas; this.ctx = canvas.getContext("2d");
      this.past = []; this.future = [];
      this.shift = 0; this.reveal = 0; this.futureAlpha = 0; this.yMax = 100;
      this.time = 0; this.ripples = []; this.flakes = []; this.flashA = 0;
      this.condition = "sunny"; this.hover = null;
      canvas.addEventListener("mousemove", (e) => {
        const r = canvas.getBoundingClientRect();
        this.hover = ((e.clientX - r.left) / r.width) * canvas.clientWidth;
        this.dirty = true;
      });
      canvas.addEventListener("mouseleave", () => { this.hover = null; this.dirty = true; });
    }

    resize(pixelScale) { fitCanvas(this.canvas, pixelScale); }

    restart() { this.reveal = 0; this.futureAlpha = 0; this.shift = 0; this.ripples = []; }

    setData(past, future, { slide = false } = {}) {
      const prevLast = this.past.length ? this.past[this.past.length - 1].ts : null;
      this.past = past.slice(-25);
      const changedFuture = JSON.stringify(future.map((f) => f.aqi)) !== JSON.stringify(this.future.map((f) => f.aqi));
      this.future = future.slice(0, 6);
      if (slide && prevLast && this.past.length && prevLast !== this.past[this.past.length - 1].ts) this.shift = 1;
      if (changedFuture) this.futureAlpha = Math.min(this.futureAlpha, 0.15);
    }

    flash() { this.flashA = 1; }

    update(dt) {
      this.time += dt;
      this.shift = Math.max(0, this.shift - dt * 1.4);
      this.reveal = Math.min(1, this.reveal + dt / 1.4);
      if (this.reveal > 0.95) this.futureAlpha = Math.min(1, this.futureAlpha + dt / 1.1);
      const vals = this.past.concat(this.future).flatMap((p) => [p.aqi, p.aqi_high || 0]);
      const target = Math.max(100, Math.ceil((Math.max(0, ...vals) * 1.15) / 25) * 25);
      this.yMax = ease(this.yMax, target, dt, 3);
      this.flashA = Math.max(0, this.flashA - dt * 2.5);

      const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
      const rate = { rain: 7, storm: 14 }[this.condition] || 0;
      if (Math.random() < rate * dt) this.ripples.push({ x: Math.random() * w, y: 10 + Math.random() * (h - 20), r: 0, a: 0.55 });
      for (const r of this.ripples) { r.r += dt * 26; r.a -= dt * 0.7; }
      this.ripples = this.ripples.filter((r) => r.a > 0);
      if (this.condition === "snow" && Math.random() < dt * 5) this.flakes.push({ x: Math.random() * w, y: -4, v: 10 + Math.random() * 16, p: Math.random() * 6 });
      for (const f of this.flakes) { f.y += f.v * dt; f.p += dt * 2; f.x += Math.sin(f.p) * 0.3; }
      this.flakes = this.flakes.filter((f) => f.y < h + 4 && this.condition === "snow");
    }

    draw() {
      const c = this.ctx, cv = this.canvas;
      const w = cv.clientWidth, h = cv.clientHeight;
      if (!w) return;
      c.setTransform(cv.width / w, 0, 0, cv.height / h, 0, 0);
      c.clearRect(0, 0, w, h);
      const L = 42, R = 16, T = 12, B = 26, pw = w - L - R, ph = h - T - B;
      // past gets 64 % of the width, forecast 36 %
      const pastW = pw * 0.64, ps = pastW / 24, fs = (pw - pastW) / 6;
      const y = (v) => T + ph - (Math.min(v, this.yMax) / this.yMax) * ph;
      const x = (i) => L + pastW - (23 - i - this.shift) * ps; // i: 23 = now
      const fx = (j) => L + pastW + (j + 1) * fs;              // j: 0..5 = +1h..+6h

      // AQI bands + grid
      const bands = [[0, 50, "good"], [50, 100, "moderate"], [100, 150, "usg"], [150, 200, "unhealthy"], [200, 300, "very"], [300, 500, "hazard"]];
      for (const [lo, hi, key] of bands) {
        if (lo >= this.yMax) break;
        c.fillStyle = CAT_COLOR[key] + "12";
        c.fillRect(L, y(hi), pw, y(lo) - y(hi));
      }
      c.fillStyle = "rgba(255,160,60,.07)"; c.fillRect(L + pastW, T, pw - pastW, ph);
      c.font = "11px Outfit, system-ui, sans-serif"; c.textAlign = "right"; c.textBaseline = "middle";
      const step = this.yMax > 200 ? 100 : 50;
      for (let v = 0; v <= this.yMax; v += step) {
        c.strokeStyle = "rgba(255,255,255,.14)"; c.beginPath(); c.moveTo(L, y(v)); c.lineTo(L + pw, y(v)); c.stroke();
        c.fillStyle = "rgba(255,255,255,.85)"; c.fillText(v, L - 8, y(v));
      }
      c.textAlign = "center"; c.textBaseline = "top";
      c.font = "14px Outfit, system-ui, sans-serif";
      [["Past", L + pastW / 2], ["Now", L + pastW], ["Forecast", L + pastW + (pw - pastW) / 2]].forEach(([t, px]) => {
        c.fillStyle = "#fff"; c.fillText(t, px, T + ph + 6);
      });
      c.font = "11px Outfit, system-ui, sans-serif"; c.fillStyle = "rgba(255,255,255,.5)";
      c.fillText("-24h", L + 10, T + ph + 8); c.fillText("+6h", L + pw - 10, T + ph + 8);

      c.save(); c.beginPath(); c.rect(L, 0, pw, h); c.clip();
      const n = this.past.length;
      const pts = this.past.map((p, k) => [x(23 - (n - 1 - k)), y(p.aqi), p]);
      const visible = Math.max(2, Math.ceil(pts.length * this.reveal));
      const shown = pts.slice(0, visible);

      if (shown.length > 1) {
        // area
        const ag = c.createLinearGradient(0, T, 0, T + ph);
        ag.addColorStop(0, "rgba(120,220,90,.22)"); ag.addColorStop(1, "rgba(120,220,90,0)");
        c.fillStyle = ag; c.beginPath(); c.moveTo(shown[0][0], T + ph);
        shown.forEach(([px, py]) => c.lineTo(px, py)); c.lineTo(shown[shown.length - 1][0], T + ph); c.fill();
        // line coloured by category
        c.lineWidth = 3.2; c.lineCap = "round"; c.shadowBlur = 8;
        for (let k = 1; k < shown.length; k++) {
          const col = colorFor((shown[k - 1][2].aqi + shown[k][2].aqi) / 2);
          c.strokeStyle = col; c.shadowColor = col;
          c.beginPath(); c.moveTo(shown[k - 1][0], shown[k - 1][1]); c.lineTo(shown[k][0], shown[k][1]); c.stroke();
        }
        c.shadowBlur = 0;
        c.fillStyle = "#ffe14d";
        for (let k = 0; k < shown.length; k += 2) { c.beginPath(); c.arc(shown[k][0], shown[k][1], 2.6, 0, 6.283); c.fill(); }
      }

      // forecast band + dashed line
      const now = pts[pts.length - 1];
      if (now && this.future.length && this.reveal >= 1) {
        const fa = this.futureAlpha;
        c.fillStyle = `rgba(255,160,60,${0.2 * fa})`;
        c.beginPath(); c.moveTo(now[0], now[1]);
        this.future.forEach((f, i) => c.lineTo(fx(i), y(f.aqi_high ?? f.aqi)));
        for (let i = this.future.length - 1; i >= 0; i--) c.lineTo(fx(i), y(this.future[i].aqi_low ?? this.future[i].aqi));
        c.closePath(); c.fill();
        c.setLineDash([10, 7]); c.lineDashOffset = -this.time * 18; c.lineWidth = 3.4;
        c.strokeStyle = `rgba(255,154,46,${fa})`;
        c.beginPath(); c.moveTo(now[0], now[1]); this.future.forEach((f, i) => c.lineTo(fx(i), y(f.aqi))); c.stroke();
        c.setLineDash([]);
        this.future.forEach((f, i) => { c.fillStyle = colorFor(f.aqi); c.globalAlpha = fa; c.beginPath(); c.arc(fx(i), y(f.aqi), 3.6, 0, 6.283); c.fill(); });
        c.globalAlpha = 1;
      }

      // present marker: glowing, pulsing
      if (now && this.reveal >= 1) {
        c.strokeStyle = "rgba(255,255,255,.35)"; c.setLineDash([3, 4]);
        c.beginPath(); c.moveTo(now[0], T); c.lineTo(now[0], T + ph); c.stroke(); c.setLineDash([]);
        const pulse = (this.time % 1.6) / 1.6;
        const col = colorFor(now[2].aqi);
        c.strokeStyle = col; c.globalAlpha = 1 - pulse; c.lineWidth = 2;
        c.beginPath(); c.arc(now[0], now[1], 5 + pulse * 16, 0, 6.283); c.stroke(); c.globalAlpha = 1;
        c.shadowColor = col; c.shadowBlur = 18; c.fillStyle = "#fff";
        c.beginPath(); c.arc(now[0], now[1], 5.5, 0, 6.283); c.fill(); c.shadowBlur = 0;
        c.fillStyle = col; c.beginPath(); c.arc(now[0], now[1], 3, 0, 6.283); c.fill();
      }
      c.restore();

      // weather reflections on the hologram surface
      for (const r of this.ripples) {
        c.strokeStyle = `rgba(190,240,255,${r.a})`; c.lineWidth = 1;
        c.beginPath(); c.ellipse(r.x, r.y, r.r, r.r * 0.45, 0, 0, 6.283); c.stroke();
      }
      c.fillStyle = "rgba(255,255,255,.8)";
      for (const f of this.flakes) { c.beginPath(); c.arc(f.x, f.y, 1.4, 0, 6.283); c.fill(); }
      if (this.flashA > 0) { c.fillStyle = `rgba(220,230,255,${0.35 * this.flashA})`; c.fillRect(0, 0, w, h); }

      // hover tooltip
      if (this.hover != null && pts.length) {
        const all = pts.map(([px, py, p]) => [px, py, p, "measured"]).concat(
          this.future.map((f, i) => [fx(i), y(f.aqi), f, "forecast"]));
        let best = all[0];
        for (const a of all) if (Math.abs(a[0] - this.hover) < Math.abs(best[0] - this.hover)) best = a;
        const [bx, by, p, kind] = best;
        const d = new Date(p.ts);
        const label = `${d.toLocaleDateString([], { weekday: "short" })} ${d.toLocaleTimeString([], { hour: "numeric" })} · AQI ${p.aqi} (${kind})`;
        c.font = "12px Outfit, system-ui, sans-serif"; c.textBaseline = "middle"; c.textAlign = "left";
        const tw = c.measureText(label).width + 16;
        const tx = Math.min(w - tw - 4, Math.max(4, bx - tw / 2)), ty = Math.max(4, by - 34);
        c.fillStyle = "rgba(8,20,30,.85)"; c.strokeStyle = "rgba(150,230,255,.6)";
        c.beginPath(); c.roundRect(tx, ty, tw, 24, 8); c.fill(); c.stroke();
        c.fillStyle = "#eafcff"; c.fillText(label, tx + 8, ty + 12);
        c.fillStyle = "#fff"; c.beginPath(); c.arc(bx, by, 4, 0, 6.283); c.fill();
      }
      this.dirty = false;
    }
  }

  class AvgBars {
    constructor(canvas) {
      this.canvas = canvas; this.ctx = canvas.getContext("2d");
      this.target = {}; this.shown = {}; this.time = 0; this.max = 150;
    }
    resize(pixelScale) { fitCanvas(this.canvas, pixelScale); }
    restart() { for (const k in this.shown) this.shown[k] = 0; }
    setData(avgs) { for (const [city, v] of Object.entries(avgs)) { this.target[city] = v.avg_aqi; if (!(city in this.shown)) this.shown[city] = 0; } }
    update(dt) {
      this.time += dt;
      for (const k in this.target) this.shown[k] = ease(this.shown[k], this.target[k], dt, 2.2);
      this.max = ease(this.max, Math.max(150, Math.ceil((Math.max(0, ...Object.values(this.target)) * 1.25) / 50) * 50), dt, 3);
    }
    draw() {
      const c = this.ctx, cv = this.canvas, w = cv.clientWidth, h = cv.clientHeight;
      if (!w) return;
      c.setTransform(cv.width / w, 0, 0, cv.height / h, 0, 0);
      c.clearRect(0, 0, w, h);
      const L = 36, R = 12, T = 26, B = 42, pw = w - L - R, ph = h - T - B;
      const y = (v) => T + ph - (v / this.max) * ph;
      c.font = "11px Outfit, system-ui, sans-serif"; c.textAlign = "right"; c.textBaseline = "middle";
      for (const v of [50, 100, 150, 200, 300]) {
        if (v > this.max) break;
        c.strokeStyle = colorFor(v) + "66"; c.setLineDash([4, 5]);
        c.beginPath(); c.moveTo(L, y(v)); c.lineTo(L + pw, y(v)); c.stroke(); c.setLineDash([]);
        c.fillStyle = "rgba(220,245,255,.65)"; c.fillText(v, L - 6, y(v));
      }
      const cities = Object.keys(AQ.CITIES);
      const bw = Math.min(62, pw / cities.length - 26);
      cities.forEach((city, i) => {
        const cx = L + pw * ((i + 0.5) / cities.length);
        const v = this.shown[city] || 0;
        const col = colorFor(Math.round(this.target[city] || 0));
        const top = y(v);
        const g = c.createLinearGradient(0, top, 0, T + ph);
        g.addColorStop(0, col); g.addColorStop(1, col + "22");
        c.shadowColor = col; c.shadowBlur = 10 + 8 * Math.sin(this.time * 2.4 + i);
        c.fillStyle = g; c.beginPath(); c.roundRect(cx - bw / 2, top, bw, T + ph - top, [8, 8, 2, 2]); c.fill();
        c.shadowBlur = 0;
        c.fillStyle = "rgba(255,255,255,.35)"; c.fillRect(cx - bw / 2 + 6, top + 4, 3, Math.max(0, T + ph - top - 8));
        c.textAlign = "center"; c.textBaseline = "bottom"; c.fillStyle = "#fff"; c.font = "600 16px Outfit, system-ui, sans-serif";
        c.fillText(Math.round(v), cx, top - 4);
        c.textBaseline = "top"; c.font = "12px Outfit, system-ui, sans-serif"; c.fillStyle = "rgba(230,250,255,.85)";
        c.fillText(AQ.CITIES[city].name, cx, T + ph + 6);
        c.fillStyle = col; c.font = "10.5px Outfit, system-ui, sans-serif";
        c.fillText(AQ.category(Math.round(this.target[city] || 0)).name.replace("Unhealthy for Sensitive Groups", "USG"), cx, T + ph + 22);
      });
    }
  }

  /* "Average AQI Levels": hourly AQI bars for the last 24 h + dashed 24 h average line */
  class HourlyBars {
    constructor(canvas) {
      this.canvas = canvas; this.ctx = canvas.getContext("2d");
      this.values = []; this.shown = []; this.avg = null; this.time = 0; this.max = 100;
    }
    resize(pixelScale) { fitCanvas(this.canvas, pixelScale); }
    restart() { this.shown = this.shown.map(() => 0); }
    setData(readings, avg) {
      const vals = readings.slice(-24).map((r) => r.aqi);
      if (vals.length === this.values.length && this.values.length && vals[0] !== this.values[0]) this.shown.shift(); // slide left
      this.values = vals; this.avg = avg;
      while (this.shown.length < vals.length) this.shown.push(0);
      this.shown.length = vals.length;
    }
    update(dt) {
      this.time += dt;
      this.shown = this.shown.map((v, i) => ease(v, this.values[i] || 0, dt, 3 - (i / 24) * 1.5));
      this.max = ease(this.max, Math.max(100, Math.max(0, ...this.values) * 1.1), dt, 3);
    }
    draw() {
      const c = this.ctx, cv = this.canvas, w = cv.clientWidth, h = cv.clientHeight;
      if (!w) return;
      c.setTransform(cv.width / w, 0, 0, cv.height / h, 0, 0);
      c.clearRect(0, 0, w, h);
      const L = 14, R = 14, T = 6, B = 6, pw = w - L - R, ph = h - T - B;
      const n = 24, gap = 3, bw = pw / n - gap;
      const y = (v) => T + ph - (v / this.max) * ph;
      this.shown.forEach((v, i) => {
        const slot = n - this.shown.length + i;
        const bx = L + slot * (bw + gap);
        const col = colorFor(this.values[i]);
        const last = i === this.shown.length - 1;
        c.shadowColor = col; c.shadowBlur = last ? 10 + 8 * Math.sin(this.time * 3) : 0;
        const g = c.createLinearGradient(0, y(v), 0, T + ph);
        g.addColorStop(0, col); g.addColorStop(1, col + "aa");
        c.fillStyle = g; c.fillRect(bx, y(v), bw, T + ph - y(v));
      });
      c.shadowBlur = 0;
      if (this.avg != null) {
        c.strokeStyle = "rgba(255,255,255,.75)"; c.setLineDash([5, 4]); c.lineWidth = 1.5;
        c.beginPath(); c.moveTo(L, y(this.avg)); c.lineTo(L + pw, y(this.avg)); c.stroke(); c.setLineDash([]);
      }
    }
  }

  window.Charts = { TimelineChart, AvgBars, HourlyBars, CAT_COLOR };
})();
