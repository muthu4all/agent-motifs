/* M16 · Staggered Return · simulation
   A travel company's AI agents rebook travelers during a storm, 6:00 to 7:05 PM. The airline's cancellation feed lands
   in four batches, at 6:00, 6:05, 6:10 and 6:15, and each batch starts a quarter of the rebooking tasks within a few seconds.
   The model endpoint the agents call is down from 6:00 for the length of the outage. When it comes back it warms up: it can
   serve 30% of its full 15 calls a second at first, and all of it after three minutes.
   Relapse rule (a simplification): if the calls reaching it in one second are more than five times what it can serve right
   then, it falls over again for two minutes and starts warming up from scratch. After the third relapse the provider's
   engineers shed load at their edge, so it stops falling over; it still serves only what it can.
   Retry styles: every 5 s on the orchestrator's shared tick (the whole herd in one second); capped exponential backoff with
   no jitter (each batch stays in lockstep); backoff with full jitter; and Staggered Return: full jitter, a retry budget of
   four tries before a task parks in the queue, and a gateway that probes the endpoint and lets parked work back in on a ramp.
   Tasks give up 45 minutes after they start and go to the call center. Seeded; every number is illustrative. */
(function () {
  "use strict";
  var M = window.Motifs, root = document.getElementById("sim-sr");
  if (!M || !root) return;

  var SEED = 1633, T = 65 * 60, C = 15, K = 5, WARM = 180, W0 = 0.3, RELAPSE = 120, SHED_AFTER = 3, DEAD = 45 * 60;
  var BASE = 1, CAP = 120, FIX = 5, BUDGET = 4, PROBE = 10, BATCH = [0, 300, 600, 900], SPREAD = 8, YMAX = 10000;
  var MODES = {
    fixed: { name: "Every 5 seconds", sub: "one shared tick wakes every waiting task at once", short: "the whole herd on one tick", on: false },
    backoff: { name: "Backoff, no jitter", sub: "waits double, but each batch still moves in lockstep", short: "each batch in lockstep", on: false },
    jitter: { name: "Backoff with jitter", sub: "random waits spread the herd, nothing holds the door", short: "spread out, door wide open", on: false },
    on: { name: "Staggered Return", sub: "jitter, a retry budget and a gateway ramp", short: "jitter, budget, ramp", on: true }
  };
  var CITIES = ["Singapore", "Madrid", "Taipei", "Sydney", "Manila", "London", "Seoul", "Bangkok", "Toronto", "Lima", "Nairobi", "Osaka", "Dubai", "Auckland", "São Paulo", "Berlin", "Ho Chi Minh City", "Chennai", "Vancouver", "Mexico City"];

  var st = { mode: "fixed", n: 3000, len: 20, t: 0, done: false, started: false };
  var el = function (s) { return root.querySelector(s); };
  var canvas = el("canvas"), G = null, C2 = M.colors();
  var cnt = { wait: el("[data-c=wait]"), ok: el("[data-c=ok]"), waste: el("[data-c=waste]"), rel: el("[data-c=rel]"), clear: el("[data-c=clear]"), gave: el("[data-c=gave]") };
  var playBtn = el("[data-act=play]");
  var SPAN = 22, HOLD = 1.5;

  /* ---------- the evening, computed up front ---------- */
  var R = null;
  function compute() {
    var mode = st.mode, N = st.n, O1 = st.len * 60, r = M.rng(SEED), jr = M.rng(SEED + 7), i, s;
    var tasks = [], B = [];
    for (s = 0; s <= T + CAP + 10; s++) B.push([]);
    for (i = 0; i < N; i++) {
      var b = BATCH[i % 4];
      var from = r.pick(CITIES), to = r.pick(CITIES); while (to === from) to = r.pick(CITIES);
      tasks.push({ c: b + Math.floor(r() * SPREAD), f: 0, tries: 0, done: -1, gave: -1, park: false, from: from, to: to, pax: r.weighted([[1, 5], [2, 3], [3, 1], [4, 1]]) });
    }
    tasks.sort(function (a, c) { return a.c - c.c; });
    tasks.forEach(function (t, k) { t.id = k; B[t.c].push(k); });
    var att = new Int32Array(T + 1), ok = new Int32Array(T + 1), capA = new Float32Array(T + 1), wait = new Int32Array(T + 1), parkA = new Int32Array(T + 1), state = new Uint8Array(T + 1);
    var wastedA = new Int32Array(T + 1), relA = new Int32Array(T + 1), gaveA = new Int32Array(T + 1), okA = new Int32Array(T + 1);
    var relUntil = -1, upSince = O1, rel = 0, shed = false, acc = 0, healthy = false, healthySince = -1, parked = [], gw = 0, wasted = 0, served = 0, gave = 0, held = 0;
    var ev = [], waiting = 0, pk = 0, rampStep = -1, peak = 0;
    function delay(t) {
      var d = Math.min(CAP, BASE * Math.pow(2, t.f - 1));
      if (mode === "backoff") return Math.max(1, Math.round(d));
      return Math.max(1, Math.ceil(jr() * d));
    }
    function fail(t, s) {
      t.f++;
      var n = mode === "fixed" ? (Math.floor(s / FIX) + 1) * FIX : s + delay(t);
      if (mode === "on" && t.f > BUDGET && !healthy) { t.park = true; parked.push(t.id); pk++; return; }
      if (n - t.c > DEAD) { t.gave = s; gave++; waiting--; return; }
      B[Math.min(n, B.length - 1)].push(t.id);
    }
    BATCH.forEach(function (b, k) { ev.push({ s: b, k: "batch", txt: "Batch " + (k + 1) + " from the airline: " + M.int(Math.round(N / 4)) + " rebooking tasks start" }); });
    ev.push({ s: 0, k: "down", txt: "The model endpoint goes down" });
    for (s = 0; s <= T; s++) {
      var outage = s < O1, isUp = !outage && s >= relUntil;
      var w = isUp ? Math.min(1, W0 + (1 - W0) * (s - upSince) / WARM) : 0, cap = C * w;
      capA[s] = cap; state[s] = outage ? 1 : (isUp ? 0 : 2);
      if (s === O1) ev.push({ s: s, k: "up", txt: "The endpoint is back, warming up: " + Math.round(C * W0) + " calls a second at first" });
      if (mode === "on" && s % PROBE === 0) {
        if (isUp && !healthy) { healthy = true; healthySince = s; ev.push({ s: s, k: "gate", txt: "The gateway's probe sees it healthy and opens the door on a ramp" }); }
        else if (!isUp && healthy) healthy = false;
        if (!isUp) { wasted++; }
        if (s === PROBE && !isUp) ev.push({ s: s, k: "gate", txt: "The gateway's probe fails: breaker open, calls stop at the gateway" });
      }
      if (mode === "on" && parked.length) {
        parked = parked.filter(function (id) { var t = tasks[id]; if (s - t.c > DEAD) { t.gave = s; gave++; waiting--; pk--; return false; } return true; });
      }
      B[s].forEach(function (id) { if (tasks[id].c === s && tasks[id].f === 0) waiting++; });
      var A = B[s].filter(function (id) { var t = tasks[id]; return t.done < 0 && t.gave < 0; }), reach = [];
      A.forEach(function (id) { tasks[id].tries++; });
      if (mode === "on") {
        if (!healthy) {
          if (s < PROBE) reach = A;            // the first seconds, before the gateway's first probe
          else A.forEach(function (id) { gw++; fail(tasks[id], s); });
        } else {
          var age = s - healthySince, step = Math.min(4, Math.floor(age / 45)), Gm = Math.floor(C * Math.min(1, 0.2 + 0.2 * step));
          if (step !== rampStep && pk + A.length > 0) { rampStep = step; ev.push({ s: s, k: "ramp", txt: "Ramp: up to " + Gm + " calls a second" + (Gm >= C ? ", the endpoint's full rate" : "") }); }
          var adm = [];
          while (adm.length < Gm && parked.length) { var pid = parked.shift(); tasks[pid].park = false; tasks[pid].tries++; pk--; adm.push(pid); }
          A.forEach(function (id) { if (adm.length < Gm) adm.push(id); else { gw++; fail(tasks[id], s); } });
          if (pk + A.length > 0 || adm.length) held += Math.max(0, Math.floor(cap) - adm.length);
          reach = adm;
        }
      } else reach = A;
      att[s] = reach.length;
      if (reach.length > peak && s >= O1) peak = reach.length;
      if (!isUp) { reach.forEach(function (id) { wasted++; fail(tasks[id], s); }); }
      else if (!shed && reach.length > K * cap) {
        rel++; relUntil = s + RELAPSE; upSince = relUntil; acc = 0;
        ev.push({ s: s, k: "rel", txt: M.int(reach.length) + " calls in one second, against " + Math.round(cap) + " it can serve. Relapse " + rel + ": down again for two minutes" });
        if (rel >= SHED_AFTER) { shed = true; ev.push({ s: relUntil, k: "shed", txt: "The provider's engineers start shedding load at their edge" }); }
        reach.forEach(function (id) { wasted++; fail(tasks[id], s); });
      } else {
        acc += cap; var n = Math.min(reach.length, Math.floor(acc)); acc -= n; if (acc > cap) acc = cap;
        reach.forEach(function (id, j) { var t = tasks[id]; if (j < n) { t.done = s; served++; waiting--; } else { wasted++; fail(t, s); } });
        ok[s] = n;
      }
      wait[s] = waiting; parkA[s] = pk; wastedA[s] = wasted; relA[s] = rel; gaveA[s] = gave; okA[s] = served;
    }
    var lastEnd = -1; for (s = 0; s <= T; s++) if (wait[s] > 0) lastEnd = s;
    var clear = lastEnd >= O1 ? lastEnd + 1 - O1 : 0;
    if (lastEnd >= 0) ev.push({ s: lastEnd + 1, k: "clear", txt: gave ? "The last task is settled: " + M.int(gave) + " went to the call center" : "The last task is rebooked. The backlog is clear" });
    var waits = tasks.filter(function (t) { return t.done >= 0; }).map(function (t) { return t.done - Math.max(t.c, O1); }).sort(function (a, c) { return a - c; });
    ev.sort(function (a, c) { return a.s - c.s; });
    R = { tasks: tasks, att: att, ok: ok, cap: capA, wait: wait, park: parkA, state: state, wastedA: wastedA, relA: relA, gaveA: gaveA, okA: okA, ev: ev, O1: O1,
      served: served, gave: gave, wasted: wasted, gw: gw, rel: rel, clear: clear, lastEnd: lastEnd, peak: peak, held: held,
      med: waits.length ? waits[waits.length >> 1] : 0, slow: waits.length ? waits[waits.length - 1] : 0 };
    st.end = SPAN + HOLD;
  }
  function sec(t) { return Math.max(0, Math.min(T, Math.floor(t / SPAN * T))); }
  function clock(s, withSec) { var tm = 18 * 3600 + s, h = Math.floor(tm / 3600), m = Math.floor(tm / 60) % 60, x = tm % 60; return (h > 12 ? h - 12 : h) + ":" + (m < 10 ? "0" : "") + m + (withSec ? ":" + (x < 10 ? "0" : "") + x : "") + " PM"; }
  function mins(secs) { return (Math.round(secs / 6) / 10).toFixed(1); }

  /* ---------- layout & drawing ---------- */
  function layout() {
    var w = canvas.parentNode.clientWidth, nar = w < 640;
    G = M.fit(canvas, nar ? 640 : 550);
    var W = G.w, L = {};
    if (!nar) { L.x0 = 74; L.x1 = W - 24; L.c0 = 76; L.c1 = 318; L.w0 = 378; L.w1 = 482; L.lg = 522; }
    else { L.x0 = 44; L.x1 = W - 12; L.c0 = 112; L.c1 = 340; L.w0 = 404; L.w1 = 508; L.lg = 550; }
    G.L = L; G.nar = nar;
  }
  function text(ctx, s, x, y, size, color, weight, align, font) { ctx.font = (weight || 600) + " " + size + "px " + (font || C2.sans); ctx.fillStyle = color; ctx.textAlign = align || "center"; ctx.textBaseline = "middle"; ctx.fillText(s, x, y); }
  function yv(v) { var L = G.L; return L.c1 - (L.c1 - L.c0) * Math.log(1 + Math.max(0, v)) / Math.log(1 + YMAX); }
  function draw() {
    if (!G) layout();
    var ctx = G.ctx, W = G.w, H = G.h, L = G.L, nar = G.nar, md = MODES[st.mode], t = st.started ? st.t : 0, now = st.started ? sec(t) : -1;
    var X = function (s) { return L.x0 + (L.x1 - L.x0) * s / T; };
    ctx.clearRect(0, 0, W, H);
    var col = md.on ? C2.teal : C2.red;
    if (!nar) { text(ctx, md.name + ": " + md.sub, 20, 22, 16.5, col, 650, "left"); if (st.started) text(ctx, clock(now), W - 22, 22, 16, C2.ink, 600, "right", C2.mono); }
    else { text(ctx, md.name, W / 2, 16, 15.5, col, 700); text(ctx, md.short, W / 2, 38, 13.5, col, 600); if (st.started) text(ctx, clock(now), W / 2, 62, 15, C2.ink, 600, "center", C2.mono); }
    // chart 1 frame and bands
    text(ctx, nar ? "Calls reaching the endpoint, per second" : "Calls reaching the endpoint each second (log scale), and what it can serve", L.x0, L.c0 - 18, 14, C2.ink2, 600, "left");
    ctx.fillStyle = C2.sheet2; ctx.fillRect(L.x0, L.c0, L.x1 - L.x0, L.c1 - L.c0);
    var s, inBand = -1, bands = [];
    for (s = 0; s <= T; s++) { var dn = R.state[s] !== 0; if (dn && inBand < 0) inBand = s; if ((!dn || s === T) && inBand >= 0) { bands.push([inBand, dn ? T : s, R.state[inBand]]); inBand = -1; } }
    var rn = 0, firstRel = -1;
    bands.forEach(function (b) {
      if (b[2] === 1) {
        ctx.fillStyle = C2.redSoft; ctx.fillRect(X(b[0]), L.c0, Math.max(2, X(b[1]) - X(b[0])), L.c1 - L.c0);
        text(ctx, nar ? "down " + st.len + " min" : "endpoint down " + st.len + " min", (X(b[0]) + X(b[1])) / 2, L.c0 + 16, 13, C2.red, 650);
        return;
      }
      if (!st.started || b[0] > now) return;           // relapses appear only when they happen
      rn++; if (firstRel < 0) firstRel = b[0];
      var e = Math.min(b[1], now);
      ctx.fillStyle = C2.redSoft; ctx.fillRect(X(b[0]), L.c0, Math.max(2, X(e) - X(b[0])), L.c1 - L.c0);
    });
    // y ticks
    [1, 10, 100, 1000, 10000].forEach(function (v) {
      var y = yv(v); ctx.strokeStyle = C2.rule; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(L.x0, y); ctx.lineTo(L.x1, y); ctx.stroke();
      text(ctx, v >= 1000 ? (v / 1000) + "k" : String(v), L.x0 - 8, y, 12.5, C2.ink2, 500, "right", C2.mono);
    });
    // columns: max calls per pixel, gray up to capacity, red above it or while down
    var px = Math.max(1, Math.floor((L.x1 - L.x0) / 1)), upto = st.started ? now : -1;
    for (var p = 0; p < px; p++) {
      var s0 = Math.floor(p * T / px), s1 = Math.floor((p + 1) * T / px);
      if (s0 > upto) break;
      var mx = 0, cp = 0, down = false;
      for (s = s0; s < Math.max(s0 + 1, s1) && s <= upto; s++) { if (R.att[s] > mx) { mx = R.att[s]; cp = R.cap[s]; down = R.state[s] !== 0; } }
      if (!mx) continue;
      var x = L.x0 + p, yTop = yv(mx), yCap = yv(Math.min(mx, cp));
      if (down || mx > cp + 0.5) {
        ctx.fillStyle = C2.red; ctx.fillRect(x, yTop, 1.2, L.c1 - yTop);
        if (!down && cp > 0) { ctx.fillStyle = md.on ? C2.teal : C2.gray; ctx.fillRect(x, yCap, 1.2, L.c1 - yCap); }
      } else { ctx.fillStyle = md.on ? C2.teal : C2.gray; ctx.fillRect(x, yTop, 1.2, L.c1 - yTop); }
    }
    // capacity line
    ctx.strokeStyle = C2.teal; ctx.lineWidth = 2; ctx.setLineDash([6, 4]); ctx.beginPath();
    var started = false, drewCap = 0;
    for (s = 0; s <= upto; s += 5) { var y2 = R.cap[s] > 0 ? yv(R.cap[s]) : null; if (y2 === null) { started = false; continue; } drewCap++; if (!started) { ctx.moveTo(X(s), y2); started = true; } else ctx.lineTo(X(s), y2); }
    ctx.stroke(); ctx.setLineDash([]);
    if (!nar && drewCap > 6) text(ctx, "what it can serve: up to " + C + " a second", X(T) - 4, yv(C) - 12, 13, C2.teal, 650, "right");
    if (rn) {
      var rl = rn > 1 ? rn + " relapses" : "relapse", rx = X(firstRel) + 6, ry = L.c0 + 38;
      ctx.font = "700 13px " + C2.sans; var rw = ctx.measureText(rl).width;
      ctx.fillStyle = C2.sheet; ctx.globalAlpha = 0.92; M.roundRect(ctx, rx - 5, ry - 11, rw + 10, 22, 6); ctx.fill(); ctx.globalAlpha = 1;
      text(ctx, rl, rx, ry, 13, C2.red, 700, "left");
    }
    // x ticks
    (nar ? [0, 1800, 3600] : [0, 900, 1800, 2700, 3600]).forEach(function (v) { text(ctx, clock(v).replace(" PM", ""), X(v), L.c1 + 16, 12.5, C2.ink2, 500, v === 0 ? "left" : "center", C2.mono); });
    // chart 2: tasks waiting (amber), parked part in teal
    var maxW = Math.max(st.n, 1);
    text(ctx, nar ? "Tasks waiting" : "Agent tasks waiting for a rebooking" + (md.on ? " (teal: parked in the queue, not calling)" : ""), L.x0, L.w0 - 16, 14, C2.ink2, 600, "left");
    ctx.fillStyle = C2.sheet2; ctx.fillRect(L.x0, L.w0, L.x1 - L.x0, L.w1 - L.w0);
    var wy = function (v) { return L.w1 - (L.w1 - L.w0) * v / maxW; };
    if (upto >= 0) {
      ctx.beginPath(); ctx.moveTo(X(0), L.w1);
      for (s = 0; s <= upto; s += 5) ctx.lineTo(X(s), wy(R.wait[s]));
      ctx.lineTo(X(upto), wy(R.wait[upto])); ctx.lineTo(X(upto), L.w1); ctx.closePath();
      ctx.fillStyle = C2.amberSoft; ctx.fill(); ctx.strokeStyle = C2.amber; ctx.lineWidth = 1.8; ctx.stroke();
      if (md.on) {
        ctx.beginPath(); ctx.moveTo(X(0), L.w1);
        for (s = 0; s <= upto; s += 5) ctx.lineTo(X(s), wy(R.park[s]));
        ctx.lineTo(X(upto), wy(R.park[upto])); ctx.lineTo(X(upto), L.w1); ctx.closePath();
        ctx.fillStyle = C2.tealSoft; ctx.fill(); ctx.strokeStyle = C2.teal; ctx.lineWidth = 1.5; ctx.stroke();
      }
    }
    text(ctx, "0", L.x0 - 8, L.w1, 12.5, C2.ink2, 500, "right", C2.mono);
    text(ctx, maxW >= 1000 ? (maxW / 1000) + "k" : String(maxW), L.x0 - 8, L.w0 + 6, 12.5, C2.ink2, 500, "right", C2.mono);
    // playhead
    if (st.started) {
      var xp = X(now);
      ctx.strokeStyle = C2.ink; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(xp, L.c0 - 2); ctx.lineTo(xp, L.w1 + 2); ctx.stroke();
      var lab = M.int(R.wait[now]) + " waiting";
      ctx.font = "650 14px " + C2.sans; var lw = ctx.measureText(lab).width;
      var lx = Math.min(Math.max(xp + 8, L.x0 + 4), L.x1 - lw - 4), ly = L.w0 + 16;
      ctx.fillStyle = C2.sheet; ctx.globalAlpha = 0.9; ctx.fillRect(lx - 4, ly - 11, lw + 8, 22); ctx.globalAlpha = 1;
      text(ctx, lab, lx, ly, 14, C2.amberInk, 650, "left");
    }
    if (!st.started) {
      var bx = W / 2, bw2 = nar ? W - 30 : 600, bh = nar ? 62 : 48, by = (L.c0 + L.c1) / 2 + 20;
      ctx.fillStyle = C2.sheet; ctx.globalAlpha = 0.95; M.roundRect(ctx, bx - bw2 / 2, by - bh / 2, bw2, bh, 10); ctx.fill(); ctx.globalAlpha = 1; ctx.strokeStyle = C2.rule2; ctx.lineWidth = 1; ctx.stroke();
      if (nar) { text(ctx, "Press Play: " + M.int(st.n) + " tasks,", bx, by - 12, 14.5, C2.ink, 600); text(ctx, "a " + st.len + "-minute outage, from 6:00 PM", bx, by + 12, 14.5, C2.ink, 600); }
      else text(ctx, "Press Play: " + M.int(st.n) + " rebooking tasks and a " + st.len + "-minute outage, from 6:00 PM", bx, by, 16, C2.ink, 600);
    }
    // legend
    var lg = L.lg, x0 = nar ? 14 : 20, items = [[md.on ? C2.teal : C2.gray, "calls served"], [C2.red, "calls refused or failed"], [C2.teal, "capacity", 1], [C2.amber, "tasks waiting"]];
    items.forEach(function (it, k) {
      if (nar && k === 2) { x0 = 14; lg += 24; }
      if (it[2]) { ctx.strokeStyle = it[0]; ctx.lineWidth = 2.5; ctx.setLineDash([6, 4]); ctx.beginPath(); ctx.moveTo(x0, lg); ctx.lineTo(x0 + 14, lg); ctx.stroke(); ctx.setLineDash([]); }
      else { ctx.fillStyle = it[0]; ctx.fillRect(x0, lg - 6, 14, 12); }
      text(ctx, it[1], x0 + 21, lg, 14, C2.ink2, 500, "left"); ctx.font = "500 14px " + C2.sans; x0 += 21 + ctx.measureText(it[1]).width + 22;
    });
    // counters
    var q = upto >= 0 ? upto : 0, fin = st.started && R.lastEnd >= 0 && q > R.lastEnd;
    cnt.wait.textContent = st.started ? M.int(R.wait[q]) : "0";
    cnt.ok.textContent = st.started ? M.int(R.okA[q]) : "0";
    cnt.waste.textContent = st.started ? M.int(R.wastedA[q]) : "0";
    cnt.rel.textContent = st.started ? M.int(R.relA[q]) : "0";
    cnt.gave.textContent = st.started ? M.int(R.gaveA[q]) : "0";
    cnt.clear.textContent = fin ? mins(R.clear) : (st.started && q >= R.O1 ? "…" : "–");
    panels(q, fin);
  }

  /* ---------- panels ---------- */
  var evBody = document.querySelector("#sr-events tbody"), logBody = document.querySelector("#sr-log tbody"), story = document.getElementById("sr-story"), lastKey = "";
  function panels(q, fin) {
    var key = st.mode + "|" + (st.started ? Math.floor(q / 20) : -1) + "|" + (fin ? 1 : 0);
    if (key === lastKey) return; lastKey = key;
    var evs = st.started ? R.ev.filter(function (e) { return e.s <= q; }) : [];
    evs = evs.slice(-8);
    evBody.innerHTML = evs.length ? evs.map(function (e) {
      var cls = e.k === "rel" || e.k === "down" ? "bad" : (e.k === "gate" || e.k === "ramp" ? "ref" : "ok");
      if (e.k === "clear" && R.gave) cls = "bad";
      return "<tr class='" + cls + "'><td class=k>" + clock(e.s, true).replace(" ", "&nbsp;") + "</td><td>" + e.txt + "</td></tr>";
    }).join("") : '<tr class="empty"><td colspan="2" class="note">The evening\'s events appear here as it runs.</td></tr>';
    // task log: latest settled tasks
    var setl = st.started ? R.tasks.filter(function (x) { var e = x.done >= 0 ? x.done : x.gave; return e >= 0 && e <= q; }).sort(function (a, b) { return (b.done >= 0 ? b.done : b.gave) - (a.done >= 0 ? a.done : a.gave) || b.id - a.id; }).slice(0, 7) : [];
    logBody.innerHTML = setl.length ? setl.map(function (x) {
      var e = x.done >= 0 ? x.done : x.gave, wt = mins(e - x.c);
      var res = x.done >= 0 ? "Rebooked after " + wt + "&nbsp;min" : "Gave up after " + wt + "&nbsp;min: call center";
      return "<tr class='" + (x.done >= 0 ? "ok" : "bad") + "'><td class=k>" + clock(e).replace(" ", "&nbsp;") + "</td><td>" + x.pax + (x.pax > 1 ? " travelers, " : " traveler, ") + x.from + " to " + x.to + "</td><td class=n>" + M.int(x.tries) + "</td><td>" + res + "</td></tr>";
    }).join("") : '<tr class="empty"><td colspan="4" class="note">' + (st.started ? "Nothing rebooked yet: the endpoint is down." : "The log fills as the evening runs.") + "</td></tr>";
    if (!st.started) { story.innerHTML = '<p class="note">At 6:00 PM the model endpoint goes down for ' + st.len + " minutes, just as the storm's cancellations arrive. " + M.int(st.n) + " rebooking tasks will be waiting. Only the retry style changes between runs.</p>"; return; }
    var h = "<div class='title'>" + (fin ? "The evening, settled" : "So far, " + clock(q)) + "</div>";
    if (!fin) {
      if (q < R.O1) h += "<p>The endpoint is down. " + M.int(R.wait[q]) + " tasks are waiting" + (st.mode === "on" ? ", " + M.int(R.park[q]) + " of them parked in the queue instead of calling" : ", and every one of them keeps calling") + ". " + M.int(R.wastedA[q]) + " calls wasted so far.</p>";
      else h += "<p>The endpoint is back. " + M.int(R.okA[q]) + " rebooked, " + M.int(R.wait[q]) + " still waiting" + (R.relA[q] ? ", and it has fallen over " + R.relA[q] + (R.relA[q] > 1 ? " times" : " time") + " since" : "") + ".</p>";
    } else if (st.mode === "on") {
      h += "<div class='verdict good'>No relapse. The gateway let the parked tasks back in on a ramp that never asked for more than the endpoint could serve, and the backlog cleared " + mins(R.clear) + " minutes after it came back. " + M.int(R.wasted) + " calls were wasted, mostly in the first ten seconds before the gateway noticed and its health probes during the outage.</div>";
      h += "<div class='verdict flag'>The honest cost: the ramp held back about " + M.int(R.held) + " calls the endpoint might have taken in its first minutes, and the slowest task waited " + mins(R.slow) + " minutes after recovery. The gateway also turned away " + M.int(R.gw) + " calls itself, cheaply, before they reached the provider." + (R.gave ? " " + M.int(R.gave) + " tasks still hit their 45-minute limit: the outage alone was too long for them." : "") + "</div>";
    } else {
      var k = st.mode === "fixed" ? "Every five seconds the whole herd called in the same second." : (st.mode === "backoff" ? "The waits grew, so far fewer calls went out. But every batch backed off by exactly the same amount, so each one kept arriving as a single wave." : "The jitter spread the herd out and cut the waves. But nothing held the door, and the cold endpoint still couldn't take that much at once.");
      h += "<div class='verdict bad'>" + k + " " + (R.rel ? "The endpoint relapsed " + R.rel + (R.rel > 1 ? " times" : " time") + ". " : "") + M.int(R.wasted) + " calls were wasted, and the backlog took " + mins(R.clear) + " minutes to clear after a " + st.len + "-minute outage." + (R.gave ? " " + M.int(R.gave) + " tasks gave up and went to the call center." : "") + "</div>";
      if (st.mode === "jitter" && R.rel === 0) h += "<p class='note'>With a herd this small, jitter alone was enough. Make it bigger and watch what happens.</p>";
    }
    story.innerHTML = h;
  }

  /* ---------- loop, runs, controls ---------- */
  var lp = M.loop(function (dt) { st.t += dt; if (st.t >= st.end) { st.t = st.end; finish(); draw(); return false; } draw(); });
  function setPlay(s) { playBtn.textContent = s; }
  var runs = [], runsBody = document.querySelector("#sr-runs tbody");
  var SHORT = { fixed: "every 5 s", backoff: "backoff", jitter: "backoff + jitter", on: "Staggered Return" };
  function finish() {
    if (st.done) return; st.done = true; setPlay("Replay");
    runs.unshift({ mode: st.mode, n: st.n, len: st.len, R: R }); runs = runs.slice(0, 6);
    runsBody.innerHTML = runs.map(function (r) {
      var md = '<span class="' + (r.mode === "on" ? "good" : "bad") + '">' + SHORT[r.mode] + "</span>";
      return "<tr><td>" + md + "</td><td class='n hide-sm'>" + M.int(r.n) + "</td><td class='n hide-sm'>" + r.len + " min</td><td class=n>" + M.int(r.R.wasted) + "</td><td class=n>" + r.R.rel + "</td><td class=n>" + mins(r.R.clear) + "</td><td class=n>" + M.int(r.R.gave) + "</td></tr>";
    }).join("");
  }
  function play() {
    if (st.done) reset(true);
    st.started = true;
    if (M.reduced) { st.t = st.end; finish(); draw(); return; }
    if (lp.playing) { lp.pause(); setPlay("Play"); } else { lp.play(); setPlay("Pause"); }
  }
  function reset(keep) { lp.pause(); st.t = 0; st.done = false; lastKey = ""; if (!keep) st.started = false; compute(); layout(); draw(); setPlay("Play"); }
  playBtn.addEventListener("click", play);
  el("[data-act=reset]").addEventListener("click", function () { reset(false); });

  M.bindSeg(el("[data-ctl=mode]"), function (v) { st.mode = v; reset(false); });
  M.bindRange(el("[data-ctl=n]"), el("[data-out=n]"), function (v) { return M.int(v); }, function (v) { st.n = v; reset(false); });
  M.bindRange(el("[data-ctl=len]"), el("[data-out=len]"), function (v) { return v + " min"; }, function (v) { st.len = v; reset(false); });
  window.addEventListener("resize", function () { var w = canvas.parentNode.clientWidth; if (G && Math.abs(w - G.w) > 2) { layout(); draw(); } });
  window.addEventListener("motifs:theme", function () { C2 = M.colors(); lastKey = ""; draw(); });

  compute(); layout();
  if (M.reduced) { st.t = st.end; st.started = true; finish(); setPlay("Run again"); }
  draw();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { draw(); });
  window.__sr = {
    st: st,
    seek: function (t) { lp.pause(); st.started = true; st.t = Math.min(t, st.end); if (st.t >= st.end) finish(); lastKey = ""; draw(); },
    set: function (sel, v) { var e = el(sel); if (e.tagName === "INPUT") { e.value = v; e.dispatchEvent(new Event("input")); } else el(sel + ' [data-v="' + v + '"]').click(); },
    stats: function () { return { served: R.served, gave: R.gave, wasted: R.wasted, gateway: R.gw, relapses: R.rel, clearMin: +mins(R.clear), peak: R.peak, held: R.held, medMin: +mins(R.med), slowMin: +mins(R.slow) }; }
  };
})();
