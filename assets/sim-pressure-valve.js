/* M15 · Pressure Valve · simulation
   Month-end close at a distributor. At 4:00 PM a backlog of 12,000 supplier invoices is released to a fleet of
   AI agents that read and code them far faster than the 15-year-old ERP can post them. The ERP's posting service
   handles about 400 postings a minute and holds 240 connections; twelve people in finance also key postings by hand.
   Off: the agents post straight in. Response time climbs, the pool fills, requests time out while the ERP still
   finishes them, agents retry, and the overloaded ERP slows to a third of its capacity. On: a valve in code in front
   of the ERP, with a bounded queue, a rate limit set as a share of ERP capacity, a priority lane for payments due
   today, and archive re-coding deferred to the evening when the queue is more than half full. Agents read the
   valve's signal (queue depth, Retry-After) and wait. A fluid model in 5-second steps; deterministic, so everyone
   sees the same afternoon. Every number is illustrative. */
(function () {
  "use strict";
  var M = window.Motifs, root = document.getElementById("sim-pv");
  if (!M || !root) return;

  /* ---------- the model ---------- */
  var WIN = 120, DT = 1 / 12, STEPS = Math.round(WIN / DT), CUT = 60;            // 4:00 to 6:00 PM, payment-run cut-off 5:00 PM
  var NC = [1500, 8100, 2400], N = 12000;                                          // urgent, month-end, archive re-coding
  var CAP = 400, POOL = 240, BASE = 0.4, TO = 20, TO_ST = 4, BACK = 1, PER_AGENT = 60, SLOTS = 8;
  var CLERK = 18, OTHER = 40, SWEEP = 180, QMAX = 2000, MAXA = 3;
  var LANES = [
    { name: "Payments due today", short: "Due today", lane: "priority lane" },
    { name: "Month-end invoices", short: "Month-end", lane: "normal lane" },
    { name: "Archive re-coding", short: "Archive", lane: "deferred when the queue is over half full" }
  ];
  function idx(a, k, c) { return (a * 2 + k) * 3 + c; }
  function sum(v) { var s = 0; for (var i = 0; i < v.length; i++) s += v[i]; return s; }

  function simulate(P) {
    var on = P.mode === "on";
    var ready = new Float64Array(24), vq = new Float64Array(24), parked = new Float64Array(24), sched = {}, rel = {};
    for (var c = 0; c < 3; c++) ready[idx(0, 0, c)] = NC[c];
    var erp = [], Q = 0, rate = 0, infl = 0;
    var S = { posted: [0, 0, 0], urgentCut: 0, tos: 0, retries: 0, stall: 0, clerkFail: 0, unclear: 0, dup: 0, deferred: 0, finish: null, lastMonthEnd: null, snaps: [], mins: [] };
    var mn = null;
    function addSched(st, i, n) { if (!sched[st]) sched[st] = new Float64Array(24); sched[st][i] += n; }
    function retry(st, a, k, c, n, delay) {
      if (n <= 0) return;
      if (a >= MAXA) { parked[idx(0, k, c)] += n; return; }
      S.retries += n; mn.retries += n; addSched(st + delay * Math.pow(2, a), idx(a + 1, k, c), n);
    }
    for (var s = 0; s < STEPS; s++) {
      var m = s * DT, i, a, k;
      if (s % 12 === 0) { mn = { m: m, sent: 0, posted: 0, tos: 0, pool: 0, retries: 0, unclear: 0, dup: 0, deferred: 0, held: 0, clerkFail: 0, stalled: 0, R: 0, urgent: 0 }; S.mins.push(mn); }
      if (rel[s]) { infl -= rel[s]; delete rel[s]; }
      if (sched[s]) { var tgt = on ? vq : ready; for (i = 0; i < 24; i++) tgt[i] += sched[s][i]; delete sched[s]; }
      if (s > 0 && s % SWEEP === 0) { var tg = on ? vq : ready; for (i = 0; i < 24; i++) { tg[i] += parked[i]; parked[i] = 0; } }
      // the ERP posts what it can; an overloaded ERP posts less (lock contention, thrashing)
      var h = 1 - 0.65 * Math.max(0, Math.min(1, (Q / POOL - 0.5) / 0.5)), Ce = CAP * h, cap = Ce * DT;
      while (cap > 1e-9 && erp.length) {
        var co = erp[0], take = Math.min(cap, co.tot), f = take / co.tot;
        if (co.src === 0) {
          for (c = 0; c < 3; c++) {
            var r = co.v[c] * f, g = co.v[3 + c] * f;
            S.posted[c] += r; mn.posted += r; if (c === 0) mn.urgent += r;
            if (c === 0 && m < CUT) S.urgentCut += r;
            if (c === 1 && r > 0) S.lastMonthEnd = m;
            if (co.z) { S.unclear += r; mn.unclear += r; }
            S.dup += g; mn.dup += g;
            if (!co.z && !on) infl -= r + g;
            co.v[c] -= r; co.v[3 + c] -= g;
          }
        }
        co.tot -= take; cap -= take; Q -= take;
        if (co.tot <= 1e-9) erp.shift();
      }
      // agents send: straight into the ERP (off) or into the valve's queue (on)
      var sendV = new Float64Array(24), send = 0, sub = 0;
      if (!on) {
        var tot = sum(ready), bud = Math.min(P.agents * PER_AGENT * DT, Math.max(0, P.agents * SLOTS - infl)), fr = tot > bud ? bud / tot : 1;
        for (i = 0; i < 24; i++) { var n = ready[i] * fr; sendV[i] = n; ready[i] -= n; send += n; }
        sub = send;
      } else {
        var bud2 = P.agents * PER_AGENT * DT, vt = sum(vq);
        for (c = 0; c < 3 && bud2 > 1e-9; c++) {
          var i0 = idx(0, 0, c), have = ready[i0]; if (have <= 0) continue;
          if (c === 2 && vt > QMAX * 0.5) { var d = Math.min(have, bud2); ready[i0] -= d; S.deferred += d; mn.deferred += d; bud2 -= d; continue; }
          var n2 = Math.min(have, bud2, Math.max(0, QMAX - vt)); ready[i0] -= n2; vq[i0] += n2; vt += n2; bud2 -= n2; sub += n2;
          if (n2 < have) break;
        }
        var tok = P.pct / 100 * CAP * DT;
        for (c = 0; c < 3 && tok > 1e-9; c++) for (a = MAXA; a >= 0 && tok > 1e-9; a--) for (k = 0; k < 2 && tok > 1e-9; k++) {
          var j = idx(a, k, c), n3 = Math.min(vq[j], tok); vq[j] -= n3; sendV[j] += n3; tok -= n3; send += n3;
        }
      }
      // the ERP accepts what its connection pool can hold; the rest wait 20 s for a connection and fail
      var bg = (CLERK + OTHER) * DT, arr = send + bg, space = Math.max(0, POOL - Q), fa = arr > space ? space / arr : 1;
      var rej = send * (1 - fa);
      S.tos += rej; mn.tos += rej; mn.pool += rej;
      S.clerkFail += CLERK * DT * (1 - fa); mn.clerkFail += CLERK * DT * (1 - fa);
      if (!on) { infl += send; rel[s + TO_ST] = (rel[s + TO_ST] || 0) + rej; }
      for (a = 0; a <= MAXA; a++) for (k = 0; k < 2; k++) for (c = 0; c < 3; c++) retry(s, a, k, c, sendV[idx(a, k, c)] * (1 - fa), TO_ST + BACK);
      var acc = arr * fa;
      rate += (acc / DT - rate) * 0.25;
      var rho = Math.min(0.98, rate / Ce), R = Math.max(0, Q + acc - Ce * DT) / Ce * 60 + BASE / (1 - rho), pTO = Math.exp(-TO / R);
      var stalled = pTO > 0.5 || fa < 0.7;
      if (stalled) { S.stall += DT; mn.stalled += DT; }
      if (send * fa > 0) {
        var vz = new Float64Array(6), vg = new Float64Array(6), tz = 0, tgd = 0;
        for (a = 0; a <= MAXA; a++) for (k = 0; k < 2; k++) for (c = 0; c < 3; c++) {
          var n4 = sendV[idx(a, k, c)] * fa; if (!n4) continue;
          var z = n4 * pTO; vz[k * 3 + c] += z; vg[k * 3 + c] += n4 - z; tz += z; tgd += n4 - z;
          S.tos += z; mn.tos += z; retry(s, a, 1, c, z, TO_ST + BACK);       // the ERP will still post it: the retry is a duplicate
          if (!on) rel[s + TO_ST] = (rel[s + TO_ST] || 0) + z;
        }
        if (tz > 1e-9) erp.push({ src: 0, z: true, v: vz, tot: tz });
        if (tgd > 1e-9) erp.push({ src: 0, z: false, v: vg, tot: tgd });
      }
      if (bg * fa > 0) erp.push({ src: 1, z: false, v: null, tot: bg * fa });
      S.clerkFail += CLERK * DT * fa * pTO; mn.clerkFail += CLERK * DT * fa * pTO;
      Q += acc;
      mn.sent += send; mn.R = Math.max(mn.R, R);
      var pt = S.posted[0] + S.posted[1] + S.posted[2], vqt = sum(vq);
      var held = 0; for (c = 0; c < 3; c++) held += ready[idx(0, 0, c)];
      mn.held = held;
      if (S.finish === null && pt + S.deferred >= N - 0.5) S.finish = m + DT;
      S.snaps.push({
        posted: pt, p: S.posted.slice(), urgentCut: S.urgentCut, tos: S.tos, retries: S.retries, stall: S.stall, clerkFail: S.clerkFail,
        unclear: S.unclear, dup: S.dup, deferred: S.deferred, waiting: Math.max(0, N - pt - S.deferred), vq: vqt,
        vqc: [0, 1, 2].map(function (cc) { var x = 0; for (var aa = 0; aa <= MAXA; aa++) for (var kk = 0; kk < 2; kk++) x += vq[idx(aa, kk, cc)]; return x; }),
        held: held, Q: Q, R: R, Ce: Ce, sub: sub / DT, rel: send / DT, stalled: stalled, pTO: pTO, fa: fa
      });
    }
    return S;
  }

  /* ---------- page state ---------- */
  var st = { mode: "off", agents: 24, pct: 75, t: 0, done: false, started: false };
  var el = function (s) { return root.querySelector(s); };
  var canvas = el("canvas"), G = null, C = M.colors();
  var cnt = { posted: el("[data-c=posted]"), wait: el("[data-c=wait]"), tos: el("[data-c=tos]"), retries: el("[data-c=retries]"), stall: el("[data-c=stall]"), clerk: el("[data-c=clerk]") };
  var playBtn = el("[data-act=play]");
  var SPAN = 24, HOLD = 1.2, SIM = null, LOG = [];
  var CITIES = ["Hamburg", "Antwerp", "Toronto", "Singapore", "Austin", "Nairobi", "São Paulo", "Sydney", "Lyon", "Osaka", "Chennai", "Warsaw", "Dublin", "Mexico City", "Gdańsk", "Cape Town"];
  var GOODS = ["packaging", "cold storage", "freight", "dairy", "cleaning supplies", "pallets", "fuel", "coffee", "spare parts", "canned goods", "labels", "fruit"];

  function compute() {
    SIM = simulate(st);
    st.end = SPAN + HOLD;
    // a seeded sample of what the posting log would show, a few lines a minute, drawn from that minute's flows
    var r = M.rng(1515 + st.agents * 7 + (st.mode === "on" ? 1000 + st.pct : 0)), inv = 204100;
    LOG = [];
    SIM.mins.forEach(function (x) {
      var kinds = [
        ["posted", Math.max(0, x.posted - x.unclear)], ["tos", x.tos - x.pool], ["pool", x.pool], ["unclear", x.unclear], ["dup", x.dup],
        ["deferred", x.deferred], ["held", st.mode === "on" && x.held > 0 ? Math.min(x.held, 200) : 0], ["clerk", x.clerkFail * 4]
      ].filter(function (q) { return q[1] > 0.5; });
      if (!kinds.length) return;
      for (var j = 0; j < 2; j++) {
        var kind = r.weighted(kinds), c = kind === "deferred" ? 2 : (r() < 0.14 || (st.mode === "on" && x.urgent > x.posted * 0.5) ? 0 : 1);
        inv += 1 + Math.floor(r() * 40);
        LOG.push({ m: x.m + (j + r()) / 2, kind: kind, c: c, inv: "INV-" + inv, city: r.pick(CITIES), what: r.pick(GOODS), retry: 1 + Math.floor(r() * 3), ra: Math.max(5, Math.round((x.held ? 40 : 10) + r() * 30)) });
      }
    });
  }
  function minute(t) { return Math.max(0, Math.min(WIN, t / SPAN * WIN)); }
  function snap(t) { var s = Math.min(STEPS - 1, Math.max(0, Math.floor(minute(t) / DT))); return SIM.snaps[s]; }
  function clock(m) { var tm = 16 * 60 + Math.round(m), hh = Math.floor(tm / 60), mm = tm % 60; return (hh > 12 ? hh - 12 : hh) + ":" + (mm < 10 ? "0" : "") + mm + " PM"; }
  function clockS(m) { return clock(m).replace(" PM", ""); }

  /* ---------- layout & drawing ---------- */
  function layout() {
    var w = canvas.parentNode.clientWidth, nar = w < 640;
    G = M.fit(canvas, nar ? 812 : 590);
    var W = G.w, L = {};
    if (!nar) {
      L.ag = { x: 20, y: 70, w: 172, h: 150 };
      L.va = { x: 302, y: 58, w: 320, h: 174 };
      L.erp = { x: 712, y: 58, w: W - 732, h: 150 };
      L.team = { x: 712, y: 220, w: W - 732, h: 42 };
      L.ch = { x0: 78, x1: W - 24, y0: 344, y1: 520 };
      L.retryY = 286;
    } else {
      L.ag = { x: 10, y: 74, w: W - 20, h: 74 };
      L.va = { x: 10, y: 178, w: W - 20, h: 190 };
      L.erp = { x: 10, y: 398, w: W - 20, h: 124 };
      L.team = { x: 10, y: 530, w: W - 20, h: 40 };
      L.ch = { x0: 50, x1: W - 14, y0: 614, y1: 734 };
    }
    G.L = L; G.nar = nar;
  }
  function text(ctx, s, x, y, size, color, weight, align, font) { ctx.font = (weight || 600) + " " + size + "px " + (font || C.sans); ctx.fillStyle = color; ctx.textAlign = align || "center"; ctx.textBaseline = "middle"; ctx.fillText(s, x, y); }
  function boxp(ctx, b, fill, stroke, lw, dash) { ctx.save(); if (dash) ctx.setLineDash(dash); M.roundRect(ctx, b.x, b.y, b.w, b.h, 12); if (fill) { ctx.fillStyle = fill; ctx.fill(); } ctx.strokeStyle = stroke; ctx.lineWidth = lw || 1.6; ctx.stroke(); ctx.restore(); }
  function bar(ctx, x, y, w, h, f, col, bg) { ctx.fillStyle = bg || C.sheet2; M.roundRect(ctx, x, y, w, h, h / 2); ctx.fill(); if (f > 0) { ctx.fillStyle = col; M.roundRect(ctx, x, y, Math.max(h, w * Math.min(1, f)), h, h / 2); ctx.fill(); } }
  function hashf(a, b) { var x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return x - Math.floor(x); }

  function draw() {
    if (!G) layout();
    var ctx = G.ctx, W = G.w, H = G.h, L = G.L, nar = G.nar, on = st.mode === "on", t = st.started ? st.t : 0, m = minute(t), S = snap(t);
    if (!st.started) S = { posted: 0, p: [0, 0, 0], urgentCut: 0, tos: 0, retries: 0, stall: 0, clerkFail: 0, unclear: 0, dup: 0, deferred: 0, waiting: N, vq: 0, vqc: [0, 0, 0], held: N, Q: 0, R: BASE, Ce: CAP, sub: 0, rel: 0, stalled: false, pTO: 0, fa: 1 };
    ctx.clearRect(0, 0, W, H);
    var col = on ? C.teal : C.red;
    var head = on ? "Pressure Valve: a bounded queue and a rate limit at " + st.pct + "% of the ERP" : "No valve: " + st.agents + " agents post straight into the ERP";
    if (!nar) { text(ctx, head, 20, 26, 16.5, col, 650, "left"); if (st.started) text(ctx, clock(m), W - 22, 26, 16, C.ink, 600, "right", C.mono); }
    else { text(ctx, on ? "Pressure Valve at " + st.pct + "%" : "No valve", W / 2, 18, 15.5, col, 700); text(ctx, on ? "bounded queue, rate limit, priority lane" : st.agents + " agents post straight in", W / 2, 40, 13.5, col, 600); if (st.started) text(ctx, clock(m), W / 2, 60, 15, C.ink, 600, "center", C.mono); }

    // agents
    var ag = L.ag, sending = on ? S.sub : S.rel;
    boxp(ctx, ag, C.amberSoft, C.amber, 1.8);
    if (!nar) {
      text(ctx, st.agents + " AI agents", ag.x + ag.w / 2, ag.y + 28, 19, C.amberInk, 700);
      text(ctx, "read and code invoices", ag.x + ag.w / 2, ag.y + 52, 13.5, C.ink2, 550);
      text(ctx, "sending " + M.int(st.started ? sending : 0) + "/min", ag.x + ag.w / 2, ag.y + 84, 15, C.ink, 650, "center", C.mono);
      text(ctx, (on && st.started && S.held > 0.5 && S.vq > QMAX * 0.95 ? "waiting: " : "to do: ") + M.int(S.held), ag.x + ag.w / 2, ag.y + 108, 14, on && S.vq > QMAX * 0.95 ? C.teal : C.ink2, 600, "center", C.mono);
      if (S.deferred > 0.5) text(ctx, "deferred: " + M.int(S.deferred), ag.x + ag.w / 2, ag.y + 130, 13.5, C.teal, 600, "center", C.mono);
    } else {
      text(ctx, st.agents + " AI agents", ag.x + 14, ag.y + 22, 16, C.amberInk, 700, "left");
      text(ctx, "sending " + M.int(st.started ? sending : 0) + "/min", ag.x + ag.w - 14, ag.y + 22, 13.5, C.ink, 650, "right", C.mono);
      text(ctx, "to do: " + M.int(S.held) + (S.deferred > 0.5 ? " · deferred: " + M.int(S.deferred) : ""), ag.x + 14, ag.y + 52, 13.5, S.deferred > 0.5 ? C.teal : C.ink2, 600, "left", C.mono);
    }

    // valve (or its absence)
    var va = L.va;
    if (on) {
      boxp(ctx, va, C.tealSoft, C.teal, 2);
      var full = S.vq / QMAX, ra = S.vq > 0.5 ? Math.round(S.vq / (st.pct / 100 * CAP) * 60) : 0;
      text(ctx, "Valve (code)", va.x + 16, va.y + 22, nar ? 15.5 : 17, C.teal, 700, "left");
      text(ctx, "limit " + M.int(st.pct / 100 * CAP) + "/min", va.x + va.w - 16, va.y + 22, nar ? 13.5 : 14.5, C.teal, 650, "right", C.mono);
      text(ctx, "Queue " + M.int(S.vq) + " / " + M.int(QMAX), va.x + 16, va.y + 50, 14, C.ink, 600, "left", C.mono);
      bar(ctx, va.x + 16, va.y + 62, va.w - 32, 12, full, full > 0.9 ? C.amber : C.teal, C.sheet);
      var ly = va.y + 92;
      for (var c = 0; c < 3; c++) {
        var y = ly + c * 22, nm = nar ? LANES[c].short : LANES[c].short + (c === 2 ? " (low)" : "");
        text(ctx, nm, va.x + 16, y, 13.5, C.ink2, 600, "left");
        text(ctx, c === 2 && S.deferred > 0.5 && S.vqc[2] < 0.5 ? "to 7 PM" : M.int(S.vqc[c]), va.x + va.w - 16, y, 13.5, c === 2 && S.deferred > 0.5 ? C.teal : C.ink, 600, "right", C.mono);
        bar(ctx, va.x + (nar ? 110 : 150), y - 4, va.w - (nar ? 110 : 150) - 80, 8, S.vqc[c] / QMAX, c === 0 ? C.amber : (c === 1 ? C.gray : C.faint), C.sheet);
      }
      text(ctx, "Retry-After " + (ra >= 60 ? Math.round(ra / 60) + " min" : ra + " s"), va.x + 16, va.y + va.h - 14, 13.5, C.teal, 650, "left", C.mono);
      // signal back to agents
      if (!nar) {
        ctx.save(); ctx.setLineDash([5, 4]); M.arrow(ctx, va.x - 4, ag.y + 34, ag.x + ag.w + 6, ag.y + 34, C.teal, 1.8); ctx.restore();
        text(ctx, "queue depth,", (ag.x + ag.w + va.x) / 2, ag.y + 2, 12.5, C.teal, 600);
        text(ctx, "Retry-After", (ag.x + ag.w + va.x) / 2, ag.y + 17, 12.5, C.teal, 600);
        M.arrow(ctx, ag.x + ag.w + 4, ag.y + 92, va.x - 6, ag.y + 92, C.amber, 2.2);
      } else {
        ctx.save(); ctx.setLineDash([5, 4]); M.arrow(ctx, W - 40, va.y - 4, W - 40, ag.y + ag.h + 4, C.teal, 1.8); ctx.restore();
        text(ctx, "Retry-After", W - 48, (ag.y + ag.h + va.y) / 2, 12.5, C.teal, 600, "right");
        M.arrow(ctx, 40, ag.y + ag.h + 4, 40, va.y - 4, C.amber, 2.2);
      }
    } else {
      boxp(ctx, va, null, C.rule2, 1.2, [6, 5]);
      text(ctx, "No valve", va.x + va.w / 2, va.y + 40, nar ? 15 : 17, C.red, 700);
      text(ctx, "agents post as fast as they read", va.x + va.w / 2, va.y + 64, 13.5, C.ink2, 550);
      if (!nar) M.arrow(ctx, ag.x + ag.w + 4, ag.y + 92, va.x - 6, ag.y + 92, C.amber, 2.2);
      else M.arrow(ctx, 40, ag.y + ag.h + 4, 40, va.y - 4, C.amber, 2.2);
    }
    // into the ERP
    var e = L.erp, bad = st.started && S.stalled, slow = st.started && S.R > TO * 0.5;
    if (!nar) M.arrow(ctx, va.x + va.w + 4, ag.y + 92, e.x - 6, ag.y + 92, on ? C.teal : C.amber, 2.2);
    else M.arrow(ctx, 40, va.y + va.h + 4, 40, e.y - 4, on ? C.teal : C.amber, 2.2);
    if (!nar) text(ctx, M.int(st.started ? S.rel : 0) + "/min", (va.x + va.w + e.x) / 2, ag.y + 76, 13.5, C.ink2, 600, "center", C.mono);
    else text(ctx, M.int(st.started ? S.rel : 0) + "/min into the ERP", 54, (va.y + va.h + e.y) / 2, 13, C.ink2, 600, "left", C.mono);

    // the ERP
    boxp(ctx, e, bad ? C.redSoft : C.graySoft, bad ? C.red : C.gray, bad ? 2.6 : 1.8);
    text(ctx, nar ? "ERP posting service" : "ERP posting service, 15 years old", e.x + 16, e.y + 22, nar ? 15 : 16.5, C.grayInk, 700, "left");
    text(ctx, bad ? "STALLED" : (slow ? "slowing" : "healthy"), e.x + e.w - 16, e.y + 22, 14.5, bad ? C.red : (slow ? C.amberInk : C.green), 700, "right");
    var pool = Math.min(1, S.Q / POOL), rs = S.R;
    text(ctx, "Connections " + M.int(Math.min(POOL, S.Q)) + " / " + POOL, e.x + 16, e.y + 50, 13.5, C.ink, 600, "left", C.mono);
    bar(ctx, e.x + 16, e.y + 62, e.w - 32, 12, pool, pool > 0.9 ? C.red : C.gray, C.sheet);
    var rtxt = rs >= 100 ? Math.round(rs) + " s" : rs.toFixed(1) + " s";
    if (!nar) {
      text(ctx, "Response time", e.x + 16, e.y + 98, 13.5, C.ink2, 600, "left");
      text(ctx, rtxt, e.x + 16, e.y + 124, 24, rs > TO ? C.red : C.ink, 650, "left", C.mono);
      text(ctx, "Capacity now", e.x + e.w - 16, e.y + 98, 13.5, C.ink2, 600, "right");
      text(ctx, M.int(S.Ce) + " of " + CAP + "/min", e.x + e.w - 16, e.y + 124, 18, S.Ce < CAP * 0.8 ? C.red : C.ink, 650, "right", C.mono);
      text(ctx, "timeout " + TO + " s", e.x + 16 + 110, e.y + 126, 12.5, C.faint, 500, "left");
    } else {
      text(ctx, "Response " + rtxt, e.x + 16, e.y + 96, 14.5, rs > TO ? C.red : C.ink, 650, "left", C.mono);
      text(ctx, M.int(S.Ce) + "/" + CAP + " per min", e.x + e.w - 16, e.y + 96, 13.5, S.Ce < CAP * 0.8 ? C.red : C.ink, 650, "right", C.mono);
    }
    // the finance team keying by hand
    var tm = L.team, blocked = st.started && (S.pTO > 0.3 || S.fa < 0.9);
    boxp(ctx, tm, blocked ? C.redSoft : C.sheet, blocked ? C.red : C.rule2, 1.4);
    text(ctx, nar ? "12 people keying by hand" : "Finance team: 12 people keying by hand", tm.x + 16, tm.y + tm.h / 2, 13.5, C.ink, 600, "left");
    text(ctx, blocked ? "blocked" : "working", tm.x + tm.w - 16, tm.y + tm.h / 2, 13.5, blocked ? C.red : C.green, 700, "right");

    // retry path
    var rp;
    if (!nar) { rp = [[e.x - 4, e.y + e.h - 24], [e.x - 30, e.y + e.h - 24], [e.x - 30, L.retryY], [ag.x + ag.w / 2, L.retryY], [ag.x + ag.w / 2, ag.y + ag.h + 4]]; }
    else { rp = [[W - 18, e.y + 10], [W - 6, e.y + 10], [W - 6, ag.y + ag.h - 10], [W - 18, ag.y + ag.h - 10]]; }
    var rmin = 0; if (st.started) { var mi = Math.min(SIM.mins.length - 1, Math.floor(m)); rmin = SIM.mins[mi].retries; }
    ctx.save(); ctx.globalAlpha = rmin > 1 ? 0.9 : 0.3; ctx.setLineDash([6, 5]); ctx.strokeStyle = C.red; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(rp[0][0], rp[0][1]); for (var q = 1; q < rp.length; q++) ctx.lineTo(rp[q][0], rp[q][1]); ctx.stroke(); ctx.restore();
    if (!nar) text(ctx, "timeouts become retries" + (st.started ? ": " + M.int(rmin) + " this minute" : ""), (ag.x + ag.w / 2 + e.x - 30) / 2, L.retryY - 12, 13.5, rmin > 1 ? C.red : C.faint, 600);

    // moving dots: a few per minute, more when more is flowing
    if (st.started) {
      var TR = 3.2;
      for (var mm = Math.max(0, Math.floor(m - TR) - 1); mm <= Math.floor(m) && mm < SIM.mins.length; mm++) {
        var mr = SIM.mins[mm], rate1 = on ? (SIM.snaps[Math.min(STEPS - 1, mm * 12 + 6)].sub) : mr.sent, rate2 = mr.sent;
        dotsOn(ctx, mm, rate1, m, TR, on ? pathA(L, nar) : pathD(L, nar), mr.tos / Math.max(1, mr.sent), on ? 0.05 : 1);
        if (on) dotsOn(ctx, mm + 0.37, rate2, m, TR * 0.8, pathB(L, nar), mr.tos / Math.max(1, mr.sent), 1);
        if (mr.retries > 1) dotsOn(ctx, mm + 0.61, mr.retries, m, TR * 1.3, rp, 1, 1, true);
      }
    }

    // the chart: offered vs posted per minute, ERP capacity, cut-off, stalls
    var ch = L.ch, YM = 700, xm = function (v) { return ch.x0 + (ch.x1 - ch.x0) * v / WIN; }, ym = function (v) { return ch.y1 - (ch.y1 - ch.y0) * Math.min(YM, v) / YM; };
    text(ctx, nar ? "ERP, per minute" : "Into the ERP and posted, per minute", ch.x0, ch.y0 - 22, 14, C.ink, 650, "left");
    ctx.fillStyle = C.sheet2; ctx.fillRect(ch.x0, ch.y0, ch.x1 - ch.x0, ch.y1 - ch.y0);
    var upto = st.started ? Math.min(SIM.mins.length, Math.floor(m) + 1) : 0;
    for (var k = 0; k < upto; k++) if (SIM.mins[k].stalled > 0.4) { ctx.fillStyle = C.redSoft; ctx.fillRect(xm(k), ch.y0, xm(k + 1) - xm(k) + 0.5, ch.y1 - ch.y0); }
    [0, 200, 400, 600].forEach(function (v) { ctx.strokeStyle = C.rule; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(ch.x0, ym(v)); ctx.lineTo(ch.x1, ym(v)); ctx.stroke(); text(ctx, String(v), ch.x0 - 8, ym(v), 12.5, C.ink2, 500, "right", C.mono); });
    ctx.save(); ctx.setLineDash([7, 5]); ctx.strokeStyle = C.ink2; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(ch.x0, ym(CAP)); ctx.lineTo(ch.x1, ym(CAP)); ctx.stroke(); ctx.restore();
    text(ctx, "ERP capacity " + CAP + "/min", ch.x1 - 6, ym(CAP) - 11, 12.5, C.ink2, 600, "right");
    ctx.strokeStyle = C.amberInk; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(xm(CUT), ch.y0); ctx.lineTo(xm(CUT), ch.y1); ctx.stroke();
    text(ctx, nar ? "5 PM cut-off" : "5:00 PM payment-run cut-off", xm(CUT) + 6, ch.y0 + 12, 12.5, C.amberInk, 650, "left");
    if (upto > 0) {
      ctx.beginPath(); ctx.moveTo(xm(0), ym(0));
      for (k = 0; k < upto; k++) { var pv = SIM.mins[k].posted; ctx.lineTo(xm(k), ym(pv)); ctx.lineTo(xm(k + 1), ym(pv)); }
      ctx.lineTo(xm(upto), ym(0)); ctx.closePath(); ctx.fillStyle = on ? C.teal : C.gray; ctx.globalAlpha = 0.55; ctx.fill(); ctx.globalAlpha = 1;
      ctx.beginPath();
      for (k = 0; k < upto; k++) { var ov = SIM.mins[k].sent + (CLERK + OTHER); if (k === 0) ctx.moveTo(xm(k), ym(ov)); else ctx.lineTo(xm(k), ym(ov)); ctx.lineTo(xm(k + 1), ym(ov)); }
      ctx.strokeStyle = C.red; ctx.lineWidth = 2.2; ctx.stroke();
      ctx.strokeStyle = C.ink; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(xm(m), ch.y0 - 4); ctx.lineTo(xm(m), ch.y1 + 4); ctx.stroke();
    }
    [0, 30, 60, 90, 120].forEach(function (v) { if (nar && (v === 30 || v === 90)) return; text(ctx, clockS(v), xm(v), ch.y1 + 16, 12.5, C.ink2, 500, v === 0 ? "left" : (v === 120 ? "right" : "center"), C.mono); });
    if (!st.started) {
      var bx = W / 2, bw2 = nar ? W - 30 : 600, bh = nar ? 62 : 48, by = nar ? 300 : 186;
      ctx.fillStyle = C.sheet; ctx.globalAlpha = 0.96; M.roundRect(ctx, bx - bw2 / 2, by - bh / 2, bw2, bh, 10); ctx.fill(); ctx.globalAlpha = 1; ctx.strokeStyle = C.rule2; ctx.lineWidth = 1; ctx.stroke();
      if (nar) { text(ctx, "Press Play: 12,000 invoices", bx, by - 12, 14.5, C.ink, 600); text(ctx, "released at 4:00 PM", bx, by + 12, 14.5, C.ink, 600); }
      else text(ctx, "Press Play: 12,000 invoices released to the agents at 4:00 PM", bx, by, 16, C.ink, 600);
    }
    // legend
    var lg = H - (nar ? 40 : 22), x0 = nar ? 14 : 20, items = [[C.red, "into the ERP", "line"], [on ? C.teal : C.gray, "posted", "box"], [C.redSoft, "ERP stalled", "box"], [C.red, "timeout, retry", "dot"]];
    items.forEach(function (it, i) {
      if (nar && i === 2) { x0 = 14; lg += 22; }
      if (it[2] === "line") { ctx.strokeStyle = it[0]; ctx.lineWidth = 2.4; ctx.beginPath(); ctx.moveTo(x0, lg); ctx.lineTo(x0 + 14, lg); ctx.stroke(); }
      else if (it[2] === "box") { ctx.fillStyle = it[0]; ctx.fillRect(x0, lg - 6, 14, 12); }
      else { ctx.beginPath(); ctx.arc(x0 + 7, lg, 5, 0, Math.PI * 2); ctx.fillStyle = it[0]; ctx.fill(); }
      text(ctx, it[1], x0 + 21, lg, 13.5, C.ink2, 500, "left"); ctx.font = "500 13.5px " + C.sans; x0 += 21 + ctx.measureText(it[1]).width + 20;
    });

    // counters
    cnt.posted.textContent = M.int(S.posted); cnt.wait.textContent = M.int(S.waiting); cnt.tos.textContent = M.int(S.tos);
    cnt.retries.textContent = M.int(S.retries); cnt.stall.textContent = M.int(S.stall); cnt.clerk.textContent = M.int(S.clerkFail);
    panels(t, m, S);
  }
  function pathD(L, nar) { return nar ? [[40, L.ag.y + L.ag.h], [40, L.erp.y - 2]] : [[L.ag.x + L.ag.w, L.ag.y + 92], [L.erp.x - 2, L.ag.y + 92]]; }
  function pathA(L, nar) { return nar ? [[40, L.ag.y + L.ag.h], [40, L.va.y - 2]] : [[L.ag.x + L.ag.w, L.ag.y + 92], [L.va.x - 2, L.ag.y + 92]]; }
  function pathB(L, nar) { return nar ? [[40, L.va.y + L.va.h + 2], [40, L.erp.y - 2]] : [[L.va.x + L.va.w + 2, L.ag.y + 92], [L.erp.x - 2, L.ag.y + 92]]; }
  function dotsOn(ctx, m0, rate, m, TR, pts, badShare, scale, retry) {
    var k = Math.max(0, Math.min(7, Math.round(Math.sqrt(Math.max(0, rate)) / 4 * (scale || 1))));
    for (var j = 0; j < k; j++) {
      var s0 = m0 + j / k, u = (m - s0) / TR;
      if (u < 0 || u > 1) continue;
      var p = M.along(pts, u), red = retry || hashf(m0, j) < badShare;
      ctx.beginPath(); ctx.arc(p[0], p[1], 4.2, 0, Math.PI * 2); ctx.fillStyle = red ? C.red : C.ink2; ctx.fill();
    }
  }

  /* ---------- panels ---------- */
  var laneBody = document.querySelector("#pv-lanes tbody"), logBody = document.querySelector("#pv-log tbody"), story = document.getElementById("pv-story"), lastKey = "";
  function logLine(x) {
    var who = x.inv + " · " + (x.c === 0 ? "payment due today, " : (x.c === 2 ? "archive re-coding, " : "")) + x.what + ", " + x.city, res, cls = "ok";
    switch (x.kind) {
      case "posted": res = "Posted"; break;
      case "tos": res = "Timed out after 20 s; retry " + x.retry + " of 3"; cls = "bad"; break;
      case "pool": res = "No free connection; failed after 20 s, retrying"; cls = "bad"; break;
      case "unclear": res = "Agent saw a timeout, but the ERP posted it anyway"; cls = "bad"; break;
      case "dup": res = "Retry refused by the ERP: invoice already posted"; cls = "bad"; break;
      case "deferred": res = "Valve: queue over half full, Retry-After 7:00 PM"; cls = "ref"; break;
      case "held": res = "Valve: queue full, agent waits (Retry-After " + x.ra + " s)"; cls = "ref"; break;
      case "clerk": who = "Finance team, manual posting"; res = "Screen froze; posting timed out"; cls = "bad"; break;
    }
    return "<tr class='" + cls + "'><td class=k>" + clock(x.m).replace(" ", "&nbsp;") + "</td><td>" + who + "</td><td>" + res + "</td></tr>";
  }
  function panels(t, m, S) {
    var key = st.mode + "|" + Math.floor(t * 4) + "|" + (st.started ? 1 : 0);
    if (key === lastKey) return; lastKey = key;
    var on = st.mode === "on";
    laneBody.innerHTML = LANES.map(function (ln, c) {
      var posted = S.p[c], wait = Math.max(0, NC[c] - posted - (c === 2 ? S.deferred : 0)), note;
      if (c === 0) note = st.started ? (m >= CUT || st.done ? (NC[0] - S.urgentCut > 0.5 ? "<span class='bad'>" + M.int(NC[0] - S.urgentCut) + " missed the 5 PM run</span>" : "<span class='good'>all in the 5 PM run</span>") : M.int(S.urgentCut) + " in time so far") : "due by 5:00 PM";
      else if (c === 2) note = S.deferred > 0.5 ? "<span class='guard'>" + M.int(S.deferred) + " deferred to 7 PM</span>" : (on ? "low priority" : "no priority");
      else note = on ? "normal lane" : "no priority";
      return "<tr><td>" + ln.name + "</td><td class=n>" + M.int(NC[c]) + "</td><td class=n>" + M.int(posted) + "</td><td class='n hide-sm'>" + M.int(wait) + "</td><td>" + note + "</td></tr>";
    }).join("");
    var fin = LOG.filter(function (x) { return st.started && x.m <= m; }).slice(-7).reverse();
    logBody.innerHTML = fin.length ? fin.map(logLine).join("") : '<tr class="empty"><td colspan="3" class="note">' + (st.started ? "The first postings are going in." : "The log fills as the afternoon runs.") + "</td></tr>";
    if (!st.started) { story.innerHTML = '<p class="note">At 4:00 PM the scanning backlog lands: 12,000 invoices, 1,500 of them supplier payments that must be in the 5:00 PM payment run. The ERP posts about ' + CAP + " a minute at best. Nothing else changes between runs.</p>"; return; }
    var h = "<div class='title'>So far: " + M.int(S.posted) + " posted, " + M.int(S.waiting) + " waiting</div>";
    if (!on) {
      if (S.stall > 0.5) h += "<div class='verdict bad'>The ERP has been stalled for " + M.int(S.stall) + " minutes. Requests wait for a connection, time out after 20 seconds, and come back as retries. " + M.int(S.unclear) + " invoices were posted after the agent had already given up on them, so every retry of those is a duplicate the ERP has to refuse. The finance team can't post either: " + M.int(S.clerkFail) + " manual postings failed.</div>";
      else h += "<p>" + (S.tos > 0.5 ? M.int(S.tos) + " timeouts so far. " : "") + "The ERP is keeping up. " + (st.agents <= 5 ? "With this few agents, it would without a valve too." : "") + "</p>";
    } else {
      var cliff = S.stall > 0.5;
      h += "<div class='verdict " + (cliff ? "bad" : "good") + "'>" + (cliff ? "The limit is above what the ERP can take once the finance team's own work is counted. The valve passes the overload straight through: " + M.int(S.stall) + " stalled minutes. A valve only helps if its limit sits under the real capacity." : "The ERP stays responsive: response time " + S.R.toFixed(1) + " seconds, " + M.int(S.tos) + " timeouts. Payments due today go first. Agents read the queue depth and wait instead of hammering the ERP.") + "</div>";
      if (!cliff && (S.deferred > 0.5 || S.waiting > 0.5)) h += "<div class='verdict flag'>The cost: " + (S.waiting > 0.5 ? M.int(S.waiting) + " invoices are still waiting their turn. " : "") + (S.deferred > 0.5 ? M.int(S.deferred) + " archive re-coding jobs were told to come back at 7:00 PM." : "") + "</div>";
    }
    story.innerHTML = h;
  }

  /* ---------- loop, runs, controls ---------- */
  var lp = M.loop(function (dt) { st.t += dt; if (st.t >= st.end) { st.t = st.end; finish(); draw(); return false; } draw(); });
  function setPlay(s) { playBtn.textContent = s; }
  var runs = [], runsBody = document.querySelector("#pv-runs tbody");
  function finish() {
    if (st.done) return; st.done = true; setPlay("Replay");
    var S = SIM.snaps[STEPS - 1];
    runs.unshift({ mode: st.mode, agents: st.agents, pct: st.pct, S: S, finish: SIM.finish });
    runs = runs.slice(0, 6);
    runsBody.innerHTML = runs.map(function (r) {
      var md = r.mode === "on" ? '<span class="good">valve</span> at ' + r.pct + "%" : '<span class="bad">no valve</span>';
      var miss = NC[0] - r.S.urgentCut, done = r.finish !== null ? clock(r.finish) : "<span class='bad'>" + M.int(r.S.waiting) + " left at 6 PM</span>";
      return "<tr><td>" + md + "</td><td class=n>" + r.agents + "</td><td class=n>" + (miss > 0.5 ? "<span class='bad'>" + M.int(miss) + "</span>" : "0") + "</td><td class='n hide-sm'>" + M.int(r.S.tos) + "</td><td class=n>" + M.int(r.S.stall) + "</td><td class='n hide-sm'>" + M.int(r.S.clerkFail) + "</td><td class=n>" + M.int(r.S.deferred) + "</td><td>" + done + "</td></tr>";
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

  var pctIn = el("[data-ctl=pct]");
  function syncOn() { var off = st.mode !== "on"; pctIn.disabled = off; pctIn.closest(".ctl").classList.toggle("dim", off); }
  M.bindSeg(el("[data-ctl=mode]"), function (v) { st.mode = v; syncOn(); reset(false); });
  M.bindRange(el("[data-ctl=agents]"), el("[data-out=agents]"), function (v) { return v + " · " + M.int(v * PER_AGENT) + "/min"; }, function (v) { st.agents = v; reset(false); });
  M.bindRange(pctIn, el("[data-out=pct]"), function (v) { return v + "% · " + M.int(v / 100 * CAP) + "/min"; }, function (v) { st.pct = v; reset(false); });
  window.addEventListener("resize", function () { var w = canvas.parentNode.clientWidth; if (G && Math.abs(w - G.w) > 2) { layout(); draw(); } });
  window.addEventListener("motifs:theme", function () { C = M.colors(); lastKey = ""; draw(); });

  syncOn(); compute(); layout();
  if (M.reduced) { st.t = st.end; st.started = true; finish(); setPlay("Run again"); }
  draw();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { draw(); });
  window.__pv = {
    st: st,
    seek: function (t) { lp.pause(); st.started = true; st.t = Math.min(t, st.end); if (st.t >= st.end) finish(); lastKey = ""; draw(); },
    set: function (sel, v) { var e = el(sel); if (e.tagName === "INPUT") { e.value = v; e.dispatchEvent(new Event("input")); } else el(sel + ' [data-v="' + v + '"]').click(); },
    stats: function () {
      var S = SIM.snaps[STEPS - 1];
      return { posted: Math.round(S.posted), waiting: Math.round(S.waiting), timeouts: Math.round(S.tos), retries: Math.round(S.retries), stall: Math.round(S.stall), clerkFail: Math.round(S.clerkFail),
        unclear: Math.round(S.unclear), dup: Math.round(S.dup), deferred: Math.round(S.deferred), urgentMissed: Math.round(NC[0] - S.urgentCut), finish: SIM.finish === null ? null : clock(SIM.finish), lastMonthEnd: SIM.lastMonthEnd === null ? null : clock(SIM.lastMonthEnd) };
    },
    model: simulate
  };
})();
