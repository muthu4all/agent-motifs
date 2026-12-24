/* M25 · Tenant Wall · simulation
   One day at a software company in Porto whose assistant serves 24 hotels. 7,000 questions. For each one the assistant looks
   in up to three places: saved answers, memory, and the search index. Every lookup should say which hotel is asking.
   Now and then a piece of code forgets. The slider sets how often, per 1,000 questions.
   Off (filter): one shared store of each kind. A lookup without a hotel searches everybody's.
   Check the answer: the same stores, and a check before sending that compares the hotel label on each passage with the asker.
   Memory notes and saved answers are plain text with no label, so the check can't see them.
   On (tenant wall): each hotel has its own stores and key. A lookup without a hotel has nothing to open, so it stops with an error.
   A leaked answer that gets saved is served again to later askers. Seeded; every number is illustrative. */
(function () {
  "use strict";
  var M = window.Motifs, root = document.getElementById("sim-tw");
  if (!M || !root) return;

  var SEED = 2525, NH = 24, DAY = 86400, RUN_S = 16, HOLD = 1.2, KEEP = 4 * 3600, SLEEP = 3600, NQ = 7000;
  var ASK = ["Which guests tonight have a nut allergy?", "What's our rate for the spring conference?", "What do we pay the laundry?", "Who's on the night shift on Saturday?",
    "Which guest complained about the noise?", "What did we agree with the wedding party?", "Which rooms are being repaired?", "Who gets the corner suite on Friday?",
    "What's the code for the wine cellar?", "How full are we next week?", "Which guests are over a week late paying?", "What did the fire inspector say?",
    "Who's arriving after midnight?", "What discount does the airline crew get?", "Which guests asked for a cot?", "What did we pay for the new boiler?"];
  var STORE = ["search index", "memory", "saved answers"];

  /* ---------- fixed by the seed ---------- */
  var size = [], T = (function () {
    var r = M.rng(SEED), h, tot = 0, out = [], i;
    for (h = 0; h < NH; h++) { size.push(0.25 + Math.pow(r(), 1.6) * 2); tot += size[h]; }
    function hotel(x) { x *= tot; for (var k = 0; k < NH; k++) { x -= size[k]; if (x <= 0) return k; } return NH - 1; }
    function tod() { for (;;) { var t = r() * 24, p = t < 6 ? 0.08 : t < 10 ? 0.95 : t < 16 ? 0.6 : t < 22 ? 1 : 0.35; if (r() < p) return t * 3600; } }
    for (i = 0; i < NQ; i++) {
      var q = { t: tod(), h: hotel(r()), topic: r() < 0.5 ? r.int(0, ASK.length - 1) : -1, slip: r() * 1000, store: r(), src: r.int(1, NH - 1), pass: 0, memo: r() < 0.6 };
      for (var k = 0; k < 5; k++) if (r() < 0.6) q.pass++;
      out.push(q);
    }
    return out.sort(function (a, b) { return a.t - b.t; });
  })();

  var st = { mode: "off", rate: 3, t: 0, done: false, started: false };
  var el = function (s) { return root.querySelector(s); };
  var canvas = el("canvas"), G = null, C = M.colors();
  var cnt = {}; ["n", "slip", "leak", "block", "stop", "wake"].forEach(function (k) { cnt[k] = el("[data-c=" + k + "]"); });
  var playBtn = el("[data-act=play]");

  /* ---------- the day, computed up front ---------- */
  function compute() {
    var saved = {}, last = {}, seen = [], h;
    for (h = 0; h < NH; h++) seen.push(-SLEEP);
    T.forEach(function (q) {
      var key = q.h + ":" + q.topic, own = q.topic >= 0 && saved[key] && q.t - saved[key].t < KEEP, hit, other = null;
      // the slip lands on a lookup this question really makes: saved answers (0-30%), memory (30-50%) or the index
      var want = q.slip >= st.rate ? -1 : own || (q.topic >= 0 && q.store < 0.3) ? 2 : q.store < 0.5 ? 1 : 0;
      q.res = "ok"; q.from = -1; q.at = -1; q.again = false; q.n5 = 0;
      q.wake = st.mode === "on" && q.t - seen[q.h] > SLEEP; seen[q.h] = q.t;
      if (q.topic >= 0) {
        // 1. saved answers
        if (want === 2) {
          q.at = 2;
          if (st.mode === "on") { q.res = "stop"; return; }
          hit = last[q.topic];
          if (hit && q.t - hit.t < KEEP) { if (hit.from !== q.h) { q.res = "leak"; q.from = hit.from; } return; }  // else: nothing saved yet, look further
        }
        if (own) { hit = saved[key]; if (hit.from !== q.h) { q.res = "leak"; q.from = hit.from; q.again = true; q.at = 2; } return; }
      }
      // 2. memory and the search index
      if (want === 0 || want === 1) {
        q.at = want;
        if (st.mode === "on") { q.res = "stop"; return; }
        if (want === 0 ? q.pass > 0 : q.memo) {
          other = (q.h + q.src) % NH; q.n5 = want === 0 ? q.pass : 0;
          if (st.mode === "check" && want === 0) { q.res = "block"; q.from = other; return; }
          q.res = "leak"; q.from = other;
        }
      }
      if (q.topic >= 0) { hit = { t: q.t, from: other === null ? q.h : other }; saved[key] = hit; last[q.topic] = hit; }
    });
    st.end = RUN_S + HOLD;
  }
  function secNow(t) { return st.started ? Math.min(DAY, t / RUN_S * DAY) : -1; }
  function isSlip(q) { return q.at >= 0 && !q.again; }
  function counts(s) {
    var c = { n: 0, slip: 0, leak: 0, again: 0, block: 0, stop: 0, wake: 0, src: 0, per: [] }, src = {}, h;
    for (h = 0; h < NH; h++) c.per.push(0);
    T.forEach(function (q) {
      if (q.t > s) return;
      c.n++; c.per[q.h]++;
      if (isSlip(q)) c.slip++;
      if (q.res === "leak") { c.leak++; if (q.again) c.again++; src[q.from] = 1; }
      if (q.res === "block") c.block++;
      if (q.res === "stop") c.stop++;
      if (q.wake) c.wake++;
    });
    c.src = Object.keys(src).length;
    return c;
  }
  function clock(s) { var m = Math.floor(s / 60), h = Math.floor(m / 60), n = m % 60; return (h < 10 ? "0" : "") + h + ":" + (n < 10 ? "0" : "") + n; }
  function plur(n, one, many) { return M.int(n) + " " + (n === 1 ? one : many); }

  /* ---------- layout & drawing ---------- */
  function layout() {
    var w = canvas.parentNode.clientWidth, nar = w < 760, L = {};
    G = M.fit(canvas, nar ? 822 : 566);
    if (!nar) { L.cx = Math.round(G.w * 0.29); L.cy = 276; L.r = Math.min(166, G.w * 0.29 - 74); L.px = Math.round(G.w * 0.56); L.pw = G.w - 20 - L.px; L.py = 92; L.ph = 356; }
    else { L.cx = G.w / 2; L.r = Math.min(150, G.w / 2 - 52); L.cy = 78 + 46 + L.r; L.px = 12; L.pw = G.w - 24; L.py = L.cy + L.r + 58; L.ph = 330; }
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
  function ang(h) { return -Math.PI / 2 + (h + 0.5) / NH * 2 * Math.PI; }
  function pt(L, h, r) { return [L.cx + Math.cos(ang(h)) * r, L.cy + Math.sin(ang(h)) * r]; }
  function featured(s) { var f = null; for (var i = 0; i < T.length && T[i].t <= s; i++) if (T[i].res !== "ok") f = T[i]; return f; }
  function name(h) { return "Hotel " + (h + 1); }
  function say(q) {
    var a = name(q.h), b = name(q.from);
    if (q.res === "stop") return "The lookup didn't say which hotel. There's no shared store to fall back on, so it stopped with an error. " + a + " saw \u201CSomething went wrong, please ask again.\u201D";
    if (q.res === "block") return "The search went to everybody's documents. " + q.n5 + " of the 5 passages carried " + b + "'s label. The check saw the wrong label and held the answer back.";
    if (q.again) return "Nothing was forgotten this time. An earlier answer with " + b + "'s data in it had been saved for " + a + ", and it was served again.";
    if (q.at === 2) return "The lookup asked for a saved answer to this question and didn't say for which hotel. It got the latest one, which belonged to " + b + "." + (st.mode === "check" ? " A saved answer is plain text with no label, so the check let it through." : "");
    if (q.at === 1) return "The lookup in memory didn't say which hotel. A note about " + b + " came back and went into the answer." + (st.mode === "check" ? " A note is plain text with no label, so the check let it through." : "");
    return "The search didn't say which hotel, so it looked in everybody's documents. " + q.n5 + " of the 5 passages came from " + b + ", and the answer used " + (q.n5 === 1 ? "it." : "them.");
  }
  function chord(ctx, L, a, b, color, w, dash) {
    var p = pt(L, a, L.r - 14), q = pt(L, b, L.r - 14);
    ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = w; if (dash) ctx.setLineDash(dash);
    ctx.beginPath(); ctx.moveTo(q[0], q[1]); ctx.quadraticCurveTo(L.cx, L.cy, p[0], p[1]); ctx.stroke(); ctx.restore();
    ctx.fillStyle = color; ctx.beginPath(); ctx.arc(p[0], p[1], w + 2, 0, 7); ctx.fill();
  }
  function draw() {
    if (!G) layout();
    var ctx = G.ctx, W = G.w, H = G.h, L = G.L, nar = G.nar, s = secNow(st.t), on = st.mode === "on", off = st.mode === "off";
    ctx.clearRect(0, 0, W, H);
    var c = counts(s), col = on ? C.teal : C.red, clk = s < 0 ? "00:00" : clock(Math.min(s, DAY)), f = st.started ? featured(s) : null, h, i, half = Math.PI / NH;
    var t1 = off ? "Motif off" : on ? "Motif on" : "Check the answer", t2 = off ? "shared stores, a filter in every lookup" : on ? "each hotel has its own stores and key" : "shared stores, labels checked before sending";
    if (!nar) {
      text(ctx, t1 + ": " + t2, 20, 24, 17, col, 650, "left");
      text(ctx, clk + " · questions: " + M.int(c.n), W - 20, 24, 16, C.ink, 600, "right", C.mono);
    } else {
      text(ctx, t1, W / 2, 16, 16, col, 700); text(ctx, t2, W / 2, 38, 13.5, col, 600);
      text(ctx, clk + " · questions: " + M.int(c.n), W / 2, 60, 14, C.ink, 600, "center", C.mono);
    }
    /* the ring: one sector per hotel, a bar outward for its questions so far */
    var top = Math.max.apply(null, counts(DAY).per);
    for (h = 0; h < NH; h++) {
      var a = ang(h), a0 = a - half + 0.012, a1 = a + half - 0.012, len = c.per[h] / top * 26;
      ctx.strokeStyle = on ? C.teal : C.gray; ctx.lineWidth = 9; ctx.beginPath(); ctx.arc(L.cx, L.cy, L.r, a0, a1); ctx.stroke();
      if (len > 0.5) { ctx.strokeStyle = C.gray; ctx.globalAlpha = 0.45; ctx.lineWidth = len; ctx.beginPath(); ctx.arc(L.cx, L.cy, L.r + 6 + len / 2, a0, a1); ctx.stroke(); ctx.globalAlpha = 1; }
      var lp0 = pt(L, h, L.r + 42), hot = f && (f.h === h || f.from === h);
      if (hot || !nar || h % 2 === 0) text(ctx, "" + (h + 1), lp0[0], lp0[1], hot ? 15 : 12.5, hot ? (f.res === "leak" ? C.red : C.teal) : C.ink2, hot ? 700 : 500, "center", C.mono);
      if (on) { var e = a - half; ctx.strokeStyle = C.teal; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(L.cx + Math.cos(e) * L.r * 0.46, L.cy + Math.sin(e) * L.r * 0.46); ctx.lineTo(L.cx + Math.cos(e) * (L.r + 4), L.cy + Math.sin(e) * (L.r + 4)); ctx.stroke(); }
    }
    for (i = 0; i < T.length && T[i].t <= s; i++) {
      var q = T[i];
      if (q.res === "leak" && !q.again && q !== f) chord(ctx, L, q.h, q.from, C.red, 1.8);
      else if (q.res === "block" && q !== f) chord(ctx, L, q.h, q.from, C.teal, 1.6, [5, 4]);
      else if (q.res === "stop") { var z = pt(L, q.h, L.r * 0.74); ctx.fillStyle = q === f ? C.teal : C.tealSoft; ctx.strokeStyle = C.teal; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.arc(z[0], z[1], q === f ? 8 : 5.5, 0, 7); ctx.fill(); ctx.stroke(); }
    }
    if (f && f.res === "leak") chord(ctx, L, f.h, f.from, C.red, 4);
    if (f && f.res === "block") chord(ctx, L, f.h, f.from, C.teal, 3, [7, 5]);
    if (on || !c.leak && !c.block) { text(ctx, on ? "72 stores," : "3 shared", L.cx, L.cy - 10, nar ? 14 : 15, on ? C.teal : C.ink2, 650); text(ctx, on ? "3 per hotel" : "stores", L.cx, L.cy + 11, nar ? 14 : 15, on ? C.teal : C.ink2, 650); }
    /* the latest slip, up close */
    var px = L.px, py = L.py, pw = L.pw, ph = L.ph, ix = px + 18, iw = pw - 36, fs = nar ? 14.5 : 15.5;
    ctx.fillStyle = C.sheet; M.roundRect(ctx, px, py, pw, ph, 12); ctx.fill(); ctx.strokeStyle = C.rule2; ctx.lineWidth = 1.2; ctx.stroke();
    if (!f) {
      (st.started ? (st.done ? ["Nothing went wrong all day.", "No lookup forgot its hotel."] : ["Nothing has gone wrong yet.", "Every lookup named its hotel."]) : ["Press Play to run the day:", "7,000 questions from 24 hotels,", "and a few lookups that forget to say", "which hotel is asking"]).forEach(function (m, k) { text(ctx, m, px + pw / 2, py + ph / 2 - 34 + k * 24, 15, C.ink, 600); });
    } else {
      var y = py + 28, bad = f.res === "leak", tag = bad ? (f.again ? (nar ? "Again" : "Leaked again") : "Leaked") : f.res === "block" ? "Held back" : "Stopped";
      text(ctx, clock(f.t) + " · " + name(f.h) + " asks", ix, y, 16, C.ink, 650, "left");
      ctx.font = "700 14px " + C.sans; var tw = ctx.measureText(tag).width + 20;
      ctx.fillStyle = bad ? C.redSoft : C.tealSoft; M.roundRect(ctx, ix + iw - tw, y - 13, tw, 26, 8); ctx.fill(); text(ctx, tag, ix + iw - tw / 2, y + 1, 14, bad ? C.red : C.teal, 700);
      y += 38;
      wrap(ctx, f.topic >= 0 ? "\u201C" + ASK[f.topic] + "\u201D" : "A question only this hotel asks", iw, 17, 600).forEach(function (ln) { text(ctx, ln, ix, y, 17, C.ink, 600, "left"); y += 24; });
      y += 14;
      var bw = (iw - 16) / 3;
      [2, 1, 0].forEach(function (k, n) {
        var x = ix + n * (bw + 8), me = f.at === k;
        ctx.fillStyle = me ? (bad ? C.redSoft : C.tealSoft) : C.sheet2; M.roundRect(ctx, x, y, bw, 44, 8); ctx.fill();
        ctx.strokeStyle = me ? (bad ? C.red : C.teal) : C.rule2; ctx.lineWidth = me ? 2.2 : 1; ctx.stroke();
        text(ctx, k === 0 ? "Index" : k === 1 ? "Memory" : nar ? "Saved" : "Saved answers", x + bw / 2, y + 23, nar ? 13.5 : 14, me ? (bad ? C.red : C.teal) : C.ink2, me ? 700 : 500);
      });
      y += 72;
      wrap(ctx, say(f), iw, fs, 550).forEach(function (ln) { text(ctx, ln, ix, y, fs, C.ink, 550, "left"); y += 23; });
    }
    /* key */
    var gx = nar ? 12 : 20, gy = nar ? L.py + L.ph + 24 : H - 44, x1 = W - (nar ? 12 : 20);
    var items = [["bar", "questions so far"]];
    if (!on) items.push(["leak", nar ? "leaked (the dot asked)" : "another hotel's data in the answer (the dot asked)"]);
    if (st.mode === "check") items.push(["block", "held back by the check"]);
    if (on) items.push(["wall", "wall"], ["stop", "stopped: no hotel named"]);
    items.forEach(function (it) {
      ctx.font = "500 13px " + C.sans; var w2 = ctx.measureText(it[1]).width;
      if (gx + 26 + w2 > x1) { gx = nar ? 12 : 20; gy += 22; }
      if (it[0] === "bar") { ctx.fillStyle = C.gray; ctx.globalAlpha = 0.45; ctx.fillRect(gx, gy - 6, 18, 12); ctx.globalAlpha = 1; }
      else if (it[0] === "stop") { ctx.fillStyle = C.tealSoft; ctx.strokeStyle = C.teal; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.arc(gx + 9, gy, 5.5, 0, 7); ctx.fill(); ctx.stroke(); }
      else { ctx.save(); ctx.strokeStyle = it[0] === "leak" ? C.red : C.teal; ctx.lineWidth = 3; if (it[0] === "block") ctx.setLineDash([5, 4]); ctx.beginPath(); ctx.moveTo(gx, gy); ctx.lineTo(gx + 18, gy); ctx.stroke(); ctx.restore(); }
      text(ctx, it[1], gx + 25, gy, 13, C.ink2, 500, "left"); gx += 25 + w2 + 18;
    });
    if (!nar) text(ctx, "Every number is illustrative", 20, H - 18, 13, C.faint, 500, "left");
    cnt.n.textContent = M.int(c.n); cnt.slip.textContent = M.int(c.slip); cnt.leak.textContent = M.int(c.leak); cnt.block.textContent = M.int(c.block); cnt.stop.textContent = M.int(c.stop); cnt.wake.textContent = M.int(c.wake);
    panels(s, c);
  }

  /* ---------- panels ---------- */
  var logBody = document.querySelector("#tw-log tbody"), story = document.getElementById("tw-story"), lastKey = "";
  function panels(s, c) {
    var key = st.mode + "|" + st.rate + "|" + (c.leak + c.block + c.stop) + "|" + (st.started ? 1 : 0) + "|" + st.done;
    if (key === lastKey) return; lastKey = key;
    var rows = T.filter(function (q) { return q.t <= s && q.res !== "ok"; }).slice(-7).reverse().map(function (q) {
      var what = q.res === "stop" ? "stopped, nothing to open" : q.res === "block" ? "held back, " + name(q.from) + "'s label" : q.again ? "saved leak served again, " + name(q.from) : "used " + name(q.from) + "'s data";
      return "<tr class='" + (q.res === "leak" ? "bad" : "ref") + "'><td class=mono>" + clock(q.t) + "</td><td class=n>" + (q.h + 1) + "</td><td>" + STORE[q.at] + "</td><td>" + what + "</td></tr>";
    }).join("");
    logBody.innerHTML = rows || '<tr class="empty"><td colspan="4">Nothing yet.</td></tr>';
    var so;
    if (!st.done) so = '<p class="note">A lookup that forgets the hotel doesn\'t fail. It works, quickly, on too much data. Run the day to the end to count what that did.</p>';
    else if (!c.slip) so = '<div class="title">No lookup forgot, so nothing leaked</div><div class="verdict ' + (st.mode === "on" ? "good" : "flag") + '">' + (st.mode === "on" ? "With no mistakes, the wall only costs you. " + plur(c.wake, "question", "questions") + " waited while a sleeping store woke up." : "A filter in every lookup is enough on a day when nobody forgets one. The question is how many such days you'll have.") + "</div>";
    else if (st.mode === "off") so = '<div class="title">' + plur(c.leak, "answer", "answers") + ' with another hotel\'s data</div><div class="verdict bad">' + plur(c.slip, "lookup", "lookups") + " out of " + M.int(c.n) + " questions didn't say which hotel. " + (c.again ? (c.again === 1 ? "1 answer was a saved leak, served again to someone" : M.int(c.again) + " answers were saved leaks, served again to people") + " whose own lookup was fine. " : "") + "Data from " + plur(c.src, "hotel", "hotels") + " ended up somewhere else, and no error was logged.</div>";
    else if (st.mode === "check") so = '<div class="title">' + plur(c.leak, "answer", "answers") + ' still got through</div><div class="verdict bad">The check held back ' + plur(c.block, "answer", "answers") + ", because passages from the index carry a hotel label. Notes in memory and saved answers don't. " + (c.leak ? "That's where the rest came from." : "None of them went wrong on this day.") + "</div>";
    else so = '<div class="title">No answer had another hotel\'s data</div><div class="verdict good">The same code forgot the hotel ' + (c.slip === 1 ? "once" : M.int(c.slip) + " times") + ". Each time there was nothing to open, so it stopped with an error, which someone can find and fix. The price: 72 stores instead of 3, and " + plur(c.wake, "question", "questions") + " that waited for a sleeping store.</div>";
    story.innerHTML = so;
  }

  /* ---------- loop ---------- */
  var lp = M.loop(function (dt) { st.t += dt; if (st.t >= st.end) { st.t = st.end; finish(); draw(); return false; } draw(); });
  function setPlay(x) { playBtn.textContent = x; }
  var runs = [], runsBody = document.querySelector("#tw-runs tbody"), NAMES = { off: "off", check: "check", on: "on" };
  function finish() {
    if (st.done) return; st.done = true; lastKey = ""; setPlay("Replay");
    runs.unshift({ mode: st.mode, rate: st.rate, c: counts(DAY) }); runs = runs.slice(0, 8);
    runsBody.innerHTML = runs.map(function (r) {
      return "<tr><td><span class='" + (r.mode === "on" ? "good" : "bad") + "'>" + NAMES[r.mode] + "</span></td><td class=n>" + r.rate + "</td><td class='n hide-sm'>" + M.int(r.c.slip) + "</td><td class=n>" + M.int(r.c.leak) + "</td><td class='n hide-sm'>" + M.int(r.c.block) + "</td><td class=n>" + M.int(r.c.stop) + "</td><td class='n hide-sm'>" + M.int(r.c.wake) + "</td></tr>";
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
  M.bindRange(el("[data-ctl=rate]"), el("[data-out=rate]"), function (v) { el("[data-ctl=rate]").setAttribute("aria-valuetext", v + " in 1,000"); return v + " in 1,000"; }, function (v) { st.rate = v; reset(false); });
  window.addEventListener("resize", function () { var w = canvas.parentNode.clientWidth; if (G && Math.abs(w - G.w) > 2) { layout(); draw(); } });
  window.addEventListener("motifs:theme", function () { C = M.colors(); lastKey = ""; draw(); });

  compute(); layout();
  if (M.reduced) { st.t = st.end; st.started = true; finish(); setPlay("Run again"); }
  draw();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { draw(); });
  window.__tw = {
    st: st,
    seek: function (t) { lp.pause(); st.started = true; st.t = Math.min(t, st.end); if (st.t >= st.end) finish(); lastKey = ""; draw(); },
    set: function (sel, v) { var e = el(sel); if (e.tagName === "INPUT") { e.value = v; e.dispatchEvent(new Event("input")); } else el(sel + ' [data-v="' + v + '"]').click(); },
    stats: function () { var c = counts(DAY); delete c.per; c.mode = st.mode; c.rate = st.rate; return c; }
  };
})();
