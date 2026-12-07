/* M4 · Read-Back · simulation
   An AI agent works through a queue of booking updates on a 2009 outpatient screen with no API.
   Sometimes it slips: it clicks one row too low, the mobile field silently cuts what it typed, or the
   save never lands while the screen still shows the typed value. Reminders go out every hour from
   whatever the record holds. Motif off: slips reach the reminder run and surface days later.
   Motif on: after each save, code reads the stored record back and compares it with the intent;
   mismatches are rolled back and redone, or held for a person. The read-back can also be pointed at
   the agent's own screenshot, to show what that misses. Seeded; every number is illustrative. */
(function () {
  "use strict";
  var M = window.Motifs, root = document.getElementById("sim-rb");
  if (!M || !root) return;

  var SEED = 3207, MAX = 300, FIELD = 12, RB_SEC = 10, STEP = 120, FIX = 60, SCREEN_CATCH = 0.4;
  var FIRST = ["Ana", "Tomasz", "Grace", "Kenji", "Lena", "Omar", "Priya", "Mateo", "Ingrid", "Samuel", "Chloe", "Arjun", "Yara", "Daniel", "Fatima", "Liam",
    "Mei", "Noah", "Amara", "Lucas", "Sofia", "Ivan", "Hana", "Ethan", "Aisha", "Marco", "Nadia", "Oliver", "Zanele", "Rafael", "Elif", "Jonas"];
  var LAST = ["Ruiz", "Nowak", "Mensah", "Sato", "Okafor", "Haddad", "Raman", "Silva", "Berg", "Adeyemi", "Martin", "Mehta", "Costa", "Kim", "Zahra", "Byrne",
    "Lin", "Fischer", "Diallo", "Moreau", "Rossi", "Petrov", "Novak", "Brooks", "Bello", "Ferri", "Karim", "Grant", "Dube", "Ortiz", "Yilmaz", "Lund"];
  var CLINICS = ["Diabetes", "Cardiology", "Pediatrics", "Orthopedics", "Dermatology", "Renal", "ENT", "Eye clinic"];
  var DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"];
  function pad(n, l) { var s = String(n); while (s.length < l) s = "0" + s; return s; }
  function slot(r, from) { return DAYS[r.int(from, 4)] + " " + pad(r.int(8, 16), 2) + ":" + r.pick(["00", "20", "40"]); }
  function phone(r) { // [domestic 12 characters, the same number typed in international format, 15 characters]
    var k = r.int(0, 2), a = pad(r.int(0, 999), 3);
    return k === 0 ? ["0412 555 " + a, "+61 412 555 " + a] : k === 1 ? ["07700 900" + a, "+44 7700 900" + a] : ["416 555 0" + a, "+1 416 555 0" + a];
  }

  var R = M.rng(SEED), ROSTER = [], ITEMS = [], i;
  for (i = 0; i < 3 * MAX + 6; i++) {
    ROSTER.push({ name: R.pick(FIRST) + " " + R.pick(LAST), mrn: String(R.int(200000, 989999)), clinic: R.pick(CLINICS), time: slot(R, 0), mob: phone(R)[0] });
  }
  for (i = 0; i < MAX; i++) {
    var row = 3 * i + 2, p = ROSTER[row], kind = R.chance(0.72) ? "clinic" : "mobile", c = R.pick(CLINICS);
    if (c === p.clinic) c = CLINICS[(CLINICS.indexOf(c) + 3) % CLINICS.length];
    var ph = phone(R), it = { i: i, row: row, p: p, nb: ROSTER[row + 1], kind: kind, clinic: c, time: slot(R, 1), mob: ph[0], intl: ph[1], uSlip: R(), uScreen: R(), uKind: R() };
    it.slipKind = kind === "clinic" ? (it.uKind < 0.7 ? "offset" : "stale") : (it.uKind < 0.7 ? "trunc" : "offset");
    it.day = it.slipKind === "trunc" ? R.int(2, 9) : R.int(1, 7);
    ITEMS.push(it);
  }

  var st = { mode: "off", src: "record", N: 120, slip: 0.05, t: 0, done: false, started: false };
  var el = function (s) { return root.querySelector(s); };
  var canvas = el("canvas"), G = null, C = M.colors();
  var cnt = {}; ["upd", "wrong", "caught", "down", "detect", "reads"].forEach(function (k) { cnt[k] = el("[data-c=" + k + "]"); });
  var playBtn = el("[data-act=play]"), resetBtn = el("[data-act=reset]");

  /* ---------- the run ---------- */
  var RUN = [];
  function clockToT(c) {
    for (var k = 0; k < RUN.length; k++) {
      var r = RUN[k], c1 = k + 1 < RUN.length ? RUN[k + 1].c0 : st.clockEnd;
      if (c <= c1) return r.t0 + r.dur * Math.max(0, Math.min(1, (c - r.c0) / ((c1 - r.c0) || 1)));
    }
    return st.shiftEnd;
  }
  function compute() {
    var on = st.mode === "on", scr = on && st.src === "screen", N = st.N, nS = 0, k;
    for (k = 0; k < N; k++) if (ITEMS[k].uSlip < st.slip) nS++;
    var dn = Math.min(0.2, 9 / Math.max(1, N - nS)), ds = Math.max(0.6, Math.min(1.7, 12 / Math.max(1, nS)));
    RUN = []; var clock = 0, t = 0;
    for (k = 0; k < N; k++) {
      var it = ITEMS[k], slip = it.uSlip < st.slip, s = slip ? it.slipKind : null;
      var r = { it: it, slip: slip, k: s, t0: t, dur: slip ? ds : dn, c0: clock };
      r.field = it.kind === "clinic" ? "Clinic" : "Mobile";
      r.before = it.kind === "clinic" ? it.p.clinic + " · " + it.p.time : it.p.mob;
      r.val = it.kind === "clinic" ? it.clinic + " · " + it.time : (s === "trunc" ? it.intl : it.mob);
      r.stored = !slip ? r.val : (s === "trunc" ? it.intl.slice(0, FIELD).trim() : r.before);
      r.caught = on && slip && (!scr || (s === "offset" && it.uScreen < SCREEN_CATCH));
      r.saveT = t + 0.55 * r.dur; r.chkT = t + 0.8 * r.dur;
      r.cSave = clock + STEP;
      clock += STEP + (on ? RB_SEC : 0) + (r.caught ? FIX : 0);
      t += r.dur; RUN.push(r);
    }
    st.clockEnd = clock; st.shiftEnd = t;
    var down = RUN.filter(function (r) { return r.slip && !r.caught; });
    st.D0 = t + 0.5; st.DD = down.length ? 4.6 : 1.2; st.end = st.D0 + st.DD + 1.2;
    var stackRun = {}, stackDay = {};
    down.forEach(function (r) {
      r.runClock = Math.min(Math.ceil(r.cSave / 3600) * 3600, st.clockEnd);
      r.reachT = Math.max(r.saveT + 0.1, clockToT(r.runClock));
      r.discT = st.D0 + r.it.day / 10 * st.DD;
      r.sRun = stackRun[r.runClock] = (stackRun[r.runClock] || 0) + 1;
      r.sDay = stackDay[r.it.day] = (stackDay[r.it.day] || 0) + 1;
    });
    var stackC = {};
    RUN.forEach(function (r) { if (r.caught) { var b = Math.floor(r.cSave / 3600); r.sCaught = stackC[b] = (stackC[b] || 0) + 1; } });
    st.hours = Math.max(1, Math.ceil(st.clockEnd / 3600));
  }

  function counts(t) {
    var c = { upd: 0, wrong: 0, caught: 0, down: 0, reads: 0, detN: 0, detS: 0 }, on = st.mode === "on";
    RUN.forEach(function (r) {
      if (t >= r.saveT) { c.upd++; if (on) c.reads++; if (r.slip) c.wrong++; }
      if (r.caught && t >= r.chkT) { c.caught++; c.reads++; c.detN++; c.detS += RB_SEC; }
      if (r.slip && !r.caught) {
        if (t >= r.reachT) c.down++;
        if (t >= r.discT) { c.detN++; c.detS += r.it.day * 86400; }
      }
    });
    return c;
  }
  function fmtDetect(c) {
    if (!c.detN) return "–";
    var a = c.detS / c.detN;
    if (a < 90) return Math.round(a) + " s";
    if (a < 5400) return Math.round(a / 60) + " min";
    return (a / 86400).toFixed(1) + " days";
  }
  function clockStr(sec) { var m = 8 * 60 + Math.floor(sec / 60), d = Math.floor(m / 1440); m %= 1440; return (d ? DAYS[Math.min(4, d)] : "Mon") + " " + pad(Math.floor(m / 60), 2) + ":" + pad(m % 60, 2); }

  /* which update is on the screen, and how far through it */
  function onScreen(t) {
    var last = null, k;
    if (!st.started) { for (k = 0; k < RUN.length; k++) if (RUN[k].slip) return { r: RUN[k], f: 0.66, demo: true }; return RUN.length ? { r: RUN[0], f: 0.66, demo: true } : null; }
    if (t >= st.shiftEnd) {
      for (k = RUN.length - 1; k >= 0; k--) if (RUN[k].slip) { last = RUN[k]; break; }
      return last ? { r: last, f: 1, replay: true } : (RUN.length ? { r: RUN[RUN.length - 1], f: 1 } : null);
    }
    var lo = 0, hi = RUN.length - 1;
    while (lo < hi) { var mid = (lo + hi + 1) >> 1; if (RUN[mid].t0 <= t) lo = mid; else hi = mid - 1; }
    var r = RUN[lo];
    return { r: r, f: Math.max(0, Math.min(1, (t - r.t0) / r.dur)) };
  }

  /* ---------- layout & drawing ---------- */
  function layout() {
    var w = canvas.parentNode.clientWidth, nar = w < 700;
    G = M.fit(canvas, nar ? 802 : 548);
    var W = G.w, L = {};
    if (!nar) {
      var sw = Math.round(W * 0.49) - 20, rx = Math.round(W * 0.53);
      L.intent = { x: 20, y: 48, w: sw, h: 60 };
      L.scr = { x: 20, y: 120, w: sw, h: 256, rows: 6, rh: 30 };
      L.rec = { x: rx, y: 48, w: W - rx - 20, h: 150 };
      L.rb = { x: rx, y: 226, w: W - rx - 20, h: 150 };
      L.tl = { x: 20, y: 398, w: W - 40, h: 116 };
      L.cols = [["name", 0.31], ["clinic", 0.26], ["time", 0.17], ["mob", 0.26]];
    } else {
      L.intent = { x: 8, y: 34, w: W - 16, h: 76 };
      L.scr = { x: 8, y: 122, w: W - 16, h: 244, rows: 6, rh: 28 };
      L.rec = { x: 8, y: 390, w: W - 16, h: 130 };
      L.rb = { x: 8, y: 548, w: W - 16, h: 116 };
      L.tl = { x: 8, y: 680, w: W - 16, h: 92 };
      L.cols = [["name", 0.36], ["clinic", 0.30], ["mob", 0.34]];
    }
    G.L = L; G.nar = nar;
  }
  function font(size, weight, mono) { return (weight || 600) + " " + size + "px " + (mono ? C.mono : C.sans); }
  function text(ctx, s, x, y, size, color, weight, align, mono) { ctx.font = font(size, weight, mono); ctx.fillStyle = color; ctx.textAlign = align || "left"; ctx.textBaseline = "middle"; ctx.fillText(s, x, y); }
  function fit(ctx, s, maxW) { if (ctx.measureText(s).width <= maxW) return s; while (s.length > 1 && ctx.measureText(s + "…").width > maxW) s = s.slice(0, -1); return s + "…"; }
  function ftext(ctx, s, x, y, size, color, weight, maxW, mono, align) { ctx.font = font(size, weight, mono); text(ctx, fit(ctx, s, maxW), x, y, size, color, weight, align, mono); }
  function wrap(ctx, s, maxW) { var words = s.split(" "), lines = [], cur = ""; words.forEach(function (w) { var tryS = cur ? cur + " " + w : w; if (ctx.measureText(tryS).width > maxW && cur) { lines.push(cur); cur = w; } else cur = tryS; }); if (cur) lines.push(cur); return lines; }
  function rr(ctx, b, fill, stroke, lw, dash, rad) { M.roundRect(ctx, b.x, b.y, b.w, b.h, rad || 12); if (fill) { ctx.fillStyle = fill; ctx.fill(); } if (stroke) { ctx.lineWidth = lw || 2; ctx.strokeStyle = stroke; if (dash) ctx.setLineDash(dash); ctx.stroke(); ctx.setLineDash([]); } }
  function tick(ctx, x, y, s, color) { ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = 3; ctx.lineCap = "round"; ctx.beginPath(); ctx.moveTo(x - s * 0.5, y); ctx.lineTo(x - s * 0.1, y + s * 0.4); ctx.lineTo(x + s * 0.55, y - s * 0.45); ctx.stroke(); ctx.restore(); }
  function cross(ctx, x, y, s, color) { ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = 3; ctx.lineCap = "round"; ctx.beginPath(); ctx.moveTo(x - s / 2, y - s / 2); ctx.lineTo(x + s / 2, y + s / 2); ctx.moveTo(x + s / 2, y - s / 2); ctx.lineTo(x - s / 2, y + s / 2); ctx.stroke(); ctx.restore(); }
  function pointer(ctx, x, y, down) {
    ctx.save(); ctx.translate(x, y); if (down) ctx.scale(0.88, 0.88);
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, 22); ctx.lineTo(6, 16.5); ctx.lineTo(10.5, 26); ctx.lineTo(14, 24.4); ctx.lineTo(9.6, 15.2); ctx.lineTo(17, 15.2); ctx.closePath();
    ctx.fillStyle = C.amber; ctx.fill(); ctx.lineWidth = 1.6; ctx.strokeStyle = C.ink; ctx.stroke(); ctx.restore();
  }
  function intentText(r) {
    var it = r.it;
    return it.kind === "clinic" ? "Move " + it.p.name + " (MRN " + it.p.mrn + ") to " + it.clinic + ", " + it.time
      : "Set " + it.p.name + "'s mobile (MRN " + it.p.mrn + ") to " + r.val;
  }

  function draw() {
    if (!G) layout();
    var ctx = G.ctx, W = G.w, H = G.h, L = G.L, nar = G.nar, t = st.t, on = st.mode === "on", scr = on && st.src === "screen";
    ctx.clearRect(0, 0, W, H);
    var title = nar ? (!on ? "Motif off: Save, then move on" : (scr ? "Motif on, reading its own screen" : "Motif on: code reads each record back"))
      : (!on ? "Motif off: the agent presses Save and moves on" : (scr ? "Motif on, but it reads back the agent's own screen" : "Motif on: code reads every record back"));
    text(ctx, title, nar ? W / 2 : 20, nar ? 16 : 26, nar ? 15 : 17, !on ? C.red : (scr ? C.amberInk : C.teal), 650, nar ? "center" : "left");
    var S = onScreen(t), c = counts(t);
    if (S) { drawIntent(ctx, L, S, nar); drawScreen(ctx, L, S, nar, t); drawRecord(ctx, L, S, nar); drawReadBack(ctx, L, S, nar, on, scr); drawLinks(ctx, L, S, nar, on); }
    drawTimeline(ctx, L, nar, t, on);
    if (!st.started && !M.reduced) {
      var msg = "Press Play to work through " + M.int(st.N) + " updates";
      ctx.font = font(15, 600); var mw = ctx.measureText(msg).width + 28, bx = nar ? W / 2 - mw / 2 : L.tl.x + L.tl.w * 0.62 - mw / 2, by = L.tl.y + (nar ? 17 : 22), bh = nar ? 28 : 32;
      rr(ctx, { x: bx, y: by, w: mw, h: bh }, C.sheet, C.rule2, 1.5, null, 8); text(ctx, msg, bx + mw / 2, by + bh / 2 + 0.5, 15, C.ink, 600, "center");
    }
    var leg = nar ? "Red: actually wrong. The agent can't see it." : "Amber: the agent · gray: the 2009 screen and the record · teal: the read-back · red: what is actually wrong, which the agent can't see";
    text(ctx, leg, nar ? W / 2 : 20, H - 12, nar ? 13.5 : 14, C.ink2, 500, nar ? "center" : "left");
    cnt.upd.textContent = M.int(c.upd); cnt.wrong.textContent = M.int(c.wrong); cnt.caught.textContent = M.int(c.caught);
    cnt.down.textContent = M.int(c.down); cnt.detect.textContent = fmtDetect(c); cnt.reads.textContent = M.int(c.reads);
    panels(t);
  }

  function drawIntent(ctx, L, S, nar) {
    var b = L.intent, r = S.r;
    rr(ctx, b, C.amberSoft, C.amber, 2, null, 10);
    var lbl = S.demo ? "The agent's intent · the first slip in this run" : S.replay ? "Latest slip, replayed · update " + (r.it.i + 1) + " of " + M.int(st.N) : "The agent's intent · update " + (r.it.i + 1) + " of " + M.int(st.N);
    ftext(ctx, lbl, b.x + 14, b.y + 16, 13.5, C.amberInk, 600, b.w - 28);
    if (!nar && !S.demo && !S.replay) text(ctx, "Queue: " + M.int(st.N - r.it.i - 1) + " left", b.x + b.w - 14, b.y + 16, 13.5, C.amberInk, 600, "right");
    ctx.font = font(nar ? 14.5 : 15.5, 600);
    var lines = wrap(ctx, intentText(r), b.w - 28).slice(0, nar ? 2 : 1);
    if (!nar && lines.length) lines[0] = fit(ctx, intentText(r), b.w - 28);
    lines.forEach(function (ln, k) { text(ctx, ln, b.x + 14, b.y + (nar ? 40 : 40) + k * 20, nar ? 14.5 : 15.5, C.ink, 600); });
  }

  function drawScreen(ctx, L, S, nar, t) {
    var b = L.scr, r = S.r, f = S.f, it = r.it, k;
    // window frame
    rr(ctx, b, C.sheet, C.grayInk, 2, null, 8);
    ctx.save(); M.roundRect(ctx, b.x, b.y, b.w, b.h, 8); ctx.clip();
    ctx.fillStyle = C.grayInk; ctx.fillRect(b.x, b.y, b.w, 28);
    text(ctx, nar ? "OUTPATIENTS · 2009" : "OUTPATIENT BOOKINGS · v4.2 (2009)", b.x + 12, b.y + 14.5, 13, C.paper, 600, "left", true);
    var clk = S.demo ? "Mon 08:00" : clockStr(r.c0 + STEP * Math.min(1, f / 0.55));
    text(ctx, clk, b.x + b.w - 12, b.y + 14.5, 13, C.paper, 600, "right", true);
    // header
    var hy = b.y + 28, cx = [], x = b.x;
    ctx.fillStyle = C.graySoft; ctx.fillRect(b.x, hy, b.w, 26);
    L.cols.forEach(function (col) { cx.push([x, b.w * col[1]]); x += b.w * col[1]; });
    var HEAD = { name: "Patient", clinic: "Clinic", time: "Time", mob: "Mobile" };
    L.cols.forEach(function (col, j) { text(ctx, HEAD[col[0]], cx[j][0] + 10, hy + 13.5, 13.5, C.ink2, 650); });
    // rows: the target sits at row 2, its neighbor below at row 3
    var y0 = hy + 26, rh = b.rh, clickRow = r.k === "offset" ? 3 : 2, typing = f >= 0.28, saved = f >= 0.55;
    var editKey = it.kind === "clinic" ? "clinic" : "mob";
    var typed = it.kind === "clinic" ? it.clinic : r.val, nType = typing ? Math.min(typed.length, Math.ceil(typed.length * (f - 0.28) / 0.22)) : 0;
    for (k = 0; k < b.rows; k++) {
      var rec = ROSTER[it.row - 2 + k], ry = y0 + k * rh;
      if (k === clickRow && typing) { ctx.fillStyle = C.amberSoft; ctx.fillRect(b.x, ry, b.w, rh); }
      ctx.strokeStyle = C.rule; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(b.x, ry + rh); ctx.lineTo(b.x + b.w, ry + rh); ctx.stroke();
      L.cols.forEach(function (col, j) {
        var key = col[0], v = key === "name" ? rec.name : rec[key], color = C.ink, mono = key !== "name", w = 500;
        if (k === clickRow && typing) {
          if (key === editKey) { v = typed.slice(0, nType) + (nType < typed.length && !saved ? "▏" : ""); color = C.amberInk; w = 650; }
          if (key === "time" && it.kind === "clinic") { v = nType >= typed.length ? it.time : rec.time; if (nType >= typed.length) { color = C.amberInk; w = 650; } }
        }
        ftext(ctx, v, cx[j][0] + (nar ? 8 : 10), ry + rh / 2 + 0.5, nar ? (mono ? 12.5 : 13.5) : (mono ? 13.5 : 14.5), color, w, cx[j][1] - (nar ? 12 : 16), mono);
      });
    }
    // what the viewer can see and the agent can't
    if (r.slip && f >= 0.3) {
      var ty = y0 + 2 * rh;
      if (r.k === "offset") {
        ctx.save(); ctx.setLineDash([6, 4]); ctx.lineWidth = 2.5; ctx.strokeStyle = C.red; ctx.strokeRect(b.x + 3, ty + 2, b.w - 6, rh - 4); ctx.restore();
        ctx.font = font(13, 700); var tag = "meant this row", tw = ctx.measureText(tag).width + 14;
        rr(ctx, { x: b.x + b.w - tw - 8, y: ty + rh / 2 - 10, w: tw, h: 20 }, C.red, null, 0, null, 5); text(ctx, tag, b.x + b.w - tw / 2 - 8, ty + rh / 2 + 0.5, 13, "#fff", 700, "center");
      }
    }
    // footer bar with the Save key
    var fy = b.y + b.h - 24;
    ctx.fillStyle = C.graySoft; ctx.fillRect(b.x, fy, b.w, 24);
    text(ctx, nar ? "F2 Find  F5 Refresh" : "F2 Find   F5 Refresh   F7 Print", b.x + 12, fy + 12.5, 13, C.ink2, 500, "left", true);
    var press = f >= 0.5 && f < 0.6, sb = { x: b.x + b.w - 92, y: fy + 3, w: 84, h: 18 };
    rr(ctx, sb, press ? C.amber : C.sheet, C.grayInk, 1.5, null, 4); text(ctx, "F10 Save", sb.x + sb.w / 2, sb.y + 9.5, 12.5, press ? C.ink : C.ink, 650, "center", true);
    if (r.slip && r.k === "stale" && saved) {
      ctx.font = font(13, 700); var st1 = "the save never landed", sw1 = ctx.measureText(st1).width + 14;
      rr(ctx, { x: sb.x - sw1 - 8, y: fy + 2, w: sw1, h: 20 }, C.red, null, 0, null, 5); text(ctx, st1, sb.x - sw1 / 2 - 8, fy + 12.5, 13, "#fff", 700, "center");
    }
    ctx.restore();
    // the agent's pointer
    var editIdx = 0; L.cols.forEach(function (col, j) { if (col[0] === editKey) editIdx = j; });
    var px = cx[editIdx][0] + Math.min(70, cx[editIdx][1] * 0.6), fromY = y0 + 1 * rh + rh / 2, toY = y0 + clickRow * rh + rh / 2;
    var u = M.ease(Math.min(1, f / 0.26)), pyy = M.lerp(fromY, toY, u), pxx = px + (1 - u) * 30;
    if (f >= 0.5) { pxx = sb.x + sb.w - 12; pyy = sb.y + sb.h / 2 - 2; if (f < 0.5 + 0.06) { var v2 = (f - 0.5) / 0.06; pxx = M.lerp(px, sb.x + sb.w - 12, M.ease(v2)); pyy = M.lerp(toY, sb.y + sb.h / 2 - 2, M.ease(v2)); } }
    pointer(ctx, pxx, pyy, (f > 0.26 && f < 0.3) || (f > 0.55 && f < 0.6));
  }

  function drawLinks(ctx, L, S, nar, on) {
    var f = S.f, a = L.scr, b = L.rec, c = L.rb, x1, y1, x2, y2;
    if (!nar) { x1 = a.x + a.w + 5; y1 = b.y + b.h - 30; x2 = b.x - 6; y2 = y1; }
    else { x1 = a.x + a.w / 2; y1 = a.y + a.h + 3; x2 = b.x + b.w / 2; y2 = b.y - 4; }
    M.arrow(ctx, x1, y1, x2, y2, C.ink2, 2);
    if (!nar) text(ctx, "save", (x1 + x2) / 2, y1 - 13, 13.5, C.ink2, 600, "center");
    if (f >= 0.5 && f < 0.62) { var u = (f - 0.5) / 0.12; ctx.beginPath(); ctx.arc(M.lerp(x1, x2, u), M.lerp(y1, y2, u), 6, 0, Math.PI * 2); ctx.fillStyle = C.amber; ctx.fill(); }
    var bx = b.x + b.w / 2, by1 = b.y + b.h + 3, by2 = c.y - 4;
    if (on) {
      var sk = st.src === "screen";
      M.arrow(ctx, bx, by1, bx, by2, sk ? C.rule2 : C.teal, 2.5, sk ? [4, 4] : null);
      if (sk) cross(ctx, bx - 16, (by1 + by2) / 2, 9, C.red);
      text(ctx, sk ? (G.nar ? "never re-read" : "the record is never re-read") : "re-read", bx + 12, (by1 + by2) / 2, 13.5, sk ? C.red : C.teal, 600, "left");
      if (f >= 0.62 && f < 0.74 && st.src !== "screen") { var v = (f - 0.62) / 0.12; ctx.beginPath(); ctx.arc(bx, M.lerp(by1, by2, v), 6, 0, Math.PI * 2); ctx.fillStyle = C.teal; ctx.fill(); }
    }
  }

  function drawRecord(ctx, L, S, nar) {
    var b = L.rec, r = S.r, f = S.f, it = r.it, saved = f >= 0.55, fixed = r.caught && f >= 0.9, x = b.x + 16, wmax = b.w - 32;
    var bad = r.slip && saved && !fixed;
    rr(ctx, b, C.graySoft, bad ? C.red : C.gray, bad ? 3 : 2, null, 12);
    text(ctx, "Patient record", x, b.y + 20, 16, C.ink, 650);
    text(ctx, "system of record", b.x + b.w - 16, b.y + 20, 13.5, C.ink2, 500, "right");
    ftext(ctx, it.p.name + " · MRN " + it.p.mrn, x, b.y + (nar ? 44 : 48), 15, C.ink, 600, wmax);
    var lh = nar ? 22 : 26, y = b.y + (nar ? 68 : 78), now = !saved ? r.before : (fixed && r.k !== "trunc" ? r.val : r.stored);
    var line = r.field + "  " + (fixed && r.k === "trunc" ? r.before : now);
    var col = !saved ? C.ink2 : (bad ? C.red : C.ink);
    ftext(ctx, (saved ? "" : "Before: ") + line, x, y, 15, col, 600, wmax, true);
    var note = null, ncol = C.red;
    if (!saved) note = null;
    else if (fixed) { note = r.k === "trunc" ? "Restored and held for a person: the field is too short" : (r.k === "offset" ? "Fixed: neighbor restored, change redone by name" : "Fixed: saved again and read back"); ncol = C.teal; }
    else if (r.k === "offset") note = "Unchanged. " + it.nb.name + "'s record changed instead.";
    else if (r.k === "stale") note = "Unchanged. The save never reached the record.";
    else if (r.k === "trunc") note = "Cut at " + FIELD + " characters, without an error.";
    if (note) { ctx.font = font(14, 600); wrap(ctx, note, wmax).slice(0, 2).forEach(function (ln, k) { text(ctx, ln, x, y + lh + k * 19, 14, ncol, 600); }); }
  }

  function drawReadBack(ctx, L, S, nar, on, scr) {
    var b = L.rb, r = S.r, f = S.f, x = b.x + 16, wmax = b.w - 32, lh = nar ? 22 : 25;
    if (!on) {
      rr(ctx, b, null, C.rule2, 2, [6, 5], 12);
      text(ctx, "No read-back", x, b.y + 20, 16, C.ink2, 650);
      if (f >= 0.6) {
        tick(ctx, x + 10, b.y + 54, 16, C.amberInk);
        text(ctx, "Agent reports: done", x + 30, b.y + 54, nar ? 16 : 17, C.amberInk, 700);
        var msg = r.slip ? "Nobody looks at the record. The reminder run will use it as it is." : "Next update.";
        ctx.font = font(14, 600); wrap(ctx, msg, wmax).slice(0, 2).forEach(function (ln, k) { text(ctx, ln, x, b.y + 54 + lh + 4 + k * 19, 14, r.slip ? C.red : C.ink2, 600); });
      }
      return;
    }
    rr(ctx, b, C.tealSoft, C.teal, 2.5, null, 12);
    ftext(ctx, scr ? (nar ? "Read-back · its own screen" : "Read-back · the agent's own screenshot") : "Read-back · code reads the record", x, b.y + 20, 16, C.teal, 650, wmax);
    if (f < 0.66) { text(ctx, f < 0.55 ? "Waiting for the save" : (scr ? "Taking a screenshot" : "Reading the record"), x, b.y + 50, 14, C.ink2, 500); return; }
    var seen = scr ? (r.k === "offset" && !nar ? r.val + " (on " + r.it.nb.name + "'s row)" : r.val) : r.stored;
    var y = b.y + (nar ? 46 : 50);
    ftext(ctx, "Meant   " + r.val, x, y, 14.5, C.ink, 600, wmax, true);
    ftext(ctx, (scr ? "Screen  " : "Stored  ") + seen, x, y + lh, 14.5, r.slip && !scr ? C.red : C.ink, 600, wmax, true);
    if (f < 0.76) return;
    var vy = y + 2 * lh + 6, verdict, vc;
    if (!r.slip) { verdict = scr ? "Looks right on screen" : "Match. Released to the reminder run."; vc = C.teal; tick(ctx, x + 9, vy, 15, vc); }
    else if (r.caught) { verdict = r.k === "trunc" ? "Mismatch. Held for a person." : (scr ? "Wrong name on the row. Rolled back." : "Mismatch. Rolled back and redone."); vc = C.teal; cross(ctx, x + 9, vy, 13, vc); }
    else { verdict = "Looks right on screen. Missed."; vc = C.red; tick(ctx, x + 9, vy, 15, C.amberInk); }
    ftext(ctx, verdict, x + 26, vy, nar ? 14.5 : 15.5, vc, 700, wmax - 26);
  }

  function drawTimeline(ctx, L, nar, t, on) {
    var b = L.tl, ay = b.y + b.h * (nar ? 0.56 : 0.58), s0 = b.x + 6, s1 = b.x + b.w * (nar ? 0.3 : 0.27), d0 = s1 + (nar ? 16 : 26), d1 = b.x + b.w - 8, k;
    text(ctx, nar ? "Downstream: hourly reminders, then days" : "Downstream: reminders go out every hour from the record, then the days after", b.x, b.y + 8, nar ? 13.5 : 15, C.ink, 650);
    ctx.strokeStyle = C.ink2; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(s0, ay); ctx.lineTo(s1, ay); ctx.moveTo(d0, ay); ctx.lineTo(d1, ay); ctx.stroke();
    ctx.save(); ctx.setLineDash([3, 4]); ctx.beginPath(); ctx.moveTo(s1, ay); ctx.lineTo(d0, ay); ctx.stroke(); ctx.restore();
    var H = st.hours;
    function sx(clock) { return s0 + (s1 - s0) * Math.min(1, clock / (H * 3600)); }
    function dx(day) { return d0 + (d1 - d0) * (day - 0.5) / 10; }
    for (k = 1; k <= H; k++) { var xx = sx(k * 3600); ctx.fillStyle = C.ink2; ctx.fillRect(xx - 1, ay - 6, 2, 12); }
    for (k = 1; k <= 10; k++) { var tx = dx(k); ctx.fillStyle = C.ink2; ctx.fillRect(tx - 1, ay - 4, 2, 8); if (!nar || k % 3 === 1) text(ctx, String(k), tx, ay + 16, 13, C.ink2, 500, "center", true); }
    text(ctx, nar ? "Mon shift" : "Monday shift · hourly reminder runs", nar ? (s0 + s1) / 2 : s0, ay + (nar ? 16 : 36), 13.5, C.ink2, 600, nar ? "center" : "left");
    if (!nar) text(ctx, "days after the shift", (d0 + d1) / 2, ay + 36, 13.5, C.ink2, 600, "center");
    // dot stacks shrink so tall stacks stay inside the strip
    var room = ay - 12 - (b.y + 22), sp = nar ? 8.5 : 9.5, rad = nar ? 3.6 : 4.2, rows = Math.max(1, Math.floor(room / sp) + 1);
    function stk(n) { var col = Math.floor((n - 1) / rows), row = (n - 1) % rows, side = col % 2 ? 1 : -1; return [col ? side * Math.ceil(col / 2) * sp : 0, -row * sp]; }
    var latest = null;
    RUN.forEach(function (r) {
      if (r.caught && t >= r.chkT) {
        ctx.beginPath(); ctx.arc(sx(r.cSave) + stk(r.sCaught)[0], ay - 11 + stk(r.sCaught)[1], rad, 0, Math.PI * 2); ctx.fillStyle = C.teal; ctx.fill();
      }
      if (r.slip && !r.caught && t >= r.reachT) {
        var o1 = stk(r.sRun), o2 = stk(r.sDay), px = sx(r.runClock) + o1[0], py = ay - 11 + o1[1], qx = dx(r.it.day) + o2[0], qy = ay - 11 + o2[1];
        var u = Math.max(0, Math.min(1, (t - (r.discT - 0.55)) / 0.55)), e = M.ease(u);
        var x = M.lerp(px, qx, e), y = M.lerp(py, qy, e) - Math.sin(e * Math.PI) * 18;
        ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.fillStyle = C.red; ctx.fill();
        if (u >= 1 && (!latest || r.discT >= latest.discT)) latest = r;
      }
    });
    var noteY = nar ? b.y + b.h - 4 : ay + 36, noteX = nar ? b.x + b.w / 2 : d1, al = nar ? "center" : "right", nw = nar ? b.w : (d1 - d0) / 2 - 20;
    if (!nar && (latest || (st.started && t >= st.shiftEnd))) { noteY = b.y + 8; nw = b.w * 0.42; }
    if (latest) {
      var why = { offset: latest.it.kind === "clinic" ? "a patient sits in the wrong clinic" : "a stranger got someone's reminder", stale: "a patient turns up at the old clinic", trunc: "a reminder bounced, a visit missed" }[latest.k];
      ftext(ctx, "Day " + latest.it.day + ": " + why, noteX, noteY, 14, C.red, 650, nw, false, al);
    } else if (st.started && t >= st.shiftEnd && !RUN.some(function (r) { return r.slip && !r.caught; })) {
      ftext(ctx, RUN.some(function (r) { return r.slip; }) ? "Nothing wrong reached a reminder run" : "No slips in this run", noteX, noteY, 14, C.teal, 650, nw, false, al);
    }
  }

  /* ---------- panels: the record log and the latest slip ---------- */
  var logBody = document.querySelector("#rb-log tbody"), explain = document.getElementById("rb-explain"), lastShown = -1;
  function cell(v) { return v.replace(" · ", "<br>"); }
  function resultOf(r, t) {
    var on = st.mode === "on";
    if (!on) return r.slip ? (t >= r.reachT ? ["Not checked, sent out", "bad"] : ["Not checked", "bad"]) : ["Not checked", "ok"];
    if (r.caught) return t >= r.chkT ? [r.k === "trunc" ? "Held for a person" : "Rolled back, redone", "ref"] : ["Checking", "ok"];
    if (r.slip) return ["Missed", "bad"];
    return ["Match", "ok"];
  }
  function panels(t) {
    var done = RUN.filter(function (r) { return t >= r.saveT; });
    var key = done.length * 1000 + RUN.filter(function (r) { return (r.caught && t >= r.chkT) || (r.slip && !r.caught && t >= r.reachT); }).length;
    if (key === lastShown) return; lastShown = key;
    var rows = done.slice(-7).reverse().map(function (r) {
      var res = resultOf(r, t);
      return '<tr class="' + res[1] + '"><td class="k hide-sm">' + clockStr(r.cSave).slice(4) + "</td><td>" + r.it.p.name + "</td><td class=k>" + cell(r.val) + "</td><td class='k hide-sm'>" + cell(r.stored) + "</td><td>" + res[0] + "</td></tr>";
    });
    logBody.innerHTML = rows.length ? rows.join("") : '<tr class="empty"><td colspan="5" class="note">The record fills as the agent saves.</td></tr>';
    var slips = done.filter(function (r) { return r.slip; });
    if (!slips.length) { explain.innerHTML = '<p class="note">No slip yet. When the agent slips, the three views are compared here.</p>'; return; }
    var d = slips[slips.length - 1], it = d.it, on = st.mode === "on", scr = on && st.src === "screen";
    var why = { offset: "The rows had shifted since the agent's last look, so its click landed on the next patient: " + it.nb.name + ".",
      stale: "The session had timed out. The screen kept showing the typed value, and the save never reached the record.",
      trunc: "The mobile field holds " + FIELD + " characters. The agent typed the full international number, and the record kept the first " + FIELD + " without an error." }[d.k];
    var screenSaw = d.k === "offset" ? d.val + ", typed on the row it clicked" : d.val;
    var holds = d.k === "offset" ? it.p.name + " still has " + d.before + ". " + it.nb.name + " now has " + d.val + "." : d.k === "stale" ? "Still " + d.before + ". Nothing changed." : d.stored + " (cut at " + FIELD + " characters)";
    function att(lbl, body, cls) { return '<div class="att ' + cls + '"><b>' + lbl + "</b><span>" + body + "</span></div>"; }
    var h = '<div class="title">Update ' + (it.i + 1) + " · " + it.p.name + ", MRN " + it.p.mrn + "</div><p>" + why + "</p>";
    h += att("Meant", d.field + ": " + d.val, "") + att("Screen showed", screenSaw, "") + att("Record holds", holds, "bad");
    if (!on) h += '<div class="verdict bad">No read-back. The agent reported success, and the reminder run used the record as it was. Found on day ' + it.day + ".</div>";
    else if (d.caught) h += '<div class="verdict good">' + (scr ? "The model happened to notice the wrong name on the row, so the change was rolled back and redone." : "Code read the record and found " + (d.k === "offset" ? "the target unchanged and a neighbor changed" : d.k === "stale" ? "no change at all" : "a shorter number than intended") + ". " + (d.k === "trunc" ? "The old number was kept and a person was asked." : "Rolled back from the before-image and redone by name.")) + " Detected " + RB_SEC + " seconds after the save.</div>";
    else h += '<div class="verdict bad">The read-back looked at the screen, which still showed what the agent typed. The record was never checked. Found on day ' + it.day + ".</div>";
    explain.innerHTML = h;
  }

  /* ---------- loop ---------- */
  var lp = M.loop(function (dt) { st.t += dt; if (st.t >= st.end) { st.t = st.end; finish(); draw(); return false; } draw(); });
  function setPlay(s) { playBtn.textContent = s; }
  var runs = [], runsBody = document.querySelector("#rb-runs tbody");
  function finish() {
    if (st.done) return; st.done = true; setPlay("Replay");
    var c = counts(st.end);
    runs.unshift({ mode: st.mode, src: st.src, N: st.N, slip: st.slip, c: c }); runs = runs.slice(0, 6);
    runsBody.innerHTML = runs.map(function (r) {
      var m = r.mode === "off" ? '<span class="bad">off</span>' : '<span class="good">on</span> · ' + (r.src === "record" ? "record" : "screen");
      return "<tr><td>" + m + "</td><td class=n>" + M.int(r.N) + "</td><td class=n>" + Math.round(r.slip * 100) + "%</td><td class=n>" + M.int(r.c.wrong) + "</td><td class=n>" + M.int(r.c.caught) + "</td><td class=n>" + M.int(r.c.down) + "</td><td class=n>" + fmtDetect(r.c) + "</td><td class=n>" + M.int(r.c.reads) + "</td></tr>";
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

  var srcSeg = el("[data-ctl=src]");
  function syncSrc() { srcSeg.querySelectorAll("button").forEach(function (b) { b.disabled = st.mode !== "on"; }); }
  M.bindSeg(el("[data-ctl=mode]"), function (v) { st.mode = v; syncSrc(); reset(false); });
  M.bindSeg(srcSeg, function (v) { st.src = v; reset(false); });
  M.bindRange(el("[data-ctl=n]"), el("[data-out=n]"), function (v) { return M.int(v); }, function (v) { st.N = v; reset(false); });
  M.bindRange(el("[data-ctl=slip]"), el("[data-out=slip]"), function (v) { return v + "%"; }, function (v) { st.slip = v / 100; reset(false); });
  window.addEventListener("resize", function () { var w = canvas.parentNode.clientWidth; if (G && Math.abs(w - G.w) > 2) { layout(); draw(); } });
  window.addEventListener("motifs:theme", function () { C = M.colors(); lastShown = -1; draw(); });

  syncSrc(); compute(); layout();
  if (M.reduced) { st.t = st.end; st.started = true; finish(); setPlay("Run again"); }
  draw();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { draw(); });
  window.__rb = { st: st, run: function () { return RUN; }, seek: function (t) { lp.pause(); st.started = true; st.t = Math.min(t, st.end); if (st.t >= st.end) finish(); lastShown = -1; draw(); }, set: function (sel, v) { el(sel + ' [data-v="' + v + '"]').click(); } };
})();
