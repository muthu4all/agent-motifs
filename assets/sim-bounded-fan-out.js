/* M20 · Bounded Fan-Out · simulation
   One question to a procurement research agent: "compare our 40 suppliers' contracts with the new policy".
   The orchestrator hands each supplier to a sub-agent. Each sub-agent plans, searches, reads the policy and
   reads its supplier's contract in chunks (a 300-page contract takes a while), checks, and writes a summary.
   Off (no bounds): all 40 sub-agents start at once, each fires its calls in parallel, and every sub-agent may
   spawn checker sub-agents that may spawn checkers of their own. The account's rate limit (simplified here as
   30 calls in flight) rejects the excess with 429 errors; calls retry with backoff, give up after four retries,
   the branch fails and the orchestrator re-runs it once. It waits for every branch, and branches that failed
   twice drop out of the summary without a word.
   On (bounded): the fan-out is declared before the first call. A maximum width (sub-agents at once), a depth
   limit (the orchestrator and one level of sub-agents; checks are plain calls), one budget for the whole tree,
   and a gather rule: answer when 36 of 40 are back or at the 5-minute deadline, naming what's missing.
   Seeded; every number is illustrative. */
(function () {
  "use strict";
  var M = window.Motifs, root = document.getElementById("sim-bfo");
  if (!M || !root) return;

  var SEED = 14, N = 40, LIM = 30, DT = 0.25, MAXR = 7, SPEED = 30, BUDGET = 2000, K = 36, DEADLINE = 300, PER = 3, TCAP = 1500;
  var SUP = [
    ["Arroyo Plastics", "Monterrey"], ["Northgate Fasteners", "Leeds"], ["Tanaka Precision", "Nagoya"], ["Lakeview Packaging", "Milwaukee"],
    ["Baltic Castings", "Gdańsk"], ["Sunrise Electronics", "Penang"], ["Okoro Logistics", "Lagos"], ["Vale Components", "Porto"],
    ["Maple Wire", "Hamilton"], ["Rhein Coatings", "Cologne"], ["Pampas Rubber", "Córdoba"], ["Harbor Glass", "Busan"],
    ["Cedar Labels", "Portland"], ["Atlas Springs", "Izmir"], ["Delta Motors", "Johannesburg"], ["Fjord Steel", "Bergen"],
    ["Sahara Solar", "Casablanca"], ["Blue Ridge Foam", "Charlotte"], ["Kowloon Circuits", "Hong Kong"], ["Andes Copper", "Santiago"],
    ["Nordic Bearings", "Gothenburg"], ["Liberty Tooling", "Cleveland"], ["Savanna Textiles", "Nairobi"], ["Pacific Resins", "Auckland"],
    ["Danube Hydraulics", "Budapest"], ["Monsoon Paints", "Pune"], ["Kessler Metals", "Stuttgart"], ["Granite Freight", "Calgary"],
    ["Lotus Ceramics", "Hanoi"], ["Alpine Valves", "Graz"], ["Coral Plastics", "Brisbane"], ["Prairie Pallets", "Winnipeg"],
    ["Mistral Pumps", "Lyon"], ["Jade Magnets", "Ningbo"], ["Caspian Gaskets", "Baku"], ["Tejo Cork", "Lisbon"],
    ["Gulf Chemicals", "Houston"], ["Highland Timber", "Inverness"], ["Seine Sensors", "Paris"], ["Sakura Motors", "Osaka"]
  ];
  var SLOW = 26; // Kessler Metals: the 300-page contract

  // per-supplier facts, the same in every run
  var BASE = (function () {
    var r = M.rng(SEED);
    return SUP.map(function (s, i) {
      var pages = i === SLOW ? 300 : Math.round(r.logn(14, 110));
      return { i: i, name: s[0], city: s[1], pages: pages, diff: r.int(0, 4) };
    });
  })();

  /* ---------- the model, computed up front for one setting ---------- */
  // costs in cents (illustrative): a model step 3¢, a search 2¢, reading the policy 5¢, a contract chunk 3¢ + 0.2¢ a page
  function spec(kind, r, pages) {
    if (kind === "plan" || kind === "sum" || kind === "merge") return { kind: kind, dur: 3 + r() * 4, cost: 3 };
    if (kind === "search") return { kind: kind, dur: 2 + r() * 3, cost: 2 };
    if (kind === "policy") return { kind: kind, dur: 5 + r() * 4, cost: 5 };
    if (kind === "check") return { kind: kind, dur: 4 + r() * 4, cost: 4 };
    return { kind: "chunk", dur: 7 + pages * 0.3 + r() * 5, cost: 3 + pages * 0.2 }; // chunk
  }
  // a branch is a small program: steps run in order; the calls (and child agents) inside a step run in parallel
  function program(b, run, on) {
    var r = M.rng(M.hash("bfo|" + b.i + "|" + run + "|" + (on ? 1 : 0)));
    var chunks = [], left = b.pages;
    while (left > 0) { var p = Math.min(40, left); chunks.push(p); left -= p; }
    function checker(depth) {
      var a = { depth: depth, steps: [{ calls: [spec("plan", r)] }, { calls: [spec("check", r), spec("check", r)].concat(chunks.map(function (p) { return spec("chunk", r, p); })) }] };
      var p = depth === 3 ? 0.6 : (depth === 4 ? 0.4 : (depth === 5 ? 0.25 : 0));
      if (r() < p) a.steps.push({ kids: [checker(depth + 1)] });
      return a;
    }
    var steps = [{ calls: [spec("plan", r)] }, { calls: [spec("search", r), spec("search", r), spec("policy", r), spec("chunk", r, chunks[0])] }];
    for (var k = 1; k < chunks.length; k++) steps.push({ calls: [spec("chunk", r, chunks[k])] });
    if (on) steps.push({ calls: [spec("check", r), spec("check", r)] });
    else steps.push({ kids: [checker(3), checker(3)] });
    steps.push({ calls: [spec("sum", r)] });
    return { depth: 2, steps: steps };
  }
  function progCost(a) { var s = 0; a.steps.forEach(function (st) { (st.calls || []).forEach(function (c) { s += c.cost; }); (st.kids || []).forEach(function (k) { s += progCost(k); }); }); return s; }
  var EST = (function () { var s = 6; BASE.forEach(function (b) { s += progCost(program(b, 0, true)); }); return s; })();

  function simulate(cfg) {
    var on = cfg.on, width = on ? cfg.width : N, gather = on ? cfg.gather : "all";
    var calls = [], ev = [], series = [], agents = [], inflight = 0, spent = 0, reserved = 0, errs = 0, peak = 0, maxDepth = 2;
    var br = BASE.map(function (b) { return { b: b, state: "queued", run: 0, runs: [], tStart: -1, tEnd: -1, why: "", calls: [] }; });
    var queue = br.slice(), t = 0, answerAt = -1, merge = null, gatherAt = -1, cid = 0;
    var rootPlan = mkCall(spec("plan", M.rng(7)), null, 1, 0);
    function mkCall(s, branch, depth, now) {
      var c = { id: cid++, s: s, br: branch, depth: depth, created: now, ready: now, tries: [], tStart: -1, tEnd: -1, end: "", tFin: -1, run: branch ? branch.run : 0 };
      calls.push(c); if (branch) branch.calls.push(c);
      if (depth > maxDepth) maxDepth = depth;
      return c;
    }
    function startAgent(a, branch, now) {
      var ag = { a: a, br: branch, step: -1, calls: [], kids: [], done: false, run: branch.run };
      agents.push(ag); advance(ag, now); return ag;
    }
    function advance(ag, now) {
      ag.step++;
      if (ag.step >= ag.a.steps.length) { ag.done = true; return; }
      var st = ag.a.steps[ag.step];
      ag.calls = (st.calls || []).map(function (s) { return mkCall(s, ag.br, ag.a.depth + 1, now); });
      ag.kids = (st.kids || []).map(function (k) {
        if (ag.a.depth === 2 && ag.br.run === 0 && !ag.br.loggedKid) { ag.br.loggedKid = true; log(now, ag.br, "spawned two checker sub-agents", "warn"); }
        if (k.depth >= 4 && !ag.br["lk" + k.depth]) { ag.br["lk" + k.depth] = true; log(now, ag.br, "a checker spawned a checker, level " + k.depth, "warn"); }
        return startAgent(k, ag.br, now);
      });
    }
    function log(now, b, txt, cls) { ev.push({ t: now, b: b ? b.b : null, txt: txt, cls: cls || "ok" }); }
    function startBranch(b, now) {
      b.state = "running"; if (b.tStart < 0) b.tStart = now;
      b.est = progCost(program(b.b, b.run, on)); if (on) reserved += b.est;
      b.agent = startAgent(program(b.b, b.run, on), b, now);
      log(now, b, b.run ? "re-run from the start" : "sub-agent started", b.run ? "warn" : "ok");
    }
    function endBranch(b, state, now, why) {
      if (on && b.est) { reserved -= b.est; b.est = 0; }
      b.state = state; b.tEnd = now; b.why = why || "";
      b.calls.forEach(function (c) { if (c.end) return; if (c.tStart >= 0) { inflight--; spent += c.s.cost * 0.5; } c.end = "cancel"; c.tFin = now; });
      agents.forEach(function (ag) { if (ag.br === b) ag.dead = true; });
    }
    function failBranch(b, now) {
      endBranch(b, "failed", now); if (b.tFail === undefined) b.tFail = now;
      if (b.run === 0) {
        b.run = 1;
        if (on) { b.state = "queued"; queue.push(b); log(now, b, "a call gave up after 6 retries: back in the queue once", "bad"); }
        else { log(now, b, "a call gave up after 6 retries: the orchestrator re-runs the branch", "bad"); startBranch(b, now); }
      } else {
        if (on) { b.state = "missing"; b.why = "failed twice"; log(now, b, "failed twice: will be named in the answer", "ref"); }
        else { b.state = "dropped"; log(now, b, "failed twice: dropped, and the summary won't say so", "bad"); }
      }
    }
    while (t < TCAP) {
      // orchestrator: start the plan, then branches up to the width
      if (rootPlan.end === "done" && gatherAt < 0) {
        var running = br.filter(function (b) { return b.state === "running"; }).length;
        while (queue.length && running < width) {
          var nb = queue.shift();
          if (on && spent + reserved + progCost(program(nb.b, nb.run, on)) > BUDGET) { nb.state = "missing"; nb.why = "over budget"; log(t, nb, "not started: the tree's budget is spent", "ref"); continue; }
          startBranch(nb, t); running++;
        }
      }
      // agents move to their next step when the current one is finished
      var moved = true;
      while (moved) {
        moved = false;
        agents.forEach(function (ag) {
          if (ag.done || ag.dead) return;
          if (ag.calls.every(function (c) { return c.end === "done"; }) && ag.kids.every(function (k) { return k.done; })) { advance(ag, t); moved = true; }
        });
      }
      br.forEach(function (b) { if (b.state === "running" && b.agent.done) { endBranch(b, "done", t); log(t, b, "compared: " + (b.b.diff ? b.b.diff + " clause" + (b.b.diff > 1 ? "s differ" : " differs") + " from the policy" : "matches the policy"), "ok"); } });
      // the gather rule
      if (gatherAt < 0 && rootPlan.end === "done") {
        var nd = br.filter(function (b) { return b.state === "done"; }).length, open = br.filter(function (b) { return b.state === "running" || b.state === "queued"; }).length;
        var go = open === 0 || (gather === "k" && (nd >= K || t >= DEADLINE));
        if (go) {
          gatherAt = t;
          br.forEach(function (b) {
            if (b.state === "running") { endBranch(b, "missing", t, b.b.i === SLOW ? "still reading a 300-page contract" : (t >= DEADLINE ? "still running at the deadline" : "still running when " + K + " were back")); log(t, b, "still running: stopped, and named in the answer", "ref"); }
            else if (b.state === "queued") { b.state = "missing"; b.why = "not started in time"; }
          });
          merge = mkCall(spec("merge", M.rng(11)), null, 1, t);
        }
      }
      // calls: finish, then try to start ready ones against the rate limit
      calls.forEach(function (c) { if (!c.end && c.tStart >= 0 && c.tEnd <= t) { c.end = "done"; c.tFin = c.tEnd; inflight--; spent += c.s.cost; } });
      if (merge && merge.end === "done" && answerAt < 0) { answerAt = merge.tEnd; }
      var tick429 = 0, waiting = 0;
      var ready = calls.filter(function (c) { return !c.end && c.tStart < 0 && c.ready <= t; }).sort(function (a, b) { return a.ready - b.ready || a.id - b.id; });
      var perBr = {};
      if (on) calls.forEach(function (c) { if (!c.end && c.tStart >= 0 && c.br) perBr[c.br.b.i] = (perBr[c.br.b.i] || 0) + 1; });
      ready.forEach(function (c) {
        if (c.end) return;
        if (on && c.br && (perBr[c.br.b.i] || 0) >= PER) return;            // the branch's own cap: waits, no error
        if (inflight < LIM) { c.tStart = t; c.tEnd = t + c.s.dur; inflight++; if (c.br) perBr[c.br.b.i] = (perBr[c.br.b.i] || 0) + 1; return; }
        c.tries.push(t); errs++; tick429++;
        if (c.br && !c.br["l429" + c.br.run]) { c.br["l429" + c.br.run] = true; log(t, c.br, "429: rate limited, retrying with backoff", "bad"); }
        if (c.tries.length > MAXR) { c.end = "fail"; c.tFin = t; if (c.br && c.br.state === "running") failBranch(c.br, t); return; }
        var r = M.rng(M.hash("j|" + c.id + "|" + c.tries.length));
        c.ready = t + Math.min(32, Math.pow(2, c.tries.length - 1)) * (0.6 + r() * 0.8);
      });
      calls.forEach(function (c) { if (!c.end && c.tStart < 0 && c.tries.length) waiting++; });
      if (inflight + waiting > peak) peak = inflight + waiting;
      series.push([t, inflight, waiting, tick429]);
      if (answerAt >= 0 && t >= answerAt) break;
      t += DT;
    }
    if (answerAt < 0) answerAt = t;
    var made = calls.filter(function (c) { return c.tStart >= 0; }).length;
    var res = {
      cfg: cfg, calls: calls, ev: ev, series: series, br: br, answerAt: answerAt, gatherAt: gatherAt, made: made, errs: errs, peak: peak, cost: spent, maxDepth: maxDepth,
      done: br.filter(function (b) { return b.state === "done"; }).length,
      dropped: br.filter(function (b) { return b.state === "dropped"; }).length,
      missing: br.filter(function (b) { return b.state === "missing"; }).length,
      failedOnce: br.filter(function (b) { return b.run > 0; }).length
    };
    log(answerAt, null, on ? "answer: " + res.done + " of 40 compared, " + res.missing + " named as missing" : "answer: \"all 40 suppliers compared\"", on ? "ref" : (res.dropped ? "bad" : "ok"));
    return res;
  }

  /* ---------- state ---------- */
  var st = { mode: "off", width: 10, gather: "k", t: 0, done: false, started: false };
  var el = function (s) { return root.querySelector(s); };
  var canvas = el("canvas"), G = null, C = M.colors(), R = null, OFFEND = 0, HOLD = 1.5;
  var cnt = { calls: el("[data-c=calls]"), peak: el("[data-c=peak]"), errs: el("[data-c=errs]"), cost: el("[data-c=cost]"), time: el("[data-c=time]"), miss: el("[data-c=miss]") };
  var missL = el("[data-l=miss]"), costL = el("[data-l=cost]");
  var playBtn = el("[data-act=play]");
  function cfg() { return { on: st.mode === "on", width: st.width, gather: st.gather }; }
  function compute() {
    R = simulate(cfg());
    if (!OFFEND) OFFEND = st.mode === "off" ? R.answerAt : simulate({ on: false }).answerAt;
    st.end = R.answerAt / SPEED + HOLD;
  }
  function simT(t) { return Math.min(R.answerAt, t * SPEED); }
  function clock(s) { s = Math.max(0, Math.round(s)); var m = Math.floor(s / 60), x = s % 60; return m + ":" + (x < 10 ? "0" : "") + x; }
  function counts(T) {
    var c = { calls: 0, errs: 0, cost: 0, peak: 0, done: 0, answered: T >= R.answerAt, run: 0, queued: 0, depth: 2, inflight: 0, waiting: 0 };
    R.calls.forEach(function (x) {
      if (x.tStart >= 0 && x.tStart <= T) { c.calls++; if (x.depth > c.depth) c.depth = x.depth; }
      x.tries.forEach(function (tt) { if (tt <= T) c.errs++; });
      if (x.end === "done" && x.tFin <= T) c.cost += x.s.cost;
      else if (x.end === "cancel" && x.tFin <= T && x.tStart >= 0 && x.tStart <= T) c.cost += x.s.cost * 0.5;
    });
    for (var i = 0; i < R.series.length && R.series[i][0] <= T; i++) { var s = R.series[i]; if (s[1] + s[2] > c.peak) c.peak = s[1] + s[2]; c.inflight = s[1]; c.waiting = s[2]; }
    R.br.forEach(function (b) { if (b.state === "done" && b.tEnd <= T) c.done++; });
    return c;
  }
  function bstate(b, T) {
    if (b.tStart < 0 || b.tStart > T) return (b.state === "missing" && R.gatherAt <= T) ? "missing" : "queued";
    if (b.tEnd >= 0 && b.tEnd <= T && b.state !== "queued") {
      if (b.state === "done") return "done";
      if (b.state === "dropped") return "dropped";
      if (b.state === "missing") return "missing";
    }
    var rerun = b.calls.some(function (c) { return c.run === 1 && c.created <= T; });
    if (rerun) return "rerun";
    return (b.tFail !== undefined && b.tFail <= T) ? "queued" : "running";
  }

  /* ---------- layout & drawing ---------- */
  function layout() {
    var w = canvas.parentNode.clientWidth, nar = w < 640;
    G = M.fit(canvas, nar ? 938 : 562);
    var W = G.w, L = {};
    if (!nar) { L.cx0 = 70; L.cx1 = W - 24; L.cy0 = 58; L.cy1 = 158; L.oy = 182; L.oh = 44; L.gx = 20; L.gy = 252; L.cols = 20; L.gap = 6; L.ch = 104; L.fy = 492; L.lg = G.h - 22; }
    else { L.cx0 = 40; L.cx1 = W - 12; L.cy0 = 86; L.cy1 = 166; L.oy = 186; L.oh = 58; L.gx = 10; L.gy = 262; L.cols = 5; L.gap = 6; L.ch = 62; L.fy = 828; L.lg = G.h - 70; }
    L.cw = (W - 2 * L.gx - (L.cols - 1) * L.gap) / L.cols;
    G.L = L; G.nar = nar;
  }
  function text(ctx, s, x, y, size, color, weight, align, font) { ctx.font = (weight || 600) + " " + size + "px " + (font || C.sans); ctx.fillStyle = color; ctx.textAlign = align || "center"; ctx.textBaseline = "middle"; ctx.fillText(s, x, y); }
  function cell(i) { var L = G.L, col = i % L.cols, row = Math.floor(i / L.cols); return [L.gx + col * (L.cw + L.gap), L.gy + row * (L.ch + L.gap)]; }
  function cstate(c, T) {
    if (c.created > T) return null;
    if (c.end === "fail" && c.tFin <= T) return "fail";
    if (c.end === "cancel" && c.tFin <= T) return "cancel";
    if (c.tStart >= 0 && c.tStart <= T) return (c.end === "done" && c.tFin <= T) ? "done" : "run";
    for (var i = 0; i < c.tries.length; i++) if (c.tries[i] <= T) return "back";
    return "wait";
  }
  function draw() {
    if (!G) layout();
    var ctx = G.ctx, W = G.w, H = G.h, L = G.L, nar = G.nar, on = st.mode === "on", t = st.started ? st.t : 0, T = st.started ? simT(t) : 0;
    ctx.clearRect(0, 0, W, H);
    var c = counts(T), col = on ? C.teal : C.red;
    var head = on ? "Bounded fan-out" : "No bounds";
    var sub = on ? "width " + st.width + ", depth 2, one budget, " + (st.gather === "k" ? "answer at 36 of 40 or 5:00" : "wait for all 40") : "every sub-agent at once, checkers spawn checkers, wait for all";
    if (!nar) { text(ctx, head + ": " + sub, 20, 24, 16.5, col, 650, "left"); if (st.started) text(ctx, clock(T), W - 22, 24, 16, C.ink, 600, "right", C.mono); }
    else { text(ctx, head, W / 2, 16, 15.5, col, 700); text(ctx, on ? "width " + st.width + " · depth 2 · " + (st.gather === "k" ? "36 of 40 or 5:00" : "wait for all") : "all at once · checkers spawn checkers", W / 2, 38, 13.5, col, 600); if (st.started) text(ctx, clock(T) + " after the question", W / 2, 60, 14, C.ink, 600, "center", C.mono); }
    // chart: calls at once vs the rate limit
    var Tx = Math.max(OFFEND, R.answerAt, 240), ymax = Math.max(60, R.peak * 1.08);
    var X = function (s) { return L.cx0 + (L.cx1 - L.cx0) * s / Tx; }, Y = function (v) { return L.cy1 - (L.cy1 - L.cy0) * Math.min(1, v / ymax); };
    ctx.fillStyle = C.sheet2; ctx.fillRect(L.cx0, L.cy0, L.cx1 - L.cx0, L.cy1 - L.cy0);
    text(ctx, M.int(ymax), L.cx0 - 6, L.cy0 + 6, 12.5, C.ink2, 500, "right", C.mono); text(ctx, "0", L.cx0 - 6, L.cy1 - 4, 12.5, C.ink2, 500, "right", C.mono);
    if (!nar) { ctx.save(); ctx.translate(16, (L.cy0 + L.cy1) / 2); ctx.rotate(-Math.PI / 2); text(ctx, "calls at once", 0, 0, 12.5, C.ink2, 550); ctx.restore(); }
    if (st.started) {
      ctx.beginPath(); ctx.moveTo(X(0), L.cy1);
      var k, s;
      for (k = 0; k < R.series.length && R.series[k][0] <= T; k++) { s = R.series[k]; ctx.lineTo(X(s[0]), Y(s[1] + s[2])); }
      ctx.lineTo(X(Math.min(T, R.series[Math.max(0, k - 1)][0])), L.cy1); ctx.closePath(); ctx.fillStyle = C.redSoft; ctx.fill();
      ctx.beginPath(); ctx.moveTo(X(0), L.cy1);
      for (k = 0; k < R.series.length && R.series[k][0] <= T; k++) { s = R.series[k]; ctx.lineTo(X(s[0]), Y(s[1])); }
      ctx.lineTo(X(Math.min(T, R.series[Math.max(0, k - 1)][0])), L.cy1); ctx.closePath(); ctx.fillStyle = C.amber; ctx.globalAlpha = 0.75; ctx.fill(); ctx.globalAlpha = 1;
      ctx.strokeStyle = C.ink; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(X(T), L.cy0 - 4); ctx.lineTo(X(T), L.cy1 + 4); ctx.stroke();
    }
    ctx.save(); ctx.setLineDash([6, 4]); ctx.strokeStyle = C.red; ctx.lineWidth = 1.8; ctx.beginPath(); ctx.moveTo(L.cx0, Y(LIM)); ctx.lineTo(L.cx1, Y(LIM)); ctx.stroke(); ctx.restore();
    text(ctx, nar ? "limit 30" : "rate limit: 30 calls in flight", L.cx1 - 6, Y(LIM) - 9, 12.5, C.red, 650, "right");
    if (on && st.gather === "k") { ctx.save(); ctx.setLineDash([3, 4]); ctx.strokeStyle = C.teal; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(X(DEADLINE), L.cy0); ctx.lineTo(X(DEADLINE), L.cy1); ctx.stroke(); ctx.restore(); text(ctx, "5:00", X(DEADLINE) + 4, L.cy0 + 9, 12, C.teal, 650, "left", C.mono); }
    for (var mm = 0; mm * 60 <= Tx; mm += (Tx > 900 ? 5 : ((Tx > 420 || (nar && Tx > 300)) ? 2 : 1))) text(ctx, mm + ":00", X(mm * 60), L.cy1 + 13, 12, C.ink2, 500, mm === 0 ? "left" : "center", C.mono);
    // the orchestrator and its declaration
    var ow = nar ? W - 20 : Math.min(760, W - 40), ox = (W - ow) / 2;
    ctx.fillStyle = C.amberSoft; ctx.strokeStyle = C.amber; ctx.lineWidth = 1.8; M.roundRect(ctx, ox, L.oy, ow, L.oh, 10); ctx.fill(); ctx.stroke();
    var q = "Orchestrator: “compare our 40 suppliers’ contracts with the new policy”";
    if (!nar) text(ctx, q, W / 2, L.oy + 14, 14.5, C.amberInk, 650);
    else { text(ctx, "Orchestrator: “compare our 40", W / 2, L.oy + 14, 13.5, C.amberInk, 650); text(ctx, "suppliers’ contracts with the policy”", W / 2, L.oy + 31, 13.5, C.amberInk, 650); }
    var decl = on ? "Declared: " + st.width + " at once · depth 2 · budget $20 · " + (st.gather === "k" ? "answer at 36/40 or 5:00" : "wait for all") : "No fan-out declared: no width, no depth limit, no budget";
    if (nar) decl = on ? st.width + " at once · depth 2 · $20 · " + (st.gather === "k" ? "36/40 or 5:00" : "all") : "no width, depth or budget declared";
    text(ctx, decl, W / 2, L.oy + L.oh - (nar ? 12 : 12), nar ? 13 : 13.5, on ? C.teal : C.red, 650);
    // bus to the grid
    ctx.strokeStyle = C.rule2; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(W / 2, L.oy + L.oh); ctx.lineTo(W / 2, L.gy - 10); ctx.moveTo(L.gx + L.cw / 2, L.gy - 10); ctx.lineTo(W - L.gx - L.cw / 2, L.gy - 10); ctx.stroke();
    // the 40 branches
    var sq = nar ? 5 : 6, sg = nar ? 1.6 : 1.8;
    R.br.forEach(function (b, i) {
      var p = cell(i), x = p[0], y = p[1], bs = st.started ? bstate(b, T) : "queued";
      var fill = C.sheet, stroke = C.rule2, dash = null, lw = 1.2;
      if (bs === "running") { stroke = C.amber; lw = 1.8; }
      else if (bs === "rerun") { stroke = C.red; lw = 1.8; }
      else if (bs === "done") { fill = C.sheet2; stroke = C.gray; }
      else if (bs === "dropped") { fill = C.redSoft; stroke = C.red; lw = 1.8; }
      else if (bs === "missing") { fill = C.tealSoft; stroke = C.teal; dash = [5, 3]; lw = 1.8; }
      else if (bs === "queued") { dash = [4, 4]; }
      ctx.save(); if (dash) ctx.setLineDash(dash); ctx.fillStyle = fill; ctx.strokeStyle = stroke; ctx.lineWidth = lw; M.roundRect(ctx, x, y, L.cw, L.ch, 7); ctx.fill(); ctx.stroke(); ctx.restore();
      ctx.strokeStyle = C.rule2; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x + L.cw / 2, y - 10); ctx.lineTo(x + L.cw / 2, y); ctx.stroke();
      text(ctx, (i < 9 ? "0" : "") + (i + 1), x + 5, y + 10, nar ? 12 : 12.5, bs === "queued" ? C.faint : C.ink, 650, "left", C.mono);
      var mk = { done: ["✓", C.green], dropped: ["?", C.red], missing: ["named", C.teal], rerun: ["re-run", C.red] }[bs];
      if (mk && mk[0].length < 2) text(ctx, mk[0], x + L.cw - 4, y + 10, 13, mk[1], 700, "right");
      if (i === SLOW) text(ctx, "300 pp", x + 5, y + L.ch - 9, nar ? 10.5 : 11, C.ink2, 600, "left");
      if (st.started && mk && mk[0].length >= 2) { ctx.fillStyle = fill; ctx.fillRect(x + 3, y + L.ch - (i === SLOW ? 34 : 19), L.cw - 6, 15); text(ctx, mk[0], x + L.cw / 2, y + L.ch - (i === SLOW ? 26 : 11), nar ? 11 : 11.5, mk[1], 700); }
      if (!st.started) return;
      // calls of the latest run, grouped by depth
      var run = b.calls.some(function (cc) { return cc.run === 1 && cc.created <= T; }) ? 1 : 0;
      var per = Math.max(1, Math.floor((L.cw - 8 + sg) / (sq + sg))), cx = x + 4, cy = y + 21, n = 0, lastD = 0;
      var list = b.calls.filter(function (cc) { return cc.run === run && cc.created <= T; }).sort(function (a, b2) { return a.depth - b2.depth || a.id - b2.id; });
      list.forEach(function (cc) {
        if (cc.depth !== lastD && n % per !== 0) { n += per - n % per; }
        lastD = cc.depth;
        var px = cx + (n % per) * (sq + sg), py = cy + Math.floor(n / per) * (sq + sg); n++;
        if (py + sq > y + L.ch - (i === SLOW ? 16 : 3) - (mk && mk[0].length >= 2 ? 18 : 0)) return;
        var cs = cstate(cc, T), f = null, o = null;
        if (cs === "run") f = C.amber; else if (cs === "done") f = cc.depth > 3 ? C.amberInk : C.gray; else if (cs === "back") f = C.red; else if (cs === "fail") f = C.red; else if (cs === "cancel") o = C.faint; else o = C.ink2;
        if (f) { ctx.fillStyle = f; ctx.fillRect(px, py, sq, sq); if (cs === "fail") { ctx.strokeStyle = C.sheet; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px + sq, py + sq); ctx.stroke(); } }
        else { ctx.strokeStyle = o; ctx.lineWidth = 1; ctx.strokeRect(px + 0.5, py + 0.5, sq - 1, sq - 1); }
        if (cc.depth > 3 && cs !== "cancel") { ctx.strokeStyle = C.amberInk; ctx.lineWidth = 1; ctx.strokeRect(px - 0.5, py - 0.5, sq + 1, sq + 1); }
      });
    });
    // the answer strip
    var fx = L.gx, fw = W - 2 * L.gx, ans = st.started && c.answered;
    var bad = ans && !on && R.dropped, good = ans && on;
    ctx.fillStyle = bad ? C.redSoft : (good ? C.tealSoft : C.sheet2); M.roundRect(ctx, fx, L.fy - 18, fw, 36, 9); ctx.fill();
    var msg;
    if (!st.started) msg = nar ? "The answer: not asked yet" : "The answer: the question hasn't been asked yet";
    else if (!ans) msg = (nar ? "Waiting: " : "Waiting for the answer: ") + c.done + " of 40 back" + (on && st.gather === "k" ? (nar ? ", answers at 36" : ", answers at 36 or at 5:00") : (nar ? ", needs all 40" : ", it needs all 40"));
    else if (!on) msg = nar ? "At " + clock(R.answerAt) + ": “all 40 compared”" + (R.dropped ? " · " + R.dropped + " silently missing" : "") : "Answered at " + clock(R.answerAt) + ": “all 40 suppliers compared”" + (R.dropped ? ". " + R.dropped + " are missing and it doesn't say so." : ".");
    else msg = nar ? "At " + clock(R.answerAt) + ": " + R.done + " of 40, " + R.missing + " named" : "Answered at " + clock(R.answerAt) + ": " + R.done + " of 40 compared, " + (R.missing ? R.missing + " named as missing: " + (function (l) { return l.length > 8 ? l.slice(0, 7).join(", ") + " and " + (l.length - 7) + " more" : l.join(", "); })(R.br.filter(function (b) { return b.state === "missing"; }).map(function (b) { return "#" + (b.b.i + 1); })) : "none missing");
    text(ctx, msg, fx + 12, L.fy, nar ? 13.5 : 15, bad ? C.red : (good ? C.teal : C.ink2), 650, "left");
    if (!st.started) {
      var bx = W / 2, bw2 = nar ? W - 30 : 600, bh = nar ? 62 : 48, by = cell(nar ? 15 : 10)[1] + L.ch / 2 + (nar ? 0 : L.ch / 2);
      ctx.fillStyle = C.sheet; ctx.globalAlpha = 0.95; M.roundRect(ctx, bx - bw2 / 2, by - bh / 2, bw2, bh, 10); ctx.fill(); ctx.globalAlpha = 1; ctx.strokeStyle = C.rule2; ctx.lineWidth = 1; ctx.stroke();
      if (nar) { text(ctx, "Press Play: one question,", bx, by - 12, 14.5, C.ink, 600); text(ctx, "40 suppliers, one rate limit", bx, by + 12, 14.5, C.ink, 600); }
      else text(ctx, "Press Play to ask the question: 40 suppliers, one shared rate limit", bx, by, 16, C.ink, 600);
    }
    // legend
    var lg = L.lg, x0 = nar ? 12 : 20, items = [[C.amber, "call running", 0], [C.gray, "call done", 0], [C.red, "rate-limited (429)", 0], [C.ink2, "waiting", 1], [C.amberInk, "checker's call", 2]];
    items.forEach(function (it, k2) {
      if (nar && (k2 === 2 || k2 === 4)) { x0 = 12; lg += 24; }
      if (it[2] === 1) { ctx.strokeStyle = it[0]; ctx.lineWidth = 1.2; ctx.strokeRect(x0 + 1.5, lg - 4.5, 9, 9); }
      else { ctx.fillStyle = it[0]; ctx.fillRect(x0 + 1, lg - 5, 10, 10); }
      text(ctx, it[1], x0 + 18, lg, 14, C.ink2, 500, "left"); ctx.font = "500 14px " + C.sans; x0 += 18 + ctx.measureText(it[1]).width + 18;
    });
    // counters
    cnt.calls.textContent = M.int(c.calls); cnt.peak.textContent = M.int(c.peak); cnt.errs.textContent = M.int(c.errs);
    cnt.cost.textContent = M.money(c.cost); cnt.time.textContent = ans ? clock(R.answerAt) : (st.started ? "…" : "–");
    var nmiss = !ans ? 0 : (on ? R.missing : R.dropped);
    cnt.miss.textContent = ans ? M.int(nmiss) : "–";
    cnt.miss.parentNode.className = "counter " + (on ? "guard" : "bad");
    missL.textContent = on ? "Missing from the answer, named" : "Missing from the answer, not mentioned";
    costL.textContent = "Cost (estimate " + M.money(EST) + ")";
    panels(T, c);
  }

  /* ---------- panels ---------- */
  var decBody = document.querySelector("#bfo-decl tbody"), logBody = document.querySelector("#bfo-log tbody"), story = document.getElementById("bfo-story"), lastKey = "";
  function who(b) { return "#" + (b.i + 1) + " " + b.name + ", " + b.city; }
  function panels(T, c) {
    var key = st.mode + "|" + st.width + "|" + st.gather + "|" + Math.floor(T) + "|" + (st.started ? 1 : 0);
    if (key === lastKey) return; lastKey = key;
    var on = st.mode === "on", ans = st.started && c.answered;
    var rows = [
      ["Width", on ? st.width + " sub-agents at once; each runs up to 3 calls" : "none: all 40 at once, every call in parallel", st.started ? M.int(c.inflight) + " in flight" + (c.waiting ? ", <span class='bad'>" + M.int(c.waiting) + " waiting after a 429</span>" : "") : "–"],
      ["Depth", on ? "2 levels: orchestrator and sub-agents; checks are plain calls" : "none: checkers may spawn checkers", st.started ? "deepest agent: level " + (c.depth - 1) : "–"],
      ["Budget", on ? "$20.00 for the whole tree, reserved per branch" : "none", st.started ? M.money(c.cost) + " spent" : "–"],
      ["Gather", on ? (st.gather === "k" ? "answer at 36 of 40 or at 5:00; name what's missing" : "wait for all 40; name what's missing") : "wait for all 40; the summary says nothing about gaps", st.started ? c.done + " of 40 back" : "–"]
    ];
    decBody.innerHTML = rows.map(function (r) { return "<tr><td class=k>" + r[0] + "</td><td>" + (on ? r[1] : "<span class='bad'>" + r[1] + "</span>") + "</td><td>" + r[2] + "</td></tr>"; }).join("");
    var fin = R.ev.filter(function (e) { return e.t <= T && st.started; }).slice(-7).reverse();
    logBody.innerHTML = fin.length ? fin.map(function (e) {
      var cls = e.cls === "warn" ? "ok" : e.cls;
      return "<tr class='" + cls + "'><td class=k>" + clock(e.t) + "</td><td>" + (e.b ? who(e.b) : "Orchestrator") + "</td><td>" + (e.cls === "warn" ? "<span class='bad'>" + e.txt + "</span>" : e.txt) + "</td></tr>";
    }).join("") : '<tr class="empty"><td colspan="3" class="note">' + (st.started ? "The orchestrator is planning." : "The log fills as the question runs.") + "</td></tr>";
    if (!st.started) { story.innerHTML = '<p class="note">The same question, the same 40 contracts and the same rate limit in every run. Only the fan-out rules change.</p>'; return; }
    var h = "<div class='title'>" + (ans ? "Answered after " + clock(R.answerAt) : "So far, " + clock(T) + " in") + "</div>";
    if (!on) {
      if (!ans) h += c.errs ? "<div class='verdict bad'>" + M.int(c.errs) + " calls rejected by the rate limit so far. The calls retry with backoff, and the retries collide again.</div>" : "<p>The orchestrator is planning. In a moment it starts all 40 sub-agents at once.</p>";
      else h += "<div class='verdict bad'>" + M.int(R.made) + " calls and " + M.int(R.errs) + " rate-limit errors for one question. " + R.failedOnce + " branches failed and were re-run from the start. The bill is " + M.money(R.cost) + " against an estimate of " + M.money(EST) + ". The answer says all 40 suppliers were compared; " + (R.dropped ? R.dropped + " weren't, and nothing says which." : "this time every one was.") + "</div>";
    } else {
      if (!ans) h += "<p>" + st.width + " sub-agents at a time; the rest wait their turn in the queue, without errors" + (c.errs ? ", although this width still trips the rate limit now and then" : "") + ".</p>";
      else h += "<div class='verdict good'>" + M.int(R.made) + " calls, " + M.int(R.errs) + " rate-limit errors, " + M.money(R.cost) + ". " + R.done + " of 40 suppliers compared" + (R.missing ? ", and the answer names the " + R.missing + " it doesn't cover, with the reason, so someone can follow up." : ", and the answer says so.") + "</div>" +
        (R.answerAt > OFFEND ? "<div class='verdict bad'>The honest cost: this run answered later than the unbounded one. A narrow width queues the work.</div>" : (R.errs ? "<div class='verdict flag'>This width is close to the shared limit, so some calls still hit 429s. Set the width from the limit, not from the number of suppliers.</div>" : ""));
    }
    story.innerHTML = h;
  }

  /* ---------- loop, runs, controls ---------- */
  var lp = M.loop(function (dt) { st.t += dt; if (st.t >= st.end) { st.t = st.end; finish(); draw(); return false; } draw(); });
  function setPlay(s) { playBtn.textContent = s; }
  var runs = [], runsBody = document.querySelector("#bfo-runs tbody");
  function finish() {
    if (st.done) return; st.done = true; setPlay("Replay");
    runs.unshift({ mode: st.mode, width: st.width, gather: st.gather, r: R }); runs = runs.slice(0, 6);
    runsBody.innerHTML = runs.map(function (x) {
      var on = x.mode === "on", r = x.r;
      var md = on ? '<span class="good">bounded</span> · width ' + x.width + " · " + (x.gather === "k" ? "36/40 or 5:00" : "all") : '<span class="bad">no bounds</span>';
      var cov = on ? r.done + " of 40, " + r.missing + " named" : '<span class="bad">"40 of 40"</span>' + (r.dropped ? ", " + r.dropped + " not" : "");
      return "<tr><td>" + md + "</td><td class=n>" + M.int(r.made) + "</td><td class='n hide-sm'>" + M.int(r.peak) + "</td><td class=n>" + M.int(r.errs) + "</td><td class=n>" + M.money(r.cost) + "</td><td class=n>" + clock(r.answerAt) + "</td><td>" + cov + "</td></tr>";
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

  var wIn = el("[data-ctl=width]"), gSeg = el("[data-ctl=gather]");
  function syncOn() {
    var off = st.mode !== "on";
    wIn.disabled = off; wIn.closest(".ctl").classList.toggle("dim", off);
    gSeg.querySelectorAll("button").forEach(function (b) { b.disabled = off; }); gSeg.closest(".ctl").classList.toggle("dim", off);
  }
  M.bindSeg(el("[data-ctl=mode]"), function (v) { st.mode = v; syncOn(); reset(false); });
  M.bindSeg(gSeg, function (v) { st.gather = v; reset(false); });
  M.bindRange(wIn, el("[data-out=width]"), function (v) { return v + " at once"; }, function (v) { st.width = v; reset(false); });
  window.addEventListener("resize", function () { var w = canvas.parentNode.clientWidth; if (G && Math.abs(w - G.w) > 2) { layout(); draw(); } });
  window.addEventListener("motifs:theme", function () { C = M.colors(); lastKey = ""; draw(); });

  syncOn(); compute(); layout();
  if (M.reduced) { st.t = st.end; st.started = true; finish(); setPlay("Run again"); }
  draw();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { draw(); });
  window.__bfo = {
    st: st,
    seek: function (t) { lp.pause(); st.started = true; st.t = Math.min(t, st.end); if (st.t >= st.end) finish(); lastKey = ""; draw(); },
    set: function (sel, v) { var e = el(sel); if (e.tagName === "INPUT") { e.value = v; e.dispatchEvent(new Event("input")); } else el(sel + ' [data-v="' + v + '"]').click(); },
    stats: function (o) {
      var r = o ? simulate({ on: o.mode === "on", width: o.width || 10, gather: o.gather || "k" }) : R;
      var m1c = r.calls.filter(function (c) { return c.tStart >= 0 && c.tStart < 60; }).length, m1e = 0;
      r.calls.forEach(function (c) { c.tries.forEach(function (x) { if (x < 60) m1e++; }); });
      return { m1calls: m1c, m1errs: m1e, calls: r.made, peak: r.peak, errs: r.errs, cost: Math.round(r.cost) / 100, est: EST / 100, answer: clock(r.answerAt), answerS: r.answerAt, done: r.done, dropped: r.dropped, missing: r.missing, failedOnce: r.failedOnce, maxDepth: r.maxDepth,
        missingList: r.br.filter(function (b) { return b.state === "missing" || b.state === "dropped"; }).map(function (b) { return (b.b.i + 1) + " " + b.why; }) };
    }
  };
})();
