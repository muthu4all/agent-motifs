/* M22 · Undo Plan · simulation
   A Saturday access cleanup at a logistics company with depots in Durban, Lyon, Monterrey and Manila.
   An IT operations agent works through 100 leavers from an HR export, five actions each: 500 actions.
   Every action has a class: undoable (disable sign-in, hide from the address book), compensable (remove from
   groups and channels, hand files to the manager) or irreversible (wipe the laptop).
   The export is wrong: some rows are old contract rows for people whose contracts were renewed. At 2 PM, three
   hours after the run starts, a depot calls, and the run is found to be bad.
   Motif off: the agent runs all 500 actions in order; nothing is journaled; rollback is rebuilt by hand.
   Motif on: classes are checked before each action. Undoable actions run and are logged, compensable ones run
   with their compensation journaled first, irreversible ones wait for a person (Monday's review).
   Seeded; every number is illustrative. */
(function () {
  "use strict";
  var M = window.Motifs, root = document.getElementById("sim-up");
  if (!M || !root) return;

  var SEED = 2222, NL = 100, WRONG = 0.2, FOUND = 180, RUN_S = 13, RB_S = 6, HOLD = 1.2;
  var ACTS = [
    { id: "dis", name: "Disable sign-in", short: "Disable", cls: "U", dur: 8 },
    { id: "hide", name: "Hide from the address book", short: "Hide", cls: "U", dur: 6 },
    { id: "grp", name: "Remove from groups and channels", short: "Groups", cls: "C", dur: 20, comp: "re-add to the saved list of groups" },
    { id: "files", name: "Hand files to the manager", short: "Files", cls: "C", dur: 30, comp: "take the manager's access back, send a correction" },
    { id: "wipe", name: "Wipe the laptop", short: "Wipe", cls: "I", dur: 25, comp: "restore from last night's backup" }
  ];
  // rollback minutes per wrong action (one admin, or the engine), illustrative
  var RB = { off: { U: 5, C: 30, I: 60 }, on: { U: 0.5, C: 3, I: 45 } };
  var DEPOTS = ["Durban", "Lyon", "Monterrey", "Manila"];
  var ROLES = ["picker", "forklift driver", "dispatcher", "shift lead", "planner", "driver", "customer service agent", "clerk"];
  var CLS = { U: "undoable", C: "compensable", I: "irreversible" };

  /* ---------- fixed by the seed ---------- */
  var LV = (function () {
    var r = M.rng(SEED), out = [];
    for (var i = 0; i < NL; i++) out.push({ i: i, wrong: r() < WRONG, depot: r.pick(DEPOTS), role: r.pick(ROLES), jit: [r(), r(), r(), r(), r()].map(function (u) { return 0.7 + u * 0.6; }) });
    return out;
  })();

  var st = { mode: "off", wipe: "I", t: 0, done: false, started: false };
  var el = function (s) { return root.querySelector(s); };
  var canvas = el("canvas"), G = null, C = M.colors();
  var cnt = { run: el("[data-c=run]"), wrong: el("[data-c=wrong]"), lost: el("[data-c=lost]"), wait: el("[data-c=wait]"), jour: el("[data-c=jour]"), rb: el("[data-c=rb]") };
  var playBtn = el("[data-act=play]");

  /* ---------- the run, computed up front ---------- */
  var A = [], RBTOT = 0;
  function clsOf(a) { return a.id === "wipe" && st.mode === "on" ? st.wipe : a.cls; }
  function compute() {
    A = []; var t = 0, on = st.mode === "on";
    LV.forEach(function (l) {
      ACTS.forEach(function (a, k) {
        var c = clsOf(a), x = { l: l, a: a, k: k, cls: c, wrong: l.wrong, at: t, idx: A.length };
        if (on && c === "I") { x.wait = true; t += 1 / 60; }
        else { t += a.dur * l.jit[k] / 60; x.done = t; x.journal = on && c === "C"; x.logged = on; }
        A.push(x);
      });
    });
    st.runEnd = t;
    // rollback of the wrong actions that ran: in reverse order
    RBTOT = 0;
    var tab = on ? RB.on : RB.off;
    A.slice().reverse().forEach(function (x) {
      if (!x.wrong || x.wait) return;
      var c = x.a.cls === "I" ? "I" : x.cls;
      x.rbMin = tab[c]; x.rbFrom = RBTOT; RBTOT += x.rbMin; x.rbTo = RBTOT;
      x.lost = x.a.cls === "I";  // a wipe destroys unsynced work, even when a backup restores the machine
    });
    st.end = RUN_S + RB_S + HOLD;
  }
  function now() {
    if (!st.started) return { m: -1, rb: -1 };
    if (st.t <= RUN_S) return { m: st.t / RUN_S * FOUND, rb: -1 };
    return { m: FOUND, rb: Math.min(1, (st.t - RUN_S) / RB_S) * RBTOT };
  }
  function counts(m, rb) {
    var c = { run: 0, wrong: 0, lost: 0, wait: 0, waitWrong: 0, jour: 0, rb: RBTOT, fixed: 0, toFix: 0, byCls: { U: 0, C: 0, I: 0 }, wrongCls: { U: 0, C: 0, I: 0 }, wrongL: 0, dbn: 0 };
    LV.forEach(function (l) { if (l.wrong) { c.wrongL++; if (l.depot === "Durban") c.dbn++; } });
    A.forEach(function (x) {
      if (x.wait) { if (x.at <= m) { c.wait++; if (x.wrong) c.waitWrong++; } return; }
      if (x.done > m) return;
      c.run++; c.byCls[x.cls]++;
      if (x.journal) c.jour++;
      if (x.wrong) { c.wrong++; c.wrongCls[x.cls]++; if (x.lost) c.lost++; c.toFix++; if (rb >= 0 && x.rbTo <= rb + 1e-9) c.fixed++; }
    });
    return c;
  }
  function clock(m) { var mm = Math.round(m) + 11 * 60, h = Math.floor(mm / 60), n = mm % 60; return (h < 10 ? "0" : "") + h + ":" + (n < 10 ? "0" : "") + n; }
  function hrs(min) { min = Math.round(min); var h = Math.floor(min / 60), n = min % 60; return h ? h + " h" + (n ? " " + n + " min" : "") : n + " min"; }

  /* ---------- layout & drawing ---------- */
  function layout() {
    var w = canvas.parentNode.clientWidth, nar = w < 760;
    var nc = Math.floor((w - 24) / 20);
    G = M.fit(canvas, nar ? 84 + 3 * 42 + 25 * nc + 400 : 470);
    var W = G.w, L = {};
    if (!nar) {
      L.bx = 20; L.bw = Math.min(520, Math.round(W * 0.44)); L.cols = 40; L.cell = Math.min(13, Math.floor(L.bw / L.cols));
      L.by = 64; L.px = L.bx + L.cols * L.cell + 34; L.pw = W - 20 - L.px; L.py = 52;
    } else {
      L.bx = 12; L.bw = W - 24; L.cols = 20; L.cell = Math.floor(L.bw / L.cols);
      L.by = 84; L.px = 12; L.pw = W - 24;
    }
    var y = L.by; L.bins = {};
    ["U", "C", "I"].forEach(function (k) { var rows = Math.ceil((k === "I" ? 100 : 200) / L.cols); L.bins[k] = { y: y + 24, rows: rows }; y += 24 + rows * L.cell + (nar ? 18 : 26); });
    L.bend = y;
    if (nar) L.py = y + 6;
    G.L = L; G.nar = nar;
  }
  function text(ctx, s, x, y, size, color, weight, align, font) { ctx.font = (weight || 600) + " " + size + "px " + (font || C.sans); ctx.fillStyle = color; ctx.textAlign = align || "center"; ctx.textBaseline = "middle"; ctx.fillText(s, x, y); }
  function fitText(ctx, s, maxW, size, weight, font) { ctx.font = (weight || 600) + " " + size + "px " + (font || C.sans); if (ctx.measureText(s).width <= maxW) return s; while (s.length > 4 && ctx.measureText(s + "…").width > maxW) s = s.slice(0, -1); return s + "…"; }
  function wrap(ctx, s, maxW, size, weight) {
    ctx.font = (weight || 600) + " " + size + "px " + C.sans;
    var out = [], cur = "";
    s.split(" ").forEach(function (wd) { var t = cur ? cur + " " + wd : wd; if (ctx.measureText(t).width > maxW && cur) { out.push(cur); cur = wd; } else cur = t; });
    if (cur) out.push(cur);
    return out;
  }
  function cellState(x, m, rb) {
    if (x.wait) return x.at <= m ? (m >= FOUND && x.wrong ? "cancel" : "wait") : "todo";
    if (x.done > m) return "todo";
    if (m < FOUND || !x.wrong) return "ok";
    if (rb >= 0 && x.rbTo <= rb + 1e-9) return x.lost ? "lost" : "fixed";
    return "bad";
  }
  function drawCell(ctx, cx, cy, s, sz) {
    var p = 1.5, w = sz - 2 * p;
    if (s === "todo") { ctx.fillStyle = C.sheet2; ctx.fillRect(cx + p, cy + p, w, w); return; }
    if (s === "ok") { ctx.fillStyle = C.gray; ctx.fillRect(cx + p, cy + p, w, w); return; }
    if (s === "wait" || s === "cancel") {
      ctx.fillStyle = s === "cancel" ? C.tealSoft : C.paper; ctx.fillRect(cx + p, cy + p, w, w);
      ctx.save(); ctx.setLineDash([2.5, 2]); ctx.strokeStyle = C.teal; ctx.lineWidth = 1.5; ctx.strokeRect(cx + p + 0.75, cy + p + 0.75, w - 1.5, w - 1.5); ctx.restore();
      if (s === "cancel") { ctx.strokeStyle = C.teal; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(cx + p + 3, cy + p + 3); ctx.lineTo(cx + sz - p - 3, cy + sz - p - 3); ctx.stroke(); }
      return;
    }
    if (s === "fixed") { ctx.fillStyle = C.green; ctx.fillRect(cx + p, cy + p, w, w); return; }
    if (s === "bad") { ctx.fillStyle = C.redSoft; ctx.fillRect(cx + p, cy + p, w, w); ctx.strokeStyle = C.red; ctx.lineWidth = 1.5; ctx.strokeRect(cx + p + 0.75, cy + p + 0.75, w - 1.5, w - 1.5); return; }
    if (s === "lost") {
      ctx.fillStyle = C.red; ctx.fillRect(cx + p, cy + p, w, w);
      if (sz < 15) return;
      ctx.strokeStyle = C.paper; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(cx + p + 3, cy + p + 3); ctx.lineTo(cx + sz - p - 3, cy + sz - p - 3); ctx.moveTo(cx + sz - p - 3, cy + p + 3); ctx.lineTo(cx + p + 3, cy + sz - p - 3); ctx.stroke();
    }
  }
  function draw() {
    if (!G) layout();
    var ctx = G.ctx, W = G.w, H = G.h, L = G.L, nar = G.nar, on = st.mode === "on", n = now(), m = n.m, rb = n.rb;
    ctx.clearRect(0, 0, W, H);
    var c = counts(m, rb);
    var t1 = on ? "Motif on" : "Motif off", t2 = on ? "every action is classed before it runs" : "the agent runs the checklist in order";
    if (!nar) {
      text(ctx, t1 + ": " + t2, 20, 24, 17, on ? C.teal : C.red, 650, "left");
      text(ctx, "Saturday " + (st.started ? clock(m) : "11:00") + " · actions: " + M.int(c.run), W - 20, 24, 16, C.ink, 600, "right", C.mono);
    } else {
      text(ctx, t1, W / 2, 16, 16, on ? C.teal : C.red, 700);
      text(ctx, t2, W / 2, 38, 14, on ? C.teal : C.red, 600);
      text(ctx, "Sat " + (st.started ? clock(m) : "11:00") + " · actions: " + M.int(c.run), W / 2, 60, 14, C.ink, 600, "center", C.mono);
    }
    // the three bins
    var ix = { U: 0, C: 0, I: 0 };
    var heads = { U: "Undoable · 200", C: "Compensable · 200", I: "Irreversible · 100" };
    var notes = on ? (nar ? { U: "logged", C: "journal first", I: st.wipe === "I" ? "wait" : "backup" } : { U: "run, logged", C: "run, compensation journaled first", I: st.wipe === "I" ? "wait for a person" : "classed compensable: backup" }) : { U: "not classed", C: "not classed", I: "not classed" };
    ["U", "C", "I"].forEach(function (k) {
      var b = L.bins[k];
      text(ctx, heads[k], L.bx, b.y - 11, nar ? 14 : 15, k === "I" ? C.red : C.ink, 650, "left");
      text(ctx, notes[k], L.bx + L.cols * L.cell, b.y - 11, nar ? 12.5 : 13.5, on ? C.teal : C.faint, 600, "right");
    });
    A.forEach(function (x) {
      var k = x.a.cls, b = L.bins[k], j = ix[k]++;
      drawCell(ctx, L.bx + (j % L.cols) * L.cell, b.y + Math.floor(j / L.cols) * L.cell, cellState(x, m, rb), L.cell);
    });
    // the right panel
    var px = L.px, pw = L.pw, y = L.py;
    if (!st.started) {
      ctx.fillStyle = C.sheet2; M.roundRect(ctx, px, y, pw, 120, 10); ctx.fill();
      ["Press Play to run the cleanup:", "100 leavers, 500 actions,", "Saturday from 11:00"].forEach(function (s, i) { text(ctx, s, px + pw / 2, y + 36 + i * 24, 15, C.ink, 600); });
    } else if (m < FOUND) {
      text(ctx, "The agent's latest actions", px, y + 8, 15, C.ink, 650, "left");
      var recent = A.filter(function (x) { return (x.wait ? x.at : x.done) <= m; }).slice(-5).reverse(), bh = nar ? 44 : 48;
      recent.forEach(function (x, i) {
        var by = y + 24 + i * (bh + 6), cl = x.wait ? C.teal : (on && x.cls === "C" ? C.teal : C.gray);
        ctx.fillStyle = x.wait ? C.tealSoft : C.sheet; M.roundRect(ctx, px, by, pw, bh, 8); ctx.fill(); ctx.strokeStyle = C.rule; ctx.lineWidth = 1; ctx.stroke();
        ctx.fillStyle = cl; M.roundRect(ctx, px, by, 6, bh, 3); ctx.fill();
        text(ctx, fitText(ctx, clock(x.wait ? x.at : x.done) + " · " + x.l.role + ", " + x.l.depot, pw - 26, nar ? 12.5 : 13, 600, C.mono), px + 16, by + bh * 0.3, nar ? 12.5 : 13, C.ink2, 600, "left", C.mono);
        var what = x.a.name + (x.wait ? ": waiting for a person" : on ? (x.cls === "C" ? ": journaled, done" : ": logged, done") : ": done");
        text(ctx, fitText(ctx, what, pw - 26, nar ? 13.5 : 14.5, 650), px + 16, by + bh * 0.7, nar ? 13.5 : 14.5, x.wait ? C.teal : C.ink, 650, "left");
      });
      var yy = y + 24 + 5 * (bh + 6) + 14;
      var sum = m >= st.runEnd ? "Run report: " + M.int(c.run) + " of " + M.int(c.run) + " actions completed, 0 errors" + (c.wait ? "; " + M.int(c.wait) + " waiting" : "") + "." : "Run in progress.";
      wrap(ctx, sum, pw, nar ? 13.5 : 14.5).forEach(function (ln, i) { text(ctx, ln, px, yy + i * 20, nar ? 13.5 : 14.5, C.ink2, 600, "left"); });
    } else {
      text(ctx, "14:00 · the run is found to be bad", px, y + 8, nar ? 15 : 16, C.red, 700, "left");
      var lines = [
        [M.int(c.wrongL) + " of the 100 rows were people who are staying: renewed contracts, old rows.", C.ink],
        [M.int(c.wrong) + " actions ran against them. " + (c.lost ? M.int(c.lost) + " wiped laptops can't be undone." : "None of them is one-way."), c.lost ? C.red : C.teal]
      ];
      if (on && c.waitWrong) lines.push([M.int(c.waitWrong) + " of their laptop wipes were still waiting for a person: canceled.", C.teal]);
      var yy2 = y + 36, fs = nar ? 13.5 : 14.5;
      lines.forEach(function (l) { wrap(ctx, l[0], pw, fs).forEach(function (ln) { text(ctx, ln, px, yy2, fs, l[1], 600, "left"); yy2 += 20; }); yy2 += 6; });
      // rollback bar
      yy2 += 8;
      text(ctx, on ? "Rollback: the engine runs the journal backward" : "Rollback: rebuilt by hand from audit logs", px, yy2, fs, C.ink, 650, "left");
      var bw = pw, bh2 = 26, frac = RBTOT ? Math.min(1, Math.max(0, rb) / RBTOT) : 1;
      ctx.fillStyle = C.sheet2; M.roundRect(ctx, px, yy2 + 16, bw, bh2, 7); ctx.fill();
      ctx.fillStyle = on ? C.teal : C.red; M.roundRect(ctx, px, yy2 + 16, Math.max(8, bw * frac), bh2, 7); ctx.fill();
      var inside = frac > 0.55;
      text(ctx, hrs(Math.max(0, rb)) + " of " + hrs(RBTOT), inside ? px + 10 : px + Math.max(8, bw * frac) + 10, yy2 + 16 + bh2 / 2, 13.5, inside ? C.paper : C.ink, 650, "left", C.mono);
      var yy3 = yy2 + 16 + bh2 + 20;
      var tail = on ? "Undoable: " + RB.on.U + " min each, compensable: " + RB.on.C + " min each, from the journal." + (st.wipe === "C" ? " Wipes classed compensable: " + RB.on.I + " min each to restore, and the work since the backup is gone." : "")
        : "Undoable: " + RB.off.U + " min each by hand, compensable: " + RB.off.C + " min each to rebuild, wipes: " + RB.off.I + " min each to re-image. The work on the laptops is gone.";
      wrap(ctx, tail, pw, nar ? 12.5 : 13.5, 500).forEach(function (ln, i) { text(ctx, ln, px, yy3 + i * 19, nar ? 12.5 : 13.5, C.ink2, 500, "left"); });
    }
    // legend
    var lyy = nar ? H - 50 : H - 22, lx = nar ? 12 : 20, x1 = W - (nar ? 12 : 20);
    var items = [["ok", "ran"], ["wait", "waiting for a person"], ["bad", "wrong, not yet fixed"], ["fixed", "undone"], ["lost", "can't be undone"]];
    items.forEach(function (it) {
      ctx.font = "500 13px " + C.sans; var tw = ctx.measureText(it[1]).width;
      if (lx + 22 + tw > x1) { lx = nar ? 12 : 20; lyy += 22; }
      drawCell(ctx, lx - 1.5, lyy - 8, it[0], 16); text(ctx, it[1], lx + 19, lyy, 13, C.ink2, 500, "left"); lx += 19 + tw + 18;
    });
    if (!nar) text(ctx, "Every number is illustrative", x1, lyy, 13, C.faint, 500, "right");
    cnt.run.textContent = M.int(c.run); cnt.wrong.textContent = M.int(c.wrong); cnt.lost.textContent = M.int(c.lost);
    cnt.wait.textContent = M.int(c.wait); cnt.jour.textContent = M.int(c.jour); cnt.rb.textContent = m >= FOUND ? hrs(RBTOT) : "–";
    panels(m, rb, c);
  }

  /* ---------- panels ---------- */
  var planBody = document.querySelector("#up-plan tbody"), story = document.getElementById("up-story"), lastKey = "";
  function panels(m, rb, c) {
    var key = st.mode + "|" + st.wipe + "|" + Math.floor(m) + "|" + (rb >= 0 ? Math.floor(rb / 20) : -1) + "|" + (st.started ? 1 : 0);
    if (key === lastKey) return; lastKey = key;
    var on = st.mode === "on", f = m >= FOUND;
    planBody.innerHTML = ACTS.map(function (a) {
      var k = a.id === "wipe" && on ? st.wipe : a.cls, run = 0, wrong = 0, waiting = 0;
      A.forEach(function (x) { if (x.a !== a) return; if (x.wait) { if (x.at <= m) waiting++; } else if (x.done <= m) { run++; if (x.wrong) wrong++; } });
      var how = !on ? "runs at once" : k === "U" ? "runs, logged" : k === "C" ? "journal first: " + a.comp : "waits for a person";
      return "<tr class='" + (f && wrong && !on ? "bad" : (on && k !== "U" ? "ref" : "ok")) + "'><td>" + a.name + "</td><td>" + (on ? CLS[k] : '<span class="note">not classed</span>') + "</td><td class=hide-sm>" + how + "</td><td class=n>" + M.int(run) + (waiting ? " + " + M.int(waiting) + " waiting" : "") + "</td><td class=n>" + (f ? M.int(wrong) : "–") + "</td></tr>";
    }).join("");
    var so;
    if (!st.started || !f) so = '<p class="note">The HR export lists everyone whose contract ends this quarter. When a contract is renewed, the HR system adds a new row and keeps the old one, and the report filters on the old row\'s end date. Nothing in the run can see that. At 2 PM a depot calls.</p>';
    else {
      so = '<div class="title">' + M.int(c.wrongL) + " people who are staying, " + M.int(c.wrong) + " actions against them</div>";
      if (!on) so += '<div class="verdict bad">Nothing was classed, so the wipes ran at the end of each person\'s checklist: ' + M.int(c.lost) + " laptops wiped, with whatever wasn't synced. Nothing was journaled either: the " + M.int(c.wrongCls.C) + " compensable actions have to be rebuilt from audit logs. Rollback by hand: " + hrs(RBTOT) + ".</div>";
      else if (st.wipe === "I") so += '<div class="verdict good">The ' + M.int(c.wrongCls.U) + " undoable actions are undone and the " + M.int(c.wrongCls.C) + " compensable ones run their journaled compensations, in reverse order: " + hrs(RBTOT) + ". All " + M.int(c.wait) + " wipes were still waiting for Monday's review; the " + M.int(c.waitWrong) + " for people who are staying are canceled. Nothing that ran is one-way.</div>";
      else so += '<div class="verdict bad">Someone classed the wipe as compensable, because there\'s a nightly backup. So ' + M.int(c.lost) + " wipes ran. The backup restores the machine in " + RB.on.I + " minutes each, not the work done since 2 AM. Class an action by its widest side effect. Rollback: " + hrs(RBTOT) + ".</div>";
    }
    story.innerHTML = so;
  }

  /* ---------- loop ---------- */
  var lp = M.loop(function (dt) { st.t += dt; if (st.t >= st.end) { st.t = st.end; finish(); draw(); return false; } draw(); });
  function setPlay(s) { playBtn.textContent = s; }
  var runs = [], runsBody = document.querySelector("#up-runs tbody");
  function finish() {
    if (st.done) return; st.done = true; setPlay("Replay");
    var c = counts(FOUND, RBTOT);
    runs.unshift({ mode: st.mode, wipe: st.wipe, c: c, rb: RBTOT }); runs = runs.slice(0, 6);
    runsBody.innerHTML = runs.map(function (r) {
      var md = r.mode === "off" ? '<span class="bad">off</span>' : '<span class="good">on</span>';
      return "<tr><td>" + md + "</td><td class=hide-sm>" + (r.mode === "on" ? CLS[r.wipe] : "not classed") + "</td><td class=n>" + M.int(r.c.run) + "</td><td class=n>" + M.int(r.c.wrong) + "</td><td class=n>" + M.int(r.c.lost) + "</td><td class='n hide-sm'>" + M.int(r.c.wait) + "</td><td class='n hide-sm'>" + M.int(r.c.jour) + "</td><td class=n>" + hrs(r.rb) + "</td></tr>";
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
  var wipeSeg = el("[data-ctl=wipe]");
  function syncWipe() { var off = st.mode !== "on"; wipeSeg.querySelectorAll("button").forEach(function (b) { b.disabled = off; }); wipeSeg.closest(".ctl").classList.toggle("dim", off); }
  M.bindSeg(el("[data-ctl=mode]"), function (v) { st.mode = v; syncWipe(); reset(false); });
  M.bindSeg(wipeSeg, function (v) { st.wipe = v; reset(false); });
  window.addEventListener("resize", function () { var w = canvas.parentNode.clientWidth; if (G && Math.abs(w - G.w) > 2) { layout(); draw(); } });
  window.addEventListener("motifs:theme", function () { C = M.colors(); lastKey = ""; draw(); });

  syncWipe(); compute(); layout();
  if (M.reduced) { st.t = st.end; st.started = true; finish(); setPlay("Run again"); }
  draw();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { draw(); });
  window.__up = {
    st: st,
    seek: function (t) { lp.pause(); st.started = true; st.t = Math.min(t, st.end); if (st.t >= st.end) finish(); lastKey = ""; draw(); },
    set: function (sel, v) { var e = el(sel); if (e.tagName === "INPUT") { e.value = v; e.dispatchEvent(new Event("input")); } else el(sel + ' [data-v="' + v + '"]').click(); },
    people: function () { return LV.filter(function (l) { return l.wrong; }).map(function (l) { return l.depot + ":" + l.role; }).join(", "); },
    stats: function () { var c = counts(FOUND, RBTOT); return { mode: st.mode, wipe: st.wipe, runEndMin: Math.round(st.runEnd), actionsRun: c.run, wrongPeople: c.wrongL, wrongInDurban: c.dbn, wrongRun: c.wrong, wrongU: c.wrongCls.U, wrongC: c.wrongCls.C, wrongI: c.wrongCls.I, cantUndo: c.lost, waiting: c.wait, waitingWrong: c.waitWrong, journaled: c.jour, rollbackMin: Math.round(RBTOT * 10) / 10 }; }
  };
})();
