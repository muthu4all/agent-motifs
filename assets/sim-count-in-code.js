/* M1 · Count in Code · simulation
   200 supplier invoices (viewer can change), seeded. Motif off: the model reads and computes; a small
   illustrative share of totals drift and nothing checks them. Motif on: the model only fills a schema,
   code computes, and mismatches against the printed total or the purchase order go to a person.
   Every number here is illustrative. */
(function () {
  "use strict";
  var M = window.Motifs, root = document.getElementById("sim-cic");
  if (!M || !root) return;

  var SEED = 20261207, MAX = 1000, ARITH = 0.02; // model arithmetic slip rate when it computes (illustrative)
  var RATES = [0, 500, 800, 1000, 2000];         // tax rates in basis points (illustrative)
  var SUPPLIERS = [
    ["Harbor Steel", "Rotterdam"], ["Kestrel Fasteners", "Toronto"], ["Halvard Packaging", "Oslo"],
    ["Marula Textiles", "Nairobi"], ["Ponte Ceramics", "São Paulo"], ["Lumen Optics", "Singapore"],
    ["Copperline Cable", "Austin"], ["Brightwater Foods", "Sydney"], ["Vela Logistics", "Lisbon"],
    ["Northgate Paper", "Manchester"], ["Sakura Components", "Osaka"], ["Atlas Valves", "Monterrey"]];
  var ITEMS = ["Steel bracket", "M8 bolts, box of 200", "Packing crate", "Copper cable, 50 m", "Safety gloves, pair",
    "Pallet wrap roll", "Valve assembly", "Label roll", "Hydraulic hose", "Paint, 20 L", "Bearing set", "Filter cartridge"];

  /* ---------- data ---------- */
  function sumLines(lines) { var s = 0; lines.forEach(function (l) { s += l.qty * l.price; }); return s; }
  function totals(lines, rate, early) {
    var sub = sumLines(lines), tax = Math.round(sub * rate / 10000), tot = sub + tax;
    var disc = early ? Math.round(tot * 200 / 10000) : 0;
    return { sub: sub, tax: tax, total: tot, disc: disc, pay: tot - disc };
  }
  function swapDigits(n) { // swap two adjacent different digits of an integer (cents)
    var s = String(n);
    for (var i = s.length - 3; i >= 0; i--) { if (s[i] !== s[i + 1]) return +(s.slice(0, i) + s[i + 1] + s[i] + s.slice(i + 2)); }
    return n + 1000;
  }

  var INV = (function gen() {
    var r = M.rng(SEED), out = [];
    for (var i = 0; i < MAX; i++) {
      var sup = r.pick(SUPPLIERS), n = r.int(2, 6), lines = [];
      for (var k = 0; k < n; k++) {
        var qty = r.chance(0.3) ? r.int(10, 240) : r.int(1, 24);
        var price = Math.round(r.logn(3, 900) * 100);
        if (r.chance(0.5)) price = Math.round(price / 50) * 50 || 250;
        lines.push({ item: ITEMS[(i * 7 + k * 5) % ITEMS.length], qty: qty, price: price });
      }
      var rate = r.pick(RATES.slice(1)), early = r.chance(0.55), printed = r.chance(0.9);
      var inv = { id: "INV-" + (20400 + i), sup: sup[0], city: sup[1], lines: lines, rate: rate, early: early, printed: printed,
        po: "PO-" + (71100 + i * 3), uExt: r(), extType: r.weighted([["qty", 30], ["price", 30], ["drop", 15], ["tax", 15], ["printed", 10]]),
        extLine: r.int(0, n - 1), uAr: r(), arType: r.weighted([["transpose", 45], ["dropline", 30], ["carry", 25]]), arSign: r.chance(0.5) ? 1 : -1 };
      inv.truth = totals(lines, rate, early);
      out.push(inv);
    }
    return out;
  })();

  function extract(inv, extRate) {
    var lines = inv.lines.map(function (l) { return { item: l.item, qty: l.qty, price: l.price }; });
    var e = { lines: lines, rate: inv.rate, printedTotal: inv.printed ? inv.truth.total : null, misread: null };
    if (inv.uExt >= extRate) return e;
    var L = lines[inv.extLine], t = inv.extType;
    if (t === "printed" && !inv.printed) t = "qty";
    if (t === "qty") { var q = L.qty >= 10 && String(L.qty)[0] !== String(L.qty)[1] ? +String(L.qty).split("").reverse().join("") : L.qty * 10; if (q === L.qty) q = L.qty * 10; e.misread = { field: "qty", line: inv.extLine, was: L.qty, read: q }; L.qty = q; }
    else if (t === "price") { var p = inv.extLine % 2 ? swapDigits(L.price) : Math.round(L.price / 10); if (p === L.price) p = L.price * 10; e.misread = { field: "price", line: inv.extLine, was: L.price, read: p }; L.price = p; }
    else if (t === "drop" && lines.length > 1) { e.misread = { field: "drop", line: inv.extLine, was: L }; lines.splice(inv.extLine, 1); }
    else if (t === "tax" || t === "drop") { var nr = inv.rate === 800 ? 300 : (inv.rate === 2000 ? 200 : (inv.rate === 1000 ? 100 : 800)); e.misread = { field: "tax", was: inv.rate, read: nr }; e.rate = nr; }
    else if (t === "printed") { var pt = swapDigits(inv.truth.total); e.misread = { field: "printed", was: inv.truth.total, read: pt }; e.printedTotal = pt; }
    return e;
  }

  function modelComputes(inv, ex) { // motif off: the model writes the numbers; a share of them drift
    var lines = ex.lines, slip = inv.uAr < ARITH ? inv.arType : null;
    var sub = sumLines(lines);
    if (slip === "dropline" && lines.length > 1) sub -= lines[lines.length - 1].qty * lines[lines.length - 1].price;
    var tax = Math.round(sub * ex.rate / 10000);
    if (slip === "carry") tax += inv.arSign * (tax > 20000 ? 10000 : 1000);
    var tot = sub + tax;
    if (slip === "transpose") tot = swapDigits(tot);
    var disc = inv.early ? Math.round(tot * 200 / 10000) : 0;
    return { sub: sub, tax: tax, total: tot, disc: disc, pay: tot - disc, slip: slip };
  }

  function outcome(inv, mode, extRate) {
    var ex = extract(inv, extRate), o = { inv: inv, ex: ex };
    if (mode === "off") {
      o.calc = modelComputes(inv, ex);
      o.paid = o.calc.pay; o.flagged = false;
    } else {
      o.calc = totals(ex.lines, ex.rate, inv.early);
      o.printedOK = ex.printedTotal === null ? null : (ex.printedTotal === o.calc.total);
      var poBad = [];
      if (ex.lines.length !== inv.lines.length) poBad.push("line count " + ex.lines.length + " vs " + inv.lines.length + " on the PO");
      else ex.lines.forEach(function (l, k) {
        if (l.qty !== inv.lines[k].qty) poBad.push("line " + (k + 1) + " quantity " + l.qty + " vs " + inv.lines[k].qty + " on the PO");
        if (l.price !== inv.lines[k].price) poBad.push("line " + (k + 1) + " unit price " + M.money(l.price) + " vs " + M.money(inv.lines[k].price) + " on the PO");
      });
      o.poBad = poBad;
      o.flagged = o.printedOK === false || poBad.length > 0;
      o.paid = o.flagged ? inv.truth.pay : o.calc.pay;
    }
    o.diff = o.paid - inv.truth.pay;
    o.wrong = o.diff !== 0;
    return o;
  }

  /* ---------- state ---------- */
  var st = { mode: "off", N: 200, ext: 0.02, t: 0, done: false, results: [], started: false };
  var el = function (s) { return root.querySelector(s); };
  var canvas = el("canvas"), G = null, C = M.colors();
  var cnt = { proc: el("[data-c=proc]"), wrong: el("[data-c=wrong]"), usd: el("[data-c=usd]"), person: el("[data-c=person]") };
  var playBtn = el("[data-act=play]"), resetBtn = el("[data-act=reset]");
  var SPAN = 14, TRAVEL = { off: 3.0, on: 4.6 };

  function compute() {
    st.results = [];
    for (var i = 0; i < st.N; i++) {
      var o = outcome(INV[i], st.mode, st.ext);
      o.t0 = i * SPAN / st.N; o.jit = ((M.hash(INV[i].id) % 13) - 6);
      st.results.push(o);
    }
    st.end = (st.N - 1) * SPAN / st.N + TRAVEL[st.mode] + 0.4;
  }

  /* ---------- layout ---------- */
  function layout() {
    var w = canvas.parentNode.clientWidth, narrow = w < 640;
    G = M.fit(canvas, narrow ? 600 : 390);
    var W = G.w, H = G.h, S = {};
    if (!narrow) {
      var y = 160;
      S.src = [W * 0.06, y]; S.model = [W * 0.24, y]; S.code = [W * 0.45, y]; S.check = [W * 0.66, y];
      S.pay = [W * 0.89, y]; S.person = [W * 0.66, 300];
      if (st.mode === "off") { y = 200; S.src = [W * 0.06, y]; S.model = [W * 0.3, y]; S.pay = [W * 0.89, y]; }
    } else {
      var x = W / 2;
      S.src = [x, 60]; S.model = [x, 156]; S.code = [x, 258]; S.check = [x, 344];
      S.pay = [W * 0.73, 486]; S.person = [W * 0.27, 486];
      if (st.mode === "off") { S.src = [W * 0.3, 60]; S.model = [W * 0.3, 190]; S.pay = [W * 0.3, 470]; }
    }
    G.S = S; G.narrow = narrow;
  }

  function nodeBox(ctx, x, y, w, h, fill, stroke, lw) { M.roundRect(ctx, x - w / 2, y - h / 2, w, h, 10); ctx.fillStyle = fill; ctx.fill(); ctx.lineWidth = lw || 2; ctx.strokeStyle = stroke; ctx.stroke(); }
  function text(ctx, s, x, y, size, color, weight, align, font) { ctx.font = (weight || 600) + " " + size + "px " + (font || C.sans); ctx.fillStyle = color; ctx.textAlign = align || "center"; ctx.textBaseline = "middle"; ctx.fillText(s, x, y); }

  function counts(upto) {
    var c = { proc: 0, wrong: 0, usd: 0, person: 0, paid: 0 };
    st.results.forEach(function (o) {
      if (o.t0 + TRAVEL[st.mode] > upto) return;
      c.proc++; if (o.flagged) c.person++; else c.paid++;
      if (o.wrong) { c.wrong++; c.usd += Math.abs(o.diff); }
    });
    return c;
  }

  function sizes(nar) {
    return nar ? { src: [62, 24], model: 40, code: [100, 25], check: [100, 25], pay: [75, 46], person: [75, 46] }
               : { src: [37, 43], model: 44, code: [75, 33], check: [75, 33], pay: [70, 52], person: [70, 42] };
  }
  function ext(Z, name, ux, uy) { var z = Z[name]; if (typeof z === "number") return z + 4; return Math.min(Math.abs(ux) > 1e-6 ? z[0] / Math.abs(ux) : 1e9, Math.abs(uy) > 1e-6 ? z[1] / Math.abs(uy) : 1e9) + 5; }

  function draw() {
    if (!G) layout();
    var ctx = G.ctx, W = G.w, H = G.h, S = G.S, on = st.mode === "on", nar = G.narrow, Z = sizes(nar);
    ctx.clearRect(0, 0, W, H);
    text(ctx, on ? "Motif on: the model reads, code counts" : (nar ? "Motif off: the model also computes" : "Motif off: the model reads and does the arithmetic"), nar ? W / 2 : 20, nar ? 16 : 30, nar ? 15 : 17, on ? C.teal : C.red, 650, nar ? "center" : "left");
    // edges
    function edge(a, b, col) { var dx = S[b][0] - S[a][0], dy = S[b][1] - S[a][1], d = Math.hypot(dx, dy), ux = dx / d, uy = dy / d, ra = ext(Z, a, ux, uy), rb = ext(Z, b, ux, uy) + 2; M.arrow(ctx, S[a][0] + ux * ra, S[a][1] + uy * ra, S[b][0] - ux * rb, S[b][1] - uy * rb, col, 2); }
    if (on) {
      edge("src", "model", C.ink2); edge("model", "code", C.amber); edge("code", "check", C.ink2); edge("check", "pay", C.teal); edge("check", "person", C.red);
      if (!nar) { text(ctx, "match", (S.check[0] + S.pay[0]) / 2 + 4, S.check[1] - 34, 14, C.teal, 650); text(ctx, "mismatch", S.check[0] + 12, (S.check[1] + S.person[1]) / 2, 14, C.red, 650, "left"); }
      else { text(ctx, "match", S.pay[0] + 10, 405, 14, C.teal, 650, "left"); text(ctx, "mismatch", S.person[0] - 10, 405, 14, C.red, 650, "right"); }
    } else { edge("src", "model", C.ink2); edge("model", "pay", C.amber); }
    // tokens (drawn under the nodes, so they pass behind them)
    var travel = TRAVEL[st.mode];
    st.results.forEach(function (o) {
      var f = (st.t - o.t0) / travel;
      if (f <= 0 || f >= 1) return;
      var pts = on ? [S.src, S.model, S.code, S.check, o.flagged ? S.person : S.pay] : [S.src, S.model, S.pay];
      var n = pts.length - 1, seg = Math.min(n - 1, Math.floor(f * n)), u = M.ease(f * n - seg);
      var x = M.lerp(pts[seg][0], pts[seg + 1][0], u), y = M.lerp(pts[seg][1], pts[seg + 1][1], u);
      if (nar) x += o.jit * 2; else y += o.jit * 2.2;
      var fill = C.sheet, stroke = C.ink2, lw = 1.5;
      if (!on && o.wrong && seg >= 1) { fill = C.red; stroke = C.red; }
      if (on && o.wrong && seg >= 2) { fill = C.red; stroke = C.red; }
      if (on && o.flagged && seg >= 3) { stroke = C.red; lw = 2.5; }
      M.roundRect(ctx, x - 11, y - 8, 22, 16, 3); ctx.fillStyle = fill; ctx.fill(); ctx.lineWidth = lw; ctx.strokeStyle = stroke; ctx.stroke();
    });
    // nodes
    for (var k = 3; k >= 0; k--) nodeBox(ctx, S.src[0] + k * 4, S.src[1] - k * 4, Z.src[0] * 2, Z.src[1] * 2, C.sheet, C.rule2, 1.5);
    text(ctx, "Invoices", S.src[0], nar ? S.src[1] + 2 : S.src[1] + 64, 16, C.ink, 600);
    var mr = Z.model;
    ctx.beginPath(); ctx.arc(S.model[0], S.model[1], mr, 0, Math.PI * 2); ctx.fillStyle = C.amberSoft; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = C.amber; ctx.stroke();
    text(ctx, "AI model", S.model[0], S.model[1], 16, C.amberInk, 700);
    var ml = on ? "reads into a schema" : "reads and computes";
    if (nar) { var ml2 = on ? ["reads into", "a schema"] : ["reads and", "computes"]; text(ctx, ml2[0], S.model[0] + mr + 12, S.model[1] - 10, 15, C.ink2, 500, "left"); text(ctx, ml2[1], S.model[0] + mr + 12, S.model[1] + 10, 15, C.ink2, 500, "left"); }
    else text(ctx, ml, S.model[0], S.model[1] + mr + 20, 15, C.ink2, 500);
    if (on) {
      nodeBox(ctx, S.code[0], S.code[1], Z.code[0] * 2, Z.code[1] * 2, C.graySoft, C.gray, 2);
      text(ctx, "Code computes", S.code[0], S.code[1] - (nar ? 0 : 10), 15, C.ink, 650);
      if (!nar) text(ctx, "totals, tax, discount", S.code[0], S.code[1] + 13, 14, C.ink2, 500);
      nodeBox(ctx, S.check[0], S.check[1], Z.check[0] * 2, Z.check[1] * 2, C.tealSoft, C.teal, 2.5);
      text(ctx, "Checks", S.check[0], S.check[1] - (nar ? 0 : 10), 15, C.teal, 650);
      if (!nar) text(ctx, "printed total, PO", S.check[0], S.check[1] + 13, 14, C.ink2, 500);
    } else if (!nar) {
      text(ctx, "No schema, no checks.", (S.model[0] + S.pay[0]) / 2, S.model[1] - 52, 16, C.ink2, 500);
      text(ctx, "The model's totals go straight to payment.", (S.model[0] + S.pay[0]) / 2, S.model[1] - 30, 16, C.ink2, 500);
    } else {
      ["No schema,", "no checks.", "Totals go straight", "to payment."].forEach(function (l, i) { text(ctx, l, S.model[0] + 46, 290 + i * 21, 15, C.ink2, 500, "left"); });
    }
    var c = counts(st.t);
    nodeBox(ctx, S.pay[0], S.pay[1], Z.pay[0] * 2, Z.pay[1] * 2, C.graySoft, C.gray, 2);
    text(ctx, "Payment run", S.pay[0], S.pay[1] - 26, 15, C.ink, 650);
    text(ctx, M.int(c.paid), S.pay[0], S.pay[1] + 2, 24, C.ink, 600, "center", C.mono);
    text(ctx, M.int(c.wrong) + " wrong", S.pay[0], S.pay[1] + 30, 15, c.wrong ? C.red : C.ink2, 650, "center", C.mono);
    if (on) {
      nodeBox(ctx, S.person[0], S.person[1], Z.person[0] * 2, Z.person[1] * 2, C.sheet, C.teal, 2);
      text(ctx, "A person", S.person[0], S.person[1] - (nar ? 18 : 16), 15, C.ink, 650);
      text(ctx, M.int(c.person), S.person[0], S.person[1] + 12, 24, C.teal, 600, "center", C.mono);
    }
    if (!st.started && !M.reduced) text(ctx, "Press Play to run " + M.int(st.N) + " invoices", nar ? W / 2 : W * 0.3, nar ? 572 : 350, 16, C.ink2, 500);
    if (!nar) text(ctx, "Red: a total that differs from the right one (you can see it; the process can't)", W - 20, H - 16, 14, C.ink2, 500, "right");
    else text(ctx, "Red: a wrong total", W / 2, H - 12, 14, C.ink2, 500);
    cnt.proc.textContent = M.int(c.proc);
    cnt.wrong.textContent = M.int(c.wrong);
    cnt.usd.textContent = M.money0(c.usd);
    cnt.person.textContent = M.int(c.person);
  }

  /* ---------- loop ---------- */
  var lp = M.loop(function (dt) {
    st.t += dt;
    if (st.t >= st.end) { st.t = st.end; finish(); draw(); return false; }
    draw();
  });
  function setPlay(label) { playBtn.textContent = label; }
  function finish() {
    if (st.done) return; st.done = true; setPlay("Replay");
    var c = counts(st.end);
    logRun(c);
  }
  function play() {
    if (st.done) { reset(true); }
    st.started = true;
    if (M.reduced) { st.t = st.end; finish(); draw(); return; }
    if (lp.playing) { lp.pause(); setPlay("Play"); } else { lp.play(); setPlay("Pause"); }
  }
  function reset(keepStarted) {
    lp.pause(); st.t = 0; st.done = false; if (!keepStarted) st.started = false;
    compute(); layout(); draw(); setPlay("Play");
  }
  playBtn.addEventListener("click", play);
  resetBtn.addEventListener("click", function () { reset(false); });

  /* ---------- runs log ---------- */
  var runsBody = document.querySelector("#cic-runs tbody"), runs = [];
  function logRun(c) {
    runs.unshift({ mode: st.mode, N: st.N, ext: st.ext, c: c });
    runs = runs.slice(0, 6);
    runsBody.innerHTML = runs.map(function (r) {
      return "<tr><td>" + (r.mode === "on" ? '<span class="good">on</span>' : '<span class="bad">off</span>') + "</td><td class=n>" + M.int(r.N) + "</td><td class=n>" + (r.ext * 100).toFixed(1) + "%</td><td class=n>" + M.int(r.c.wrong) + "</td><td class=n>" + M.money0(r.c.usd) + "</td><td class=n>" + M.int(r.c.person) + "</td></tr>";
    }).join("");
  }

  /* ---------- controls ---------- */
  M.bindSeg(el("[data-ctl=mode]"), function (v) { st.mode = v; reset(false); step.render(); });
  M.bindRange(el("[data-ctl=n]"), el("[data-out=n]"), function (v) { return M.int(v); }, function (v) { st.N = v; reset(false); });
  M.bindRange(el("[data-ctl=ext]"), el("[data-out=ext]"), function (v) { return (v / 10).toFixed(1) + "%"; }, function (v) { st.ext = v / 1000; reset(false); step.render(); });
  window.addEventListener("resize", function () { var w = canvas.parentNode.clientWidth; if (G && Math.abs(w - G.w) > 2) { layout(); draw(); } });
  window.addEventListener("motifs:theme", function () { C = M.colors(); draw(); step.render(); });

  /* ---------- follow one invoice ---------- */
  var step = (function () {
    var box = document.getElementById("cic-step"), idx = 0, s = 0;
    if (!box) return { render: function () {} };
    var nav = box.querySelector(".stepnav"), body = box.querySelector(".stepbody");
    function steps() { return st.mode === "on" ? ["The invoice", "Model fills the schema", "Code computes", "Checks", "Result"] : ["The invoice", "Model reads and computes", "Result"]; }
    function srcTable(inv, ex) {
      var mis = ex && ex.misread, rows = inv.lines.map(function (l, k) {
        var hit = mis && mis.line === k && mis.field !== "tax" && mis.field !== "printed";
        return "<tr" + (hit ? ' class="bad"' : "") + "><td>" + l.item + "</td><td class=n>" + l.qty + "</td><td class=n>" + M.money(l.price) + "</td><td class=n>" + M.money(l.qty * l.price) + "</td></tr>";
      }).join("");
      return '<div class="scroll-x"><table class="t"><thead><tr><th>Item</th><th class=n>Qty</th><th class=n>Unit price</th><th class=n>Line</th></tr></thead><tbody>' + rows + "</tbody></table></div>" +
        '<p class="note" style="margin:10px 0 0">Tax rate (illustrative) <b class="mono">' + (inv.rate / 100) + "%</b> · Printed total " + (inv.printed ? '<b class="mono">' + M.money(inv.truth.total) + "</b>" : "<b>not printed</b>") + " · Terms " + (inv.early ? "<b>2% early-payment discount</b>" : "<b>net 30</b>") + " · Matches <span class=mono>" + inv.po + "</span></p>";
    }
    function money(cls, label, v, ok) { return "<tr><td><span class='prov " + cls + "'></span>" + label + "</td><td class=n" + (ok === false ? ' style="color:var(--red);font-weight:600"' : "") + ">" + M.money(v) + "</td></tr>"; }
    function misreadText(m) {
      if (!m) return "Every field read correctly.";
      if (m.field === "qty") return "Misread: line " + (m.line + 1) + " quantity read as <b class=mono>" + m.read + "</b>, the invoice says <b class=mono>" + m.was + "</b>.";
      if (m.field === "price") return "Misread: line " + (m.line + 1) + " unit price read as <b class=mono>" + M.money(m.read) + "</b>, the invoice says <b class=mono>" + M.money(m.was) + "</b>.";
      if (m.field === "drop") return "Misread: line " + (m.line + 1) + " (" + m.was.item + ") was skipped.";
      if (m.field === "tax") return "Misread: tax rate read as <b class=mono>" + m.read / 100 + "%</b>, the invoice says <b class=mono>" + m.was / 100 + "%</b>.";
      return "Misread: printed total read as <b class=mono>" + M.money(m.read) + "</b>, the invoice says <b class=mono>" + M.money(m.was) + "</b>.";
    }
    function render() {
      var names = steps(); if (s >= names.length) s = names.length - 1;
      var inv = INV[idx], o = outcome(inv, st.mode, st.ext), T = inv.truth;
      nav.innerHTML = names.map(function (n, k) { return '<button type="button" data-s="' + k + '"' + (k === s ? ' aria-current="step"' : "") + ">" + (k + 1) + " · " + n + "</button>"; }).join("");
      var h = '<div class="title">' + inv.id + " · " + inv.sup + ", " + inv.city + "</div>";
      var name = names[s];
      if (s === 0) h += srcTable(inv, null);
      else if (st.mode === "off" && s === 1) {
        var c = o.calc;
        h += "<p>The model reads the invoice and writes the numbers itself.</p><table class=t><tbody>" +
          money("m", "Subtotal", c.sub, c.sub === T.sub) + money("m", "Tax", c.tax, c.tax === T.tax) + money("m", "Total", c.total, c.total === T.total) + money("m", "Discount", c.disc, c.disc === T.disc) + money("m", "Amount to pay", c.pay, c.pay === T.pay) + "</tbody></table>" +
          '<p class="note" style="margin-top:10px">' + misreadText(o.ex.misread && o.ex.misread.field === "printed" ? null : o.ex.misread) + (c.slip ? " Arithmetic slip: " + ({ transpose: "two digits of the total swapped.", dropline: "the last line left out of the sum.", carry: "the tax is off by a carried digit." })[c.slip] : "") + "</p>";
      } else if (st.mode === "on" && s === 1) {
        var ex = o.ex, rows = ex.lines.map(function (l, k) { return "<tr><td><span class='prov m'></span>" + l.item + "</td><td class=n>" + l.qty + "</td><td class=n>" + M.money(l.price) + "</td></tr>"; }).join("");
        h += "<p>The model only moves fields into a schema. It never writes a total.</p><div class=scroll-x><table class=t><thead><tr><th>item (string)</th><th class=n>qty (integer)</th><th class=n>unit_price (USD)</th></tr></thead><tbody>" + rows +
          "<tr><td><span class='prov m'></span>tax_rate</td><td></td><td class=n>" + ex.rate / 100 + "%</td></tr><tr><td><span class='prov m'></span>printed_total</td><td></td><td class=n>" + (ex.printedTotal === null ? "null" : M.money(ex.printedTotal)) + "</td></tr></tbody></table></div>" +
          '<p class="note" style="margin-top:10px">' + misreadText(ex.misread) + "</p>";
      } else if (st.mode === "on" && s === 2) {
        var cc = o.calc;
        h += "<p>Tested code does the arithmetic in whole cents, with one rounding rule.</p><table class=t><tbody>" +
          money("c", "Subtotal = sum of qty × unit price", cc.sub) + money("c", "Tax = subtotal × " + o.ex.rate / 100 + "%", cc.tax) + money("c", "Total", cc.total) + money("c", "Discount" + (inv.early ? " = 2% of total" : " (none)"), cc.disc) + money("c", "Amount to pay", cc.pay) + "</tbody></table>";
      } else if (st.mode === "on" && s === 3) {
        h += "<table class=t><tbody><tr><td><span class='prov p'></span>Computed total vs printed total</td><td class=n>" + (o.printedOK === null ? "no printed total" : (o.printedOK ? '<span class="good">match</span>' : '<span class="bad">mismatch</span>')) + "</td></tr>" +
          "<tr><td><span class='prov p'></span>Lines vs " + inv.po + "</td><td class=n>" + (o.poBad.length ? '<span class="bad">mismatch</span>' : '<span class="good">match</span>') + "</td></tr></tbody></table>" +
          (o.poBad.length ? '<p class="note" style="margin-top:10px">' + o.poBad.join("; ") + ".</p>" : "") +
          (o.printedOK === null && !o.poBad.length ? '<p class="note" style="margin-top:10px">No printed total and the PO carries no tax, so a misread tax rate would pass here. This is the hole the simulation leaves open on purpose.</p>' : "");
      } else {
        if (o.flagged) h += '<div class="verdict flag"><b>Sent to a person.</b> They see the computed and the source numbers side by side, fix the field, and the invoice pays ' + M.money(T.pay) + ".</div>";
        else if (o.wrong) h += '<div class="verdict bad"><b>Paid ' + M.money(o.paid) + ', should be ' + M.money(T.pay) + ".</b> Off by " + M.money(Math.abs(o.diff)) + ". Nothing in the process notices; the supplier or an auditor finds it later.</div>";
        else h += '<div class="verdict good"><b>Paid ' + M.money(o.paid) + ".</b> Correct.</div>";
      }
      h += '<div class="provkey"><span><span class="prov s"></span>from the source</span><span><span class="prov m"></span>made by the model</span><span><span class="prov c"></span>made by code</span><span><span class="prov p"></span>the motif\'s check</span></div>';
      body.innerHTML = h;
    }
    nav.addEventListener("click", function (e) { var b = e.target.closest("button"); if (b) { s = +b.getAttribute("data-s"); render(); } });
    box.querySelector("[data-act=next]").addEventListener("click", function () { s = Math.min(s + 1, steps().length - 1); render(); });
    box.querySelector("[data-act=prev]").addEventListener("click", function () { s = Math.max(s - 1, 0); render(); });
    box.querySelector("[data-act=another]").addEventListener("click", function () { idx = (idx + 1) % st.N; s = 0; render(); });
    box.querySelector("[data-act=bad]").addEventListener("click", function () {
      for (var k = 1; k <= st.N; k++) {
        var j = (idx + k) % st.N, o = outcome(INV[j], st.mode, st.ext);
        if (o.wrong || o.flagged || (st.mode === "on" && o.ex.misread)) { idx = j; s = 0; render(); return; }
      }
      body.innerHTML = '<p class="note">No invoice goes wrong at these settings. Raise the misread rate and try again.</p>';
    });
    return { render: render };
  })();

  /* ---------- start ---------- */
  compute(); layout();
  if (M.reduced) { st.t = st.end; st.started = true; finish(); setPlay("Run again"); }
  draw(); step.render();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { draw(); });
  window.__cic = { st: st, draw: draw, seek: function (t) { lp.pause(); st.started = true; st.t = Math.min(t, st.end); if (st.t >= st.end) finish(); draw(); }, mode: function (m) { el('[data-ctl=mode] [data-v="' + m + '"]').click(); } };
})();
