/* M6 · Sampled Approval · simulation
   One working day, 9 AM to 5 PM, of an operations agent's actions: refunds, credits, address updates,
   reships, account closures, supplier payments and payout changes. At 12:30 a prompt update goes out and
   the agent starts refunding the whole order on some small refunds.
   Motif off: every action waits in one queue for a person. Reviewers have a fixed share of their day for
   approvals, so as the queue grows they spend fewer seconds on each card, and after a few hundred cards
   they notice less. Motif on: code scores each action. High-stakes and unusual actions always go to a
   person, medium-risk ones are sampled, and the rest run with a small random floor sample. A finding
   tightens that class to 100% review for the rest of the day. Seeded; every number is illustrative. */
(function () {
  "use strict";
  var M = window.Motifs, root = document.getElementById("sim-sa");
  if (!M || !root) return;

  var SEED = 2640, MAX = 1000, DAY = 480;           // minutes from 9:00 to 17:00
  var REG_T = 210, REG_P = 0.33;                    // 12:30 prompt update; 1 in 3 small refunds go wrong after it
  var PHI = 0.15, S0 = 120, Q0 = 6, TAU = 40, PMAX = 0.95, TIGHT = Infinity, MED = 0.25;
  var TIGHTR = "class tightened";
  var BAND = ["Low", "Medium", "High"];
  var CLS = [
    { id: "small", name: "Small refund", short: "Small refund", band: 0, w: 30, amt: [8, 50], err: "refunded the whole order, not the returned item", reg: true },
    { id: "addr", name: "Address update", band: 0, w: 15, err: "changed the wrong customer's address" },
    { id: "credit", name: "Goodwill credit", band: 0, w: 13, amt: [5, 25], err: "applied the credit twice" },
    { id: "reship", name: "Reship a lost parcel", band: 0, w: 10, amt: [20, 120], err: "reshipped to the old address" },
    { id: "refund", name: "Refund $50 to $500", short: "Refund", band: 1, w: 11, amt: [50, 500], err: "refunded more than the order" },
    { id: "close", name: "Account closure", band: 1, w: 6, err: "closed an account with open orders" },
    { id: "supplier", name: "Supplier payment", band: 1, w: 9, amt: [400, 40000], err: "amount off by one digit" },
    { id: "bank", name: "Payout bank details change", short: "Payout bank change", band: 2, w: 3, err: "the request came from a look-alike domain" },
    { id: "big", name: "Refund over $500", short: "Large refund", band: 2, w: 3, amt: [500, 4000], err: "refund on an order flagged for fraud" }
  ];
  var CITIES = ["London", "Austin", "Singapore", "Berlin", "Nairobi", "Toronto", "Sydney", "São Paulo", "Lisbon", "Osaka", "Mexico City", "Chennai", "Dublin", "Seoul"];

  /* arrival-time profile: a morning and an afternoon peak */
  var CDF = (function () {
    var c = [0], s = 0;
    for (var m = 0; m < DAY; m++) {
      var f = 0.45 + Math.exp(-Math.pow((m - 120) / 75, 2)) + 1.1 * Math.exp(-Math.pow((m - 330) / 85, 2));
      s += f; c.push(s);
    }
    return c.map(function (v) { return v / s; });
  })();
  function inv(u) { var lo = 0, hi = DAY; while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (CDF[mid] < u) lo = mid; else hi = mid; } var a = CDF[lo], b = CDF[hi]; return lo + (b > a ? (u - a) / (b - a) : 0); }

  var ITEMS = (function () {
    var r = M.rng(SEED), out = [], pairs = CLS.map(function (c, i) { return [i, c.w]; });
    for (var i = 0; i < MAX; i++) {
      var ci = r.weighted(pairs), c = CLS[ci];
      var amt = c.amt ? Math.round(r.logn(c.amt[0], c.amt[1])) * 100 : 0;
      var o = { i: i, c: c, amt: amt, city: r.pick(CITIES), uT: r(), uErr: r(), uSam: r(), uDet: r(), uReg: r(), uOdd: r(), jit: r() * 2 - 1 };
      o.band = c.band;
      if (c.id === "supplier" && amt >= 500000) o.band = 2;
      o.odd = o.uOdd < 0.035 && o.band < 2;          // unusual for its class: code raises it to high
      if (o.odd) o.band = 2;
      out.push(o);
    }
    return out;
  })();

  var st = { mode: "off", N: 400, err: 0.01, R: 2, floor: 0.10, t: 0, done: false, started: false };
  var el = function (s) { return root.querySelector(s); };
  var canvas = el("canvas"), G = null, C = M.colors();
  var cnt = { act: el("[data-c=act]"), rev: el("[data-c=rev]"), sec: el("[data-c=sec]"), caught: el("[data-c=caught]"), miss: el("[data-c=miss]"), hrs: el("[data-c=hrs]") };
  var playBtn = el("[data-act=play]");
  var SPAN = 18, HOLD = 1.2;

  /* ---------- the day, computed up front ---------- */
  var IT = [], REV = [], EV = [], FIND = [], REG = [];
  function rate(it, m) {
    if (st.mode === "off") return [1, "every action"];
    if (it.band === 2) return [1, it.odd ? "unusual for its class" : "high stakes"];
    for (var k = 0; k < FIND.length; k++) { var f = FIND[k]; if (f.cls === it.c.id && f.t <= m && m < f.t + TIGHT) return [1, TIGHTR]; }
    if (it.band === 1) return [st.med, "medium-risk sample"];
    return [st.floor, "floor sample"];
  }
  function compute() {
    IT = ITEMS.slice(0, st.N).map(function (o) { return { o: o, c: o.c, band: o.band, arr: inv(o.uT) }; }).sort(function (a, b) { return a.arr - b.arr; });
    var sh = [0, 0, 0]; IT.forEach(function (x) { sh[x.band]++; });
    var m0 = Math.max(0.2, (IT.length - 1.5 * sh[1] - 5 * sh[2]) / Math.max(1, sh[0])), mult = [m0, 1.5, 5];
    IT.forEach(function (x) {
      x.err = x.o.uErr < st.err * mult[x.band];
      x.reg = !!x.c.reg && x.arr >= REG_T && x.o.uReg < REG_P;
      if (x.reg) x.err = true;
    });
    // size the medium sample to the team: aim for about 90 seconds a review, never below the floor
    var target = st.R * PHI * DAY * 60 / 90, medN = sh[1] - IT.filter(function (x) { return x.o.odd && x.c.band === 1; }).length;
    st.med = Math.max(st.floor, Math.min(MED, (target - sh[2] - st.floor * sh[0]) / Math.max(1, medN)));
    REV = []; EV = []; FIND = [];
    var R = st.R, free = [], done = [], q = [], ai = 0, n = IT.length;
    for (var k = 0; k < R; k++) { free.push(0); done.push(0); }
    var guard = 0;
    while ((ai < n || q.length) && guard++ < 10000) {
      var nextArr = ai < n ? IT[ai].arr : Infinity, rf = 0;
      for (k = 1; k < R; k++) if (free[k] < free[rf]) rf = k;
      var ts = q.length ? Math.max(free[rf], q[0].arr) : Infinity;
      if (q.length && ts <= nextArr) {
        var x = q.shift(), Q = q.length + 1, s, dec;
        if (ts >= DAY) { s = 2; dec = DAY; }
        else {
          var cap = R * PHI * (DAY - ts) * 60;
          var habit = 0.3 + 0.7 * Math.exp(-done[rf] / 110);   // a usually-right agent earns faster clicks
          s = Math.max(3, Math.min(S0 / (1 + (Q - 1) / Q0), cap / Q, S0) * habit);
          dec = Math.min(DAY, ts + s / (60 * PHI));
        }
        var v = 0.5 + 0.5 * Math.exp(-done[rf] / 100), p = PMAX * (1 - Math.exp(-s / TAU)) * v;
        if (x.why === TIGHTR) p = Math.max(p, 0.9);    // the card names the pattern found, so it's quick to check
        done[rf]++; free[rf] = dec;
        x.s = s; x.dec = dec; x.who = rf; x.p = p;
        x.res = x.err ? (x.o.uDet < p ? "caught" : "through") : "ok";
        if (x.res === "caught" && st.mode === "on" && x.band < 2) FIND.push({ cls: x.c.id, t: dec, x: x });
        REV.push(x); EV.push({ t: dec, x: x });
      } else {
        var y = IT[ai++], rr = rate(y, y.arr);
        y.why = rr[1];
        y.rev = rr[0] >= 1 || y.o.uSam < rr[0];
        if (y.rev) q.push(y);
        else { y.res = y.err ? "through" : "ok"; y.dec = y.arr; if (y.err) EV.push({ t: y.arr, x: y }); }
      }
    }
    EV.sort(function (a, b) { return a.t - b.t; });
    REG = IT.filter(function (x) { return x.reg; });
    st.end = SPAN + HOLD;
  }
  function minute(t) { return Math.max(0, Math.min(DAY, t / SPAN * DAY)); }
  function counts(m) {
    var c = { act: 0, rev: 0, caught: 0, miss: 0, sec: 0, hrs: 0, wait: 0, lastN: 0, lastS: 0, allS: 0 };
    IT.forEach(function (x) {
      if (x.arr > m) return;
      c.act++;
      if (x.rev) {
        if (x.dec <= m) { c.rev++; c.hrs += x.s; c.allS += x.s; if (x.dec > m - 60) { c.lastN++; c.lastS += x.s; } if (x.res === "caught") c.caught++; else if (x.res === "through") c.miss++; }
        else c.wait++;
      } else if (x.res === "through") c.miss++;
    });
    c.hrs /= 3600;
    return c;
  }
  function clock(m) { var h = 9 + Math.floor(m / 60), mm = Math.floor(m % 60), ap = h >= 12 ? "PM" : "AM", h12 = h > 12 ? h - 12 : h; return h12 + ":" + (mm < 10 ? "0" : "") + mm + " " + ap; }
  function hourLbl(h) { var ap = h >= 12 ? " PM" : " AM", h12 = h > 12 ? h - 12 : h; return h12 + ap; }

  /* ---------- layout & drawing ---------- */
  function layout() {
    var w = canvas.parentNode.clientWidth, nar = w < 640;
    G = M.fit(canvas, nar ? 600 : 428);
    var W = G.w, L = {};
    if (!nar) { L.x0 = 104; L.x1 = W - 28; L.rows = [92, 124, 160]; L.half = [11, 11, 17]; L.axis = 194; L.bt = 256; L.bb = 380; L.lane = 66; }
    else { L.x0 = 74; L.x1 = W - 16; L.rows = [128, 164, 210]; L.half = [13, 13, 22]; L.axis = 250; L.bt = 300; L.bb = 512; L.lane = 96; }
    G.L = L; G.nar = nar;
  }
  function X(m) { return G.L.x0 + (G.L.x1 - G.L.x0) * m / DAY; }
  var LS0 = Math.log(2), LS1 = Math.log(240);
  function Y(s) { var L = G.L; return L.bb - (Math.log(Math.max(2, Math.min(240, s))) - LS0) / (LS1 - LS0) * (L.bb - L.bt); }
  function text(ctx, s, x, y, size, color, weight, align, font) { ctx.font = (weight || 600) + " " + size + "px " + (font || C.sans); ctx.fillStyle = color; ctx.textAlign = align || "center"; ctx.textBaseline = "middle"; ctx.fillText(s, x, y); }
  function dot(ctx, x, y, r, fill, stroke, lw) { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); if (fill) { ctx.fillStyle = fill; ctx.fill(); } if (stroke) { ctx.lineWidth = lw || 1.5; ctx.strokeStyle = stroke; ctx.stroke(); } }

  function draw() {
    if (!G) layout();
    var ctx = G.ctx, W = G.w, H = G.h, L = G.L, nar = G.nar, on = st.mode === "on", m = st.started ? minute(st.t) : 0;
    ctx.clearRect(0, 0, W, H);
    var c = counts(m);
    // title and status
    var t1 = on ? "Motif on" : "Motif off", t2 = on ? "a risk-weighted sample, floor " + Math.round(st.floor * 100) + "%" : "every action waits for a person";
    if (!nar) {
      text(ctx, t1 + ": " + t2, 20, 28, 17, on ? C.teal : C.red, 650, "left");
      if (st.started) text(ctx, clock(m) + " · waiting for a person: " + M.int(c.wait), W - 24, 28, 16, C.ink, 600, "right", C.mono);
    } else {
      text(ctx, t1, W / 2, 18, 16, on ? C.teal : C.red, 700);
      text(ctx, t2, W / 2, 40, 15, on ? C.teal : C.red, 600);
      if (st.started) text(ctx, clock(m) + " · waiting: " + M.int(c.wait), W / 2, 68, 15, C.ink, 600, "center", C.mono);
    }
    // lane A frame
    text(ctx, nar ? "Agent actions" : "Agent actions, by risk", nar ? 14 : 20, L.lane, 15, C.ink, 650, "left");
    for (var b = 0; b < 3; b++) {
      var ry = L.rows[2 - b];
      ctx.fillStyle = C.sheet2; ctx.fillRect(L.x0, ry - L.half[2 - b] - 3, L.x1 - L.x0, 2 * L.half[2 - b] + 6);
      text(ctx, BAND[b], L.x0 - 10, ry, nar ? 13.5 : 14.5, b === 2 ? C.ink : C.ink2, 600, "right");
    }
    // hour axis
    ctx.strokeStyle = C.rule2; ctx.lineWidth = 1;
    for (var h = 9; h <= 17; h++) {
      var hx = X((h - 9) * 60);
      ctx.beginPath(); ctx.moveTo(hx, L.axis - 8); ctx.lineTo(hx, L.axis - 3); ctx.stroke();
      if (!nar || h % 2 === 1) text(ctx, nar ? String(h > 12 ? h - 12 : h) : hourLbl(h), hx, L.axis + 8, 13, C.ink2, 500);
    }
    // the 12:30 prompt update
    var rx = X(REG_T);
    ctx.save(); ctx.strokeStyle = C.amber; ctx.lineWidth = 2; ctx.setLineDash([5, 4]);
    ctx.beginPath(); ctx.moveTo(rx, L.rows[0] - L.half[0] - 8); ctx.lineTo(rx, L.bb); ctx.stroke(); ctx.restore();
    text(ctx, nar ? "12:30 prompt update" : "12:30 · agent prompt updated", rx + 6, L.rows[0] - L.half[0] - 16, 13.5, C.amberInk, 650, "left");
    // actions
    var flash = [];
    IT.forEach(function (x) {
      var px = X(x.arr), py = L.rows[2 - x.band] + x.o.jit * L.half[2 - x.band] * 0.8;
      if (x.arr > m) { dot(ctx, px, py, 2, C.rule2); return; }
      var decided = x.dec <= m;
      if (x.rev && !decided) { dot(ctx, px, py, 3.4, C.sheet, C.ink2, 1.4); return; }
      if (x.res === "caught") { flash.push([px, py, m - x.dec, C.teal]); return; }
      if (x.res === "through") { flash.push([px, py, m - x.dec, C.red]); return; }
      if (x.rev) dot(ctx, px, py, 2.8, C.ink2); else dot(ctx, px, py, 2.2, C.gray);
    });
    flash.forEach(function (f) { dot(ctx, f[0], f[1], 5.2, f[3], C.sheet, 1.2); if (f[2] < 25 && st.started) { ctx.globalAlpha = 1 - f[2] / 25; dot(ctx, f[0], f[1], 6 + f[2] * 0.6, null, f[3], 2); ctx.globalAlpha = 1; } });
    // lane B: seconds per review (log scale)
    text(ctx, "Seconds a person spends on each review", nar ? 14 : 20, L.bt - 18, 15, C.ink, 650, "left");
    ctx.fillStyle = C.redSoft; ctx.fillRect(L.x0, Y(10), L.x1 - L.x0, L.bb - Y(10));
    text(ctx, nar ? "under 10 s: a click" : "under 10 seconds: a click, not a review", L.x1 - 8, (Y(10) + L.bb) / 2, 13.5, C.red, 650, "right");
    [3, 10, 30, 120].forEach(function (s) {
      ctx.strokeStyle = C.rule; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(L.x0, Y(s)); ctx.lineTo(L.x1, Y(s)); ctx.stroke();
      text(ctx, s >= 60 ? (s / 60) + " min" : s + " s", L.x0 - 10, Y(s), 13, C.ink2, 500, "right", C.mono);
    });
    ctx.strokeStyle = C.rule2; ctx.beginPath(); ctx.moveTo(L.x0, L.bt - 4); ctx.lineTo(L.x0, L.bb); ctx.lineTo(L.x1, L.bb); ctx.stroke();
    var shown = REV.filter(function (x) { return x.dec <= m; });
    shown.forEach(function (x) {
      var px = X(x.dec), py = Y(x.s) + (x.o.jit * 3);
      if (x.res === "caught") dot(ctx, px, py, 4.6, C.teal);
      else if (x.res === "through") dot(ctx, px, py, 4.6, C.red);
      else { ctx.globalAlpha = 0.55; dot(ctx, px, py, 2.3, C.ink2); ctx.globalAlpha = 1; }
    });
    // rolling average, 45-minute window
    if (shown.length) {
      ctx.save(); ctx.strokeStyle = C.ink; ctx.lineWidth = 2.5; ctx.beginPath(); var first = true;
      for (var mm = 15; mm <= m + 0.01; mm += 5) {
        var w0 = 0, n0 = 0;
        for (var k = 0; k < shown.length; k++) { var d = shown[k].dec; if (d > mm - 45 && d <= mm) { w0 += shown[k].s; n0++; } }
        if (!n0) { first = true; continue; }
        var ax = X(mm), ay = Y(w0 / n0);
        if (first) { ctx.moveTo(ax, ay); first = false; } else ctx.lineTo(ax, ay);
      }
      ctx.stroke(); ctx.restore();
    }
    // playhead
    if (st.started && m < DAY) {
      var px2 = X(m);
      ctx.strokeStyle = C.ink; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(px2, L.rows[0] - L.half[0] - 4); ctx.lineTo(px2, L.bb); ctx.stroke();
    }
    if (!st.started) {
      var bx = (L.x0 + L.x1) / 2, bw = nar ? L.x1 - L.x0 - 6 : 520, bh = nar ? 62 : 46, by = nar ? Y(40) : (L.bt + L.bb) / 2;
      ctx.fillStyle = C.sheet; ctx.globalAlpha = 0.94; M.roundRect(ctx, bx - bw / 2, by - bh / 2, bw, bh, 10); ctx.fill(); ctx.globalAlpha = 1; ctx.strokeStyle = C.rule2; ctx.lineWidth = 1; ctx.stroke();
      if (nar) { text(ctx, "Press Play to run the day:", bx, by - 12, 14.5, C.ink, 600); text(ctx, M.int(st.N) + " actions, 9 AM to 5 PM", bx, by + 12, 14.5, C.ink, 600); }
      else text(ctx, "Press Play to run the day: " + M.int(st.N) + " agent actions, 9 AM to 5 PM", bx, by, 16, C.ink, 600);
    }
    // legend
    var lg = H - (nar ? 46 : 18);
    if (!nar) legend(ctx, [[C.gray, "ran without review"], [C.ink2, "reviewed, fine"], [null, "waiting for a person"], [C.teal, "error caught"], [C.red, "error went through"]], 20, lg);
    else { legend(ctx, [[C.gray, "ran unreviewed"], [C.ink2, "reviewed"], [null, "waiting"]], 14, lg); legend(ctx, [[C.teal, "error caught"], [C.red, "error went through"]], 14, lg + 24); }
    // counters
    cnt.act.textContent = M.int(c.act); cnt.rev.textContent = M.int(c.rev);
    cnt.sec.textContent = c.lastN ? M.int(c.lastS / c.lastN) + " s" : "–";
    cnt.caught.textContent = M.int(c.caught); cnt.miss.textContent = M.int(c.miss); cnt.hrs.textContent = c.hrs.toFixed(1) + " h";
    panels(m);
  }
  function legend(ctx, items, x, y) {
    ctx.font = "500 13.5px " + C.sans;
    items.forEach(function (it) {
      if (it[0]) dot(ctx, x + 5, y, 5, it[0]); else dot(ctx, x + 5, y, 4.4, C.sheet, C.ink2, 1.4);
      text(ctx, it[1], x + 15, y, 13.5, C.ink2, 500, "left");
      ctx.font = "500 13.5px " + C.sans; x += 15 + ctx.measureText(it[1]).width + 20;
    });
  }

  /* ---------- panels: review log, sample rates, the regression ---------- */
  var logBody = document.querySelector("#sa-log tbody"), rates = document.getElementById("sa-rates"), story = document.getElementById("sa-story"), lastKey = "";
  function actionLabel(x) { return (x.c.short || x.c.name) + (x.o.amt ? " " + M.money0(x.o.amt) : "") + ", " + x.o.city; }
  function panels(m) {
    var key = st.mode + "|" + Math.floor(m) + "|" + (st.started ? 1 : 0);
    if (key === lastKey) return; lastKey = key;
    // log: reviews done, plus errors that ran without review
    var rows, ev = [];
    IT.forEach(function (x) { if (x.rev && x.dec <= m) ev.push([x.dec, x]); else if (!x.rev && x.res === "through" && x.arr <= m) ev.push([x.arr, x]); });
    ev.sort(function (a, b) { return a[0] - b[0]; });
    rows = ev.slice(-7).reverse().map(function (e) {
      var x = e[1], cls = x.res === "through" ? "bad" : (x.res === "caught" ? "ref" : "ok");
      var res = x.res === "ok" ? "Approved" : (x.res === "caught" ? "Caught: " + x.c.err : (x.rev ? "Approved, but " + x.c.err : "Ran unreviewed: " + x.c.err));
      return "<tr class='" + cls + "'><td class=k>" + clock(e[0]).replace(" ", "&nbsp;") + "</td><td>" + actionLabel(x) + "</td><td class=hide-sm>" + (x.rev ? x.why : "not sampled") + "</td><td class='n hide-sm'>" + (x.rev ? M.int(x.s) + " s" : "–") + "</td><td>" + res + "</td></tr>";
    });
    logBody.innerHTML = rows.length ? rows.join("") : '<tr class="empty"><td colspan="5" class="note">' + (st.started ? "The first actions are coming in." : "The log fills as the day runs.") + "</td></tr>";
    // sample rates right now
    var on = st.mode === "on", h = "";
    var groups = CLS.filter(function (c) { return c.band < 2; });
    function row(name, band, r, note, tight) {
      var pc = Math.round(r * 100);
      return '<div class="sa-rate' + (tight ? " tight" : "") + '"><span class="nm">' + name + '</span><span class="bd">' + band + '</span><span class="bar"><i style="width:' + Math.max(pc, 1.5) + '%"></i></span><span class="pc">' + pc + "%</span>" + (note ? '<span class="why">' + note + "</span>" : "") + "</div>";
    }
    if (!on) {
      h = row("Every action, every class", "All", 1, "a person approves all of them before they run", false);
    } else {
      h += row("High stakes, any class", "High", 1, "payout changes, refunds over $500, large supplier payments", false);
      h += row("Unusual for its class", "High", 1, "code flags it, so it's never sampled away", false);
      groups.forEach(function (c) {
        var act = null;
        for (var k = 0; k < FIND.length && !act; k++) { var f = FIND[k]; if (f.cls === c.id && f.t <= m && m < f.t + TIGHT) act = f; }
        if (act) h += row(c.name, BAND[c.band], 1, "tightened at " + clock(act.t) + " after a finding", true);
        else h += row(c.name, BAND[c.band], c.band === 1 ? st.med : st.floor, c.band === 0 && st.floor === 0 ? "no floor: nobody ever looks" : "", false);
      });
    }
    rates.innerHTML = h;
    // the 12:30 regression
    var so = "", after = REG.filter(function (x) { return x.arr <= m; });
    if (!st.started || m < REG_T) so = '<p class="note">At 12:30 a prompt update goes out. After it, about 1 in 3 small refunds pays back the whole order instead of the returned item. Nothing about these refunds looks risky: small amounts, known customers.</p>';
    else {
      var caught = after.filter(function (x) { return x.res === "caught" && x.dec <= m; }), thr = after.filter(function (x) { return x.res === "through" && x.dec <= m; });
      var first = caught.length ? caught.reduce(function (a, b) { return a.dec < b.dec ? a : b; }) : null;
      var lead = '<div class="title">Since 12:30: ' + M.int(after.length) + " small refunds went wrong</div>";
      if (!on) {
        var fast = thr.filter(function (x) { return x.rev && x.s < 10; }).length;
        so = lead + "<p>Every one of them reached a person.</p>" + (thr.length ? '<div class="verdict bad">' + M.int(thr.length) + " were approved anyway" + (fast ? ", " + M.int(fast) + " of them in under 10 seconds" : "") + ". " + (caught.length ? M.int(caught.length) + " caught. " : "") + "The cards said what every other card said.</div>" : (caught.length ? '<div class="verdict good">' + M.int(caught.length) + " caught so far.</div>" : ""));
      } else if (!first) {
        so = lead + '<div class="verdict bad">' + (st.floor === 0 ? "With no floor, small refunds are never sampled. Nobody will see this today." : "None sampled yet, so nobody has seen it. " + M.int(thr.length) + " ran unreviewed.") + "</div>";
      } else {
        var before = after.filter(function (x) { return x.res === "through" && x.dec <= first.dec; }).length, delay = Math.round(first.dec - REG_T);
        so = lead + '<div class="verdict good">First found at ' + clock(first.dec) + " by the " + (first.why === "floor sample" ? "floor sample" : first.why) + ", " + (delay >= 60 ? Math.floor(delay / 60) + " h " : "") + (delay % 60) + " min after the update. Small refunds went to 100% review. " + M.int(before) + " ran unreviewed before that, " + M.int(caught.length) + " caught so far.</div>";
      }
    }
    story.innerHTML = so;
  }

  /* ---------- loop ---------- */
  var lp = M.loop(function (dt) { st.t += dt; if (st.t >= st.end) { st.t = st.end; finish(); draw(); return false; } draw(); });
  function setPlay(s) { playBtn.textContent = s; }
  var runs = [], runsBody = document.querySelector("#sa-runs tbody");
  function finish() {
    if (st.done) return; st.done = true; setPlay("Replay");
    var c = counts(DAY);
    runs.unshift({ mode: st.mode, floor: st.floor, N: st.N, err: st.err, R: st.R, c: c }); runs = runs.slice(0, 6);
    runsBody.innerHTML = runs.map(function (r) {
      var md = r.mode === "off" ? '<span class="bad">off</span>' : '<span class="good">on</span> · floor ' + Math.round(r.floor * 100) + "%";
      return "<tr><td>" + md + "</td><td class=n>" + M.int(r.N) + "</td><td class='n hide-sm'>" + (r.err * 100).toFixed(1) + "%</td><td class='n hide-sm'>" + r.R + "</td><td class=n>" + M.int(r.c.rev) + "</td><td class='n hide-sm'>" + (r.c.rev ? M.int(r.c.allS / r.c.rev) + " s" : "–") + "</td><td class=n>" + M.int(r.c.caught) + "</td><td class=n>" + M.int(r.c.miss) + "</td><td class='n hide-sm'>" + r.c.hrs.toFixed(1) + " h</td></tr>";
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

  var floorIn = el("[data-ctl=floor]");
  function syncFloor() { floorIn.disabled = st.mode !== "on"; floorIn.closest(".ctl").classList.toggle("dim", st.mode !== "on"); }
  M.bindSeg(el("[data-ctl=mode]"), function (v) { st.mode = v; syncFloor(); reset(false); });
  M.bindRange(el("[data-ctl=n]"), el("[data-out=n]"), function (v) { return M.int(v); }, function (v) { st.N = v; reset(false); });
  M.bindRange(el("[data-ctl=err]"), el("[data-out=err]"), function (v) { return (v / 10).toFixed(1) + "%"; }, function (v) { st.err = v / 1000; reset(false); });
  M.bindRange(el("[data-ctl=r]"), el("[data-out=r]"), function (v) { return String(v); }, function (v) { st.R = v; reset(false); });
  M.bindRange(floorIn, el("[data-out=floor]"), function (v) { return v ? v + "%" : "0% (no floor)"; }, function (v) { st.floor = v / 100; reset(false); });
  window.addEventListener("resize", function () { var w = canvas.parentNode.clientWidth; if (G && Math.abs(w - G.w) > 2) { layout(); draw(); } });
  window.addEventListener("motifs:theme", function () { C = M.colors(); lastKey = ""; draw(); });

  syncFloor(); compute(); layout();
  if (M.reduced) { st.t = st.end; st.started = true; finish(); setPlay("Run again"); }
  draw();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { draw(); });
  window.__sa = {
    st: st,
    seek: function (t) { lp.pause(); st.started = true; st.t = Math.min(t, st.end); if (st.t >= st.end) finish(); lastKey = ""; draw(); },
    set: function (sel, v) { var e = el(sel); if (e.tagName === "INPUT") { e.value = v; e.dispatchEvent(new Event("input")); } else el(sel + ' [data-v="' + v + '"]').click(); },
    stats: function () { var c = counts(DAY); return { reviews: c.rev, caught: c.caught, miss: c.miss, hrs: +c.hrs.toFixed(2), avgS: c.rev ? Math.round(c.allS / c.rev) : 0, errors: IT.filter(function (x) { return x.err; }).length, reg: REG.length, find: FIND.map(function (f) { return f.cls + "@" + clock(f.t); }) }; }
  };
})();
