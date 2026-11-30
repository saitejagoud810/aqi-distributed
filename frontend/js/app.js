/* Dashboard controller: data (live gateway or browser demo), scene, charts, controls. */
(function () {
  const $ = (s) => document.querySelector(s);
  const body = document.body;
  const CITY_KEYS = Object.keys(AQ.CITIES);
  const TICK_SECONDS = 3.5; // demo mode: one simulated hour every 3.5 s
  const LABEL = { sunny: "Sunny", rain: "Rainy", snow: "Snowy", fog: "Foggy", storm: "Thunderstorm" };
  const PRESET_DAYPART = { sunny: "morning", rain: "afternoon", snow: "evening", fog: "morning", storm: "night" };
  const HOUR_FMT = new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: "America/Chicago" });
  const TIME_FMT = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" });

  const state = {
    mode: "demo", running: true, selected: "carbondale", override: "auto",
    readings: Object.fromEntries(CITY_KEYS.map((c) => [c, []])),
    forecast: Object.fromEntries(CITY_KEYS.map((c) => [c, []])),
    averages: {}, queue: [], token: null, tickAcc: 0, model: "", ws: null, warn: "",
  };
  let mock = null;

  // ---------------- scene objects ----------------
  renderPeople();
  const weather = new WeatherScene($("#weather"), { onStrike });
  const timeline = new Charts.TimelineChart($("#timeline"));
  const bars = new Charts.HourlyBars($("#avgChart"));
  let photos = {}; // photo mode manifest (assets/scenes/manifest.json)

  function onStrike() {
    $("#flash").animate(
      [{ opacity: 0 }, { opacity: 0.85, offset: 0.08 }, { opacity: 0.15, offset: 0.25 }, { opacity: 0.6, offset: 0.35 }, { opacity: 0 }],
      { duration: 750, easing: "ease-out" });
    startle();
    timeline.flash();
    document.querySelectorAll(".glass, .pill").forEach((p) => { p.classList.remove("flash"); void p.offsetWidth; p.classList.add("flash"); });
  }

  // ---------------- helpers ----------------
  const daypartOf = (ts) => {
    const h = +HOUR_FMT.format(new Date(ts));
    return h >= 5 && h < 12 ? "morning" : h >= 12 && h < 17 ? "afternoon" : h >= 17 && h < 21 ? "evening" : "night";
  };
  const latest = (city) => state.readings[city][state.readings[city].length - 1];
  const cap = (s) => s[0].toUpperCase() + s.slice(1);

  const ICONS = {
    sunny: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
    rain: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M7 15a5 5 0 1 1 1-9.9A6 6 0 0 1 19 9a4 4 0 0 1-1 7.9"/><path d="M8 18l-1 3M12 18l-1 3M16 18l-1 3"/></svg>',
    snow: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2v20M4 7l16 10M20 7L4 17"/></svg>',
    fog: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 9h18M5 13h14M3 17h18"/></svg>',
    storm: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M7 14a5 5 0 1 1 1-9.9A6 6 0 0 1 19 8a4 4 0 0 1-1 7.9"/><path d="M13 12l-3 5h4l-3 5"/></svg>',
  };

  // ---------------- cards ----------------
  function buildCards() {
    $("#cards").innerHTML = CITY_KEYS.map((c) => `
      <button class="card" data-city="${c}" aria-label="${AQ.CITIES[c].name} air quality">
        <span class="icon">${ICONS.sunny}</span>
        <span class="txt">
          <span class="city">${AQ.CITIES[c].name}, ${AQ.CITIES[c].state}</span>
          <span class="line"><span class="aqi">AQI --</span><span class="cat">waiting…</span></span>
          <span class="meta"></span>
        </span>
      </button>`).join("");
    document.querySelectorAll(".card").forEach((el) => el.addEventListener("click", () => selectCity(el.dataset.city)));
  }

  function updateCards() {
    for (const c of CITY_KEYS) {
      const el = document.querySelector(`.card[data-city="${c}"]`);
      const r = latest(c);
      if (!r) { el.classList.toggle("selected", c === state.selected); continue; }
      const cat = AQ.category(r.aqi);
      el.className = `card ${cat.key}${c === state.selected ? " selected" : ""}`;
      el.querySelector(".aqi").textContent = `AQI ${r.aqi}`;
      el.querySelector(".cat").textContent = cat.name === "Unhealthy for Sensitive Groups" ? "Unhealthy for SG" : cat.name;
      el.querySelector(".cat").title = cat.name;
      const wx = r.weather || {};
      el.querySelector(".icon").innerHTML = ICONS[wx.condition] || ICONS.sunny;
      const avg = state.averages[c] ? ` · 24h avg ${state.averages[c].avg_aqi}` : "";
      const temp = wx.temp_c != null ? `${Math.round(wx.temp_c)}°C · ` : "";
      el.querySelector(".meta").textContent = `${temp}PM2.5 ${r.pm25.toFixed(1)} µg/m³${avg}`;
    }
  }

  // ---------------- scene ----------------
  function applyScene() {
    const r = latest(state.selected);
    const cond = state.override !== "auto" ? state.override : (r && r.weather && r.weather.condition) || "sunny";
    const daypart = state.override !== "auto" ? PRESET_DAYPART[cond] : r ? daypartOf(r.ts) : "morning";
    body.dataset.scene = cond;
    body.dataset.daypart = daypart;
    weather.setScene(cond, daypart);
    timeline.condition = cond;
    const city = AQ.CITIES[state.selected];
    $("#sceneTitle").textContent = `${LABEL[cond]} ${cap(daypart)} · ${city.name}, ${city.state}`;
    $("#timelineTitle").textContent = `- ${city.name}, last 24 h / next 6 h`;
    applyPhoto(cond);
  }

  function refreshCharts(slide) {
    timeline.setData(state.readings[state.selected], state.forecast[state.selected], { slide });
    const avg = state.averages[state.selected];
    bars.setData(state.readings[state.selected], avg ? avg.avg_aqi : null);
    $("#avgSummary").textContent = avg ? `24h avg ${avg.avg_aqi}` : "";
  }

  // ---------------- photo mode ----------------
  async function loadPhotoManifest() {
    if (!location.protocol.startsWith("http")) return;
    try { const r = await fetch("assets/scenes/manifest.json"); if (r.ok) photos = await r.json(); } catch (_) { photos = {}; }
  }
  function applyPhoto(cond) {
    const entry = photos[cond], img = $("#photo"), wc = $("#weather");
    if (entry && entry.src && !entry.broken) {
      if (img.dataset.src !== entry.src) {
        img.dataset.src = entry.src;
        img.onerror = () => { entry.broken = true; applyPhoto(cond); };
        img.src = `assets/scenes/${entry.src}`;
      }
      img.hidden = false; body.classList.add("photo"); weather.overlayOnly = true;
      const [x, y, w, h] = entry.window || [20, 4, 60, 42]; // window area in % of the image
      Object.assign(wc.style, { left: `${x}%`, top: `${y}%`, width: `${w}%`, height: `${h}%` });
    } else {
      img.hidden = true; body.classList.remove("photo"); weather.overlayOnly = false;
      wc.removeAttribute("style");
    }
  }

  function selectCity(city) {
    state.selected = city;
    timeline.setData([], []);
    timeline.restart(); bars.restart();
    refreshCharts(false);
    updateCards();
    applyScene();
  }

  // ---------------- events (same shape from WebSocket and demo) ----------------
  function handleEvents(events) {
    let selectedGotReading = false;
    for (const ev of events) {
      const d = ev.data;
      if (!state.readings[d.city]) continue;
      if (ev.type === "reading") {
        const arr = state.readings[d.city];
        if (arr.length && arr[arr.length - 1].ts >= d.ts) continue; // ignore duplicates / out-of-order
        arr.push(d);
        if (arr.length > 72) arr.shift();
        if (d.city === state.selected) selectedGotReading = true;
      } else if (ev.type === "prediction") {
        state.forecast[d.city] = d.forecast;
        state.model = d.model;
      }
    }
    if (state.mode === "demo") state.averages = mock.averages(24);
    else {
      scheduleAverages();
      // If the page loaded before the 48-hour backfill reached the database,
      // our local history is too short: fetch it again from the API.
      for (const c of CITY_KEYS) if (state.readings[c].length < 24) reloadHistory(c);
    }
    refreshCharts(selectedGotReading);
    updateCards();
    applyScene();
    renderStatus();
  }

  // ---------------- live mode ----------------
  async function api(path, opts = {}) {
    const headers = { "Content-Type": "application/json" };
    if (state.token) headers.Authorization = `Bearer ${state.token}`;
    const res = await fetch(path, { ...opts, headers });
    if (res.status === 401) { await login(); return api(path, opts); }
    if (res.status === 503) { state.warn = "circuit open / service busy"; renderStatus(); }
    if (!res.ok) throw Object.assign(new Error(`${res.status} ${path}`), { status: res.status });
    state.warn = "";
    return res.json();
  }

  function login() {
    return new Promise((resolve) => {
      const dlg = $("#login"), form = $("#loginForm");
      form.onsubmit = async (e) => {
        e.preventDefault();
        const fd = new FormData(form);
        const res = await fetch("/api/login", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username: fd.get("username"), password: fd.get("password") }) });
        if (!res.ok) { $("#loginError").textContent = "Wrong username or password."; return; }
        state.token = (await res.json()).token;
        try { sessionStorage.setItem("aqi-token", state.token); } catch (_) { /* storage unavailable */ }
        dlg.close(); resolve();
      };
      if (!dlg.open) dlg.showModal();
    });
  }

  const historyLoading = {};
  async function reloadHistory(city) {
    if (historyLoading[city] && Date.now() - historyLoading[city] < 10000) return; // at most every 10 s
    historyLoading[city] = Date.now();
    try {
      const rows = (await api(`/api/history/${city}?limit=48`)).readings;
      if (rows.length > state.readings[city].length) {
        state.readings[city] = rows;
        refreshCharts(false); updateCards(); applyScene();
      }
    } catch (_) { /* shown in status */ }
  }

  let avgTimer = null;
  function scheduleAverages() {
    if (avgTimer) return;
    avgTimer = setTimeout(async () => {
      avgTimer = null;
      try { state.averages = (await api("/api/averages?hours=24")).averages; refreshCharts(false); updateCards(); } catch (_) { /* shown in status */ }
    }, 1500);
  }

  async function loadLive() {
    await Promise.all(CITY_KEYS.map(async (c) => {
      try { state.readings[c] = (await api(`/api/history/${c}?limit=48`)).readings; } catch (_) { state.readings[c] = []; }
      try { const f = await api(`/api/forecast/${c}`); state.forecast[c] = f.forecast; state.model = f.model; } catch (_) { state.forecast[c] = []; }
    }));
    try { state.averages = (await api("/api/averages?hours=24")).averages; } catch (_) { state.averages = {}; }
    refreshCharts(false); updateCards(); applyScene(); renderStatus();
  }

  function connectWS() {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${proto}://${location.host}/ws?token=${encodeURIComponent(state.token || "")}`);
    state.ws = ws;
    let ping;
    ws.onopen = () => { renderStatus(); ping = setInterval(() => ws.readyState === 1 && ws.send("ping"), 25000); };
    ws.onmessage = (m) => {
      const ev = JSON.parse(m.data);
      if (state.running) handleEvents([ev]); else state.queue.push(ev); // paused: buffer, apply on Run
    };
    ws.onclose = (e) => {
      clearInterval(ping); renderStatus();
      if (e.code === 4401) login().then(connectWS);
      else setTimeout(connectWS, 3000);
    };
  }

  function renderStatus() {
    const el = $("#status"), txt = $("#statusText");
    el.classList.remove("live", "warn");
    if (state.mode === "demo") { txt.textContent = "DEMO · simulated in browser"; return; }
    const wsOk = state.ws && state.ws.readyState === 1;
    if (state.warn || !wsOk) { el.classList.add("warn"); txt.textContent = state.warn || "reconnecting…"; return; }
    el.classList.add("live");
    // Say plainly where the numbers come from and whether the clock is real.
    const r = latest(state.selected);
    let data = "";
    if (r) {
      const ahead = (new Date(r.ts) - Date.now()) / 3600e3;
      if (String(r.source).startsWith("openaq")) data = "real OpenAQ data";
      else if (r.source === "open-meteo") data = "real data (Open-Meteo)";
      else data = ahead > 1.5 ? "simulated, fast clock" : "simulated, real clock";
    }
    txt.textContent = `LIVE · ${data || "waiting for data"} · ${state.model || "…"}`;
    $("#status").title = r ? `Latest reading: ${new Date(r.ts).toLocaleString()} (source: ${r.source})` : "";
  }

  // ---------------- demo mode ----------------
  function loadDemo() {
    mock = mock || new AQ.MockBackend();
    for (const c of CITY_KEYS) { state.readings[c] = mock.history(c, 48); state.forecast[c] = mock.forecast(c).forecast; }
    state.averages = mock.averages(24);
    state.model = "browser-demo";
    refreshCharts(false); updateCards(); applyScene(); renderStatus();
  }

  // ---------------- controls ----------------
  function setRunning(run) {
    state.running = run;
    body.classList.toggle("paused", !run);
    $("#btnRun").setAttribute("aria-pressed", String(run));
    $("#btnPause").setAttribute("aria-pressed", String(!run));
    if (run && state.queue.length) { const q = state.queue; state.queue = []; handleEvents(q); }
  }
  $("#btnRun").addEventListener("click", () => setRunning(true));
  $("#btnPause").addEventListener("click", () => setRunning(false));
  $("#btnReset").addEventListener("click", async () => {
    state.queue = []; state.tickAcc = 0;
    weather.reset(); timeline.setData([], []); timeline.restart(); bars.restart();
    if (state.mode === "demo") { mock.reset(); loadDemo(); } else await loadLive();
    setRunning(true);
  });
  document.querySelectorAll(".chip").forEach((chip) => chip.addEventListener("click", () => {
    state.override = chip.dataset.weather;
    document.querySelectorAll(".chip").forEach((c) => c.classList.toggle("active", c === chip));
    applyScene();
  }));
  document.addEventListener("keydown", (e) => {
    if (e.target.closest("input, dialog")) return;
    if (e.code === "Space") { e.preventDefault(); setRunning(!state.running); }
    if (e.key === "r" || e.key === "R") $("#btnReset").click();
  });

  // ---------------- layout: scale the 1600x900 stage ----------------
  function layout() {
    const narrow = window.innerWidth < 900;
    body.classList.toggle("narrow", narrow);
    const hud = $("#hud"), mob = $("#mobileHud");
    const panels = ["#titlePill", "#scenePill", "#cards", "#controls", "#timelinePanel", "#avgPanel"].map((s) => $(s));
    const target = narrow ? mob : hud;
    if (panels[0].parentElement !== target) panels.forEach((p) => target.appendChild(p));
    const vw = document.documentElement.clientWidth;
    const scale = narrow ? vw / 1600 : Math.min(vw / 1600, window.innerHeight / 900);
    const vp = $("#viewport");
    vp.style.width = `${1600 * scale}px`; vp.style.height = `${900 * scale}px`;
    $("#stage").style.transform = `scale(${scale})`;
    const dpr = window.devicePixelRatio || 1;
    const px = narrow ? dpr : dpr * scale;
    timeline.resize(px); bars.resize(px);
    const wc = $("#weather"), ws = Math.min(2, Math.max(1, dpr * scale));
    wc.width = Math.round(960 * ws); wc.height = Math.round(420 * ws);
    weather.draw(); timeline.draw(); bars.draw();
  }
  window.addEventListener("resize", layout);

  // ---------------- main loop ----------------
  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (state.running) {
      if (state.mode === "demo") {
        state.tickAcc += dt;
        if (state.tickAcc >= TICK_SECONDS) { state.tickAcc = 0; handleEvents(mock.tick()); }
      }
      weather.update(dt); timeline.update(dt); bars.update(dt);
      weather.draw(); timeline.draw(); bars.draw();
    } else if (timeline.dirty) {
      timeline.draw(); // hover tooltips still work while paused
    }
    requestAnimationFrame(frame);
  }

  // ---------------- boot ----------------
  async function boot() {
    buildCards();
    layout();
    await loadPhotoManifest();
    const forceDemo = new URLSearchParams(location.search).has("demo");
    let cfg = null;
    if (!forceDemo && location.protocol.startsWith("http")) {
      try {
        const ctl = new AbortController(); setTimeout(() => ctl.abort(), 2000);
        const res = await fetch("/api/config", { signal: ctl.signal });
        if (res.ok) cfg = await res.json();
      } catch (_) { cfg = null; }
    }
    if (cfg) {
      state.mode = "live";
      try { state.token = sessionStorage.getItem("aqi-token"); } catch (_) { state.token = null; }
      if (cfg.auth_enabled && !state.token) await login();
      await loadLive();
      connectWS();
    } else {
      loadDemo();
    }
    layout();
    requestAnimationFrame(frame);
  }
  boot();
})();
