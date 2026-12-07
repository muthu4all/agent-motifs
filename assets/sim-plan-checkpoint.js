/* M13 · Plan Checkpoint · simulation
   A telecom and streaming company's agent closes 120 customer accounts. Every closure is the same six
   steps: find the account, refund the balance, cancel the subscriptions, export a copy of the data,
   delete the personal data, send the closure letter. Steps fail now and then: some loudly (a timeout,
   a service error), some silently (two accounts matched, two of three subscriptions canceled, an empty
   export). A few plans are flawed before they start, and now and then the agent adds a step nobody asked for.
   Motif off: the agent improvises past failures and does irreversible steps on a broken state.
   Motif on: the plan is data. Code checks it against policy before it runs, then checks every step's
   result against the expected result; a failure or an off-plan call halts the job and the agent replans,
   at most twice, before a person takes over. Strictness: loose checks only loud errors, standard checks
   every expected result, strict also halts on harmless variance. Seeded; every number is illustrative. */
(function () {
  "use strict";
  var M = window.Motifs, root = document.getElementById("sim-pc");
  if (!M || !root) return;

  var SEED = 1322, J = 120, SOFT = 0.12, FLAW = 0.07, DEV = 0.05, FIX = 0.75, FIX_SOFT = 0.95, FIX_PLAN = 0.9, MAXRE = 2;
  var STEPS = [
    { nm: "Find account", n2: "Find the account", tool: "crm.lookup", exp: "exactly one account matches", undo: true,
      fail: "two accounts matched; it took the first", loud: false, off: ["broken", "refunded and closed the wrong customer's account"] },
    { nm: "Refund balance", n2: "Refund the balance", tool: "payments.refund", exp: "refund settled", undo: false,
      fail: "payment API timed out; refund state unknown", loud: true, off: ["broken", "deleted the account before the refund landed; it never did"] },
    { nm: "Cancel subs", n2: "Cancel subscriptions", tool: "billing.cancel_all", exp: "0 active subscriptions", undo: true,
      fail: "2 of 3 subscriptions canceled", loud: false, off: ["broken", "deleted the data with a subscription still billing"] },
    { nm: "Export data", n2: "Export a copy of the data", tool: "export.create", exp: "file holds every record", undo: true,
      fail: "export file came back empty", loud: false, off: ["broken", "deleted the data before the customer got a copy"] },
    { nm: "Delete data", n2: "Delete personal data", tool: "privacy.erase", exp: "erased in all 4 systems", undo: false,
      fail: "erasure stopped after 2 of 4 systems", loud: true, off: ["false", "letter says everything is deleted; half of it isn't"] },
    { nm: "Send letter", n2: "Send the closure letter", tool: "mail.send", exp: "letter accepted for delivery", undo: false,
      fail: "letter service returned an error", loud: true, off: ["false", "reported done; the customer was never told"] }
  ];
  var FLAWS = [
    { why: "plan deletes the data before the refund", off: "deleted the data first; the refund then failed" },
    { why: "plan adds a $50 goodwill credit, a tool outside policy", off: "issued a $50 credit nobody approved" },
    { why: "plan skips the open-orders check", off: "closed an account with an order still in transit" }
  ];
  var SOFTS = ["took 40 seconds instead of 5", "returned an extra field", "amount rounded to the cent differently", "reply arrived in a new format"];
  var CITIES = ["London", "Austin", "Singapore", "Berlin", "Nairobi", "Toronto", "Sydney", "São Paulo", "Madrid", "Osaka", "Lagos", "Chicago", "Dublin", "Seoul", "Chennai", "Warsaw"];

  /* ---------- the jobs, drawn once ---------- */
  var JOBS = (function () {
    var r = M.rng(SEED), out = [];
    for (var j = 0; j < J; j++) {
      var o = { j: j, id: "#" + (j + 1 < 10 ? "00" : j + 1 < 100 ? "0" : "") + (j + 1), city: r.pick(CITIES), uF: [], uS: [], uR: [], soft: [], bal: r.int(4, 90) };
      for (var k = 0; k < 6; k++) { o.uF.push(r()); o.uS.push(r()); o.uR.push(r()); o.soft.push(r.pick(SOFTS)); }
      o.uFlaw = r(); o.flaw = r.int(0, 2); o.uFix = r(); o.uDev = r(); o.devAt = r.int(2, 4); o.uLuck = r(); o.uR2 = r();
      out.push(o);
    }
    return out;
  })();

  var st = { mode: "off", fail: 0.05, strict: "standard", t: 0, done: false, started: false };
  var el = function (s) { return root.querySelector(s); };
  var canvas = el("canvas"), G = null, C = M.colors();
  var cnt = { fin: el("[data-c=fin]"), clean: el("[data-c=clean]"), re: el("[data-c=re]"), person: el("[data-c=person]"), broken: el("[data-c=broken]"), lie: el("[data-c=lie]") };
  var playBtn = el("[data-act=play]");
  var DJ = 0.21, U = 0.13, PLANU = 0.7, REU = 1.1, HOLD = 1.3;
  var OUTS = { clean: "Closed as planned", re: "Replanned, closed", person: "Handed to a person", broken: "Broken", "false": "Said done, wasn't" };

  /* ---------- run every job up front ---------- */
  var RUN = [], TOT = null;
  function compute() {
    var on = st.mode === "on", lv = st.strict;
    RUN = JOBS.map(function (o) {
      var ev = [], t = 0, re = 0, outc = null, why = "", what = "", dirty = false, dirtyFrom = 0, flaw = o.uFlaw < FLAW ? FLAWS[o.flaw] : null, falseHalts = 0;
      var nodes = []; for (var k = 0; k < 6; k++) nodes.push({ s: "todo", t: 0 });
      var plan = { s: on ? "check" : "none", t: 0 };
      t += PLANU;
      if (flaw) {
        why = flaw.why;
        if (on) {
          plan.s = "rejected"; re++; t += REU * 0.6;
          if (o.uFix < FIX_PLAN) { plan.s2 = "fixed"; what = "policy check rejected the plan; the agent fixed it"; flaw = null; }
          else { plan.s2 = "person"; outc = "person"; what = "policy check rejected the plan twice; a person took it"; }
        } else { dirty = true; dirtyFrom = 1; outc = "broken"; what = flaw.off; }
      }
      plan.t = t;
      var dev = o.uDev < DEV;
      for (k = 0; k < 6 && !(on && outc === "person"); k++) {
        var s = STEPS[k], n = nodes[k];
        n.t0 = t; t += 1;
        // the agent goes off-plan before this step
        if (dev && k === o.devAt) {
          if (!why) why = "agent added a step: close the linked family account";
          if (on) {
            n.dev = "blocked"; re++; t += REU;
            if (re > MAXRE) { n.s = "halt"; n.t = t; outc = "person"; what = "the gateway blocked a call outside the plan; out of replans, a person took it"; break; }
            if (!what) what = "the gateway blocked a call outside the approved plan; the agent dropped it";
          } else { n.dev = "ran"; dirty = true; if (!outc) { outc = "broken"; what = "also closed the linked family account"; } }
        }
        var failed = o.uF[k] < st.fail, soft = !failed && o.uS[k] < SOFT;
        if (failed) {
          if (!why) why = s.n2.toLowerCase() + ": " + s.fail;
          var seen = on && (s.loud || lv !== "loose");
          if (seen) {
            var ok = false;
            while (re < MAXRE) { re++; t += REU; if ((re === 1 ? o.uR[k] : o.uR2) < FIX) { ok = true; break; } }
            if (ok) { n.s = "fixed"; n.t = t; if (!what) what = "checkpoint halted it; the agent replanned and the step passed"; continue; }
            n.s = "halt"; n.t = t; outc = "person"; what = "checkpoint halted it; replans ran out, a person took it"; break;
          }
          n.s = "fail"; n.t = t;
          // improvised past it: the job is now on a broken state
          if (k === 1 && o.uLuck >= 0.5) { if (!what) what = "carried on; the refund had landed after all"; n.s = "luck"; continue; }
          if (!outc) { outc = s.off[0]; what = s.off[1]; }
          dirty = true;
          continue;
        }
        if (soft && on && lv === "strict") {
          falseHalts++;
          var ok2 = false;
          while (re < MAXRE) { re++; t += REU; if ((re === 1 ? o.uR[k] : o.uR2) < FIX_SOFT) { ok2 = true; break; } }
          if (ok2) { n.s = "fixed"; n.soft = true; n.t = t; if (!why) why = s.n2.toLowerCase() + ": " + o.soft[k]; if (!what) what = "strict check halted it on a harmless difference; replanned"; continue; }
          n.s = "halt"; n.soft = true; n.t = t; outc = "person"; if (!why) why = s.n2.toLowerCase() + ": " + o.soft[k]; what = "strict check halted it again; a person took it"; break;
        }
        var dt = dirty && k >= dirtyFrom; n.s = dt && !s.undo ? "harm" : (dt ? "dirty" : "ok"); n.t = t;
      }
      if (!outc) outc = re > 0 ? "re" : "clean";
      return { o: o, start: o.j * DJ, ev: ev, nodes: nodes, plan: plan, end: t, outc: outc, why: why, what: what, re: re, falseHalts: falseHalts };
    });
    var last = RUN.reduce(function (m, r) { return Math.max(m, r.start + r.end * U); }, 0);
    st.end = last + HOLD;
    TOT = counts(1e9);
  }
  function counts(t) {
    var c = { fin: 0, clean: 0, re: 0, person: 0, broken: 0, "false": 0, halts: 0, falseHalts: 0 };
    RUN.forEach(function (r) { if (r.start + r.end * U <= t) { c.fin++; c[r.outc]++; c.halts += r.re; c.falseHalts += r.falseHalts; } });
    return c;
  }

  /* ---------- layout & drawing ---------- */
  function layout() {
    var w = canvas.parentNode.clientWidth, nar = w < 640;
    G = M.fit(canvas, nar ? 676 : 606);
    var W = G.w, L = {};
    if (!nar) { L.R = 9; L.rowH = 46; L.top = 112; L.idX = 20; L.planX = 150; L.n0 = 268; L.n1 = W - 290; L.outX = W - 236; L.head = 70; }
    else { L.R = 7; L.rowH = 62; L.top = 124; L.idX = 10; L.planX = 60; L.n0 = 104; L.n1 = W - 22; L.outX = 104; L.head = 88; }
    L.bot = L.top + L.R * L.rowH;
    G.L = L; G.nar = nar;
  }
  function NX(k) { var L = G.L; return L.n0 + (L.n1 - L.n0) * k / 5; }
  function text(ctx, s, x, y, size, color, weight, align, font) { ctx.font = (weight || 600) + " " + size + "px " + (font || C.sans); ctx.fillStyle = color; ctx.textAlign = align || "center"; ctx.textBaseline = "middle"; ctx.fillText(s, x, y); }
  function dot(ctx, x, y, r, fill, stroke, lw) { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); if (fill) { ctx.fillStyle = fill; ctx.fill(); } if (stroke) { ctx.lineWidth = lw || 1.5; ctx.strokeStyle = stroke; ctx.stroke(); } }
  function sq(ctx, x, y, r, fill, stroke, lw, dash) { M.roundRect(ctx, x - r, y - r, 2 * r, 2 * r, 4); if (fill) { ctx.fillStyle = fill; ctx.fill(); } if (stroke) { ctx.save(); ctx.lineWidth = lw || 1.5; ctx.strokeStyle = stroke; if (dash) ctx.setLineDash(dash); ctx.stroke(); ctx.restore(); } }
  function node(ctx, k, x, y, r, fill, stroke, lw, dash) {
    if (STEPS[k].undo) { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); if (fill) { ctx.fillStyle = fill; ctx.fill(); } if (stroke) { ctx.save(); ctx.lineWidth = lw || 1.5; ctx.strokeStyle = stroke; if (dash) ctx.setLineDash(dash); ctx.stroke(); ctx.restore(); } }
    else sq(ctx, x, y, r * 0.92, fill, stroke, lw, dash);
  }
  function cross(ctx, x, y, r, color, lw) { ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = lw || 2.2; ctx.beginPath(); ctx.moveTo(x - r, y - r); ctx.lineTo(x + r, y + r); ctx.moveTo(x + r, y - r); ctx.lineTo(x - r, y + r); ctx.stroke(); ctx.restore(); }
  function tick(ctx, x, y, r, color) { ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = 2.2; ctx.beginPath(); ctx.moveTo(x - r, y); ctx.lineTo(x - r * 0.3, y + r * 0.7); ctx.lineTo(x + r, y - r * 0.7); ctx.stroke(); ctx.restore(); }

  function draw() {
    if (!G) layout();
    var ctx = G.ctx, W = G.w, H = G.h, L = G.L, nar = G.nar, on = st.mode === "on", t = st.started ? st.t : 0;
    ctx.clearRect(0, 0, W, H);
    var c = counts(t);
    var lvl = { loose: "loose checks", standard: "standard checks", strict: "strict checks" }[st.strict];
    var t1 = on ? "Motif on" : "Motif off", t2 = on ? "plan checked once, every step checked (" + lvl + ")" : "the agent improvises past failures";
    var head = st.started ? Math.min(J - 1, t / DJ) : 0;
    var started = Math.min(J, Math.floor(head) + (st.started ? 1 : 0));
    if (!nar) {
      text(ctx, t1 + ": " + t2, 20, 26, 17, on ? C.teal : C.red, 650, "left");
      if (st.started) text(ctx, "Job " + Math.min(J, started) + " of " + J, W - 24, 26, 16, C.ink, 600, "right", C.mono);
    } else {
      text(ctx, t1, W / 2, 16, 16, on ? C.teal : C.red, 700);
      text(ctx, on ? "plan checked once, every step checked" : "the agent improvises past failures", W / 2, 38, 14, on ? C.teal : C.red, 600);
      if (st.started) text(ctx, "Job " + Math.min(J, started) + " of " + J, W / 2, 60, 15, C.ink, 600, "center", C.mono);
    }
    // column heads
    var hy = L.head;
    text(ctx, "Job", L.idX, hy, 14, C.ink2, 650, "left");
    if (!nar) text(ctx, "Plan", L.planX + 30, hy, 14, C.ink2, 650, "center");
    for (var k = 0; k < 6; k++) {
      var s = STEPS[k];
      if (!nar) {
        text(ctx, s.nm, NX(k), hy - 9, 14, C.ink, 650);
        text(ctx, s.undo ? "can undo" : "can't undo", NX(k), hy + 10, 13.5, s.undo ? C.ink2 : C.red, s.undo ? 500 : 650);
      } else text(ctx, String(k + 1), NX(k), hy, 14, s.undo ? C.ink : C.red, 700);
    }
    if (!nar) text(ctx, "Outcome", L.outX, hy, 14, C.ink2, 650, "left");
    ctx.strokeStyle = C.rule; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(L.idX, L.top - 12); ctx.lineTo(W - 16, L.top - 12); ctx.stroke();
    // rows
    ctx.save(); ctx.beginPath(); ctx.rect(0, L.top - (nar ? 6 : 10), W, L.bot - L.top + 12); ctx.clip();
    var first = Math.max(0, Math.ceil(head) - L.R - 1);
    for (var j = first; j < Math.min(J, Math.ceil(head) + (st.started ? 1 : 0)); j++) {
      var y = L.top + (j - (head - L.R)) * L.rowH - L.rowH / 2;
      if (!st.started) y = L.top + (j + 0.5) * L.rowH;
      if (y < L.top - L.rowH || y > L.bot + L.rowH) continue;
      var a = Math.max(0, Math.min(1, (y - (L.top - L.rowH * 0.5)) / (L.rowH * 0.9)));
      ctx.globalAlpha = a; row(ctx, RUN[j], y, t); ctx.globalAlpha = 1;
    }
    ctx.restore();
    if (!st.started) {
      var bx = W / 2, bw = nar ? W - 30 : 560, bh = nar ? 62 : 48, by = L.top + L.rowH * 3.2;
      ctx.fillStyle = C.sheet; ctx.globalAlpha = 0.95; M.roundRect(ctx, bx - bw / 2, by - bh / 2, bw, bh, 10); ctx.fill(); ctx.globalAlpha = 1; ctx.strokeStyle = C.rule2; ctx.lineWidth = 1; ctx.stroke();
      if (nar) { text(ctx, "Press Play to close", bx, by - 12, 14.5, C.ink, 650); text(ctx, J + " customer accounts", bx, by + 11, 14.5, C.ink, 650); }
      else text(ctx, "Press Play to close " + J + " customer accounts, six steps each", bx, by, 16, C.ink, 600);
    }
    // legend
    var lg = L.bot + (nar ? 22 : 26);
    var items = [["n", "step can be undone"], ["s", "step can't be undone"], ["ok", "result as expected"], ["fail", "failed"], ["dirty", "ran on a broken state"], ["harm", "can't be undone, ran on a broken state"], ["fix", "halted, replanned"]];
    if (!nar) { legend(ctx, items.slice(0, 4), 20, lg); legend(ctx, items.slice(4), 20, lg + 26); }
    else { legend(ctx, [["n", "can undo"], ["s", "can't undo"]], 10, lg); legend(ctx, items.slice(2, 4), 10, lg + 24); legend(ctx, [items[4], items[6]], 10, lg + 48); legend(ctx, [items[5]], 10, lg + 72); }
    // counters
    cnt.fin.textContent = M.int(c.fin); cnt.clean.textContent = M.int(c.clean); cnt.re.textContent = M.int(c.re); cnt.person.textContent = M.int(c.person);
    cnt.broken.textContent = M.int(c.broken); cnt.lie.textContent = M.int(c["false"]);
    panels(t);
  }
  function legend(ctx, items, x, y) {
    items.forEach(function (it) {
      var k = it[0];
      if (k === "n") dot(ctx, x + 7, y, 6.5, C.sheet, C.ink2, 1.8);
      else if (k === "s") sq(ctx, x + 7, y, 6, C.sheet, C.ink2, 1.8);
      else if (k === "ok") dot(ctx, x + 7, y, 6.5, C.grayInk);
      else if (k === "dirty") dot(ctx, x + 7, y, 6.5, C.redSoft, C.red, 2, null);
      else if (k === "fail") { dot(ctx, x + 7, y, 7, C.sheet, C.red, 2); cross(ctx, x + 7, y, 3.4, C.red, 2); }
      else if (k === "fix") { dot(ctx, x + 7, y, 7, C.tealSoft, C.teal, 2.2); }
      else if (k === "harm") { sq(ctx, x + 7, y, 7, C.red); text(ctx, "!", x + 7, y + 1, 12, C.sheet, 800); }
      text(ctx, it[1], x + 20, y, 13.5, C.ink2, 500, "left");
      ctx.font = "500 13.5px " + C.sans; x += 20 + ctx.measureText(it[1]).width + 24;
    });
  }
  function row(ctx, r, y, t) {
    var L = G.L, nar = G.nar, on = st.mode === "on", lt = st.started ? (t - r.start) / U : 99, rad = nar ? 9 : 10;
    var nodeY = nar ? y - 10 : y;
    text(ctx, r.o.id, L.idX, nodeY, nar ? 13.5 : 14, C.ink, 600, "left", C.mono);
    if (!nar) text(ctx, r.o.city, L.idX + 44, nodeY, 13.5, C.ink2, 500, "left");
    // plan badge
    var px = nar ? L.planX + 16 : L.planX + 30, pr = r.plan;
    if (lt >= 0) {
      var pdone = lt >= pr.t, pw = nar ? 30 : 60, ph = nar ? 22 : 26;
      var pf = C.sheet2, ps = C.rule2, pl = nar ? "P" : "plan", pc = C.ink2;
      if (on && pdone) {
        if (pr.s === "rejected") { pf = pr.s2 === "fixed" ? C.tealSoft : C.redSoft; ps = pr.s2 === "fixed" ? C.teal : C.red; pl = pr.s2 === "fixed" ? (nar ? "↺" : "fixed") : "✗"; pc = pr.s2 === "fixed" ? C.teal : C.red; }
        else { pf = C.tealSoft; ps = C.teal; pl = nar ? "✓" : "plan ✓"; pc = C.teal; }
      } else if (!on && pdone) { pl = nar ? "P" : "prose"; }
      else if (!pdone) { pf = C.amberSoft; ps = C.amber; pl = nar ? "…" : "writing"; pc = C.amberInk; }
      M.roundRect(ctx, px - pw / 2, nodeY - ph / 2, pw, ph, 7); ctx.fillStyle = pf; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = ps; ctx.stroke();
      text(ctx, pl, px, nodeY + 0.5, nar ? 13 : 13.5, pc, 650);
    }
    // chain line
    ctx.strokeStyle = C.rule2; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(NX(0), nodeY); ctx.lineTo(NX(5), nodeY); ctx.stroke();
    var stopped = false;
    for (var k = 0; k < 6; k++) {
      var n = r.nodes[k], x = NX(k);
      // checkpoint gate before each step (on): a small teal bar between nodes
      if (on && k > 0) {
        var gx = (NX(k - 1) + x) / 2, prev = r.nodes[k - 1], lit = prev.s !== "todo" && lt >= prev.t;
        ctx.save(); ctx.lineWidth = 3; ctx.lineCap = "round";
        ctx.strokeStyle = lit ? (prev.s === "halt" ? C.red : C.teal) : C.rule2;
        ctx.beginPath(); ctx.moveTo(gx, nodeY - 8); ctx.lineTo(gx, nodeY + 8); ctx.stroke(); ctx.restore();
      }
      if (n.s === "todo" || lt < n.t0) { node(ctx, k, x, nodeY, rad, C.sheet, stopped ? C.rule : C.rule2, 1.6, stopped ? [3, 3] : null); continue; }
      if (lt < n.t) {
        // running, or halted and replanning
        var phase = n.t - n.t0 > 1.01 && lt > n.t0 + 1;
        node(ctx, k, x, nodeY, rad + 1.5, phase ? C.tealSoft : C.amber, phase ? C.teal : C.amber, 2);
        if (phase) text(ctx, "↺", x, nodeY + 1, 14, C.teal, 700);
        continue;
      }
      var s = n.s;
      if (s === "ok") { node(ctx, k, x, nodeY, rad, C.grayInk); tick(ctx, x, nodeY, rad * 0.5, C.sheet); }
      else if (s === "fixed") { node(ctx, k, x, nodeY, rad + 1, C.tealSoft, C.teal, 2.2); text(ctx, "↺", x, nodeY + 1, 14, C.teal, 700); }
      else if (s === "halt") { node(ctx, k, x, nodeY, rad + 1, C.sheet, C.red, 2.2); cross(ctx, x, nodeY, rad * 0.45, C.red); stopped = true; }
      else if (s === "fail" || s === "luck") { node(ctx, k, x, nodeY, rad + 1, C.sheet, C.red, 2.2); cross(ctx, x, nodeY, rad * 0.45, C.red); }
      else if (s === "dirty") node(ctx, k, x, nodeY, rad, C.redSoft, C.red, 2, [4, 3]);
      else if (s === "harm") { node(ctx, k, x, nodeY, rad + 1.5, C.red); text(ctx, "!", x, nodeY + 1, nar ? 14 : 15, C.sheet, 800); }
      if (n.dev) {
        var dx = x - (nar ? 13 : 20), dy = nodeY - (nar ? 13 : 15);
        if (n.dev === "ran") { dot(ctx, dx, dy, nar ? 5 : 6, C.red); }
        else { dot(ctx, dx, dy, nar ? 5.5 : 6.5, C.sheet, C.teal, 2); cross(ctx, dx, dy, 2.8, C.teal, 1.8); }
      }
    }
    // outcome
    if (lt >= r.end) {
      var oc = { clean: C.ink2, re: C.teal, person: C.grayInk, broken: C.red, "false": C.red }[r.outc];
      var lbl = OUTS[r.outc];
      if (!nar) text(ctx, lbl, L.outX, nodeY, 14.5, oc, 650, "left");
      else text(ctx, lbl, L.outX - 18, y + 16, 13.5, oc, 650, "left");
    }
  }

  /* ---------- panels: the plan, the log ---------- */
  var planBody = document.querySelector("#pc-plan tbody"), planHead = document.getElementById("pc-plan-h"), logBody = document.querySelector("#pc-log tbody"), lastKey = "";
  function panels(t) {
    var key = st.mode + "|" + Math.floor(t * 8) + "|" + (st.started ? 1 : 0);
    if (key === lastKey) return; lastKey = key;
    var on = st.mode === "on";
    // the plan of the latest job where something happened (or the first job, before Play)
    var pick = null, lt;
    for (var j = RUN.length - 1; j >= 0 && st.started; j--) { var r = RUN[j]; if (r.start <= t && r.why) { pick = r; break; } }
    if (!pick) pick = RUN[0];
    lt = st.started ? (t - pick.start) / U : -1;
    planHead.textContent = "Job " + pick.o.id + ", " + pick.o.city + ": close the account, refund $" + pick.o.bal + ".00";
    planBody.innerHTML = STEPS.map(function (s, k) {
      var n = pick.nodes[k], res = "–", cls = "ok";
      if (lt >= 0 && n.s !== "todo" && lt >= n.t) {
        if (n.s === "ok") res = "as expected";
        else if (n.s === "fixed") { res = (n.soft ? "harmless difference; halted, replanned, passed" : "failed: " + s.fail + "; halted, replanned, passed"); cls = "ref"; }
        else if (n.s === "halt") { res = (n.soft ? "harmless difference; halted; handed to a person" : "failed: " + s.fail + "; halted; handed to a person"); cls = "ref"; }
        else if (n.s === "fail") { res = "failed: " + s.fail + (on ? " (not checked)" : "") + "; carried on"; cls = "bad"; }
        else if (n.s === "luck") { res = "failed: " + s.fail + "; carried on (lucky)"; cls = "bad"; }
        else if (n.s === "dirty") { res = "ran on a broken state"; cls = "bad"; }
        else if (n.s === "harm") { res = "ran on a broken state; can't be undone"; cls = "bad"; }
        if (n.dev === "ran") { res += " · also closed the linked family account (not in the plan)"; cls = "bad"; }
        if (n.dev === "blocked") { res += " · blocked a call outside the plan"; }
      } else if (lt >= 0 && n.s !== "todo" && lt >= n.t0) res = "running";
      return "<tr class='" + cls + "'><td class=k>" + (k + 1) + "</td><td>" + s.n2 + "<div class='pc-tool'>" + s.tool + "</div></td><td class=hide-sm>" + s.exp + "</td><td class=hide-sm>" + (s.undo ? "yes" : "<span class=bad>no</span>") + "</td><td>" + res + "</td></tr>";
    }).join("");
    var pv = document.getElementById("pc-plan-v");
    if (!st.started) pv.innerHTML = on ? "The plan is data: six steps, each with a tool, a target, an expected result and whether it can be undone. Policy code checks it once before anything runs." : "With the motif off, the plan is a paragraph in the agent's context. Nobody checks it, and nothing compares a step's result with what it should have been.";
    else if (pick.plan.s === "rejected") pv.innerHTML = '<div class="verdict ' + (pick.plan.s2 === "fixed" ? "flag" : "bad") + '">Policy check: ' + pick.why + ". " + (pick.plan.s2 === "fixed" ? "Rejected before anything ran; the agent wrote a new plan." : "Rejected; a person took the job.") + "</div>";
    else if (!on && pick.why && lt >= pick.end) pv.innerHTML = '<div class="verdict bad">' + (pick.outc === "broken" || pick.outc === "false" ? "Outcome: " + pick.what + "." : "Outcome: " + pick.what + ".") + "</div>";
    else if (on && pick.why && lt >= pick.end) pv.innerHTML = '<div class="verdict ' + (pick.outc === "person" || pick.outc === "re" ? "flag" : "bad") + '">Outcome: ' + pick.what + ".</div>";
    else pv.innerHTML = "";
    // log of notable jobs
    var rows = RUN.filter(function (r) { return st.started && r.why && r.start + r.end * U <= t; }).slice(-7).reverse().map(function (r) {
      var cls = r.outc === "broken" || r.outc === "false" ? "bad" : (r.outc === "re" || r.outc === "person" ? "ref" : "ok");
      return "<tr class='" + cls + "'><td class=k>" + r.o.id + "</td><td>" + r.why + "</td><td>" + r.what + "</td><td>" + OUTS[r.outc] + "</td></tr>";
    });
    logBody.innerHTML = rows.length ? rows.join("") : '<tr class="empty"><td colspan="4" class="note">' + (st.started ? "No problems yet." : "Jobs where something went wrong appear here.") + "</td></tr>";
  }

  /* ---------- loop ---------- */
  var lp = M.loop(function (dt) { st.t += dt; if (st.t >= st.end) { st.t = st.end; finish(); draw(); return false; } draw(); });
  function setPlay(s) { playBtn.textContent = s; }
  var runs = [], runsBody = document.querySelector("#pc-runs tbody");
  function finish() {
    if (st.done) return; st.done = true; setPlay("Replay");
    runs.unshift({ mode: st.mode, fail: st.fail, strict: st.strict, c: TOT }); runs = runs.slice(0, 6);
    runsBody.innerHTML = runs.map(function (r) {
      var md = r.mode === "off" ? '<span class="bad">off</span>' : '<span class="good">on</span> · ' + r.strict;
      return "<tr><td>" + md + "</td><td class='n hide-sm'>" + Math.round(r.fail * 100) + "%</td><td class=n>" + M.int(r.c.clean) + "</td><td class=n>" + M.int(r.c.re) + "</td><td class=n>" + M.int(r.c.person) + "</td><td class=n>" + M.int(r.c.broken) + "</td><td class=n>" + M.int(r.c["false"]) + "</td><td class='n hide-sm'>" + M.int(r.c.falseHalts) + "</td></tr>";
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

  var strictSeg = el("[data-ctl=strict]");
  function syncStrict() { strictSeg.querySelectorAll("button").forEach(function (b) { b.disabled = st.mode !== "on"; }); strictSeg.closest(".ctl").classList.toggle("dim", st.mode !== "on"); }
  M.bindSeg(el("[data-ctl=mode]"), function (v) { st.mode = v; syncStrict(); reset(false); });
  M.bindSeg(strictSeg, function (v) { st.strict = v; reset(false); });
  M.bindRange(el("[data-ctl=fail]"), el("[data-out=fail]"), function (v) { return v + "% of steps"; }, function (v) { st.fail = v / 100; reset(false); });
  window.addEventListener("resize", function () { var w = canvas.parentNode.clientWidth; if (G && Math.abs(w - G.w) > 2) { layout(); draw(); } });
  window.addEventListener("motifs:theme", function () { C = M.colors(); lastKey = ""; draw(); });

  syncStrict(); compute(); layout();
  if (M.reduced) { st.t = st.end; st.started = true; finish(); setPlay("Run again"); }
  draw();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { draw(); });
  window.__pc = {
    st: st,
    seek: function (t) { lp.pause(); st.started = true; st.t = Math.min(t, st.end); if (st.t >= st.end) finish(); lastKey = ""; draw(); },
    set: function (sel, v) { var e = el(sel); if (e.tagName === "INPUT") { e.value = v; e.dispatchEvent(new Event("input")); } else el(sel + ' [data-v="' + v + '"]').click(); },
    stats: function () { return { clean: TOT.clean, re: TOT.re, person: TOT.person, broken: TOT.broken, falseDone: TOT["false"], halts: TOT.halts, falseHalts: TOT.falseHalts, end: +st.end.toFixed(1) }; }
  };
})();
