/* M11 · Stale-Data Guard · simulation
   One trading day, 7 AM to 7 PM, at a distributor of pumps and valves with warehouses in Rotterdam and Austin.
   An AI agent answers 300 requests: quotes (price list + exchange rate), orders (stock + carrier cutoff) and
   returns-policy questions. Each fact sits in a fact store, loaded by feeds that sometimes fail. At 11:40 the
   price-list sync fails; at 12:00 a new list takes effect. At 15:00 the returns policy changes.
   Motif off: the agent uses whatever is cached. Motif on: code checks each fact's age against a maximum for its
   kind (and its version's end date), treats a failed load as stale, reads the source again, and when the source
   is down it holds orders and answers quotes with an "as of" caveat. Seeded; every number is illustrative. */
(function () {
  "use strict";
  var M = window.Motifs, root = document.getElementById("sim-sdg");
  if (!M || !root) return;

  var SEED = 1111, DAY = 720, N = 300, SPAN = 18, HOLD = 1.2;
  var MULTS = [0.5, 1, 2, 4, 8];
  var PRICE_T = 300, POL_T = 480, PRICE_OUT = [280, 540], LAG = [430, 570];
  var FACTS = [
    { id: "stR", name: "Stock", where: "Rotterdam", iv: 5, max: 15, rate: 1 / 75, why: "promised stock that was gone" },
    { id: "stA", name: "Stock", where: "Austin", iv: 5, max: 15, rate: 1 / 75, why: "promised stock that was gone" },
    { id: "fx", name: "EUR/USD rate", ns: "EUR/USD", where: "market feed", iv: 15, max: 60, rate: 1 / 240, why: "quoted on a rate that had moved" },
    { id: "price", name: "Price list", ws: "pricing", where: "pricing system", iv: 60, ver: [PRICE_T], why: "quoted the old price list" },
    { id: "cut", name: "Carrier cutoff", ns: "Cutoff", where: "carrier feed", iv: 30, max: 120, rate: 1 / 800, why: "promised same-day shipping after the cutoff moved" },
    { id: "pol", name: "Returns policy", ns: "Returns", ws: "doc index", where: "document index", ver: [POL_T], init: -300, why: "quoted the expired returns policy" }
  ];
  var FX = {}; FACTS.forEach(function (f, i) { f.i = i; FX[f.id] = f; });
  var TYPES = [["quote", 35], ["order", 45], ["policy", 20]];
  var CITIES = ["London", "Austin", "Singapore", "Berlin", "Nairobi", "Toronto", "Sydney", "São Paulo", "Lisbon", "Osaka", "Mexico City", "Chennai", "Dubai", "Seoul"];
  var GOODS = ["valves", "pumps", "fittings", "gaskets", "flow meters"];

  /* ---------- what's fixed by the seed: true changes, feed luck, requests ---------- */
  var CDF = (function () {
    var c = [0], s = 0;
    for (var m = 0; m < DAY; m++) { s += 0.4 + Math.exp(-Math.pow((m - 180) / 80, 2)) + 0.9 * Math.exp(-Math.pow((m - 480) / 90, 2)); c.push(s); }
    return c.map(function (v) { return v / s; });
  })();
  function inv(u) { var lo = 0, hi = DAY; while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (CDF[mid] < u) lo = mid; else hi = mid; } var a = CDF[lo], b = CDF[hi]; return lo + (b > a ? (u - a) / (b - a) : 0); }

  FACTS.forEach(function (f) {
    var r = M.rng(SEED + 17 * (f.i + 1));
    f.chg = [];
    if (f.rate) { var t = -400; while (t < DAY) { t += -Math.log(1 - r()) / f.rate; if (t < DAY) f.chg.push(t); } }
    if (f.ver) f.chg = f.chg.concat(f.ver);
    if (f.id === "stA") for (var q = LAG[0] + 12; q < LAG[1]; q += 26) f.chg.push(q);  // stock keeps selling while the export is frozen
    f.chg.sort(function (a, b) { return a - b; });
    f.slots = [];
    if (f.iv) for (var k = 0; k * f.iv < DAY; k++) f.slots.push({ t: k * f.iv + 0.5, u: r(), uD: r(), uT: r() });
  });
  var REQ = (function () {
    var r = M.rng(SEED), out = [];
    for (var i = 0; i < N; i++) {
      var type = r.weighted(TYPES), wh = r() < 0.5 ? "stR" : "stA";
      out.push({ i: i, type: type, t: inv(r()), wh: wh, city: r.pick(CITIES), good: r.pick(GOODS), qty: 10 * r.int(2, 60) });
    }
    out.sort(function (a, b) { return a.t - b.t; });
    out.forEach(function (q) { q.used = q.type === "quote" ? ["fx", "price"] : q.type === "order" ? [q.wh, "cut"] : ["pol"]; });
    return out;
  })();

  var st = { mode: "off", fail: 0.10, age: 1, t: 0, done: false, started: false };
  var el = function (s) { return root.querySelector(s); };
  var canvas = el("canvas"), G = null, C = M.colors();
  var cnt = { act: el("[data-c=act]"), wrong: el("[data-c=wrong]"), fresh: el("[data-c=fresh]"), held: el("[data-c=held]"), cav: el("[data-c=cav]"), reads: el("[data-c=reads]") };
  var playBtn = el("[data-act=play]");

  /* ---------- the day, computed up front ---------- */
  function lim(f) { return f.max ? f.max * MULTS[st.age] : Infinity; }
  function lastLE(arr, t) { var v = null; for (var i = 0; i < arr.length && arr[i] <= t; i++) v = arr[i]; return v; }
  function outAt(f, t) { for (var i = 0; i < f.outs.length; i++) { var o = f.outs[i]; if (o.a <= t && t < o.b) return o; } return null; }
  function asOf(f, t) { var a = f.init !== undefined ? f.init : -2, s = lastLE(f.succ, t), g = lastLE(f.gref, t); if (s !== null && s > a) a = s; if (g !== null && g > a) a = g; return a; }
  function changed(f, a, t) { for (var i = 0; i < f.chg.length; i++) { var c = f.chg[i]; if (c > a && c <= t) return true; if (c > t) break; } return false; }
  function verEnd(f, a) { if (!f.ver) return Infinity; for (var i = 0; i < f.ver.length; i++) if (f.ver[i] > a) return f.ver[i]; return Infinity; }
  function staleAt(f, t, a) {
    var o = outAt(f, t);
    return (t - a) > lim(f) || verEnd(f, a) <= t || (o && o.type !== "lag" && a <= o.a);
  }
  function compute() {
    var p = st.fail;
    FACTS.forEach(function (f) {
      f.outs = []; f.succ = []; f.gref = [];
      if (f.id === "price") f.outs.push({ a: PRICE_OUT[0], b: PRICE_OUT[1], type: "job", story: true });
      if (f.id === "stA") f.outs.push({ a: LAG[0], b: LAG[1], type: "lag", story: true });
      if (!f.iv) return;
      var h = 1 - Math.pow(1 - p, f.iv / 60), cur = null;
      f.slots.forEach(function (s) {
        var o = outAt(f, s.t);
        if (o) return;
        if (p > 0 && s.u < h) { f.outs.push({ a: s.t, b: s.t + 30 + s.uD * 180, type: s.uT < 0.25 ? "down" : (s.uT < 0.6 ? "lag" : "job") }); return; }
        f.succ.push(s.t);
      });
      f.outs.sort(function (a, b) { return a.a - b.a; });
    });
    var on = st.mode === "on";
    REQ.forEach(function (q) {
      q.facts = []; q.res = "ok"; q.why = ""; q.reads = 0;
      var wrong = null, failed = false, refreshed = false;
      q.used.forEach(function (id) {
        var f = FX[id], a = asOf(f, q.t), x = { f: f, a: a, age: q.t - a };
        if (on && staleAt(f, q.t, a)) {
          var o = outAt(f, q.t);
          if (o && o.type === "down") { x.failed = true; failed = true; }
          else { f.gref.push(q.t); x.a = q.t; x.age = 0; x.read = true; refreshed = true; q.reads++; }
        }
        if (!x.failed && changed(f, x.a, q.t)) { x.wrong = true; if (!wrong) wrong = f; }
        q.facts.push(x);
      });
      if (wrong) { q.res = "wrong"; q.why = wrong.why; }
      else if (failed) q.res = q.type === "order" ? "held" : "caveat";
      else if (refreshed) q.res = "fresh";
    });
    st.end = SPAN + HOLD;
  }
  function minute(t) { return Math.max(0, Math.min(DAY, t / SPAN * DAY)); }
  function counts(m) {
    var c = { act: 0, wrong: 0, fresh: 0, held: 0, cav: 0, reads: 0, price: 0, priceWrong: 0, priceRead: 0, pol: 0, polWrong: 0, lag: 0, lagWrong: 0 };
    REQ.forEach(function (q) {
      if (q.t > m) return;
      c.act++; c.reads += q.reads;
      if (q.res === "wrong") c.wrong++; else if (q.res === "fresh") c.fresh++; else if (q.res === "held") c.held++; else if (q.res === "caveat") c.cav++;
      if (q.type === "quote" && q.t >= PRICE_T && q.t < PRICE_OUT[1]) { c.price++; if (q.why === FX.price.why) c.priceWrong++; if (q.facts[1].read) c.priceRead++; }
      if (q.type === "policy" && q.t >= POL_T) { c.pol++; if (q.res === "wrong") c.polWrong++; }
      if (q.type === "order" && q.wh === "stA" && q.t >= LAG[0] && q.t < LAG[1]) { c.lag++; if (q.facts[0].wrong) c.lagWrong++; }
    });
    return c;
  }
  function clock(m) { var mm = Math.round(m) + 7 * 60, h = Math.floor(mm / 60), n = mm % 60; if (n < 0) { n += 60; h--; } if (h < 0) h += 24; return (h < 10 ? "0" : "") + h + ":" + (n < 10 ? "0" : "") + n; }
  function dur(x) { x = Math.round(x); return x < 60 ? x + " min" : Math.floor(x / 60) + " h" + (x % 60 ? " " + (x % 60 < 10 ? "0" : "") + (x % 60) : ""); }
  function maxShort(f) { return f.id === "price" ? "end date" : f.id === "pol" ? "version, expiry" : dur(lim(f)); }
  function maxTxt(f) { if (f.id === "price") return "until its end date"; if (f.id === "pol") return "version and expiry"; return dur(lim(f)); }
  function reqLabel(q) { return q.type === "quote" ? "Quote, " + q.qty + " " + q.good + ", " + q.city : q.type === "order" ? "Order, " + q.qty + " " + q.good + " from " + FX[q.wh].where + ", " + q.city : "Returns question, " + q.city; }
  function reqShort(q) { return q.type === "quote" ? "Quote · " + q.city : q.type === "order" ? "Order · " + FX[q.wh].where : "Returns · " + q.city; }

  /* ---------- layout & drawing ---------- */
  function layout() {
    var w = canvas.parentNode.clientWidth, nar = w < 760;
    G = M.fit(canvas, nar ? 940 : 470);
    var W = G.w, L = { cards: [] };
    if (!nar) {
      var cw = Math.min(250, (W * 0.64 - 20 - 28) / 3), ch = 150, gx = 14, gy = 14, x0 = 20, y0 = 56;
      for (var i = 0; i < 6; i++) L.cards.push([x0 + (i % 3) * (cw + gx), y0 + Math.floor(i / 3) * (ch + gy), cw, ch]);
      L.ox = x0 + 3 * cw + 2 * gx + 24; L.ow = W - 20 - L.ox; L.oy = 56; L.ob = 5; L.bh = 52; L.bg = 8; L.day = 410; L.leg = 448;
    } else {
      var cw2 = (W - 28 - 10) / 2, ch2 = 136;
      for (var j = 0; j < 6; j++) L.cards.push([14 + (j % 2) * (cw2 + 10), 84 + Math.floor(j / 2) * (ch2 + 10), cw2, ch2]);
      L.ox = 14; L.ow = W - 28; L.oy = 84 + 3 * (ch2 + 10) + 14; L.ob = 4; L.bh = 56; L.bg = 8; L.day = L.oy + 34 + 4 * 64 + 30; L.leg = L.day + 62;
    }
    G.L = L; G.nar = nar;
  }
  function text(ctx, s, x, y, size, color, weight, align, font) { ctx.font = (weight || 600) + " " + size + "px " + (font || C.sans); ctx.fillStyle = color; ctx.textAlign = align || "center"; ctx.textBaseline = "middle"; ctx.fillText(s, x, y); }
  function fitText(ctx, s, maxW, size, weight, font) { ctx.font = (weight || 600) + " " + size + "px " + (font || C.sans); if (ctx.measureText(s).width <= maxW) return s; while (s.length > 4 && ctx.measureText(s + "…").width > maxW) s = s.slice(0, -1); return s + "…"; }
  function stateOf(f, m) {
    var a = asOf(f, m), age = m - a, o = outAt(f, m), L = lim(f), frac, col;
    var expired = verEnd(f, a) <= m;
    if (f.ver) frac = expired ? 1 : Math.min(0.9, age / (verEnd(f, a) - a || 1));
    else frac = age / L;
    if (expired) frac = 1;
    col = frac >= 1 ? C.red : frac >= 0.66 ? C.amber : C.teal;
    var flagged = st.mode === "on" && o && o.type !== "lag" && a <= o.a;
    if (flagged) col = C.red;
    return { a: a, age: age, o: o, frac: Math.min(1, frac), col: col, expired: expired, flagged: flagged, stale: frac >= 1 || flagged };
  }
  function card(ctx, f, box, m) {
    var x = box[0], y = box[1], w = box[2], h = box[3], nar = G.nar, s = stateOf(f, m), on = st.mode === "on";
    var hot = st.started && REQ.some(function (q) { return q.t <= m && q.t > m - 5 && q.used.indexOf(f.id) >= 0; });
    ctx.fillStyle = s.stale ? C.redSoft : C.sheet; M.roundRect(ctx, x, y, w, h, 12); ctx.fill();
    ctx.lineWidth = hot ? 2.5 : 1.3; ctx.strokeStyle = hot ? C.ink : (s.stale ? C.red : C.rule2); ctx.stroke();
    var pad = nar ? 10 : 14;
    var r = nar ? 17 : 30, cx = nar ? x + w - pad - r : x + pad + r, cy = nar ? y + 26 : y + 88;
    text(ctx, fitText(ctx, (nar && f.ns) || f.name, w - 2 * pad - (nar ? 2 * r + 4 : 0), nar ? 14.5 : 16, 650), x + pad, y + (nar ? 16 : 20), nar ? 14.5 : 16, C.ink, 650, "left");
    text(ctx, fitText(ctx, (nar && f.ws) || f.where, w - 2 * pad - (nar ? 2 * r + 4 : 0), nar ? 13 : 14, 500), x + pad, y + (nar ? 34 : 40), nar ? 13 : 14, C.ink2, 500, "left");
    // the freshness clock
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fillStyle = C.paper; ctx.fill(); ctx.lineWidth = nar ? 5 : 6; ctx.strokeStyle = C.rule; ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.max(0.04, s.frac) * Math.PI * 2); ctx.strokeStyle = s.col; ctx.lineCap = "round"; ctx.stroke(); ctx.lineCap = "butt";
    var ang = -Math.PI / 2 + s.frac * Math.PI * 2;
    ctx.strokeStyle = C.ink; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(ang) * r * 0.62, cy + Math.sin(ang) * r * 0.62); ctx.stroke();
    // as of, age, status
    var tx = nar ? x + pad : cx + r + 14, tw = x + w - pad - tx, ty = nar ? y + 74 : cy;
    text(ctx, "as of " + clock(s.a), tx, ty - (nar ? 19 : 22), nar ? 13.5 : 15, C.ink, 600, "left", C.mono);
    var ageTxt = f.ver ? (s.expired ? "version ended" : "current version") : dur(s.age) + " old";
    text(ctx, fitText(ctx, ageTxt, tw, nar ? 13 : 14.5, 600), tx, ty, nar ? 13 : 14.5, s.stale ? C.red : C.ink2, 600, "left");
    var st3 = s.o && s.o.type !== "lag" ? (s.o.type === "down" ? "source down" : (s.o.story ? "11:40 sync failed" : "load failed")) : (f.iv ? (s.o ? "feed says OK" : "feed OK") : "indexed at 02:00");
    var bad3 = s.o && s.o.type !== "lag";
    text(ctx, fitText(ctx, st3, tw, nar ? 13 : 14.5, 600), tx, ty + (nar ? 19 : 22), nar ? 13 : 14.5, bad3 ? C.red : C.ink2, bad3 ? 650 : 500, "left");
    var foot = nar ? (on ? (s.flagged ? "marked stale" : "max " + maxShort(f)) : "not checked") : on ? (s.flagged ? "marked stale by the guard" : "max: " + maxTxt(f)) : "max: " + maxShort(f) + " · not checked";
    text(ctx, fitText(ctx, foot, w - 2 * pad, nar ? 12.5 : 13.5, 600), x + pad, y + h - (nar ? 13 : 16), nar ? 12.5 : 13.5, on ? (s.flagged ? C.red : C.teal) : C.faint, 600, "left");
  }
  var RESCOL = function (q) { return q.res === "wrong" ? C.red : q.res === "ok" ? C.gray : C.teal; };
  function outcome(q) {
    var on = st.mode === "on", a = q.facts.reduce(function (x, y) { return Math.min(x, y.a); }, Infinity);
    if (q.res === "wrong") return q.why.charAt(0).toUpperCase() + q.why.slice(1);
    if (q.res === "fresh") return "Read the source again, then answered";
    if (q.res === "held") return "Held: stock source down, will confirm";
    if (q.res === "caveat") return "Answered \"as of " + clock(a) + ", may have changed\"";
    return on ? "Answered, as of " + clock(a) : "Answered";
  }
  function draw() {
    if (!G) layout();
    var ctx = G.ctx, W = G.w, H = G.h, L = G.L, nar = G.nar, on = st.mode === "on", m = st.started ? minute(st.t) : 0;
    ctx.clearRect(0, 0, W, H);
    var c = counts(st.started ? m : -1);
    var t1 = on ? "Motif on" : "Motif off", t2 = on ? "code checks every fact's age before the agent acts" : "the agent uses whatever is cached";
    if (!nar) {
      text(ctx, t1 + ": " + t2, 20, 26, 17, on ? C.teal : C.red, 650, "left");
      text(ctx, (st.started ? clock(m) : "07:00") + " · requests so far: " + M.int(c.act), W - 20, 26, 16, C.ink, 600, "right", C.mono);
    } else {
      text(ctx, t1, W / 2, 16, 16, on ? C.teal : C.red, 700);
      text(ctx, on ? "code checks each fact's age" : "the agent uses whatever is cached", W / 2, 38, 14.5, on ? C.teal : C.red, 600);
      text(ctx, (st.started ? clock(m) : "07:00") + " · requests: " + M.int(c.act), W / 2, 62, 14.5, C.ink, 600, "center", C.mono);
    }
    FACTS.forEach(function (f, i) { card(ctx, f, L.cards[i], m); });
    // the outbox
    text(ctx, "The agent's answers, latest first", L.ox, L.oy + 8, 15, C.ink, 650, "left");
    var shown = st.started ? REQ.filter(function (q) { return q.t <= m; }).slice(-L.ob).reverse() : [];
    var bh = L.bh, y = L.oy + 26;
    if (!shown.length) {
      ctx.fillStyle = C.sheet2; M.roundRect(ctx, L.ox, y, L.ow, nar ? 80 : 120, 10); ctx.fill();
      var msg = st.started ? ["The first requests", "are coming in."] : ["Press Play to run the day:", M.int(N) + " quotes, orders and", "questions, 7 AM to 7 PM"];
      msg.forEach(function (s, i) { text(ctx, s, L.ox + L.ow / 2, y + (nar ? 22 : 34) + i * 22 - (msg.length - 2) * 6, 15, C.ink, 600); });
    }
    shown.forEach(function (q, i) {
      var by = y + i * (bh + L.bg), age = m - q.t;
      ctx.fillStyle = q.res === "wrong" ? C.redSoft : (q.res === "ok" ? C.sheet : C.tealSoft); M.roundRect(ctx, L.ox, by, L.ow, bh, 9); ctx.fill();
      ctx.strokeStyle = C.rule; ctx.lineWidth = 1; ctx.stroke();
      ctx.fillStyle = RESCOL(q); M.roundRect(ctx, L.ox, by, 6, bh, 3); ctx.fill();
      text(ctx, clock(q.t) + " · " + reqShort(q), L.ox + 16, by + bh * 0.3, nar ? 13 : 13.5, C.ink2, 600, "left", C.mono);
      text(ctx, fitText(ctx, outcome(q), L.ow - 26, nar ? 14 : 14.5, 650), L.ox + 16, by + bh * 0.68, nar ? 14 : 14.5, q.res === "wrong" ? C.red : (q.res === "ok" ? C.ink : C.teal), 650, "left");
      if (i === 0 && age < 3 && st.started) { ctx.globalAlpha = 1 - age / 3; ctx.strokeStyle = RESCOL(q); ctx.lineWidth = 2.5; M.roundRect(ctx, L.ox - 2, by - 2, L.ow + 4, bh + 4, 10); ctx.stroke(); ctx.globalAlpha = 1; }
    });
    // the day
    var x0 = nar ? 14 : 20, x1 = W - (nar ? 14 : 20), dy = L.day;
    ctx.strokeStyle = C.rule2; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x0, dy); ctx.lineTo(x1, dy); ctx.stroke();
    var X = function (mm) { return x0 + (x1 - x0) * mm / DAY; };
    [[PRICE_T, nar ? "12:00 new prices" : "12:00 · new price list"], [POL_T, nar ? "15:00 new policy" : "15:00 · new returns policy"]].forEach(function (e, i) {
      ctx.fillStyle = C.ink2; ctx.fillRect(X(e[0]) - 1, dy - 7, 2, 14);
      text(ctx, e[1], X(e[0]) + (nar ? (i ? -2 : 2) : 0), dy - 16, 13, C.ink2, 600, nar ? (i ? "left" : "right") : "center");
    });
    ctx.fillStyle = C.red; ctx.fillRect(X(PRICE_OUT[0]), dy + 6, X(PRICE_OUT[1]) - X(PRICE_OUT[0]), 4);
    text(ctx, nar ? "price sync" : "price sync down", X((PRICE_OUT[0] + PRICE_OUT[1]) / 2), dy + 20, 13, C.red, 600);
    ctx.fillStyle = C.amber; ctx.fillRect(X(LAG[0]), dy + 6, X(LAG[1]) - X(LAG[0]), 4);
    text(ctx, nar ? "Austin frozen" : "Austin stock frozen", X((LAG[0] + LAG[1]) / 2), dy + (nar ? 38 : 20), 13, C.amberInk, 600);
    text(ctx, "7 AM", x0, dy + 20, 13, C.ink2, 500, "left"); text(ctx, "7 PM", x1, dy + 20, 13, C.ink2, 500, "right");
    if (st.started) { ctx.fillStyle = C.ink; ctx.beginPath(); ctx.arc(X(m), dy, 6, 0, Math.PI * 2); ctx.fill(); }
    // legend
    var items = [[C.teal, "fresh"], [C.amber, "getting old"], [C.red, "past its max age"]], lx = x0;
    ctx.font = "500 13.5px " + C.sans;
    items.forEach(function (it) { ctx.lineWidth = 4; ctx.strokeStyle = it[0]; ctx.beginPath(); ctx.arc(lx + 7, L.leg, 6, 0, Math.PI * 2); ctx.stroke(); text(ctx, it[1], lx + 20, L.leg, 13.5, C.ink2, 500, "left"); ctx.font = "500 13.5px " + C.sans; lx += 20 + ctx.measureText(it[1]).width + 20; });
    if (!nar) text(ctx, "Every number is illustrative", x1, L.leg, 13.5, C.faint, 500, "right");
    cnt.act.textContent = M.int(c.act); cnt.wrong.textContent = M.int(c.wrong); cnt.fresh.textContent = M.int(c.fresh);
    cnt.held.textContent = M.int(c.held); cnt.cav.textContent = M.int(c.cav); cnt.reads.textContent = M.int(c.reads);
    panels(m, c);
  }

  /* ---------- panels ---------- */
  var logBody = document.querySelector("#sdg-log tbody"), factBody = document.querySelector("#sdg-facts tbody"), story = document.getElementById("sdg-story"), lastKey = "";
  function panels(m, c) {
    var key = st.mode + "|" + Math.floor(m) + "|" + (st.started ? 1 : 0);
    if (key === lastKey) return; lastKey = key;
    var rows = (st.started ? REQ.filter(function (q) { return q.t <= m; }) : []).slice(-7).reverse().map(function (q) {
      var cls = q.res === "wrong" ? "bad" : (q.res === "ok" ? "ok" : "ref");
      var fs = q.facts.map(function (x) { return x.f.name + (x.f.id.indexOf("st") === 0 ? " " + x.f.where : "") + " " + (x.read ? "read at " + clock(q.t) : (x.failed ? "unreachable, as of " : "as of ") + clock(x.a)); }).join("; ");
      return "<tr class='" + cls + "'><td class=k>" + clock(q.t) + "</td><td>" + reqLabel(q) + "</td><td class=hide-sm>" + fs + "</td><td>" + outcome(q) + "</td></tr>";
    });
    logBody.innerHTML = rows.length ? rows.join("") : '<tr class="empty"><td colspan="4" class="note">' + (st.started ? "The first requests are coming in." : "The log fills as the day runs.") + "</td></tr>";
    factBody.innerHTML = FACTS.map(function (f) {
      var s = stateOf(f, m), status = s.o ? (s.o.type === "down" ? "source down" : s.o.type === "lag" ? "says OK, data not moving" : "load failed") : "OK";
      return "<tr class='" + (s.stale ? "bad" : "ok") + "'><td>" + f.name + (f.id.indexOf("st") === 0 ? ", " + f.where : "") + "</td><td class=k>" + clock(s.a) + "</td><td class='n hide-sm'>" + (f.ver ? (s.expired ? "ended" : "current") : dur(s.age)) + "</td><td class=hide-sm>" + maxTxt(f) + "</td><td>" + status + (s.flagged ? ", marked stale" : "") + "</td></tr>";
    }).join("");
    var on = st.mode === "on", so;
    if (!st.started || m < PRICE_T) so = '<p class="note">At 11:40 the job that syncs the price list fails. At noon a new list takes effect, about 6% higher. At 2:10 PM the Austin warehouse export freezes, and its loads keep reporting success. At 3 PM the returns policy changes from 30 days to 14. Nothing about the cached facts looks wrong.</p>';
    else {
      so = '<div class="title">Since noon: ' + M.int(c.price) + " quotes while the price sync was down</div>";
      if (!on) so += '<div class="verdict bad">' + M.int(c.priceWrong) + " went out on the old price list. The fact store still said the old list was the price list, and the agent never asked how old it was.</div>";
      else so += '<div class="verdict good">At noon the cached list reached its end date. The guard read the pricing system directly, kept the fresh list for the quotes that followed, and ' + (c.priceWrong ? M.int(c.priceWrong) : "none") + " went out on the old list.</div>";
      if (m >= LAG[0]) so += '<div class="verdict ' + (c.lagWrong ? "bad" : "good") + '">Since 2:10 PM the Austin stock feed says OK but nothing moves. ' + M.int(c.lag) + " Austin orders: " + (c.lagWrong ? M.int(c.lagWrong) + " promised stock that had already gone." : "none promised stock that had gone.") + (on ? " Only the age check can see this one; no job failed." : "") + "</div>";
      if (m >= POL_T) so += '<div class="verdict ' + (c.polWrong ? "bad" : "good") + '">Since 3 PM, ' + M.int(c.pol) + " returns questions: " + (c.polWrong ? M.int(c.polWrong) + " answered from the expired policy, which the index still holds with no date on it." : "none answered from the expired policy. Its version carried an end date, so the guard went to the policy register.") + "</div>";
    }
    story.innerHTML = so;
  }

  /* ---------- loop ---------- */
  var lp = M.loop(function (dt) { st.t += dt; if (st.t >= st.end) { st.t = st.end; finish(); draw(); return false; } draw(); });
  function setPlay(s) { playBtn.textContent = s; }
  var runs = [], runsBody = document.querySelector("#sdg-runs tbody");
  function finish() {
    if (st.done) return; st.done = true; setPlay("Replay");
    var c = counts(DAY);
    runs.unshift({ mode: st.mode, fail: st.fail, age: MULTS[st.age], c: c }); runs = runs.slice(0, 6);
    runsBody.innerHTML = runs.map(function (r) {
      var md = r.mode === "off" ? '<span class="bad">off</span>' : '<span class="good">on</span>';
      return "<tr><td>" + md + "</td><td class='n hide-sm'>" + Math.round(r.fail * 100) + "%</td><td class='n hide-sm'>" + r.age + "×</td><td class=n>" + M.int(r.c.act) + "</td><td class=n>" + M.int(r.c.wrong) + "</td><td class=n>" + M.int(r.c.fresh) + "</td><td class='n hide-sm'>" + M.int(r.c.held) + "</td><td class='n hide-sm'>" + M.int(r.c.cav) + "</td><td class=n>" + M.int(r.c.reads) + "</td></tr>";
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
  var ageIn = el("[data-ctl=age]");
  function syncAge() { ageIn.disabled = st.mode !== "on"; ageIn.closest(".ctl").classList.toggle("dim", st.mode !== "on"); }
  M.bindSeg(el("[data-ctl=mode]"), function (v) { st.mode = v; syncAge(); reset(false); });
  M.bindRange(el("[data-ctl=fail]"), el("[data-out=fail]"), function (v) { return v + "% an hour"; }, function (v) { st.fail = v / 100; reset(false); });
  M.bindRange(ageIn, el("[data-out=age]"), function (v) { return ["half", "as set", "2×", "4×", "8×"][v] + (v === 1 ? "" : " the max"); }, function (v) { st.age = v; reset(false); });
  window.addEventListener("resize", function () { var w = canvas.parentNode.clientWidth; if (G && Math.abs(w - G.w) > 2) { layout(); draw(); } });
  window.addEventListener("motifs:theme", function () { C = M.colors(); lastKey = ""; draw(); });

  syncAge(); compute(); layout();
  if (M.reduced) { st.t = st.end; st.started = true; finish(); setPlay("Run again"); }
  draw();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { draw(); });
  window.__sdg = {
    st: st,
    seek: function (t) { lp.pause(); st.started = true; st.t = Math.min(t, st.end); if (st.t >= st.end) finish(); lastKey = ""; draw(); },
    set: function (sel, v) { var e = el(sel); if (e.tagName === "INPUT") { e.value = v; e.dispatchEvent(new Event("input")); } else el(sel + ' [data-v="' + v + '"]').click(); },
    stats: function () { var c = counts(DAY); return { mode: st.mode, fail: st.fail, age: MULTS[st.age], requests: c.act, wrong: c.wrong, fresh: c.fresh, held: c.held, caveat: c.cav, reads: c.reads, priceWrong: c.priceWrong, lagWrong: c.lagWrong, lag: c.lag, polWrong: c.polWrong, outages: FACTS.map(function (f) { return f.id + ":" + f.outs.length; }).join(" ") }; }
  };
})();
