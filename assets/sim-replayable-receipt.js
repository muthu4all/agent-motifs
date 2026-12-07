/* M9 · Replayable Receipt · simulation
   One month of claim decisions by an insurer's claims agent (400 travel, baggage, medical, home and phone
   claims), then the questions that arrive weeks later: customer appeals, ombudsman complaints, an internal
   audit sample. Meanwhile the world moves on: the prompt changes, the provider retires the model snapshot,
   the policy wording is edited and customer records change.
   Motif off: only app logs ("C-2207 DECLINED agent-v3"). The team re-runs today's system and hopes it
   matches. Motif on: every decision wrote a receipt when it acted. Full receipts answer in hours and expose
   the root cause; partial receipts (versions but no document hashes or tool results) answer some.
   A root cause found on a full receipt is tested against every receipt in the month, which finds the other
   customers the same fault hit. Seeded; every number is illustrative. */
(function () {
  "use strict";
  var M = window.Motifs, root = document.getElementById("sim-rr");
  if (!M || !root) return;

  var SEED = 1009, N = 400, MONTH = 30, COLS = 20, ROWS = 20;
  var PROMPT_AT = [12, 70, 112, 156, 210], MODEL_AT = 76, WORDING_AT = [52, 120, 200];
  var TYPES = [
    { id: "delay", name: "flight delay", w: 30, tool: "flight-status → 7.2 h late", dec: "declined · delay under 8 h" },
    { id: "bag", name: "lost baggage", w: 18, tool: "bag-trace → found, day 2", dec: "declined · bag returned" },
    { id: "med", name: "medical abroad", w: 16, tool: "clinic-check → valid", dec: "declined · prior condition" },
    { id: "water", name: "water damage", w: 20, tool: "weather → no storm that day", dec: "declined · gradual leak" },
    { id: "phone", name: "phone screen", w: 16, tool: "device-check → on policy", dec: "declined · cover lapsed" }
  ];
  var CITIES = ["Toronto", "London", "Sydney", "Austin", "Berlin", "Nairobi", "Singapore", "São Paulo", "Lisbon", "Osaka", "Dublin", "Mexico City", "Seoul", "Chennai", "Auckland", "Cape Town"];
  var OWNERS = ["Claims Ops lead, Nairobi", "Claims Ops lead, Toronto", "Claims Ops lead, Dublin"];
  var RC = {
    doc: { name: "Retrieval pulled last year's policy wording", short: "last year's wording", row: 2 },
    tool: { name: "The flight-status tool returned the wrong day's flight", short: "wrong flight date", row: 4 },
    prompt: { name: "Prompt v7 dropped the pre-existing-condition exception", short: "prompt v7 exception", row: 6 }
  };
  var RCK = ["doc", "tool", "prompt"];

  /* ---------- the month, fixed for every knob setting ---------- */
  var DEC = (function () {
    var r = M.rng(SEED), out = [], pairs = TYPES.map(function (t, i) { return [i, t.w]; });
    for (var i = 0; i < N; i++) {
      var t = TYPES[r.weighted(pairs)], day = (i + r() * 0.98) / N * MONTH;
      var d = { i: i, id: "C-" + (2100 + i * 3 + r.int(0, 2)), t: t, day: day, city: r.pick(CITIES), cust: r.int(10000, 99999), owner: r.pick(OWNERS),
        hash: M.hex(M.hash("w" + i), 6), uOut: r(), uRc: r(), uAsk: r(), uWho: r(), uLag: r(), uRec: r(), uFind: r(), uT: r(), uP: r() };
      d.out = d.uOut < 0.55 ? "declined" : (d.uOut < 0.75 ? "part paid" : "paid");
      d.rc = null;
      if (t.id === "med" && day >= PROMPT_AT[0] && d.uRc < 0.32) d.rc = "prompt";
      else if (t.id === "delay" && d.uRc < 0.08) d.rc = "tool";
      else if (t.id !== "phone" && d.uRc > 0.974) d.rc = "doc";
      if (d.rc) d.out = "declined";
      out.push(d);
    }
    // the audit sample: 8 decisions picked at random by internal audit
    var a = M.rng(SEED + 7), picked = 0;
    while (picked < 8) { var k = a.int(0, N - 1); if (!out[k].audit) { out[k].audit = true; picked++; } }
    return out;
  })();
  function promptV(day) { var v = 6; PROMPT_AT.forEach(function (x) { if (day >= x) v++; }); return v; }
  function wordingV(day) { var v = 13; WORDING_AT.forEach(function (x) { if (day >= x) v++; }); return v; }

  var st = { mode: "off", rcpt: "full", weeks: 4, t: 0, done: false, started: false };
  var el = function (s) { return root.querySelector(s); };
  var canvas = el("canvas"), G = null, C = M.colors();
  var cnt = { q: el("[data-c=q]"), ok: el("[data-c=ok]"), part: el("[data-c=part]"), bad: el("[data-c=bad]"), med: el("[data-c=med]"), found: el("[data-c=found]") };
  var playBtn = el("[data-act=play]");
  var SPAN = 20, HOLD = 1.4;

  /* ---------- the questions and how each mode answers them ---------- */
  var Q = [], HZ = 60, FIX = [];
  function compute() {
    var lag = st.weeks * 7, r = M.rng(SEED + 31);
    Q = [];
    DEC.forEach(function (d) {
      var asked = d.rc ? d.uAsk < 0.62 : (d.out !== "paid" && d.uAsk < 0.065);
      if (!asked && !d.audit) return;
      var q = { d: d, who: d.audit && !asked ? "Internal audit sample" : (d.uWho < 0.68 ? "Customer appeal" : (d.uWho < 0.9 ? "Ombudsman complaint" : "Customer's lawyer")) };
      q.arr = q.who === "Internal audit sample" ? MONTH + lag + d.uLag * 4 : d.day + lag * (0.55 + 0.9 * d.uLag);
      q.arr = Math.max(q.arr, d.day + 2);
      q.ask = q.who === "Internal audit sample" ? "Show us why this was declined." : (d.out === "paid" ? "Why was this paid?" : "Why was my claim " + d.out + "?");
      // what changed between the decision and the question
      q.model = q.arr >= MODEL_AT;
      q.prompt = promptV(q.arr) !== promptV(d.day);
      q.wording = wordingV(q.arr) !== wordingV(d.day);
      q.record = d.uRec < 1 - Math.exp(-(q.arr - d.day) / 160);
      q.why = q.model ? "the model snapshot was retired" : (q.prompt ? "the prompt changed since" : (q.wording ? "the policy wording changed" : (q.record ? "the customer record changed" : (d.rc === "tool" ? "the tool answers differently today" : ""))));
      var u = r(), u2 = r();
      if (st.mode === "off") {
        var same = !q.why;
        if (same) { q.res = "ok"; q.hrs = 24 * (2 + 3 * u); q.rcFound = !!d.rc && d.uFind < 0.5; q.how = "re-run matched"; }
        else { q.res = "bad"; q.hrs = 24 * (6 + 8 * u); q.rcFound = false; q.how = "can't reproduce"; }
      } else if (st.rcpt === "full") {
        q.res = "ok"; q.hrs = 0.6 + 3.4 * u; q.rcFound = !!d.rc; q.how = "replayed";
      } else {
        var docGap = (q.wording || q.record) && d.rc !== "prompt";
        if (d.rc === "tool") { q.res = "part"; q.hrs = 24 * (1 + u2); q.rcFound = false; q.how = "tool results not recorded"; }
        else if (d.rc === "doc") { q.res = "part"; q.hrs = 24 * (1 + u2); q.rcFound = false; q.how = "no hash: which wording?"; }
        else if (docGap) { q.res = "part"; q.hrs = 24 * (1 + u2); q.rcFound = false; q.how = "documents changed, no hash"; }
        else { q.res = "ok"; q.hrs = 2 + 6 * u; q.rcFound = !!d.rc; q.how = "replayed"; }
      }
      q.ans = q.arr + q.hrs / 24;
      Q.push(q);
    });
    Q.sort(function (a, b) { return a.arr - b.arr; });
    // root causes, and testing the fix against the month's receipts
    FIX = [];
    RCK.forEach(function (k) {
      var first = null;
      Q.forEach(function (q) { if (q.d.rc === k && q.rcFound && (!first || q.ans < first.ans)) first = q; });
      var all = DEC.filter(function (d) { return d.rc === k; });
      var asked = {}; Q.forEach(function (q) { asked[q.d.i] = q; });
      var f = { k: k, first: first, total: all.length, others: [], at: first ? first.ans + 1 : Infinity, how: "" };
      if (first && st.mode === "on") {
        var can = st.rcpt === "full" || k === "prompt";
        if (can) {
          // a decision counts as found by the replay unless its own question was already answered first
          f.others = all.filter(function (d) { var q = asked[d.i]; return !q || q.ans > f.at; });
          f.how = st.rcpt === "full" ? "fix replayed against all 400 receipts" : "found by querying prompt version v7";
        } else f.how = "can't replay: the inputs weren't kept";
      } else if (first) f.how = "fix ships untested against the past";
      FIX.push(f);
    });
    HZ = Math.max(70, Q.reduce(function (m, q) { return Math.max(m, q.ans); }, 0) + 6);
    FIX.forEach(function (f) { if (f.at !== Infinity) HZ = Math.max(HZ, f.at + 3); });
    st.end = SPAN + HOLD;
  }
  function dayAt(t) { return Math.max(0, Math.min(HZ, t / SPAN * HZ)); }
  function counts(now) {
    var c = { q: 0, ok: 0, part: 0, bad: 0, open: 0, hrs: [], found: 0, rc: 0 };
    Q.forEach(function (q) {
      if (q.arr > now) return;
      c.q++;
      if (q.ans > now) { c.open++; return; }
      c[q.res]++; c.hrs.push(q.hrs);
    });
    FIX.forEach(function (f) { if (f.first && f.first.ans <= now) c.rc++; if (f.at <= now) c.found += f.others.length; });
    c.hrs.sort(function (a, b) { return a - b; });
    c.med = c.hrs.length ? c.hrs[Math.floor((c.hrs.length - 1) / 2)] : null;
    return c;
  }
  function dur(h) { return h < 48 ? Math.max(1, Math.round(h)) + " h" : Math.round(h / 24) + " days"; }
  function wk(day) { return "week " + Math.max(1, Math.ceil(day / 7)); }

  /* ---------- layout & drawing ---------- */
  function layout() {
    var w = canvas.parentNode.clientWidth, nar = w < 700;
    G = M.fit(canvas, nar ? 958 : 522);
    var W = G.w, L = {};
    if (!nar) {
      var gw = Math.min(600, W * 0.55);
      L.gx = 22; L.gy = 92; L.cw = (gw - 6) / COLS; L.ch = 17; L.sw = L.cw - 5; L.sh = 11;
      L.rx = L.gx + gw + 34; L.ry = 62; L.rw = W - L.rx - 22; L.rh = 414; L.gr = L.gx + gw;
      L.leg = 498; L.lab = 74;
    } else {
      L.rx = 10; L.ry = 76; L.rw = W - 20; L.rh = 432;
      L.gx = 12; L.cw = (W - 24) / COLS; L.ch = 15; L.sw = L.cw - 4; L.sh = 10;
      L.lab = 548; L.gy = 564; L.leg = 886;
    }
    G.L = L; G.nar = nar;
  }
  function text(ctx, s, x, y, size, color, weight, align, font, maxW) {
    ctx.font = (weight || 600) + " " + size + "px " + (font || C.sans);
    if (maxW) { var w = ctx.measureText(s).width; if (w > maxW) { size = Math.max(10, size * maxW / w); ctx.font = (weight || 600) + " " + size + "px " + (font || C.sans); } }
    ctx.fillStyle = color; ctx.textAlign = align || "center"; ctx.textBaseline = "middle"; ctx.fillText(s, x, y);
  }
  function slipPos(i) { var L = G.L, col = Math.floor(i / ROWS), row = i % ROWS; return [L.gx + col * L.cw, L.gy + row * L.ch]; }

  function current(now) {
    var cur = null, k;
    for (k = 0; k < Q.length; k++) if (Q[k].arr <= now) cur = Q[k];
    if (cur && now >= HZ - 0.01) {
      var best = null;   // the run is over: show a question that touched a hidden fault
      for (k = 0; k < Q.length; k++) if (Q[k].d.rc && (Q[k].rcFound || st.mode === "off")) best = Q[k];
      if (best) cur = best;
    }
    return cur;
  }
  function rows(q) {
    var d = q.d, on = st.mode === "on", full = st.rcpt === "full", pv = promptV(d.day);
    var R = [
      ["Claim", d.id + " · " + d.t.name],
      ["Asked by", "intake, for customer #" + d.cust],
      ["Wording", d.rc === "doc" ? "TRV v12 (last year) #" + d.hash : "TRV v13 · #" + d.hash],
      ["Sources", "3 passages, 2 files, hashed"],
      ["Tool", d.rc === "tool" ? "flight-status → wrong date" : d.t.tool],
      ["Rules", "decline-rules v14"],
      ["Model", "model A 2026-08 · prompt v" + pv],
      ["Decision", d.out === "paid" ? "paid in full" : (d.out === "part paid" ? "part paid · limit applied" : d.t.dec)],
      ["Owner", d.owner]
    ];
    var miss = {};
    if (!on) { for (var i = 1; i < R.length; i++) if (i !== 7 && i !== 0) miss[i] = true; }
    else if (!full) { R[2][1] = "pointer only, no hash"; R[3][1] = "pointers, no hashes"; R[4][1] = "result not recorded"; miss[4] = true; }
    return { R: R, miss: miss };
  }
  function drawReceipt(ctx, q, now) {
    var L = G.L, x = L.rx, y = L.ry, w = L.rw, h = L.rh, nar = G.nar, on = st.mode === "on";
    // paper with a torn bottom edge
    ctx.save();
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + h);
    var teeth = Math.round(w / 14);
    for (var k = teeth; k >= 0; k--) ctx.lineTo(x + w * k / teeth, y + h + (k % 2 ? 7 : 0));
    ctx.closePath(); ctx.fillStyle = C.paper; ctx.fill(); ctx.strokeStyle = C.rule2; ctx.lineWidth = 1.2; ctx.stroke();
    ctx.restore();
    var pad = 16, lx = x + pad, vx = x + pad + (nar ? 76 : 96), vw = w - (vx - x) - pad;
    if (!q) {
      text(ctx, "No questions yet", x + w / 2, y + 40, 17, C.ink, 650);
      text(ctx, "Decisions are being made.", x + w / 2, y + 70, 15, C.ink2, 500);
      text(ctx, "The questions come weeks later.", x + w / 2, y + 94, 15, C.ink2, 500);
      return;
    }
    var d = q.d;
    text(ctx, (st.started ? "Week " + Math.max(1, Math.ceil(q.arr / 7)) + " · " : "") + q.who + " · " + d.city, lx, y + 24, nar ? 15 : 16, C.ink, 650, "left", null, w - 2 * pad);
    text(ctx, "“" + q.ask + "”", lx, y + 48, 15, C.ink2, 500, "left", null, w - 2 * pad);
    ctx.strokeStyle = C.rule2; ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.moveTo(x + 10, y + 66); ctx.lineTo(x + w - 10, y + 66); ctx.stroke(); ctx.setLineDash([]);
    var hdr = on ? (st.rcpt === "full" ? "RECEIPT · written when it acted" : "RECEIPT · partial") : "APP LOG · all there is";
    text(ctx, hdr, lx, y + 86, 13.5, on ? C.teal : C.red, 700, "left", C.mono);
    var rs = rows(q), R = rs.R, rowH = nar ? 27 : 26, y0 = y + 112;
    // the replay head scans the rows; when it reaches the end the answer is stamped
    var span = Math.max(1.2, Math.min(q.hrs / 24, 9)), prog = st.started ? Math.max(0, Math.min(1, (now - q.arr) / span)) : 1;
    if (!st.started) prog = 0;
    var scanned = Math.floor(prog * R.length + 0.0001), answered = st.started && q.ans <= now;
    if (!on) {
      text(ctx, "10:03:12  " + d.id + "  " + d.out.toUpperCase() + "  agent-v3", lx, y0, nar ? 12.5 : 13.5, C.ink, 600, "left", C.mono, w - 2 * pad);
    }
    for (var i = (on ? 0 : 1); i < R.length; i++) {
      var ry = on ? y0 + i * rowH : y0 + i * rowH, miss = rs.miss[i];
      var hot = st.mode === "on" && q.rcFound && d.rc && RC[d.rc].row === i && (answered || !st.started);
      if (st.started && i === scanned && !answered) { ctx.fillStyle = on ? C.tealSoft : C.redSoft; ctx.fillRect(x + 6, ry - rowH / 2, w - 12, rowH); }
      if (hot) { ctx.fillStyle = C.redSoft; ctx.fillRect(x + 6, ry - rowH / 2, w - 12, rowH); }
            text(ctx, R[i][0], lx, ry, nar ? 13 : 13.5, C.ink2, 500, "left", C.mono);
      if (miss && !on) text(ctx, "not recorded", vx, ry, nar ? 13 : 13.5, C.faint, 500, "left", C.mono, vw);
      else text(ctx, R[i][1], vx, ry, nar ? 13 : 13.5, miss ? C.red : (hot ? C.red : C.ink), hot ? 700 : 600, "left", C.mono, vw);
    }
    // replay head
    if (st.started && !answered) {
      var hy = y0 + Math.min(R.length - 1, prog * R.length) * rowH - rowH / 2;
      ctx.fillStyle = on ? C.teal : C.red; ctx.fillRect(x + 2, hy, 5, rowH);
      ctx.beginPath(); ctx.moveTo(x - 6, hy + rowH / 2 - 7); ctx.lineTo(x + 2, hy + rowH / 2); ctx.lineTo(x - 6, hy + rowH / 2 + 7); ctx.closePath(); ctx.fill();
      text(ctx, on ? "replaying" : "re-running today's system", x + w - pad, y + 86, 13.5, on ? C.teal : C.red, 600, "right");
    }
    // the stamp
    if (answered || !st.started) {
      var col = q.res === "ok" ? C.teal : (q.res === "part" ? C.grayInk : C.red);
      var l1 = q.res === "ok" ? (on ? "EXPLAINED IN " + dur(q.hrs).toUpperCase() : "RE-RUN MATCHED · " + dur(q.hrs).toUpperCase()) : (q.res === "part" ? "PARTLY · " + dur(q.hrs).toUpperCase() : "CAN'T REPRODUCE");
      var l2 = q.res === "bad" ? q.why : (q.rcFound ? "root cause: " + RC[d.rc].short : (q.res === "part" ? q.how : (d.rc ? "decision wrong, cause unknown" : "the decision stands")));
      if (!st.started) { l1 = "PRESS PLAY"; l2 = "to run the month and the questions"; col = C.ink2; }
      var sy = y0 + R.length * rowH + (nar ? 14 : 10), sw = Math.min(w - 40, 330), sx = x + w / 2;
      ctx.save(); ctx.translate(sx, sy + 20); ctx.rotate(-0.035);
      ctx.strokeStyle = col; ctx.lineWidth = 2.5; M.roundRect(ctx, -sw / 2, -24, sw, 50, 8); ctx.stroke();
      text(ctx, l1, 0, -8, nar ? 15 : 16, col, 750, "center", C.mono, sw - 20);
      text(ctx, l2, 0, 14, 13.5, col, 600, "center", null, sw - 20);
      ctx.restore();
    }
  }
  function draw() {
    if (!G) layout();
    var ctx = G.ctx, W = G.w, H = G.h, L = G.L, nar = G.nar, on = st.mode === "on", now = st.started ? dayAt(st.t) : HZ;
    ctx.clearRect(0, 0, W, H);
    var c = counts(st.started ? now : -1);
    var t1 = on ? "Motif on" : "Motif off", t2 = on ? (st.rcpt === "full" ? "a full receipt for every decision" : "partial receipts: versions, no hashes") : "app logs only";
    var clk = st.started ? (now <= MONTH ? "Day " + Math.ceil(Math.max(now, 0.01)) + " of the month" : "Week " + Math.ceil(now / 7) + " · " + M.int(c.q) + " questions, " + M.int(c.open) + " open") : "";
    if (!nar) {
      text(ctx, t1 + ": " + t2, 20, 28, 17, on ? C.teal : C.red, 650, "left");
      if (clk) text(ctx, clk, W - 22, 28, 16, C.ink, 600, "right", C.mono);
    } else {
      text(ctx, t1, W / 2, 18, 16, on ? C.teal : C.red, 700);
      text(ctx, t2, W / 2, 40, 15, on ? C.teal : C.red, 600);
      if (clk) text(ctx, clk, W / 2, 62, 14.5, C.ink, 600, "center", C.mono);
    }
    // the month's decisions as a drawer of slips
    text(ctx, nar ? "400 claim decisions, day 1 → 30" : "The month's 400 claim decisions, day 1 → 30", L.gx, L.lab, 15, C.ink, 650, "left");
    var cur = st.started ? current(now) : Q[0], qOf = {};
    Q.forEach(function (q) { qOf[q.d.i] = q; });
    var found = {}; FIX.forEach(function (f) { if (f.at <= now || !st.started) f.others.forEach(function (d) { found[d.i] = 1; }); });
    if (!st.started) found = {};
    DEC.forEach(function (d) {
      var p = slipPos(d.i), sx = p[0], sy = p[1], w = L.sw, h = L.sh;
      var made = !st.started || d.day <= now, q = qOf[d.i];
      if (!made) { ctx.strokeStyle = C.rule; ctx.lineWidth = 1; ctx.strokeRect(sx + 0.5, sy + 0.5, w - 1, h - 1); return; }
      var fill = C.gray, stroke = null, dim = d.out === "paid";
      if (q && st.started && q.arr <= now) {
        if (q.ans <= now) fill = q.res === "ok" ? C.teal : (q.res === "part" ? C.grayInk : C.red);
        else { fill = C.paper; stroke = C.ink; }
      }
      if (found[d.i]) { fill = C.tealSoft; stroke = C.teal; }
      if (dim && fill === C.gray) ctx.globalAlpha = 0.5;
      ctx.fillStyle = fill; ctx.fillRect(sx, sy, w, h); ctx.globalAlpha = 1;
      if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1.6; ctx.strokeRect(sx + 0.8, sy + 0.8, w - 1.6, h - 1.6); }
      if (cur && cur.d.i === d.i && st.started) { ctx.strokeStyle = C.ink; ctx.lineWidth = 2.4; ctx.strokeRect(sx - 3, sy - 3, w + 6, h + 6); }
    });
    // a thread from the current slip to the receipt (wide only)
    if (cur && st.started && !nar) {
      var p = slipPos(cur.d.i);
      ctx.save(); ctx.strokeStyle = C.rule2; ctx.lineWidth = 1.4; ctx.setLineDash([3, 4]);
      ctx.beginPath(); ctx.moveTo(L.gr + 2, p[1] + L.sh / 2); ctx.bezierCurveTo(L.rx - 14, p[1] + L.sh / 2, L.rx - 20, L.ry + 24, L.rx - 2, L.ry + 24); ctx.stroke(); ctx.restore();
    }
    drawReceipt(ctx, cur, now);
    // legend
    var items = [[C.gray, "decision"], [null, "question open"], [C.teal, "explained"], [C.grayInk, "partly"], [C.red, "can't explain"]];
    if (on) items.push(["found", "found by testing the fix"]);
    if (!nar) legend(ctx, items, 22, L.leg);
    else { legend(ctx, items.slice(0, 2), 12, L.leg); legend(ctx, items.slice(2, 5), 12, L.leg + 26); if (items[5]) legend(ctx, items.slice(5), 12, L.leg + 52); }
    // counters
    cnt.q.textContent = M.int(c.q); cnt.ok.textContent = M.int(c.ok); cnt.part.textContent = M.int(c.part); cnt.bad.textContent = M.int(c.bad);
    cnt.med.textContent = c.med === null ? "–" : dur(c.med); cnt.found.textContent = M.int(c.found);
    panels(st.started ? now : -1);
  }
  function legend(ctx, items, x, y) {
    items.forEach(function (it) {
      if (it[0] === "found") { ctx.fillStyle = C.tealSoft; ctx.fillRect(x, y - 6, 16, 12); ctx.strokeStyle = C.teal; ctx.lineWidth = 1.6; ctx.strokeRect(x + 0.8, y - 5.2, 14.4, 10.4); }
      else if (it[0]) { ctx.fillStyle = it[0]; ctx.fillRect(x, y - 6, 16, 12); }
      else { ctx.fillStyle = C.paper; ctx.fillRect(x, y - 6, 16, 12); ctx.strokeStyle = C.ink; ctx.lineWidth = 1.6; ctx.strokeRect(x + 0.8, y - 5.2, 14.4, 10.4); }
      text(ctx, it[1], x + 23, y, 13.5, C.ink2, 500, "left");
      ctx.font = "500 13.5px " + C.sans; x += 23 + ctx.measureText(it[1]).width + 20;
    });
  }

  /* ---------- panels: the question log and the root causes ---------- */
  var logBody = document.querySelector("#rr-log tbody"), causes = document.getElementById("rr-causes"), lastKey = "";
  function panels(now) {
    var key = st.mode + st.rcpt + "|" + Math.floor(now * 2) + "|" + (st.started ? 1 : 0);
    if (key === lastKey) return; lastKey = key;
    var shown = Q.filter(function (q) { return q.arr <= now; }).slice(-7).reverse();
    logBody.innerHTML = shown.length ? shown.map(function (q) {
      var open = q.ans > now, cls = open ? "ok" : (q.res === "ok" ? "ref" : (q.res === "bad" ? "bad" : "ok"));
      var det = q.res === "ok" ? (q.rcFound ? ": " + RC[q.d.rc].short : "") : (q.res === "part" ? ": " + q.how : ": " + q.why);
      var res = open ? "Open" : (q.res === "ok" ? "Explained" : (q.res === "part" ? "Partly" : "Can't explain")) + (det ? "<span class=hide-sm>" + det + "</span>" : "");
      return "<tr class='" + cls + "'><td class=k>" + wk(q.arr).replace(" ", "&nbsp;") + "</td><td>" + q.who.replace("Internal audit sample", "Audit sample") + "<span class='hide-sm'>, " + q.d.city + "</span></td><td class='hide-sm k'>" + q.d.id + "</td><td class=n>" + (open ? "–" : dur(q.hrs)) + "</td><td>" + res + "</td></tr>";
    }).join("") : '<tr class="empty"><td colspan="5" class="note">' + (st.started ? "No questions yet. They arrive weeks after the decisions." : "The log fills as the questions arrive.") + "</td></tr>";
    var on = st.mode === "on", h = "";
    FIX.forEach(function (f) {
      var rc = RC[f.k], seen = f.first && f.first.ans <= now, cls = seen ? "att ref" : "att";
      var line;
      if (!st.started || !seen) line = (!f.first && st.started && now >= HZ - 0.01) ? "Never found from the questions in this run." : "Not found yet.";
      else {
        line = "Found in " + wk(f.first.ans) + " from a " + f.first.who.toLowerCase() + ". ";
        if (!on) line += "The fix ships untested against the past.";
        else if (f.others.length || f.how.indexOf("can't") < 0) line += (f.at <= now ? "Tested against the month: " + M.int(f.others.length) + " other customer" + (f.others.length === 1 ? "" : "s") + " found who never asked." : "Testing the fix against the month…");
        else line += "Can't test the fix: the inputs weren't kept.";
      }
      h += '<div class="' + (seen ? cls : (st.started && !f.first && now >= HZ - 0.01 ? "att bad" : cls)) + '"><b>' + rc.name + "</b><span>" + M.int(f.total) + " decisions hit. " + line + "</span></div>";
    });
    causes.innerHTML = h;
  }

  /* ---------- loop ---------- */
  var lp = M.loop(function (dt) { st.t += dt; if (st.t >= st.end) { st.t = st.end; finish(); draw(); return false; } draw(); });
  function setPlay(s) { playBtn.textContent = s; }
  var runs = [], runsBody = document.querySelector("#rr-runs tbody");
  function finish() {
    if (st.done) return; st.done = true; setPlay("Replay");
    var c = counts(HZ);
    runs.unshift({ mode: st.mode, rcpt: st.rcpt, weeks: st.weeks, c: c }); runs = runs.slice(0, 6);
    runsBody.innerHTML = runs.map(function (r) {
      var md = r.mode === "off" ? '<span class="bad">off</span>' : '<span class="good">on</span> · ' + r.rcpt;
      return "<tr><td>" + md + "</td><td class=n>" + r.weeks + "</td><td class=n>" + M.int(r.c.q) + "</td><td class=n>" + M.int(r.c.ok) + "</td><td class='n hide-sm'>" + M.int(r.c.part) + "</td><td class=n>" + M.int(r.c.bad) + "</td><td class='n hide-sm'>" + (r.c.med === null ? "–" : dur(r.c.med)) + "</td><td class='n hide-sm'>" + r.c.rc + " of 3</td><td class=n>" + M.int(r.c.found) + "</td></tr>";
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

  var rcptSeg = el("[data-ctl=rcpt]");
  function syncRcpt() { var off = st.mode !== "on"; rcptSeg.querySelectorAll("button").forEach(function (b) { b.disabled = off; }); rcptSeg.closest(".ctl").classList.toggle("dim", off); }
  M.bindSeg(el("[data-ctl=mode]"), function (v) { st.mode = v; syncRcpt(); reset(false); });
  M.bindSeg(rcptSeg, function (v) { st.rcpt = v; reset(false); });
  M.bindRange(el("[data-ctl=weeks]"), el("[data-out=weeks]"), function (v) { return v + (v === 1 ? " week" : " weeks"); }, function (v) { st.weeks = v; reset(false); });
  window.addEventListener("resize", function () { var w = canvas.parentNode.clientWidth; if (G && Math.abs(w - G.w) > 2) { layout(); draw(); } });
  window.addEventListener("motifs:theme", function () { C = M.colors(); lastKey = ""; draw(); });

  syncRcpt(); compute(); layout();
  if (M.reduced) { st.t = st.end; st.started = true; finish(); setPlay("Run again"); }
  draw();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { draw(); });
  window.__rr = {
    st: st,
    seek: function (t) { lp.pause(); st.started = true; st.t = Math.min(t, st.end); if (st.t >= st.end) finish(); lastKey = ""; draw(); },
    set: function (sel, v) { var e = el(sel); if (e.tagName === "INPUT") { e.value = v; e.dispatchEvent(new Event("input")); } else el(sel + ' [data-v="' + v + '"]').click(); },
    stats: function () { var c = counts(HZ); return { questions: c.q, ok: c.ok, part: c.part, bad: c.bad, med: c.med === null ? null : dur(c.med), rc: c.rc, found: c.found, wrong: DEC.filter(function (d) { return d.rc; }).length, byRc: FIX.map(function (f) { return f.k + ":" + f.total + "/" + f.others.length; }) }; }
  };
})();
