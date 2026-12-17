/* M17 · Hedged Step · simulation
   A bank's phone-support assistant in Toronto answers 500 callers on a Monday morning. Each answer is a chain of
   eight calls: understand the question (model), look up the account, read recent transactions, check the fraud
   flag, find the policy, draft the answer (model), check the answer (model and rules), and start speaking (voice).
   Each call's time comes from a long-tailed distribution: most are quick, a few are many times slower.
   Off, two ways: one call after another with no deadlines, or the independent calls in parallel but still no
   deadlines. On: parallel, plus a deadline for every step from an 8.5-second answer-by budget, plus hedging: a
   read-only step still running past its usual p95 gets a second copy on another replica, the first answer wins
   and the other is canceled. Hedges are capped at 10% of calls. When a step passes its deadline, the agent says
   what it has, says what's still running and texts the rest. Saving the call note is a write: it runs after the
   answer, with a once-only key, and is never hedged. Seeded; every number is illustrative. */
(function () {
  "use strict";
  var M = window.Motifs, root = document.getElementById("sim-hs");
  if (!M || !root) return;

  var SEED = 1736, N = 500, PROMISE = 10, D = 8.5, HOLDLINE = 0.6, CAP = 0.10, NET = 0.05, AX = 30;
  var SPAN = 20, K = 0.11, HOLD = 1.5;
  var STEPS = [
    { name: "Understand the question", mid: "Understand", short: "Understand", kind: "ai", m: 0.55, copy: "second region" },
    { name: "Look up the account", mid: "Account lookup", short: "Account", kind: "sys", m: 0.3, copy: "replica" },
    { name: "Recent transactions", mid: "Transactions", short: "Transactions", kind: "sys", m: 0.45, copy: "replica" },
    { name: "Fraud flag", mid: "Fraud flag", short: "Fraud flag", kind: "sys", m: 0.3, copy: "replica" },
    { name: "Find the policy", mid: "Find the policy", short: "Policy", kind: "sys", m: 0.5, copy: "replica" },
    { name: "Draft the answer", mid: "Draft the answer", short: "Draft", kind: "ai", m: 1.3, copy: "second region" },
    { name: "Check the answer", mid: "Check the answer", short: "Check", kind: "ai", m: 0.5, copy: "second region" },
    { name: "Start speaking", mid: "Start speaking", short: "Speak", kind: "sys", m: 0.35, copy: "replica" }
  ];
  var DEPS = [[], [], [1], [1], [0], [0, 2, 3, 4], [5], [6]];
  var SUCC = [[4, 5], [2, 3], [5], [5], [5], [6], [7], []];
  var TAILP = { light: 0.02, usual: 0.05, heavy: 0.08 };
  var TAILN = { light: "a quiet day", usual: "a usual day", heavy: "a bad day" };
  var TRIG = { p90: 0.90, p95: 0.95, p99: 0.99 };
  var MODES = { seq: "One after another", par: "Parallel only", on: "Hedged Step" };
  var QS = ["Why was my card declined?", "Is this charge fraud?", "When will my transfer arrive?", "Why is my balance lower?", "Did my rent payment go through?", "Can I raise my card limit?", "Why was I charged a fee?"];
  var CITIES = ["Toronto", "Vancouver", "Montreal", "Calgary", "Ottawa", "Halifax", "Winnipeg", "Edmonton", "Lisbon (traveling)", "Mexico City (traveling)", "London (traveling)", "Nairobi (traveling)"];

  /* ---------- the long tail ---------- */
  function gauss(r) { var u = r() || 1e-9, v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
  function lat(m, pt, u) { return u[0] < pt ? m * Math.exp(Math.log(4) + u[1] * (Math.log(22) - Math.log(4))) : m * Math.exp(0.35 * u[2]); }
  function pct(arr, p) { if (!arr.length) return 0; var a = arr.slice().sort(function (x, y) { return x - y; }); return a[Math.min(a.length - 1, Math.floor(p * a.length))]; }
  // what the team measured on a usual week: each step's p50, p90, p95 and p99
  var Q = (function () {
    var r = M.rng(99);
    return STEPS.map(function (s) {
      var a = []; for (var i = 0; i < 20000; i++) a.push(lat(s.m, TAILP.usual, [r(), r(), gauss(r)]));
      return { p50: pct(a, 0.5), p90: pct(a, 0.9), p95: pct(a, 0.95), p99: pct(a, 0.99) };
    });
  })();
  // each step's deadline: the answer-by budget minus what the steps after it usually need
  var DL = (function () {
    function down(k) { var b = 0; SUCC[k].forEach(function (j) { b = Math.max(b, Q[j].p50 + down(j)); }); return b; }
    return STEPS.map(function (s, k) { return D - down(k); });
  })();

  var BASE = (function () {
    var r = M.rng(SEED), out = [];
    for (var i = 0; i < N; i++) {
      var o = { n: 1001 + i, p: [], c: [], q: QS[Math.floor(r() * QS.length)], city: CITIES[Math.floor(r() * CITIES.length)], jit: r() };
      for (var k = 0; k < 8; k++) { o.p.push([r(), r(), gauss(r)]); o.c.push([r(), r(), gauss(r)]); }
      o.arr = (i + 0.3 + 0.4 * o.jit) / N * SPAN;
      out.push(o);
    }
    return out;
  })();

  var st = { mode: "seq", tail: "usual", trig: "p95", t: 0, done: false, started: false };
  var el = function (s) { return root.querySelector(s); };
  var canvas = el("canvas"), G = null, C = M.colors();
  var cnt = {}; ["n", "p50", "p95", "p99", "over", "extra", "part"].forEach(function (k) { cnt[k] = el("[data-c=" + k + "]"); });
  var playBtn = el("[data-act=play]");

  /* ---------- the morning, computed up front ---------- */
  var RUN = [], BINS = 60, YMAX = 1, TOT = {};
  function compute() {
    var pt = TAILP[st.tail], on = st.mode === "on", hedges = 0, calls = 0, capped = 0;
    TOT = { slow: [0, 0, 0, 0, 0, 0, 0, 0], hedged: [0, 0, 0, 0, 0, 0, 0, 0], won: 0 };
    RUN = BASE.map(function (o) {
      var S = [], t0 = 0;
      for (var k = 0; k < 8; k++) {
        var prim = lat(STEPS[k].m, pt, o.p[k]), dur = prim, h = null;
        calls++;
        if (prim > Q[k].p95) TOT.slow[k]++;
        if (on) {
          var T = Q[k][st.trig];
          if (prim > T) {
            if (hedges < CAP * calls) {
              hedges++; TOT.hedged[k]++;
              var ce = T + NET + lat(STEPS[k].m, pt, o.c[k]);
              h = { t: T, e: ce, won: ce < prim }; dur = Math.min(prim, ce); if (h.won) TOT.won++;
            } else capped++;
          }
        }
        S.push({ prim: prim, dur: dur, h: h });
      }
      // start and end of each step
      // with the motif on, a read that passes its deadline is cut: the answer goes on without it and it follows by text.
      // if the draft, the check or the voice passes its deadline, the agent says a holding line instead.
      var tp = null, late = [];
      S.forEach(function (s, k) {
        s.c = Infinity;
        if (st.mode === "seq") { s.s = t0; } else { var b = 0; DEPS[k].forEach(function (j) { b = Math.max(b, S[j].e); }); s.s = b; }
        s.e = s.s + s.dur; t0 = s.e;
        if (on && tp === null && s.e > DL[k]) {
          if (k < 5) { s.c = Math.max(s.s, DL[k]); s.e = s.c; late.push(k); }
          else { tp = Math.max(s.s, DL[k]); }
        }
      });
      if (tp !== null) S.forEach(function (s, k) { if (s.s < tp && s.s + s.dur > tp && late.indexOf(k) < 0) { s.c = tp; late.push(k); } });
      var w = tp !== null ? tp + HOLDLINE : S[7].e, part = late.length > 0;
      var worst = 0; S.forEach(function (s, k) { if (s.prim - Q[k].p50 > S[worst].prim - Q[worst].p50) worst = k; });
      return { o: o, S: S, w: w, tp: tp, part: part, late: late, worst: worst, hedged: S.filter(function (s) { return s.h; }).length, tDone: o.arr + w * K };
    });
    TOT.hedges = hedges; TOT.calls = calls; TOT.capped = capped;
    var bins = []; for (var i = 0; i < BINS; i++) bins.push(0);
    RUN.forEach(function (x) { bins[bin(x.w)]++; });
    YMAX = Math.max.apply(null, bins);
    st.end = SPAN + AX * K * 0.5 + HOLD;
    RUN.forEach(function (x) { st.end = Math.max(st.end, x.tDone + HOLD); });
  }
  function bin(w) { return Math.min(BINS - 1, Math.floor(w / (AX / BINS))); }
  function stats(t) {
    var fin = RUN.filter(function (x) { return x.tDone <= t; }), ws = fin.map(function (x) { return x.w; });
    var c = { n: fin.length, fin: fin, avg: ws.length ? ws.reduce(function (a, b) { return a + b; }, 0) / ws.length : 0, p50: pct(ws, 0.5), p95: pct(ws, 0.95), p99: pct(ws, 0.99), over: 0, over15: 0, part: 0, hedges: 0, calls: 0, slowest: null, bins: [] };
    for (var i = 0; i < BINS; i++) c.bins.push([0, 0, 0]);
    fin.forEach(function (x) {
      if (x.w > PROMISE) c.over++; if (x.w > 15) c.over15++; if (x.part) c.part++;
      c.hedges += x.hedged; c.calls += 8;
      c.bins[bin(x.w)][x.part ? 1 : (x.w > PROMISE ? 2 : 0)]++;
      if (!c.slowest || x.w > c.slowest.w + 1e-9) c.slowest = x;
    });
    return c;
  }
  function f1(v) { return v.toFixed(1); }
  function clock(t) { var m = Math.max(0, Math.min(180, t / SPAN * 180)), tm = 9 * 60 + Math.floor(m), h = Math.floor(tm / 60), mm = tm % 60; return (h > 12 ? h - 12 : h) + ":" + (mm < 10 ? "0" : "") + mm + (h >= 12 ? " PM" : " AM"); }

  /* ---------- layout & drawing ---------- */
  function layout() {
    var w = canvas.parentNode.clientWidth, stack = w < 900, tiny = w < 560;
    G = M.fit(canvas, stack ? 1000 : 596);
    var W = G.w, L = { stack: stack, tiny: tiny };
    if (!stack) {
      L.wx0 = 20; L.wx1 = Math.round(W * 0.52); L.lab = 168; L.wTitle = 62; L.ry0 = 144; L.rh = 44; L.fs = 14.5;
      L.hx0 = L.wx1 + 44; L.hx1 = W - 22; L.hTitle = 62; L.hTop = 160; L.hBase = 144 + 8 * 44 - 6;
    } else {
      L.wx0 = 12; L.wx1 = W - 12; L.lab = tiny ? 112 : 168; L.wTitle = 88; L.ry0 = 172; L.rh = 44; L.fs = tiny ? 13.5 : 14.5;
      L.hx0 = 16; L.hx1 = W - 16; L.hTitle = 612; L.hTop = 700; L.hBase = 882;
    }
    L.bx0 = L.wx0 + L.lab; L.bx1 = L.wx1 - 10;
    L.ax = L.ry0 + 8 * L.rh - 6;
    G.L = L;
  }
  function text(ctx, s, x, y, size, color, weight, align, font) { ctx.font = (weight || 600) + " " + size + "px " + (font || C.sans); ctx.fillStyle = color; ctx.textAlign = align || "center"; ctx.textBaseline = "middle"; ctx.fillText(s, x, y); }
  function tw(ctx, s, size, weight) { ctx.font = (weight || 600) + " " + size + "px " + C.sans; return ctx.measureText(s).width; }
  function vline(ctx, x, y0, y1, color, dash, wd) { ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = wd || 1.6; if (dash) ctx.setLineDash(dash); ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, y1); ctx.stroke(); ctx.restore(); }
  function axis(ctx, x0, x1, y, last, mx) {
    ctx.strokeStyle = C.rule2; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke();
    var stp = mx <= 12 ? 2 : (G.L.tiny && mx > 15 ? 10 : 5);
    for (var s = 0; s <= mx; s += stp) { var x = x0 + (x1 - x0) * s / mx; text(ctx, s === mx && last ? mx + "+ s" : s + (s ? "" : " s"), x, y + 14, 12.5, C.ink2, 500, s === 0 ? "left" : (s === mx ? "right" : "center"), C.mono); }
  }

  function draw() {
    if (!G) layout();
    var ctx = G.ctx, W = G.w, H = G.h, L = G.L, on = st.mode === "on", t = st.started ? st.t : 0;
    ctx.clearRect(0, 0, W, H);
    var c = stats(t), col = on ? C.teal : C.red;
    var sub = on ? "parallel, deadlines from the budget, slow reads hedged" : (st.mode === "seq" ? "eight calls, one after another, no deadlines" : "independent calls at once, still no deadlines");
    if (!L.stack) { text(ctx, MODES[st.mode] + ": " + sub, 20, 24, 16.5, col, 650, "left"); text(ctx, st.started ? clock(t) : "Monday, 9:00 AM to 12:00", W - 22, 24, 15, C.ink, 600, "right", C.mono); }
    else { text(ctx, MODES[st.mode], W / 2, 18, 15.5, col, 700); text(ctx, L.tiny ? { seq: "eight calls in a row, no deadlines", par: "in parallel, still no deadlines", on: "deadlines and hedged reads" }[st.mode] : sub, W / 2, 40, 13.5, col, 600); if (st.started) text(ctx, clock(t), W / 2, 60, 14, C.ink, 600, "center", C.mono); }

    /* -- the trace of the slowest caller so far -- */
    var x = c.slowest, WAX = 10;
    if (x) { var far = x.w; x.S.forEach(function (S) { if (x.tp === null || S.s < x.tp) far = Math.max(far, Math.min(S.c, S.s + (S.h && S.h.won ? S.h.e : S.prim))); }); WAX = Math.min(AX, Math.max(12, Math.ceil((far + 0.6) / 5) * 5)); }
    var sx = function (v) { return L.bx0 + (L.bx1 - L.bx0) * Math.min(v, WAX) / WAX; };
    text(ctx, "The slowest caller so far, step by step", L.wx0, L.wTitle, 15.5, C.ink, 650, "left");
    var det = x ? "#" + x.o.n + " · " + (L.tiny ? "" : x.o.q + " · ") + (x.tp !== null ? "holding answer at " : (x.part ? "partial answer at " : "waited ")) + f1(x.w) + " s" : "a trace appears when the first callers finish";
    text(ctx, det, L.wx0, L.wTitle + 22, 14, x && x.w > PROMISE ? C.red : (x && x.part ? C.teal : C.ink2), 550, "left");
    var bands = function () { for (var k = 0; k < 8; k += 2) { ctx.fillStyle = C.sheet2; ctx.globalAlpha = 0.55; ctx.fillRect(L.wx0, L.ry0 + k * L.rh - 4, L.wx1 - L.wx0, L.rh); ctx.globalAlpha = 1; } };
    bands();
    if (x) vline(ctx, sx(x.w), L.ry0 - 8, L.ax, C.ink, null, 2.2);
    // promise and answer-by lines
    var lineLabel = function (txt, xl, y, color, prefer) {
      var w = tw(ctx, txt, 12.5, 650), left = prefer === "left" ? xl - 5 - w >= L.wx0 : !(xl + 5 + w <= L.wx1);
      text(ctx, txt, left ? xl - 5 : xl + 5, y, 12.5, color, 650, left ? "right" : "left");
    };
    var ly1 = L.ry0 - 24, ly0 = L.ry0 - 42;
    vline(ctx, sx(PROMISE), ly1 - 8, L.ax, C.red, [5, 4]);
    lineLabel("10 s promise", sx(PROMISE), ly1, C.red, "right");
    if (on) { vline(ctx, sx(D), ly0 - 8, L.ax, C.teal, [5, 4]); lineLabel("answer-by " + D + " s", sx(D), ly0, C.teal, "left"); }
    for (var k = 0; k < 8; k++) {
      var y = L.ry0 + k * L.rh + L.rh / 2 - 6, s = STEPS[k];
      text(ctx, (k + 1) + " · " + (L.tiny ? s.short : s.mid), L.wx0 + 6, y, L.fs, s.kind === "ai" ? C.amberInk : C.grayInk, 600, "left");
      if (!x) continue;
      var S = x.S[k], cut = S.c, endP = S.s + S.prim, endShown = S.h && S.h.won ? S.h.e + S.s : endP;
      var slowAt = S.s + Q[k].p95, base = s.kind === "ai" ? C.amber : C.gray;
      var after = x.tp !== null && S.s >= x.tp;   // ran after the holding answer, in the background
      if (after) { text(ctx, "ran after the holding line", L.bx1, y - 4, 12.5, C.ink2, 600, "right"); continue; }
      if (S.s >= WAX) { text(ctx, "starts at " + f1(S.s) + " s →", L.bx1, y - 4, 12.5, C.red, 650, "right"); continue; }
      ctx.globalAlpha = after ? 0.3 : 1;
      if (S.h && S.h.won) { ctx.globalAlpha = 0.22; ctx.fillStyle = C.red; ctx.fillRect(sx(endShown), y - 11, Math.max(0, sx(endP) - sx(endShown)), 14); ctx.globalAlpha = after ? 0.3 : 1; }
      var e1 = Math.min(endShown, cut);
      ctx.fillStyle = base; ctx.fillRect(sx(S.s), y - 11, Math.max(2, sx(Math.min(e1, slowAt)) - sx(S.s)), 14);
      if (e1 > slowAt) { ctx.fillStyle = C.red; ctx.fillRect(sx(slowAt), y - 11, Math.max(0, sx(e1) - sx(slowAt)), 14); }
      if (endShown > cut && S.s < cut) { ctx.save(); ctx.setLineDash([4, 4]); ctx.strokeStyle = C.ink2; ctx.lineWidth = 1.3; ctx.beginPath(); ctx.moveTo(sx(cut), y - 4); ctx.lineTo(sx(Math.min(endShown, WAX)), y - 4); ctx.stroke(); ctx.restore(); }
      if (S.h) {
        var h0 = S.s + S.h.t, h1 = S.s + (S.h.won ? S.h.e : S.prim);
        ctx.globalAlpha = after ? 0.3 : (S.h.won ? 1 : 0.4); ctx.fillStyle = C.teal; ctx.fillRect(sx(h0), y + 5, Math.max(2, sx(Math.min(h1, cut)) - sx(h0)), 6);
      }
      ctx.globalAlpha = 1;
      var tag = null, tx = sx(Math.max(e1, S.h ? Math.min(S.s + (S.h.won ? S.h.e : S.prim), cut) : 0)) + 6;
      if (cut < Infinity) tag = [k < 5 ? "deadline passed, sent later by text" : "still running at the holding line", C.teal];
      else if (S.h) tag = [S.h.won ? "copy won" : "copy sent, first call won", C.teal];
      else if (endShown > WAX) tag = ["→ " + f1(S.prim) + " s", C.red];
      else if (S.prim - Q[k].p95 > 1.5) tag = [f1(S.prim) + " s", C.red];
      if (tag) { if (L.tiny && tag[0].length > 12) tag[0] = cut < Infinity ? "cut, by text" : (S.h.won ? "copy won" : "first won"); var right = tx + tw(ctx, tag[0], 12.5, 650) > L.bx1, tgw = tw(ctx, tag[0], 12.5, 650); ctx.fillStyle = C.sheet; ctx.globalAlpha = 0.85; ctx.fillRect(right ? L.bx1 - tgw - 3 : tx - 3, (right ? y + 18 : y - 4) - 8, tgw + 6, 16); ctx.globalAlpha = 1; text(ctx, tag[0], right ? L.bx1 : tx, right ? y + 18 : y - 4, 12.5, tag[1], 650, right ? "right" : "left"); }
    }
    axis(ctx, L.bx0, L.bx1, L.ax, false, WAX);
    if (x) {
      var msg = x.tp !== null ? "Heard a holding answer at " + f1(x.w) + " s; the rest goes by text" : (x.part ? "Heard what was ready at " + f1(x.w) + " s; the late step follows by text" : "Heard the answer at " + f1(x.w) + " s" + (x.w > PROMISE ? ", in silence until then" : ""));
      if (L.tiny) msg = x.tp !== null ? "Holding answer at " + f1(x.w) + " s, rest by text" : (x.part ? "Partial at " + f1(x.w) + " s, rest by text" : "Heard the answer at " + f1(x.w) + " s");
      text(ctx, msg, L.wx0, L.ax + 40, 14.5, x.part ? C.teal : (x.w > PROMISE ? C.red : C.ink), 650, "left");
    }

    /* -- the distribution of waits -- */
    var hx = function (s) { return L.hx0 + (L.hx1 - L.hx0) * Math.min(s, AX) / AX; };
    text(ctx, L.tiny ? "How long every caller waited" : "How long each caller waited, everyone so far", L.hx0, L.hTitle, 15.5, C.ink, 650, "left");
    var ph = L.hBase - L.hTop, bw = (L.hx1 - L.hx0) / BINS;
    ctx.strokeStyle = C.rule; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(L.hx0, L.hTop); ctx.lineTo(L.hx1, L.hTop); ctx.stroke();
    var cols = [C.gray, C.teal, C.red];
    c.bins.forEach(function (b, i) {
      var y0 = L.hBase;
      for (var j = 0; j < 3; j++) { if (!b[j]) continue; var hh = b[j] / YMAX * ph; ctx.fillStyle = cols[j]; ctx.fillRect(L.hx0 + i * bw + 0.5, y0 - hh, Math.max(1, bw - 1), hh); y0 -= hh; }
    });
    vline(ctx, hx(PROMISE), L.hTop, L.hBase, C.red, [5, 4]);
    text(ctx, "10 s promise", hx(PROMISE) + 5, L.hTop + 12, 12.5, C.red, 650, "left");
    if (c.n >= 10) {
      var mk = [["average", c.avg, C.ink2, [3, 3]], ["p50", c.p50, C.ink, null], ["p95", c.p95, c.p95 > PROMISE ? C.red : C.ink, null], ["p99", c.p99, c.p99 > PROMISE ? C.red : C.ink, null]];
      var tierY = [L.hTop - 76, L.hTop - 58, L.hTop - 40, L.hTop - 22];
      mk.forEach(function (m, i) {
        var mx = hx(m[1]); vline(ctx, mx, tierY[i] + 7, L.hBase, m[2], m[3] || null, m[3] ? 1.5 : 2);
        var lbl = m[0] + " " + f1(m[1]) + " s", right = mx + tw(ctx, lbl, 13, 650) + 8 > L.hx1;
        var lw = tw(ctx, lbl, 13, 650); ctx.fillStyle = C.sheet; ctx.fillRect(right ? mx - 7 - lw : mx + 3, tierY[i] - 8, lw + 4, 16);
        text(ctx, lbl, right ? mx - 5 : mx + 5, tierY[i], 13, m[2], 650, right ? "right" : "left");
      });
    }
    axis(ctx, L.hx0, L.hx1, L.hBase, true, AX);
    var hs = c.n ? (c.over ? M.int(c.over) + " of " + M.int(c.n) + " callers waited past the promise" : "Nobody past the promise") + (c.part ? " · " + M.int(c.part) + " partial or holding" : "") : "";
    if (L.tiny && c.part) hs = (c.over ? M.int(c.over) + " past the promise · " : "") + M.int(c.part) + " partial";
    text(ctx, hs, L.hx0, L.hBase + 40, 14.5, c.over ? C.red : (c.n ? C.green : C.ink2), 650, "left");

    /* -- legend -- */
    var lg = H - (L.stack ? 50 : 16), x0 = L.stack ? 14 : 20, items = [[C.amber, "model step"], [C.gray, "tool step"], [C.red, "slower than its p95"], [C.teal, "hedge copy · holding answer"]];
    items.forEach(function (it, k) {
      if (L.stack && k === 2) { x0 = 14; lg += 24; }
      ctx.fillStyle = it[0]; ctx.fillRect(x0, lg - 6, 14, 12);
      text(ctx, it[1], x0 + 20, lg, 14, C.ink2, 500, "left"); x0 += 20 + tw(ctx, it[1], 14, 500) + 22;
    });
    if (!st.started) {
      var bx = L.stack ? W / 2 : (L.hx0 + L.hx1) / 2, bw2 = L.stack ? W - 30 : Math.min(520, L.hx1 - L.hx0 - 10), bh = 62, by = L.stack ? L.hTop + 90 : L.hTop + 120;
      ctx.fillStyle = C.sheet; ctx.globalAlpha = 0.95; M.roundRect(ctx, bx - bw2 / 2, by - bh / 2, bw2, bh, 10); ctx.fill(); ctx.globalAlpha = 1; ctx.strokeStyle = C.rule2; ctx.lineWidth = 1; ctx.stroke();
      text(ctx, "Press Play: 500 callers,", bx, by - 12, 15, C.ink, 600); text(ctx, "eight calls behind every answer", bx, by + 12, 15, C.ink, 600);
    }
    // counters
    cnt.n.textContent = M.int(c.n);
    cnt.p50.textContent = c.n ? f1(c.p50) + " s" : "–"; cnt.p95.textContent = c.n ? f1(c.p95) + " s" : "–"; cnt.p99.textContent = c.n ? f1(c.p99) + " s" : "–";
    cnt.over.textContent = M.int(c.over); cnt.part.textContent = M.int(c.part);
    cnt.extra.textContent = c.calls ? "+" + (100 * c.hedges / c.calls).toFixed(1) + "%" : "+0%";
    [["p95", c.p95], ["p99", c.p99]].forEach(function (p) { cnt[p[0]].parentNode.classList.toggle("bad", c.n > 0 && p[1] > PROMISE); });
    panels(t, c);
  }

  /* ---------- panels ---------- */
  var chainBody = document.querySelector("#hs-chain tbody"), logBody = document.querySelector("#hs-log tbody"), story = document.getElementById("hs-story"), lastKey = "";
  function stepList(ks) { return ks.map(function (k) { return STEPS[k].name.toLowerCase(); }).join(" and "); }
  function panels(t, c) {
    var key = st.mode + "|" + st.tail + "|" + st.trig + "|" + c.n + "|" + (st.started ? 1 : 0);
    if (key === lastKey) return; lastKey = key;
    var on = st.mode === "on", fin = c.fin, slow = [0, 0, 0, 0, 0, 0, 0, 0], hed = [0, 0, 0, 0, 0, 0, 0, 0];
    fin.forEach(function (x) { x.S.forEach(function (s, k) { if (s.prim > Q[k].p95) slow[k]++; if (s.h) hed[k]++; }); });
    chainBody.innerHTML = STEPS.map(function (s, k) {
      return "<tr><td class=k>" + (k + 1) + "</td><td class='hs-" + s.kind + "'>" + s.mid + "</td><td class=n>" + f1(Q[k].p50) + " s</td><td class=n>" +
        (on ? f1(Q[k][st.trig]) + " s" : "<span class='hs-faint'>no</span>") + "</td><td class='n hide-sm'>" + (on ? f1(DL[k]) + " s" : "<span class='hs-faint'>none</span>") + "</td><td class=n>" + M.int(slow[k]) + (on ? " / <span class='hs-t'>" + M.int(hed[k]) + "</span>" : "") + "</td></tr>";
    }).join("") + "<tr class='hs-write'><td class=k>9</td><td>Save the note <span class='hs-kind w'>write</span></td><td colspan=2>after the answer, once-only key</td><td class='hide-sm'></td><td class=n><b>never hedged</b></td></tr>";
    var last = fin.slice().sort(function (a, b) { return b.tDone - a.tDone; }).slice(0, 7);
    logBody.innerHTML = last.length ? last.map(function (x) {
      var res, cls = "ok";
      if (x.tp !== null) { res = "Holding answer: " + stepList(x.late) + " still running at " + f1(x.tp) + " s. Rest by text."; cls = "ref"; }
      else if (x.part) { res = "Partial: " + stepList(x.late) + " passed " + (x.late.length > 1 ? "their deadlines" : "its deadline") + ". Answered with the rest, said so, texted it later."; cls = "ref"; }
      else if (x.w > PROMISE) { res = f1(x.w - PROMISE) + " s past the promise, in silence. Slowest: " + STEPS[x.worst].name.toLowerCase() + ", " + f1(x.S[x.worst].prim) + " s."; cls = "bad"; }
      else { var won = x.S.map(function (s, k) { return s.h && s.h.won ? k : -1; }).filter(function (k) { return k >= 0; }); res = won.length ? "In full. Hedged " + stepList(won) + "; the copy won." : (x.hedged ? "In full. A hedge was sent; the first call won anyway." : "In full."); if (won.length) cls = "ref"; }
      return "<tr class='" + cls + "'><td class=k>#" + x.o.n + "</td><td class='hide-sm'>" + x.o.q + "<br><span class='hs-faint'>" + x.o.city + "</span></td><td class=n>" + f1(x.w) + "&nbsp;s</td><td>" + res + "</td></tr>";
    }).join("") : '<tr class="empty"><td colspan="4" class="note">' + (st.started ? "The first callers are on the line." : "The log fills as the morning runs.") + "</td></tr>";
    if (!st.started) { story.innerHTML = '<p class="note">500 callers on ' + TAILN[st.tail] + ". The same callers and the same slow calls in every run; only the design changes.</p>"; return; }
    var h = "<div class='title'>So far: " + M.int(c.n) + " callers answered</div>";
    if (!c.n) h += "<p>The first callers are on the line.</p>";
    else if (!on) h += "<div class='verdict " + (c.over ? "bad" : "good") + "'>The average is " + f1(c.avg) + " s, comfortably inside the promise, so the dashboard is green. But " + M.int(c.over) + " callers waited past 10 s" + (c.over15 ? " and " + M.int(c.over15) + " past 15 s" : "") + ", in silence. p99 is " + f1(c.p99) + " s. " + (st.mode === "seq" ? "Eight calls in a row: any one slow call makes the whole answer slow." : "Parallel cut the median, but the slowest call on the path still sets the time.") + "</div>";
    else {
      h += "<div class='verdict " + (c.over ? "bad" : "good") + "'>" + (c.over ? M.int(c.over) + " callers past the promise. " : "Nobody waited past the promise. ") + "p99 is " + f1(c.p99) + " s. The cost: " + M.int(c.hedges) + " extra calls (" + (c.calls ? (100 * c.hedges / c.calls).toFixed(1) : "0") + "%), all on read-only steps, and " + M.int(c.part) + " callers got part of the answer, or a holding line, and the rest by text.</div>";
      if (TOT.capped && st.done) h += "<div class='verdict flag'>The hedge cap held: " + M.int(TOT.capped) + " slow calls didn't get a copy, because hedges were already at 10% of calls.</div>";
    }
    story.innerHTML = h;
  }

  /* ---------- loop, runs, controls ---------- */
  var lp = M.loop(function (dt) { st.t += dt; if (st.t >= st.end) { st.t = st.end; finish(); draw(); return false; } draw(); });
  function setPlay(s) { playBtn.textContent = s; }
  var runs = [], runsBody = document.querySelector("#hs-runs tbody");
  function finish() {
    if (st.done) return; st.done = true; setPlay("Replay");
    var c = stats(Infinity);
    runs.unshift({ mode: st.mode, tail: st.tail, trig: st.trig, c: c }); runs = runs.slice(0, 6);
    runsBody.innerHTML = runs.map(function (r) {
      var md = r.mode === "on" ? '<span class="good">Hedged Step</span> · ' + r.trig : '<span class="bad">' + MODES[r.mode].toLowerCase() + "</span>";
      return "<tr><td>" + md + "</td><td class='hide-sm'>" + r.tail + "</td><td class=n>" + f1(r.c.p50) + "</td><td class='n hide-sm'>" + f1(r.c.p95) + "</td><td class=n>" + f1(r.c.p99) + "</td><td class=n>" + M.int(r.c.over) + "</td><td class=n>" + (r.c.hedges ? M.int(r.c.hedges) + " (" + (100 * r.c.hedges / r.c.calls).toFixed(1) + "%)" : "0") + "</td><td class='n hide-sm'>" + M.int(r.c.part) + "</td></tr>";
    }).join("");
    lastKey = "";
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

  var trSeg = el("[data-ctl=trig]");
  function syncOn() {
    var off = st.mode !== "on";
    trSeg.querySelectorAll("button").forEach(function (b) { b.disabled = off; }); trSeg.closest(".ctl").classList.toggle("dim", off);
  }
  M.bindSeg(el("[data-ctl=mode]"), function (v) { st.mode = v; syncOn(); reset(false); });
  M.bindSeg(trSeg, function (v) { st.trig = v; reset(false); });
  M.bindSeg(el("[data-ctl=tail]"), function (v) { st.tail = v; reset(false); });
  window.addEventListener("resize", function () { var w = canvas.parentNode.clientWidth; if (G && Math.abs(w - G.w) > 2) { layout(); draw(); } });
  window.addEventListener("motifs:theme", function () { C = M.colors(); lastKey = ""; draw(); });

  syncOn(); compute(); layout();
  if (M.reduced) { st.t = st.end; st.started = true; finish(); setPlay("Run again"); }
  draw();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { draw(); });
  window.__hs = {
    st: st,
    seek: function (t) { lp.pause(); st.started = true; st.t = Math.min(t, st.end); if (st.t >= st.end) finish(); lastKey = ""; draw(); },
    set: function (sel, v) { var e = el(sel); if (e.tagName === "INPUT") { e.value = v; e.dispatchEvent(new Event("input")); } else el(sel + ' [data-v="' + v + '"]').click(); },
    stats: function () { var c = stats(Infinity); return { n: c.n, avg: +c.avg.toFixed(2), p50: +c.p50.toFixed(2), p95: +c.p95.toFixed(2), p99: +c.p99.toFixed(2), over10: c.over, over15: c.over15, partial: c.part, hedges: c.hedges, calls: c.calls, extraPct: +(100 * c.hedges / c.calls).toFixed(2), capped: TOT.capped, won: TOT.won }; },
    quantiles: function () { return { Q: Q, DL: DL }; }
  };
})();
