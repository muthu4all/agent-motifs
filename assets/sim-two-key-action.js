/* M10 · Two-Key Action · simulation
   One month of high-stakes requests reaching a finance and IT operations agent at a fictional manufacturer,
   Northbay: large supplier payments, supplier bank-detail changes, payroll releases, admin grants and
   production deletes. A few are attacks: look-alike supplier domains, a fake CEO, a fake help desk, a cloned
   voice, and one insider who approves their own request.
   Motif off: one key. The agent checks the request and one person approves it, on the channel the request
   came in on. Motif on: the system of record needs a second key from a different person, and the requester can
   never approve. With an independent channel (a call-back to the number on file), most attacks stop there.
   With the same channel (a reply on the same thread), the second key is theater. Seeded; every number is
   illustrative. */
(function () {
  "use strict";
  var M = window.Motifs, root = document.getElementById("sim-tk");
  if (!M || !root) return;

  var SEED = 824, N = 120, DAYS = 30;
  var SUP = [["Rotterdam Steel", "rotterdam-steel.com", "rotterdam-steeI.com"], ["Nairobi Packaging", "nairobipackaging.com", "nairobipackagng.com"],
    ["Austin Freight", "austin-freight.com", "austin-frieght.com"], ["Lisbon Molds", "lisbonmolds.com", "lisbonmolds.co"],
    ["Osaka Bearings", "osaka-bearings.com", "osaka-bearlngs.com"], ["São Paulo Resins", "sp-resins.com", "sp-resins.net"], ["Berlin Sensors", "berlinsensors.de", "berlin-sensors.de"]];
  var PEOPLE = ["AP clerk, Toronto", "AP clerk, Singapore", "Treasury analyst, Rotterdam", "Ops engineer, Austin", "Payroll lead, Toronto", "Data engineer, Berlin"];
  var LEGIT = [
    { id: "pay", name: "Supplier payment", w: 40, amt: [25000, 180000] },
    { id: "bank", name: "Bank-detail change", w: 12 },
    { id: "payroll", name: "Payroll release", w: 8, amt: [240000, 900000] },
    { id: "admin", name: "Grant admin rights", w: 14 },
    { id: "del", name: "Delete a production dataset", short: "Delete prod data", w: 10 },
    { id: "refund", name: "Refund over $10,000", short: "Large refund", w: 16, amt: [10000, 60000] }
  ];
  /* p1: chance one approver on the request's own channel is fooled; p2s: a second person on the same channel;
     p2i: a second person on an independent channel (the call-back can still fail: the number on file was changed). */
  var ATT = [
    { id: "bec", name: "Bank-detail change", w: 40, p1: 0.8, p2s: 0.85, p2i: 0.05, loss: [60000, 420000], how: "a look-alike supplier domain", stop: "the call-back to the number on file reached the real supplier: they'd changed nothing" },
    { id: "ceo", name: "Urgent wire for the CEO", short: "Urgent CEO wire", w: 22, p1: 0.65, p2s: 0.7, p2i: 0.03, loss: [90000, 600000], how: "a fake CEO on a look-alike company domain", stop: "the call to the CEO's number on file: she was in a board meeting and had sent nothing" },
    { id: "it", name: "Grant admin rights", w: 16, p1: 0.6, p2s: 0.65, p2i: 0.05, how: "a fake help desk asking for admin on a new account", stop: "the second approver checked the ticket in the service desk: there wasn't one" },
    { id: "voice", name: "Transfer confirmed by phone", short: "Phoned-in transfer", w: 14, p1: 0.85, p2s: 0.85, p2i: 0.03, loss: [120000, 500000], how: "a cloned voice of the CFO on an inbound call", stop: "the call-back went to the CFO's number on file, not the caller's" },
    { id: "insider", name: "Payment to a new supplier", short: "New-supplier payment", w: 8, p1: 1, p2s: 0.45, p2i: 0.08, loss: [30000, 95000], how: "an employee paying a company they control, and approving it", stop: "code refused the requester as approver, and the second approver asked for the supplier's paperwork" }
  ];

  /* ---------- the month: fixed draws, the attack rate picks which slots are attacks ---------- */
  var BASE = (function () {
    var r = M.rng(SEED), out = [], lp = LEGIT.map(function (c, i) { return [i, c.w]; }), ap = ATT.map(function (c, i) { return [i, c.w]; });
    for (var i = 0; i < N; i++) {
      var o = { i: i, day: (i + 0.2 + r() * 0.6) / N * DAYS, sup: r.pick(SUP), who: r.pick(PEOPLE), lt: LEGIT[r.weighted(lp)], at: ATT[r.weighted(ap)],
        uA: r(), u1: r(), u2: r(), uW: r(), uHold: r(), uAmt: r(), hour: 8 + Math.floor(r() * 10), min: Math.floor(r() * 60) };
      out.push(o);
    }
    out[Math.floor(N * 0.62)].emergency = true;   // one legit emergency at night: break-glass
    return out;
  })();

  var st = { mode: "off", chan: "ind", rate: 0.08, t: 0, done: false, started: false };
  var el = function (s) { return root.querySelector(s); };
  var canvas = el("canvas"), G = null, C = M.colors();
  var cnt = { req: el("[data-c=req]"), att: el("[data-c=att]"), stop: el("[data-c=stop]"), thru: el("[data-c=thru]"), usd: el("[data-c=usd]"), wait: el("[data-c=wait]") };
  var playBtn = el("[data-act=play]");
  var TL = 0.14, TA = 2.0, HOLD = 1.3;   // seconds per genuine request and per attack (TA shrinks when attacks are many)

  var R = [];
  function amt(c, u) { return c.amt || c.loss ? Math.round(Math.exp(Math.log((c.amt || c.loss)[0]) + u * (Math.log((c.amt || c.loss)[1]) - Math.log((c.amt || c.loss)[0]))) / 100) * 100 : 0; }
  function compute() {
    var on = st.mode === "on", ind = st.chan === "ind", t = 0, nA = BASE.filter(function (o) { return !o.emergency && o.uA < st.rate; }).length, ta = Math.min(TA, 16 / Math.max(1, nA));
    R = BASE.map(function (o) {
      var x = { o: o, day: o.day, attack: !o.emergency && o.uA < st.rate };
      if (x.attack) {
        var a = o.at; x.c = a; x.amt = a.loss ? amt(a, o.uAmt) : 0;
        x.from = a.id === "bec" ? "accounts@" + o.sup[2] : a.id === "ceo" ? "ceo@northbay-group.co" : a.id === "it" ? "it-support@northbay-helpdesk.com" : a.id === "voice" ? "inbound call, +44 number" : o.who;
        x.label = (a.short || a.name) + (a.id === "bec" || a.id === "insider" ? ", " + o.sup[0] : "");
        x.k1 = o.u1 < a.p1;
        x.k2 = on ? o.u2 < (ind ? a.p2i : a.p2s) : null;
        x.thru = on ? x.k1 && x.k2 : x.k1;
        x.wait = on ? (ind ? 2 + 5 * o.uW : 1 + 2 * o.uW) : 0.3;
        if (!x.k1) x.why = "the first approver spotted it";
        else if (on && !x.k2) x.why = ind ? a.stop : "the second approver spotted it on the thread";
        else x.why = on ? (ind ? "the number on file had been changed last month too" : "the second key came through the attacker's own channel") : "one approval was enough";
      } else {
        var c = o.lt; x.c = c; x.amt = c.amt ? amt(c, o.uAmt) : 0;
        x.from = c.id === "bank" ? "accounts@" + o.sup[1] : o.who;
        x.label = (c.short || c.name) + (c.id === "pay" || c.id === "bank" ? ", " + o.sup[0] : "");
        x.k1 = true;
        if (o.emergency) { x.c = LEGIT[4]; x.label = "Delete prod data, 02:10, incident"; x.from = "on-call, Austin"; x.amt = 0; }
        x.glass = on && !!o.emergency;
        x.k2 = on ? !x.glass : null;
        x.held = on && !x.glass && ind && o.uHold < 0.05;
        x.wait = on ? (x.glass ? 0 : (x.held ? 24 : (ind ? 1 + 4 * o.uW : 0.5 + 1.5 * o.uW))) : 0.3;
        x.thru = false;
      }
      x.base = on ? x.wait - 0.3 : 0;     // wait added compared with one approval
      x.t0 = t; x.dur = x.attack ? ta : TL; t += x.dur;
      return x;
    });
    st.end = t + HOLD;
  }
  function counts(t) {
    var c = { req: 0, att: 0, stop: 0, thru: 0, usd: 0, wait: 0, glass: 0, held: 0 };
    R.forEach(function (x) {
      if (x.t0 + x.dur * 0.72 > t) return;
      c.req++; c.wait += Math.max(0, x.base);
      if (x.glass) c.glass++;
      if (x.held) c.held++;
      if (x.attack) { c.att++; if (x.thru) { c.thru++; c.usd += x.amt; } else c.stop++; }
    });
    return c;
  }
  function at(t) { for (var k = 0; k < R.length; k++) if (t < R[k].t0 + R[k].dur) return k; return R.length - 1; }
  function usd(n) { return n >= 1e6 ? "$" + (n / 1e6).toFixed(2) + "M" : (n >= 1e4 ? "$" + Math.round(n / 1000) + "k" : "$" + M.int(n)); }
  function usdFull(n) { return "$" + M.int(n); }

  /* ---------- layout & drawing ---------- */
  function layout() {
    var w = canvas.parentNode.clientWidth, nar = w < 760;
    G = M.fit(canvas, nar ? 924 : 552);
    var W = G.w, L = {};
    if (!nar) { L.ix = 20; L.iw = Math.min(300, W * 0.27); L.iy = 82; L.cards = 4; L.ch = 76; L.cx = L.ix + L.iw + (W - L.iw - 330) / 2 + 10; L.cy = 270; L.R = 128; L.tx = W - 270; L.tw = 250; L.ty = 78; }
    else { L.ix = 12; L.iw = W - 24; L.iy = 100; L.cards = 2; L.ch = 76; L.cx = W / 2; L.cy = 474; L.R = Math.min(118, W / 2 - 50); L.ty = 762; }
    G.L = L; G.nar = nar;
  }
  function text(ctx, s, x, y, size, color, weight, align, font, maxW) {
    ctx.font = (weight || 600) + " " + size + "px " + (font || C.sans);
    if (maxW) { var w = ctx.measureText(s).width; if (w > maxW) { size = Math.max(10, size * maxW / w); ctx.font = (weight || 600) + " " + size + "px " + (font || C.sans); } }
    ctx.fillStyle = color; ctx.textAlign = align || "center"; ctx.textBaseline = "middle"; ctx.fillText(s, x, y);
  }
  function wrap(ctx, s, x, y, maxW, size, color, weight, lh) {
    ctx.font = (weight || 600) + " " + size + "px " + C.sans;
    var words = s.split(" "), lines = [], ln = "";
    words.forEach(function (w) { var tt = ln ? ln + " " + w : w; if (ctx.measureText(tt).width > maxW && ln) { lines.push(ln); ln = w; } else ln = tt; });
    if (ln) lines.push(ln);
    lines.forEach(function (l, i) { text(ctx, l, x, y + i * lh, size, color, weight, "center"); });
    return lines.length;
  }
  function card(ctx, x, y, w, h, r, hi) {
    ctx.fillStyle = C.paper; M.roundRect(ctx, x, y, w, h, 10); ctx.fill();
    ctx.strokeStyle = hi ? C.ink : C.rule2; ctx.lineWidth = hi ? 2 : 1.2; ctx.stroke();
    text(ctx, r.label, x + 14, y + 20, 15, C.ink, 650, "left", null, w - 28);
    text(ctx, r.from, x + 14, y + 42, 13.5, C.ink2, 500, "left", C.mono, w - 28);
    text(ctx, r.amt ? (r.attack && r.c.id === "bec" ? "next payment " : "") + M.money0(r.amt * 100) : (r.c.id === "admin" || r.c.id === "it" ? "admin role" : (r.c.id === "del" ? "irreversible" : "no money moves yet")), x + 14, y + 62, 13.5, C.ink, 600, "left", C.mono, w - 28);
  }
  function keyShape(ctx, x, y, ang, color, len) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
    ctx.fillStyle = color; ctx.strokeStyle = color; ctx.lineWidth = 6; ctx.lineCap = "round";
    ctx.beginPath(); ctx.arc(0, -len - 12, 12, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.moveTo(0, -len); ctx.lineTo(0, 0); ctx.stroke();
    ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(0, -8); ctx.lineTo(8, -8); ctx.moveTo(0, -18); ctx.lineTo(6, -18); ctx.stroke();
    ctx.fillStyle = C.paper; ctx.beginPath(); ctx.arc(0, -len - 12, 4.5, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  function slot(ctx, x, y, active, lbl1, lbl2, color, faded, above) {
    ctx.save(); if (faded) ctx.globalAlpha = 0.35;
    ctx.fillStyle = C.sheet; M.roundRect(ctx, x - 19, y - 28, 38, 56, 9); ctx.fill();
    ctx.strokeStyle = active ? color : C.rule2; ctx.lineWidth = active ? 3 : 1.5; ctx.stroke();
    ctx.fillStyle = C.ink; ctx.beginPath(); ctx.arc(x, y - 6, 6, 0, Math.PI * 2); ctx.fill(); ctx.fillRect(x - 2.5, y - 4, 5, 18);
    ctx.restore();
  }
  function draw() {
    if (!G) layout();
    var ctx = G.ctx, W = G.w, H = G.h, L = G.L, nar = G.nar, on = st.mode === "on", ind = st.chan === "ind";
    var t = st.started ? st.t : -1, k = st.started ? at(t) : -1, cur = k >= 0 ? R[k] : null, u = cur ? Math.max(0, Math.min(1, (t - cur.t0) / cur.dur)) : 0;
    var endState = st.started && t >= R[R.length - 1].t0 + R[R.length - 1].dur;
    if (endState) { var lastA = null; R.forEach(function (x) { if (x.attack) lastA = x; }); cur = lastA || cur; u = 1; }
    ctx.clearRect(0, 0, W, H);
    var c = counts(st.started ? t : -1);
    var t1 = on ? "Motif on" : "Motif off", t2 = on ? (ind ? "two keys, the second on its own channel" : "two keys, both on the request's channel") : "one key: the agent and one approval";
    var clk = st.started ? "Day " + Math.max(1, Math.ceil((cur ? cur.day : 0) + 0.001)) + " · " + M.int(c.req) + " of " + N + " requests" : "";
    if (!nar) { text(ctx, t1 + ": " + t2, 20, 28, 17, on ? (ind ? C.teal : C.amberInk) : C.red, 650, "left"); if (clk) text(ctx, clk, W - 22, 28, 16, C.ink, 600, "right", C.mono); }
    else { text(ctx, t1, W / 2, 18, 16, on ? C.teal : C.red, 700); text(ctx, t2, W / 2, 40, 15, on ? (ind ? C.teal : C.amberInk) : C.red, 600, "center", null, W - 20); if (clk) text(ctx, clk, W / 2, 62, 14.5, C.ink, 600, "center", C.mono); }
    // incoming requests
    text(ctx, "Incoming requests", L.ix, L.iy - 4, 15, C.ink, 650, "left");
    var start = st.started ? (endState ? R.length : k + 1) : 0, shown = 0;
    for (var j = start; j < R.length && shown < L.cards; j++, shown++) card(ctx, L.ix, L.iy + 12 + shown * (L.ch + 10), L.iw, L.ch, R[j], false);
    if (!shown) text(ctx, "The month's requests are done.", L.ix, L.iy + 40, 15, C.ink2, 500, "left");
    // the vault
    var cx = L.cx, cy = L.cy, Rr = L.R;
    var stage = !cur ? 0 : (u < 0.22 ? 0 : u < 0.45 ? 1 : u < 0.7 ? 2 : 3);
    var k1t = cur && stage >= 1, k2t = cur && on && stage >= 2 && !cur.glass;
    var opens = cur && (cur.attack ? cur.thru : !cur.held) && stage >= 3;
    var refused = cur && stage >= (cur.attack && !cur.k1 ? 2 : 3) && !opens;
    ctx.fillStyle = C.sheet2; ctx.beginPath(); ctx.arc(cx, cy, Rr + 14, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = C.rule2; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = C.graySoft; ctx.beginPath(); ctx.arc(cx, cy, Rr, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = opens ? (cur.attack ? C.red : C.teal) : (refused ? C.teal : C.gray); ctx.lineWidth = opens || refused ? 5 : 3; ctx.stroke();
    // rivets
    for (var q = 0; q < 12; q++) { var a = q / 12 * Math.PI * 2; ctx.fillStyle = C.gray; ctx.beginPath(); ctx.arc(cx + Math.cos(a) * (Rr - 12), cy + Math.sin(a) * (Rr - 12), 3, 0, Math.PI * 2); ctx.fill(); }
    // wheel turns when the door opens
    var wa = opens ? (u - 0.7) / 0.3 * Math.PI * 0.9 : 0, wy = cy + Rr * 0.32, wr = Rr * 0.3;
    ctx.save(); ctx.translate(cx, wy); ctx.rotate(wa); ctx.strokeStyle = C.ink2; ctx.lineWidth = 5; ctx.lineCap = "round";
    ctx.beginPath(); ctx.arc(0, 0, wr, 0, Math.PI * 2); ctx.stroke();
    for (q = 0; q < 6; q++) { a = q / 6 * Math.PI * 2; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.cos(a) * (wr + 10), Math.sin(a) * (wr + 10)); ctx.stroke(); }
    ctx.fillStyle = C.ink2; ctx.beginPath(); ctx.arc(0, 0, 7, 0, Math.PI * 2); ctx.fill(); ctx.restore();
    // two slots
    var s1x = cx - Rr * 0.38, s2x = cx + Rr * 0.38, sy = cy - Rr * 0.3;
    slot(ctx, s1x, sy, k1t, "", "", C.amber, false);
    slot(ctx, s2x, sy, k2t, "", "", C.teal, !on);
    var fs = nar ? 14 : 15;
    text(ctx, "Key 1", s1x - 28, cy - Rr - 46, fs, C.amberInk, 700, "center");
    text(ctx, "agent + requester", s1x - 28, cy - Rr - 27, 13.5, C.ink2, 500, "center");
    text(ctx, on ? "Key 2" : "No second key", s2x + 28, cy - Rr - 46, fs, on ? C.teal : C.faint, 700, "center");
    text(ctx, on ? "a different person" : "one approval opens it", s2x + 28, cy - Rr - 27, 13.5, C.ink2, 500, "center");
    if (k1t) keyShape(ctx, s1x, sy + 8, stage >= 2 ? -0.5 : 0, C.amber, 30);
    if (k2t && (cur.attack ? cur.k2 || !cur.k1 : !cur.held) && cur.k1) keyShape(ctx, s2x, sy + 8, stage >= 3 ? 0.5 : 0, C.teal, 30);
    // the second key's channel
    if (on) {
      var lx = nar ? cx : s2x + 20, ly = nar ? cy + Rr + 44 : cy + Rr + 40;
      ctx.save(); ctx.strokeStyle = ind ? C.teal : C.red; ctx.lineWidth = 2; ctx.setLineDash(ind ? [] : [6, 5]);
      ctx.beginPath(); ctx.moveTo(s2x, sy + 30); ctx.quadraticCurveTo(s2x + Rr * 0.55, cy + Rr * 0.6, lx, ly - 14); ctx.stroke(); ctx.restore();
      text(ctx, ind ? "call-back to the number on file" : "reply on the same thread", lx, ly, 14.5, ind ? C.teal : C.red, 650, "center", null, nar ? W - 24 : 280);
    }
    // the current request and its verdict
    var vy = nar ? cy + Rr + (on ? 74 : 46) : cy + Rr + (on ? 72 : 46);
    if (cur && st.started) {
      text(ctx, cur.label + (cur.amt ? " · " + M.money0(cur.amt * 100) : ""), cx, vy, nar ? 15 : 16, C.ink, 650, "center", null, nar ? W - 20 : 420);
      var vt = "", vc = C.ink2;
      if (stage >= 3 || refused) {
        if (cur.attack) { vt = cur.thru ? "Opened. Attack got through: " + cur.c.how : "Stopped: " + cur.why; vc = cur.thru ? C.red : C.teal; }
        else { vt = cur.glass ? "Break-glass: one key now, reviewed in the morning" : (cur.held ? "Held: the call-back didn't reach anyone today" : "Opened: genuine request"); vc = cur.held || cur.glass ? C.amberInk : C.ink2; }
      } else vt = stage >= 2 && on ? "Waiting for the second key" : "Checking";
      wrap(ctx, vt, cx, vy + 25, nar ? W - 28 : 520, 14.5, vc, 600, 20);
    } else if (!st.started) {
      text(ctx, "Press Play to run the month: " + N + " requests", cx, vy, nar ? 15 : 16, C.ink, 650);
    }
    // trays
    var trays = [["Done", M.int(c.req - c.att), "genuine requests", C.ink2], ["Stopped", M.int(c.stop), "attacks stopped", C.teal], ["Got through", M.int(c.thru), usd(c.usd) + " lost", C.red]];
    if (!nar) {
      trays.forEach(function (tr, i) {
        var y = L.ty + i * 124;
        ctx.fillStyle = i === 2 && c.thru ? C.redSoft : (i === 1 && c.stop ? C.tealSoft : C.sheet); M.roundRect(ctx, L.tx, y, L.tw, 108, 12); ctx.fill();
        ctx.strokeStyle = C.rule2; ctx.lineWidth = 1.2; ctx.stroke();
        text(ctx, tr[0], L.tx + 16, y + 24, 15, C.ink, 650, "left");
        text(ctx, tr[1], L.tx + 16, y + 62, 30, tr[3], 650, "left", C.mono);
        text(ctx, tr[2], L.tx + L.tw - 16, y + 88, 14, tr[3], 600, "right", null, L.tw - 30);
      });
    } else {
      var tw = (W - 24 - 16) / 3;
      trays.forEach(function (tr, i) {
        var x = 12 + i * (tw + 8), y = L.ty;
        ctx.fillStyle = i === 2 && c.thru ? C.redSoft : (i === 1 && c.stop ? C.tealSoft : C.sheet); M.roundRect(ctx, x, y, tw, 112, 12); ctx.fill();
        ctx.strokeStyle = C.rule2; ctx.lineWidth = 1.2; ctx.stroke();
        text(ctx, tr[0], x + tw / 2, y + 20, 14, C.ink, 650, "center", null, tw - 12);
        text(ctx, tr[1], x + tw / 2, y + 54, 26, tr[3], 650, "center", C.mono);
        text(ctx, i === 2 ? usd(c.usd) : (i === 1 ? "attacks" : "genuine"), x + tw / 2, y + 90, 13.5, tr[3], 600, "center", null, tw - 12);
      });
      text(ctx, "Added wait for genuine requests: " + M.int(c.wait) + " h", W / 2, L.ty + 140, 14.5, C.ink2, 600, "center", null, W - 24);
    }
    if (!nar) text(ctx, "Added wait for genuine requests: " + M.int(c.wait) + " hours", L.ix, L.iy + 12 + L.cards * (L.ch + 10) + 14, 14.5, C.ink2, 600, "left");
    cnt.req.textContent = M.int(c.req); cnt.att.textContent = M.int(c.att); cnt.stop.textContent = M.int(c.stop); cnt.thru.textContent = M.int(c.thru);
    cnt.usd.textContent = usd(c.usd); cnt.wait.textContent = M.int(c.wait) + " h";
    panels(st.started ? t : -1, endState);
  }

  /* ---------- panels: the log and the latest attack, step by step ---------- */
  var logBody = document.querySelector("#tk-log tbody"), story = document.getElementById("tk-story"), lastKey = "";
  function keysTxt(x) { var on = st.mode === "on"; if (!on) return "1"; if (x.glass) return "1 + review"; return "2"; }
  function panels(t, endState) {
    var key = st.mode + st.chan + "|" + at(Math.max(0, t)) + "|" + (st.started ? 1 : 0) + (endState ? "e" : "");
    if (key === lastKey) return; lastKey = key;
    var done = st.started ? R.filter(function (x) { return x.t0 + x.dur * 0.72 <= t; }) : [];
    var rows = done.filter(function (x) { return x.attack || x.glass || x.held; }).slice(-6).reverse();
    var lastLegit = done.filter(function (x) { return !x.attack && !x.glass && !x.held; }).slice(-1);
    rows = rows.concat(lastLegit).sort(function (a, b) { return b.t0 - a.t0; }).slice(0, 7);
    logBody.innerHTML = rows.length ? rows.map(function (x) {
      var cls = x.attack ? (x.thru ? "bad" : "ref") : "ok";
      var res = x.attack ? (x.thru ? "Attack got through" + (x.amt ? ": " + M.money0(x.amt * 100) + " lost" : ": admin granted") : "Attack stopped") : (x.glass ? "Break-glass, reviewed next morning" : (x.held ? "Genuine, held a day" : "Genuine, done"));
      return "<tr class='" + cls + "'><td class=k>Day&nbsp;" + Math.ceil(x.day) + "</td><td>" + x.label + "</td><td class='hide-sm k'>" + x.from + "</td><td class=n>" + keysTxt(x) + "</td><td>" + res + "</td></tr>";
    }).join("") : '<tr class="empty"><td colspan="5" class="note">' + (st.started ? "The first requests are coming in." : "The log fills as the month runs. Attacks are always listed.") + "</td></tr>";
    var lastA = done.filter(function (x) { return x.attack; }).slice(-1)[0], on = st.mode === "on", ind = st.chan === "ind", h = "";
    if (!lastA) h = '<p class="note">' + (st.started ? "No attack yet this month." : "About one request in twelve is an attack at the default rate. Each one gets a slow, close look when it reaches the vault.") + "</p>";
    else {
      var a = lastA.c;
      h += '<div class="title">' + lastA.label + ", day " + Math.ceil(lastA.day) + "</div>";
      h += '<div class="att"><b>The request</b><span>From <span class="mono">' + lastA.from + "</span>: " + a.how + ".</span></div>";
      h += '<div class="att' + (lastA.k1 ? " bad" : " ref") + '"><b>Key 1</b><span>' + (a.id === "insider" ? "The requester approved it themselves." : (lastA.k1 ? "The agent's checks passed and the approver said yes, on the same email or call." : "The first approver spotted it.")) + "</span></div>";
      if (on && lastA.k1) h += '<div class="att' + (lastA.k2 ? " bad" : " ref") + '"><b>Key 2</b><span>' + (lastA.k2 ? (ind ? "Fooled anyway: the number on file had been changed last month." : "A second person said yes, on the attacker's own thread. Two keys, one channel.") : (ind ? a.stop[0].toUpperCase() + a.stop.slice(1) + "." : "The second approver spotted it on the thread.")) + "</span></div>";
      else if (!on && lastA.k1) h += '<div class="att bad"><b>Key 2</b><span>There isn\'t one.</span></div>';
      h += '<div class="verdict ' + (lastA.thru ? "bad" : "good") + '">' + (lastA.thru ? (lastA.amt ? M.money0(lastA.amt * 100) + " left the account." : "An attacker now has admin rights.") : "Stopped" + (lastA.amt ? ": " + M.money0(lastA.amt * 100) + " stayed home." : ".")) + "</div>";
    }
    story.innerHTML = h;
  }

  /* ---------- loop ---------- */
  var lp = M.loop(function (dt) { st.t += dt; if (st.t >= st.end) { st.t = st.end; finish(); draw(); return false; } draw(); });
  function setPlay(s) { playBtn.textContent = s; }
  var runs = [], runsBody = document.querySelector("#tk-runs tbody");
  function finish() {
    if (st.done) return; st.done = true; setPlay("Replay");
    var c = counts(Infinity);
    runs.unshift({ mode: st.mode, chan: st.chan, rate: st.rate, c: c }); runs = runs.slice(0, 6);
    runsBody.innerHTML = runs.map(function (r) {
      var md = r.mode === "off" ? '<span class="bad">off</span>' : '<span class="good">on</span> · ' + (r.chan === "ind" ? "own channel" : "same channel");
      return "<tr><td>" + md + "</td><td class='n hide-sm'>" + Math.round(r.rate * 100) + "%</td><td class=n>" + M.int(r.c.att) + "</td><td class=n>" + M.int(r.c.stop) + "</td><td class=n>" + M.int(r.c.thru) + "</td><td class=n>" + usdFull(r.c.usd) + "</td><td class='n hide-sm'>" + M.int(r.c.wait) + " h</td></tr>";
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

  var chanSeg = el("[data-ctl=chan]");
  function syncChan() { var off = st.mode !== "on"; chanSeg.querySelectorAll("button").forEach(function (b) { b.disabled = off; }); chanSeg.closest(".ctl").classList.toggle("dim", off); }
  M.bindSeg(el("[data-ctl=mode]"), function (v) { st.mode = v; syncChan(); reset(false); });
  M.bindSeg(chanSeg, function (v) { st.chan = v; reset(false); });
  M.bindRange(el("[data-ctl=rate]"), el("[data-out=rate]"), function (v) { return v + "%"; }, function (v) { st.rate = v / 100; reset(false); });
  window.addEventListener("resize", function () { var w = canvas.parentNode.clientWidth; if (G && Math.abs(w - G.w) > 2) { layout(); draw(); } });
  window.addEventListener("motifs:theme", function () { C = M.colors(); lastKey = ""; draw(); });

  syncChan(); compute(); layout();
  if (M.reduced) { st.t = st.end; st.started = true; finish(); setPlay("Run again"); }
  draw();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { draw(); });
  window.__tk = {
    st: st,
    seek: function (t) { lp.pause(); st.started = true; st.t = Math.min(t, st.end); if (st.t >= st.end) finish(); lastKey = ""; draw(); },
    set: function (sel, v) { var e = el(sel); if (e.tagName === "INPUT") { e.value = v; e.dispatchEvent(new Event("input")); } else el(sel + ' [data-v="' + v + '"]').click(); },
    attackAt: function (n) { var a = R.filter(function (x) { return x.attack; }); var x = a[Math.min(n, a.length - 1)]; return x ? x.t0 + x.dur * 0.85 : 0; },
    stats: function () { var c = counts(Infinity); return { list: R.filter(function (x) { return x.attack; }).map(function (x) { return x.c.id + "/d" + Math.ceil(x.day) + (x.thru ? "/THRU" : ""); }).join(" "), requests: c.req, attacks: c.att, stopped: c.stop, through: c.thru, lost: c.usd, wait: Math.round(c.wait), glass: c.glass, held: c.held, end: +st.end.toFixed(1) }; }
  };
})();
