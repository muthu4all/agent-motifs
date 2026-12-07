/* M3 · Budget Fuse · simulation
   Sixteen agents in four teams run through one night, 7 PM to 7 AM. A few fall into loops: a retry loop on a
   failing tool, a planner that re-plans forever, two agents that keep asking each other questions.
   Motif off: the gateway counts requests and lets everything through until morning. Motif on: a fuse outside
   the agents counts spend, call rate and repeated calls per agent, plus spend per team. When it trips, the agent
   stops and the owner gets one alert. The fuse either stays off until a person resets it, or resets itself after
   an hour, to show why the latch matters. A fuse set too tight also stops legitimate work, and that is counted.
   Seeded; every number is illustrative. */
(function () {
  "use strict";
  var M = window.Motifs, root = document.getElementById("sim-bf");
  if (!M || !root) return;

  var NIGHT = 720, SPEED = 24; // minutes in the night; simulated minutes per second of playback
  var TEAMS = [
    { name: "Month-end close", city: "Toronto", agents: ["recon", "match", "accruals", "fx-rates"] },
    { name: "Customer support", city: "Singapore", agents: ["triage", "refunds", "replies", "kb-update"] },
    { name: "Procurement", city: "Berlin", agents: ["po-check", "vendors", "quotes", "contracts"] },
    { name: "Data and reports", city: "Nairobi", agents: ["etl-watch", "dashboards", "forecast", "summaries"] }
  ];
  var AG = [];
  TEAMS.forEach(function (tm, ti) { tm.agents.forEach(function (n) { AG.push({ name: n, team: ti }); }); });
  var N = AG.length, TEAM_CAP = 400, SAME = 20, HOT = 15, HOTMIN = 5;

  // loop incidents, in the order the "loops tonight" knob adds them
  var LOOPS = [
    { agents: [1], kind: "retry", start: 40, tool: "vendor lookup" },
    { agents: [14], kind: "replan", start: 200 },
    { agents: [4, 5], kind: "pingpong", start: 330 },
    { agents: [11], kind: "replan", start: 255 },
    { agents: [7], kind: "retry", start: 430, tool: "search index" }
  ];
  var PROFILE = { // calls a minute, and cost per call as the conversation grows (m = minutes into the loop)
    retry: { calls: 4, cost: function (m) { return Math.min(0.45, 0.03 * (1 + m / 20)); } },
    replan: { calls: 2, cost: function (m) { return Math.min(0.96, 0.08 * (1 + m / 25)); } },
    pingpong: { calls: 18, cost: function (m) { return Math.min(0.024, 0.004 * (1 + m / 60)); } }
  };

  // normal work: seeded tasks per agent, plus two legitimately heavy jobs
  var TASKS = (function () {
    var r = M.rng(7031), out = [];
    AG.forEach(function (a, i) {
      var list = [], n = r.int(14, 22);
      for (var k = 0; k < n; k++) {
        var s = r.int(0, 690), d = r.int(6, 30);
        list.push({ s: s, e: Math.min(NIGHT, s + d), r: 0.6 + r() * 1.9, c: 0.015 + r() * 0.045 });
      }
      if (a.name === "recon") for (var j = 0; j < 7; j++) list.push({ s: 340 + j * 30, e: 370 + j * 30, r: 10, c: 0.055, big: "the month-end reconciliation" });
      if (a.name === "dashboards") for (var q = 0; q < 3; q++) list.push({ s: 600 + q * 20, e: 620 + q * 20, r: 8, c: 0.12, big: "the morning dashboard refresh" });
      list.sort(function (x, y) { return x.s - y.s; });
      out.push(list);
    });
    return out;
  })();

  var st = { mode: "off", after: "latch", fuse: 150, loops: 3, t: 0, done: false, started: false };
  var el = function (s) { return root.querySelector(s); };
  var canvas = el("canvas"), G = null, C = M.colors();
  var cnt = { usd: el("[data-c=usd]"), waste: el("[data-c=waste]"), calls: el("[data-c=calls]"), trips: el("[data-c=trips]"), blocked: el("[data-c=blocked]") };
  var playBtn = el("[data-act=play]");

  function clock(m) {
    m = Math.max(0, Math.min(NIGHT, Math.round(m)));
    var h = (19 + Math.floor(m / 60)) % 24, mm = m % 60, ap = h >= 12 ? "PM" : "AM", h12 = h % 12 || 12;
    return h12 + ":" + (mm < 10 ? "0" : "") + mm + " " + ap;
  }
  function usd(d) { return d < 10 ? M.money(d * 100) : M.money0(d * 100); }

  /* ---------- the night, minute by minute ---------- */
  function run(mode, after, fuse, nLoops) {
    var on = mode === "on", auto = on && after === "auto";
    var loopOf = {}, active = LOOPS.slice(0, nLoops);
    active.forEach(function (L, li) { L.agents.forEach(function (a) { loopOf[a] = { L: L, li: li }; }); });
    var A = AG.map(function () { return { tripped: false, tripAt: -1, win: 0, streak: 0, hot: 0, lm: 0, total: 0, loopSpend: 0, trips: 0, resets: 0, firstTrip: -1, reason: "" }; });
    var T = TEAMS.map(function () { return { tripped: false, tripAt: -1, win: 0, trips: 0 }; });
    var lane = AG.map(function () { return { spend: new Float32Array(NIGHT), kind: new Uint8Array(NIGHT) }; }); // kind 1 work, 2 loop, 3 stopped
    var cum = { usd: new Float64Array(NIGHT + 1), waste: new Float64Array(NIGHT + 1), calls: new Float64Array(NIGHT + 1), trips: new Uint16Array(NIGHT + 1), blocked: new Uint16Array(NIGHT + 1) };
    var tstate = TASKS.map(function (l) { return l.map(function () { return 0; }); }); // 0 pending, 1 done, 2 blocked, 3 stuck
    var ev = [], usdT = 0, wasteT = 0, callsT = 0, tripsT = 0, blockedT = 0;
    function log(m, a, type, text) { ev.push({ m: m, a: a, type: type, text: text }); }
    function trip(m, a, reason, text) {
      var s = A[a]; s.tripped = true; s.tripAt = m; s.trips++; tripsT++; if (s.firstTrip < 0) { s.firstTrip = m; s.reason = reason; }
      log(m + 1, a, loopOf[a] ? "trip" : "tripok", text);
    }
    for (var m = 0; m < NIGHT; m++) {
      if (auto) {
        A.forEach(function (s, a) { if (s.tripped && m >= s.tripAt + 60) { s.tripped = false; s.win = 0; s.streak = 0; s.hot = 0; s.resets++; log(m, a, "reset", "The fuse reset itself after an hour"); } });
        T.forEach(function (s, ti) { if (s.tripped && m >= s.tripAt + 60) { s.tripped = false; s.win = 0; log(m, -1 - ti, "reset", "The team fuse reset itself after an hour"); } });
      }
      active.forEach(function (L) {
        if (L.start === m) L.agents.forEach(function (a, k) {
          var txt = L.kind === "retry" ? "Starts looping: the " + L.tool + " tool returns an error, and the agent retries" :
            L.kind === "replan" ? "Starts looping: the planner decides its plan is incomplete and plans again" :
            "Starts looping: asks " + AG[L.agents[1 - k]].name + " a question, and every answer brings another question";
          log(m, a, "loop", txt + (on ? "" : ". Nobody is told."));
        });
      });
      for (var a = 0; a < N; a++) {
        var s = A[a], lo = loopOf[a], inLoop = lo && m >= lo.L.start, tm = T[AG[a].team];
        var stopped = on && (s.tripped || tm.tripped);
        if (lo && lo.L.kind === "pingpong" && on) lo.L.agents.forEach(function (b) { if (A[b].tripped) stopped = true; });
        var calls = 0, cost = 0, tasks = TASKS[a];
        for (var k = 0; k < tasks.length; k++) {
          var tk = tasks[k];
          if (tk.s > m || tk.e <= m || tstate[a][k] > 1) continue;
          if (inLoop) { tstate[a][k] = 3; continue; }
          if (stopped) { tstate[a][k] = 2; blockedT++; continue; }
          calls += tk.r; cost += tk.r * tk.c;
          if (m === tk.e - 1) tstate[a][k] = 1;
        }
        if (stopped) { lane[a].kind[m] = 3; s.hot = 0; }
        else {
          if (inLoop) {
            var P = PROFILE[lo.L.kind]; calls = P.calls; cost = P.calls * P.cost(s.lm); s.lm++;
            s.streak = lo.L.kind === "retry" ? s.streak + calls : 0; s.loopSpend += cost; wasteT += cost;
            lane[a].kind[m] = 2;
            if (!on && (m - lo.L.start) % 120 === 119) log(m, a, "still", "Still looping. " + usd(s.loopSpend) + " spent on this loop so far");
          } else { s.streak = 0; if (calls > 0) lane[a].kind[m] = 1; }
          lane[a].spend[m] = cost; s.total += cost; s.win += cost; tm.win += cost;
          usdT += cost; callsT += calls;
          if (on) {
            s.hot = calls > HOT ? s.hot + 1 : 0;
            if (s.streak >= SAME) trip(m, a, "same", "Fuse tripped: the same call " + SAME + " times in a row. One alert to the owner");
            else if (s.hot >= HOTMIN) trip(m, a, "rate", "Fuse tripped: over " + HOT + " calls a minute for " + HOTMIN + " minutes. One alert to the owner");
            else if (s.win >= fuse) trip(m, a, "spend", "Fuse tripped: " + usd(fuse) + " spent" + (auto ? " since the last reset" : " tonight") + ". One alert to the owner");
          }
        }
      }
      if (on) T.forEach(function (tm, ti) {
        if (!tm.tripped && tm.win >= TEAM_CAP) { tm.tripped = true; tm.tripAt = m; tm.trips++; tripsT++; log(m + 1, -1 - ti, "team", "Team fuse tripped: " + usd(TEAM_CAP) + " spent by the team" + (auto ? " since the last reset" : "") + ". The whole team stops. One alert"); }
      });
      cum.usd[m + 1] = usdT; cum.waste[m + 1] = wasteT; cum.calls[m + 1] = callsT; cum.trips[m + 1] = tripsT; cum.blocked[m + 1] = blockedT;
    }
    var alerts = tripsT;
    log(NIGHT, -9, "morning", on ? "The owners read " + M.int(alerts) + " alert" + (alerts === 1 ? "" : "s") + " and reset what's safe" : "Someone opens the bill: " + usd(usdT) + " for the night");
    ev.sort(function (x, y) { return x.m - y.m; });
    var stuck = 0; tstate.forEach(function (l) { l.forEach(function (v) { if (v === 3) stuck++; }); });
    return { mode: mode, after: after, fuse: fuse, loops: nLoops, A: A, T: T, lane: lane, cum: cum, ev: ev, loopOf: loopOf, tstate: tstate, stuck: stuck };
  }

  var R = null, OFF = null;
  function compute() {
    R = run(st.mode, st.after, st.fuse, st.loops);
    OFF = st.mode === "off" ? R : run("off", "latch", st.fuse, st.loops);
    if (G) bucket();
  }
  function at(arr, t) { return arr[Math.max(0, Math.min(NIGHT, Math.floor(t)))]; }

  /* ---------- layout ---------- */
  function layout() {
    var w = canvas.parentNode.clientWidth, wide = w >= 900;
    var rowH = wide ? 22 : 19, headH = wide ? 26 : 24, teamH = headH + 4 * rowH;
    var H = wide ? 64 + 4 * teamH + 62 : 304 + 4 * teamH + 66;
    G = M.fit(canvas, H);
    var W = G.w, L = {};
    L.wide = wide; L.rowH = rowH; L.headH = headH; L.teamH = teamH;
    if (wide) {
      L.RX = W - 350; L.top = 58; L.nameX = 20; L.laneX = 112; L.laneX2 = L.RX - 124; L.statX = L.RX - 34;
      L.chart = { x: L.RX + 64, y: 172, w: W - 24 - (L.RX + 64), h: 160 };
    } else {
      L.top = 300; L.nameX = 6; L.laneX = 98; L.laneX2 = W - 86; L.statX = W - 4;
      L.chart = { x: 62, y: 132, w: W - 72, h: 128 };
    }
    L.axisY = L.top + 4 * teamH + 18;
    G.L = L;
    bucket();
  }
  function rowY(a) { var L = G.L, ti = AG[a].team, j = a % 4; return L.top + ti * L.teamH + L.headH + j * L.rowH; }
  // per-pixel columns for each lane: kind and height, recomputed when the layout or the run changes
  function bucket() {
    var L = G.L, cols = Math.max(1, Math.floor(L.laneX2 - L.laneX)), mpp = NIGHT / cols;
    G.cols = cols; G.mpp = mpp;
    G.lanes = R.lane.map(function (ln) { return colsOf(ln, cols, mpp); });
    G.plan = OFF.lane.map(function (ln, a) { return colsOf(planLane(a), cols, mpp); });
  }
  function planLane(a) { // the work scheduled for an agent, drawn faintly before the run starts
    var sp = new Float32Array(NIGHT), kd = new Uint8Array(NIGHT);
    TASKS[a].forEach(function (tk) { for (var m = tk.s; m < tk.e; m++) { sp[m] += tk.r * tk.c; kd[m] = 1; } });
    return { spend: sp, kind: kd };
  }
  function colsOf(ln, cols, mpp) {
    var kind = new Uint8Array(cols), h = new Float32Array(cols), end = new Float32Array(cols);
    for (var i = 0; i < cols; i++) {
      var m0 = Math.floor(i * mpp), m1 = Math.max(m0 + 1, Math.floor((i + 1) * mpp)), k = 0, s = 0, n = 0;
      for (var m = m0; m < m1 && m < NIGHT; m++) { var kk = ln.kind[m]; if (kk === 2 || (kk === 3 && k !== 2) || (kk === 1 && k === 0)) k = kk; s += ln.spend[m]; n++; }
      kind[i] = k; h[i] = n ? s / n : 0; end[i] = m1;
    }
    return { kind: kind, h: h, end: end };
  }

  /* ---------- drawing ---------- */
  function text(ctx, s, x, y, size, color, weight, align, font) { ctx.font = (weight || 600) + " " + size + "px " + (font || C.sans); ctx.fillStyle = color; ctx.textAlign = align || "center"; ctx.textBaseline = "middle"; ctx.fillText(s, x, y); }

  function draw() {
    if (!G) layout();
    var ctx = G.ctx, W = G.w, H = G.h, L = G.L, t = st.t, on = st.mode === "on", auto = st.after === "auto";
    var pre = !st.started && !M.reduced;
    ctx.clearRect(0, 0, W, H);
    var title = on ? (auto ? "Motif on, but each fuse resets itself after an hour" : "Motif on: fuses outside the agents, off until a person resets") : "Motif off: the gateway counts requests and lets everything through";
    if (L.wide) text(ctx, title, 20, 28, 17, on ? (auto ? C.amberInk : C.teal) : C.red, 650, "left");
    else {
      var tw = on ? (auto ? ["Motif on, but each fuse", "resets itself after an hour"] : ["Motif on: fuses latch", "until a person resets them"]) : ["Motif off: the gateway", "lets everything through"];
      text(ctx, tw[0], W / 2, 16, 15, on ? (auto ? C.amberInk : C.teal) : C.red, 650); text(ctx, tw[1], W / 2, 37, 15, on ? (auto ? C.amberInk : C.teal) : C.red, 650);
    }
    // clock and spend so far
    var spent = pre ? 0 : at(R.cum.usd, t);
    if (L.wide) {
      text(ctx, clock(t), L.RX, 72, 34, C.ink, 650, "left", C.mono);
      text(ctx, pre ? "the night ahead" : "spent so far: " + usd(spent), L.RX + 2, 104, 15, C.ink2, 500, "left");
    } else {
      text(ctx, clock(t), 6, 68, 26, C.ink, 650, "left", C.mono);
      text(ctx, pre ? "the night ahead" : "spent: " + usd(spent), W - 6, 68, 15, C.ink2, 600, "right");
    }
    drawChart(ctx, pre);
    // hour grid
    var hours = (L.wide || W >= 600) ? [0, 120, 240, 360, 480, 600, 720] : [0, 360, 720];
    hours.forEach(function (m) {
      var x = L.laneX + (L.laneX2 - L.laneX) * m / NIGHT;
      ctx.fillStyle = C.rule; ctx.fillRect(Math.round(x), L.top + 4, 1, L.axisY - L.top - 14);
      text(ctx, clock(m).replace(":00", ""), x, L.axisY, 14, C.ink2, 500, m === 0 ? "left" : (m === NIGHT ? "right" : "center"));
    });
    // lanes
    var cols = G.cols, lw = (L.laneX2 - L.laneX) / cols, laneH = L.rowH - 8;
    TEAMS.forEach(function (tm, ti) {
      var y = L.top + ti * L.teamH + L.headH / 2 + 2, tripped = false;
      if (!pre) R.ev.forEach(function (e) { if (e.a === -1 - ti && e.m <= t) { if (e.type === "team") tripped = true; else if (e.type === "reset") tripped = false; } });
      text(ctx, tm.name + " · " + tm.city, L.nameX, y, L.wide ? 15 : 14, C.ink, 650, "left");
      if (tripped) text(ctx, "team fuse tripped", L.statX, y, 14, C.teal, 650, "right");
    });
    var paths = { 1: new Path2D(), 2: new Path2D(), 3: new Path2D(), p: new Path2D() };
    for (var a = 0; a < N; a++) {
      var y0 = rowY(a), yc = y0 + L.rowH / 2, src = G.lanes[a], plan = G.plan[a];
      text(ctx, AG[a].name, L.laneX - (L.wide ? 10 : 7), yc, L.wide ? 14 : 13.5, C.ink2, 500, "right", C.mono);
      ctx.fillStyle = C.sheet2; ctx.fillRect(L.laneX, yc - laneH / 2, L.laneX2 - L.laneX, laneH);
      for (var i = 0; i < cols; i++) {
        var x = L.laneX + i * lw;
        if (pre || src.end[i] > t + 0.001) { // not reached yet: faint plan of the scheduled work
          if (pre && plan.kind[i]) { var ph = Math.max(3, Math.min(laneH, 3 + (laneH - 3) * plan.h[i] / 0.9)); paths.p.rect(x, yc + laneH / 2 - ph, lw + 0.4, ph); }
          continue;
        }
        var k = src.kind[i];
        if (!k) continue;
        if (k === 1) { var hh = Math.max(3, Math.min(laneH, 3 + (laneH - 3) * src.h[i] / 0.9)); paths[1].rect(x, yc + laneH / 2 - hh, lw + 0.4, hh); }
        else paths[k].rect(x, yc - laneH / 2, lw + 0.4, laneH);
      }
    }
    ctx.globalAlpha = 0.28; ctx.fillStyle = C.amber; ctx.fill(paths.p); ctx.globalAlpha = 1;
    ctx.fillStyle = C.grayAlpha || C.gray; ctx.globalAlpha = 0.45; ctx.fill(paths[3]); ctx.globalAlpha = 1;
    ctx.fillStyle = C.amber; ctx.fill(paths[1]);
    ctx.fillStyle = C.red; ctx.fill(paths[2]);
    // trip marks and per-agent status: a small breaker and the agent's spend
    for (a = 0; a < N; a++) {
      var yy = rowY(a) + L.rowH / 2, s = R.A[a], trips = pre ? [] : R.ev.filter(function (e) { return e.a === a && (e.type === "trip" || e.type === "tripok") && e.m <= t; });
      trips.forEach(function (e) { var x = L.laneX + (L.laneX2 - L.laneX) * Math.min(NIGHT, e.m) / NIGHT; ctx.fillStyle = C.teal; ctx.fillRect(x - 1.5, yy - laneH / 2 - 3, 3, laneH + 6); });
      var isOff = !pre && on && stoppedAt(a, t), sp = pre ? 0 : spendTo(a, t), looping = !pre && R.loopOf[a] && t >= R.loopOf[a].L.start;
      breaker(ctx, L.laneX2 + (L.wide ? 18 : 13), yy, on, isOff);
      text(ctx, pre ? "" : usd(sp), L.statX, yy, 14, looping ? C.red : C.ink, looping ? 650 : 500, "right", C.mono);
    }
    // now line
    if (!pre && t < NIGHT) { var nx = L.laneX + (L.laneX2 - L.laneX) * t / NIGHT; ctx.fillStyle = C.ink; ctx.fillRect(nx - 1, L.top + 4, 2, L.axisY - L.top - 14); }
    // legend or prompt
    var ly = H - 16;
    if (pre) text(ctx, "Press Play to run the night, 7 PM to 7 AM", L.wide ? (L.laneX + L.laneX2) / 2 : W / 2, ly, 15, C.ink2, 600);
    else if (L.wide) text(ctx, "Amber: normal work · red: a loop · gray: stopped by a fuse · teal mark: the fuse trips", 20, ly, 14, C.ink2, 500, "left");
    else text(ctx, "Amber: work · red: loop · gray: stopped", W / 2, ly, 14, C.ink2, 500);
    if (L.wide) fuseCard(ctx);
    updateCounters(pre ? 0 : t, pre);
    panels(pre ? -1 : t);
  }
  function stoppedAt(a, t) { var m = Math.min(NIGHT - 1, Math.floor(t)); return R.lane[a].kind[m] === 3 && m <= t; }
  function spendTo(a, t) { var s = 0, ln = R.lane[a].spend, n = Math.min(NIGHT, Math.floor(t)); for (var m = 0; m < n; m++) s += ln[m]; return s; }
  function breaker(ctx, x, y, on, off) {
    var w = 12, h = 18;
    M.roundRect(ctx, x - w / 2, y - h / 2, w, h, 3); ctx.lineWidth = 1.5;
    if (!on) { ctx.strokeStyle = C.rule2; ctx.setLineDash([2, 2]); ctx.stroke(); ctx.setLineDash([]); return; }
    ctx.fillStyle = off ? C.tealSoft : C.sheet; ctx.fill(); ctx.strokeStyle = C.teal; ctx.stroke();
    ctx.fillStyle = off ? C.red : C.teal; ctx.fillRect(x - 3, off ? y : y - 7, 6, 7);
  }
  function drawChart(ctx, pre) {
    var L = G.L, c = L.chart, t = st.t, on = st.mode === "on";
    var top = Math.max(OFF.cum.usd[NIGHT], R.cum.usd[NIGHT], 50) * 1.12, ticks = niceTicks(top);
    text(ctx, "Dollars spent since 7 PM", L.wide ? c.x - 64 : 6, c.y - (L.wide ? 22 : 30), 15, C.ink, 650, "left");
    ticks.forEach(function (v) { var y = c.y + c.h - c.h * v / top; ctx.fillStyle = C.rule; ctx.fillRect(c.x, Math.round(y), c.w, 1); text(ctx, M.money0(v * 100), c.x - 8, y, 13.5, C.ink2, 500, "right", C.mono); });
    function curve(run, upto, color, dash, wdt) {
      ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = wdt; if (dash) ctx.setLineDash(dash); ctx.beginPath();
      for (var m = 0; m <= upto; m += 4) { var x = c.x + c.w * m / NIGHT, y = c.y + c.h - c.h * run.cum.usd[m] / top; if (m) ctx.lineTo(x, y); else ctx.moveTo(x, y); }
      var xe = c.x + c.w * upto / NIGHT, ye = c.y + c.h - c.h * at(run.cum.usd, upto) / top; ctx.lineTo(xe, ye); ctx.stroke(); ctx.restore();
      return [xe, ye];
    }
    var offEnd = OFF.cum.usd[NIGHT];
    if (pre || on) { // the night without a fuse, as a ghost
      var g = curve(OFF, NIGHT, on ? C.ink2 : C.red, [6, 6], 2);
      text(ctx, (on ? "no fuse: " : "") + usd(offEnd), Math.min(g[0], c.x + c.w) - 4, g[1] - 13, 14, on ? C.ink2 : C.red, 650, "right", C.mono);
    }
    if (!pre) {
      var e = curve(R, Math.min(NIGHT, t), on ? (st.after === "auto" ? C.amberInk : C.teal) : C.red, null, 3);
      ctx.beginPath(); ctx.arc(e[0], e[1], 4.5, 0, Math.PI * 2); ctx.fillStyle = on ? (st.after === "auto" ? C.amberInk : C.teal) : C.red; ctx.fill();
      if (on && t >= NIGHT) text(ctx, usd(R.cum.usd[NIGHT]), Math.min(e[0], c.x + c.w) - 4, e[1] - 14, 14, st.after === "auto" ? C.amberInk : C.teal, 650, "right", C.mono);
    }
    ctx.fillStyle = C.ink2; ctx.fillRect(c.x, c.y + c.h, c.w, 1.5);
  }
  function niceTicks(top) {
    var steps = [50, 100, 250, 500, 1000, 2000], step = steps[steps.length - 1];
    for (var i = 0; i < steps.length; i++) if (top / steps[i] <= 4) { step = steps[i]; break; }
    var out = []; for (var v = 0; v <= top; v += step) out.push(v); return out;
  }
  function fuseCard(ctx) {
    var L = G.L, x = L.RX, y = L.chart.y + L.chart.h + 40, on = st.mode === "on", auto = st.after === "auto";
    text(ctx, on ? "The fuse, set outside the agents" : "No fuse", x, y, 15, on ? C.teal : C.red, 650, "left");
    var lines = on ? ["Per agent: " + usd(st.fuse) + (auto ? " since the last reset" : " a night"), "The same call " + SAME + " times in a row", "Over " + HOT + " calls a minute for " + HOTMIN + " min", "Per team: " + usd(TEAM_CAP) + (auto ? " since the last reset" : " a night"),
      auto ? "After a trip: back on in an hour" : "After a trip: off until a person resets"] :
      ["The gateway counts requests,", "not dollars or repeats.", "Every call goes through", "until someone looks in the morning."];
    lines.forEach(function (s, i) { text(ctx, s, x, y + 28 + i * 24, 14.5, i === lines.length - 1 && on ? (auto ? C.amberInk : C.teal) : C.ink2, i === lines.length - 1 && on ? 650 : 500, "left"); });
  }
  function updateCounters(t, pre) {
    var c = R.cum;
    cnt.usd.textContent = usd(pre ? 0 : at(c.usd, t)); cnt.waste.textContent = usd(pre ? 0 : at(c.waste, t));
    cnt.calls.textContent = M.int(pre ? 0 : at(c.calls, t)); cnt.trips.textContent = M.int(pre ? 0 : at(c.trips, t)); cnt.blocked.textContent = M.int(pre ? 0 : at(c.blocked, t));
  }

  /* ---------- the night log and the latest incident ---------- */
  var logBody = document.querySelector("#bf-log tbody"), explain = document.getElementById("bf-explain"), lastShown = -2;
  function who(a) { return a >= 0 ? AG[a].name : (a === -9 ? "everyone" : TEAMS[-1 - a].name); }
  function panels(t) {
    var evs = t < 0 ? [] : R.ev.filter(function (e) { return e.m <= t; });
    if (evs.length === lastShown) return; lastShown = evs.length;
    var rows = evs.slice(-8).reverse().map(function (e) {
      var cls = { loop: "bad", still: "bad", trip: "ref", tripok: "warn", team: "warn", reset: "warn", morning: e.a === -9 && st.mode === "off" ? "bad" : "ok" }[e.type] || "ok";
      return '<tr class="' + cls + '"><td class="k">' + clock(e.m) + '</td><td class="k ag">' + who(e.a) + '</td><td><span class="who-sm">' + who(e.a) + ": </span>" + e.text + "</td></tr>";
    });
    logBody.innerHTML = rows.length ? rows.join("") : '<tr class="empty"><td colspan="3" class="note">The log fills as the night goes on.</td></tr>';
    var pick = null;
    for (var i = evs.length - 1; i >= 0; i--) if (evs[i].a >= 0) { pick = evs[i]; break; }
    if (!pick) { explain.innerHTML = '<p class="note">Nothing has gone wrong yet. When an agent starts looping or a fuse trips, it is explained here.</p>'; return; }
    explain.innerHTML = explainOne(pick.a, t);
  }
  function explainOne(a, t) {
    var s = R.A[a], lo = R.loopOf[a], on = st.mode === "on", auto = st.after === "auto", tm = TEAMS[AG[a].team];
    var h = '<div class="title">' + AG[a].name + " · " + tm.name + ", " + tm.city + "</div>";
    var tripsSoFar = R.ev.filter(function (e) { return e.a === a && (e.type === "trip" || e.type === "tripok") && e.m <= t; });
    var spent = spendTo(a, t);
    if (!lo) { // a healthy agent stopped by a fuse set too tight
      var big = TASKS[a].filter(function (k) { return k.big; })[0], blocked = 0;
      R.tstate[a].forEach(function (v, k) { if (v === 2 && TASKS[a][k].s <= t) blocked++; });
      h += "<p>" + AG[a].name + " was doing legitimate work" + (big ? ": " + big.big + ", which costs more than a normal night" : "") + ". It wasn't looping.</p>";
      h += att("What the fuse saw", usd(R.fuse) + " reached" + (auto ? " since the last reset" : " tonight") + ", at " + clock(tripsSoFar[0] ? tripsSoFar[0].m : t), "ref");
      h += att("What it cost", M.int(blocked) + " task" + (blocked === 1 ? "" : "s") + " waiting" + (auto ? " (it came back on after an hour)" : " until a person resets the fuse"), "bad");
      h += '<div class="verdict bad">A fuse set below what real work costs stops real work. Set each fuse above the agent&#39;s busiest real night, ideally with someone who knows the work, such as a forward deployed engineer.</div>';
      return h;
    }
    var L = lo.L, why = L.kind === "retry" ? "The " + L.tool + " tool returned an error, and the agent's instructions said to retry. Each retry sends the whole growing conversation back to the model, so each call costs more than the last." :
      L.kind === "replan" ? "The planner judged its own plan incomplete and planned again, with slightly different steps each time. No two calls are the same, so a repeat counter never fires. Only spend shows it." :
      AG[L.agents[0]].name + " asked " + AG[L.agents[1]].name + " for a decision, and " + AG[L.agents[1]].name + " asked for more detail. Each answer started a new question, about 18 calls a minute each. Calls are cheap, so the rate is what shows it.";
    h += "<p>" + why + "</p>";
    h += att("Loop started", clock(L.start) + ", " + (L.kind === "retry" ? "a retry loop" : L.kind === "replan" ? "a planner re-planning" : "two agents asking each other"), "");
    if (!on) {
      h += att("By " + clock(t), usd(spent) + " spent by this agent, nothing finished", "bad");
      h += '<div class="verdict bad">No fuse, so nothing outside the agent was counting what matters. The gateway saw normal-looking requests all night.</div>';
      return h;
    }
    var reason = { same: "the same call " + SAME + " times in a row", rate: "over " + HOT + " calls a minute for " + HOTMIN + " minutes", spend: usd(R.fuse) + " spent" }[s.reason] || "";
    if (!tripsSoFar.length) { h += att("By " + clock(t), usd(spent) + " so far. The fuse hasn't tripped yet", "bad"); return h; }
    h += att("Fuse tripped", clock(tripsSoFar[0].m) + ": " + reason, "ref");
    if (auto && tripsSoFar.length > 1) {
      h += att("By " + clock(t), "tripped " + tripsSoFar.length + " times, " + tripsSoFar.length + " alerts, " + usd(spent) + " spent", "bad");
      h += '<div class="verdict flag">The fuse reset itself each hour, and the loop picked up where it left off. The agent never knew it had been stopped, and the alerts piled up.</div>';
    } else if (auto) {
      h += att("By " + clock(t), usd(spent) + " spent. The fuse comes back on an hour after it trips", "");
      h += '<div class="verdict flag">Stopped for now. In an hour the fuse resets itself, and if nothing has changed, the loop starts again.</div>';
    } else {
      h += att("By " + clock(t), usd(spent) + " spent by this agent. One alert, and the agent stays stopped", "ref");
      h += '<div class="verdict good">The fuse stays off until a person looks. The agent can&#39;t raise or reset it, and the other agents keep working.</div>';
    }
    return h;
  }
  function att(lbl, val, cls) { return '<div class="att ' + cls + '"><b>' + lbl + "</b><span>" + val + "</span></div>"; }

  /* ---------- loop ---------- */
  var lp = M.loop(function (dt) { st.t += dt * SPEED; if (st.t >= NIGHT) { st.t = NIGHT; finish(); draw(); return false; } draw(); });
  function setPlay(s) { playBtn.textContent = s; }
  var runs = [], runsBody = document.querySelector("#bf-runs tbody");
  function finish() {
    if (st.done) return; st.done = true; setPlay("Replay");
    var c = R.cum, blocked = c.blocked[NIGHT];
    runs.unshift({ mode: st.mode, after: st.after, fuse: st.fuse, loops: st.loops, usd: c.usd[NIGHT], waste: c.waste[NIGHT], trips: c.trips[NIGHT], blocked: blocked }); runs = runs.slice(0, 6);
    runsBody.innerHTML = runs.map(function (r) {
      var m = r.mode === "off" ? '<span class="bad">off</span>' : '<span class="good">on</span> · ' + (r.after === "auto" ? "resets itself" : "latched") + " · " + usd(r.fuse);
      return "<tr><td>" + m + "</td><td class=n>" + r.loops + "</td><td class=n>" + usd(r.usd) + "</td><td class=n>" + usd(r.waste) + "</td><td class=n>" + M.int(r.trips) + "</td><td class=n>" + M.int(r.blocked) + "</td></tr>";
    }).join("");
  }
  function play() {
    if (st.done) reset(true);
    st.started = true;
    if (M.reduced) { st.t = NIGHT; finish(); draw(); return; }
    if (lp.playing) { lp.pause(); setPlay("Play"); } else { lp.play(); setPlay("Pause"); }
  }
  function reset(keep) { lp.pause(); st.t = 0; st.done = false; lastShown = -2; if (!keep) st.started = false; compute(); layout(); draw(); setPlay("Play"); }
  playBtn.addEventListener("click", play);
  el("[data-act=reset]").addEventListener("click", function () { reset(false); });

  var afterSeg = el("[data-ctl=after]");
  function syncAfter() { afterSeg.querySelectorAll("button").forEach(function (b) { b.disabled = st.mode !== "on"; }); }
  M.bindSeg(el("[data-ctl=mode]"), function (v) { st.mode = v; syncAfter(); reset(false); });
  M.bindSeg(afterSeg, function (v) { st.after = v; reset(false); });
  M.bindRange(el("[data-ctl=fuse]"), el("[data-out=fuse]"), function (v) { return "$" + v; }, function (v) { st.fuse = v; reset(false); });
  M.bindRange(el("[data-ctl=loops]"), el("[data-out=loops]"), function (v) { var n = 0; LOOPS.slice(0, v).forEach(function (L) { n += L.agents.length; }); return v + " (" + n + " of 16 agents)"; }, function (v) { st.loops = v; reset(false); });
  window.addEventListener("resize", function () { var w = canvas.parentNode.clientWidth; if (G && Math.abs(w - G.w) > 2) { layout(); draw(); } });
  window.addEventListener("motifs:theme", function () { C = M.colors(); lastShown = -2; draw(); });

  syncAfter(); compute(); layout();
  if (M.reduced) { st.t = NIGHT; st.started = true; finish(); setPlay("Run again"); }
  draw();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { draw(); });
  window.__bf = {
    st: st, R: function () { return R; },
    seek: function (t) { lp.pause(); st.started = true; st.t = Math.min(t, NIGHT); if (st.t >= NIGHT) finish(); lastShown = -2; draw(); },
    set: function (sel, v) { el(sel + ' [data-v="' + v + '"]').click(); },
    range: function (sel, v) { var i = el(sel); i.value = v; i.dispatchEvent(new Event("input")); }
  };
})();
