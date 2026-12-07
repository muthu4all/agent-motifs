/* M8 · Shadow Run · simulation
   An airline's servicing agent handles 600 traveler requests a day in six classes. Version 2 (a new
   model and prompt) is better on five classes and has a hidden regression on one: when it rebooks a
   missed connection it sometimes drops the traveler's return flight.
   Motif off: v2 goes live for every class on day 0. Complaints arrive a day or more later; when a
   class's complaints spike, the team rolls the whole version back, and the gains go with it.
   Motif on: v1 keeps running. v2 runs beside it on the same requests; its tool calls are recorded,
   never executed. Code compares the two per class and a judge decides who was right on disagreements
   (the judge is wrong 5% of the time). After the minimum shadow period, a class is promoted when v2's
   error rate is clearly no worse than v1's on enough samples, and held when it is clearly worse.
   Seeded; every number is illustrative. */
(function () {
  "use strict";
  var M = window.Motifs, root = document.getElementById("sim-sr");
  if (!M || !root) return;

  var SEED = 8808, DAYS = 42, N = 600, NMIN = 400, TOL = 0.005, JUDGE = 0.95;
  var COST_V2 = 3, COST_JUDGE = 1;                    // cents per shadow call and per judged disagreement
  var PC = 0.5, PC_STRAND = 0.85;                      // chance a wrong action turns into a complaint
  var CLS = [
    { id: "seat", name: "Seat change", short: "Seat change", w: 28, e1: 0.020, e2: 0.008 },
    { id: "bag", name: "Add a checked bag", short: "Add a bag", w: 20, e1: 0.016, e2: 0.006 },
    { id: "date", name: "Date change, same route", short: "Date change", w: 20, e1: 0.030, e2: 0.012 },
    { id: "refund", name: "Refund a canceled flight", short: "Refund", w: 14, e1: 0.025, e2: 0.009 },
    { id: "name", name: "Name correction", short: "Name fix", w: 12, e1: 0.040, e2: 0.015 },
    { id: "conn", name: "Rebook a missed connection", short: "Missed connection", w: 6, e1: 0.030, e2: 0.030, reg: true }
  ];
  var K = CLS.length, CONN = 5;

  /* ---------- the requests, drawn once ---------- */
  var T = DAYS * N, TC = new Uint8Array(T), U1 = new Float32Array(T), U2 = new Float32Array(T), UJ = new Float32Array(T), UC = new Float32Array(T), UL = new Float32Array(T), UX = new Float32Array(T);
  (function () {
    var r = M.rng(SEED), pairs = CLS.map(function (c, i) { return [i, c.w]; });
    for (var i = 0; i < T; i++) { TC[i] = r.weighted(pairs); U1[i] = r(); U2[i] = r(); UJ[i] = r(); UC[i] = r(); UL[i] = r(); UX[i] = r(); }
  })();

  var st = { mode: "off", S: 14, reg: 0.20, t: 0, done: false, started: false };
  var el = function (s) { return root.querySelector(s); };
  var canvas = el("canvas"), G = null, C = M.colors();
  var cnt = { req: el("[data-c=req]"), wrong: el("[data-c=wrong]"), strand: el("[data-c=strand]"), caught: el("[data-c=caught]"), v2: el("[data-c=v2]"), cost: el("[data-c=cost]") };
  var playBtn = el("[data-act=play]");
  var SPAN = 23, HOLD = 1.4, LIFE = 1.6, FADE = 1.3;

  /* ---------- the six weeks, computed up front ---------- */
  var CUM, SNAP, EVENTS, DISP, FIN;
  function copy(cs) { return cs.map(function (c) { return { live: c.live, shadow: c.shadow, status: c.status, since: c.since, n: c.n, x1: c.x1, x2: c.x2, ran: c.ran, strand: c.strand, prop: c.prop }; }); }
  function compute() {
    var on = st.mode === "on", reg = st.reg, S = st.S;
    var cs = CLS.map(function () { return { live: on ? "v1" : "v2", shadow: on, status: on ? "shadow" : "v2", since: 0, n: 0, x1: 0, x2: 0, ran: 0, strand: 0, prop: 0 }; });
    var comp = CLS.map(function () { var a = []; for (var d = 0; d < DAYS + 4; d++) a.push(0); return a; });
    var thr = CLS.map(function (c) { return Math.max(6, 2.5 * 3 * N * c.w / 100 * c.e1 * PC); });
    CUM = { wrong: new Int32Array(T + 1), strand: new Int32Array(T + 1), caught: new Int32Array(T + 1), cost: new Int32Array(T + 1) };
    SNAP = []; DISP = [];
    EVENTS = [{ d: 0, cls: "", txt: on ? "v2 starts in shadow on all six classes. v1 keeps serving every traveler." : "v2 goes live for all six classes. It tested well." }];
    var w = 0, sd = 0, ca = 0, co = 0, rolled = false;
    for (var d = 0; d < DAYS; d++) {
      SNAP.push(copy(cs));
      for (var k = 0; k < N; k++) {
        var i = d * N + k, ci = TC[i], c = CLS[ci], s = cs[ci];
        var w1 = U1[i] < c.e1, w2 = U2[i] < c.e2 + (c.reg ? reg : 0), regErr = !!c.reg && U2[i] >= c.e2 && w2;
        var liveWrong = s.live === "v1" ? w1 : w2, isStrand = s.live === "v2" && regErr;
        if (liveWrong) {
          w++; s.ran++;
          if (isStrand) {
            sd++; s.strand++;
            if (sd === 1) EVENTS.push({ d: d, cls: "bad", txt: "First traveler stranded: v2 rebooked a missed connection and dropped the return flight. Nobody knows yet." });
          }
          if (UC[i] < (isStrand ? PC_STRAND : PC)) comp[ci][d + 1 + Math.floor(UL[i] * 3)]++;
        }
        var shadowed = s.shadow && s.live === "v1";
        if (shadowed) {
          s.n++; co += COST_V2;
          if (w1 || w2) {
            co += COST_JUDGE;
            if (UJ[i] < JUDGE) { s.x1 += w1 ? 1 : 0; s.x2 += w2 ? 1 : 0; } else { s.x1 += w2 ? 1 : 0; s.x2 += w1 ? 1 : 0; }
            if (w2) { ca++; s.prop++; }
          }
        }
        CUM.wrong[i + 1] = w; CUM.strand[i + 1] = sd; CUM.caught[i + 1] = ca; CUM.cost[i + 1] = co;
        // dots on screen: a thin sample of all requests, plus every wrong action and every wrong proposal
        var notable = liveWrong || (shadowed && w2);
        if (i % 40 === 0 || notable) DISP.push({ tb: d + k / N, ci: ci, live: s.live, shadow: shadowed, bad: liveWrong, strand: isStrand, ghostBad: shadowed && w2, jx: UX[i], jy: UL[i] });
      }
      // end of day: complaints first, then shadow decisions; both take effect tomorrow
      for (var j = 0; j < K; j++) {
        var s2 = cs[j];
        if (s2.live !== "v2") continue;
        var last3 = comp[j][d] + (d > 0 ? comp[j][d - 1] : 0) + (d > 1 ? comp[j][d - 2] : 0);
        if (last3 >= thr[j]) {
          if (!on && !rolled) {
            rolled = true;
            EVENTS.push({ d: d + 1, cls: "bad", txt: M.int(last3) + " complaints about " + CLS[j].name.toLowerCase() + " in three days. Nobody can tell which classes are safe, so all of v2 is rolled back to v1." });
            cs.forEach(function (x) { x.live = "v1"; x.status = "rolled"; x.since = d + 1; });
          } else if (on) {
            s2.live = "v1"; s2.shadow = false; s2.status = "demoted"; s2.since = d + 1;
            EVENTS.push({ d: d + 1, cls: "bad", txt: CLS[j].name + ": complaints spike after promotion. Back to v1." });
          }
        }
      }
      if (on && d + 1 >= S) {
        for (j = 0; j < K; j++) {
          var q = cs[j];
          if (q.status !== "shadow" || q.n < 1) continue;
          var p1 = q.x1 / q.n, p2 = q.x2 / q.n, up2 = p2 + 2 * Math.sqrt(Math.max(p2, 0.5 / q.n) * (1 - p2) / q.n);
          var se = Math.sqrt((p1 * (1 - p1) + p2 * (1 - p2)) / q.n);
          if (q.n >= NMIN && up2 <= p1 + TOL) {
            q.live = "v2"; q.shadow = false; q.status = "promoted"; q.since = d + 1;
            EVENTS.push({ d: d + 1, cls: "ref", txt: CLS[j].name + " promoted to v2 after " + M.int(q.n) + " shadow samples (judged wrong: v1 " + pct(p1) + ", v2 " + pct(p2) + ")." });
          } else if (q.x2 >= 5 && p2 - p1 > 2 * se) {
            q.shadow = false; q.status = "held"; q.since = d + 1;
            EVENTS.push({ d: d + 1, cls: "ref", txt: CLS[j].name + " held on v1. In shadow, v2 was judged wrong " + pct(p2) + " of the time, v1 " + pct(p1) + ". None of v2's proposals ran." });
          }
        }
      }
    }
    SNAP.push(copy(cs));
    if (on) cs.forEach(function (c, j) { if (c.status === "shadow") EVENTS.push({ d: DAYS, cls: "", txt: CLS[j].name + ": still in shadow after " + M.int(c.n) + " samples. Not enough evidence yet to promote it or hold it." }); });
    FIN = { wrong: w, strand: sd, caught: ca, cost: co, v2: cs.filter(function (c) { return c.live === "v2"; }).length, rolled: rolled };
    st.end = SPAN + HOLD;
  }
  function pct(p) { return (p * 100).toFixed(1) + "%"; }
  function dayAt(t) { return Math.max(0, Math.min(DAYS, t / SPAN * DAYS)); }
  function idxAt(df) { return Math.max(0, Math.min(T, Math.floor(df * N))); }
  function snapAt(df) { return SNAP[Math.min(DAYS, Math.floor(df + 1e-9))]; }
  function counts(df) {
    var i = idxAt(df), s = snapAt(df), v2 = 0;
    s.forEach(function (c) { if (c.live === "v2") v2++; });
    return { req: i, wrong: CUM.wrong[i], strand: CUM.strand[i], caught: CUM.caught[i], cost: CUM.cost[i], v2: v2 };
  }
  function status(c, nar) {
    var s = c.status;
    if (s === "shadow") return [nar ? "In shadow" : "In shadow, v1 runs it", C.ink2];
    if (s === "promoted") return [nar ? "On v2, day " + (c.since + 1) : "On v2 from day " + (c.since + 1), C.teal];
    if (s === "held") return [nar ? "Held: v2 worse" : "Held on v1: v2 worse", C.red];
    if (s === "demoted") return [nar ? "Back on v1" : "Back on v1 from day " + (c.since + 1), C.red];
    if (s === "rolled") return [nar ? "Rolled back" : "Rolled back on day " + (c.since + 1), C.red];
    return [nar ? "Live on v2" : "Live on v2 from day 1", C.amberInk];
  }

  /* ---------- layout & drawing ---------- */
  function layout() {
    var w = canvas.parentNode.clientWidth, nar = w < 640;
    G = M.fit(canvas, nar ? 846 : 520);
    var W = G.w, L = {};
    if (!nar) {
      L.ex0 = 20; L.ex1 = 150; L.ty = 118; L.gy = 190; L.cx0 = Math.round(W * 0.62) - 70; L.cx1 = L.cx0 + 140; L.end0 = W - 176; L.end1 = W - 20;
      L.boxT = 72; L.boxB = 236; L.lblT = L.ty - 20; L.lblG = L.gy + 24; L.lblX = 164;
      L.cardY = 268; L.cardH = 200; L.cols = 6; L.gap = 10; L.cardX = 20; L.cardW = (W - 40 - 50) / 6;
    } else {
      L.ex0 = 10; L.ex1 = 84; L.ty = 152; L.gy = 222; L.cx0 = Math.round(W * 0.57) - 36; L.cx1 = L.cx0 + 72; L.end0 = W - 84; L.end1 = W - 10;
      L.boxT = 120; L.boxB = 254; L.lblT = 98; L.lblG = 276; L.lblX = 10;
      L.cardY = 302; L.cardH = 136; L.cols = 2; L.gap = 10; L.cardX = 10; L.cardW = (W - 30) / 2;
    }
    G.L = L; G.nar = nar;
  }
  function text(ctx, s, x, y, size, color, weight, align, font) { ctx.font = (weight || 600) + " " + size + "px " + (font || C.sans); ctx.fillStyle = color; ctx.textAlign = align || "center"; ctx.textBaseline = "middle"; ctx.fillText(s, x, y); }
  function wrap(ctx, s, maxW, size, weight) {
    ctx.font = (weight || 600) + " " + size + "px " + C.sans;
    var words = s.split(" "), lines = [], cur = "";
    words.forEach(function (wd) { var t = cur ? cur + " " + wd : wd; if (ctx.measureText(t).width > maxW && cur) { lines.push(cur); cur = wd; } else cur = t; });
    if (cur) lines.push(cur);
    return lines;
  }
  function dot(ctx, x, y, r, fill, stroke, lw) { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); if (fill) { ctx.fillStyle = fill; ctx.fill(); } if (stroke) { ctx.lineWidth = lw || 1.5; ctx.strokeStyle = stroke; ctx.stroke(); } }
  function rbox(ctx, x, y, w, h, fill, stroke, lw, dash) { M.roundRect(ctx, x, y, w, h, 10); if (fill) { ctx.fillStyle = fill; ctx.fill(); } if (stroke) { ctx.save(); ctx.lineWidth = lw || 1.5; ctx.strokeStyle = stroke; if (dash) ctx.setLineDash(dash); ctx.stroke(); ctx.restore(); } }
  function cross(ctx, x, y, r, color) { ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = 2.2; ctx.beginPath(); ctx.moveTo(x - r, y - r); ctx.lineTo(x + r, y + r); ctx.moveTo(x + r, y - r); ctx.lineTo(x - r, y + r); ctx.stroke(); ctx.restore(); }

  function draw() {
    if (!G) layout();
    var ctx = G.ctx, W = G.w, H = G.h, L = G.L, nar = G.nar, on = st.mode === "on", df = st.started ? dayAt(st.t) : 0;
    ctx.clearRect(0, 0, W, H);
    var c = counts(df), snap = snapAt(df);
    // title and status
    var t1 = on ? "Motif on" : "Motif off", t2 = on ? "v2 runs in shadow for at least " + st.S + " days" : "v2 goes live for every class on day 1";
    var dl = st.started ? "Day " + Math.min(DAYS, Math.floor(df) + 1) + " of " + DAYS : "";
    if (!nar) {
      text(ctx, t1 + ": " + t2, 20, 28, 17, on ? C.teal : C.red, 650, "left");
      if (dl) text(ctx, dl, W - 24, 28, 16, C.ink, 600, "right", C.mono);
    } else {
      text(ctx, t1, W / 2, 18, 16, on ? C.teal : C.red, 700);
      text(ctx, t2, W / 2, 42, 14.5, on ? C.teal : C.red, 600);
      if (dl) text(ctx, dl, W / 2, 68, 15, C.ink, 600, "center", C.mono);
    }
    // the two tracks
    ctx.save(); ctx.lineCap = "round";
    ctx.strokeStyle = C.ink2; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(L.ex1, L.ty); ctx.lineTo(L.end0 - 2, L.ty); ctx.stroke();
    M.arrow(ctx, L.end0 - 14, L.ty, L.end0 - 1, L.ty, C.ink2, 3);
    ctx.setLineDash([7, 7]); ctx.strokeStyle = on ? C.amber : C.rule2; ctx.lineWidth = on ? 3 : 2;
    ctx.beginPath(); ctx.moveTo(L.ex1, L.gy); ctx.lineTo(L.cx0, L.gy); ctx.stroke();
    ctx.restore();
    // track labels
    var fs = nar ? 14 : 15;
    text(ctx, nar ? "Live track: what actually runs" : "Live: what actually runs", L.lblX, L.lblT, fs, C.ink, 650, "left");
    if (on) text(ctx, nar ? "Ghost track: v2's proposals, never run" : "Shadow: v2's proposals, recorded, never run", L.lblX, L.lblG, fs, C.amberInk, 650, "left");
    else text(ctx, nar ? "No ghost track: v2 is live" : "No shadow: v2 went straight to live", L.lblX, L.lblG, fs, C.faint, 600, "left");
    // boxes: requests in, compare, travelers out
    rbox(ctx, L.ex0, L.boxT, L.ex1 - L.ex0, L.boxB - L.boxT, C.graySoft, C.gray, 2);
    var mx = (L.ex0 + L.ex1) / 2, my = (L.ty + L.gy) / 2;
    if (!nar) { text(ctx, "Real", mx, my - 22, 16, C.ink, 650); text(ctx, "requests", mx, my - 2, 16, C.ink, 650); text(ctx, "600 a day", mx, my + 22, 14, C.ink2, 500); }
    else { text(ctx, "Real", mx, my - 20, 14.5, C.ink, 650); text(ctx, "requests", mx, my - 2, 14.5, C.ink, 650); text(ctx, "600/day", mx, my + 18, 13.5, C.ink2, 500); }
    rbox(ctx, L.cx0, L.boxT, L.cx1 - L.cx0, L.boxB - L.boxT, on ? C.tealSoft : null, on ? C.teal : C.rule2, on ? 2.5 : 1.5, on ? null : [6, 6]);
    var cm = (L.cx0 + L.cx1) / 2;
    if (on) { text(ctx, "Compare", cm, my - 10, nar ? 14.5 : 16, C.teal, 700); text(ctx, nar ? "code" : "code + judge", cm, my + 12, nar ? 13.5 : 14, C.teal, 600); }
    else { text(ctx, nar ? "No" : "No compare", cm, my - (nar ? 10 : 0), nar ? 14 : 15, C.faint, 600); if (nar) text(ctx, "compare", cm, my + 10, 14, C.faint, 600); }
    rbox(ctx, L.end0, L.boxT, L.end1 - L.end0, L.boxB - L.boxT, C.graySoft, C.gray, 2);
    var ex = (L.end0 + L.end1) / 2;
    if (!nar) { text(ctx, "Bookings", ex, L.boxT + 22, 16, C.ink, 650); text(ctx, "and travelers", ex, L.boxT + 42, 14, C.ink2, 500); }
    else text(ctx, "Travelers", ex, L.boxT + 18, 14, C.ink, 650);
    if (st.started && !nar) text(ctx, M.int(c.wrong) + " wrong", ex, L.boxB - 16, 14.5, C.red, 650, "center", C.mono);
    else if (st.started) { text(ctx, M.int(c.wrong), ex, L.boxB - 34, 14, C.red, 650, "center", C.mono); text(ctx, "wrong", ex, L.boxB - 15, 13.5, C.red, 600); }
    // dots
    if (st.started) {
      var xs = L.ex1 + 8, xe = L.end0 - 8;
      for (var q = 0; q < DISP.length; q++) {
        var p = DISP[q], age = df - p.tb;
        if (age < 0) break;
        if (age > LIFE + FADE) continue;
        if (nar && q % 2 && !p.strand) continue;   // fewer dots on a short phone track
        var f = age / LIFE, x = xs + (xe - xs) * Math.min(1, f);
        // the live request
        if (f < 1) dot(ctx, x, L.ty, (p.strand ? 5.5 : 4.6) - (nar ? 1 : 0), p.live === "v2" ? C.amber : C.grayInk);
        else if (p.bad) {
          var a = 1 - (age - LIFE) / FADE, px = L.end0 + 16 + p.jx * (L.end1 - L.end0 - 32), py = L.boxT + (nar ? 36 : 58) + p.jy * (L.boxB - L.boxT - (nar ? 96 : 92));
          ctx.globalAlpha = Math.max(0, a); dot(ctx, px, py, p.strand ? 6 : 5, C.red);
          if (age - LIFE < 0.35) dot(ctx, px, py, 7 + (age - LIFE) * 30, null, C.red, 2);
          ctx.globalAlpha = 1;
        }
        // its ghost
        if (p.shadow) {
          if (x < L.cx0) {
            ctx.save(); ctx.globalAlpha = 0.5; ctx.strokeStyle = C.rule2; ctx.lineWidth = 1; ctx.setLineDash([2, 3]);
            ctx.beginPath(); ctx.moveTo(x, L.ty + 5); ctx.lineTo(x, L.gy - 5); ctx.stroke(); ctx.restore();
            dot(ctx, x, L.gy, nar ? 3.8 : 4.6, C.sheet, C.amber, 2);
          } else if (p.ghostBad) {
            var ta = (x - L.cx0) / (xe - xs) * LIFE, a2 = 1 - ta / (LIFE * 0.75);
            if (a2 > 0) {
              var gx = L.cx0 + 14 + p.jx * (L.cx1 - L.cx0 - 28), gy = L.gy + (p.jy - 0.5) * 18;
              ctx.globalAlpha = a2; dot(ctx, gx, gy, 7, C.sheet, C.red, 2); cross(ctx, gx, gy, 3.6, C.red); ctx.globalAlpha = 1;
            }
          }
        }
      }
    } else {
      var bx = (L.ex1 + L.end0) / 2, bw = nar ? L.end0 - L.ex1 - 8 : 470, bh = nar ? 62 : 46, by = (L.ty + L.gy) / 2;
      ctx.fillStyle = C.sheet; ctx.globalAlpha = 0.95; M.roundRect(ctx, bx - bw / 2, by - bh / 2, bw, bh, 10); ctx.fill(); ctx.globalAlpha = 1; ctx.strokeStyle = C.rule2; ctx.lineWidth = 1; ctx.stroke();
      if (nar) { text(ctx, "Press Play:", bx, by - 12, 14, C.ink, 650); text(ctx, "six weeks", bx, by + 10, 14, C.ink, 650); }
      else text(ctx, "Press Play to run six weeks: 600 requests a day", bx, by, 16, C.ink, 600);
    }
    // class cards
    for (var j = 0; j < K; j++) card(ctx, j, snap[j], on);
    // legend
    var items = [[C.grayInk, "v1 runs it", 0], [C.amber, "v2 runs it", 0], [C.amber, "v2's shadow proposal", 1], [C.red, "wrong, reached a traveler", 0], [C.red, "wrong proposal, never ran", 2]];
    if (!nar) legend(ctx, items, 20, H - 20);
    else { legend(ctx, items.slice(0, 2), 12, H - 92); legend(ctx, [items[2]], 12, H - 68); legend(ctx, [items[3]], 12, H - 44); legend(ctx, [items[4]], 12, H - 20); }
    // counters
    cnt.req.textContent = M.int(c.req); cnt.wrong.textContent = M.int(c.wrong); cnt.strand.textContent = M.int(c.strand);
    cnt.caught.textContent = M.int(c.caught); cnt.v2.textContent = c.v2 + " of 6"; cnt.cost.textContent = M.money0(c.cost);
    panels(df);
  }
  function card(ctx, j, s, on) {
    var L = G.L, nar = G.nar, col = j % L.cols, row = Math.floor(j / L.cols);
    var x = L.cardX + col * (L.cardW + L.gap), y = L.cardY + row * (L.cardH + L.gap), w = L.cardW, h = L.cardH, pad = nar ? 10 : 12;
    var fill = C.sheet2, stroke = C.rule;
    if (s.status === "promoted") { fill = C.tealSoft; stroke = C.teal; }
    else if (s.status === "held") { fill = C.sheet; stroke = C.teal; }
    else if (s.status === "rolled" || s.status === "demoted") { fill = C.redSoft; stroke = C.red; }
    else if (s.status === "v2") { fill = C.amberSoft; stroke = C.amber; }
    rbox(ctx, x, y, w, h, fill, stroke, 1.6);
    var nm = wrap(ctx, CLS[j].name, w - 2 * pad, nar ? 14 : 15, 650), yy = y + (nar ? 18 : 22);
    nm.slice(0, 2).forEach(function (ln) { text(ctx, ln, x + pad, yy, nar ? 14 : 15, C.ink, 650, "left"); yy += nar ? 18 : 20; });
    if (nm.length < 2) yy += nar ? 18 : 20;
    var stt = status(s, nar), sl = wrap(ctx, stt[0], w - 2 * pad, nar ? 13.5 : 14, 650);
    yy += nar ? 2 : 6;
    sl.slice(0, 2).forEach(function (ln) { text(ctx, ln, x + pad, yy, nar ? 13.5 : 14, stt[1], 650, "left"); yy += nar ? 17 : 19; });
    if (sl.length < 2 && !nar) yy += 19;
    var by = y + h - (nar ? 46 : 70);
    if (on && s.n > 0) {
      var bw = w - 2 * pad, f = Math.min(1, s.n / NMIN);
      ctx.fillStyle = C.paper; M.roundRect(ctx, x + pad, by - 5, bw, 10, 5); ctx.fill(); ctx.strokeStyle = C.rule2; ctx.lineWidth = 1; ctx.stroke();
      ctx.fillStyle = C.teal; M.roundRect(ctx, x + pad, by - 5, Math.max(6, bw * f), 10, 5); ctx.fill();
      if (!nar) {
        text(ctx, M.int(s.n) + " samples", x + pad, by + 20, 13.5, C.ink2, 500, "left", C.mono);
        var p1 = s.x1 / s.n, p2 = s.x2 / s.n;
        text(ctx, "v1 " + pct(p1) + " · v2 " + pct(p2), x + pad, by + 42, 13.5, p2 > p1 + 0.01 ? C.red : C.ink, 600, "left", C.mono);
      } else {
        text(ctx, M.int(s.n) + " · v2 " + pct(s.x2 / s.n), x + pad, by + 22, 13, s.x2 / s.n > s.x1 / s.n + 0.01 ? C.red : C.ink2, 600, "left", C.mono);
      }
    } else if (!on) {
      if (!nar) {
        text(ctx, "No shadow evidence", x + pad, by + 0, 13.5, C.faint, 500, "left");
        text(ctx, M.int(s.ran) + " wrong ran", x + pad, by + 22, 14, s.ran ? C.ink : C.ink2, 600, "left", C.mono);
        if (s.strand) text(ctx, M.int(s.strand) + " stranded", x + pad, by + 44, 14, C.red, 650, "left", C.mono);
      } else {
        text(ctx, M.int(s.ran) + " wrong ran", x + pad, by + 2, 13, C.ink, 600, "left", C.mono);
        if (s.strand) text(ctx, M.int(s.strand) + " stranded", x + pad, by + 22, 13, C.red, 650, "left", C.mono);
      }
    } else {
      text(ctx, nar ? "no samples yet" : "No samples yet", x + pad, by + (nar ? 10 : 20), 13.5, C.faint, 500, "left");
    }
  }
  function legend(ctx, items, x, y) {
    items.forEach(function (it) {
      if (it[2] === 1) dot(ctx, x + 6, y, 5, C.sheet, it[0], 2.2);
      else if (it[2] === 2) { dot(ctx, x + 6, y, 6.5, C.sheet, it[0], 2); cross(ctx, x + 6, y, 3.2, it[0]); }
      else dot(ctx, x + 6, y, 5.5, it[0]);
      text(ctx, it[1], x + 18, y, 13.5, C.ink2, 500, "left");
      ctx.font = "500 13.5px " + C.sans; x += 18 + ctx.measureText(it[1]).width + 22;
    });
  }

  /* ---------- panels: the board, the log, the story ---------- */
  var boardBody = document.querySelector("#sr-board tbody"), logBody = document.querySelector("#sr-log tbody"), story = document.getElementById("sr-story"), lastKey = "";
  function panels(df) {
    var key = st.mode + "|" + Math.floor(df * 4) + "|" + (st.started ? 1 : 0);
    if (key === lastKey) return; lastKey = key;
    var on = st.mode === "on", snap = snapAt(df);
    boardBody.innerHTML = snap.map(function (s, j) {
      var stt = status(s, false), cls = s.status === "rolled" || s.status === "demoted" ? "bad" : (s.status === "promoted" || s.status === "held" ? "ref" : "ok");
      var r1 = on && s.n ? pct(s.x1 / s.n) : "–", r2 = on && s.n ? pct(s.x2 / s.n) : "–";
      return "<tr class='" + cls + "'><td>" + CLS[j].name + "</td><td>" + stt[0] + "</td><td class='n hide-sm'>" + (on ? M.int(s.n) : "–") + "</td><td class='n hide-sm'>" + r1 + "</td><td class=n>" + r2 + "</td><td class=n>" + M.int(s.ran) + "</td></tr>";
    }).join("");
    var ev = EVENTS.filter(function (e) { return st.started && e.d <= df; });
    logBody.innerHTML = ev.length ? ev.slice().reverse().slice(0, 8).map(function (e) {
      return "<tr class='" + (e.cls || "ok") + "'><td class=k>Day " + Math.min(DAYS, e.d + 1) + "</td><td>" + e.txt + "</td></tr>";
    }).join("") : '<tr class="empty"><td colspan="2" class="note">' + (st.started ? "Nothing to report yet." : "The log fills as the weeks run.") + "</td></tr>";
    // the missed-connection class
    var s = snap[CONN], c = counts(df), so = '<div class="title">Rebook a missed connection</div>';
    if (!st.started) so += '<p class="note">v2 is better than v1 on five classes. On this one, about ' + Math.round(st.reg * 100) + "% of the time it rebooks the next leg and drops the traveler's return flight. Its tests didn't include a round trip with a missed connection.</p>";
    else if (!on) {
      so += "<p>v2 went live for every class on day 1. Stranded travelers so far: <b>" + M.int(c.strand) + "</b>.</p>";
      if (s.status === "rolled") so += '<div class="verdict bad">Rolled back on day ' + (s.since + 1) + ", after the complaints came in. Every class went back to v1, including the five where v2 was better.</div>";
      else if (st.reg === 0) so += '<div class="verdict good">With no hidden regression, the direct cutover is simply faster. That is the honest cost of a shadow period.</div>';
    } else {
      if (s.status === "held") so += '<div class="verdict good">Held on v1 on day ' + (s.since + 1) + ". v2 proposed " + M.int(s.prop) + " wrong rebookings in shadow. None of them ran, and no traveler was stranded.</div>";
      else if (s.status === "promoted") so += '<div class="verdict ' + (st.reg > 0 ? "bad" : "good") + '">Promoted on day ' + (s.since + 1) + "." + (st.reg > 0 ? " The regression was too small to see in " + M.int(s.n) + " samples. A longer shadow, or a bigger sample, would have needed to see it." : " v2 was no worse here.") + "</div>";
      else if (s.status === "demoted") so += '<div class="verdict bad">Promoted, then pulled back by complaints. ' + M.int(c.strand) + " travelers stranded first.</div>";
      else so += "<p>Still in shadow. It's a rare class: about 36 requests a day, so evidence builds slowly. " + M.int(s.n) + " samples so far, " + M.int(s.prop) + " wrong proposals that never ran.</p>";
    }
    story.innerHTML = so;
  }

  /* ---------- loop ---------- */
  var lp = M.loop(function (dt) { st.t += dt; if (st.t >= st.end) { st.t = st.end; finish(); draw(); return false; } draw(); });
  function setPlay(s) { playBtn.textContent = s; }
  var runs = [], runsBody = document.querySelector("#sr-runs tbody");
  function finish() {
    if (st.done) return; st.done = true; setPlay("Replay");
    runs.unshift({ mode: st.mode, S: st.S, reg: st.reg, f: FIN }); runs = runs.slice(0, 6);
    runsBody.innerHTML = runs.map(function (r) {
      var md = r.mode === "off" ? '<span class="bad">off</span>' : '<span class="good">on</span>';
      return "<tr><td>" + md + "</td><td class=n>" + (r.mode === "on" ? r.S + " d" : "–") + "</td><td class='n hide-sm'>" + Math.round(r.reg * 100) + "%</td><td class=n>" + M.int(r.f.wrong) + "</td><td class=n>" + M.int(r.f.strand) + "</td><td class='n hide-sm'>" + M.int(r.f.caught) + "</td><td class=n>" + r.f.v2 + " of 6</td><td class='n hide-sm'>" + M.money0(r.f.cost) + "</td></tr>";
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

  var daysIn = el("[data-ctl=days]");
  function syncDays() { daysIn.disabled = st.mode !== "on"; daysIn.closest(".ctl").classList.toggle("dim", st.mode !== "on"); }
  M.bindSeg(el("[data-ctl=mode]"), function (v) { st.mode = v; syncDays(); reset(false); });
  M.bindRange(daysIn, el("[data-out=days]"), function (v) { return v + " days"; }, function (v) { st.S = v; reset(false); });
  M.bindRange(el("[data-ctl=reg]"), el("[data-out=reg]"), function (v) { return v ? v + "% of rebookings" : "none"; }, function (v) { st.reg = v / 100; reset(false); });
  window.addEventListener("resize", function () { var w = canvas.parentNode.clientWidth; if (G && Math.abs(w - G.w) > 2) { layout(); draw(); } });
  window.addEventListener("motifs:theme", function () { C = M.colors(); lastKey = ""; draw(); });

  syncDays(); compute(); layout();
  if (M.reduced) { st.t = st.end; st.started = true; finish(); setPlay("Run again"); }
  draw();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { draw(); });
  window.__sr = {
    st: st,
    seek: function (t) { lp.pause(); st.started = true; st.t = Math.min(t, st.end); if (st.t >= st.end) finish(); lastKey = ""; draw(); },
    set: function (sel, v) { var e = el(sel); if (e.tagName === "INPUT") { e.value = v; e.dispatchEvent(new Event("input")); } else el(sel + ' [data-v="' + v + '"]').click(); },
    stats: function () { return { wrong: FIN.wrong, strand: FIN.strand, caught: FIN.caught, v2: FIN.v2, cost: FIN.cost, rolled: FIN.rolled, events: EVENTS.map(function (e) { return "d" + (e.d + 1) + " " + e.txt; }) }; }
  };
})();
