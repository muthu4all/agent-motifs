/* M19 · Fair Share · simulation
   A support-software company serves 300 business customers from one shared model rate limit (3,000 calls a minute,
   illustrative). Each customer's support agents make calls in proportion to its plan, with a morning curve and the odd
   short spike of its own. At 8:15 one large customer starts a new agent that re-triages 120,000 old tickets, one model
   call each, pushing far more calls than the whole limit.
   Off: first come, first served on the shared limit, so every customer loses the same fraction of its calls.
   On: a token bucket per customer (a weighted share by plan, with a burst of four minutes of share), and, if lending is
   on, idle capacity lent to whoever still has work, weighted by plan (work-conserving). Strict quotas with no lending
   show the honest trade-off: nobody else is hurt, but capacity sits idle and the big job crawls.
   Rejected calls from the other customers' agents retry once a minute later; rejected again, the action fails.
   Seeded; every number is illustrative. */
(function () {
  "use strict";
  var M = window.Motifs, root = document.getElementById("sim-fs");
  if (!M || !root) return;

  var SEED = 1907, WIN = 180, C = 3000, JOB0 = 15, JOB = 120000, DEPTH = 4, NT = 300, BIG = 299;
  var TIERS = [
    { id: "ent", name: "Enterprise", n: 19, w: 8 },
    { id: "bus", name: "Business", n: 80, w: 3 },
    { id: "sta", name: "Starter", n: 200, w: 1 },
    { id: "big", name: "Big customer (Enterprise)", n: 1, w: 8 }
  ];
  var CITIES = ["London", "Austin", "Singapore", "Berlin", "Nairobi", "Toronto", "Sydney", "São Paulo", "Lisbon", "Osaka", "Mexico City", "Dublin", "Seoul", "Chennai", "Warsaw", "Cape Town", "Lagos", "Denver", "Madrid", "Manila"];
  var MODES = { off: "First come, first served", on: "Fair Share" };

  /* ---------- tenants and their own demand, generated once ---------- */
  var T = [], WSUM = 0;
  TIERS.forEach(function (tr) { for (var k = 0; k < tr.n; k++) { T.push({ tier: tr, w: tr.w }); WSUM += tr.w; } });
  var BASE = (function () {
    var r = M.rng(SEED), out = new Int32Array(NT * WIN), mm = [], s = 0;
    function pois(l) {
      if (l <= 0) return 0;
      if (l > 50) return Math.max(0, Math.round(l + Math.sqrt(l) * (r() + r() + r() + r() - 2) * 1.732));
      var L = Math.exp(-l), k = 0, p = 1; do { k++; p *= r(); } while (p > L); return k - 1;
    }
    T.forEach(function (x, i) { x.share = C * x.w / WSUM; x.city = r.pick(CITIES); x.mult = r.logn(0.6, 1.5); s += x.mult * x.share; });
    var norm = C / s;  // so the weighted average multiplier is 1
    T.forEach(function (x) { x.mult *= norm; });
    for (var i = 0; i < NT; i++) {
      var spike = 0;
      for (var m = 0; m < WIN; m++) {
        if (spike > 0) spike--; else if (i !== BIG && r() < 0.0035) spike = 4;
        var load = 0.5 + 0.18 * Math.exp(-Math.pow((m - 80) / 55, 2));
        out[i * WIN + m] = pois(T[i].share * load * T[i].mult * (spike ? 2.5 : 1));
      }
    }
    return out;
  })();

  var st = { mode: "off", push: 2, lend: true, t: 0, done: false, started: false };
  var el = function (s) { return root.querySelector(s); };
  var canvas = el("canvas"), G = null, C2 = M.colors();
  var cnt = { hit: el("[data-c=hit]"), rej: el("[data-c=rej]"), big: el("[data-c=big]"), idle: el("[data-c=idle]"), fin: el("[data-c=fin]") };
  var playBtn = el("[data-act=play]");
  var SPAN = 20, HOLD = 1.2;

  /* ---------- the morning, computed up front ---------- */
  var R = null;
  function waterfill(left, need, w) {
    var give = new Float64Array(need.length), act = [];
    for (var i = 0; i < need.length; i++) if (need[i] > 1e-9) act.push(i);
    while (left > 1e-6 && act.length) {
      var tw = 0; act.forEach(function (j) { tw += w[j]; });
      var nxt = [], used = 0;
      act.forEach(function (j) { var g = left * w[j] / tw, rest = need[j] - give[j]; if (g >= rest) { give[j] += rest; used += rest; } else { give[j] += g; used += g; nxt.push(j); } });
      left -= used;
      if (nxt.length === act.length) break;
      act = nxt;
    }
    return give;
  }
  function compute() {
    var rr = M.rng(SEED + 11), on = st.mode === "on", lend = st.lend, push = st.push * C;
    var rej = new Int32Array(NT * WIN), retry = new Float64Array(NT), tok = new Float64Array(NT), w = new Float64Array(NT);
    var min = [], ev = [], remaining = JOB, fin = -1, firstHit = new Float64Array(NT).fill(Infinity), failed = 0;
    for (var i = 0; i < NT; i++) { tok[i] = T[i].share * DEPTH; w[i] = T[i].w; }
    ev.push({ m: JOB0, who: "Big customer", what: "New agent starts re-triaging 120,000 old tickets, pushing " + M.int(push) + " calls a minute", cls: "" });
    if (on) ev.push({ m: JOB0 + 1, who: "Gateway", what: "Hot key: one customer is most of the traffic. It keeps its own bucket, so its 429s stay its own", cls: "ref" });
    for (var m = 0; m < WIN; m++) {
      var dem = new Float64Array(NT), base = new Float64Array(NT);
      for (i = 0; i < NT; i++) { base[i] = BASE[i * WIN + m]; dem[i] = base[i] + retry[i]; }
      var jobAtt = (m >= JOB0 && remaining > 0) ? Math.min(remaining, push) : 0;
      var desk = dem[BIG]; dem[BIG] += jobAtt;
      var D = 0, demO = 0; for (i = 0; i < NT; i++) { D += dem[i]; if (i !== BIG) demO += dem[i]; }
      var served = new Float64Array(NT), rejO = 0, sumS = 0, unmet = false;
      if (!on) {
        var f = Math.min(1, C / D);
        for (i = 0; i < BIG; i++) {
          var n = Math.round(dem[i]), k = 0;
          if (f < 1) for (var q = 0; q < n; q++) if (rr() > f) k++;
          served[i] = n - k; rej[i * WIN + m] = k;
        }
        served[BIG] = dem[BIG] * f;
      } else {
        var g = new Float64Array(NT), sg = 0;
        for (i = 0; i < NT; i++) { tok[i] = Math.min(T[i].share * DEPTH, tok[i] + T[i].share); g[i] = Math.min(dem[i], tok[i]); sg += g[i]; }
        var sc = sg > C ? C / sg : 1;
        for (i = 0; i < NT; i++) { g[i] *= sc; tok[i] -= g[i]; }
        var give = null;
        if (lend) { var need = new Float64Array(NT); for (i = 0; i < NT; i++) need[i] = dem[i] - g[i]; give = waterfill(C - sg * sc, need, w); }
        for (i = 0; i < NT; i++) {
          served[i] = g[i] + (give ? give[i] : 0);
          if (i !== BIG) rej[i * WIN + m] = Math.max(0, Math.round(dem[i] - served[i]));
        }
      }
      for (i = 0; i < NT; i++) { sumS += served[i]; if (dem[i] - served[i] > 0.5) unmet = true; }
      // retries: the other customers' rejected first attempts come back once, next minute; rejected retries fail
      var hit = [];
      for (i = 0; i < BIG; i++) {
        var rj = rej[i * WIN + m];
        if (rj > 0) {
          rejO += rj; hit.push(i); if (firstHit[i] === Infinity) firstHit[i] = m;
          var newRej = dem[i] > 0 ? Math.round(rj * base[i] / dem[i]) : 0;
          failed += rj - newRej; retry[i] = newRej;
        } else retry[i] = 0;
      }
      var bigS = served[BIG], deskS = Math.min(desk, bigS), jobS = Math.max(0, bigS - deskS);
      if (jobAtt > 0) { remaining -= jobS; if (remaining <= 0.5 && fin < 0) { fin = m + 1; remaining = 0; } }
      var idle = on && unmet ? Math.max(0, C - sumS) : 0;   // first come, first served never leaves the limit idle while anyone waits
      if (idle < 1) idle = 0;
      min.push({ oth: sumS - bigS, big: bigS, pct: bigS / C, job: jobS, demO: demO, att: jobAtt + desk, rejO: rejO, rejBig: Math.max(0, dem[BIG] - bigS), idle: idle, hit: hit.length, failed: failed, done: JOB - remaining });
      // a few log lines
      if (!on && hit.length) {
        if (m % 3 === 0 || m === JOB0) {
          var pk = hit[Math.floor(rr() * hit.length)], x = T[pk];
          ev.push({ m: m, who: x.tier.name + " customer, " + x.city, what: rej[pk * WIN + m] + " of " + Math.round(dem[pk]) + " calls got 429. Its support desk sees \"assistant unavailable\"", cls: "bad" });
        }
      }
      if (on) {
        if (jobAtt > 0 && (m - JOB0) % 12 === 2) {
          var held = Math.max(0, dem[BIG] - bigS);
          ev.push({ m: m, who: "Big customer", what: (lend ? "Borrowing " + M.int(Math.max(0, bigS - T[BIG].share)) + " idle calls a minute; " : "Held at its share of " + M.int(T[BIG].share) + " calls a minute; ") + M.int(held) + " calls got 429 at its own quota, and its job retries them", cls: "ref" });
        }
        if (!lend && idle > 0 && (m - JOB0) % 12 === 8) ev.push({ m: m, who: "Gateway", what: M.int(idle) + " calls a minute of the shared limit sat idle while the big job waited", cls: "bad" });
        for (i = 0; i < BIG; i++) {
          if (m % 15 === 7 && base[i] > T[i].share * 2 && rej[i * WIN + m] === 0) { ev.push({ m: m, who: T[i].tier.name + " customer, " + T[i].city, what: "Its own rush: " + Math.round(base[i]) + " calls against a share of " + Math.round(T[i].share) + ". Served from its burst" + (lend ? " and spare capacity" : " allowance"), cls: "ok" }); break; }
        }
        if (hit.length && (m % 4 === 0)) { var pk2 = hit[0]; ev.push({ m: m, who: T[pk2].tier.name + " customer, " + T[pk2].city, what: "Over its own share with no spare to borrow: " + rej[pk2 * WIN + m] + (rej[pk2 * WIN + m] === 1 ? " call" : " calls") + " got 429", cls: "bad" }); }
      }
      if (fin === m + 1) ev.push({ m: m, who: "Big customer", what: "Re-triage job finished: 120,000 tickets", cls: "ok" });
    }
    // finish time beyond the window, from the recent rate
    var est = false;
    if (fin < 0) {
      var rate = 0; for (var j = WIN - 30; j < WIN; j++) rate += min[j].job; rate /= 30;
      fin = rate > 0 ? WIN + remaining / rate : Infinity; est = true;
    }
    R = { min: min, rej: rej, ev: ev.sort(function (a, b) { return a.m - b.m; }), fin: fin, est: est, firstHit: firstHit };
  }
  function minute(t) { return Math.max(0, Math.min(WIN, t / SPAN * WIN)); }
  function counts(m) {
    var c = { hit: 0, rej: 0, big: 0, peak: 0, idle: 0, failed: 0, done: 0 }, k = Math.min(WIN, Math.floor(m));
    for (var i = 0; i < k; i++) { var x = R.min[i]; c.rej += x.rejO; c.big += x.big; c.peak = Math.max(c.peak, x.pct); c.idle += x.idle; }
    if (k > 0) { c.failed = R.min[k - 1].failed; c.done = R.min[k - 1].done; }
    for (i = 0; i < BIG; i++) if (R.firstHit[i] < k) c.hit++;
    return c;
  }
  var DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"];
  function clock(m, day) {
    var tm = 8 * 60 + Math.floor(m), d = Math.floor(tm / 1440); tm %= 1440;
    var h = Math.floor(tm / 60), mm = tm % 60, ap = h >= 12 ? "PM" : "AM", h12 = h % 12 || 12;
    return (day && d ? DAYS[Math.min(d, 4)] + " " : "") + h12 + ":" + (mm < 10 ? "0" : "") + mm + " " + ap;
  }
  function finText(m) {
    if (R.fin > m) return st.started && m >= JOB0 ? "running" : "not started";
    return clock(R.fin, true);
  }

  /* ---------- layout & drawing ---------- */
  function layout() {
    var w = canvas.parentNode.clientWidth, nar = w < 640;
    G = M.fit(canvas, nar ? 780 : 500);
    var W = G.w, L = {};
    if (!nar) { L.gx = 20; L.gy = 74; L.p = 18; L.ts = 15; L.bx = 20; L.by = L.gy + 13 * 18 + 22; L.bw = 23 * 18 - 3; L.bh = 110; L.cx0 = 500; L.cx1 = W - 26; L.cy0 = 74; L.cy1 = 384; }
    else { L.gx = 12; L.gy = 102; L.p = (W - 24) / 23; L.ts = L.p - 3; L.bx = 12; L.by = L.gy + 13 * L.p + 16; L.bw = W - 24; L.bh = 104; L.cx0 = 52; L.cx1 = W - 14; L.cy0 = L.by + L.bh + 42; L.cy1 = L.cy0 + 236; }
    G.L = L; G.nar = nar;
  }
  function text(ctx, s, x, y, size, color, weight, align, font) { ctx.font = (weight || 600) + " " + size + "px " + (font || C2.sans); ctx.fillStyle = color; ctx.textAlign = align || "center"; ctx.textBaseline = "middle"; ctx.fillText(s, x, y); }
  function draw() {
    if (!G) layout();
    var ctx = G.ctx, W = G.w, H = G.h, L = G.L, nar = G.nar, on = st.mode === "on", t = st.started ? st.t : 0, m = minute(t), k = Math.min(WIN - 1, Math.floor(m));
    ctx.clearRect(0, 0, W, H);
    var c = counts(m), col = on ? C2.teal : C2.red, cur = st.started && m > 0 ? R.min[k] : null;
    var sub = on ? (st.lend ? "a share per customer, a burst, idle capacity lent" : "strict shares, nothing lent") : "one shared limit, no shares";
    if (!nar) { text(ctx, MODES[st.mode] + ": " + sub, 20, 26, 16.5, col, 650, "left"); if (st.started) text(ctx, "Monday " + clock(m), W - 24, 26, 16, C2.ink, 600, "right", C2.mono); }
    else { text(ctx, MODES[st.mode], W / 2, 18, 15.5, col, 700); text(ctx, sub, W / 2, 40, 13.5, col, 600); if (st.started) text(ctx, "Monday " + clock(m), W / 2, 62, 15, C2.ink, 600, "center", C2.mono); }
    // tenant grid
    text(ctx, nar ? "299 other customers · red: got 429s" : "299 other customers · red: their agents got 429 errors", L.gx, L.gy - (nar ? 14 : 18), nar ? 13.5 : 14, C2.ink2, 600, "left");
    for (var i = 0; i < BIG; i++) {
      var gx = L.gx + (i % 23) * L.p, gy = L.gy + Math.floor(i / 23) * L.p, heat = 0;
      if (st.started) for (var b = 0; b < 4; b++) { var mm = k - b; if (mm >= 0 && mm <= m && R.rej[i * WIN + mm] > 0) { heat = Math.max(heat, 1 - b * 0.28); } }
      ctx.fillStyle = C2.graySoft; ctx.fillRect(gx, gy, L.ts, L.ts);
      if (heat) { ctx.globalAlpha = heat; ctx.fillStyle = C2.red; ctx.fillRect(gx, gy, L.ts, L.ts); ctx.globalAlpha = 1; }
      ctx.strokeStyle = heat ? C2.red : C2.rule2; ctx.lineWidth = 1; ctx.strokeRect(gx + 0.5, gy + 0.5, L.ts - 1, L.ts - 1);
    }
    // the big customer
    var bx = L.bx, by = L.by, bw = L.bw, bh = L.bh, done = c.done, att = cur ? cur.att : 0, got = cur ? cur.big : 0;
    ctx.fillStyle = C2.amberSoft; ctx.strokeStyle = C2.amber; ctx.lineWidth = 2; M.roundRect(ctx, bx, by, bw, bh, 10); ctx.fill(); ctx.stroke();
    text(ctx, nar ? "Big customer: re-triage job" : "The big customer: re-triage job", bx + 14, by + 20, 15, C2.amberInk, 700, "left");
    var job = R.fin <= m ? "finished " + clock(R.fin) : (m >= JOB0 && st.started ? "running" : "starts 8:15");
    text(ctx, job, bx + bw - 14, by + 20, 14, R.fin <= m ? C2.green : C2.ink2, 650, "right");
    var px = bx + 14, pw = bw - 28, py = by + 38;
    ctx.fillStyle = C2.sheet; ctx.fillRect(px, py, pw, 14); ctx.fillStyle = C2.amber; ctx.fillRect(px, py, pw * Math.min(1, done / JOB), 14);
    ctx.strokeStyle = C2.amber; ctx.lineWidth = 1; ctx.strokeRect(px + 0.5, py + 0.5, pw - 1, 13);
    text(ctx, M.int(done) + " of 120,000 old tickets", px, py + 30, 14, C2.ink, 600, "left");
    var nowTxt = R.fin <= m ? "done; back to its own support desk" : (st.started && m >= JOB0 ? "asks " + M.int(att) + " calls/min, gets " + M.int(got) : "its own support desk only, for now");
    if (nar) text(ctx, nowTxt, px, py + 54, 13.5, C2.ink2, 600, "left");
    else text(ctx, nowTxt, px, py + 54, 14, C2.ink2, 600, "left");
    // chart: calls per minute against the shared limit
    var x0 = L.cx0, x1 = L.cx1, y0 = L.cy0, y1 = L.cy1, top = C * 1.6, bwid = (x1 - x0) / WIN;
    var Y = function (v) { return y1 - (y1 - y0) * Math.min(v, top) / top; };
    text(ctx, "Calls per minute, and who got them", x0, y0 - 18, 14, C2.ink2, 600, "left");
    ctx.fillStyle = C2.sheet2; ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    var upto = st.started ? Math.min(WIN, Math.ceil(m)) : 0;
    for (var j = 0; j < upto; j++) {
      var r = R.min[j], xx = x0 + j * bwid, ww = bwid + 0.6;
      ctx.fillStyle = C2.gray; ctx.fillRect(xx, Y(r.oth), ww, y1 - Y(r.oth));
      ctx.fillStyle = C2.amber; ctx.fillRect(xx, Y(r.oth + r.big), ww, Y(r.oth) - Y(r.oth + r.big));
      if (r.idle > 0) { ctx.fillStyle = C2.redSoft; ctx.fillRect(xx, Y(C), ww, Y(r.oth + r.big) - Y(C)); }
      var over = r.demO + r.att - C;
      if (over > 0) { ctx.globalAlpha = 0.55; ctx.fillStyle = on ? C2.amberSoft : C2.red; ctx.fillRect(xx, Y(r.demO + r.att), ww, Y(C) - Y(r.demO + r.att)); ctx.globalAlpha = 1; }
    }
    // the limit line
    ctx.save(); ctx.setLineDash([7, 5]); ctx.strokeStyle = C2.ink; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x0, Y(C)); ctx.lineTo(x1, Y(C)); ctx.stroke(); ctx.restore();
    text(ctx, "shared limit: 3,000 calls/min", x1 - 6, Y(C) + 14, 13.5, C2.ink, 650, "right");
    if (cur && cur.demO + cur.att > top) text(ctx, "asked for " + M.int(cur.demO + cur.att) + "/min", x1 - 6, y0 + 14, 13.5, on ? C2.amberInk : C2.red, 650, "right");
    [0, 60, 120, 180].forEach(function (q) { text(ctx, clock(q).replace(" AM", "").replace(" PM", ""), x0 + (x1 - x0) * q / WIN, y1 + 16, 13, C2.ink2, 500, q === 0 ? "left" : (q === WIN ? "right" : "center"), C2.mono); });
    [0, 1500, 3000, 4500].forEach(function (v) { text(ctx, v ? (v / 1000) + "k" : "0", x0 - 8, Y(v), 13, C2.ink2, 500, "right", C2.mono); });
    if (st.started) { var cx = x0 + (x1 - x0) * m / WIN; ctx.strokeStyle = C2.ink; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(cx, y0); ctx.lineTo(cx, y1 + 4); ctx.stroke(); }
    if (!st.started) {
      var ox = nar ? W / 2 : (L.gx + x1) / 2, obw = nar ? W - 30 : 600, obh = nar ? 62 : 48, oy = nar ? L.gy + 6.5 * L.p : 200;
      ctx.fillStyle = C2.sheet; ctx.globalAlpha = 0.95; M.roundRect(ctx, ox - obw / 2, oy - obh / 2, obw, obh, 10); ctx.fill(); ctx.globalAlpha = 1; ctx.strokeStyle = C2.rule2; ctx.lineWidth = 1; ctx.stroke();
      if (nar) { text(ctx, "Press Play: one Monday morning,", ox, oy - 12, 14.5, C2.ink, 600); text(ctx, "300 customers, one shared limit", ox, oy + 12, 14.5, C2.ink, 600); }
      else text(ctx, "Press Play: one Monday morning, 300 customers, one shared limit", ox, oy, 16, C2.ink, 600);
    }
    // legend
    var lg = H - (nar ? 58 : 22), lx = nar ? 14 : 20;
    var items = [[C2.gray, "other customers"], [C2.amber, "big customer"], [on ? C2.amberSoft : C2.red, on ? "held at its quota" : "rejected (429)"], [C2.redSoft, "idle while work waited"]];
    items.forEach(function (it, q) {
      if (nar && q === 2) { lx = 14; lg += 24; }
      ctx.fillStyle = it[0]; ctx.fillRect(lx, lg - 6, 14, 12); ctx.strokeStyle = C2.rule2; ctx.lineWidth = 1; ctx.strokeRect(lx + 0.5, lg - 5.5, 13, 11);
      text(ctx, it[1], lx + 20, lg, 14, C2.ink2, 500, "left"); ctx.font = "500 14px " + C2.sans; lx += 20 + ctx.measureText(it[1]).width + (nar ? 14 : 22);
    });
    // counters
    cnt.hit.textContent = M.int(c.hit); cnt.rej.textContent = M.int(c.rej); cnt.big.textContent = Math.round(c.peak * 100) + "%";
    cnt.idle.textContent = M.int(c.idle); cnt.fin.textContent = finText(m);
    panels(t, m, c);
  }

  /* ---------- panels ---------- */
  var shBody = document.querySelector("#fs-shares tbody"), logBody = document.querySelector("#fs-log tbody"), story = document.getElementById("fs-story"), lastKey = "";
  function panels(t, m, c) {
    var key = st.mode + "|" + st.lend + "|" + Math.floor(t * 4) + "|" + (st.started ? 1 : 0);
    if (key === lastKey) return; lastKey = key;
    var on = st.mode === "on", k = Math.min(WIN, Math.floor(m));
    shBody.innerHTML = TIERS.map(function (tr) {
      var hits = 0; T.forEach(function (x, i) { if (x.tier === tr && i !== BIG && R.firstHit[i] < k) hits++; });
      var share = Math.round(C * tr.w / WSUM), now;
      if (tr.id === "big") {
        var cur = st.started && k > 0 ? R.min[k - 1] : null;
        now = !cur || k <= JOB0 ? "normal traffic" : R.fin <= k ? "<span class='good'>job finished</span>" : (on ? (st.lend ? "<span class='fs-amber'>borrowing " + M.int(Math.max(0, cur.big - share)) + "/min</span>" : "held at " + share + "/min") : "<span class='bad'>taking " + Math.round(cur.big / C * 100) + "% of the limit</span>");
      } else now = hits ? "<span class='bad'>" + hits + " hit by 429s</span>" : (st.started ? "<span class='good'>none hit</span>" : "–");
      return "<tr><td>" + tr.name + "</td><td class='n hide-sm'>" + tr.n + "</td><td class=n>" + (on ? share + "/min" : "–") + "</td><td class='n hide-sm'>" + (on ? share * DEPTH : "–") + "</td><td>" + now + "</td></tr>";
    }).join("");
    var ev = R.ev.filter(function (e) { return st.started && e.m < m; }).slice(-7).reverse();
    logBody.innerHTML = ev.length ? ev.map(function (e) {
      return "<tr class='" + e.cls + "'><td class=k>" + clock(e.m).replace(" ", "&nbsp;") + "</td><td><b>" + e.who + "</b> · " + e.what + "</td></tr>";
    }).join("") : '<tr class="empty"><td colspan="2" class="note">' + (st.started ? "A normal Monday so far." : "The log fills as the morning runs.") + "</td></tr>";
    if (!st.started) { story.innerHTML = "<p class='note'>At 8:15 the big customer's new agent starts re-triaging three years of tickets, pushing " + st.push + "× the whole shared limit. Nothing else changes between runs.</p>"; return; }
    var h = "<div class='title'>So far: " + M.int(c.hit) + " of 299 other customers hit by 429s</div>";
    if (!on) h += c.rej ? "<div class='verdict bad'>" + M.int(c.rej) + " of their calls got 429 and " + M.int(c.failed) + " customer actions failed even after a retry. The big customer did nothing wrong. A shared limit with no shares just goes to whoever asks fastest.</div>" : "<p>A normal Monday. Everyone fits under the limit, so nobody needs a share.</p>";
    else if (st.lend) h += "<div class='verdict " + (c.hit ? "bad" : "good") + "'>" + (c.hit ? M.int(c.rej) + " calls rejected for customers over their own share. " : "Nobody else noticed. ") + "Every customer keeps its share; the big job gets the rest, " + M.int(c.idle) + " calls of capacity left idle. Its 429s are its own, and it retries them.</div>";
    else h += "<div class='verdict bad'>Nobody else is hurt by the big job, but " + M.int(c.idle) + " calls of capacity sat idle while it waited, and " + M.int(c.hit) + " customers on a busy morning of their own hit their strict cap. The job crawls along at its share.</div>";
    story.innerHTML = h;
  }

  /* ---------- loop, runs, controls ---------- */
  var lp = M.loop(function (dt) { st.t += dt; if (st.t >= SPAN + HOLD) { st.t = SPAN + HOLD; finish(); draw(); return false; } draw(); });
  function setPlay(s) { playBtn.textContent = s; }
  var runs = [], runsBody = document.querySelector("#fs-runs tbody");
  function finish() {
    if (st.done) return; st.done = true; setPlay("Replay");
    var c = counts(WIN);
    runs.unshift({ mode: st.mode, push: st.push, lend: st.lend, c: c, fin: R.fin, est: R.est }); runs = runs.slice(0, 6);
    runsBody.innerHTML = runs.map(function (r) {
      var md = r.mode === "on" ? '<span class="good">Fair Share</span>' + (r.lend ? ", lending" : ", strict") : '<span class="bad">first come, first served</span>';
      return "<tr><td>" + md + "</td><td class='n hide-sm'>" + r.push + "×</td><td class=n>" + M.int(r.c.hit) + "</td><td class=n>" + M.int(r.c.rej) + "</td><td class='n hide-sm'>" + M.int(r.c.idle) + "</td><td class=n>" + (r.fin === Infinity ? "never" : clockShort(r.fin)) + "</td></tr>";
    }).join("");
  }
  function clockShort(f) { return clock(f, true); }
  function play() {
    if (st.done) reset(true);
    st.started = true;
    if (M.reduced) { st.t = SPAN + HOLD; finish(); draw(); return; }
    if (lp.playing) { lp.pause(); setPlay("Play"); } else { lp.play(); setPlay("Pause"); }
  }
  function reset(keep) { lp.pause(); st.t = 0; st.done = false; lastKey = ""; if (!keep) st.started = false; compute(); layout(); draw(); setPlay("Play"); }
  playBtn.addEventListener("click", play);
  el("[data-act=reset]").addEventListener("click", function () { reset(false); });

  var lendSeg = el("[data-ctl=lend]");
  function syncOn() {
    var off = st.mode !== "on";
    lendSeg.querySelectorAll("button").forEach(function (b) { b.disabled = off; }); lendSeg.closest(".ctl").classList.toggle("dim", off);
  }
  M.bindSeg(el("[data-ctl=mode]"), function (v) { st.mode = v; syncOn(); reset(false); });
  M.bindSeg(lendSeg, function (v) { st.lend = v === "yes"; reset(false); });
  M.bindRange(el("[data-ctl=push]"), el("[data-out=push]"), function (v) { return v + "× · " + M.int(v * C) + "/min"; }, function (v) { st.push = v; reset(false); });
  window.addEventListener("resize", function () { var w = canvas.parentNode.clientWidth; if (G && Math.abs(w - G.w) > 2) { layout(); draw(); } });
  window.addEventListener("motifs:theme", function () { C2 = M.colors(); lastKey = ""; draw(); });

  syncOn(); compute(); layout();
  if (M.reduced) { st.t = SPAN + HOLD; st.started = true; finish(); setPlay("Run again"); }
  draw();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { draw(); });
  window.__fs = {
    st: st,
    seek: function (t) { lp.pause(); st.started = true; st.t = Math.min(t, SPAN + HOLD); if (st.t >= SPAN + HOLD) finish(); lastKey = ""; draw(); },
    set: function (sel, v) { var e = el(sel); if (e.tagName === "INPUT") { e.value = v; e.dispatchEvent(new Event("input")); } else el(sel + ' [data-v="' + v + '"]').click(); },
    stats: function () { var c = counts(WIN); return { hit: c.hit, rej: c.rej, failed: c.failed, big: Math.round(c.big), peak: Math.round(c.peak * 100), idle: Math.round(c.idle), done: Math.round(c.done), fin: R.fin, finClock: R.fin === Infinity ? "never" : clock(R.fin, true), est: R.est }; }
  };
})();
