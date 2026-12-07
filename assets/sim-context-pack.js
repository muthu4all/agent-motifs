/* M12 · Context Pack · simulation
   A product team over six working weeks. Every person works with their own AI assistant, which writes reports,
   customer emails, proposals and specs. Six pieces of shared context keep changing: what "active customer" means,
   the launch date, the discount ceiling, the pilot regions, who owns pricing, and what data may be shared.
   Motif off: each person keeps private notes. They hear about a change after a while, or never, until their own
   output on the old version is found and has to be redone. Motif on: one versioned pack. A change goes through a
   short review, then every assistant loads the new version; outputs carry the version they used, and outputs made
   during the review on the old version are flagged for a quick re-check. Someone who skips the pack works from
   memory again. Seeded; every number is illustrative. */
(function () {
  "use strict";
  var M = window.Motifs, root = document.getElementById("sim-cp");
  if (!M || !root) return;

  var SEED = 1212, DAYS = 30, MAXN = 10, MAXCH = 48, SPAN = 20, HOLD = 1.2, PER_DAY = 2;
  var REWORK = 2.5, RECHECK = 0.4, FIND_P = 0.8;
  var PEOPLE = [["Ana", "Lisbon", "product"], ["Kofi", "Accra", "sales"], ["Mei", "Singapore", "finance"], ["Lukas", "Berlin", "data"], ["Sofia", "São Paulo", "support"], ["Jordan", "Toronto", "marketing"],
    ["Aisha", "Nairobi", "sales"], ["Ravi", "Chennai", "engineering"], ["Emma", "Sydney", "legal"], ["Diego", "Mexico City", "partners"]];
  var ITEMS = [
    { id: "active", name: "Active customer", ns: "Active cust.", kind: "glossary", vals: ["bought in the last 90 days", "bought in the last 60 days", "60 days, trials excluded", "paid an invoice in 60 days", "60 days, partners excluded"] },
    { id: "launch", name: "Launch date", kind: "decision", vals: ["10 March", "24 March", "7 April", "14 April", "28 April", "5 May"] },
    { id: "disc", name: "Discount ceiling", ns: "Discount cap", kind: "constraint", vals: ["15%", "12%", "10%", "12% with approval", "10% for new logos"] },
    { id: "pilot", name: "Pilot regions", kind: "current state", vals: ["UK, Germany", "UK, Germany, Canada", "UK, Canada", "UK, Canada, Singapore", "UK, Singapore"] },
    { id: "owner", name: "Pricing owner", kind: "owner", vals: ["head of sales", "finance", "product", "finance and sales", "finance"] },
    { id: "data", name: "Data we may share", ns: "Data rules", kind: "constraint", vals: ["no customer names", "no names, no emails", "anonymized only", "anonymized, EU data stays in the EU", "aggregates only"] }
  ];
  var KINDS = [
    { name: "weekly report", uses: ["active"] }, { name: "customer email", uses: ["launch", "disc"] }, { name: "pricing proposal", uses: ["disc", "owner"] },
    { name: "spec section", uses: ["pilot", "data"] }, { name: "forecast", uses: ["active", "pilot"] }, { name: "support reply", uses: ["launch", "data"] },
    { name: "partner brief", uses: ["owner", "pilot"] }
  ];
  var IX = {}; ITEMS.forEach(function (it, i) { it.i = i; IX[it.id] = it; });

  /* ---------- fixed by the seed ---------- */
  var CAND = (function () {
    var r = M.rng(SEED), out = [];
    for (var k = 0; k < MAXCH; k++) {
      var c = { t: 0.6 + r() * (DAYS - 1.2), item: r.int(0, ITEMS.length - 1), u: r(), rv: 0.25 + r() * 0.9, d: [] };
      for (var p = 0; p < MAXN; p++) c.d.push(r() < 0.22 ? Infinity : -Math.log(1 - r()) * 3);
      out.push(c);
    }
    return out.sort(function (a, b) { return a.t - b.t; });
  })();
  var OUTS = (function () {
    var all = [];
    for (var p = 0; p < MAXN; p++) {
      var r = M.rng(SEED + 31 * (p + 1)), t = 0;
      while (true) {
        t += -Math.log(1 - r()) / PER_DAY;
        if (t >= DAYS) break;
        all.push({ p: p, t: t, kind: KINDS[r.int(0, KINDS.length - 1)], uSkip: r(), uFind: r(), fd: 0.5 + r() * 4, jit: r() * 2 - 1 });
      }
    }
    return all.sort(function (a, b) { return a.t - b.t; });
  })();

  var st = { mode: "off", N: 6, rate: 3, skip: 0.05, t: 0, done: false, started: false };
  var el = function (s) { return root.querySelector(s); };
  var canvas = el("canvas"), G = null, C = M.colors();
  var cnt = { out: el("[data-c=out]"), bad: el("[data-c=bad]"), flag: el("[data-c=flag]"), hrs: el("[data-c=hrs]"), sync: el("[data-c=sync]"), ver: el("[data-c=ver]") };
  var playBtn = el("[data-act=play]");

  /* ---------- the six weeks, computed up front ---------- */
  var CH = [], OUT = [], DISC = [];
  function knows(p, c, t) {
    if (c.t > t) return true;
    if (c.t + c.d[p] <= t) return true;
    var D = DISC[p];
    for (var i = 0; i < D.length; i++) if (D[i] <= t && D[i] >= c.t) return true;
    return false;
  }
  function behind(p, item, t) { for (var i = 0; i < CH.length; i++) { var c = CH[i]; if (c.t > t) break; if (c.item === item && !knows(p, c, t)) return c; } return null; }
  function trueVer(item, t) { var v = 0; CH.forEach(function (c) { if (c.item === item && c.t <= t) v++; }); return v; }
  function packVer(item, t) { var v = 0; CH.forEach(function (c) { if (c.item === item && c.m <= t) v++; }); return v; }
  function packTotal(t) { var v = 1; CH.forEach(function (c) { if (c.m <= t) v++; }); return v; }
  function compute() {
    var on = st.mode === "on";
    CH = CAND.filter(function (c) { return c.u < st.rate / 8; }).map(function (c, k) { return { k: k, t: c.t, item: c.item, d: c.d, m: c.t + c.rv, rv: c.rv }; });
    var vc = ITEMS.map(function () { return 0; });
    CH.forEach(function (c) { vc[c.item]++; c.v = vc[c.item]; });
    DISC = []; for (var p = 0; p < MAXN; p++) DISC.push([]);
    OUT = OUTS.filter(function (o) { return o.p < st.N; }).map(function (o) { return { o: o, p: o.p, t: o.t, kind: o.kind }; });
    OUT.forEach(function (x) {
      x.skip = on && x.o.uSkip < st.skip;
      x.res = "ok"; x.item = null;
      if (!on || x.skip) {
        for (var j = 0; j < x.kind.uses.length && !x.item; j++) { var b = behind(x.p, IX[x.kind.uses[j]].i, x.t); if (b) { x.item = b; } }
        if (x.item) {
          if (x.o.uFind < FIND_P) { x.res = "rework"; x.found = x.t + x.o.fd; DISC[x.p].push(x.found); DISC[x.p].sort(function (a, b) { return a - b; }); }
          else x.res = "silent";
        }
      } else {
        x.stamp = packTotal(x.t);
        for (var k = 0; k < x.kind.uses.length && !x.item; k++) {
          var it = IX[x.kind.uses[k]].i;
          if (packVer(it, x.t) < trueVer(it, x.t)) {
            for (var q = 0; q < CH.length; q++) { var c = CH[q]; if (c.item === it && c.t <= x.t && c.m > x.t) { x.item = c; break; } }
          }
        }
        if (x.item) { x.res = "flag"; x.found = x.item.m; }
      }
    });
    st.end = SPAN + HOLD;
  }
  function day(t) { return Math.max(0, Math.min(DAYS, t / SPAN * DAYS)); }
  function counts(d) {
    var c = { out: 0, bad: 0, flag: 0, hrs: 0, silent: 0, skip: 0, per: [] };
    for (var p = 0; p < st.N; p++) c.per.push({ out: 0, bad: 0, flag: 0 });
    OUT.forEach(function (x) {
      if (x.t > d) return;
      c.out++; c.per[x.p].out++;
      if (x.skip) c.skip++;
      if (x.res === "rework" || x.res === "silent") { c.bad++; c.per[x.p].bad++; if (x.res === "silent") c.silent++; }
      if (x.res === "rework" && x.found <= d) c.hrs += REWORK;
      if (x.res === "flag") { if (x.found <= d) { c.flag++; c.per[x.p].flag++; c.hrs += RECHECK; } }
    });
    c.sync = 0;
    for (var q = 0; q < st.N; q++) if (inSync(q, d)) c.sync++;
    return c;
  }
  function inSync(p, d) {
    if (st.mode === "on") return true;
    for (var i = 0; i < ITEMS.length; i++) if (behind(p, i, d)) return false;
    return true;
  }
  function currentCount(p, d) { var n = 0; for (var i = 0; i < ITEMS.length; i++) if (!behind(p, i, d)) n++; return n; }
  var WD = ["Mon", "Tue", "Wed", "Thu", "Fri"];
  function when(d) { var k = Math.min(DAYS - 1, Math.floor(d)); return "Week " + (Math.floor(k / 5) + 1) + ", " + WD[k % 5]; }
  function whenShort(d) { var k = Math.min(DAYS - 1, Math.floor(d)); return "W" + (Math.floor(k / 5) + 1) + " " + WD[k % 5]; }
  function val(item, v) { var a = ITEMS[item].vals; return a[v % a.length]; }

  /* ---------- layout & drawing ---------- */
  function layout() {
    var w = canvas.parentNode.clientWidth, nar = w < 760;
    G = M.fit(canvas, nar ? 810 : 520);
    var W = G.w, L = {};
    if (!nar) { L.cx = W / 2; L.cy = 262; L.cw = 330; L.ch = 226; L.rx = Math.min(W / 2 - 230, 400); L.ry = 180; L.r = 26; L.strip = 488; }
    else { L.cx = W / 2; L.cy = 412; L.cw = Math.min(212, W - 120); L.ch = 214; L.rx = W / 2 - 32; L.ry = 292; L.r = 19; L.strip = 772; }
    G.L = L; G.nar = nar;
  }
  function nodePos(p) {
    var L = G.L, a = -Math.PI / 2 + p * 2 * Math.PI / st.N;
    return [L.cx + Math.cos(a) * L.rx, L.cy + Math.sin(a) * L.ry, a];
  }
  function text(ctx, s, x, y, size, color, weight, align, font) { ctx.font = (weight || 600) + " " + size + "px " + (font || C.sans); ctx.fillStyle = color; ctx.textAlign = align || "center"; ctx.textBaseline = "middle"; ctx.fillText(s, x, y); }
  function fitText(ctx, s, maxW, size, weight, font) { ctx.font = (weight || 600) + " " + size + "px " + (font || C.sans); if (ctx.measureText(s).width <= maxW) return s; while (s.length > 4 && ctx.measureText(s + "…").width > maxW) s = s.slice(0, -1); return s + "…"; }
  function edgePoint(x, y) {
    // where the line from the card center to (x, y) leaves the card
    var L = G.L, dx = x - L.cx, dy = y - L.cy, sx = (L.cw / 2 + 6) / Math.abs(dx || 1e-6), sy = (L.ch / 2 + 6) / Math.abs(dy || 1e-6), s = Math.min(sx, sy);
    return [L.cx + dx * s, L.cy + dy * s];
  }
  function draw() {
    if (!G) layout();
    var ctx = G.ctx, W = G.w, H = G.h, L = G.L, nar = G.nar, on = st.mode === "on", d = st.started ? day(st.t) : 0;
    ctx.clearRect(0, 0, W, H);
    var c = counts(st.started ? d : -1);
    var t1 = on ? "Motif on" : "Motif off", t2 = on ? "one versioned pack, loaded by every assistant" : "everyone keeps their own notes";
    if (!nar) {
      text(ctx, t1 + ": " + t2, 20, 26, 17, on ? C.teal : C.red, 650, "left");
      text(ctx, st.started ? when(d) : "Week 1, Mon", W - 20, 26, 16, C.ink, 600, "right", C.mono);
    } else {
      text(ctx, t1, W / 2, 16, 16, on ? C.teal : C.red, 700);
      text(ctx, on ? "one versioned pack" : "everyone keeps their own notes", W / 2, 38, 14.5, on ? C.teal : C.red, 600);
      if (st.started) text(ctx, when(d), W / 2, 60, 14.5, C.ink, 600, "center", C.mono);
    }
    // threads
    for (var p = 0; p < st.N; p++) {
      var np = nodePos(p), e = edgePoint(np[0], np[1]), sync = inSync(p, d);
      var recentSkip = on && st.started && OUT.some(function (x) { return x.p === p && x.skip && x.t <= d && x.t > d - 0.6; });
      ctx.save();
      ctx.lineWidth = on ? 3 : 2.5;
      ctx.strokeStyle = recentSkip ? C.red : (on ? C.teal : (sync ? C.rule2 : C.red));
      if (!on || recentSkip) ctx.setLineDash([7, 6]);
      var sx = np[0] - Math.cos(np[2]) * (L.r + 4), sy = np[1] - Math.sin(np[2]) * (L.r + 4);
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(e[0], e[1]); ctx.stroke(); ctx.restore();
    }
    // the center card
    var x0 = L.cx - L.cw / 2, y0 = L.cy - L.ch / 2;
    ctx.fillStyle = on ? C.tealSoft : C.sheet2; M.roundRect(ctx, x0, y0, L.cw, L.ch, 14); ctx.fill();
    ctx.lineWidth = on ? 2.5 : 1.5; ctx.strokeStyle = on ? C.teal : C.rule2; if (!on) ctx.setLineDash([6, 5]); ctx.stroke(); ctx.setLineDash([]);
    text(ctx, on ? "Context pack v" + packTotal(d) : "Decisions, as made", L.cx, y0 + 22, nar ? 16 : 17, on ? C.teal : C.ink, 700);
    var sub = on ? (nar ? "loaded by every assistant" : "every assistant loads this version") : (nar ? "in meetings and chats" : "in meetings, chats and inboxes");
    text(ctx, fitText(ctx, sub, L.cw - 16, nar ? 12.5 : 13.5, 500), L.cx, y0 + (nar ? 42 : 44), nar ? 12.5 : 13.5, C.ink2, 500);
    var rowH = nar ? 25 : 26, ry0 = y0 + (nar ? 66 : 70);
    ITEMS.forEach(function (it, i) {
      var ry = ry0 + i * rowH, tv = trueVer(i, d), pv = packVer(i, d), know = 0;
      for (var q = 0; q < st.N; q++) if (!behind(q, i, d)) know++;
      text(ctx, fitText(ctx, (nar && it.ns) || it.name, nar ? L.cw - 28 - 62 : L.cw * 0.52, nar ? 13 : 14.5, 600), x0 + 14, ry, nar ? 13 : 14.5, C.ink, 600, "left");
      var right, col;
      if (on) { right = tv > pv ? (nar ? "review" : "in review") : "v" + (pv + 1); col = tv > pv ? C.amberInk : C.teal; }
      else { right = know === st.N ? (nar ? "all" : "everyone knows") : (nar ? know + "/" + st.N : know + " of " + st.N + " know"); col = know === st.N ? C.ink2 : C.red; }
      text(ctx, right, x0 + L.cw - 14, ry, nar ? 13 : 14, col, 650, "right", C.mono);
    });
    // people and their assistants
    for (var p2 = 0; p2 < st.N; p2++) {
      var np2 = nodePos(p2), px = np2[0], py = np2[1], ang = np2[2], sync2 = inSync(p2, d);
      // outputs flying outward
      OUT.forEach(function (x) {
        if (x.p !== p2 || x.t > d || x.t < d - 0.5 || !st.started) return;
        // fly away from the label: left for top and bottom nodes; up or down beside a side label; inward on phones
        var cs0 = Math.cos(ang), base = Math.abs(cs0) < 0.3 ? Math.PI : (nar ? (cs0 > 0 ? Math.PI : 0) : (x.o.jit > 0 ? Math.PI / 2 : -Math.PI / 2));
        var f = (d - x.t) / 0.5, dist = L.r + 6 + f * (nar ? 26 : 40), a2 = base + x.o.jit * 0.35;
        var ox = px + Math.cos(a2) * dist, oy = py + Math.sin(a2) * dist;
        ctx.globalAlpha = 1 - f * 0.7;
        var colx = x.res === "ok" ? C.ink2 : (x.res === "flag" ? C.teal : C.red);
        ctx.beginPath(); ctx.arc(ox, oy, x.res === "ok" ? 3.4 : 5, 0, Math.PI * 2);
        if (x.res === "flag") { ctx.lineWidth = 2.5; ctx.strokeStyle = colx; ctx.stroke(); } else { ctx.fillStyle = colx; ctx.fill(); }
        ctx.globalAlpha = 1;
      });
      ctx.beginPath(); ctx.arc(px, py, L.r, 0, Math.PI * 2); ctx.fillStyle = C.amberSoft; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = (!on && !sync2) ? C.red : C.amber; ctx.stroke();
      text(ctx, PEOPLE[p2][0].charAt(0), px, py + 1, nar ? 15 : 18, C.amberInk, 700);
      var cs = Math.cos(ang), sn = Math.sin(ang), lx, ly, al;
      if (Math.abs(cs) < 0.3) { lx = px + L.r + 10; ly = py - 9; al = "left"; }
      else if (!nar) { lx = cs > 0 ? px + L.r + 10 : px - L.r - 10; ly = py - 9; al = cs > 0 ? "left" : "right"; }
      else { lx = cs > 0 ? px + L.r : px - L.r; al = cs > 0 ? "right" : "left"; ly = sn < 0 ? py - L.r - 30 : py + L.r + 14; }
      var tag = on ? (nar ? "v" : "pack v") + packTotal(d) : currentCount(p2, d) + (nar ? "/6 current" : " of 6 current");
      text(ctx, PEOPLE[p2][0] + (nar ? "" : " · " + PEOPLE[p2][1]), lx, ly, nar ? 13.5 : 14.5, C.ink, 650, al);
      text(ctx, tag, lx, ly + (nar ? 16 : 19), nar ? 12.5 : 13.5, on ? C.teal : (sync2 ? C.ink2 : C.red), 600, al, C.mono);
    }
    // the six weeks
    var sx0 = nar ? 14 : 20, sx1 = W - (nar ? 14 : 20), sy = L.strip;
    var X = function (t) { return sx0 + (sx1 - sx0) * t / DAYS; };
    ctx.strokeStyle = C.rule2; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(sx0, sy); ctx.lineTo(sx1, sy); ctx.stroke();
    for (var wk = 0; wk <= 6; wk++) { ctx.fillStyle = C.rule2; ctx.fillRect(X(wk * 5) - 1, sy - 5, 2, 10); if (wk < 6) text(ctx, nar ? "W" + (wk + 1) : "Week " + (wk + 1), X(wk * 5 + 2.5), sy + 16, 13, C.ink2, 500); }
    CH.forEach(function (ch) { var hx = X(ch.t); ctx.fillStyle = ch.t <= d && st.started ? C.amber : C.rule2; ctx.beginPath(); ctx.moveTo(hx, sy - 11); ctx.lineTo(hx + 5, sy - 6); ctx.lineTo(hx, sy - 1); ctx.lineTo(hx - 5, sy - 6); ctx.closePath(); ctx.fill(); });
    if (!nar) text(ctx, "◆ a decision or definition changes", sx1, sy - 20, 13, C.ink2, 500, "right");
    if (st.started) { ctx.fillStyle = C.ink; ctx.beginPath(); ctx.arc(X(d), sy, 6, 0, Math.PI * 2); ctx.fill(); }
    if (!st.started) {
      var bw = nar ? W - 40 : 470, bh = nar ? 46 : 40, by = nar ? 78 : 436, bx = nar ? W / 2 : 20 + bw / 2;
      ctx.fillStyle = C.sheet; ctx.globalAlpha = 0.95; M.roundRect(ctx, bx - bw / 2, by - bh / 2, bw, bh, 10); ctx.fill(); ctx.globalAlpha = 1; ctx.strokeStyle = C.rule2; ctx.lineWidth = 1; ctx.stroke();
      if (nar) { text(ctx, "Press Play to run six weeks:", bx, by - 10, 14.5, C.ink, 600); text(ctx, st.N + " people, " + st.N + " assistants", bx, by + 11, 14.5, C.ink, 600); }
      else text(ctx, "Press Play to run six weeks: " + st.N + " people, " + st.N + " assistants", bx, by, 16, C.ink, 600);
    }
    cnt.out.textContent = M.int(c.out); cnt.bad.textContent = M.int(c.bad); cnt.flag.textContent = M.int(c.flag);
    cnt.hrs.textContent = c.hrs.toFixed(1) + " h"; cnt.sync.textContent = c.sync + "/" + st.N; cnt.ver.textContent = on ? "v" + packTotal(d) : "none";
    panels(d, c);
  }

  /* ---------- panels ---------- */
  var logBody = document.querySelector("#cp-log tbody"), teamBody = document.querySelector("#cp-team tbody"), story = document.getElementById("cp-story"), lastKey = "";
  function resText(x) {
    if (x.res === "ok") return st.mode === "on" ? "Fine, stamped pack v" + x.stamp : "Fine";
    var what = ITEMS[x.item.item].name.toLowerCase(), old = val(x.item.item, x.item.v - 1);
    if (x.res === "flag") return "Flagged: stamped v" + x.stamp + ", made while " + what + " was in review";
    return (x.skip ? "Skipped the pack: " : "") + "used the old " + what + " (" + old + ")" + (x.res === "rework" ? ", redone" : ", nobody noticed");
  }
  function panels(d, c) {
    var key = st.mode + "|" + Math.floor(d * 8) + "|" + (st.started ? 1 : 0);
    if (key === lastKey) return; lastKey = key;
    var rows = (st.started ? OUT.filter(function (x) { return x.t <= d; }) : []).slice(-7).reverse().map(function (x) {
      var cls = x.res === "ok" ? "ok" : (x.res === "flag" ? "ref" : "bad");
      return "<tr class='" + cls + "'><td class=k>" + whenShort(x.t) + "</td><td>" + PEOPLE[x.p][0] + "</td><td class=hide-sm>" + x.kind.name + "</td><td>" + resText(x) + "</td></tr>";
    });
    logBody.innerHTML = rows.length ? rows.join("") : '<tr class="empty"><td colspan="4" class="note">' + (st.started ? "The first outputs are coming in." : "The log fills as the weeks run.") + "</td></tr>";
    var on = st.mode === "on";
    var tr = [];
    for (var p = 0; p < st.N; p++) {
      var ok = inSync(p, d), pc = c.per[p];
      tr.push("<tr class='" + (ok ? "ok" : "bad") + "'><td>" + PEOPLE[p][0] + ", " + PEOPLE[p][2] + "</td><td class=hide-sm>" + PEOPLE[p][1] + "</td><td>" + (on ? "pack v" + packTotal(d) : currentCount(p, d) + " of 6 current") + "</td><td class=n>" + M.int(pc.out) + "</td><td class=n>" + M.int(pc.bad) + "</td></tr>");
    }
    teamBody.innerHTML = tr.join("");
    var last = null; CH.forEach(function (ch) { if (ch.t <= d) last = ch; });
    var so;
    if (!st.started || !last) so = '<p class="note">' + CH.length + " changes are coming over the six weeks: new definitions, moved dates, tighter limits, new owners. Every one of them is announced somewhere: a meeting, a chat thread, an email.</p>";
    else {
      var it = ITEMS[last.item], since = d - last.t, know = 0;
      for (var q = 0; q < st.N; q++) if (!behind(q, last.item, d)) know++;
      so = '<div class="title">' + when(last.t) + ": " + it.name.toLowerCase() + " changed to “" + val(last.item, last.v) + "”</div>";
      if (!on) so += '<div class="verdict ' + (know === st.N ? "good" : "bad") + '">' + (since < 1 ? "Announced in a meeting. " : (since < 2 ? "A day later, " : Math.floor(since) + " days later, ")) + know + " of " + st.N + " people have it in their notes. The others' assistants still say “" + val(last.item, last.v - 1) + "”.</div>";
      else {
        var during = OUT.filter(function (x) { return x.res === "flag" && x.item === last; }).length;
        so += '<div class="verdict ' + (d < last.m ? "flag" : "good") + '">' + (d < last.m ? "In review now. Once an owner approves it, every assistant loads the new version." : "Reviewed and merged after " + Math.max(1, Math.round(last.rv * 8)) + " working hours. Every assistant loaded pack v" + packTotal(last.m) + (during ? "; " + during + " output" + (during > 1 ? "s" : "") + " made during the review " + (during > 1 ? "were" : "was") + " flagged by " + (during > 1 ? "their" : "its") + " stamp." : ".")) + "</div>";
      }
    }
    story.innerHTML = so;
  }

  /* ---------- loop ---------- */
  var lp = M.loop(function (dt) { st.t += dt; if (st.t >= st.end) { st.t = st.end; finish(); draw(); return false; } draw(); });
  function setPlay(s) { playBtn.textContent = s; }
  var runs = [], runsBody = document.querySelector("#cp-runs tbody");
  function finish() {
    if (st.done) return; st.done = true; setPlay("Replay");
    var c = counts(DAYS);
    runs.unshift({ mode: st.mode, N: st.N, rate: st.rate, skip: st.skip, ch: CH.length, c: c }); runs = runs.slice(0, 6);
    runsBody.innerHTML = runs.map(function (r) {
      var md = r.mode === "off" ? '<span class="bad">off</span>' : '<span class="good">on</span>' + (r.skip ? " · " + Math.round(r.skip * 100) + "% skip" : "");
      return "<tr><td>" + md + "</td><td class=n>" + r.N + "</td><td class='n hide-sm'>" + r.ch + "</td><td class=n>" + M.int(r.c.out) + "</td><td class=n>" + M.int(r.c.bad) + "</td><td class='n hide-sm'>" + M.int(r.c.flag) + "</td><td class=n>" + r.c.hrs.toFixed(1) + " h</td></tr>";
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
  var skipIn = el("[data-ctl=skip]");
  function syncSkip() { skipIn.disabled = st.mode !== "on"; skipIn.closest(".ctl").classList.toggle("dim", st.mode !== "on"); }
  M.bindSeg(el("[data-ctl=mode]"), function (v) { st.mode = v; syncSkip(); reset(false); });
  M.bindRange(el("[data-ctl=n]"), el("[data-out=n]"), function (v) { return String(v); }, function (v) { st.N = v; reset(false); });
  M.bindRange(el("[data-ctl=rate]"), el("[data-out=rate]"), function (v) { return v + " a week"; }, function (v) { st.rate = v; reset(false); });
  M.bindRange(skipIn, el("[data-out=skip]"), function (v) { return v + "%"; }, function (v) { st.skip = v / 100; reset(false); });
  window.addEventListener("resize", function () { var w = canvas.parentNode.clientWidth; if (G && Math.abs(w - G.w) > 2) { layout(); draw(); } });
  window.addEventListener("motifs:theme", function () { C = M.colors(); lastKey = ""; draw(); });

  syncSkip(); compute(); layout();
  if (M.reduced) { st.t = st.end; st.started = true; finish(); setPlay("Run again"); }
  draw();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { draw(); });
  window.__cp = {
    st: st,
    seek: function (t) { lp.pause(); st.started = true; st.t = Math.min(t, st.end); if (st.t >= st.end) finish(); lastKey = ""; draw(); },
    set: function (sel, v) { var e = el(sel); if (e.tagName === "INPUT") { e.value = v; e.dispatchEvent(new Event("input")); } else el(sel + ' [data-v="' + v + '"]').click(); },
    stats: function () { var c = counts(DAYS); return { mode: st.mode, N: st.N, rate: st.rate, skip: st.skip, changes: CH.length, outputs: c.out, bad: c.bad, silent: c.silent, flagged: c.flag, hours: +c.hrs.toFixed(1), skipped: c.skip, packFinal: packTotal(DAYS) }; }
  };
})();
