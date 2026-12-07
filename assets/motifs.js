/* Agent Motifs · shared scaffolding
   Theme toggle, seeded random numbers, canvas sizing, a play/pause loop, formatting,
   and the home page's animated feed-forward loop figure. No libraries. */
(function () {
  "use strict";
  var root = document.documentElement;
  var KEY = "motifs-theme";

  /* ---------- theme ---------- */
  function theme() { return root.getAttribute("data-theme") === "dark" ? "dark" : "light"; }
  function setTheme(t) {
    root.setAttribute("data-theme", t);
    try { localStorage.setItem(KEY, t); } catch (e) {}
    syncButtons();
    window.dispatchEvent(new CustomEvent("motifs:theme", { detail: t }));
  }
  function syncButtons() {
    var t = theme();
    document.querySelectorAll("[data-theme-toggle]").forEach(function (b) {
      b.setAttribute("aria-pressed", t === "dark" ? "true" : "false");
      var l = b.querySelector(".lbl");
      if (l) l.textContent = t === "dark" ? "Light" : "Dark";
      b.setAttribute("aria-label", t === "dark" ? "Switch to the light theme" : "Switch to the dark theme");
    });
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-theme-toggle]");
    if (b) setTheme(theme() === "dark" ? "light" : "dark");
  });

  /* ---------- seeded random (mulberry32) ---------- */
  function rng(seed) {
    var a = seed >>> 0;
    function r() {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    r.int = function (lo, hi) { return lo + Math.floor(r() * (hi - lo + 1)); };
    r.pick = function (arr) { return arr[Math.floor(r() * arr.length)]; };
    r.chance = function (p) { return r() < p; };
    r.weighted = function (pairs) { var s = 0, i; for (i = 0; i < pairs.length; i++) s += pairs[i][1]; var x = r() * s; for (i = 0; i < pairs.length; i++) { x -= pairs[i][1]; if (x <= 0) return pairs[i][0]; } return pairs[pairs.length - 1][0]; };
    r.logn = function (lo, hi) { return Math.exp(Math.log(lo) + r() * (Math.log(hi) - Math.log(lo))); };
    return r;
  }
  function hash(str) { var h = 2166136261 >>> 0; for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function hex(n, len) { var s = (n >>> 0).toString(16); while (s.length < 8) s = "0" + s; return s.slice(0, len || 6); }

  /* ---------- colors from CSS tokens ---------- */
  function colors() {
    var cs = getComputedStyle(root), o = {};
    ["paper", "sheet", "sheet-2", "rule", "rule-2", "ink", "ink-2", "faint", "teal", "teal-2", "teal-soft", "amber", "amber-ink", "amber-soft", "gray", "gray-ink", "gray-soft", "red", "red-soft", "green", "green-soft"].forEach(function (k) {
      o[k.replace(/-(\w)/g, function (_, c) { return c.toUpperCase(); })] = cs.getPropertyValue("--" + k).trim();
    });
    o.sans = '"Sora", system-ui, sans-serif';
    o.mono = '"Source Code Pro", ui-monospace, monospace';
    return o;
  }

  /* ---------- canvas ---------- */
  function fit(canvas, height) {
    var w = canvas.clientWidth || canvas.parentNode.clientWidth;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.style.height = height + "px";
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(height * dpr);
    var ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx: ctx, w: w, h: height };
  }
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
  }
  function arrow(ctx, x1, y1, x2, y2, color, width, dash) {
    var a = Math.atan2(y2 - y1, x2 - x1), hl = 11;
    ctx.save();
    ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = width || 2;
    if (dash) ctx.setLineDash(dash);
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2 - Math.cos(a) * hl * 0.8, y2 - Math.sin(a) * hl * 0.8); ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath(); ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - hl * Math.cos(a - 0.42), y2 - hl * Math.sin(a - 0.42));
    ctx.lineTo(x2 - hl * Math.cos(a + 0.42), y2 - hl * Math.sin(a + 0.42));
    ctx.closePath(); ctx.fill();
    ctx.restore();
  }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function ease(t) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; }
  /* position along a polyline [[x,y],...] at fraction t */
  function along(pts, t) {
    var L = 0, seg = [], i;
    for (i = 1; i < pts.length; i++) { var d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); seg.push(d); L += d; }
    var x = Math.max(0, Math.min(1, t)) * L;
    for (i = 0; i < seg.length; i++) { if (x <= seg[i] || i === seg.length - 1) { var f = seg[i] ? Math.min(1, x / seg[i]) : 0; return [lerp(pts[i][0], pts[i + 1][0], f), lerp(pts[i][1], pts[i + 1][1], f)]; } x -= seg[i]; }
    return pts[pts.length - 1];
  }

  /* ---------- play loop ---------- */
  function loop(step) {
    var playing = false, last = 0, id = 0;
    function frame(ts) {
      if (!playing) return;
      var dt = last ? Math.min(0.05, (ts - last) / 1000) : 0.016;
      last = ts;
      if (step(dt) === false) { playing = false; api.onstop && api.onstop(); return; }
      id = requestAnimationFrame(frame);
    }
    var api = {
      play: function () { if (playing) return; playing = true; last = 0; id = requestAnimationFrame(frame); },
      pause: function () { playing = false; cancelAnimationFrame(id); },
      get playing() { return playing; }
    };
    return api;
  }

  /* ---------- formatting ---------- */
  function money(cents) {
    var neg = cents < 0; cents = Math.abs(Math.round(cents));
    var d = Math.floor(cents / 100), c = cents % 100;
    return (neg ? "-" : "") + "$" + d.toLocaleString("en-US") + "." + (c < 10 ? "0" : "") + c;
  }
  function money0(cents) { return "$" + Math.round(Math.abs(cents) / 100).toLocaleString("en-US"); }
  function int(n) { return Math.round(n).toLocaleString("en-US"); }
  var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------- range inputs with outputs ---------- */
  function bindRange(input, out, fmt, onChange) {
    function show() { out.textContent = fmt(+input.value); }
    input.addEventListener("input", function () { show(); onChange(+input.value); });
    show();
  }
  function bindSeg(group, onChange) {
    var bs = group.querySelectorAll("button");
    bs.forEach(function (b) {
      b.addEventListener("click", function () {
        if (b.disabled) return;
        bs.forEach(function (x) { x.setAttribute("aria-pressed", x === b ? "true" : "false"); });
        onChange(b.getAttribute("data-v"));
      });
    });
  }

  /* ---------- home: feed-forward loop figure ---------- */
  function heroFigure() {
    var fig = document.getElementById("ffl");
    if (!fig) return;
    var L = fig.querySelector("[data-side=bio]"), R = fig.querySelector("[data-side=agent]");
    var sides = [L, R];
    var stateL = fig.querySelector("[data-state=bio]"), stateR = fig.querySelector("[data-state=agent]");
    // geometry inside each 400x330 svg: X(70,70) Y(330,70) Z(200,260)
    var P = { X: [74, 80], Y: [326, 80], Z: [200, 258] };
    function trim(a, b) { var dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy), k = 46 / d; return [[a[0] + dx * k, a[1] + dy * k], [b[0] - dx * k, b[1] - dy * k]]; }
    var XZ = trim(P.X, P.Z), XY = trim(P.X, P.Y), YZ = trim(P.Y, P.Z);
    function setDot(svg, name, pos, on) {
      var d = svg.querySelector("[data-dot=" + name + "]");
      if (!pos || !on) { d.setAttribute("opacity", "0"); return; }
      d.setAttribute("cx", pos[0]); d.setAttribute("cy", pos[1]); d.setAttribute("opacity", "1");
    }
    function setNode(svg, name, cls) { var n = svg.querySelector("[data-node=" + name + "]"); n.setAttribute("data-on", cls); }
    var T = 7.0; // seconds for the two-beat cycle
    function render(t) {
      // beat A (0..0.5): a lasting signal, both paths arrive, Z fires.
      // beat B (0.5..1): a brief blip, the check (Y) does not confirm, Z holds.
      var beat = t < 0.5 ? 0 : 1, u = (t % 0.5) / 0.5; // u 0..1 within the beat
      sides.forEach(function (svg) {
        var direct = u < 0.42 ? along(XZ, u / 0.42) : null;
        var leg1 = u < 0.3 ? along(XY, u / 0.3) : null;
        var leg2 = (beat === 0 && u >= 0.3 && u < 0.62) ? along(YZ, (u - 0.3) / 0.32) : null;
        setDot(svg, "a", direct, direct && u > 0.02);
        setDot(svg, "b", leg1 || leg2, (leg1 && u > 0.02) || leg2);
        setNode(svg, "X", u < 0.5 ? "on" : "idle");
        setNode(svg, "Y", u >= 0.3 ? (beat === 0 ? "on" : "no") : "idle");
        setNode(svg, "Z", u >= 0.62 ? (beat === 0 ? "on" : "no") : "idle");
      });
      var done = u >= 0.62;
      stateL.textContent = done ? (beat === 0 ? "Both paths arrive: Z switches on" : "Blip on one path only: Z stays off") : (beat === 0 ? "A lasting signal from X" : "A brief blip from X");
      stateR.textContent = done ? (beat === 0 ? "Proposal and check agree: the system acts" : "The check disagrees: the system holds") : (beat === 0 ? "The model proposes an action" : "The model proposes a wrong number");
      stateL.className = "state " + (done ? (beat === 0 ? "good" : "bad") : "");
      stateR.className = "state " + (done ? (beat === 0 ? "good" : "bad") : "");
    }
    if (reduced) { render(0.3); return; }
    var t0 = null;
    function tick(ts) {
      if (t0 === null) t0 = ts;
      render(((ts - t0) / 1000 / T) % 1);
      requestAnimationFrame(tick);
    }
    render(0.2);
    requestAnimationFrame(tick);
  }

  window.Motifs = { rng: rng, hash: hash, hex: hex, colors: colors, fit: fit, roundRect: roundRect, arrow: arrow, along: along, lerp: lerp, ease: ease, loop: loop, money: money, money0: money0, int: int, reduced: reduced, bindRange: bindRange, bindSeg: bindSeg, theme: theme };
  document.addEventListener("DOMContentLoaded", function () { syncButtons(); heroFigure(); });
})();
