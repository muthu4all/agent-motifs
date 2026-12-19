/* M21 · Version-Checked Write · simulation
   One working day, 8 AM to 6 PM Toronto time, at an industrial parts distributor that sells on credit.
   An AI agent reviews 1,000 customer accounts: it reads the account (credit limit, risk band, version), thinks,
   then saves the whole record back. The same busy accounts bring customers to the phone, and the credit desk in
   Toronto changes limits while the agent is thinking.
   Motif off: the agent's save carries the limit it read, so a clerk's change made during the think is lost.
   Lock: the agent locks the record for the whole think; clerks' saves wait.
   Version check (on): the save carries the version it read. A mismatch is refused; the agent re-reads, re-decides
   and saves again (after three refusals a person takes it). Seeded; every number is illustrative. */
(function () {
  "use strict";
  var M = window.Motifs, root = document.getElementById("sim-vcw");
  if (!M || !root) return;

  var SEED = 2121, DAY = 600, N = 1000, SPAN = 20, HOLD = 1.2, MAXTRY = 3;
  var CALL = 0.28, FOLLOW = 0.12, STALL = 0.03;
  var CITIES = ["Calgary", "Chicago", "Monterrey", "Leeds", "Accra", "Perth", "Manila", "Bogotá", "Gdańsk", "Pune", "Osaka", "Durban", "Lyon", "Halifax"];
  var KINDS = ["roofing contractor", "machine shop", "electrical contractor", "packaging plant", "HVAC installer", "mining contractor", "boat builder", "food plant", "pipe fitter", "sawmill"];

  /* ---------- fixed by the seed ---------- */
  var CDF = (function () {
    var c = [0], s = 0;
    for (var m = 0; m < DAY; m++) { s += 0.5 + Math.exp(-Math.pow((m - 150) / 70, 2)) + 0.8 * Math.exp(-Math.pow((m - 400) / 90, 2)); c.push(s); }
    return c.map(function (v) { return v / s; });
  })();
  function inv(u) { var lo = 0, hi = DAY; while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (CDF[mid] < u) lo = mid; else hi = mid; } var a = CDF[lo], b = CDF[hi]; return lo + (b > a ? (u - a) / (b - a) : 0); }
  function round(x, step) { return Math.max(step, Math.round(x / step) * step); }
  var REV = (function () {
    var r = M.rng(SEED), out = [];
    for (var i = 0; i < N; i++) {
      var q = { t: inv(r()) * 60, wait: r() * 60, jit: 0.75 + r() * 0.5, stall: r() < STALL ? 4 + r() * 4 : 1,
        jit2: [0.75 + r() * 0.5, 0.75 + r() * 0.5, 0.75 + r() * 0.5],
        acct: r.int(10000, 99999), city: r.pick(CITIES), kind: r.pick(KINDS),
        limit: round(Math.exp(Math.log(20000) + r() * (Math.log(400000) - Math.log(20000))), 5000), ver: r.int(3, 40), saves: [] };
      var u = r(), off = r() * 300, raise = r() < 0.75, amt = 5000 + r() * 45000, cutf = 0.3 + r() * 0.3, fu = r(), foff = 20 + r() * 100, fup = r() < 0.5, famt = r.int(1, 4) * 2500;
      if (u < CALL) {
        var d = raise ? round(amt, 2500) : -Math.min(q.limit - 5000, round(q.limit * cutf, 5000));
        if (d !== 0) q.saves.push({ at: q.t + off, d: d, why: d > 0 ? "raised after a call" : "cut after a bounced payment", verb: d > 0 ? "raised" : "cut" });
        if (fu < FOLLOW && q.saves.length) q.saves.push({ at: q.t + off + foff, d: fup ? famt : -famt, why: "corrected the figure", verb: "corrected" });
      }
      out.push(q);
    }
    out.sort(function (a, b) { return a.t - b.t; });
    out.forEach(function (q, i) { q.i = i; });
    return out;
  })();

  var st = { mode: "off", think: 40, t: 0, done: false, started: false };
  var el = function (s) { return root.querySelector(s); };
  var canvas = el("canvas"), G = null, C = M.colors();
  var cnt = { n: el("[data-c=n]"), clash: el("[data-c=clash]"), lost: el("[data-c=lost]"), exp: el("[data-c=exp]"), retry: el("[data-c=retry]"), wait: el("[data-c=wait]") };
  var playBtn = el("[data-act=play]");

  /* ---------- the day, computed up front ---------- */
  function within(saves, a, b) { return saves.filter(function (s) { return s.at > a && s.at < b; }); }
  function compute() {
    var mode = st.mode;
    REV.forEach(function (q) {
      q.read = q.t + q.wait; q.think = st.think * q.jit * q.stall; q.write = q.read + q.think;
      q.clash = within(q.saves, q.read, q.write);
      q.lost = []; q.gap = 0; q.retries = 0; q.person = false; q.waits = []; q.tries = [{ read: q.read, write: q.write }];
      q.before = q.saves.filter(function (s) { return s.at <= q.read; }).reduce(function (x, s) { return x + s.d; }, 0);
      q.end = q.write;
      if (mode === "off") {
        q.lost = q.clash; q.gap = q.clash.reduce(function (x, s) { return x + s.d; }, 0);
      } else if (mode === "lock") {
        q.waits = q.clash.map(function (s) { return q.write - s.at; });
      } else {
        var w = q.write, k = 0, hit = q.clash;
        while (hit.length && k < MAXTRY) {
          k++;
          var rd = w + 0.3, th = st.think * q.jit2[k - 1], nw = rd + th;
          q.tries.push({ read: rd, write: nw });
          hit = within(q.saves, rd, nw); w = nw;
        }
        q.retries = k; q.end = w;
        if (hit.length) q.person = true;
      }
      // what the record ends with, and what the clerks meant
      q.meant = q.limit + q.saves.reduce(function (x, s) { return x + s.d; }, 0);
      q.final = q.meant - q.gap;
      q.atSave = q.limit + q.saves.filter(function (x) { return x.at <= q.end; }).reduce(function (x, y) { return x + y.d; }, 0);
    });
    st.last = Math.max(DAY * 60, REV.reduce(function (x, q) { return Math.max(x, q.end); }, 0) + 1);
    st.end = SPAN + HOLD;
  }
  function secNow(t) { return Math.max(0, Math.min(st.last, t / SPAN * st.last)); }
  function counts(s) {
    var c = { n: 0, clash: 0, clashSaves: 0, lost: 0, exp: 0, up: 0, upN: 0, down: 0, downN: 0, retry: 0, rethink: 0, person: 0, wait: 0, waitSum: 0, waitMax: 0, stallWait: 0 };
    REV.forEach(function (q) {
      if (q.end > s) return;
      c.n++;
      if (q.clash.length) { c.clash++; c.clashSaves += q.clash.length; }
      q.lost.forEach(function (x) { c.lost++; c.exp += Math.abs(x.d); if (x.d > 0) { c.up += x.d; c.upN++; } else { c.down -= x.d; c.downN++; } });
      c.retry += q.retries; if (q.person) c.person++;
      q.tries.slice(1).forEach(function (t) { c.rethink += t.write - t.read; });
      q.waits.forEach(function (w) { c.wait++; c.waitSum += w; if (w > c.waitMax) c.waitMax = w; if (q.stall > 1) c.stallWait++; });
    });
    return c;
  }
  function clock(s, sec) { var t = Math.round(s) + 8 * 3600, h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, x = t % 60; return (h < 10 ? "0" : "") + h + ":" + (m < 10 ? "0" : "") + m + (sec ? ":" + (x < 10 ? "0" : "") + x : ""); }
  function usd(n) { return (n < 0 ? "-" : "") + "$" + Math.abs(Math.round(n)).toLocaleString("en-US"); }
  function secs(x) { x = Math.round(x); return x < 60 ? x + " s" : Math.floor(x / 60) + " min" + (x % 60 ? " " + x % 60 + " s" : ""); }
  function acctLabel(q) { return "#" + q.acct + " · " + q.kind + ", " + q.city; }

  /* ---------- layout & drawing ---------- */
  function layout() {
    var w = canvas.parentNode.clientWidth, nar = w < 760;
    G = M.fit(canvas, nar ? 920 : 470);
    var W = G.w, L = {};
    if (!nar) {
      L.cx = 20; L.cy = 52; L.cw = Math.round(W * 0.56) - 20; L.ch = 340;
      L.gx = L.cx + L.cw + 26; L.gy = 74; L.gw = W - 20 - L.gx; L.cols = 40;
      L.day = 420; L.leg = 452;
    } else {
      L.cx = 12; L.cy = 72; L.cw = W - 24; L.ch = 330;
      L.gx = 12; L.gy = 440; L.gw = W - 24; L.cols = 32;
      L.day = 440 + Math.ceil(N / 32) * Math.floor((W - 24) / 32) + 30; L.leg = L.day + 40;
    }
    L.cell = Math.floor(L.gw / L.cols); L.rows = Math.ceil(N / L.cols);
    G.L = L; G.nar = nar;
  }
  function text(ctx, s, x, y, size, color, weight, align, font) { ctx.font = (weight || 600) + " " + size + "px " + (font || C.sans); ctx.fillStyle = color; ctx.textAlign = align || "center"; ctx.textBaseline = "middle"; ctx.fillText(s, x, y); }
  function fitText(ctx, s, maxW, size, weight, font) { ctx.font = (weight || 600) + " " + size + "px " + (font || C.sans); if (ctx.measureText(s).width <= maxW) return s; while (s.length > 4 && ctx.measureText(s + "…").width > maxW) s = s.slice(0, -1); return s + "…"; }
  function wrap(ctx, s, maxW, size) {
    ctx.font = "600 " + size + "px " + C.sans;
    var out = [], cur = "";
    s.split(" ").forEach(function (wd) { var t = cur ? cur + " " + wd : wd; if (ctx.measureText(t).width > maxW && cur) { out.push(cur); cur = wd; } else cur = t; });
    if (cur) out.push(cur);
    return out;
  }
  function cellColor(q, s) {
    if (q.end > s) return null;
    if (!q.clash.length) return C.gray;
    if (st.mode === "off") return C.red;
    if (st.mode === "lock") return C.ink;
    return q.person ? C.green : C.teal;
  }
  function featured(s) {
    var best = null;
    for (var i = 0; i < REV.length; i++) { var q = REV[i]; if (q.clash.length && q.end <= s && (!best || q.end > best.end)) best = q; }
    return best;
  }
  function clashPanel(ctx, s) {
    var L = G.L, nar = G.nar, x = L.cx, y = L.cy, w = L.cw, h = L.ch, on = st.mode === "on", lock = st.mode === "lock";
    ctx.fillStyle = C.sheet; M.roundRect(ctx, x, y, w, h, 12); ctx.fill(); ctx.strokeStyle = C.rule2; ctx.lineWidth = 1.2; ctx.stroke();
    var q = st.started ? featured(s) : null;
    text(ctx, "The latest clash", x + 16, y + 20, nar ? 15 : 16, C.ink, 650, "left");
    if (!q) {
      var msg = st.started ? ["No clash yet.", "The day is just starting."] : ["Press Play to run the day:", M.int(N) + " account reviews, 8 AM to 6 PM,", "with the credit desk at work"];
      msg.forEach(function (m, i) { text(ctx, m, x + w / 2, y + h / 2 - (msg.length - 1) * 12 + i * 24, 15, C.ink2, 600); });
      return;
    }
    text(ctx, fitText(ctx, acctLabel(q), w - 32, nar ? 13.5 : 14.5, 500), x + 16, y + 42, nar ? 13.5 : 14.5, C.ink2, 500, "left");
    // time axis for this clash
    var t0 = q.read - 6, t1 = Math.max(q.end, lock && q.waits.length ? q.write + 4 : q.end) + 6;
    q.clash.forEach(function (c) { t0 = Math.min(t0, c.at - 6); });
    var ax0 = x + (nar ? 70 : 128), ax1 = x + w - 18, X = function (tt) { return ax0 + (ax1 - ax0) * (tt - t0) / (t1 - t0); };
    var laneY = [y + 84, y + 140, y + 196], lh = 30;
    var names = nar ? ["Agent", "Clerk", "Record"] : ["AI agent", "Credit clerk", "The record"];
    var subs = nar ? ["", "Toronto", ""] : ["reads, thinks, saves", "Toronto desk", "versions"];
    names.forEach(function (n, i) {
      text(ctx, n, x + 16, laneY[i] - (subs[i] ? 7 : 0), nar ? 13.5 : 14.5, i === 0 ? C.amberInk : C.ink, 650, "left");
      if (subs[i]) text(ctx, subs[i], x + 16, laneY[i] + 10, nar ? 12 : 13, C.ink2, 500, "left");
      ctx.strokeStyle = C.rule; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(ax0, laneY[i] + lh / 2 + 6); ctx.lineTo(ax1, laneY[i] + lh / 2 + 6); ctx.stroke();
    });
    // agent bars: one per try
    q.tries.forEach(function (tr, k) {
      var bx = X(tr.read), bw = Math.max(4, X(tr.write) - bx);
      ctx.fillStyle = C.amberSoft; M.roundRect(ctx, bx, laneY[0] - lh / 2, bw, lh, 6); ctx.fill();
      ctx.strokeStyle = C.amber; ctx.lineWidth = 1.5; ctx.stroke();
      if (bw > 70) text(ctx, (k ? "re-think " : "think ") + secs(tr.write - tr.read), bx + bw / 2, laneY[0], nar ? 12 : 13, C.amberInk, 650);
      // read tick and save tick
      ctx.fillStyle = C.ink; ctx.fillRect(bx - 1, laneY[0] - lh / 2 - 4, 2, lh + 8);
      var refused = on && k < q.tries.length - 1;
      var sx = X(tr.write);
      ctx.fillStyle = refused ? C.red : (st.mode === "off" && q.lost.length ? C.red : C.teal);
      ctx.beginPath(); ctx.arc(sx, laneY[0], 6, 0, Math.PI * 2); ctx.fill();
      if (refused) { ctx.strokeStyle = C.paper; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(sx - 3, laneY[0] - 3); ctx.lineTo(sx + 3, laneY[0] + 3); ctx.moveTo(sx + 3, laneY[0] - 3); ctx.lineTo(sx - 3, laneY[0] + 3); ctx.stroke(); }
    });
    // clerk saves
    q.saves.forEach(function (c) {
      if (c.at < t0 || c.at > t1) return;
      var cx = X(c.at), landed = lock && q.clash.indexOf(c) >= 0 ? X(q.write) + 4 : cx;
      if (landed !== cx) { M.arrow(ctx, cx, laneY[1], landed, laneY[1], C.ink2, 2, [5, 4]); }
      ctx.fillStyle = q.lost.indexOf(c) >= 0 ? C.red : C.gray;
      M.roundRect(ctx, landed - 5, laneY[1] - lh / 2, 10, lh, 4); ctx.fill();
      text(ctx, (c.d > 0 ? "+" : "") + usd(c.d), landed + (landed > (ax0 + ax1) / 2 ? -10 : 10), laneY[1] - lh / 2 - 9, nar ? 12 : 13, C.ink, 650, landed > (ax0 + ax1) / 2 ? "right" : "left", C.mono);
    });
    // the record's versions
    var evs = [{ at: t0, v: q.ver, lim: q.limit + q.before, who: "" }];
    var v = q.ver, lim = q.limit + q.before;
    var all = [];
    q.saves.forEach(function (c) { if (c.at > q.read && c.at <= t1) all.push({ at: lock && q.clash.indexOf(c) >= 0 ? q.write + 2 : c.at, d: c.d, who: "clerk" }); });
    if (st.mode === "on") all.push({ at: q.end, agent: true }); else all.push({ at: q.write, agent: true });
    all.sort(function (a, b) { return a.at - b.at; });
    all.forEach(function (e) {
      v++;
      if (e.agent) { if (st.mode === "off") lim = q.limit + q.before; evs.push({ at: e.at, v: v, lim: lim, who: "agent" }); }
      else { lim += e.d; evs.push({ at: e.at, v: v, lim: lim, who: "clerk" }); }
    });
    evs.forEach(function (e, i) {
      var bx = X(e.at), nx = i + 1 < evs.length ? Math.min(ax1, X(evs[i + 1].at)) : ax1, bw = Math.max(2, nx - bx - 2);
      var bad = st.mode === "off" && e.who === "agent" && q.lost.length;
      ctx.fillStyle = bad ? C.redSoft : (e.who === "agent" ? C.tealSoft : C.sheet2); M.roundRect(ctx, bx, laneY[2] - lh / 2, bw, lh, 6); ctx.fill();
      ctx.strokeStyle = bad ? C.red : C.rule2; ctx.lineWidth = 1.2; ctx.stroke();
      var lbl = "v" + e.v + (bw > 110 ? " · " + usd(e.lim) : "");
      if (bw > 30) text(ctx, fitText(ctx, lbl, bw - 8, nar ? 12 : 13, 600, C.mono), bx + 6, laneY[2], nar ? 12 : 13, bad ? C.red : C.ink, 600, "left", C.mono);
    });
    // verdict
    var lines = [];
    var first = q.clash[0];
    if (st.mode === "off") {
      lines = [["The agent read v" + q.ver + " (" + usd(q.limit + q.before) + "). The clerk " + first.verb + " the limit to " + usd(q.limit + q.before + first.d) + ".", C.ink],
               ["The agent's save put " + usd(q.limit + q.before) + " back. The clerk's change is gone.", C.red]];
    } else if (st.mode === "lock") {
      lines = [["The record was locked for the agent's whole think.", C.ink],
               ["The clerk's save waited " + secs(q.waits[0]) + (q.stall > 1 ? ", behind a slow model call." : ", with the customer on the line."), C.ink2]];
    } else {
      lines = [["Save refused: it said v" + q.ver + ", the record was at v" + (q.ver + q.clash.length) + ".", C.red],
               [q.person ? "Refused " + MAXTRY + " times: a person finishes this review." : "Re-read, re-decided, saved on " + (q.retries === 1 ? "the second try" : "try " + (q.retries + 1)) + ". Limit kept at " + usd(q.atSave) + ".", q.person ? C.green : C.teal]];
    }
    var fs = nar ? 13 : 14.5, lhgt = nar ? 18 : 21, yy = laneY[2] + lh / 2 + (nar ? 26 : 34);
    lines.forEach(function (l) {
      wrap(ctx, l[0], w - 32, fs).forEach(function (ln) { text(ctx, ln, x + 16, yy, fs, l[1], 600, "left"); yy += lhgt; });
      yy += nar ? 6 : 8;
    });
  }
  function draw() {
    if (!G) layout();
    var ctx = G.ctx, W = G.w, H = G.h, L = G.L, nar = G.nar, s = st.started ? secNow(st.t) : -1;
    ctx.clearRect(0, 0, W, H);
    var c = counts(s);
    var t1 = st.mode === "off" ? "Motif off" : st.mode === "lock" ? "Lock while thinking" : "Version check on";
    var t2 = st.mode === "off" ? "the agent saves the record it read" : st.mode === "lock" ? "the record is locked for the whole think" : "every save carries the version it read";
    var col = st.mode === "off" ? C.red : st.mode === "lock" ? C.ink2 : C.teal;
    if (!nar) {
      text(ctx, t1 + ": " + t2, 20, 24, 17, col, 650, "left");
      text(ctx, (st.started ? clock(s) : "08:00") + " · reviews saved: " + M.int(c.n), W - 20, 24, 16, C.ink, 600, "right", C.mono);
    } else {
      text(ctx, t1, W / 2, 16, 16, col, 700);
      text(ctx, t2, W / 2, 38, 14, col, 600);
      text(ctx, (st.started ? clock(s) : "08:00") + " · saved: " + M.int(c.n), W / 2, 60, 14, C.ink, 600, "center", C.mono);
    }
    clashPanel(ctx, s);
    // the 1,000 reviews
    text(ctx, nar ? "All " + M.int(N) + " reviews, in order" : "All " + M.int(N) + " reviews, in the order they started", L.gx, L.gy - 14, 15, C.ink, 650, "left");
    var cs = L.cell;
    REV.forEach(function (q, i) {
      var cx = L.gx + (i % L.cols) * cs, cy = L.gy + Math.floor(i / L.cols) * cs, col2 = cellColor(q, s);
      ctx.fillStyle = col2 || C.sheet2; ctx.fillRect(cx + 1, cy + 1, cs - 2, cs - 2);
    });
    // the day
    var x0 = nar ? 12 : 20, x1 = W - (nar ? 12 : 20), dy = L.day;
    ctx.strokeStyle = C.rule2; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x0, dy); ctx.lineTo(x1, dy); ctx.stroke();
    var X = function (sec) { return x0 + (x1 - x0) * Math.min(1, sec / (DAY * 60)); };
    REV.forEach(function (q) { if (q.clash.length && q.end <= s) { ctx.fillStyle = cellColor(q, s); ctx.fillRect(X(q.end) - 1, dy - 8, 2, 16); } });
    text(ctx, "8 AM", x0, dy + 18, 13, C.ink2, 500, "left"); text(ctx, "6 PM", x1, dy + 18, 13, C.ink2, 500, "right");
    text(ctx, nar ? "clashes through the day" : "each mark: a clerk's save landed while the agent was thinking", (x0 + x1) / 2, dy + 18, 13, C.ink2, 500);
    if (st.started) { ctx.fillStyle = C.ink; ctx.beginPath(); ctx.arc(X(s), dy, 6, 0, Math.PI * 2); ctx.fill(); }
    // legend
    var items = [[C.gray, "no clash"], [C.red, "clerk's change lost"], [C.ink, "clerk waited on a lock"], [C.teal, "refused, re-read, saved"]];
    if (st.mode === "on") items.push([C.green, "to a person"]);
    var lx = x0, ly = L.leg;
    items.forEach(function (it) {
      ctx.font = "500 13px " + C.sans; var tw = ctx.measureText(it[1]).width;
      if (lx + 22 + tw > x1) { lx = x0; ly += 22; }
      ctx.fillStyle = it[0]; ctx.fillRect(lx, ly - 6, 12, 12); text(ctx, it[1], lx + 18, ly, 13, C.ink2, 500, "left"); lx += 18 + tw + 18;
    });
    if (!nar) text(ctx, "Every number is illustrative", x1, L.leg, 13, C.faint, 500, "right");
    cnt.n.textContent = M.int(c.n); cnt.clash.textContent = M.int(c.clash); cnt.lost.textContent = M.int(c.lost);
    cnt.exp.textContent = M.money0(c.exp * 100); cnt.retry.textContent = M.int(c.retry); cnt.wait.textContent = M.int(c.wait);
    panels(s, c);
  }

  /* ---------- panels ---------- */
  var logBody = document.querySelector("#vcw-log tbody"), story = document.getElementById("vcw-story"), lastKey = "";
  function outcome(q) {
    if (!q.clash.length) return "Saved, no clash";
    if (st.mode === "off") return "Clerk's change lost: record " + usd(q.final) + ", meant " + usd(q.meant);
    if (st.mode === "lock") return "Saved; the clerk waited " + secs(q.waits[0]);
    if (q.person) return "Refused " + MAXTRY + " times; handed to a person";
    return "Refused (v" + q.ver + " vs v" + (q.ver + q.clash.length) + "), re-read, saved " + usd(q.atSave);
  }
  function panels(s, c) {
    var key = st.mode + "|" + Math.floor(s / 30) + "|" + (st.started ? 1 : 0);
    if (key === lastKey) return; lastKey = key;
    var shown = st.started ? REV.filter(function (q) { return q.end <= s && q.clash.length; }).sort(function (a, b) { return a.end - b.end; }).slice(-7).reverse() : [];
    logBody.innerHTML = shown.length ? shown.map(function (q) {
      var cls = st.mode === "off" ? "bad" : "ref";
      var clerk = q.clash.map(function (x) { return (x.d > 0 ? "+" : "") + usd(x.d) + " at " + clock(x.at, true); }).join(", ");
      return "<tr class='" + cls + "'><td class=k>" + clock(q.read, true) + "</td><td>" + acctLabel(q) + "</td><td class='n hide-sm'>" + clerk + "</td><td>" + outcome(q) + "</td></tr>";
    }).join("") : '<tr class="empty"><td colspan="4" class="note">' + (st.started ? "No clash yet." : "Clashes appear here as the day runs.") + "</td></tr>";
    var so;
    if (!st.started || c.clash === 0) so = '<p class="note">About one account in four that the agent reviews also gets a call to the credit desk the same morning, because the accounts that need a review are the busy ones. Each review reads the account, thinks for about ' + st.think + " seconds and saves the whole record back.</p>";
    else {
      so = '<div class="title">So far: ' + M.int(c.clash) + " reviews had a clerk's save land mid-think</div>";
      if (st.mode === "off") so += '<div class="verdict bad">' + M.int(c.lost) + " clerk changes lost: " + M.int(c.upN) + " raises undone (" + usd(c.up) + " of credit a person approved) and " + M.int(c.downN) + " cuts undone (" + usd(c.down) + " of credit a person withdrew, now back on the account). Every save reported success.</div>";
      else if (st.mode === "lock") so += '<div class="verdict good">No change lost. But ' + M.int(c.wait) + " clerk saves waited, " + secs(c.waitSum / Math.max(1, c.wait)) + " on average and " + secs(c.waitMax) + " at worst" + (c.stallWait ? ", the worst " + (c.stallWait === 1 ? "one" : "ones") + " behind a slow model call" : "") + ". The lock is held for as long as the model takes.</div>";
      else so += '<div class="verdict good">No change lost. ' + M.int(c.retry) + " saves were refused and redone after a fresh read, costing " + secs(c.rethink) + " of extra model time in total" + (c.person ? ", and " + M.int(c.person) + " went to a person after three refusals" : "") + ". No clerk waited.</div>";
    }
    story.innerHTML = so;
  }

  /* ---------- loop ---------- */
  var lp = M.loop(function (dt) { st.t += dt; if (st.t >= st.end) { st.t = st.end; finish(); draw(); return false; } draw(); });
  function setPlay(s) { playBtn.textContent = s; }
  var runs = [], runsBody = document.querySelector("#vcw-runs tbody");
  var MODE_TXT = { off: '<span class="bad">off</span>', lock: "lock", on: '<span class="good">version check</span>' };
  function finish() {
    if (st.done) return; st.done = true; setPlay("Replay");
    var c = counts(st.last);
    runs.unshift({ mode: st.mode, think: st.think, c: c }); runs = runs.slice(0, 6);
    runsBody.innerHTML = runs.map(function (r) {
      return "<tr><td>" + MODE_TXT[r.mode] + "</td><td class='n hide-sm'>" + r.think + " s</td><td class=n>" + M.int(r.c.clash) + "</td><td class=n>" + M.int(r.c.lost) + "</td><td class=n>" + M.money0(r.c.exp * 100) + "</td><td class=n>" + M.int(r.c.retry) + "</td><td class='n hide-sm'>" + M.int(r.c.wait) + "</td><td class='n hide-sm'>" + (r.c.wait ? secs(r.c.waitMax) : "–") + "</td></tr>";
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
  M.bindRange(el("[data-ctl=think]"), el("[data-out=think]"), function (v) { return v + " s"; }, function (v) { st.think = v; reset(false); });
  window.addEventListener("resize", function () { var w = canvas.parentNode.clientWidth; if (G && Math.abs(w - G.w) > 2) { layout(); draw(); } });
  window.addEventListener("motifs:theme", function () { C = M.colors(); lastKey = ""; draw(); });

  compute(); layout();
  if (M.reduced) { st.t = st.end; st.started = true; finish(); setPlay("Run again"); }
  draw();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { draw(); });
  window.__vcw = {
    st: st,
    seek: function (t) { lp.pause(); st.started = true; st.t = Math.min(t, st.end); if (st.t >= st.end) finish(); lastKey = ""; draw(); },
    set: function (sel, v) { var e = el(sel); if (e.tagName === "INPUT") { e.value = v; e.dispatchEvent(new Event("input")); } else el(sel + ' [data-v="' + v + '"]').click(); },
    clashes: function () { return REV.filter(function (q) { return q.clash.length; }).map(function (q) { return { at: SPAN * q.end / st.last, verb: q.clash[0].verb }; }); },
    stats: function () { var c = counts(st.last); return { mode: st.mode, think: st.think, reviews: c.n, clashes: c.clash, clashSaves: c.clashSaves, lost: c.lost, exposure: c.exp, raisesUndone: c.upN, raisesUsd: c.up, cutsUndone: c.downN, cutsUsd: c.down, retries: c.retry, rethinkSec: Math.round(c.rethink), toPerson: c.person, waits: c.wait, waitAvg: Math.round(c.waitSum / Math.max(1, c.wait)), waitMax: Math.round(c.waitMax), stallWaits: c.stallWait }; }
  };
})();
