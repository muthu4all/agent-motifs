/* M2 · Once-Only Key · simulation
   A payment agent behind an at-least-once queue. Copies of the same request come from queue redelivery
   and from agent retries after a timeout; the same invoice can also be resent upstream as a new message.
   Motif off: every copy that reaches the ledger is paid. Motif on: each request carries a key; the ledger
   refuses a second use and returns the first result. The key can be built from the business intent or
   from the message ID, to show why the choice matters. Seeded; every number is illustrative. */
(function () {
  "use strict";
  var M = window.Motifs, root = document.getElementById("sim-ook");
  if (!M || !root) return;

  var SEED = 4471, MAX = 600, RUN = "RUN-2026-12-07";
  var PAYEES = [["Harbor Steel", "Rotterdam"], ["Kestrel Fasteners", "Toronto"], ["Marula Textiles", "Nairobi"], ["Ponte Ceramics", "São Paulo"],
    ["Lumen Optics", "Singapore"], ["Copperline Cable", "Austin"], ["Brightwater Foods", "Sydney"], ["Vela Logistics", "Lisbon"],
    ["Northgate Paper", "Manchester"], ["Sakura Components", "Osaka"], ["Atlas Valves", "Monterrey"], ["Fjord Freight", "Bergen"]];

  var REQ = (function () {
    var r = M.rng(SEED), out = [];
    for (var i = 0; i < MAX; i++) {
      var p = r.pick(PAYEES), amt = Math.round(r.logn(300, 48000) * 100);
      if (r.chance(0.6)) amt = Math.round(amt / 1000) * 1000;
      var inv = "INV-" + (4400 + i * 7 + r.int(0, 6));
      out.push({ i: i, inv: inv, payee: p[0], city: p[1], amt: amt,
        msg: "msg-" + M.hex(M.hash("m" + i + SEED), 6), msg2: "msg-" + M.hex(M.hash("r" + i + SEED), 6),
        key: "k-" + M.hex(M.hash(inv + "|" + p[0] + "|" + amt + "|USD|" + RUN), 8),
        uRetry: r(), retryKind: r.chance(0.5) ? "redeliver" : "agent", retryDelay: 1.2 + r() * 1.2,
        uResend: r(), resendDelay: 2.6 + r() * 2.6 });
    }
    return out;
  })();

  var st = { mode: "off", key: "intent", N: 150, retry: 0.10, resend: 0.03, t: 0, done: false, started: false };
  var el = function (s) { return root.querySelector(s); };
  var canvas = el("canvas"), G = null, C = M.colors();
  var cnt = { req: el("[data-c=req]"), retry: el("[data-c=retry]"), dup: el("[data-c=dup]"), usd: el("[data-c=usd]"), ref: el("[data-c=ref]") };
  var playBtn = el("[data-act=play]"), resetBtn = el("[data-act=reset]");
  var SPAN = 15, SEG = 0.75;

  function path(kind) { // station names along the way
    var on = st.mode === "on";
    var p = kind === "agent" ? ["agent"] : ["queue", "agent"];
    if (on) p.push("key");
    p.push("api", "ledger");
    return p;
  }

  var MSGS = [], LEDGER = [];
  function compute() {
    MSGS = [];
    for (var i = 0; i < st.N; i++) {
      var q = REQ[i], t0 = i * SPAN / st.N;
      MSGS.push({ q: q, kind: "orig", msg: q.msg, t0: t0 });
      if (q.uRetry < st.retry) MSGS.push({ q: q, kind: q.retryKind, msg: q.msg, t0: t0 + q.retryDelay + (q.retryKind === "agent" ? SEG : 0) });
      if (q.uResend < st.resend) MSGS.push({ q: q, kind: "resend", msg: q.msg2, t0: t0 + q.resendDelay });
    }
    MSGS.forEach(function (m) {
      m.path = path(m.kind); m.dur = (m.path.length - 1) * SEG; m.arr = m.t0 + m.dur;
      m.k = st.mode === "on" ? (st.key === "intent" ? m.q.key : m.msg) : null;
      m.jit = (M.hash(m.q.inv + m.kind) % 11) - 5;
    });
    var order = MSGS.slice().sort(function (a, b) { return a.arr - b.arr; }), seenKey = {}, paidReq = {};
    LEDGER = [];
    order.forEach(function (m) {
      var first = !paidReq[m.q.i];
      if (st.mode === "on" && seenKey[m.k]) { m.res = "refused"; m.first = seenKey[m.k]; }
      else { m.res = first ? "paid" : "twice"; m.ref = "PAY-" + M.hex(M.hash(m.q.inv + m.arr), 5).toUpperCase(); if (st.mode === "on") seenKey[m.k] = m; paidReq[m.q.i] = paidReq[m.q.i] || m; m.first = paidReq[m.q.i]; }
      LEDGER.push(m);
    });
    st.end = Math.max.apply(null, MSGS.map(function (m) { return m.arr; })) + 1.4;
  }

  function counts(t) {
    var c = { req: 0, retry: 0, dup: 0, usd: 0, ref: 0, paid: 0 };
    MSGS.forEach(function (m) {
      if (m.t0 <= t) { if (m.kind === "orig") c.req++; else c.retry++; }
      if (m.arr <= t) { if (m.res === "twice") { c.dup++; c.usd += m.q.amt; } else if (m.res === "refused") c.ref++; else c.paid++; }
    });
    return c;
  }

  /* ---------- layout & drawing ---------- */
  function layout() {
    var w = canvas.parentNode.clientWidth, nar = w < 640, on = st.mode === "on";
    G = M.fit(canvas, nar ? 600 : 336);
    var W = G.w, S = {};
    if (!nar) {
      var y = 176;
      S.queue = [W * 0.08, y]; S.agent = [W * 0.28, y];
      if (on) { S.key = [W * 0.48, y]; S.api = [W * 0.66, y]; } else { S.api = [W * 0.58, y]; }
      S.ledger = [W * 0.87, y];
    } else {
      var x = W / 2;
      S.queue = [x, 64]; S.agent = [x, 168];
      if (on) { S.key = [x, 266]; S.api = [x, 348]; } else { S.api = [x, 300]; }
      S.ledger = [x, 488];
    }
    G.S = S; G.nar = nar;
  }
  function text(ctx, s, x, y, size, color, weight, align, font) { ctx.font = (weight || 600) + " " + size + "px " + (font || C.sans); ctx.fillStyle = color; ctx.textAlign = align || "center"; ctx.textBaseline = "middle"; ctx.fillText(s, x, y); }
  function box(ctx, x, y, w, h, fill, stroke, lw, dash) { M.roundRect(ctx, x - w / 2, y - h / 2, w, h, 10); ctx.fillStyle = fill; ctx.fill(); ctx.lineWidth = lw || 2; ctx.strokeStyle = stroke; if (dash) ctx.setLineDash(dash); ctx.stroke(); ctx.setLineDash([]); }

  function draw() {
    if (!G) layout();
    var ctx = G.ctx, W = G.w, H = G.h, S = G.S, on = st.mode === "on", nar = G.nar, t = st.t;
    ctx.clearRect(0, 0, W, H);
    var title = on ? (st.key === "intent" ? "Motif on: one key per business intent" : "Motif on, key = message ID") : "Motif off: no key, every copy is paid";
    text(ctx, title, nar ? W / 2 : 20, nar ? 16 : 30, nar ? 15 : 17, on ? C.teal : C.red, 650, nar ? "center" : "left");
    var LW = nar ? Math.min(300, W - 40) : 170, LH = nar ? 140 : 190, Lx = S.ledger[0], Ly = S.ledger[1];
    var half = { queue: nar ? [75, 26] : [56, 35], agent: 42, key: nar ? [110, 26] : [64, 35], api: nar ? [90, 26] : [62, 35], ledger: [LW / 2, LH / 2] };
    function ext(n, ux, uy) { var z = half[n]; if (typeof z === "number") return z + 4; return Math.min(Math.abs(ux) > 1e-6 ? z[0] / Math.abs(ux) : 1e9, Math.abs(uy) > 1e-6 ? z[1] / Math.abs(uy) : 1e9) + 5; }
    var order = ["queue", "agent"].concat(on ? ["key"] : []).concat(["api", "ledger"]);
    for (var k = 0; k < order.length - 1; k++) {
      var A = order[k], B = order[k + 1], a = S[A], b = S[B], dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy), ux = dx / d, uy = dy / d;
      var ra = ext(A, ux, uy), rb = ext(B, ux, uy) + (B === "ledger" && on ? 12 : 2);
      M.arrow(ctx, a[0] + ux * ra, a[1] + uy * ra, b[0] - ux * rb, b[1] - uy * rb, A === "agent" ? C.amber : C.ink2, 2);
    }
    function loopArc(p, hw, label) {
      ctx.save(); ctx.strokeStyle = C.red; ctx.lineWidth = 2; ctx.setLineDash([5, 5]); ctx.beginPath();
      if (!nar) { ctx.moveTo(p[0] - 20, p[1] - 44); ctx.bezierCurveTo(p[0] - 40, p[1] - 100, p[0] + 40, p[1] - 100, p[0] + 20, p[1] - 44); }
      else { ctx.moveTo(p[0] + hw + 2, p[1] - 14); ctx.bezierCurveTo(p[0] + hw + 46, p[1] - 30, p[0] + hw + 46, p[1] + 30, p[0] + hw + 2, p[1] + 14); }
      ctx.stroke(); ctx.restore();
      if (!nar) text(ctx, label, p[0], p[1] - 104, 14, C.red, 600);
      else text(ctx, label, p[0] + hw + 30, p[1] + 38, 13.5, C.red, 600);
    }
    loopArc(S.queue, half.queue[0], "redelivers"); loopArc(S.agent, 42, nar ? "retries" : "retries on timeout");
    // messages, drawn under the nodes so they pass behind them
    var gate = nar ? [Lx, Ly - LH / 2 - 18] : [Lx - LW / 2 - 20, Ly];
    var after = [];
    MSGS.forEach(function (m) {
      var x, y, f = (t - m.t0) / m.dur;
      if (f <= 0) return;
      if (f >= 1) { after.push(m); return; }
      var pts = m.path.map(function (n) { return S[n]; });
      pts[pts.length - 1] = gate;
      var n = pts.length - 1, seg = Math.min(n - 1, Math.floor(f * n)), u2 = M.ease(f * n - seg);
      x = M.lerp(pts[seg][0], pts[seg + 1][0], u2); y = M.lerp(pts[seg][1], pts[seg + 1][1], u2);
      if (nar) x += m.jit * 3; else y += m.jit * 3;
      var ki = m.path.indexOf("key");
      drawMsg(ctx, x, y, m, false, 0, on && ki >= 0 && seg >= ki);
    });
    // nodes
    box(ctx, S.queue[0], S.queue[1], half.queue[0] * 2, half.queue[1] * 2, C.graySoft, C.gray, 2);
    text(ctx, "Queue", S.queue[0], S.queue[1], 16, C.ink, 650);
    ctx.beginPath(); ctx.arc(S.agent[0], S.agent[1], 42, 0, Math.PI * 2); ctx.fillStyle = C.amberSoft; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = C.amber; ctx.stroke();
    text(ctx, "AI agent", S.agent[0], S.agent[1], 16, C.amberInk, 700);
    if (on) {
      box(ctx, S.key[0], S.key[1], half.key[0] * 2, half.key[1] * 2, C.tealSoft, C.teal, 2.5);
      if (nar) text(ctx, st.key === "intent" ? "Key from intent" : "Key = message ID", S.key[0], S.key[1], 15, C.teal, 650);
      else { text(ctx, st.key === "intent" ? "Key from" : "Key =", S.key[0], S.key[1] - 10, 15, C.teal, 650); text(ctx, st.key === "intent" ? "intent" : "message ID", S.key[0], S.key[1] + 11, 15, C.teal, 650); }
    }
    box(ctx, S.api[0], S.api[1], half.api[0] * 2, half.api[1] * 2, C.graySoft, C.gray, 2);
    if (nar) text(ctx, "Payments API", S.api[0], S.api[1], 15, C.ink, 650);
    else { text(ctx, "Payments", S.api[0], S.api[1] - 10, 15, C.ink, 650); text(ctx, "API", S.api[0], S.api[1] + 11, 15, C.ink, 650); }
    var c = counts(t), flash = 0;
    LEDGER.forEach(function (m) { if (m.res === "twice" && t >= m.arr && t < m.arr + 0.8) flash = Math.max(flash, 1 - (t - m.arr) / 0.8); });
    box(ctx, Lx, Ly, LW, LH, C.graySoft, flash ? C.red : C.gray, flash ? 2 + 4 * flash : 2);
    text(ctx, "Ledger", Lx, Ly - LH / 2 + 22, 16, C.ink, 650);
    text(ctx, "system of record", Lx, Ly - LH / 2 + 42, 13.5, C.ink2, 500);
    text(ctx, "Paid " + M.int(c.paid), Lx, Ly + (nar ? 2 : -2), 19, C.ink, 600, "center", C.mono);
    text(ctx, "Paid twice " + M.int(c.dup), Lx, Ly + 27, 17, c.dup ? C.red : C.ink2, 650, "center", C.mono);
    if (on) {
      text(ctx, "Refused " + M.int(c.ref), Lx, Ly + (nar ? 51 : 54), 17, C.teal, 650, "center", C.mono);
      ctx.fillStyle = C.teal;
      if (!nar) ctx.fillRect(Lx - LW / 2 - 9, Ly - LH / 2 + 8, 6, LH - 16); else ctx.fillRect(Lx - LW / 2 + 8, Ly - LH / 2 - 9, LW - 16, 6);
    }
    // what happens at the ledger, drawn on top
    after.forEach(function (m) {
      var dt = t - m.arr;
      if (m.res === "refused" && dt < 1.3) {
        drawMsg(ctx, gate[0], gate[1], m, true, dt);
        var u = Math.min(1, dt / 1.1), a = S.agent, ay = a[1] + (nar ? 0 : 44), ax = a[0] - (nar ? 44 : 0);
        var cx = nar ? 8 : (gate[0] + a[0]) / 2, cy = nar ? (gate[1] + a[1]) / 2 : Math.min(H - 40, Ly + 110);
        ctx.save(); ctx.strokeStyle = C.teal; ctx.lineWidth = 1.5; ctx.setLineDash([4, 5]); ctx.globalAlpha = 1 - u * 0.6;
        ctx.beginPath(); ctx.moveTo(gate[0], gate[1]); ctx.quadraticCurveTo(cx, cy, ax, ay); ctx.stroke(); ctx.restore();
        var bx = (1 - u) * (1 - u) * gate[0] + 2 * (1 - u) * u * cx + u * u * ax, by = (1 - u) * (1 - u) * gate[1] + 2 * (1 - u) * u * cy + u * u * ay;
        ctx.beginPath(); ctx.arc(bx, by, 6, 0, Math.PI * 2); ctx.fillStyle = C.teal; ctx.fill();
      } else if (m.res === "twice" && dt < 1.1) {
        text(ctx, "+" + M.money0(m.q.amt) + " paid twice", Lx, Ly - LH / 2 - (nar ? 40 : 16) - dt * 20, 15, C.red, 700, "center", C.mono);
      }
    });
    if (!st.started && !M.reduced) text(ctx, "Press Play to send " + M.int(st.N) + " payment requests", nar ? W / 2 : W * 0.38, nar ? H - 40 : H - 44, 16, C.ink2, 500);
    if (!nar) text(ctx, "Solid: first attempt · dashed: a copy (retry, redelivery or resend) · teal stripe: carries a key", 20, H - 14, 14, C.ink2, 500, "left");
    else text(ctx, "Dashed: a copy · teal stripe: has a key", W / 2, H - 12, 14, C.ink2, 500);
    cnt.req.textContent = M.int(c.req); cnt.retry.textContent = M.int(c.retry); cnt.dup.textContent = M.int(c.dup); cnt.usd.textContent = M.money0(c.usd); cnt.ref.textContent = M.int(c.ref);
    ledgerPanel(t);
  }
  function drawMsg(ctx, x, y, m, refused, dt, keyed) {
    var w = 46, h = 22, copy = m.kind !== "orig";
    M.roundRect(ctx, x - w / 2, y - h / 2, w, h, 4);
    ctx.fillStyle = C.sheet; ctx.fill();
    ctx.lineWidth = 1.6; ctx.strokeStyle = refused ? C.red : C.ink2; if (copy) ctx.setLineDash([4, 3]); ctx.stroke(); ctx.setLineDash([]);
    text(ctx, m.q.inv.slice(4), x, y + 0.5, 12.5, C.ink, 600, "center", C.mono);
    if (keyed || refused) { ctx.fillStyle = C.teal; ctx.fillRect(x - w / 2 + 3, y + h / 2 - 4, w - 6, 3); }
    if (refused) {
      ctx.save(); ctx.strokeStyle = C.red; ctx.lineWidth = 3; ctx.globalAlpha = Math.max(0.2, 1 - dt / 1.3);
      ctx.beginPath(); ctx.moveTo(x - 9, y - 18); ctx.lineTo(x + 9, y - 30); ctx.moveTo(x + 9, y - 18); ctx.lineTo(x - 9, y - 30); ctx.stroke(); ctx.restore();
    }
  }

  /* ---------- ledger panel and the latest duplicate ---------- */
  var ledBody = document.querySelector("#ook-ledger tbody"), keyHead = document.querySelector("#ook-ledger [data-col=key]"), lastShown = -1, explain = document.getElementById("ook-explain");
  function ledgerPanel(t) {
    var arrived = LEDGER.filter(function (m) { return m.arr <= t; });
    if (arrived.length === lastShown) return; lastShown = arrived.length;
    var on = st.mode === "on";
    keyHead.style.display = on ? "" : "none";
    var rows = arrived.slice(-7).reverse().map(function (m) {
      var cls = m.res === "twice" ? "bad" : (m.res === "refused" ? "ref" : "ok");
      var status = m.res === "paid" ? "Paid" : (m.res === "twice" ? "Paid again" : "Refused, gave " + m.first.ref);
      var kind = { orig: "", redeliver: " (redelivered)", agent: " (agent retry)", resend: " (resent upstream)" }[m.kind];
      return '<tr class="' + cls + '"><td class=k>' + m.q.inv + '</td><td class=hide-sm>' + m.q.payee + kind + '</td><td class=n>' + M.money(m.q.amt) + "</td>" + (on ? "<td class='k hide-sm'>" + m.k + "</td>" : "") + "<td>" + status + "</td></tr>";
    });
    ledBody.innerHTML = rows.length ? rows.join("") : '<tr class="empty"><td colspan="5" class="note">The ledger fills as requests arrive.</td></tr>';
    var dupes = arrived.filter(function (m) { return m.res !== "paid"; });
    if (!dupes.length) { explain.innerHTML = '<p class="note">No duplicate has reached the ledger yet. When one does, it is explained here.</p>'; return; }
    var d = dupes[dupes.length - 1], f = d.first;
    var why = { redeliver: "The queue never got an acknowledgment, so it delivered the message again.", agent: "The agent's call timed out while the payment was still going through, so it called again.", resend: "The same invoice came in a second time as a new message, with a new message ID." }[d.kind];
    var h = '<div class="title">' + d.q.inv + " · " + d.q.payee + ", " + d.q.city + " · " + M.money(d.q.amt) + "</div><p>" + why + "</p>";
    function att(lbl, m, res, cls) { return '<div class="att ' + cls + '"><b>' + lbl + '</b><span>message <span class=mono>' + m.msg + "</span></span>" + (on ? "<span>key <span class=mono>" + m.k + "</span></span>" : "") + "<span>" + res + "</span></div>"; }
    h += att("First attempt", f, "Paid, " + f.ref, "") + att("The copy", d, d.res === "twice" ? "Paid again" : "Refused, the ledger gave back " + f.ref, d.res === "twice" ? "bad" : "ref");
    if (d.res === "twice") h += '<div class="verdict bad">' + (on ? "The key came from the message ID, and a resent invoice has a new message ID. Same intent, new key, paid twice." : "No key, so the ledger can't tell this copy from a new payment.") + "</div>";
    else h += '<div class="verdict good">Same key, so the ledger refused the copy and returned the first result. The agent reads it as success and moves on.</div>';
    explain.innerHTML = h;
  }

  /* ---------- loop ---------- */
  var lp = M.loop(function (dt) { st.t += dt; if (st.t >= st.end) { st.t = st.end; finish(); draw(); return false; } draw(); });
  function setPlay(s) { playBtn.textContent = s; }
  var runs = [], runsBody = document.querySelector("#ook-runs tbody");
  function finish() {
    if (st.done) return; st.done = true; setPlay("Replay");
    var c = counts(st.end);
    runs.unshift({ mode: st.mode, key: st.key, N: st.N, retry: st.retry, resend: st.resend, c: c }); runs = runs.slice(0, 6);
    runsBody.innerHTML = runs.map(function (r) {
      var m = r.mode === "off" ? '<span class="bad">off</span>' : '<span class="good">on</span> · ' + (r.key === "intent" ? "intent" : "message ID");
      return "<tr><td>" + m + "</td><td class=n>" + M.int(r.N) + "</td><td class=n>" + Math.round(r.retry * 100) + "% / " + Math.round(r.resend * 100) + "%</td><td class=n>" + M.int(r.c.dup) + "</td><td class=n>" + M.money0(r.c.usd) + "</td><td class=n>" + M.int(r.c.ref) + "</td></tr>";
    }).join("");
  }
  function play() {
    if (st.done) reset(true);
    st.started = true;
    if (M.reduced) { st.t = st.end; finish(); draw(); return; }
    if (lp.playing) { lp.pause(); setPlay("Play"); } else { lp.play(); setPlay("Pause"); }
  }
  function reset(keep) { lp.pause(); st.t = 0; st.done = false; lastShown = -1; if (!keep) st.started = false; compute(); layout(); draw(); setPlay("Play"); }
  playBtn.addEventListener("click", play);
  resetBtn.addEventListener("click", function () { reset(false); });

  var keySeg = el("[data-ctl=key]");
  function syncKey() { keySeg.querySelectorAll("button").forEach(function (b) { b.disabled = st.mode !== "on"; }); }
  M.bindSeg(el("[data-ctl=mode]"), function (v) { st.mode = v; syncKey(); reset(false); });
  M.bindSeg(keySeg, function (v) { st.key = v; reset(false); });
  M.bindRange(el("[data-ctl=n]"), el("[data-out=n]"), function (v) { return M.int(v); }, function (v) { st.N = v; reset(false); });
  M.bindRange(el("[data-ctl=retry]"), el("[data-out=retry]"), function (v) { return v + "%"; }, function (v) { st.retry = v / 100; reset(false); });
  M.bindRange(el("[data-ctl=resend]"), el("[data-out=resend]"), function (v) { return v + "%"; }, function (v) { st.resend = v / 100; reset(false); });
  window.addEventListener("resize", function () { var w = canvas.parentNode.clientWidth; if (G && Math.abs(w - G.w) > 2) { layout(); draw(); } });
  window.addEventListener("motifs:theme", function () { C = M.colors(); lastShown = -1; draw(); });

  syncKey(); compute(); layout();
  if (M.reduced) { st.t = st.end; st.started = true; finish(); setPlay("Run again"); }
  draw();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { draw(); });
  window.__ook = { st: st, seek: function (t) { lp.pause(); st.started = true; st.t = Math.min(t, st.end); if (st.t >= st.end) finish(); lastShown = -1; draw(); }, set: function (sel, v) { el(sel + ' [data-v="' + v + '"]').click(); } };
})();
