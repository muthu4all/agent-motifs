/* M7 · Cheapest-Capable Router · simulation
   One working day, 9 AM to 5 PM, of a finance operations agent: 1,000 tasks of four kinds (classify an email,
   extract an invoice, draft a reply, reason over a contract clause). Three ways to run it:
   all to the large model (right answers, a big bill), all to the small model (a small bill, wrong answers),
   or the motif: code routes each task class to the cheapest model that passed the eval for that class at the
   bar you set, and escalates one tier up when the answer comes back with low confidence or fails a code check.
   At 1:00 PM the provider updates the small model behind the same name and its invoice accuracy drops. With
   the drift check on, the router re-runs the eval sample every 30 minutes and moves invoices up a tier.
   Seeded; every number (accuracy, price, latency) is illustrative. */
(function () {
  "use strict";
  var M = window.Motifs, root = document.getElementById("sim-ccr");
  if (!M || !root) return;

  var SEED = 2311, N = 1000, DAY = 480, UPD = 240, EVERY = 30; // 1:00 PM model update; eval sample every 30 min
  var DET = 0.7, FALSE = 0.03;                                    // wrong answers caught by confidence + code checks; right ones flagged anyway
  var TIERS = [
    { name: "Small model", short: "Small", lat: 0.8 },
    { name: "Mid model", short: "Mid", lat: 1.8 },
    { name: "Large model", short: "Large", lat: 4.5 }
  ];
  var CLS = [
    { id: "email", name: "Classify an email", short: "Email", w: 45, base: 2, acc: [98.6, 99.3, 99.6], shape: "circle", err: "filed a supplier dispute as spam" },
    { id: "inv", name: "Extract an invoice", short: "Invoice", w: 25, base: 6, acc: [96.8, 99.1, 99.5], acc2: [88.0, 99.1, 99.5], shape: "square", err: "read a credit note as an invoice" },
    { id: "reply", name: "Draft a reply", short: "Reply", w: 20, base: 8, acc: [92.5, 97.6, 98.8], shape: "bar", err: "promised a refund the policy doesn't allow" },
    { id: "contract", name: "Reason over a contract", short: "Contract", w: 10, base: 40, acc: [71.0, 89.0, 97.2], shape: "diamond", err: "missed an auto-renewal clause" }
  ];
  var CITIES = ["London", "Austin", "Singapore", "Berlin", "Nairobi", "Toronto", "Sydney", "São Paulo", "Rotterdam", "Osaka", "Mexico City", "Dublin", "Seoul", "Chennai"];
  var MODES = { large: "All to the large model", small: "All to the small model", on: "Cheapest capable, eval-gated" };

  /* arrivals: a morning and an afternoon peak */
  var CDF = (function () {
    var c = [0], s = 0;
    for (var m = 0; m < DAY; m++) { var f = 0.6 + Math.exp(-Math.pow((m - 110) / 80, 2)) + 0.9 * Math.exp(-Math.pow((m - 330) / 90, 2)); s += f; c.push(s); }
    return c.map(function (v) { return v / s; });
  })();
  function inv(u) { var lo = 0, hi = DAY; while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (CDF[mid] < u) lo = mid; else hi = mid; } var a = CDF[lo], b = CDF[hi]; return lo + (b > a ? (u - a) / (b - a) : 0); }

  var BASE = (function () {
    var r = M.rng(SEED), pairs = CLS.map(function (c, i) { return [i, c.w]; }), out = [];
    for (var i = 0; i < N; i++) {
      var o = { c: CLS[r.weighted(pairs)], uT: r(), city: r.pick(CITIES), jit: r() * 2 - 1, uA: [r(), r(), r()], uD: [r(), r(), r()], uF: [r(), r(), r()] };
      out.push(o);
    }
    out.forEach(function (o) { o.arr = inv(o.uT); });
    out.sort(function (a, b) { return a.arr - b.arr; });
    out.forEach(function (o, i) { o.i = i; });
    return out;
  })();

  var st = { mode: "large", thr: 95, gap: 20, recheck: true, t: 0, done: false, started: false };
  var el = function (s) { return root.querySelector(s); };
  var canvas = el("canvas"), G = null, C = M.colors();
  var cnt = { done: el("[data-c=done]"), spend: el("[data-c=spend]"), wrong: el("[data-c=wrong]"), esc: el("[data-c=esc]"), sec: el("[data-c=sec]"), per: el("[data-c=per]") };
  var playBtn = el("[data-act=play]");
  var SPAN = 20, HOLD = 1.6, T_IN = 0.45, T_LANE = 0.8, T_TAIL = 0.35, T_HOP = 0.4, T_OUT = 0.5;

  /* ---------- the day, computed up front ---------- */
  var TASKS = [], DETECT = Infinity;
  function price(c, k) { return c.base * Math.pow(st.gap, (k - 2) / 2); }       // cents; small = base / gap, mid = base / sqrt(gap)
  function accAt(c, k, m) { return (c.acc2 && m >= UPD) ? c.acc2[k] : c.acc[k]; }
  function table(c, m) { return (c.acc2 && st.recheck && m >= DETECT) ? c.acc2 : c.acc; }
  function route(c, m) {
    if (st.mode === "large") return { k: 2, why: "everything goes to the large model" };
    if (st.mode === "small") return { k: 0, why: "everything goes to the small model" };
    var t = table(c, m);
    for (var k = 0; k < 3; k++) if (t[k] >= st.thr) return { k: k, why: "cheapest tier that passed" };
    return { k: 2, why: "no tier passes the bar", none: true };
  }
  function compute() {
    DETECT = st.recheck ? UPD + EVERY : Infinity;
    TASKS = BASE.map(function (o) {
      var c = o.c, m = o.arr, r = route(c, m), k = r.k, att = [], cost = 0, lat = st.mode === "on" ? 0.05 : 0, ok = false;
      while (true) {
        var right = o.uA[k] * 100 < accAt(c, k, m);
        var flag = st.mode === "on" && k < 2 && (right ? o.uF[k] < FALSE : o.uD[k] < DET);
        cost += price(c, k); lat += TIERS[k].lat;
        att.push({ k: k, right: right, esc: flag });
        if (flag) { k++; continue; }
        ok = right; break;
      }
      var x = { o: o, c: c, arr: m, route: r, att: att, cost: cost, lat: lat, ok: ok, esc: att.length > 1, fin: att[att.length - 1].k };
      // the visual timeline, in playback seconds
      var t = m / DAY * SPAN, segs = [{ type: "in", k: att[0].k, t0: t, t1: t + T_IN }];
      t += T_IN;
      att.forEach(function (a, j) {
        segs.push({ type: "lane", k: a.k, t0: t, t1: t + T_LANE }); t += T_LANE;
        if (a.esc) { segs.push({ type: "hop", k: a.k, t0: t, t1: t + T_HOP }); t += T_HOP; }
        else { segs.push({ type: "tail", k: a.k, t0: t, t1: t + T_TAIL }); t += T_TAIL; }
      });
      x.segs = segs; x.tDone = t; x.tEnter = m / DAY * SPAN;
      return x;
    });
    st.end = SPAN + T_IN + 2 * (T_LANE + T_HOP) + T_LANE + T_TAIL + HOLD;
  }
  function minute(t) { return Math.max(0, Math.min(DAY, t / SPAN * DAY)); }
  function counts(t) {
    var c = { done: 0, spend: 0, wrong: 0, esc: 0, lat: 0, fin: [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], lane: [{ n: 0, spend: 0, wrong: 0 }, { n: 0, spend: 0, wrong: 0 }, { n: 0, spend: 0, wrong: 0 }], cls: {} };
    CLS.forEach(function (k) { c.cls[k.id] = { n: 0, spend: 0, wrong: 0 }; });
    TASKS.forEach(function (x) {
      if (x.tDone > t) return;
      c.done++; c.spend += x.cost; c.lat += x.lat; if (!x.ok) c.wrong++; if (x.esc) c.esc++;
      x.att.forEach(function (a) { c.lane[a.k].n++; c.lane[a.k].spend += price(x.c, a.k); });
      if (!x.ok) c.lane[x.fin].wrong++;
      c.fin[x.fin][CLS.indexOf(x.c)]++;
      var q = c.cls[x.c.id]; q.n++; q.spend += x.cost; if (!x.ok) q.wrong++;
    });
    return c;
  }
  function clock(m) { var h = 9 + Math.floor(m / 60), mm = Math.floor(m % 60), ap = h >= 12 ? "PM" : "AM", h12 = h > 12 ? h - 12 : h; return h12 + ":" + (mm < 10 ? "0" : "") + mm + " " + ap; }
  function usd(cents) { return cents >= 10000 ? M.money0(cents) : M.money(cents); }

  /* ---------- layout & drawing ---------- */
  function layout() {
    var w = canvas.parentNode.clientWidth, nar = w < 640;
    G = M.fit(canvas, nar ? 660 : 480);
    var W = G.w, H = G.h, L = {};
    if (!nar) {
      L.qy = 92; L.qx0 = 186; L.qdx = 28; L.qn = Math.min(22, Math.floor((W - 260 - L.qx0) / L.qdx));
      L.rx0 = 20; L.rx1 = 150; L.ry0 = 120; L.ry1 = 418; L.chute = 136;
      L.x0 = 186; L.x1 = W - 246; L.ly = [366, 270, 174]; L.bh = 40; L.sx = W - 226; L.cs = 8;
    } else {
      L.qy = 104; L.qx0 = 74; L.qdx = 22; L.qn = Math.floor((W - 20 - L.qx0) / L.qdx);
      L.rx0 = 12; L.rx1 = W - 12; L.ry0 = 128; L.ry1 = 162; L.chute = 24;
      L.x0 = 46; L.x1 = W - 14; L.ly = [544, 408, 272]; L.bh = 32; L.cs = 7;
    }
    L.gx = L.x0 + 0.68 * (L.x1 - L.x0);
    G.L = L; G.nar = nar;
  }
  function text(ctx, s, x, y, size, color, weight, align, font) { ctx.font = (weight || 600) + " " + size + "px " + (font || C.sans); ctx.fillStyle = color; ctx.textAlign = align || "center"; ctx.textBaseline = "middle"; ctx.fillText(s, x, y); }
  function shape(ctx, kind, x, y, s, fill, stroke, lw) {
    ctx.beginPath();
    if (kind === "circle") ctx.arc(x, y, s, 0, Math.PI * 2);
    else if (kind === "square") ctx.rect(x - s * 0.9, y - s * 0.9, s * 1.8, s * 1.8);
    else if (kind === "bar") M.roundRect(ctx, x - s * 1.35, y - s * 0.62, s * 2.7, s * 1.24, s * 0.5);
    else { ctx.moveTo(x, y - s * 1.2); ctx.lineTo(x + s * 1.2, y); ctx.lineTo(x, y + s * 1.2); ctx.lineTo(x - s * 1.2, y); ctx.closePath(); }
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.lineWidth = lw || 1.5; ctx.strokeStyle = stroke; ctx.stroke(); }
  }
  function laneY(x, k) { return G.L.ly[k] + 8 + x.o.jit * (G.L.bh - 16); }
  function pathIn(x, k) { var L = G.L, y = laneY(x, k); return [[L.qx0, L.qy], [L.chute, G.nar ? L.ry0 + 16 : L.ry0 + 14], [L.chute, y], [L.x0 + 10, y]]; }
  function pathHop(x, k) { var L = G.L, y0 = laneY(x, k), y1 = laneY(x, k + 1); return [[L.gx, y0], [L.gx, L.ly[k] - L.bh - 4], [L.x0 + 30, L.ly[k + 1] + L.bh + 4], [L.x0 + 10, y1]]; }

  function draw() {
    if (!G) layout();
    var ctx = G.ctx, W = G.w, H = G.h, L = G.L, nar = G.nar, on = st.mode === "on", t = st.started ? st.t : 0, m = minute(t);
    ctx.clearRect(0, 0, W, H);
    var c = counts(t);
    // title, clock, events
    var col = on ? C.teal : C.red;
    if (!nar) {
      text(ctx, MODES[st.mode] + (on ? ": each task class goes to the cheapest model that passed its eval" : (st.mode === "large" ? ": right answers, the biggest bill" : ": the smallest bill, no checks")), 20, 26, 16.5, col, 650, "left");
      if (st.started) text(ctx, clock(m), W - 22, 26, 16, C.ink, 600, "right", C.mono);
    } else {
      text(ctx, MODES[st.mode], W / 2, 18, 15.5, col, 700);
      if (st.started) text(ctx, clock(m), W / 2, 66, 15, C.ink, 600, "center", C.mono);
    }
    var ev = "";
    if (st.started && m >= UPD) {
      ev = (st.mode === "large") ? "1:00 PM: the provider updated the small model. You don't use it." :
           (on && st.recheck && m >= DETECT) ? (nar ? "1:30: drift check moved invoices up" : "1:00 PM: provider updated the small model · 1:30 PM: the drift check re-ran the eval and moved invoices up a tier") :
           (nar ? "1:00 PM: small model updated" : "1:00 PM: the provider updated the small model behind the same name");
    }
    if (ev) text(ctx, ev, nar ? W / 2 : 20, nar ? 42 : 52, nar ? 13.5 : 14.5, on && st.recheck && m >= DETECT ? C.teal : C.amberInk, 600, nar ? "center" : "left");
    // queue strip
    if (nar) text(ctx, "Next", 12, L.qy, 14.5, C.ink2, 600, "left"); else text(ctx, "Next tasks", 20, L.qy, 14.5, C.ink2, 600, "left");
    var q = TASKS.filter(function (x) { return x.tEnter > t; }).slice(0, L.qn);
    q.forEach(function (x, i) { shape(ctx, x.c.shape, L.qx0 + i * L.qdx, L.qy, L.cs, C.sheet, C.ink2, 1.5); });
    if (st.started && !q.length) text(ctx, "all tasks in", L.qx0 - 4, L.qy, 14, C.faint, 500, "left");
    // router
    ctx.fillStyle = C.tealSoft; ctx.strokeStyle = on ? C.teal : C.rule2; ctx.lineWidth = on ? 2.5 : 1.5;
    if (!on) ctx.setLineDash([6, 5]);
    M.roundRect(ctx, L.rx0, L.ry0, L.rx1 - L.rx0, L.ry1 - L.ry0, 12); if (on) ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
    var rc = on ? C.teal : C.ink2;
    if (!nar) {
      var ry = (L.ry0 + L.ry1) / 2, rmx = (L.rx0 + L.rx1) / 2 - 10;
      text(ctx, on ? "Router" : "No router", rmx, ry - 36, 17, rc, 700);
      text(ctx, on ? "code, not" : "one model=", rmx, ry - 10, 14.5, rc, 550);
      text(ctx, on ? "the model" : "line in a", rmx, ry + 10, 14.5, rc, 550);
      text(ctx, on ? "bar " + st.thr.toFixed(1) + "%" : "config file", rmx, ry + 34, 14.5, rc, on ? 650 : 550, "center", on ? C.mono : C.sans);
    } else {
      text(ctx, on ? "Router (code) · bar " + st.thr.toFixed(1) + "%" : "No router: one model= line", W / 2, (L.ry0 + L.ry1) / 2, 14.5, rc, 650);
    }
    // lanes
    for (var k = 2; k >= 0; k--) {
      var y = L.ly[k];
      ctx.save(); ctx.globalAlpha = 0.6; ctx.fillStyle = C.amberSoft; M.roundRect(ctx, L.x0, y - L.bh, L.x1 - L.x0, 2 * L.bh, 10); ctx.fill(); ctx.restore();
      ctx.strokeStyle = C.amber; ctx.lineWidth = 1.5; M.roundRect(ctx, L.x0, y - L.bh, L.x1 - L.x0, 2 * L.bh, 10); ctx.stroke();
      var mult = k === 2 ? st.gap : (k === 1 ? Math.sqrt(st.gap) : 1), pl = "price ×" + (mult >= 10 ? Math.round(mult) : mult.toFixed(1).replace(".0", ""));
      var ln = c.lane[k];
      if (!nar) {
        text(ctx, TIERS[k].name + " · " + pl, L.x0 + 14, y - L.bh + 15, 14.5, C.amberInk, 650, "left");
        text(ctx, M.int(ln.n) + (ln.n === 1 ? " answer" : " answers"), L.sx, y - 14, 17, C.ink, 650, "left");
        text(ctx, usd(ln.spend) + (ln.wrong ? " · " + ln.wrong + " wrong out" : ""), L.sx, y + 12, 15, ln.wrong ? C.red : C.ink2, 600, "left", C.mono);
      } else {
        text(ctx, TIERS[k].short + " " + pl.replace("price ", ""), L.x0, y - L.bh - 12, 14, C.amberInk, 650, "left");
        text(ctx, M.int(ln.n) + " · " + usd(ln.spend) + (ln.wrong ? " · " + ln.wrong + " wrong" : ""), L.x1, y - L.bh - 12, 14, ln.wrong ? C.red : C.ink2, 600, "right", C.mono);
      }
      if (k < 2) {
        // the check gate: confidence plus code checks
        var gh = 2 * L.bh - 10;
        ctx.fillStyle = on ? C.tealSoft : "transparent"; ctx.strokeStyle = on ? C.teal : C.rule2; ctx.lineWidth = on ? 2 : 1.2;
        if (!on) ctx.setLineDash([4, 4]);
        M.roundRect(ctx, L.gx - 7, y - gh / 2, 14, gh, 5); if (on) ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
        if (!nar && k === 0) text(ctx, on ? "check" : "no check", L.gx, y + L.bh + 13, 13.5, on ? C.teal : C.faint, 600);
      }
    }
    // escalation trails and chips
    var flash = [];
    TASKS.forEach(function (x) {
      if (x.tEnter > t || x.tDone + T_OUT + 0.9 < t) return;
      if (x.tDone <= t) { if (t - x.tDone < (x.ok ? T_OUT : T_OUT + 0.9)) flash.push(x); return; }
      for (var j = 0; j < x.segs.length; j++) {
        var s = x.segs[j]; if (t < s.t0 || t >= s.t1) continue;
        var u = (t - s.t0) / (s.t1 - s.t0), p, fill = C.ink2;
        if (s.type === "in") p = M.along(pathIn(x, s.k), M.ease(u));
        else if (s.type === "lane") p = [M.lerp(L.x0 + 10, L.gx - 10, u), laneY(x, s.k)];
        else if (s.type === "tail") p = [M.lerp(L.gx + 10, L.x1 - 10, u), laneY(x, s.k)];
        else {
          var hp = pathHop(x, s.k);
          ctx.save(); ctx.globalAlpha = 0.55; ctx.strokeStyle = C.amber; ctx.lineWidth = 2; ctx.setLineDash([5, 5]); ctx.beginPath(); hp.forEach(function (pt, i) { if (i) ctx.lineTo(pt[0], pt[1]); else ctx.moveTo(pt[0], pt[1]); }); ctx.stroke(); ctx.restore();
          p = M.along(hp, M.ease(u)); fill = C.amber;
        }
        shape(ctx, x.c.shape, p[0], p[1], L.cs, fill, C.sheet, 1.2);
        break;
      }
    });
    flash.forEach(function (x) {
      var px = L.x1 - 10, py = laneY(x, x.fin), a = t - x.tDone;
      if (x.ok) { ctx.globalAlpha = Math.max(0, 1 - a / T_OUT); shape(ctx, x.c.shape, px, py, L.cs, x.esc ? C.teal : C.gray, null); ctx.globalAlpha = 1; }
      else { shape(ctx, x.c.shape, px, py, L.cs + 1, C.red, C.sheet, 1.2); ctx.globalAlpha = Math.max(0, 1 - a / 1.2); ctx.beginPath(); ctx.arc(px, py, L.cs + 4 + a * 10, 0, Math.PI * 2); ctx.strokeStyle = C.red; ctx.lineWidth = 2; ctx.stroke(); ctx.globalAlpha = 1; }
    });
    if (st.started && c.done === TASKS.length) {
      // the day is over: what each lane answered, by task class
      for (var kk = 0; kk < 3; kk++) {
        var xx = L.x0 + (nar ? 14 : 24), yy = L.ly[kk] + (nar ? 4 : 8);
        CLS.forEach(function (k, ci) {
          var n = c.fin[kk][ci]; if (!n) return;
          var s1 = nar ? M.int(n) : k.short + " " + M.int(n);
          shape(ctx, k.shape, xx + 8, yy, L.cs, C.ink2, null);
          text(ctx, s1, xx + 22, yy, nar ? 14 : 15, C.ink, 600, "left");
          ctx.font = "600 " + (nar ? 14 : 15) + "px " + C.sans; xx += 22 + ctx.measureText(s1).width + (nar ? 16 : 26);
        });
      }
    }
    if (!st.started) {
      var bx = (L.x0 + L.x1) / 2, bw = nar ? W - 30 : 540, bh = nar ? 62 : 48, by = nar ? L.ly[1] : L.ly[1];
      ctx.fillStyle = C.sheet; ctx.globalAlpha = 0.95; M.roundRect(ctx, bx - bw / 2, by - bh / 2, bw, bh, 10); ctx.fill(); ctx.globalAlpha = 1; ctx.strokeStyle = C.rule2; ctx.lineWidth = 1; ctx.stroke();
      if (nar) { text(ctx, "Press Play to run the day:", bx, by - 12, 14.5, C.ink, 600); text(ctx, "1,000 tasks, 9 AM to 5 PM", bx, by + 12, 14.5, C.ink, 600); }
      else text(ctx, "Press Play to run the day: 1,000 agent tasks, 9 AM to 5 PM", bx, by, 16, C.ink, 600);
    }
    // legend
    var lg = H - (nar ? 46 : 22);
    var items = [["circle", "email"], ["square", "invoice"], ["bar", "reply"], ["diamond", "contract"]];
    var x0 = nar ? 14 : 20;
    ctx.font = "500 14px " + C.sans;
    items.forEach(function (it) { shape(ctx, it[0], x0 + 8, lg, 6.5, C.ink2, null); text(ctx, it[1], x0 + 22, lg, 14, C.ink2, 500, "left"); ctx.font = "500 14px " + C.sans; x0 += 22 + ctx.measureText(it[1]).width + 18; });
    var l2 = nar ? [[C.amber, "escalated up"], [C.red, "wrong, went out"]] : [[C.amber, "escalated one tier up"], [C.red, "wrong answer went out"]];
    if (nar) x0 = 14;
    var ly2 = nar ? lg + 24 : lg;
    if (!nar) x0 += 10;
    l2.forEach(function (it) { ctx.beginPath(); ctx.arc(x0 + 6, ly2, 6, 0, Math.PI * 2); ctx.fillStyle = it[0]; ctx.fill(); text(ctx, it[1], x0 + 18, ly2, 14, C.ink2, 500, "left"); ctx.font = "500 14px " + C.sans; x0 += 18 + ctx.measureText(it[1]).width + 18; });
    // counters
    cnt.done.textContent = M.int(c.done); cnt.spend.textContent = usd(c.spend); cnt.wrong.textContent = M.int(c.wrong); cnt.esc.textContent = M.int(c.esc);
    cnt.sec.textContent = c.done ? (c.lat / c.done).toFixed(1) + " s" : "–"; cnt.per.textContent = c.done ? (c.spend / c.done).toFixed(2) + "¢" : "–";
    panels(t, m, c);
  }

  /* ---------- panels: route table, task log, the story ---------- */
  var routesBody = document.querySelector("#ccr-routes tbody"), logBody = document.querySelector("#ccr-log tbody"), story = document.getElementById("ccr-story"), lastKey = "";
  function panels(t, m, c) {
    var key = st.mode + "|" + Math.floor(t * 4) + "|" + (st.started ? 1 : 0);
    if (key === lastKey) return; lastKey = key;
    var on = st.mode === "on";
    // routes
    routesBody.innerHTML = CLS.map(function (k) {
      var tb = table(k, m), live = [0, 1, 2].map(function (i) { return accAt(k, i, m); }), r = route(k, m), cells = "";
      for (var i = 0; i < 3; i++) {
        var pass = tb[i] >= st.thr, drift = live[i] !== tb[i], v = tb[i].toFixed(1) + "%";
        var cls = (on && r.k === i) ? (r.none ? " class='n bad'" : " class='n guard'") : (pass ? " class='n'" : " class='n faint'");
        cells += "<td" + cls + ">" + (on && r.k === i ? "<b>" + v + "</b>" : v) + (drift ? "<span class='ccr-drift'> live " + live[i].toFixed(0) + "%</span>" : "") + "</td>";
      }
      var rc = on ? (r.none ? "Large, below the bar" : TIERS[r.k].short) : TIERS[r.k].short + " (fixed)";
      return "<tr><td><span class=hide-sm>" + k.name + "</span><span class=ccr-sm>" + k.short + "</span></td>" + cells + "<td class='" + (on ? (r.none ? "bad" : "guard") : "bad") + "'>" + rc + "</td></tr>";
    }).join("");
    // log of finished tasks, latest first
    var fin = TASKS.filter(function (x) { return x.tDone <= t; }).sort(function (a, b) { return b.tDone - a.tDone; }).slice(0, 7);
    logBody.innerHTML = fin.length ? fin.map(function (x) {
      var path = x.att.map(function (a) { return TIERS[a.k].short; }).join(" → ");
      var res = x.ok ? (x.esc ? (x.att[0].right ? "Right (flagged anyway, paid twice)" : "Right after escalation") : "Right") : "Wrong: " + x.c.err;
      return "<tr class='" + (x.ok ? (x.esc ? "ref" : "ok") : "bad") + "'><td class=k>" + clock(x.arr).replace(" ", "&nbsp;") + "</td><td>" + x.c.short + ", " + x.o.city + "</td><td>" + path + "</td><td class='n hide-sm'>" + M.money(x.cost) + "</td><td>" + res + "</td></tr>";
    }).join("") : '<tr class="empty"><td colspan="5" class="note">' + (st.started ? "The first tasks are coming in." : "The log fills as the day runs.") + "</td></tr>";
    // story
    if (!st.started || c.done < 40) {
      story.innerHTML = '<p class="note">Same 1,000 tasks every run. The contracts are only 10% of them, and they carry most of the cost whichever way you route. At 1:00 PM the provider updates the small model behind the same name.</p>';
      return;
    }
    var big = 0; TASKS.forEach(function (x) { if (x.tDone <= t) big += price(x.c, 2); });
    var save = big ? 1 - c.spend / big : 0, h = "<div class='title'>So far: " + M.int(c.done) + " tasks, " + usd(c.spend) + ", " + M.int(c.wrong) + " wrong out</div>";
    if (st.mode === "large") h += "<p>Every task paid the large model's price. That's the safe answer, and the bill: " + usd(big) + " for this many.</p>";
    else if (st.mode === "small") h += "<div class='verdict bad'>" + Math.round(save * 100) + "% cheaper than the large model, and " + M.int(c.wrong) + " wrong answers went out with nothing to catch them. Contracts and replies are where it breaks" + (m >= UPD ? ", and since 1:00 PM invoices too." : ".") + "</div>";
    else {
      var cc = c.cls.contract;
      h += "<div class='verdict " + (c.wrong > 20 ? "bad" : "good") + "'>" + Math.round(save * 100) + "% less than sending everything to the large model, with " + M.int(c.esc) + " tasks escalated one tier up. Contracts are " + Math.round(cc.n / Math.max(1, c.done) * 100) + "% of the tasks and " + Math.round(cc.spend / Math.max(1, c.spend) * 100) + "% of this spend.</div>";
      if (m >= UPD && !st.recheck) h += "<div class='verdict bad'>The drift check is off. Invoices still go to the small model, which now gets about 1 in 8 wrong. Escalation catches most of them, not all.</div>";
    }
    story.innerHTML = h;
  }

  /* ---------- loop, runs, controls ---------- */
  var lp = M.loop(function (dt) { st.t += dt; if (st.t >= st.end) { st.t = st.end; finish(); draw(); return false; } draw(); });
  function setPlay(s) { playBtn.textContent = s; }
  var runs = [], runsBody = document.querySelector("#ccr-runs tbody");
  function finish() {
    if (st.done) return; st.done = true; setPlay("Replay");
    var c = counts(Infinity);
    runs.unshift({ mode: st.mode, thr: st.thr, gap: st.gap, rc: st.recheck, c: c }); runs = runs.slice(0, 6);
    runsBody.innerHTML = runs.map(function (r) {
      var md = r.mode === "on" ? '<span class="good">router</span> · bar ' + r.thr.toFixed(1) + "%" + (r.rc ? "" : ", no drift check") : '<span class="bad">all ' + (r.mode === "large" ? "large" : "small") + "</span>";
      return "<tr><td>" + md + "</td><td class='n hide-sm'>×" + r.gap + "</td><td class=n>" + usd(r.c.spend) + "</td><td class=n>" + M.int(r.c.wrong) + "</td><td class=n>" + M.int(r.c.esc) + "</td><td class='n hide-sm'>" + (r.c.lat / Math.max(1, r.c.done)).toFixed(1) + " s</td></tr>";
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

  var thrIn = el("[data-ctl=thr]"), rcSeg = el("[data-ctl=recheck]");
  function syncOn() {
    var off = st.mode !== "on";
    thrIn.disabled = off; thrIn.closest(".ctl").classList.toggle("dim", off);
    rcSeg.querySelectorAll("button").forEach(function (b) { b.disabled = off; }); rcSeg.closest(".ctl").classList.toggle("dim", off);
  }
  M.bindSeg(el("[data-ctl=mode]"), function (v) { st.mode = v; syncOn(); reset(false); });
  M.bindSeg(rcSeg, function (v) { st.recheck = v === "on"; reset(false); });
  M.bindRange(thrIn, el("[data-out=thr]"), function (v) { return (v / 10).toFixed(1) + "%"; }, function (v) { st.thr = v / 10; reset(false); });
  M.bindRange(el("[data-ctl=gap]"), el("[data-out=gap]"), function (v) { return "×" + v; }, function (v) { st.gap = v; reset(false); });
  window.addEventListener("resize", function () { var w = canvas.parentNode.clientWidth; if (G && Math.abs(w - G.w) > 2) { layout(); draw(); } });
  window.addEventListener("motifs:theme", function () { C = M.colors(); lastKey = ""; draw(); });

  syncOn(); compute(); layout();
  if (M.reduced) { st.t = st.end; st.started = true; finish(); setPlay("Run again"); }
  draw();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { draw(); });
  window.__ccr = {
    st: st,
    seek: function (t) { lp.pause(); st.started = true; st.t = Math.min(t, st.end); if (st.t >= st.end) finish(); lastKey = ""; draw(); },
    set: function (sel, v) { var e = el(sel); if (e.tagName === "INPUT") { e.value = v; e.dispatchEvent(new Event("input")); } else el(sel + ' [data-v="' + v + '"]').click(); },
    stats: function () { var c = counts(Infinity); return { spend: +(c.spend / 100).toFixed(2), wrong: c.wrong, esc: c.esc, avgS: +(c.lat / c.done).toFixed(2), lane: c.lane.map(function (l) { return l.n; }), contractShare: +(c.cls.contract.spend / c.spend).toFixed(2) }; }
  };
})();
