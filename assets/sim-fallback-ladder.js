/* M14 · Fallback Ladder · simulation
   A customer-service agent for an online retailer through a busy 90 minutes, 9:00 to 10:30 AM: order status,
   policy questions, address changes and refunds. At 9:10 the primary model provider goes down.
   Off, two ways: no ladder (requests time out and fail), or a silent switch to a weaker model that keeps every
   right, including refunds, and labels nothing. On: a ladder declared in advance. Retry, then a second provider
   (limited capacity, no refunds over $100), then a self-hosted small model (read-only, small capacity), then a rule or template
   in code (read-only), then a queue for a person. A breaker stops calling the dead provider after two minutes.
   Every answer carries the rung that produced it. An undrilled ladder shows rot: the second provider's answers
   fail the format check a third of the time. Seeded; every number is illustrative. */
(function () {
  "use strict";
  var M = window.Motifs, root = document.getElementById("sim-fl");
  if (!M || !root) return;

  var SEED = 3309, N = 1200, WIN = 90, OUT0 = 10, BREAK = 2, TRANS = 0.02, CAPB = 12, CAPS = 5, ROT = 0.35, TPL = 0.7, PEOPLE = 4, HANDLE = 3;
  var WEAK = { address: 0.10, refundS: 0.15, refundL: 0.20 };   // write error rates of the weaker model in the silent switch
  var CLS = [
    { id: "status", name: "Where's my order?", w: 40, write: false, done: "status read from the order system" },
    { id: "faq", name: "Returns question", w: 20, write: false, done: "answered from the returns policy" },
    { id: "address", name: "Change delivery address", w: 15, write: true, done: "address changed" },
    { id: "refundS", name: "Refund under $100", w: 15, write: true, done: "refund issued" },
    { id: "refundL", name: "Refund over $100", w: 10, write: true, done: "refund issued" }
  ];
  var RUNGS = [
    { name: "Provider A, primary model", short: "Provider A", may: "reads and writes", kind: "ai" },
    { name: "Retry A once, with backoff", short: "Retry A", may: "reads and writes", kind: "ai" },
    { name: "Provider B, second provider", short: "Provider B", may: "writes up to $100", kind: "ai" },
    { name: "Self-hosted small model", short: "Self-hosted", may: "read-only", kind: "ai" },
    { name: "Rule or template, in code", short: "Template", may: "status and top answers", kind: "code" },
    { name: "Queue for a person", short: "Person", may: "everything, in turn", kind: "person" }
  ];
  var CITIES = ["London", "Austin", "Singapore", "Berlin", "Nairobi", "Toronto", "Sydney", "São Paulo", "Lisbon", "Osaka", "Mexico City", "Dublin", "Seoul", "Chennai", "Warsaw", "Cape Town"];
  var MODES = { fail: "No ladder", silent: "Silent switch", on: "Fallback Ladder" };

  var CDF = (function () {
    var c = [0], s = 0;
    for (var m = 0; m < WIN; m++) { var f = 0.7 + 1.1 * Math.exp(-Math.pow((m - 32) / 22, 2)); s += f; c.push(s); }
    return c.map(function (v) { return v / s; });
  })();
  function inv(u) { var lo = 0, hi = WIN; while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (CDF[mid] < u) lo = mid; else hi = mid; } var a = CDF[lo], b = CDF[hi]; return lo + (b > a ? (u - a) / (b - a) : 0); }

  var BASE = (function () {
    var r = M.rng(SEED), pairs = CLS.map(function (c, i) { return [i, c.w]; }), out = [];
    for (var i = 0; i < N; i++) {
      var c = CLS[r.weighted(pairs)];
      var amt = c.id === "refundS" ? Math.round(r.logn(12, 99)) : (c.id === "refundL" ? Math.round(r.logn(101, 900)) : 0);
      out.push({ c: c, amt: amt, uT: r(), uTr: r(), uFmt: r(), uTpl: r(), uW: r(), city: r.pick(CITIES), jit: r() * 2 - 1 });
    }
    out.forEach(function (o) { o.arr = inv(o.uT); });
    out.sort(function (a, b) { return a.arr - b.arr; });
    return out;
  })();

  var st = { mode: "fail", len: 40, depth: 6, drill: true, t: 0, done: false, started: false };
  var el = function (s) { return root.querySelector(s); };
  var canvas = el("canvas"), G = null, C = M.colors();
  var cnt = { req: el("[data-c=req]"), full: el("[data-c=full]"), lim: el("[data-c=lim]"), person: el("[data-c=person]"), fail: el("[data-c=fail]"), wrong: el("[data-c=wrong]") };
  var playBtn = el("[data-act=play]");
  var SPAN = 22, HOLD = 1.5, T_ON = 0.32, T_TO = 0.75, T_DROP = 0.24, T_OUT = 0.45;

  /* ---------- the window, computed up front ---------- */
  var REQ = [], PQ = [];
  function down(m) { return m >= OUT0 && m < OUT0 + st.len; }
  function rungsOn() { return st.mode === "on" ? st.depth : (st.mode === "silent" ? 2 : 1); }
  function compute() {
    var bUsed = {}, sUsed = {}, D = rungsOn();
    PQ = [];
    REQ = BASE.map(function (o) {
      var m = o.arr, c = o.c, steps = [], res = null, rung = -1, wrong = false;
      var dn = down(m), trans = !dn && o.uTr < TRANS;
      // rung 0: provider A
      var broken = dn && st.mode === "on" && m >= OUT0 + BREAK;          // breaker open: skip A without waiting
      if (!dn && !trans) { steps.push({ r: 0 }); res = "full"; rung = 0; }
      else { steps.push({ r: 0, to: !broken, skip: broken }); }
      if (!res && st.mode === "silent") {
        steps.push({ r: 1 }); rung = 1;
        res = c.write ? "silent-w" : "silent-r";
        if (c.write && o.uW < WEAK[c.id]) wrong = true;
      }
      for (var k = 1; !res && k < D && st.mode === "on"; k++) {
        if (k === 1) { if (dn) { steps.push({ r: 1, skip: broken, to: !broken }); continue; } steps.push({ r: 1 }); res = "full"; rung = 1; break; }
        if (k === 2) {
          if (c.id === "refundL") { steps.push({ r: 2, no: "refunds over $100 aren't allowed on this rung" }); continue; }
          var mi = Math.floor(m); if ((bUsed[mi] || 0) >= CAPB) { steps.push({ r: 2, no: "Provider B at its standby capacity" }); continue; }
          bUsed[mi] = (bUsed[mi] || 0) + 1;
          if (!st.drill && o.uFmt < ROT) { steps.push({ r: 2, no: "answer failed the format check (never drilled)" }); continue; }
          steps.push({ r: 2 }); res = "full"; rung = 2; break;
        }
        if (k === 3) {
          if (c.write) { steps.push({ r: 3, no: "read-only rung" }); continue; }
          var si = Math.floor(m); if ((sUsed[si] || 0) >= CAPS) { steps.push({ r: 3, no: "self-hosted model at capacity" }); continue; }
          sUsed[si] = (sUsed[si] || 0) + 1; steps.push({ r: 3 }); res = "limited"; rung = 3; break;
        }
        if (k === 4) {
          if (c.id === "status" || (c.id === "faq" && o.uTpl < TPL)) { steps.push({ r: 4 }); res = "limited"; rung = 4; break; }
          steps.push({ r: 4, no: c.write ? "read-only rung" : "no template matches this question" }); continue;
        }
        if (k === 5) { steps.push({ r: 5 }); res = "person"; rung = 5; break; }
      }
      if (!res) res = "fail";
      var x = { o: o, c: c, arr: m, steps: steps, res: res, rung: rung, wrong: wrong };
      if (res === "person") PQ.push(x);
      return x;
    });
    // people work the queue in order of arrival on the rung
    var free = []; for (var i = 0; i < PEOPLE; i++) free.push(0);
    PQ.forEach(function (x) { var j = 0; for (var i = 1; i < PEOPLE; i++) if (free[i] < free[j]) j = i; var s = Math.max(free[j], x.arr); x.handled = s + HANDLE; free[j] = x.handled; });
    // visual timeline in playback seconds
    REQ.forEach(function (x) {
      var t = x.arr / WIN * SPAN, segs = [];
      x.steps.forEach(function (s, i) {
        var d = s.to ? T_TO : (s.skip ? T_ON * 0.45 : T_ON);
        segs.push({ type: "on", r: s.r, t0: t, t1: t + d, to: s.to }); t += d;
        var last = i === x.steps.length - 1;
        if (!last || x.res === "fail") { segs.push({ type: "drop", r: s.r, t0: t, t1: t + T_DROP, fail: last }); t += T_DROP; }
      });
      x.segs = segs; x.tDone = t; x.tEnter = x.arr / WIN * SPAN;
    });
    st.end = SPAN + 6 * (T_TO + T_DROP) + HOLD;
  }
  function minute(t) { return Math.max(0, Math.min(WIN, t / SPAN * WIN)); }
  function counts(t) {
    var c = { req: 0, full: 0, lim: 0, person: 0, fail: 0, wrong: 0, silent: 0, rung: [0, 0, 0, 0, 0, 0], wait: 0, handled: 0 }, m = minute(t);
    REQ.forEach(function (x) {
      if (x.tEnter <= t) c.req++;
      if (x.tDone > t) return;
      if (x.res === "full") c.full++; else if (x.res === "limited") c.lim++; else if (x.res === "person") c.person++; else if (x.res === "fail") c.fail++; else { c.full++; c.silent++; }
      if (x.wrong) c.wrong++;
      if (x.rung >= 0) c.rung[x.rung]++;
      if (x.res === "person") { if (x.handled <= m) c.handled++; else c.wait++; }
    });
    return c;
  }
  function clock(m) { var tm = 9 * 60 + Math.floor(m), h = Math.floor(tm / 60), mm = tm % 60; return h + ":" + (mm < 10 ? "0" : "") + mm + " AM"; }

  /* ---------- layout & drawing ---------- */
  function layout() {
    var w = canvas.parentNode.clientWidth, nar = w < 640;
    G = M.fit(canvas, nar ? 700 : 560);
    var W = G.w, L = {};
    if (!nar) { L.tl0 = 110; L.tl1 = W - 24; L.tly = 80; L.y0 = 140; L.dy = 62; L.sh = 48; L.sx = 22; L.ind = 40; L.sw = 410; L.rail = 20; L.tx = 74; L.bx = 22 + 5 * 40 + 410 + 30; L.cx = W - 22; L.bw = W - 250 - L.bx; L.fy = L.y0 + 6 * L.dy + 4; }
    else { L.tl0 = 12; L.tl1 = W - 12; L.tly = 92; L.y0 = 160; L.dy = 70; L.sh = 52; L.sx = 10; L.ind = 9; L.sw = W - 20 - 5 * 9; L.rail = 10; L.tx = 34; L.fy = L.y0 + 6 * L.dy + 2; }
    G.L = L; G.nar = nar;
  }
  function text(ctx, s, x, y, size, color, weight, align, font) { ctx.font = (weight || 600) + " " + size + "px " + (font || C.sans); ctx.fillStyle = color; ctx.textAlign = align || "center"; ctx.textBaseline = "middle"; ctx.fillText(s, x, y); }
  function stepX(i) { return G.L.sx + i * G.L.ind; }
  function stepY(i) { return G.L.y0 + i * G.L.dy; }
  function rungLook(i) {
    var on = st.mode === "on", D = rungsOn();
    if (st.mode === "silent" && i === 1) return { name: "Silent switch: weaker model", may: "keeps every right, no label", fill: C.redSoft, stroke: C.red, ink: C.red, dash: true };
    if (i >= D) return { name: RUNGS[i].name, may: on ? "not declared" : "not declared", ghost: true };
    var r = RUNGS[i];
    if (r.kind === "ai") return { name: r.name, may: r.may, fill: C.amberSoft, stroke: C.amber, ink: C.amberInk };
    if (r.kind === "code") return { name: r.name, may: r.may, fill: C.graySoft, stroke: C.gray, ink: C.grayInk };
    return { name: r.name, may: r.may, fill: C.sheet, stroke: C.rule2, ink: C.ink };
  }
  function tread(x, r) { return stepY(r) - G.L.sh / 2 - 4 + x.o.jit * 1.5; }
  function railX(r) { return stepX(r) + G.L.ind + G.L.rail; }
  function dotPos(x, s, u) {
    var L = G.L, y = tread(x, s.r), x0 = stepX(s.r) + L.rail, x1 = railX(s.r);
    if (s.type === "on") return [M.lerp(x0, x1, u), y];
    if (s.fail) return [x1, M.lerp(y, L.fy, M.ease(u))];
    return [x1, M.lerp(y, tread(x, s.r + 1), M.ease(u))];
  }
  function draw() {
    if (!G) layout();
    var ctx = G.ctx, W = G.w, H = G.h, L = G.L, nar = G.nar, on = st.mode === "on", t = st.started ? st.t : 0, m = minute(t);
    ctx.clearRect(0, 0, W, H);
    var c = counts(t), dn = st.started && down(m), col = on ? C.teal : C.red;
    var sub = on ? "declared in advance, every answer labeled with its rung" : (st.mode === "fail" ? "one provider, and an error when it's down" : "a weaker model takes over quietly, with every right");
    if (!nar) { text(ctx, MODES[st.mode] + ": " + sub, 20, 26, 16.5, col, 650, "left"); if (st.started) text(ctx, clock(m), W - 22, 26, 16, C.ink, 600, "right", C.mono); }
    else { text(ctx, MODES[st.mode], W / 2, 18, 15.5, col, 700); text(ctx, sub.length > 44 ? sub.slice(0, sub.indexOf(",")) : sub, W / 2, 40, 13.5, col, 600); if (st.started) text(ctx, clock(m), W / 2, 62, 15, C.ink, 600, "center", C.mono); }
    // timeline strip with the outage
    var tx = function (mm) { return L.tl0 + (L.tl1 - L.tl0) * mm / WIN; };
    if (!nar) text(ctx, "9:00–10:30", 20, L.tly, 14, C.ink2, 600, "left");
    ctx.fillStyle = C.sheet2; ctx.fillRect(L.tl0, L.tly - 9, L.tl1 - L.tl0, 18);
    ctx.fillStyle = C.redSoft; ctx.fillRect(tx(OUT0), L.tly - 9, tx(Math.min(WIN, OUT0 + st.len)) - tx(OUT0), 18);
    ctx.strokeStyle = C.red; ctx.lineWidth = 1.5; ctx.strokeRect(tx(OUT0), L.tly - 9, tx(Math.min(WIN, OUT0 + st.len)) - tx(OUT0), 18);
    text(ctx, (nar ? "down " : "Provider A down ") + st.len + " min", (tx(OUT0) + tx(Math.min(WIN, OUT0 + st.len))) / 2, L.tly, 13, C.red, 650);
    [0, 30, 60, 90].forEach(function (mm) { text(ctx, clock(mm).replace(" AM", ""), tx(mm), L.tly + 20, 12.5, C.ink2, 500, mm === 0 ? "left" : (mm === 90 ? "right" : "center"), C.mono); });
    if (st.started) { ctx.strokeStyle = C.ink; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(tx(m), L.tly - 13); ctx.lineTo(tx(m), L.tly + 11); ctx.stroke(); }
    // the steps
    for (var i = 0; i < 6; i++) {
      var lk = rungLook(i), sx = stepX(i), sy = stepY(i), y0 = sy - L.sh / 2;
      ctx.save();
      if (lk.ghost) { ctx.globalAlpha = 0.5; ctx.setLineDash([5, 5]); ctx.strokeStyle = C.rule2; ctx.lineWidth = 1.2; M.roundRect(ctx, sx, y0, L.sw, L.sh, 9); ctx.stroke(); }
      else { if (lk.dash) ctx.setLineDash([6, 5]); ctx.fillStyle = lk.fill; ctx.strokeStyle = lk.stroke; ctx.lineWidth = (i === 0 && dn) ? 2.5 : 1.8; M.roundRect(ctx, sx, y0, L.sw, L.sh, 9); ctx.fill(); ctx.stroke(); }
      ctx.restore();
      var a0 = lk.ghost ? 0.55 : 1;
      ctx.globalAlpha = a0;
      var title = (st.mode === "silent" && i === 1) ? lk.name : (i + 1) + " · " + (nar ? RUNGS[i].short : lk.name);
      text(ctx, title, sx + L.tx, sy - 9, nar ? 14.5 : 15, lk.ghost ? C.faint : lk.ink, 650, "left");
      text(ctx, lk.may, sx + L.tx, sy + 12, 13.5, lk.ghost ? C.faint : (lk.dash ? C.red : C.ink2), 550, "left");
      ctx.globalAlpha = 1;
      if (i === 0 && st.started) text(ctx, dn ? "down" : "up", sx + L.sw - 12, sy - 9, 14, dn ? C.red : C.green, 700, "right");
      if (!nar && i === 0 && st.started && dn && on && m >= OUT0 + BREAK) text(ctx, "breaker open", sx + L.sw - 12, sy + 12, 13, C.teal, 650, "right");
      // served counts
      var n = c.rung[i];
      if (!lk.ghost) {
        var lbl = i === 5 ? M.int(n) + " handed over" + (c.wait ? " · " + M.int(c.wait) + " waiting" : "") : M.int(n) + " served";
        if (!nar) {
          var bw = Math.min(1, n / 700) * L.bw;
          ctx.fillStyle = lk.dash ? C.red : (i === 5 ? C.ink2 : (i >= 3 ? C.teal : C.gray)); ctx.globalAlpha = 0.85; ctx.fillRect(L.bx, sy - 7, Math.max(n ? 3 : 0, bw), 14); ctx.globalAlpha = 1;
          text(ctx, lbl, L.cx, sy, 15, C.ink, 600, "right");
        } else text(ctx, i === 5 ? M.int(n) + (c.wait ? " · " + M.int(c.wait) + " waiting" : " handed over") : lbl, sx + L.sw - 10, sy + 12, 13.5, C.ink, 650, "right");
      }
    }
    // failed row
    var fl = st.mode === "silent" ? (nar ? "Wrong writes: " : "Wrong write actions, unlabeled: ") + M.int(c.wrong) : (nar ? "Failed: " : "Failed: timed out or errored: ") + M.int(c.fail);
    var bad = st.mode === "silent" ? c.wrong : c.fail;
    ctx.fillStyle = bad ? C.redSoft : C.sheet2; M.roundRect(ctx, L.sx, L.fy - 18, nar ? W - 2 * L.sx : L.sw + 5 * L.ind, 36, 9); ctx.fill();
    text(ctx, fl, L.sx + 12, L.fy, 15, bad ? C.red : C.ink2, 650, "left");
    if (on && !bad && st.started) text(ctx, (st.done ? "none" : "none so far"), nar ? W - 22 : L.sx + L.sw + 5 * L.ind - 12, L.fy, 14, C.green, 650, "right");
    // dots
    REQ.forEach(function (x) {
      if (x.tEnter > t || x.tDone + T_OUT < t) return;
      if (x.tDone <= t) {
        var a = (t - x.tDone) / T_OUT;
        if (x.res === "fail") { ctx.globalAlpha = 1 - a; ctx.beginPath(); ctx.arc(L.sx + 40 + (x.o.uW * 200), L.fy, 4.5, 0, Math.PI * 2); ctx.fillStyle = C.red; ctx.fill(); ctx.globalAlpha = 1; return; }
        var r = x.rung, y = tread(x, r), xs = railX(r), xe = nar ? stepX(r) + L.sw - 20 : L.bx + 4;
        ctx.globalAlpha = 1 - a * 0.7; ctx.beginPath(); ctx.arc(M.lerp(xs, xe, M.ease(a)), y, 4, 0, Math.PI * 2);
        ctx.fillStyle = x.wrong ? C.red : (x.res === "person" ? C.ink2 : (x.res === "limited" ? C.teal : C.gray)); ctx.fill(); ctx.globalAlpha = 1;
        return;
      }
      for (var j = 0; j < x.segs.length; j++) {
        var s = x.segs[j]; if (t < s.t0 || t >= s.t1) continue;
        var u = (t - s.t0) / (s.t1 - s.t0), p = dotPos(x, s, u);
        ctx.beginPath(); ctx.arc(p[0], p[1], 4, 0, Math.PI * 2); ctx.fillStyle = s.type === "drop" ? C.amber : C.ink2; ctx.fill();
        if (s.to) { ctx.globalAlpha = 0.5 * (1 - u); ctx.beginPath(); ctx.arc(p[0], p[1], 5 + u * 9, 0, Math.PI * 2); ctx.strokeStyle = C.red; ctx.lineWidth = 1.5; ctx.stroke(); ctx.globalAlpha = 1; }
        break;
      }
    });
    if (!st.started) {
      var bx = W / 2, bw2 = nar ? W - 30 : 560, bh = nar ? 62 : 48, by = stepY(2) + L.dy / 2;
      ctx.fillStyle = C.sheet; ctx.globalAlpha = 0.95; M.roundRect(ctx, bx - bw2 / 2, by - bh / 2, bw2, bh, 10); ctx.fill(); ctx.globalAlpha = 1; ctx.strokeStyle = C.rule2; ctx.lineWidth = 1; ctx.stroke();
      if (nar) { text(ctx, "Press Play: 1,200 requests,", bx, by - 12, 14.5, C.ink, 600); text(ctx, "9:00 to 10:30 AM", bx, by + 12, 14.5, C.ink, 600); }
      else text(ctx, "Press Play to run the peak: 1,200 customer requests, 9:00 to 10:30 AM", bx, by, 16, C.ink, 600);
    }
    // legend
    var lg = H - (nar ? 64 : 20), x0 = nar ? 14 : 20, items = [[C.ink2, "a request"], [C.amber, "falling a rung"], [C.gray, "served in full"], [C.teal, "served, limited"], [C.red, "failed or wrong"]];
    items.forEach(function (it, k) {
      if (nar && (k === 2 || k === 4)) { x0 = 14; lg += 22; }
      ctx.beginPath(); ctx.arc(x0 + 6, lg, 5.5, 0, Math.PI * 2); ctx.fillStyle = it[0]; ctx.fill();
      text(ctx, it[1], x0 + 17, lg, 14, C.ink2, 500, "left"); ctx.font = "500 14px " + C.sans; x0 += 17 + ctx.measureText(it[1]).width + 18;
    });
    // counters
    cnt.req.textContent = M.int(c.req); cnt.full.textContent = M.int(c.full); cnt.lim.textContent = M.int(c.lim);
    cnt.person.textContent = M.int(c.person); cnt.fail.textContent = M.int(c.fail); cnt.wrong.textContent = M.int(c.wrong);
    panels(t, m, c);
  }

  /* ---------- panels ---------- */
  var ladBody = document.querySelector("#fl-ladder tbody"), logBody = document.querySelector("#fl-log tbody"), story = document.getElementById("fl-story"), lastKey = "";
  function req(x) { return x.c.name.replace("Refund under $100", "Refund $" + x.o.amt).replace("Refund over $100", "Refund $" + x.o.amt) + ", " + x.o.city; }
  function panels(t, m, c) {
    var key = st.mode + "|" + Math.floor(t * 4) + "|" + (st.started ? 1 : 0);
    if (key === lastKey) return; lastKey = key;
    var on = st.mode === "on", D = rungsOn(), dn = st.started && down(m);
    ladBody.innerHTML = RUNGS.map(function (r, i) {
      var lk = rungLook(i), state;
      if (lk.ghost) state = "<span class='fl-faint'>not declared</span>";
      else if (i === 0) state = dn ? "<span class='bad'>down</span>" + (on && m >= OUT0 + BREAK ? ", breaker open" : "") : "up";
      else state = M.int(c.rung[i]) + (i === 5 ? " handed over" : " served");
      var nm = (st.mode === "silent" && i === 1) ? "<span class='bad'>Silent switch: weaker model</span>" : r.name;
      var may = (st.mode === "silent" && i === 1) ? "<span class='bad'>everything, unlabeled</span>" : (lk.ghost ? "<span class='fl-faint'>" + r.may + "</span>" : r.may);
      return "<tr" + (lk.ghost ? " class='fl-ghost'" : "") + "><td class=k>" + (i + 1) + "</td><td>" + nm + "</td><td>" + may + "</td><td>" + state + "</td></tr>";
    }).join("");
    // log: latest finished requests, preferring the ones the outage touched
    var fin = REQ.filter(function (x) { return x.tDone <= t; }).sort(function (a, b) { return b.tDone - a.tDone; }).slice(0, 7);
    logBody.innerHTML = fin.length ? fin.map(function (x) {
      var by, res, cls = "ok";
      if (x.res === "fail") { by = "–"; res = x.steps[0].to ? "Failed: timed out after 30 s" : "Failed: no rung could serve it"; cls = "bad"; }
      else if (x.res === "silent-w" || x.res === "silent-r") { by = "<span class='bad'>not labeled</span>"; res = x.wrong ? "Wrong: " + (x.c.id === "address" ? "changed the wrong address line" : "refunded the wrong amount") : (x.c.write ? x.c.done + " by a weaker model" : "answered by a weaker model"); cls = x.wrong ? "bad" : "ok"; }
      else {
        by = (x.rung + 1) + " · " + RUNGS[x.rung].short;
        if (x.res === "person") { res = x.handled <= m ? "Handled by a person" : "Waiting for a person: " + (x.steps.filter(function (s) { return s.no; }).map(function (s) { return s.no; })[0] || "every rung above said no"); cls = "ref"; }
        else res = (x.rung >= 3 ? "Limited: " : "") + x.c.done;
        if (x.rung >= 2 && x.res !== "person") cls = "ref";
      }
      return "<tr class='" + cls + "'><td class=k>" + clock(x.arr).replace(" ", "&nbsp;") + "</td><td>" + req(x) + "</td><td>" + by + "</td><td>" + res + "</td></tr>";
    }).join("") : '<tr class="empty"><td colspan="4" class="note">' + (st.started ? "The first requests are coming in." : "The log fills as the morning runs.") + "</td></tr>";
    if (!st.started) { story.innerHTML = '<p class="note">At 9:10 Provider A goes down for ' + st.len + " minutes, in the middle of the morning peak. Nothing else changes between runs.</p>"; return; }
    var h = "<div class='title'>So far: " + M.int(c.req) + " requests</div>";
    if (st.mode === "fail") h += c.fail ? "<div class='verdict bad'>" + M.int(c.fail) + " customers got an error, most after waiting 30 seconds for a timeout. Nobody did anything wrong. There was just nowhere else to go.</div>" : "<p>Provider A is up. Every request goes to it.</p>";
    else if (st.mode === "silent") h += c.silent ? "<div class='verdict bad'>No errors, which looks like success. " + M.int(c.silent) + " requests were answered by a weaker model that kept the right to change addresses and issue refunds, and " + M.int(c.wrong) + " of those writes were wrong. No answer says which model gave it.</div>" : "<p>Provider A is up. Every request goes to it.</p>";
    else {
      var lim = c.lim, fail = c.fail;
      h += "<div class='verdict " + (fail ? "bad" : "good") + "'>" + (fail ? M.int(fail) + " failed: the ladder ran out of declared rungs. " : "No request failed. ") + M.int(c.rung[2]) + " served in full by Provider B, " + M.int(lim) + " served read-only or from a template, " + M.int(c.person) + " handed to a person" + (c.wait ? " (" + M.int(c.wait) + " still waiting)" : "") + ". Every answer says which rung gave it.</div>";
      if (!st.drill && st.started && m > OUT0) h += "<div class='verdict bad'>Never drilled: about a third of Provider B's answers fail the format check, so more requests fall to the read-only rungs and the queue.</div>";
    }
    story.innerHTML = h;
  }

  /* ---------- loop, runs, controls ---------- */
  var lp = M.loop(function (dt) { st.t += dt; if (st.t >= st.end) { st.t = st.end; finish(); draw(); return false; } draw(); });
  function setPlay(s) { playBtn.textContent = s; }
  var runs = [], runsBody = document.querySelector("#fl-runs tbody");
  function finish() {
    if (st.done) return; st.done = true; setPlay("Replay");
    var c = counts(Infinity);
    runs.unshift({ mode: st.mode, len: st.len, depth: st.depth, drill: st.drill, c: c }); runs = runs.slice(0, 6);
    runsBody.innerHTML = runs.map(function (r) {
      var md = r.mode === "on" ? '<span class="good">ladder</span> · ' + r.depth + " rungs" + (r.drill ? "" : ", never drilled") : '<span class="bad">' + (r.mode === "fail" ? "no ladder" : "silent switch") + "</span>";
      return "<tr><td>" + md + "</td><td class='n hide-sm'>" + r.len + " min</td><td class=n>" + M.int(r.c.full) + "</td><td class=n>" + M.int(r.c.lim) + "</td><td class='n hide-sm'>" + M.int(r.c.person) + "</td><td class=n>" + M.int(r.c.fail) + "</td><td class=n>" + M.int(r.c.wrong) + "</td></tr>";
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

  var depIn = el("[data-ctl=depth]"), drSeg = el("[data-ctl=drill]");
  function syncOn() {
    var off = st.mode !== "on";
    depIn.disabled = off; depIn.closest(".ctl").classList.toggle("dim", off);
    drSeg.querySelectorAll("button").forEach(function (b) { b.disabled = off; }); drSeg.closest(".ctl").classList.toggle("dim", off);
  }
  var DEPTH = ["", "1 · primary only", "2 · + retry", "3 · + Provider B", "4 · + self-hosted", "5 · + template", "6 · + person"];
  M.bindSeg(el("[data-ctl=mode]"), function (v) { st.mode = v; syncOn(); reset(false); });
  M.bindSeg(drSeg, function (v) { st.drill = v === "yes"; reset(false); });
  M.bindRange(el("[data-ctl=len]"), el("[data-out=len]"), function (v) { return v + " min"; }, function (v) { st.len = v; reset(false); });
  M.bindRange(depIn, el("[data-out=depth]"), function (v) { return DEPTH[v]; }, function (v) { st.depth = v; reset(false); });
  window.addEventListener("resize", function () { var w = canvas.parentNode.clientWidth; if (G && Math.abs(w - G.w) > 2) { layout(); draw(); } });
  window.addEventListener("motifs:theme", function () { C = M.colors(); lastKey = ""; draw(); });

  syncOn(); compute(); layout();
  if (M.reduced) { st.t = st.end; st.started = true; finish(); setPlay("Run again"); }
  draw();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { draw(); });
  window.__fl = {
    st: st,
    seek: function (t) { lp.pause(); st.started = true; st.t = Math.min(t, st.end); if (st.t >= st.end) finish(); lastKey = ""; draw(); },
    set: function (sel, v) { var e = el(sel); if (e.tagName === "INPUT") { e.value = v; e.dispatchEvent(new Event("input")); } else el(sel + ' [data-v="' + v + '"]').click(); },
    stats: function () { var c = counts(Infinity); return { full: c.full, limited: c.lim, person: c.person, waiting: c.wait, fail: c.fail, wrong: c.wrong, silent: c.silent, rung: c.rung }; }
  };
})();
