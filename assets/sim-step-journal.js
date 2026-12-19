/* M23 · Step Journal · simulation
   Offer night at a university admissions office, from 22:00. Four copies of an agent work through 300 applicants,
   four outside actions each: hold a room (housing system), issue the offer (student records), email it (email
   provider), order the welcome pack (mail house). The applicant is marked "processed" at the end, unless a step is waiting for a person.
   The copies restart four times that night, and about 1 call in 30 gets no answer within 30 seconds; some of those
   went through and some didn't.
   Off: after a restart the agent reads "not processed" and starts the applicant again; no answer means try again.
   Save after: each result is saved when it comes back, so a restart resumes at the first unsaved step; a step that
   ran but wasn't saved runs again, and no answer still means try again.
   On (step journal): the intent is saved before the action. A step with an intent and no result is unknown, so code
   asks the system by the step's key before acting; the mail house can't be asked, so a person decides.
   Seeded; every number is illustrative. */
(function () {
  "use strict";
  var M = window.Motifs, root = document.getElementById("sim-sj");
  if (!M || !root) return;

  var SEED = 2323, N = 300, W = 4, RUN_S = 18, HOLD = 1.2, GIVEUP = 30, RESTART = 90, SILENT = 0.033;
  var STEPS = [
    { id: "room", name: "Hold a room", sys: "Housing system", ask: "yes, by our key" },
    { id: "offer", name: "Issue the offer", sys: "Student records system", ask: "yes, by our key" },
    { id: "mail", name: "Email the offer", sys: "Email provider", ask: "yes, by our key" },
    { id: "pack", name: "Order the welcome pack", sys: "Mail house", ask: "no" }
  ];
  var SHORT = ["Room", "Offer", "Email", "Pack"];
  var CRASH = [38 * 60 + 12, 71 * 60 + 40, 103 * 60 + 5, 131 * 60 + 50];  // seconds after 22:00
  var WHY = ["a deploy", "out of memory", "a server moved", "a deploy"];
  var PROG = ["architecture", "nursing", "civil engineering", "music", "marine biology", "law", "computer science", "history", "veterinary science", "economics"];
  var FROM = ["Lagos", "Hanoi", "Leeds", "Quito", "Porto", "Amman", "Dhaka", "Winnipeg", "Kraków", "Nairobi", "Perth", "Medellín"];

  /* ---------- fixed by the seed ---------- */
  var AP = (function () {
    var r = M.rng(SEED), out = [];
    for (var i = 0; i < N; i++) {
      var a = { i: i, prog: r.pick(PROG), from: r.pick(FROM), s: [] };
      for (var k = 0; k < 4; k++) {
        var u = r();
        a.s.push({ think: 12 + r() * 22, act: 1 + r() * 3, silent: u < SILENT ? (u < SILENT * 0.6 ? "did" : "didnt") : "", think2: 10 + r() * 16, act2: 1 + r() * 3 });
      }
      out.push(a);
    }
    return out;
  })();

  var st = { mode: "off", t: 0, done: false, started: false };
  var el = function (s) { return root.querySelector(s); };
  var canvas = el("canvas"), G = null, C = M.colors();
  var cnt = {}; ["done", "rep", "room", "mail", "ask", "person"].forEach(function (k) { cnt[k] = el("[data-c=" + k + "]"); });
  var playBtn = el("[data-act=play]");

  /* ---------- the night, computed up front ---------- */
  var R = null;
  function compute() {
    var mode = st.mode, ev = [], segs = [], stops = [], next = 0;
    var ws = []; for (var w0 = 0; w0 < W; w0++) ws.push({ w: w0, t: w0 * 6, app: null });
    function act(w, a, k, t, known) { a.n[k]++; ev.push({ t: t, type: "act", w: w.w, a: a, k: k, rep: a.n[k] > 1, known: known }); }
    function nextCrash(t) { for (var i = 0; i < CRASH.length; i++) if (CRASH[i] > t) return i; return -1; }
    function take(w) {
      if (next >= N) { w.off = true; return; }
      w.app = { d: AP[next++], n: [0, 0, 0, 0], state: ["", "", "", ""] };
      w.k = 0; w.again = [false, false, false, false]; w.from = w.t;
    }
    function crash(w, ci) {
      var a = w.app, back = CRASH[ci] + RESTART + w.w * 4;
      stops.push({ c: ci, t: CRASH[ci], w: w.w, a: a, n: a.n.slice(), state: a.state.slice(), resume: back });
      segs.push({ w: w.w, a: a, t0: w.from, t1: CRASH[ci] });
      w.t = back; w.from = back; w.k = 0;
      if (mode === "off") { a.state = ["", "", "", ""]; w.again = [true, true, true, true]; }
      else { while (w.k < 4 && a.state[w.k] === "done") w.k++; if (w.k < 4) w.again[w.k] = true; }
    }
    function go(w) {  // one step for one copy
      if (!w.app) { take(w); if (w.off) return; }
      var a = w.app, k = w.k, t = w.t, ci = nextCrash(t), tc = ci < 0 ? Infinity : CRASH[ci];
      if (k === 4) {  // mark the applicant processed
        if (t + 2 > tc) { crash(w, ci); return; }
        w.t = t + 2; segs.push({ w: w.w, a: a, t0: w.from, t1: w.t }); ev.push({ t: w.t, type: "done", w: w.w, a: a }); w.app = null; return;
      }
      var s = a.d.s[k], again = w.again[k];
      if (mode === "on" && a.state[k] === "started") {  // unknown: ask before acting
        if (t + 8 > tc) { crash(w, ci); return; }
        a.state[k] = "done"; w.k++;
        if (k === 3) { a.waits = true; ev.push({ t: t + 1, type: "person", w: w.w, a: a, k: k, did: a.n[k] > 0 }); w.t = t + 1; return; }
        ev.push({ t: t + 2, type: "ask", w: w.w, a: a, k: k, did: a.n[k] > 0 });
        w.t = t + 2;
        if (!a.n[k]) { act(w, a, k, w.t + s.act2, true); w.t += s.act2 + 0.5; }
        return;
      }
      var tA = t + (again ? s.think2 : s.think), silent = again ? "" : s.silent, dur = again ? s.act2 : s.act;
      if (tA >= tc) { crash(w, ci); return; }             // died while thinking: nothing was sent
      a.state[k] = mode === "on" ? "started" : "";
      if (silent) {
        if (silent === "did") act(w, a, k, tA + dur, false);
        if (tA + GIVEUP >= tc) { crash(w, ci); return; }
        ev.push({ t: tA + GIVEUP, type: "silent", w: w.w, a: a, k: k, did: silent === "did" });
        w.t = tA + GIVEUP; w.again[k] = true; return;      // off and save after: acts again; on: asks first
      }
      act(w, a, k, tA + dur, tA + dur + 1.5 < tc);          // once sent, the other system carries it out
      if (tA + dur + 1.5 >= tc) { crash(w, ci); return; }  // the answer was lost with the process
      a.state[k] = "done"; w.t = tA + dur + 1.5; w.k++;
    }
    for (var guard = 0; guard < 20000; guard++) {
      var b = null; ws.forEach(function (w) { if (!w.off && (!b || w.t < b.t)) b = w; });
      if (!b) break; go(b);
    }
    ev.sort(function (x, y) { return x.t - y.t; });
    R = { ev: ev, segs: segs, stops: stops, end: ev[ev.length - 1].t };
    st.end = RUN_S + HOLD;
  }
  // every mode is drawn on the same clock: the longest of the three nights
  var SPAN = 0;
  ["off", "after", "on"].forEach(function (m) { st.mode = m; compute(); SPAN = Math.max(SPAN, R.end); });
  st.mode = "off";
  function secNow(t) { return st.started ? Math.min(SPAN, t / RUN_S * SPAN) : -1; }
  function counts(s) {
    var c = { done: 0, act: 0, rep: 0, byN: [0, 0, 0, 0], byR: [0, 0, 0, 0], ask: 0, askDid: 0, person: 0, personDid: 0, silent: 0, silentDid: 0, people: 0, stops: 0 };
    var seen = {};
    R.ev.forEach(function (e) {
      if (e.t > s) return;
      if (e.type === "done") { if (!e.a.waits) c.done++; }
      else if (e.type === "act") { c.act++; c.byN[e.k]++; if (e.rep) { c.rep++; c.byR[e.k]++; if (!seen[e.a.d.i]) { seen[e.a.d.i] = 1; c.people++; } } }
      else if (e.type === "ask") { c.ask++; if (e.did) c.askDid++; }
      else if (e.type === "person") { c.person++; if (e.did) c.personDid++; }
      else if (e.type === "silent") { c.silent++; if (e.did) c.silentDid++; }
    });
    R.stops.forEach(function (x) { if (x.t <= s) c.stops++; });
    return c;
  }
  function clock(s) { var t = Math.round(s) + 22 * 3600, h = Math.floor(t / 3600) % 24, m = Math.floor(t / 60) % 60; return (h < 10 ? "0" : "") + h + ":" + (m < 10 ? "0" : "") + m; }
  function appNo(a) { return "A-" + (1041 + a.d.i); }

  /* ---------- layout & drawing ---------- */
  function layout() {
    var w = canvas.parentNode.clientWidth, nar = w < 760, L = {};
    G = M.fit(canvas, nar ? 840 : 560);
    L.x = nar ? 34 : 92; L.w = G.w - L.x - (nar ? 12 : 20); L.y = nar ? 98 : 74; L.lh = nar ? 30 : 32; L.gap = 8;
    L.axis = L.y + W * (L.lh + L.gap) + 4;
    L.close = L.axis + (nar ? 34 : 34);
    G.L = L; G.nar = nar;
  }
  function text(ctx, s, x, y, size, color, weight, align, font) { ctx.font = (weight || 600) + " " + size + "px " + (font || C.sans); ctx.fillStyle = color; ctx.textAlign = align || "center"; ctx.textBaseline = "middle"; ctx.fillText(s, x, y); }
  function wrap(ctx, s, maxW, size, weight) {
    ctx.font = (weight || 600) + " " + size + "px " + C.sans;
    var out = [], cur = "";
    s.split(" ").forEach(function (wd) { var t = cur ? cur + " " + wd : wd; if (ctx.measureText(t).width > maxW && cur) { out.push(cur); cur = wd; } else cur = t; });
    if (cur) out.push(cur);
    return out;
  }
  function mark(ctx, kind, x, y, h) {
    if (kind === "person") { ctx.fillStyle = C.paper; ctx.strokeStyle = C.teal; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y + h / 2, 5, 0, 7); ctx.fill(); ctx.stroke(); return; }
    ctx.fillStyle = kind === "rep" ? C.red : C.teal; ctx.fillRect(x - 1.5, y, 3, h);
  }
  // the copy with the most to lose at the latest restart
  function featured(s) {
    var last = -1; R.stops.forEach(function (x) { if (x.t <= s && x.c > last) last = x.c; });
    var best = null;
    R.stops.forEach(function (x) {
      if (x.c !== last) return;
      var v = x.n.filter(Boolean).length + (x.state.indexOf("started") >= 0 ? 4 : 0);
      if (!best || v > best.v) best = { x: x, v: v };
    });
    return best && best.x;
  }
  function timesBy(a, s) { var n = [0, 0, 0, 0]; R.ev.forEach(function (e) { if (e.type === "act" && e.a === a && e.t <= s) n[e.k]++; }); return n; }
  function sayRestart(f, s) {
    var mode = st.mode, ran = f.n.filter(Boolean).length, k = f.state.indexOf("started"), back = s >= f.resume;
    if (mode === "off") {
      if (!ran) return "Nothing had gone out yet for this applicant, so starting again does no harm.";
      return (ran === 1 ? "One step" : ["Two", "Three", "Four"][ran - 2] + " steps") + " had already gone out, but the record says only \"not processed\". " + (back ? "So the agent started this applicant again, and " : "So the agent will start this applicant again, and ") + (ran === 1 ? "that one runs again." : ran === 2 ? "both run again." : "all " + ["three", "four"][ran - 3] + " run again.");
    }
    if (mode === "after") {
      var miss = STEPS.filter(function (q, i) { return f.n[i] > 0 && f.state[i] !== "done"; })[0];
      return miss ? "\"" + miss.name + "\" had gone out, but its result wasn't saved yet. The agent picks up at the first unsaved step, so that one runs again." : "Every finished step was saved, so the agent picks up at the next one. Nothing here runs twice.";
    }
    if (k < 0) return "Finished steps were saved and nothing was in flight. The agent picks up at the next step.";
    if (k === 3) return "\"" + STEPS[3].name + "\" had started, with no result. The mail house can't be asked, so it waits for a person instead of going out again.";
    return "\"" + STEPS[k].name + "\" had started, with no result. Code asks the " + STEPS[k].sys.toLowerCase() + ", using the step's key. " + (f.n[k] > 0 ? "It had gone through, so the step is marked done." : "It hadn't gone through, so the step runs now.");
  }
  function draw() {
    if (!G) layout();
    var ctx = G.ctx, WW = G.w, H = G.h, L = G.L, nar = G.nar, s = secNow(st.t), on = st.mode === "on", off = st.mode === "off";
    ctx.clearRect(0, 0, WW, H);
    var c = counts(s), col = on ? C.teal : C.red;
    var t1 = off ? "Motif off" : on ? "Motif on" : "Save after each step", t2 = off ? "a restart starts the applicant again" : on ? "intent first, then check what's unknown" : "a restart picks up at the first unsaved step";
    if (!nar) {
      text(ctx, t1 + ": " + t2, 20, 24, 17, col, 650, "left");
      text(ctx, "Offer night " + clock(Math.max(0, s)) + " · processed: " + M.int(c.done), WW - 20, 24, 16, C.ink, 600, "right", C.mono);
      text(ctx, "Four copies of the agent. Each gray block is one applicant.", 20, 54, 14, C.ink2, 500, "left");
    } else {
      text(ctx, t1, WW / 2, 16, 16, col, 700); text(ctx, t2, WW / 2, 38, 13, col, 600);
      text(ctx, clock(Math.max(0, s)) + " · processed: " + M.int(c.done), WW / 2, 60, 14, C.ink, 600, "center", C.mono);
      text(ctx, "Four copies; each block is one applicant", WW / 2, 82, 13, C.ink2, 500);
    }
    var X = function (t) { return L.x + t / SPAN * L.w; };
    for (var w = 0; w < W; w++) {
      var y = L.y + w * (L.lh + L.gap);
      text(ctx, nar ? "" + (w + 1) : "Copy " + (w + 1), L.x - 10, y + L.lh / 2, 14, C.ink2, 600, "right");
      ctx.fillStyle = C.sheet2; ctx.fillRect(L.x, y, L.w, L.lh);
    }
    R.segs.forEach(function (g) {
      if (g.t0 > s) return;
      var yy = L.y + g.w * (L.lh + L.gap), x0 = X(g.t0), x1 = X(Math.min(g.t1, s));
      ctx.fillStyle = C.gray; ctx.globalAlpha = g.a.d.i % 2 ? 0.4 : 0.65; ctx.fillRect(x0, yy + 5, Math.max(0.6, x1 - x0 - 0.8), L.lh - 10); ctx.globalAlpha = 1;
    });
    R.ev.forEach(function (e) {
      if (e.t > s) return;
      var kind = e.type === "act" ? (e.rep ? "rep" : "") : e.type === "ask" || e.type === "person" ? e.type : "";
      if (kind) mark(ctx, kind, X(e.t), L.y + e.w * (L.lh + L.gap), L.lh);
    });
    CRASH.forEach(function (t, i) {
      if (t > s) return;
      var x = X(t);
      ctx.save(); ctx.setLineDash([5, 4]); ctx.strokeStyle = C.ink; ctx.lineWidth = 1.8; ctx.beginPath(); ctx.moveTo(x, L.y - 6); ctx.lineTo(x, L.axis); ctx.stroke(); ctx.restore();
      text(ctx, nar ? clock(t) : "restart " + clock(t), x, L.axis + 11, nar ? 12 : 13, C.ink, 600, "center", C.mono);
    });
    /* the last restart, up close */
    var y0 = L.close, px = nar ? 12 : 20, pw = WW - 2 * px, ph = nar ? 478 : 252;
    ctx.fillStyle = C.sheet; M.roundRect(ctx, px, y0, pw, ph, 12); ctx.fill(); ctx.strokeStyle = C.rule2; ctx.lineWidth = 1.2; ctx.stroke();
    var f = st.started ? featured(s) : null, ix = px + 16, iw = pw - 32;
    if (!f) {
      var yy0 = y0 + ph / 2 - 24;
      (st.started ? ["No restart yet.", "Until the first one, the three designs differ only when a system doesn't answer."] : ["Press Play to run offer night:", "300 applicants, four outside actions each, four restarts."]).forEach(function (q) { wrap(ctx, q, iw, 15).forEach(function (ln) { text(ctx, ln, px + pw / 2, yy0, 15, C.ink, 600); yy0 += 22; }); yy0 += 4; });
    } else {
      var a = f.a, now = timesBy(a, s), h1 = "Restart at " + clock(f.t) + ", " + WHY[f.c], h2 = "Applicant " + appNo(a) + ", " + a.d.prog + ", " + a.d.from;
      if (!nar) text(ctx, h1 + ". " + h2, ix, y0 + 24, 15.5, C.ink, 650, "left");
      else { text(ctx, h1, ix, y0 + 22, 14.5, C.ink, 650, "left"); text(ctx, h2, ix, y0 + 44, 13, C.ink2, 600, "left"); }
      var by = y0 + (nar ? 62 : 44), cols = nar ? 2 : 4, bw = (iw - (cols - 1) * 12) / cols, bh = 88;
      for (var k = 0; k < 4; k++) {
        var bx = ix + (k % cols) * (bw + 12), yb = by + Math.floor(k / cols) * (bh + 10), n = now[k], bad = n > 1;
        ctx.fillStyle = bad ? C.redSoft : n ? C.graySoft : C.paper; M.roundRect(ctx, bx, yb, bw, bh, 9); ctx.fill();
        ctx.strokeStyle = bad ? C.red : n ? C.gray : C.rule2; ctx.lineWidth = bad ? 2.4 : 1.4; ctx.stroke();
        text(ctx, nar ? SHORT[k] : STEPS[k].name, bx + 12, yb + 20, nar ? 14 : 14.5, C.ink, 650, "left");
        text(ctx, n + "×", bx + bw - 12, yb + 20, 17, bad ? C.red : n ? C.ink : C.faint, 700, "right", C.mono);
        text(ctx, "at the restart", bx + 12, yb + 46, 12.5, C.ink2, 500, "left");
        var jn = off ? (f.n[k] ? "sent, no record" : "not sent") : f.state[k] === "done" ? "result saved" : f.state[k] === "started" ? "intent saved" : f.n[k] ? "sent, not saved" : "not started";
        text(ctx, jn, bx + 12, yb + 67, nar ? 12.5 : 13.5, f.state[k] && !off ? C.teal : f.n[k] ? C.red : C.ink2, 650, "left", C.mono);
      }
      var ty = by + (nar ? 2 * (bh + 10) : bh + 10) + 12, missed = st.mode === "after" && f.n.some(function (q, i) { return q && f.state[i] !== "done"; });
      var l1 = wrap(ctx, sayRestart(f, s), iw, nar ? 14 : 14.5);
      l1.forEach(function (ln, i) { text(ctx, ln, ix, ty + i * 21, nar ? 14 : 14.5, (off && f.n.some(Boolean)) || missed ? C.red : C.teal, 600, "left"); });
      var sil = null; R.ev.forEach(function (e) { if (e.type === "silent" && e.t <= s) sil = e; });
      if (sil) {
        var had = sil.did ? "had" : "hadn't";
        var q2 = "Latest silence, " + clock(sil.t) + ": the " + STEPS[sil.k].sys.toLowerCase() + " didn't answer in 30 s. " + (on ? (sil.k === 3 ? "A person will check with the mail house." : "Code asked first: the call " + had + " gone through.") : "The agent tried again. The first call " + had + " gone through.");
        var ys = ty + l1.length * 21 + 10;
        wrap(ctx, q2, iw, nar ? 13 : 13.5, 500).forEach(function (ln, i) { text(ctx, ln, ix, ys + i * 19, nar ? 13 : 13.5, C.ink2, 500, "left"); });
      }
    }
    // legend
    var lx = nar ? 12 : 20, ly = nar ? H - 40 : H - 18, x1 = WW - (nar ? 12 : 20);
    [["rep", "action repeated"], ["ask", "checked first"], ["person", "left for a person"], ["stop", "restart"]].forEach(function (it) {
      ctx.font = "500 13px " + C.sans; var tw = ctx.measureText(it[1]).width;
      if (lx + 20 + tw > x1) { lx = nar ? 12 : 20; ly += 22; }
      if (it[0] === "stop") { ctx.save(); ctx.setLineDash([4, 3]); ctx.strokeStyle = C.ink; ctx.lineWidth = 1.8; ctx.beginPath(); ctx.moveTo(lx + 7, ly - 8); ctx.lineTo(lx + 7, ly + 8); ctx.stroke(); ctx.restore(); }
      else mark(ctx, it[0], lx + 7, ly - 8, 16);
      text(ctx, it[1], lx + 18, ly, 13, C.ink2, 500, "left"); lx += 18 + tw + 18;
    });
    if (!nar) text(ctx, "Every number is illustrative", x1, ly, 13, C.faint, 500, "right");
    cnt.done.textContent = M.int(c.done); cnt.rep.textContent = M.int(c.rep); cnt.room.textContent = M.int(c.byR[0]); cnt.mail.textContent = M.int(c.byR[2]);
    cnt.ask.textContent = M.int(c.ask); cnt.person.textContent = M.int(c.person);
    panels(s, c, f);
  }

  /* ---------- panels ---------- */
  var sysBody = document.querySelector("#sj-sys tbody"), jBody = document.querySelector("#sj-journal tbody"), story = document.getElementById("sj-story"), lastKey = "";
  function journalRow(f, k, s) {
    var a = f.a, on = st.mode === "on", what = [];
    var after = R.ev.filter(function (e) { return e.a === a && e.k === k && e.t <= s && e.t > f.t; });
    if (!f.n[k] && !f.state[k] && !after.length) return "";
    if (f.state[k] === "done") what.push(on ? "intent, done" : "done");
    else if (f.state[k] === "started") what.push("intent, no result");
    else if (f.n[k]) what.push("no entry, though it ran");
    after.forEach(function (e) {
      if (e.type === "ask") what.push(e.did ? "asked: it had happened" : "asked: it hadn't");
      else if (e.type === "person") what.push("waiting for a person");
      else if (e.type === "silent") what.push(on && !what.length ? "intent, no answer" : "no answer");
      else if (e.rep) what.push("ran again");
      else if (e.known) what.push(on && !what.length ? "intent, done" : "done");
    });
    return "<tr class='" + (what.indexOf("ran again") >= 0 ? "bad" : "ok") + "'><td class=mono>" + appNo(a) + "-" + (k + 1) + "</td><td>" + STEPS[k].name + "</td><td>" + what.join(" → ") + "</td></tr>";
  }
  function panels(s, c, f) {
    var key = st.mode + "|" + Math.floor(s / 60) + "|" + (st.started ? 1 : 0) + "|" + st.done;
    if (key === lastKey) return; lastKey = key;
    sysBody.innerHTML = STEPS.map(function (q, k) {
      return "<tr class='" + (c.byR[k] ? "bad" : "ok") + "'><td>" + q.sys + "</td><td class=hide-sm>" + q.name + "</td><td>" + q.ask + "</td><td class=n>" + M.int(c.byN[k]) + "</td><td class=n>" + (c.byR[k] ? "+" + M.int(c.byR[k]) : st.done && c.byN[k] < N ? "\u2212" + M.int(N - c.byN[k]) : "0") + "</td></tr>";
    }).join("");
    var rows = f && st.mode !== "off" ? [0, 1, 2, 3].map(function (k) { return journalRow(f, k, s); }).join("") : "";
    jBody.innerHTML = rows || '<tr class="empty"><td colspan="3">' + (st.mode === "off" ? "With the motif off, there's no journal to read." : "Nothing yet. It fills in at the first restart.") + "</td></tr>";
    var so;
    if (!st.done) so = '<p class="note">Every repeat lands in someone else\'s system, and the agent\'s own report won\'t show it. Run the night to the end to see the morning after.</p>';
    else if (st.mode === "off") so = '<div class="title">' + M.int(c.rep) + " repeated actions, for " + M.int(c.people) + ' applicants</div><div class="verdict bad">All ' + M.int(c.done) + " applicants are processed and the report is green. But " + M.int(c.byR[0]) + " extra rooms are held for people who already have one, " + M.int(c.byR[2]) + " people got two offer emails, and " + M.int(c.byR[3]) + " will get two welcome packs.</div>";
    else if (st.mode === "after") so = '<div class="title">' + M.int(c.rep) + " actions still repeated</div><div class=\"verdict bad\">Saving each result took care of most of the restarts. It did nothing for the " + M.int(c.silentDid) + " calls that went through without answering: there was no result to save, so the agent tried again.</div>";
    else so = '<div class="title">' + (c.rep ? M.int(c.rep) + " repeated actions" : "Nothing ran twice") + '</div><div class="verdict good">' + M.int(c.ask) + " unknown steps were checked first: " + M.int(c.askDid) + " had gone through and " + M.int(c.ask - c.askDid) + " hadn't. The mail house can't be asked, so " + M.int(c.person) + " applicants wait for a person in the morning, who'll find that " + M.int(c.personDid) + " packs were ordered and " + M.int(c.person - c.personDid) + " weren't. The report says " + M.int(c.done) + " processed and " + M.int(c.person) + " open, which is true.</div>";
    story.innerHTML = so;
  }

  /* ---------- loop ---------- */
  var lp = M.loop(function (dt) { st.t += dt; if (st.t >= st.end) { st.t = st.end; finish(); draw(); return false; } draw(); });
  function setPlay(q) { playBtn.textContent = q; }
  var runs = [], runsBody = document.querySelector("#sj-runs tbody"), NAMES = { off: "off", after: "save after", on: "on" };
  function finish() {
    if (st.done) return; st.done = true; lastKey = ""; setPlay("Replay");
    runs.unshift({ mode: st.mode, c: counts(SPAN) }); runs = runs.slice(0, 6);
    runsBody.innerHTML = runs.map(function (r) {
      return "<tr><td><span class='" + (r.mode === "on" ? "good" : "bad") + "'>" + NAMES[r.mode] + "</span></td><td class='n hide-sm'>" + M.int(r.c.done) + "</td><td class=n>" + M.int(r.c.rep) + "</td><td class='n hide-sm'>" + M.int(r.c.byR[0]) + "</td><td class='n hide-sm'>" + M.int(r.c.byR[2]) + "</td><td class=n>" + M.int(r.c.ask) + "</td><td class=n>" + M.int(r.c.person) + "</td></tr>";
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
  M.bindSeg(el("[data-ctl=mode]"), function (v) { st.mode = v; reset(false); });
  window.addEventListener("resize", function () { var w = canvas.parentNode.clientWidth; if (G && Math.abs(w - G.w) > 2) { layout(); draw(); } });
  window.addEventListener("motifs:theme", function () { C = M.colors(); lastKey = ""; draw(); });

  compute(); layout();
  if (M.reduced) { st.t = st.end; st.started = true; finish(); setPlay("Run again"); }
  draw();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { draw(); });
  window.__sj = {
    st: st,
    seek: function (t) { lp.pause(); st.started = true; st.t = Math.min(t, st.end); if (st.t >= st.end) finish(); lastKey = ""; draw(); },
    set: function (sel, v) { el(sel + ' [data-v="' + v + '"]').click(); },
    stats: function () { var c = counts(SPAN); c.mode = st.mode; c.endClock = clock(R.end); return c; }
  };
})();
