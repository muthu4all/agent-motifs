/* M24 · Fenced Lease · simulation
   One day at an irrigation district near Mendoza, Argentina. 20 canal sections; every 30 minutes one agent worker
   claims a section, reads the levels, thinks, and sends a gate setting: 960 plans a day.
   Claiming takes a lease: a time-limited claim, with a token that goes up by one each time the section is claimed.
   Most plans take well under a minute. Some model calls stall for minutes, so the lease runs out, another worker
   claims the section, reads newer levels and sends its own plan. Then the first worker wakes up.
   Off: there's a lease, but nothing checks it. The gate takes every plan, so an old plan can land on top of a new one.
   Check first: the worker checks its lease just before sending. A plan delayed after the check still gets through.
   On (fenced lease): every plan carries its token, and the gate refuses a token lower than the highest it has seen.
   Three workers die during the day; their sections wait for the lease to run out. Seeded; every number is illustrative. */
(function () {
  "use strict";
  var M = window.Motifs, root = document.getElementById("sim-fl");
  if (!M || !root) return;

  var SEED = 2424, NS = 20, NR = 48, RUN_S = 16, HOLD = 1.2, STALL = 0.07, SLOW = 0.05, DAY = NR * 1800;
  var DEAD = [[4, 9], [13, 22], [8, 37]];  // [section, round]: the worker dies right after claiming
  var WN = "ABCDEFGH";

  /* ---------- fixed by the seed ---------- */
  var T = (function () {
    var r = M.rng(SEED), out = [];
    for (var n = 0; n < NR; n++) for (var s = 0; s < NS; s++) {
      var q = { s: s, n: n, jit: s * 20 + r() * 15, dead: DEAD.some(function (d) { return d[0] === s && d[1] === n; }), d: [], level: r.int(30, 80) };
      for (var j = 0; j < 8; j++) q.d.push({ think: 14 + Math.pow(r(), 2) * 30, stall: r() < STALL * (j ? 0.6 : 1) ? 60 + r() * 260 : 0, poll: 1 + r() * 4, lag: r() < SLOW ? 20 + r() * 90 : 0.3 + r() * 0.5, shift: (r() < 0.5 ? -1 : 1) * r.int(15, 35) });
      out.push(q);
    }
    return out;
  })();

  var st = { mode: "off", lease: 60, t: 0, done: false, started: false };
  var el = function (s) { return root.querySelector(s); };
  var canvas = el("canvas"), G = null, C = M.colors();
  var cnt = {}; ["n", "lost", "old", "ref", "drop", "wait"].forEach(function (k) { cnt[k] = el("[data-c=" + k + "]"); });
  var playBtn = el("[data-act=play]");

  /* ---------- the day, computed up front ---------- */
  function compute() {
    var tok = []; for (var s = 0; s < NS; s++) tok.push(100 + s);
    T.forEach(function (q) {
      var at = q.jit, set = q.level;
      q.claims = [];
      for (var j = 0; j < 8; j++) {
        var d = q.d[j], c = { j: j, at: at, tok: ++tok[q.s], until: at + st.lease, dead: q.dead && j === 0 };
        if (j) set = set + d.shift < 5 || set + d.shift > 95 ? set - d.shift : set + d.shift;
        while (q.claims.some(function (x) { return x.set === set; })) set = 5 + (set + 6) % 91;  // every plan is a different one
        c.set = set; c.finish = at + d.think + d.stall; c.arrive = c.finish + d.lag;
        c.late = c.finish > c.until;               // the lease had run out when the thinking was done
        c.over = c.dead || c.arrive > c.until;     // the lease ran out before the gate had the plan
        c.sent = !c.dead && !(st.mode === "check" && c.late);
        c.dropped = !c.dead && !c.sent;
        q.claims.push(c);
        if (!c.over) break;
        at = c.until + d.poll;
      }
      // the gate: plans in the order they arrive
      var arr = q.claims.filter(function (c) { return c.sent; }).sort(function (a, b) { return a.arrive - b.arrive; }), high = 0, cur = null;
      q.ref = 0;
      arr.forEach(function (c) {
        if (st.mode === "on" && c.tok < high) { c.refused = true; c.seen = high; q.ref++; return; }
        c.refused = false; high = Math.max(high, c.tok); cur = c;
      });
      q.cur = cur; q.top = q.claims[q.claims.length - 1];
      q.old = cur.tok < q.top.tok;
      q.drop = q.claims.filter(function (c) { return c.dropped; }).length;
      q.lost = q.claims.filter(function (c) { return c.over && !c.dead; }).length;
      q.end = q.n * 1800 + Math.max.apply(null, q.claims.filter(function (c) { return !c.dead; }).map(function (c) { return c.sent ? c.arrive : c.finish; }));
      q.wait = q.dead ? arr[0].arrive - q.jit : 0;
    });
    st.end = RUN_S + HOLD;
  }
  function secNow(t) { return st.started ? Math.min(DAY, t / RUN_S * DAY) : -1; }
  function counts(s) {
    var c = { n: 0, lost: 0, old: 0, ref: 0, drop: 0, wait: 0 };
    T.forEach(function (q) {
      if (q.end > s) return;
      c.n++; c.lost += q.lost; c.ref += q.ref; c.drop += q.drop; if (q.old) c.old++; if (q.wait > c.wait) c.wait = q.wait;
    });
    return c;
  }
  function clock(s) { var m = Math.floor(s / 60), h = Math.floor(m / 60), n = m % 60; return (h < 10 ? "0" : "") + h + ":" + (n < 10 ? "0" : "") + n; }
  function dur(x) { x = Math.round(x); return x < 60 ? x + " s" : Math.floor(x / 60) + " min" + (x % 60 ? " " + x % 60 + " s" : ""); }

  /* ---------- layout & drawing ---------- */
  function layout() {
    var w = canvas.parentNode.clientWidth, nar = w < 760, L = {};
    G = M.fit(canvas, nar ? 900 : 530);
    if (!nar) { L.gx = 44; L.gw = Math.round(G.w * 0.5) - 44; L.gy = 76; L.ch = 18; L.px = L.gx + L.gw + 30; L.pw = G.w - 20 - L.px; L.py = 48; L.ph = 412; }
    else { L.gx = 30; L.gw = G.w - 42; L.gy = 104; L.ch = 13; L.px = 12; L.pw = G.w - 24; L.py = L.gy + NS * L.ch + 32; L.ph = 420; }
    L.cw = L.gw / NR;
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
  function kind(q) { return q.old ? "old" : q.ref ? "ref" : q.dead ? "dead" : q.drop ? "drop" : q.lost ? "over" : "ok"; }
  function cell(ctx, x, y, w, h, k) {
    w = Math.max(2, w - 1.2); h -= 2;
    ctx.fillStyle = k === "old" ? C.red : k === "ref" ? C.teal : k === "dead" ? C.ink : k === "drop" ? C.tealSoft : C.gray;
    ctx.globalAlpha = k === "ok" ? 0.35 : 1; ctx.fillRect(x, y, w, h); ctx.globalAlpha = 1;
    if (k === "drop") { ctx.strokeStyle = C.teal; ctx.lineWidth = 1.2; ctx.strokeRect(x + 0.6, y + 0.6, w - 1.2, h - 1.2); }
  }
  function featured(s) {  // the latest clash worth looking at
    var best = null, any = null;
    T.forEach(function (q) {
      if (q.end > s || q.claims.length < 2 || q.dead) return;
      if (!any || q.end > any.end) any = q;
      if ((q.old || q.ref || (q.drop && !best)) && (!best || q.end > best.end || !(best.old || best.ref))) best = q;
    });
    return best || any;
  }
  function lateOne(q) { return q.claims.filter(function (x) { return x.refused; })[0] || q.claims.filter(function (x) { return x.dropped; })[0]; }
  // the workers drawn: whoever the sentence is about, the plan in force and the newest claim, then the latest others
  function drawn(q) {
    var out = [];
    [q.old ? q.cur : lateOne(q), q.cur, q.top].concat(q.claims.slice().reverse()).forEach(function (x) { if (x && out.length < 3 && out.indexOf(x) < 0) out.push(x); });
    return out.sort(function (a, b) { return a.j - b.j; });
  }
  function sayClash(q) {
    var late = lateOne(q);
    if (q.old) return "Worker " + WN[q.cur.j] + (q.cur.late ? " thought for " + dur(q.cur.finish - q.cur.at) + ", past its " + st.lease + " s lease." : " still had its lease when it sent, but the plan took " + dur(q.cur.arrive - q.cur.finish) + " to arrive.") + " That plan, made from older levels, landed last. The gate stays at " + q.cur.set + "% instead of " + q.top.set + "% until the next round.";
    if (late && late.refused) return "Worker " + WN[late.j] + "'s plan arrived late, with token " + late.tok + ". The gate had already seen " + late.seen + ", so it refused the plan. The newest one stays: " + q.cur.set + "%.";
    if (late) return "Worker " + WN[late.j] + " checked its lease before sending, saw it was gone, and dropped the plan. The newest one stays: " + q.cur.set + "%.";
    return (q.claims.length > 2 ? "Leases ran out and other workers took over" : "The lease ran out and a second worker took over") + ", but the plans arrived in order, so the newest one is in force: " + q.cur.set + "%.";
  }
  function draw() {
    if (!G) layout();
    var ctx = G.ctx, W = G.w, H = G.h, L = G.L, nar = G.nar, s = secNow(st.t), on = st.mode === "on", off = st.mode === "off";
    ctx.clearRect(0, 0, W, H);
    var c = counts(s), col = on ? C.teal : C.red, clk = s < 0 ? "00:00" : clock(s);
    var t1 = off ? "Motif off" : on ? "Motif on" : "Check first", t2 = off ? "a lease, and a gate that takes every plan" : on ? "the gate refuses an older token" : "the worker checks its lease, then sends";
    if (!nar) {
      text(ctx, t1 + ": " + t2, 20, 24, 17, col, 650, "left");
      text(ctx, clk + " · plans: " + M.int(c.n), W - 20, 24, 16, C.ink, 600, "right", C.mono);
      text(ctx, "20 canal sections, one plan every 30 minutes", L.gx, 56, 14, C.ink2, 500, "left");
    } else {
      text(ctx, t1, W / 2, 16, 16, col, 700); text(ctx, t2, W / 2, 38, 13.5, col, 600);
      text(ctx, clk + " · plans: " + M.int(c.n), W / 2, 60, 14, C.ink, 600, "center", C.mono);
      text(ctx, "20 canal sections, one plan every 30 min", W / 2, 84, 13, C.ink2, 500);
    }
    [0, 4, 9, 14, 19].forEach(function (i) { text(ctx, "" + (i + 1), L.gx - 8, L.gy + i * L.ch + L.ch / 2 - 1, 12.5, C.ink2, 500, "right", C.mono); });
    T.forEach(function (q) {
      var x = L.gx + q.n * L.cw, y = L.gy + q.s * L.ch;
      if (q.end > s) { ctx.fillStyle = C.sheet2; ctx.fillRect(x, y, Math.max(2, L.cw - 1.2), L.ch - 2); return; }
      cell(ctx, x, y, L.cw, L.ch, kind(q));
    });
    [0, 12, 24, 36, 48].forEach(function (n) { text(ctx, (n / 2 < 10 ? "0" : "") + n / 2 + ":00", L.gx + n * L.cw, L.gy + NS * L.ch + 12, 12.5, C.ink2, 500, n === 0 ? "left" : n === 48 ? "right" : "center", C.mono); });
    /* the clash, up close */
    var px = L.px, py = L.py, pw = L.pw, ph = L.ph, q = st.started ? featured(s) : null;
    ctx.fillStyle = C.sheet; M.roundRect(ctx, px, py, pw, ph, 12); ctx.fill(); ctx.strokeStyle = C.rule2; ctx.lineWidth = 1.2; ctx.stroke();
    if (!q) {
      (st.started ? ["No clash yet.", "The day is just starting."] : ["Press Play to run the day:", "960 plans for 20 canal sections,", "with a slow model call now and then"]).forEach(function (m, k) { text(ctx, m, px + pw / 2, py + ph / 2 - 24 + k * 24, 15, C.ink, 600); });
    } else {
      var ix = px + 16, iw = pw - 32, cl = drawn(q), nc = cl.length;
      text(ctx, "Section " + (q.s + 1) + ", round of " + clock(q.n * 1800), ix, py + 22, 16, C.ink, 650, "left");
      var t0 = cl[0].at, tEnd = Math.max.apply(null, cl.map(function (x) { return Math.max(x.until, x.dropped ? x.finish : x.arrive); })) + 8;
      var X = function (t) { return ix + (t - t0) / (tEnd - t0) * (iw - 8); };
      var ly = py + 46, lh = nc > 2 ? 70 : 84;
      cl.forEach(function (x, k) {
        var y = ly + k * lh, bad = q.old && q.cur === x, x0 = X(x.at), xf = X(x.finish), xa = X(x.arrive);
        text(ctx, "Worker " + WN[x.j] + ", token " + x.tok, ix, y + 6, 14, C.ink, 650, "left");
        text(ctx, "open " + x.set + "%", ix + iw, y + 6, 13.5, bad ? C.red : C.ink2, 600, "right", C.mono);
        ctx.fillStyle = C.tealSoft; ctx.fillRect(x0, y + 20, X(x.until) - x0, 13); ctx.strokeStyle = C.teal; ctx.lineWidth = 1.4; ctx.strokeRect(x0, y + 20, X(x.until) - x0, 13);
        ctx.fillStyle = C.amber; ctx.fillRect(x0, y + 37, Math.max(2, xf - x0), 12);
        if (!x.sent) return;
        if (x.arrive - x.finish > 3) { ctx.save(); ctx.setLineDash([4, 3]); ctx.strokeStyle = C.ink2; ctx.lineWidth = 1.8; ctx.beginPath(); ctx.moveTo(xf, y + 43); ctx.lineTo(xa, y + 43); ctx.stroke(); ctx.restore(); }
        ctx.fillStyle = x.refused ? C.teal : bad ? C.red : C.ink; ctx.beginPath(); ctx.arc(xa, y + 43, 7, 0, 7); ctx.fill();
        if (x.refused) { ctx.strokeStyle = C.paper; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(xa - 3, y + 40); ctx.lineTo(xa + 3, y + 46); ctx.moveTo(xa + 3, y + 40); ctx.lineTo(xa - 3, y + 46); ctx.stroke(); }
      });
      var ky = ly + nc * lh - 4, kx = ix;
      [["lease", 0], ["thinking", 1], ["reaches the gate", 2]].forEach(function (z) {
        if (z[1] === 0) { ctx.fillStyle = C.tealSoft; ctx.fillRect(kx, ky - 5, 14, 10); ctx.strokeStyle = C.teal; ctx.lineWidth = 1.3; ctx.strokeRect(kx, ky - 5, 14, 10); }
        else if (z[1] === 1) { ctx.fillStyle = C.amber; ctx.fillRect(kx, ky - 5, 14, 10); }
        else { ctx.fillStyle = C.ink; ctx.beginPath(); ctx.arc(kx + 7, ky, 5, 0, 7); ctx.fill(); }
        text(ctx, z[0], kx + 19, ky, 12.5, C.ink2, 500, "left"); kx += 19 + ctx.measureText(z[0]).width + 14;
      });
      wrap(ctx, sayClash(q), iw, nar ? 14 : 14.5).forEach(function (ln, k) { text(ctx, ln, ix, ky + 28 + k * 21, nar ? 14 : 14.5, q.old ? C.red : C.teal, 600, "left"); });
    }
    // legend
    var gx = nar ? 12 : 20, gy = nar ? L.py + L.ph + 22 : H - 46, x1 = W - (nar ? 12 : 20);
    var items = [["ok", "one plan"], ["over", "lease ran out, plans in order"], ["old", "old plan on top"], ["dead", "worker died"]];
    if (!off) items.splice(3, 0, on ? ["ref", "late plan refused"] : ["drop", "late plan dropped"]);
    items.forEach(function (it) {
      ctx.font = "500 13px " + C.sans; var tw = ctx.measureText(it[1]).width;
      if (gx + 20 + tw > x1) { gx = nar ? 12 : 20; gy += 22; }
      cell(ctx, gx, gy - 7, 15, 16, it[0]); text(ctx, it[1], gx + 20, gy, 13, C.ink2, 500, "left"); gx += 20 + tw + 18;
    });
    if (!nar) text(ctx, "Every number is illustrative", 20, H - 18, 13, C.faint, 500, "left");
    cnt.n.textContent = M.int(c.n); cnt.lost.textContent = M.int(c.lost); cnt.old.textContent = M.int(c.old); cnt.ref.textContent = M.int(c.ref); cnt.drop.textContent = M.int(c.drop);
    cnt.wait.textContent = c.wait ? dur(c.wait) : "–";
    panels(s, c, q);
  }

  /* ---------- panels ---------- */
  var logBody = document.querySelector("#fl-log tbody"), story = document.getElementById("fl-story"), lastKey = "";
  function panels(s, c, q) {
    var key = st.mode + "|" + st.lease + "|" + Math.floor(s / 600) + "|" + (st.started ? 1 : 0) + "|" + st.done;
    if (key === lastKey) return; lastKey = key;
    var rows = "", high = 0;
    if (q) q.claims.filter(function (x) { return !x.dead; }).sort(function (a, b) { return (a.sent ? a.arrive : a.finish) - (b.sent ? b.arrive : b.finish); }).forEach(function (x) {
      var what, cls = "ok", at = q.n * 1800 + (x.sent ? x.arrive : x.finish), sec = Math.floor(at % 60);
      if (x.dropped) { what = "never sent: the lease was gone"; cls = "ref"; }
      else if (x.refused) { what = "refused: " + high + " already seen"; cls = "ref"; }
      else { what = x.tok < high ? "applied, over newer " + high : "applied"; if (x.tok < high) cls = "bad"; high = Math.max(high, x.tok); }
      rows += "<tr class='" + cls + "'><td class=mono>" + clock(at) + ":" + (sec < 10 ? "0" : "") + sec + "</td><td class=n>" + x.tok + "</td><td class=n>" + x.set + "%</td><td>" + what + "</td></tr>";
    });
    logBody.innerHTML = rows || '<tr class="empty"><td colspan="4">Nothing yet. It fills in at the first clash.</td></tr>';
    var so;
    if (!st.done) so = '<p class="note">Nothing here looks like an error while it happens. Both workers finish their job, and both report success. Run the day to the end to count what the gates were left with.</p>';
    else if (st.mode === "off") so = '<div class="title">' + M.int(c.old) + ' times, the old plan won</div><div class="verdict bad">' + M.int(c.lost) + " leases ran out before the plan was in. The lease told the pool to send a second worker. It didn't stop the first one, and the gate didn't ask. So " + M.int(c.old) + " times, a section spent about half an hour on a setting made from older levels.</div>";
    else if (st.mode === "check") so = '<div class="title">' + M.int(c.old) + (c.old === 1 ? ' old plan' : ' old plans') + ' still won</div><div class="verdict bad">Checking first stopped ' + M.int(c.drop) + " late plans. " + (c.old === 1 ? "The one that got through" : "The ones that got through") + " passed the check, then sat in the network while another worker took over. No check on the sender's side can close that gap.</div>";
    else so = '<div class="title">' + (c.old ? M.int(c.old) + " old plans won" : "No old plan stayed on a gate") + '</div><div class="verdict good">The same slow calls and the same takeovers. ' + M.int(c.ref) + " late plans arrived with an older token, and the gate refused them. The longest wait after a worker died was " + dur(c.wait) + ", most of it waiting for the lease to run out.</div>";
    story.innerHTML = so;
  }

  /* ---------- loop ---------- */
  var lp = M.loop(function (dt) { st.t += dt; if (st.t >= st.end) { st.t = st.end; finish(); draw(); return false; } draw(); });
  function setPlay(x) { playBtn.textContent = x; }
  var runs = [], runsBody = document.querySelector("#fl-runs tbody"), NAMES = { off: "off", check: "check first", on: "on" };
  function finish() {
    if (st.done) return; st.done = true; lastKey = ""; setPlay("Replay");
    runs.unshift({ mode: st.mode, lease: st.lease, c: counts(DAY) }); runs = runs.slice(0, 8);
    runsBody.innerHTML = runs.map(function (r) {
      return "<tr><td><span class='" + (r.mode === "on" ? "good" : "bad") + "'>" + NAMES[r.mode] + "</span></td><td class=n>" + r.lease + " s</td><td class='n hide-sm'>" + M.int(r.c.lost) + "</td><td class=n>" + M.int(r.c.old) + "</td><td class='n hide-sm'>" + M.int(r.c.ref) + "</td><td class='n hide-sm'>" + M.int(r.c.drop) + "</td><td class=n>" + dur(r.c.wait) + "</td></tr>";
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
  M.bindRange(el("[data-ctl=lease]"), el("[data-out=lease]"), function (v) { return v + " s"; }, function (v) { st.lease = v; reset(false); });
  window.addEventListener("resize", function () { var w = canvas.parentNode.clientWidth; if (G && Math.abs(w - G.w) > 2) { layout(); draw(); } });
  window.addEventListener("motifs:theme", function () { C = M.colors(); lastKey = ""; draw(); });

  compute(); layout();
  if (M.reduced) { st.t = st.end; st.started = true; finish(); setPlay("Run again"); }
  draw();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { draw(); });
  window.__fl = {
    st: st,
    seek: function (t) { lp.pause(); st.started = true; st.t = Math.min(t, st.end); if (st.t >= st.end) finish(); lastKey = ""; draw(); },
    set: function (sel, v) { var e = el(sel); if (e.tagName === "INPUT") { e.value = v; e.dispatchEvent(new Event("input")); } else el(sel + ' [data-v="' + v + '"]').click(); },
    stats: function () { var c = counts(DAY); c.mode = st.mode; c.lease = st.lease; return c; }
  };
})();
