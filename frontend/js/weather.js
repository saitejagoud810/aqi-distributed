/* Weather outside the window: sky, skyline, sun/moon, clouds, rain, drops on glass,
 * snow, fog and lightning. Drawn on one canvas in 720x390 design units.
 * Every effect has an "amount" that eases toward its target, so switching scenes
 * cross-fades instead of popping.
 */
(function () {
  const W = 960, H = 420;

  const SKY = {
    sunny: { morning: ["#7fb8f0", "#ffe2b8"], afternoon: ["#4f95e0", "#bfe0ff"], evening: ["#3d4f8a", "#ff9a6a"], night: ["#081330", "#23345e"] },
    rain:  { morning: ["#8b96a3", "#b9c2cb"], afternoon: ["#76828f", "#a9b3bd"], evening: ["#4b5363", "#8a7f86"], night: ["#141b26", "#28313f"] },
    snow:  { morning: ["#a9b8cc", "#e3e8ef"], afternoon: ["#9fb0c6", "#dde4ee"], evening: ["#4d5a82", "#d1a6a0"], night: ["#141c33", "#39456a"] },
    fog:   { morning: ["#c7ccd2", "#ece8e0"], afternoon: ["#bfc4ca", "#e2e0db"], evening: ["#8d8f98", "#c9b7a8"], night: ["#30353e", "#50555e"] },
    storm: { morning: ["#4a5361", "#6f7887"], afternoon: ["#3e4654", "#626b79"], evening: ["#2b2f3d", "#4d4556"], night: ["#070a13", "#1a2130"] },
  };
  const TARGETS = {
    sunny: { rain: 0, snow: 0, fog: 0, cloud: 0.25, drops: 0, storm: 0, wind: 0.05 },
    rain:  { rain: 0.55, snow: 0, fog: 0.1, cloud: 0.85, drops: 0.7, storm: 0, wind: 0.12 },
    snow:  { rain: 0, snow: 1, fog: 0.15, cloud: 0.6, drops: 0, storm: 0, wind: 0.08 },
    fog:   { rain: 0, snow: 0, fog: 1, cloud: 0.5, drops: 0.15, storm: 0, wind: 0.02 },
    storm: { rain: 1, snow: 0, fog: 0.05, cloud: 1, drops: 1, storm: 1, wind: 0.32 },
  };
  const DARK = { morning: 0, afternoon: 0, evening: 0.55, night: 1 };

  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const rgb = (c, a = 1) => `rgba(${c.map(Math.round).join(",")},${a})`;

  function rng(seed) { // mulberry32
    return function () {
      seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  class WeatherScene {
    constructor(canvas, { onStrike } = {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d");
      this.onStrike = onStrike || (() => {});
      this.condition = "sunny";
      this.daypart = "morning";
      this.skyFrom = SKY.sunny.morning.map(hex);
      this.skyTo = this.skyFrom;
      this.skyT = 1;
      this.dark = 0;
      this.darkTarget = 0;
      this.amount = { ...TARGETS.sunny };
      this.time = 0;
      this.reset();
    }

    reset() {
      const r = rng(2026);
      this.r = r;
      this.buildings = [];
      for (const layer of [0, 1]) {
        let x = -10;
        while (x < W + 10) {
          const w = layer ? 40 + r() * 70 : 30 + r() * 50;
          const h = layer ? 70 + r() * 150 : 110 + r() * 140;
          const wins = [];
          for (let wy = H - h + 10; wy < H - 8; wy += 12)
            for (let wx = x + 6; wx < x + w - 8; wx += 10) wins.push([wx, wy, r() < 0.38, r()]);
          this.buildings.push({ layer, x, w, h, wins, antenna: r() < 0.2 });
          x += w + (layer ? 4 + r() * 10 : 2 + r() * 6);
        }
      }
      this.trees = [];
      for (let x = -20; x < W + 40; x += 34 + r() * 40) this.trees.push({ x, h: 40 + r() * 70, w: 36 + r() * 36, tone: r() });
      this.clouds = Array.from({ length: 9 }, (_, i) => ({ x: r() * W, y: 20 + r() * 150, s: 0.6 + r() * 0.9, v: 6 + r() * 10, seed: i }));
      this.rain = Array.from({ length: 420 }, () => this._rainDrop(true));
      this.snow = Array.from({ length: 360 }, () => this._flake(true));
      this.drops = Array.from({ length: 70 }, () => this._glassDrop(true));
      this.stars = Array.from({ length: 70 }, () => [r() * W, r() * 200, r() * 1.4 + 0.3, r() * 6]);
      this.bolt = null;
      this.flash = 0;
      this.nextStrike = 3 + Math.random() * 4;
      this.snowDepth = 0;
      this.fogOffset = 0;
      this.amount = { ...TARGETS[this.condition] };
      this.skyT = 1;
      this.skyFrom = this.skyTo;
      this.dark = this.darkTarget;
    }

    _rainDrop(init) {
      return { x: Math.random() * (W + 200) - 100, y: init ? Math.random() * H : -20 - Math.random() * 60, len: 10 + Math.random() * 14, v: 520 + Math.random() * 300 };
    }
    _flake(init) {
      return { x: Math.random() * W, y: init ? Math.random() * H : -6, r: 0.8 + Math.random() * 2.6, v: 18 + Math.random() * 40, p: Math.random() * 6.28 };
    }
    _glassDrop(init) {
      return { x: Math.random() * W, y: init ? Math.random() * H : -8, r: 1.6 + Math.random() * 3.6, v: 0, stick: Math.random() * 3, trail: [] };
    }

    setScene(condition, daypart) {
      if (condition === this.condition && daypart === this.daypart) return;
      this.skyFrom = this._currentSky();
      this.condition = condition;
      this.daypart = daypart;
      this.skyTo = SKY[condition][daypart].map(hex);
      this.skyT = 0;
      this.darkTarget = Math.min(1, DARK[daypart] + (condition === "storm" ? 0.35 : 0));
    }

    _currentSky() {
      const t = this.skyT;
      return [mix(this.skyFrom[0], this.skyTo[0], t), mix(this.skyFrom[1], this.skyTo[1], t)];
    }

    update(dt) {
      this.time += dt;
      const k = Math.min(1, dt * 0.8);
      const tgt = TARGETS[this.condition];
      for (const key in tgt) this.amount[key] += (tgt[key] - this.amount[key]) * k;
      this.skyT = Math.min(1, this.skyT + dt / 1.6);
      this.dark += (this.darkTarget - this.dark) * k;
      const wind = this.amount.wind;

      for (const c of this.clouds) {
        c.x += (c.v + wind * 80) * dt;
        if (c.x > W + 160) { c.x = -160; c.y = 20 + Math.random() * 150; }
      }
      const nRain = Math.round(this.rain.length * this.amount.rain);
      for (let i = 0; i < nRain; i++) {
        const d = this.rain[i];
        d.y += d.v * dt; d.x += d.v * wind * dt;
        if (d.y > H + 20) Object.assign(d, this._rainDrop(false));
      }
      const nSnow = Math.round(this.snow.length * this.amount.snow);
      for (let i = 0; i < nSnow; i++) {
        const f = this.snow[i];
        f.p += dt * 1.6;
        f.y += f.v * dt; f.x += Math.sin(f.p) * 14 * dt + wind * 40 * dt;
        if (f.y > H + 4 || f.x > W + 6) Object.assign(f, this._flake(false));
      }
      this.snowDepth += ((this.amount.snow > 0.5 ? 9 : 0) - this.snowDepth) * dt * 0.08;

      const nDrops = Math.round(this.drops.length * this.amount.drops);
      for (let i = 0; i < nDrops; i++) {
        const d = this.drops[i];
        if (d.stick > 0) { d.stick -= dt; continue; }
        d.v = Math.min(160, d.v + 60 * dt * d.r);
        d.y += d.v * dt;
        d.x += Math.sin(d.y * 0.05) * 0.15;
        d.trail.push([d.x, d.y]);
        if (d.trail.length > 18) d.trail.shift();
        if (Math.random() < dt * 0.6) { d.v = 0; d.stick = Math.random() * 1.2; }
        if (d.y > H + 10) Object.assign(d, this._glassDrop(false));
      }
      this.fogOffset += dt * (8 + wind * 60);

      // lightning
      if (this.bolt) { this.bolt.life -= dt; if (this.bolt.life <= 0) this.bolt = null; }
      this.flash = Math.max(0, this.flash - dt * 3.2);
      if (this.amount.storm > 0.6) {
        this.nextStrike -= dt;
        if (this.nextStrike <= 0) { this._strike(); this.nextStrike = 3.5 + Math.random() * 5.5; }
      }
    }

    _strike() {
      const pts = [[80 + Math.random() * (W - 160), 0]];
      const branches = [];
      let [x, y] = pts[0];
      const end = 220 + Math.random() * 150;
      while (y < end) {
        x += (Math.random() - 0.5) * 36; y += 12 + Math.random() * 18;
        pts.push([x, y]);
        if (Math.random() < 0.18) {
          const b = [[x, y]]; let bx = x, by = y;
          for (let i = 0; i < 4; i++) { bx += (Math.random() - 0.3) * 30 * (Math.random() < 0.5 ? -1 : 1); by += 14 + Math.random() * 10; b.push([bx, by]); }
          branches.push(b);
        }
      }
      this.bolt = { pts, branches, life: 0.28 };
      this.flash = 1;
      this.onStrike();
    }

    draw() {
      const ctx = this.ctx;
      ctx.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0);
      const [top, bottom] = this._currentSky();
      const a = this.amount;
      const dark = this.dark;
      if (this.overlayOnly) { ctx.clearRect(0, 0, W, H); return this._drawOverlay(ctx, a, dark); }

      // sky
      const g = ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, rgb(top)); g.addColorStop(1, rgb(bottom));
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

      // stars + moon on clear nights
      const clear = Math.max(0, 1 - a.cloud * 1.2) * Math.max(0, dark - 0.4) / 0.6;
      if (clear > 0.02) {
        for (const [sx, sy, sr, ph] of this.stars) {
          ctx.fillStyle = `rgba(255,255,240,${clear * (0.5 + 0.5 * Math.sin(this.time * 2 + ph))})`;
          ctx.fillRect(sx, sy, sr, sr);
        }
        ctx.fillStyle = `rgba(255,250,225,${clear})`;
        ctx.beginPath(); ctx.arc(W * 0.8, 70, 24, 0, 6.283); ctx.fill();
        ctx.fillStyle = rgb(top, clear);
        ctx.beginPath(); ctx.arc(W * 0.8 + 10, 64, 22, 0, 6.283); ctx.fill();
      }

      // sun
      const sunVis = Math.max(0, 1 - a.cloud * 0.9 - a.fog * 0.7) * (1 - dark);
      if (sunVis > 0.02) {
        const pos = { morning: [W * 0.78, 95], afternoon: [W * 0.6, 70], evening: [W * 0.84, H * 0.62], night: [W * 0.8, H + 20] }[this.daypart];
        const col = this.daypart === "evening" ? "255,170,110" : "255,236,170";
        const sg = ctx.createRadialGradient(pos[0], pos[1], 0, pos[0], pos[1], 150);
        sg.addColorStop(0, `rgba(${col},${0.9 * sunVis})`); sg.addColorStop(0.2, `rgba(${col},${0.45 * sunVis})`); sg.addColorStop(1, `rgba(${col},0)`);
        ctx.fillStyle = sg; ctx.fillRect(0, 0, W, H);
        ctx.save(); ctx.translate(pos[0], pos[1]); ctx.rotate(this.time * 0.08);
        ctx.strokeStyle = `rgba(${col},${0.25 * sunVis})`; ctx.lineWidth = 3;
        for (let i = 0; i < 12; i++) { ctx.rotate(Math.PI / 6); ctx.beginPath(); ctx.moveTo(40, 0); ctx.lineTo(70 + 10 * Math.sin(this.time * 2 + i), 0); ctx.stroke(); }
        ctx.restore();
        ctx.fillStyle = `rgba(255,248,220,${sunVis})`;
        ctx.beginPath(); ctx.arc(pos[0], pos[1], 26, 0, 6.283); ctx.fill();
      }

      // clouds (high)
      this._clouds(ctx, 0, 5, dark, a);

      // skyline: far then near
      for (const layer of [0, 1]) {
        const day = layer ? [95, 110, 132] : [140, 156, 178];
        const night = layer ? [12, 18, 32] : [22, 30, 48];
        const col = mix(mix(day, night, dark), hex("#c9ccd0"), a.fog * (layer ? 0.55 : 0.75));
        ctx.fillStyle = rgb(col);
        for (const b of this.buildings) {
          if (b.layer !== layer) continue;
          ctx.fillRect(b.x, H - b.h, b.w, b.h);
          if (b.antenna) ctx.fillRect(b.x + b.w / 2 - 1, H - b.h - 18, 2, 18);
          const lit = Math.max(dark, a.storm * 0.6, this.daypart === "evening" ? 0.6 : 0) * (1 - a.fog * 0.6);
          if (lit > 0.05) {
            for (const [wx, wy, on, ph] of b.wins) {
              if (!on) continue;
              const flick = ph > 0.97 ? 0.6 + 0.4 * Math.sin(this.time * 7 + ph * 40) : 1;
              ctx.fillStyle = `rgba(255,${200 + ph * 40},${120 + ph * 50},${lit * 0.85 * flick})`;
              ctx.fillRect(wx, wy, 4, 5);
            }
            ctx.fillStyle = rgb(col);
          }
        }
      }

      // trees in front of the skyline
      for (const t of this.trees) {
        const leaf = mix(mix(t.tone > 0.5 ? [86, 142, 62] : [60, 118, 52], [18, 30, 22], dark), [200, 204, 206], a.fog * 0.6);
        ctx.fillStyle = rgb(leaf);
        const base = H + 6;
        ctx.beginPath();
        ctx.ellipse(t.x, base - t.h * 0.55, t.w * 0.6, t.h * 0.55, 0, 0, 6.283);
        ctx.ellipse(t.x - t.w * 0.35, base - t.h * 0.35, t.w * 0.45, t.h * 0.4, 0, 0, 6.283);
        ctx.ellipse(t.x + t.w * 0.35, base - t.h * 0.4, t.w * 0.45, t.h * 0.42, 0, 0, 6.283);
        ctx.fill();
        if (a.snow > 0.3) {
          ctx.fillStyle = `rgba(250,252,255,${0.85 * a.snow})`;
          ctx.beginPath(); ctx.ellipse(t.x, base - t.h * 0.95, t.w * 0.4, t.h * 0.14, 0, Math.PI, 0); ctx.fill();
        }
        const sway = Math.sin(this.time * 1.5 + t.x) * a.wind * 6;
        if (sway) { ctx.fillStyle = rgb(leaf, 0.6); ctx.beginPath(); ctx.ellipse(t.x + sway, base - t.h * 0.75, t.w * 0.3, t.h * 0.25, 0, 0, 6.283); ctx.fill(); }
      }

      // clouds (low)
      this._clouds(ctx, 5, 9, dark, a);

      // fog banks
      if (a.fog > 0.02) {
        for (let i = 0; i < 4; i++) {
          const y = 140 + i * 70;
          const x = ((this.fogOffset * (0.6 + i * 0.3)) % (W * 2)) - W;
          const fg = ctx.createLinearGradient(0, y - 80, 0, y + 80);
          const fc = mix([230, 230, 228], [70, 74, 82], dark);
          fg.addColorStop(0, rgb(fc, 0)); fg.addColorStop(0.5, rgb(fc, 0.5 * a.fog)); fg.addColorStop(1, rgb(fc, 0));
          ctx.fillStyle = fg;
          for (const ox of [x, x + W, x + 2 * W]) {
            ctx.beginPath(); ctx.ellipse(ox + W / 2, y, W * 0.7, 80, 0, 0, 6.283); ctx.fill();
          }
        }
        ctx.fillStyle = rgb(mix([225, 225, 222], [60, 64, 72], dark), 0.35 * a.fog);
        ctx.fillRect(0, 0, W, H);
      }

      // rain streaks
      const nRain = Math.round(this.rain.length * a.rain);
      if (nRain) {
        ctx.strokeStyle = dark > 0.5 ? "rgba(170,190,220,.45)" : "rgba(225,235,245,.55)";
        ctx.lineWidth = 1.2; ctx.beginPath();
        for (let i = 0; i < nRain; i++) {
          const d = this.rain[i];
          ctx.moveTo(d.x, d.y); ctx.lineTo(d.x - d.len * a.wind, d.y - d.len);
        }
        ctx.stroke();
      }

      // snow
      const nSnow = Math.round(this.snow.length * a.snow);
      if (nSnow) {
        ctx.fillStyle = "rgba(255,255,255,.92)";
        for (let i = 0; i < nSnow; i++) {
          const f = this.snow[i];
          ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, 6.283); ctx.fill();
        }
      }

      // lightning
      if (this.bolt) {
        ctx.save();
        ctx.shadowColor = "rgba(190,210,255,1)"; ctx.shadowBlur = 18;
        ctx.strokeStyle = `rgba(245,248,255,${Math.min(1, this.bolt.life * 5)})`;
        ctx.lineWidth = 2.6; ctx.lineJoin = "round";
        ctx.beginPath(); this.bolt.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke();
        ctx.lineWidth = 1.2;
        for (const b of this.bolt.branches) { ctx.beginPath(); b.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke(); }
        ctx.restore();
      }
      if (this.flash > 0) {
        ctx.fillStyle = `rgba(215,225,255,${0.65 * this.flash * (0.6 + 0.4 * Math.sin(this.flash * 40))})`;
        ctx.fillRect(0, 0, W, H);
      }

      // drops sliding on the glass
      const nDrops = Math.round(this.drops.length * a.drops);
      for (let i = 0; i < nDrops; i++) {
        const d = this.drops[i];
        if (d.trail.length > 2) {
          ctx.strokeStyle = "rgba(255,255,255,.12)"; ctx.lineWidth = d.r * 0.8;
          ctx.beginPath(); d.trail.forEach(([x, y], j) => (j ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke();
        }
        const dg = ctx.createRadialGradient(d.x - d.r * 0.3, d.y - d.r * 0.3, 0, d.x, d.y, d.r);
        dg.addColorStop(0, "rgba(255,255,255,.75)"); dg.addColorStop(0.6, "rgba(200,215,230,.25)"); dg.addColorStop(1, "rgba(40,50,70,.45)");
        ctx.fillStyle = dg; ctx.beginPath(); ctx.ellipse(d.x, d.y, d.r * 0.85, d.r, 0, 0, 6.283); ctx.fill();
      }

      // snow gathering on the outside sill
      if (this.snowDepth > 0.3) {
        ctx.fillStyle = "rgba(250,252,255,.95)";
        ctx.beginPath(); ctx.moveTo(0, H);
        for (let x = 0; x <= W; x += 24) ctx.lineTo(x, H - this.snowDepth - Math.sin(x * 0.07) * 2.5);
        ctx.lineTo(W, H); ctx.fill();
      }

      // glass sheen
      const sh = ctx.createLinearGradient(0, 0, W, H);
      sh.addColorStop(0, "rgba(255,255,255,.07)"); sh.addColorStop(0.35, "rgba(255,255,255,0)");
      sh.addColorStop(0.55, "rgba(255,255,255,.05)"); sh.addColorStop(0.6, "rgba(255,255,255,0)");
      ctx.fillStyle = sh; ctx.fillRect(0, 0, W, H);
    }

    /* photo mode: the photo already has sky and skyline; add only moving weather */
    _drawOverlay(ctx, a, dark) {
      if (a.fog > 0.02) {
        for (let i = 0; i < 3; i++) {
          const y = 120 + i * 110, x = ((this.fogOffset * (0.6 + i * 0.3)) % (W * 2)) - W;
          const fg = ctx.createLinearGradient(0, y - 90, 0, y + 90);
          fg.addColorStop(0, "rgba(235,235,232,0)"); fg.addColorStop(0.5, `rgba(235,235,232,${0.45 * a.fog})`); fg.addColorStop(1, "rgba(235,235,232,0)");
          ctx.fillStyle = fg;
          for (const ox of [x, x + W, x + 2 * W]) { ctx.beginPath(); ctx.ellipse(ox + W / 2, y, W * 0.7, 90, 0, 0, 6.283); ctx.fill(); }
        }
      }
      const nRain = Math.round(this.rain.length * a.rain);
      if (nRain) {
        ctx.strokeStyle = "rgba(225,235,245,.5)"; ctx.lineWidth = 1.2; ctx.beginPath();
        for (let i = 0; i < nRain; i++) { const d = this.rain[i]; ctx.moveTo(d.x, d.y); ctx.lineTo(d.x - d.len * a.wind, d.y - d.len); }
        ctx.stroke();
      }
      const nSnow = Math.round(this.snow.length * a.snow);
      ctx.fillStyle = "rgba(255,255,255,.92)";
      for (let i = 0; i < nSnow; i++) { const f = this.snow[i]; ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, 6.283); ctx.fill(); }
      if (this.bolt) {
        ctx.save(); ctx.shadowColor = "rgba(190,210,255,1)"; ctx.shadowBlur = 18;
        ctx.strokeStyle = `rgba(245,248,255,${Math.min(1, this.bolt.life * 5)})`; ctx.lineWidth = 2.6;
        ctx.beginPath(); this.bolt.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke(); ctx.restore();
      }
      if (this.flash > 0) { ctx.fillStyle = `rgba(215,225,255,${0.5 * this.flash})`; ctx.fillRect(0, 0, W, H); }
      const nDrops = Math.round(this.drops.length * a.drops);
      for (let i = 0; i < nDrops; i++) {
        const d = this.drops[i];
        const dg = ctx.createRadialGradient(d.x - d.r * 0.3, d.y - d.r * 0.3, 0, d.x, d.y, d.r);
        dg.addColorStop(0, "rgba(255,255,255,.75)"); dg.addColorStop(1, "rgba(40,50,70,.35)");
        ctx.fillStyle = dg; ctx.beginPath(); ctx.ellipse(d.x, d.y, d.r * 0.85, d.r, 0, 0, 6.283); ctx.fill();
      }
    }

    _clouds(ctx, from, to, dark, a) {
      if (a.cloud < 0.02) return;
      const base = mix(mix([250, 250, 252], [120, 128, 140], a.storm * 0.8 + a.rain * 0.3), [40, 46, 60], dark);
      for (let i = from; i < to; i++) {
        const c = this.clouds[i];
        ctx.fillStyle = rgb(base, 0.75 * a.cloud);
        ctx.beginPath();
        for (let j = 0; j < 5; j++) {
          const ox = (j - 2) * 26 * c.s, oy = Math.sin(j * 1.7 + c.seed) * 8 * c.s;
          ctx.moveTo(c.x + ox + 30 * c.s, c.y + oy);
          ctx.arc(c.x + ox, c.y + oy, (22 + (j % 2) * 10) * c.s, 0, 6.283);
        }
        ctx.fill();
      }
    }
  }

  window.WeatherScene = WeatherScene;
})();
