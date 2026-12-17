/* M18 · Express Lane · simulation
   A law firm's AI assistants share one pool of model capacity: 8 slots (a provisioned deployment or a small GPU pool).
   9:30 to 11:00 AM: about 300 quick questions from lawyers in several offices, each a few seconds of model work.
   At 10:00 a partner sends a 900-page due-diligence review (one call per ten pages, about 50 seconds each), and at 10:02
   a paralegal starts a batch of 300 contract summaries (about 40 seconds each).
   Off: one first-come, first-served queue. The quick questions wait behind every section and every contract.
   On: an express lane. Work is sorted by size before it queues. Quick questions get reserved slots and go first on any
   free slot; long work goes to a bulk lane that may use at most the unreserved slots, split into chunks of about ten
   seconds, with about 10% extra work for overlap and a merge step. The honest cost: long jobs finish later, and reserved
   slots sit idle while the batch waits. Seeded; every number is illustrative. */
(function () {
  "use strict";
  var M = window.Motifs, root = document.getElementById("sim-el");
  if (!M || !root) return;

  var SEED = 1818, S = 8, WIN = 90 * 60, NQ = 300, T_DD = 30 * 60, T_BT = 32 * 60, NBT = 300, CH = 10, OVH = 0.10, SLOW = 30, CR0 = 30 * 60, CR1 = 70 * 60;
  var OFFICES = ["London", "Dublin", "Frankfurt", "Paris", "Amsterdam", "Johannesburg", "Nairobi", "Dubai", "Lisbon", "Madrid", "Warsaw", "Milan"];
  var QS = ["Notice period in this lease?", "Change-of-control clause in the shareholders' agreement?", "Governing law of the supply contract?", "Cap on liability in the MSA?",
    "Does the NDA cover affiliates?", "Renewal date of the software license?", "Any non-compete in the side letter?", "Who signed the 2019 amendment?",
    "Termination for convenience: yes or no?", "Break clause date in the lease?", "Can it be assigned without consent?", "Clause 14.2 in one line, please"];
  var MODES = { off: "One queue", on: "Express Lane" };

  /* arrivals of quick questions over 90 minutes, busier mid-morning */
  var CDF = (function () {
    var c = [0], s = 0;
    for (var m = 0; m < 90; m++) { var f = 0.8 + 0.55 * Math.exp(-Math.pow((m - 50) / 16, 2)); s += f; c.push(s); }
    return c.map(function (v) { return v / s; });
  })();
  function inv(u) { var lo = 0, hi = 90; while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (CDF[mid] < u) lo = mid; else hi = mid; } var a = CDF[lo], b = CDF[hi]; return lo + (b > a ? (u - a) / (b - a) : 0); }

  var BASE = (function () {
    var r = M.rng(SEED), q = [], dd = [], bt = [], i;
    for (i = 0; i < NQ; i++) q.push({ uT: r(), work: r.logn(4, 16), pat: r.logn(25, 240), office: r.pick(OFFICES), q: r.pick(QS) });
    q.forEach(function (o) { o.arr = inv(o.uT) * 60; });
    q.sort(function (a, b) { return a.arr - b.arr; });
    for (i = 0; i < 180; i++) dd.push({ work: 40 + 20 * r(), off: r() * 8 });
    for (i = 0; i < NBT; i++) bt.push({ work: r.logn(28, 55), off: r() * 20 });
    return { q: q, dd: dd, bt: bt };
  })();

  var st = { mode: "off", reserve: 2, pages: 900, t: 0, done: false, started: false };
  var el = function (s) { return root.querySelector(s); };
  var canvas = el("canvas"), G = null, C = M.colors();
  var cnt = { q: el("[data-c=q]"), p95: el("[data-c=p95]"), slow: el("[data-c=slow]"), gave: el("[data-c=gave]"), long: el("[data-c=long]"), cap: el("[data-c=cap]") };
  var playBtn = el("[data-act=play]");
  var SPAN = 24, HOLD = 1.5;

  /* ---------- the morning, computed up front (event-driven, non-preemptive) ---------- */
  var R = null;
  function run(mode, res, pages) {
    var on = mode === "on", jobs = [], pcs = [], i;
    BASE.q.forEach(function (o, k) { jobs.push({ k: "q", n: k, o: o, arr: o.arr, work: o.work, pcs: [] }); });
    var nd = Math.round(pages / 10);
    for (i = 0; i < nd; i++) jobs.push({ k: "dd", n: i, arr: T_DD + BASE.dd[i].off, work: BASE.dd[i].work, pcs: [] });
    for (i = 0; i < NBT; i++) jobs.push({ k: "bt", n: i, arr: T_BT + BASE.bt[i].off, work: BASE.bt[i].work, pcs: [] });
    jobs.forEach(function (j) {
      if (!on || j.k === "q") { var p = { j: j, arr: j.arr, work: j.work, lane: on ? "x" : "one" }; pcs.push(p); j.pcs.push(p); return; }
      var w = j.work * (1 + OVH), n = Math.ceil(w / CH);
      for (var c = 0; c < n; c++) { var q = { j: j, arr: j.arr, work: w / n, lane: "b", chunk: c + 1, of: n }; pcs.push(q); j.pcs.push(q); }
    });
    pcs.forEach(function (p, k) { p.id = k; });
    pcs.sort(function (a, b) { return a.arr - b.arr || a.id - b.id; });
    var rsv = on ? res : 0, slots = [];
    for (i = 0; i < S; i++) slots.push({ p: null, end: 0, rsv: i < rsv });
    var qx = [], qb = [], hx = 0, hb = 0, ai = 0, done = 0, P = pcs.length, t = 0;
    function start(s, k, p) { p.start = t; p.end = t + p.work; p.slot = k; s.p = p; s.end = p.end; }
    while (done < P) {
      var tn = ai < P ? pcs[ai].arr : Infinity;
      for (i = 0; i < S; i++) if (slots[i].p && slots[i].end < tn) tn = slots[i].end;
      t = tn;
      for (i = 0; i < S; i++) if (slots[i].p && slots[i].end <= t + 1e-9) { slots[i].p = null; done++; }
      while (ai < P && pcs[ai].arr <= t + 1e-9) { var a = pcs[ai++]; if (a.lane === "b") qb.push(a); else qx.push(a); }
      // quick questions first: reserved slots, then any free slot; bulk only on unreserved slots
      for (i = 0; i < S && hx < qx.length; i++) if (slots[i].rsv && !slots[i].p) start(slots[i], i, qx[hx++]);
      for (i = 0; i < S && hx < qx.length; i++) if (!slots[i].rsv && !slots[i].p) start(slots[i], i, qx[hx++]);
      for (i = 0; i < S && hb < qb.length; i++) if (!slots[i].rsv && !slots[i].p) start(slots[i], i, qb[hb++]);
    }
    jobs.forEach(function (j) {
      j.start = Infinity; j.end = 0;
      j.pcs.forEach(function (p) { if (p.start < j.start) j.start = p.start; if (p.end > j.end) j.end = p.end; });
      if (j.k === "q") { j.wait = j.start - j.arr; j.gave = j.wait > j.o.pat; }
    });
    var qj = jobs.filter(function (j) { return j.k === "q"; });
    var ddEnd = 0, btEnd = 0, busy = 0;
    jobs.forEach(function (j) { if (j.k === "dd" && j.end > ddEnd) ddEnd = j.end; if (j.k === "bt" && j.end > btEnd) btEnd = j.end; });
    pcs.forEach(function (p) { busy += Math.max(0, Math.min(p.end, CR1) - Math.max(p.start, CR0)); });
    var ws = qj.map(function (j) { return j.wait; }).sort(function (a, b) { return a - b; });
    return {
      on: on, res: rsv, pages: pages, jobs: jobs, qj: qj, pcs: pcs, ddEnd: ddEnd, btEnd: btEnd, nd: nd,
      cap: busy / (S * (CR1 - CR0)), p95: ws[Math.floor(0.95 * (ws.length - 1))], max: ws[ws.length - 1],
      slow: qj.filter(function (j) { return j.wait > SLOW; }).length, gave: qj.filter(function (j) { return j.gave; }).length
    };
  }
  function compute() { R = run(st.mode, st.reserve, st.pages); st.end = SPAN + HOLD; }
  function sec(t) { return Math.max(0, Math.min(WIN, t / SPAN * WIN)); }
  function clock(s) { var tm = 9 * 60 + 30 + Math.floor(s / 60), h = Math.floor(tm / 60), mm = tm % 60; return (h > 12 ? h - 12 : h) + ":" + (mm < 10 ? "0" : "") + mm + (h >= 12 ? " PM" : " AM"); }
  function dur(s) {
    if (s < 1) return "under 1 s";
    if (s < 90) return Math.round(s) + " s";
    if (s < 3600) return Math.round(s / 60) + " min";
    var h = Math.floor(s / 3600), m = Math.round((s - h * 3600) / 60); return h + " h " + (m < 10 ? "0" : "") + m + " min";
  }
  function counts(s) {
    var c = { q: 0, slow: 0, gave: 0, waits: [], wait: 0 };
    R.qj.forEach(function (j) {
      if (j.arr > s) return;
      c.q++;
      var w = j.start <= s ? j.wait : s - j.arr;
      if (j.start > s) c.wait++;
      c.waits.push(w);
      if (w > SLOW) c.slow++;
      if (j.gave && j.arr + j.o.pat <= s) c.gave++;
    });
    c.waits.sort(function (a, b) { return a - b; });
    c.p95 = c.waits.length ? c.waits[Math.floor(0.95 * (c.waits.length - 1))] : 0;
    var busy = 0, s1 = Math.min(s, CR1);
    if (s1 > CR0) R.pcs.forEach(function (p) { busy += Math.max(0, Math.min(p.end, s1) - Math.max(p.start, CR0)); });
    c.cap = s1 > CR0 ? busy / (S * (s1 - CR0)) : null;
    return c;
  }

  /* ---------- layout & drawing ---------- */
  function layout() {
    var w = canvas.parentNode.clientWidth, nar = w < 640;
    G = M.fit(canvas, nar ? 780 : 616);
    var W = G.w, L = {};
    if (!nar) {
      L.lx0 = 20; L.lx1 = W - 290; L.px = W - 262; L.pw = 242; L.py = 66; L.sh = 22; L.sg = 4;
      L.oneY = 150; L.xY = 112; L.bY = 206; L.lh = 46;
      L.cx0 = 86; L.cx1 = W - 24; L.cy0 = 374; L.cy1 = 560;
    } else {
      L.lx0 = 12; L.lx1 = W - 12; L.oneY = 150; L.xY = 114; L.bY = 190; L.lh = 40;
      L.px = 12; L.pw = W - 24; L.py = 238; L.sh = 34; L.sg = 4;
      L.cx0 = 52; L.cx1 = W - 12; L.cy0 = 410; L.cy1 = 664;
    }
    G.L = L; G.nar = nar;
  }
  function text(ctx, s, x, y, size, color, weight, align, font) { ctx.font = (weight || 600) + " " + size + "px " + (font || C.sans); ctx.fillStyle = color; ctx.textAlign = align || "center"; ctx.textBaseline = "middle"; ctx.fillText(s, x, y); }
  function tw(ctx, s, size, weight) { ctx.font = (weight || 600) + " " + size + "px " + C.sans; return ctx.measureText(s).width; }
  function kindFill(p, s) {
    if (p.j.k === "dd") return C.amber;
    if (p.j.k === "bt") return C.gray;
    var w = s - p.arr;
    return w > SLOW ? C.red : C.ink;
  }
  function blockW(p) { var k = G.nar ? 0.34 : 0.62; return Math.max(p.j.k === "q" ? 8 : 4, p.work * k); }
  function drawBlock(ctx, p, x, y, w, h, s) {
    var gave = p.j.k === "q" && s - p.arr > p.j.o.pat;
    if (gave) { ctx.strokeStyle = C.red; ctx.lineWidth = 1.6; ctx.fillStyle = C.redSoft; M.roundRect(ctx, x + 0.8, y + 0.8, w - 1.6, h - 1.6, 2); ctx.fill(); ctx.stroke(); return; }
    ctx.fillStyle = kindFill(p, s);
    if (p.j.k === "q") { M.roundRect(ctx, x, y, w, h, 2); ctx.fill(); }
    else ctx.fillRect(x, y, w, h);
  }
  function drawLane(ctx, list, x0, x1, y, h, s, guard, title, note) {
    var L = G.L, nar = G.nar, top = y - h / 2;
    ctx.fillStyle = C.sheet2; M.roundRect(ctx, x0, top, x1 - x0, h, 8); ctx.fill();
    if (guard) { ctx.strokeStyle = C.teal; ctx.lineWidth = 2.2; ctx.stroke(); } else { ctx.strokeStyle = C.rule2; ctx.lineWidth = 1.2; ctx.stroke(); }
    text(ctx, title, x0 + 2, top - 13, nar ? 13.5 : 15, guard ? C.teal : C.ink, 650, "left");
    if (note) text(ctx, note, x1 - 2, top - 13, nar ? 12.5 : 14, C.ink2, 550, "right");
    var bh = h - 14, by = top + 7, gap = 2, pad = 8, avail = x1 - x0 - 2 * pad;
    var ws = list.map(blockW), tot = 0;
    ws.forEach(function (w) { tot += w + gap; });
    if (!list.length) { text(ctx, "empty", (x0 + x1) / 2, y, nar ? 13 : 14, C.faint, 500); return; }
    if (tot <= avail) {
      var x = x1 - pad;
      for (var i = 0; i < list.length; i++) { x -= ws[i]; drawBlock(ctx, list[i], x, by, ws[i], bh, s); x -= gap; }
      return;
    }
    // overflow: show the head (next to the pool) and the tail (latest arrivals), with the count in between
    var mid = nar ? 104 : 190, headW = (avail - mid) * 0.55, tailW = avail - mid - headW;
    var xh = x1 - pad, hi = 0, used = 0;
    while (hi < list.length && used + ws[hi] <= headW) { xh -= ws[hi]; drawBlock(ctx, list[hi], xh, by, ws[hi], bh, s); xh -= gap; used += ws[hi] + gap; hi++; }
    var xt = x0 + pad, ti = list.length - 1, usedT = 0, tail = [];
    while (ti >= hi && usedT + ws[ti] <= tailW) { tail.unshift(ti); usedT += ws[ti] + gap; ti--; }
    tail.forEach(function (k) { drawBlock(ctx, list[k], xt, by, ws[k], bh, s); xt += ws[k] + gap; });
    var hidden = list.length - hi - tail.length, cx = x0 + pad + tailW + mid / 2;
    text(ctx, "··· " + M.int(hidden) + " more ···", cx, y, nar ? 12.5 : 14, C.ink2, 600);
  }
  function lanes(s) {
    var one = [], x = [], b = [];
    R.pcs.forEach(function (p) { if (p.arr <= s && p.start > s) (p.lane === "b" ? b : (p.lane === "x" ? x : one)).push(p); });
    return { one: one, x: x, b: b };
  }
  function ahead(list, n) { var w = 0; list.forEach(function (p) { w += p.work; }); return w / Math.max(1, n); }
  function running(s) { var out = []; for (var i = 0; i < S; i++) out.push(null); R.pcs.forEach(function (p) { if (p.start <= s && p.end > s) out[p.slot] = p; }); return out; }
  function yv(w) { var L = G.L, f = Math.log(Math.max(1, w)) / Math.log(3600); return L.cy1 - Math.min(1, f) * (L.cy1 - L.cy0); }
  function xv(a) { var L = G.L; return L.cx0 + (L.cx1 - L.cx0) * a / WIN; }

  function draw() {
    if (!G) layout();
    var ctx = G.ctx, W = G.w, H = G.h, L = G.L, nar = G.nar, on = st.mode === "on", t = st.started ? st.t : 0, s = sec(t);
    ctx.clearRect(0, 0, W, H);
    var c = counts(s), col = on ? C.teal : C.red;
    var sub = on ? "sorted by size before the queue, quick questions first" : "first come, first served, for everyone";
    if (!nar) { text(ctx, MODES[st.mode] + ": " + sub, 20, 24, 16.5, col, 650, "left"); if (st.started) text(ctx, clock(s), W - 22, 24, 16, C.ink, 600, "right", C.mono); }
    else { text(ctx, MODES[st.mode], W / 2, 16, 15.5, col, 700); text(ctx, on ? "quick questions first" : "first come, first served", W / 2, 38, 13.5, col, 600); if (st.started) text(ctx, clock(s), W / 2, 60, 15, C.ink, 600, "center", C.mono); }
    // lanes
    var ln = lanes(s), lx1 = L.lx1;
    if (!on) {
      var a1 = ahead(ln.one, S);
      drawLane(ctx, ln.one, L.lx0, lx1, L.oneY, nar ? 48 : 58, s, false, nar ? "One queue" : "One queue: everything", ln.one.length ? (nar ? dur(a1) + " of work ahead" : M.int(ln.one.length) + " waiting · about " + dur(a1) + " of work ahead") : "");
    } else {
      var ax = ahead(ln.x, Math.max(1, st.reserve)), ab = ahead(ln.b, S - st.reserve);
      drawLane(ctx, ln.x, L.lx0, lx1, L.xY, L.lh, s, true, nar ? "Express: quick questions" : "Express lane: quick questions", ln.x.length ? M.int(ln.x.length) + " waiting" : (nar ? "" : "nobody waiting"));
      drawLane(ctx, ln.b, L.lx0, lx1, L.bY, L.lh, s, false, nar ? "Bulk: long jobs, chunked" : "Bulk lane: long jobs in 10-second chunks", ln.b.length ? (nar ? dur(ab) + " ahead" : M.int(ln.b.length) + " chunks · about " + dur(ab) + " ahead") : "");
    }
    // the pool of slots
    var run_ = running(s);
    if (!nar) text(ctx, "Shared model capacity: 8 slots", L.px, L.py - 18, 15, C.ink, 650, "left");
    else text(ctx, "Shared model capacity: 8 slots", L.px, L.py - 14, 13.5, C.ink, 650, "left");
    for (var i = 0; i < S; i++) {
      var p = run_[i], rsv = on && i < st.reserve, x, y, w, h;
      if (!nar) { x = L.px; y = L.py + i * (L.sh + L.sg); w = L.pw; h = L.sh; }
      else { w = (L.pw - 7 * L.sg) / 8; x = L.px + i * (w + L.sg); y = L.py; h = L.sh; }
      ctx.fillStyle = C.sheet; M.roundRect(ctx, x, y, w, h, 5); ctx.fill();
      if (p) {
        var u = Math.min(1, (s - p.start) / p.work);
        ctx.save(); M.roundRect(ctx, x, y, w, h, 5); ctx.clip();
        ctx.globalAlpha = 0.28; ctx.fillStyle = kindFill(p, p.start); ctx.fillRect(x, y, w, h);
        ctx.globalAlpha = 1; ctx.fillRect(x, y + h - (nar ? 8 : 5), w * u, nar ? 8 : 5); ctx.restore();
        if (!nar) {
          var lab = p.j.k === "q" ? "Quick question, " + p.j.o.office : (p.j.k === "dd" ? "Review, pages " + (p.j.n * 10 + 1) + "–" + (p.j.n * 10 + 10) : "Batch, contract " + (p.j.n + 1));
          if (p.of) lab += ", part " + p.chunk + " of " + p.of;
          text(ctx, lab, x + 8, y + h / 2 - 1.5, 13, C.ink, 600, "left");
        }
      } else if (!nar && st.started) text(ctx, rsv ? "free, kept for quick questions" : "free", x + 8, y + h / 2 + 0.5, 13, C.faint, 550, "left");
      ctx.strokeStyle = rsv ? C.teal : C.rule2; ctx.lineWidth = rsv ? 2.4 : 1.2; M.roundRect(ctx, x, y, w, h, 5); ctx.stroke();
      if (nar && rsv) text(ctx, "R", x + w / 2, y + h + 11, 12, C.teal, 700);
    }
    if (nar && on && st.reserve) text(ctx, "R = reserved for quick questions", L.px + L.pw, L.py + L.sh + 26, 12.5, C.teal, 600, "right");
    // arrows from lanes to the pool
    ctx.strokeStyle = C.ink2; ctx.lineWidth = 1.6;
    if (!nar) {
      if (!on) M.arrow(ctx, L.lx1 + 4, L.oneY, L.px - 6, L.oneY, C.ink2, 1.8);
      else { M.arrow(ctx, L.lx1 + 4, L.xY, L.px - 6, L.py + 10, C.teal, 2); M.arrow(ctx, L.lx1 + 4, L.bY, L.px - 6, L.bY, C.ink2, 1.8); }
    }
    // the wait chart
    var cx0 = L.cx0, cx1 = L.cx1, cy0 = L.cy0, cy1 = L.cy1;
    text(ctx, nar ? "Wait for each quick question" : "Wait for each quick question, by the time it was asked (log scale)", nar ? 12 : 20, cy0 - 78, nar ? 13.5 : 15, C.ink, 650, "left");
    ctx.strokeStyle = C.rule; ctx.lineWidth = 1;
    [[1, "1 s"], [10, "10 s"], [60, "1 min"], [600, "10 min"], [3600, "1 h"]].forEach(function (g) {
      var y = yv(g[0]); ctx.beginPath(); ctx.moveTo(cx0, y); ctx.lineTo(cx1, y); ctx.stroke();
      text(ctx, g[1], cx0 - 8, y, nar ? 11.5 : 12.5, C.ink2, 500, "right", C.mono);
    });
    var y30 = yv(SLOW); ctx.save(); ctx.setLineDash([6, 5]); ctx.strokeStyle = C.red; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(cx0, y30); ctx.lineTo(cx1, y30); ctx.stroke(); ctx.restore();
    text(ctx, "30 s", cx0 - 8, y30, nar ? 11.5 : 12.5, C.red, 650, "right", C.mono);
    [0, 30, 60, 90].forEach(function (mm) { text(ctx, clock(mm * 60), xv(mm * 60), cy1 + 16, nar ? 11.5 : 12.5, C.ink2, 500, mm === 0 ? "left" : (mm === 90 ? "right" : "center"), C.mono); });
    // job markers
    function vline(xx, color, dash) { ctx.save(); if (dash) ctx.setLineDash([4, 4]); ctx.strokeStyle = color; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(xx, cy0 - 8); ctx.lineTo(xx, cy1); ctx.stroke(); ctx.restore(); }
    function flag(xx, row, s1, color) {
      var fs = nar ? 12 : 13.5, wdt = tw(ctx, s1, fs, 650), left = xx + wdt + 6 < cx1;
      text(ctx, s1, left ? xx + 5 : xx - 5, cy0 - 14 - row * 19, fs, color, 650, left ? "left" : "right");
    }
    var x10 = xv(T_DD);
    if (s >= T_DD) { vline(x10, C.ink2, true); flag(x10, 2, nar ? "big jobs in" : "10:00 review and batch arrive", C.ink2); }
    if (st.started) {
      if (R.ddEnd <= s) { vline(xv(R.ddEnd), C.amber, false); flag(xv(R.ddEnd), 0, "review done " + clock(R.ddEnd).replace(" AM", "").replace(" PM", ""), C.amberInk); }
      if (R.btEnd <= s) { vline(xv(R.btEnd), C.gray, false); flag(xv(R.btEnd), 1, "batch done " + clock(R.btEnd).replace(" AM", "").replace(" PM", ""), C.grayInk); }
      else if (s >= WIN && R.btEnd > WIN) text(ctx, "batch still running: done " + clock(R.btEnd) + " →", cx1, cy0 - 14 - 19, nar ? 12 : 13.5, C.red, 650, "right");
      ctx.strokeStyle = C.ink; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(xv(s), cy0); ctx.lineTo(xv(s), cy1); ctx.globalAlpha = 0.35; ctx.stroke(); ctx.globalAlpha = 1;
    }
    // dots
    R.qj.forEach(function (j) {
      if (j.arr > s) return;
      var waiting = j.start > s, w = waiting ? s - j.arr : j.wait, gave = j.gave && j.arr + j.o.pat <= s, x = xv(j.arr), y = yv(w);
      ctx.beginPath(); ctx.arc(x, y, nar ? 2.8 : 3.4, 0, Math.PI * 2);
      if (gave) { ctx.strokeStyle = C.red; ctx.lineWidth = 1.5; ctx.stroke(); }
      else if (waiting) { ctx.strokeStyle = w > SLOW ? C.red : C.ink2; ctx.lineWidth = 1.5; ctx.stroke(); }
      else { ctx.fillStyle = w > SLOW ? C.red : C.green; ctx.fill(); }
    });
    if (!st.started) {
      var bx = W / 2, bw2 = nar ? W - 30 : 620, bh = nar ? 62 : 48, by = (cy0 + cy1) / 2;
      ctx.fillStyle = C.sheet; ctx.globalAlpha = 0.95; M.roundRect(ctx, bx - bw2 / 2, by - bh / 2, bw2, bh, 10); ctx.fill(); ctx.globalAlpha = 1; ctx.strokeStyle = C.rule2; ctx.lineWidth = 1; ctx.stroke();
      if (nar) { text(ctx, "Press Play: 300 quick questions", bx, by - 12, 14.5, C.ink, 600); text(ctx, "and two big jobs, 9:30 to 11:00", bx, by + 12, 14.5, C.ink, 600); }
      else text(ctx, "Press Play: 300 quick questions and two big jobs, 9:30 to 11:00 AM", bx, by, 16, C.ink, 600);
    }
    // legend
    var lg = H - (nar ? 62 : 22), x0 = nar ? 12 : 20, items = [[C.ink, "quick question", "sq"], [C.amber, "review section", "sq"], [C.gray, "batch summary", "sq"], [C.green, "answered within 30 s"], [C.red, "waited over 30 s"], [C.red, "gave up", "ring"]];
    items.forEach(function (it, k) {
      if (nar && (k === 2 || k === 4)) { x0 = 12; lg += 22; }
      if (it[2] === "sq") { ctx.fillStyle = it[0]; ctx.fillRect(x0 + 1, lg - 6, 11, 12); }
      else if (it[2] === "ring") { ctx.beginPath(); ctx.arc(x0 + 6, lg, 4.5, 0, Math.PI * 2); ctx.strokeStyle = it[0]; ctx.lineWidth = 1.6; ctx.stroke(); }
      else { ctx.beginPath(); ctx.arc(x0 + 6, lg, 5, 0, Math.PI * 2); ctx.fillStyle = it[0]; ctx.fill(); }
      text(ctx, it[1], x0 + 17, lg, nar ? 13 : 14, C.ink2, 500, "left"); x0 += 17 + tw(ctx, it[1], nar ? 13 : 14, 500) + (nar ? 14 : 18);
    });
    // counters
    cnt.q.textContent = M.int(c.q);
    cnt.p95.textContent = c.q ? (c.p95 < 1 ? "<1 s" : dur(c.p95)) : "–";
    cnt.slow.textContent = M.int(c.slow);
    cnt.gave.textContent = M.int(c.gave);
    cnt.long.textContent = !st.started ? "–" : (R.btEnd <= s ? clock(R.btEnd) : (s >= WIN ? clock(R.btEnd) : "running"));
    cnt.cap.textContent = c.cap === null ? "–" : Math.round(c.cap * 100) + "%";
    panels(t, s, c);
  }

  /* ---------- panels ---------- */
  var laneBody = document.querySelector("#el-lanes tbody"), logBody = document.querySelector("#el-log tbody"), story = document.getElementById("el-story"), lastKey = "";
  function panels(t, s, c) {
    var key = st.mode + "|" + Math.floor(t * 4) + "|" + (st.started ? 1 : 0);
    if (key === lastKey) return; lastKey = key;
    var on = st.mode === "on", ln = lanes(st.started ? s : 0);
    var rows = !on ? [["One queue", "everything, in the order it arrives", "all 8 slots", ln.one, S]]
      : [["<span class='guard'>Express</span>", "quick questions, sorted by estimated size", st.reserve ? st.reserve + " reserved, plus any free slot" : "any free slot, first", ln.x, Math.max(1, st.reserve)],
         ["Bulk", "the review and the batch, in 10-second chunks", "at most " + (S - st.reserve) + " slots", ln.b, S - st.reserve]];
    laneBody.innerHTML = rows.map(function (r) {
      var n = r[3].length;
      return "<tr><td>" + r[0] + "</td><td>" + r[1] + "</td><td>" + r[2] + "</td><td class=n>" + M.int(n) + "</td><td class=n>" + (n ? dur(ahead(r[3], r[4])) : "–") + "</td></tr>";
    }).join("");
    // log: latest quick questions that have an outcome or are waiting
    var seen = R.qj.filter(function (j) { return j.arr <= s; }).slice(-7).reverse();
    logBody.innerHTML = seen.length && st.started ? seen.map(function (j) {
      var res, cls = "ok", waiting = j.start > s;
      if (waiting) {
        var w = s - j.arr;
        if (j.gave && j.arr + j.o.pat <= s) { res = "Gave up after " + dur(j.o.pat) + ". Still in the queue."; cls = "bad"; }
        else { res = "Waiting: " + dur(w) + " so far"; cls = w > SLOW ? "bad" : "ok"; }
      } else if (j.gave) { res = "Answered after " + dur(j.wait) + ". Nobody was reading."; cls = "bad"; }
      else { res = "Answered, waited " + dur(j.wait); cls = j.wait > SLOW ? "bad" : (on ? "ref" : "ok"); }
      return "<tr class='" + cls + "'><td class=k>" + clock(j.arr).replace(" ", "&nbsp;") + "</td><td>" + j.o.q + " <span class='el-faint'>" + j.o.office + "</span></td><td>" + res + "</td></tr>";
    }).join("") : '<tr class="empty"><td colspan="3" class="note">' + (st.started ? "The first questions are coming in." : "The log fills as the morning runs.") + "</td></tr>";
    if (!st.started) { story.innerHTML = '<p class="note">At 10:00 a partner sends a ' + st.pages + "-page due-diligence review (" + Math.round(st.pages / 10) + " calls). At 10:02 a paralegal starts 300 contract summaries. Nothing else changes between runs.</p>"; return; }
    var h = "<div class='title'>So far: " + M.int(c.q) + " quick questions</div>";
    if (s < T_DD) h += "<p>A normal morning. Quick questions take a few seconds and nobody waits.</p>";
    else if (!on) {
      h += c.slow ? "<div class='verdict bad'>" + M.int(c.slow) + " quick questions have waited over 30 seconds" + (c.gave ? ", and " + M.int(c.gave) + " people gave up. To them, the AI is down" : "") + ". It isn't down. Every slot is busy, mostly with work nobody is sitting and waiting for.</div>"
        : "<p>The big jobs just arrived. Watch where the next quick question lands in the queue.</p>";
    } else {
      h += "<div class='verdict " + (c.slow ? "bad" : "good") + "'>Quick questions: 95% waited " + dur(c.p95) + " or less, " + M.int(c.slow) + " over 30 seconds, " + M.int(c.gave) + " gave up.</div>";
      if (st.done || s >= WIN) {
        var off = run("off", 0, st.pages);
        h += "<div class='verdict flag'>The price: the review finished at " + clock(R.ddEnd) + " (" + clock(off.ddEnd) + " with one queue) and the batch at " + clock(R.btEnd) + " (" + clock(off.btEnd) + " with one queue). " +
          "Capacity used from 10:00 to 10:40 was " + Math.round(R.cap * 100) + "%, against " + Math.round(off.cap * 100) + "%, because reserved slots sat free while the batch waited.</div>";
      }
      if (st.reserve === 0) h += "<p>No reserve: quick questions still go first, but each waits for a chunk to finish. That's why the chunks are short.</p>";
      if (st.reserve >= 5) h += "<div class='verdict bad'>Reserve set high: the bulk lane gets " + (S - st.reserve) + " slots, and the batch runs into the afternoon. Starving the long lane is a failure too.</div>";
    }
    story.innerHTML = h;
  }

  /* ---------- loop, runs, controls ---------- */
  var lp = M.loop(function (dt) { st.t += dt; if (st.t >= st.end) { st.t = st.end; finish(); draw(); return false; } draw(); });
  function setPlay(s) { playBtn.textContent = s; }
  var runs = [], runsBody = document.querySelector("#el-runs tbody");
  function finish() {
    if (st.done) return; st.done = true; setPlay("Replay");
    runs.unshift({ mode: st.mode, res: st.reserve, pages: st.pages, r: R }); runs = runs.slice(0, 6);
    runsBody.innerHTML = runs.map(function (x) {
      var md = x.mode === "on" ? '<span class="good">express lane</span>' : '<span class="bad">one queue</span>';
      return "<tr><td>" + md + "</td><td class='n hide-sm'>" + (x.mode === "on" ? x.res + " of 8" : "–") + "</td><td class='n hide-sm'>" + x.pages + "</td><td class=n>" + dur(x.r.p95) + "</td><td class=n>" + M.int(x.r.slow) + "</td><td class=n>" + M.int(x.r.gave) +
        "</td><td class='n hide-sm'>" + clock(x.r.ddEnd) + "</td><td class=n>" + clock(x.r.btEnd) + "</td><td class='n hide-sm'>" + Math.round(x.r.cap * 100) + "%</td></tr>";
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

  var resIn = el("[data-ctl=reserve]");
  function syncOn() { var off = st.mode !== "on"; resIn.disabled = off; resIn.closest(".ctl").classList.toggle("dim", off); }
  M.bindSeg(el("[data-ctl=mode]"), function (v) { st.mode = v; syncOn(); reset(false); });
  M.bindRange(resIn, el("[data-out=reserve]"), function (v) { return v + " of 8 slots"; }, function (v) { st.reserve = v; reset(false); });
  M.bindRange(el("[data-ctl=pages]"), el("[data-out=pages]"), function (v) { return M.int(v) + " pages"; }, function (v) { st.pages = v; reset(false); });
  window.addEventListener("resize", function () { var w = canvas.parentNode.clientWidth; if (G && Math.abs(w - G.w) > 2) { layout(); draw(); } });
  window.addEventListener("motifs:theme", function () { C = M.colors(); lastKey = ""; draw(); });

  syncOn(); compute(); layout();
  if (M.reduced) { st.t = st.end; st.started = true; finish(); setPlay("Run again"); }
  draw();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { draw(); });
  window.__el = {
    st: st,
    seek: function (t) { lp.pause(); st.started = true; st.t = Math.min(t, st.end); if (st.t >= st.end) finish(); lastKey = ""; draw(); },
    set: function (sel, v) { var e = el(sel); if (e.tagName === "INPUT") { e.value = v; e.dispatchEvent(new Event("input")); } else el(sel + ' [data-v="' + v + '"]').click(); },
    stats: function (mode, res, pages) {
      var r = run(mode || st.mode, res === undefined ? st.reserve : res, pages || st.pages);
      var mid = r.qj.filter(function (j) { return j.arr >= T_DD && j.arr < CR1; }).length;
      return { quick: r.qj.length, quickIn1000to1040: mid, p95: Math.round(r.p95), max: Math.round(r.max), slow: r.slow, gave: r.gave, ddEnd: clock(r.ddEnd), btEnd: clock(r.btEnd), cap: Math.round(r.cap * 100) };
    }
  };
})();
