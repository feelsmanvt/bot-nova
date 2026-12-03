/*
 * Graphiques de la page Statistiques du dashboard Nocturne (SVG, sans dependance).
 * - Dessines a la taille reelle du conteneur (textes nets), redessines au redimensionnement.
 * - Vues : barres, courbe, aire, nuage de points, tableau (choix memorise dans le navigateur).
 * - Survol : ligne verticale qui suit la souris + infobulle detaillee ; meme chose au clavier (fleches).
 * Les libelles passent par textContent (jamais innerHTML).
 */
(function () {
  "use strict";
  var NS = "http://www.w3.org/2000/svg";
  var MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
  var nf = new Intl.NumberFormat("fr-FR");
  var compact = new Intl.NumberFormat("fr-FR", { notation: "compact", maximumFractionDigits: 1 });

  function svg(tag, attrs, parent) {
    var e = document.createElementNS(NS, tag);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  function html(tag, cls, text, parent) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
  }
  function parseDay(day) { var p = day.split("-"); return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])); }
  function shortDate(day) { var d = parseDay(day); return d.getUTCDate() + " " + MONTHS[d.getUTCMonth()]; }
  function longDate(day) {
    return parseDay(day).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  }
  function tickLabel(v) { return v >= 10000 ? compact.format(v) : nf.format(v); }

  /** Graduations « rondes » (pas de 1, 2, 2,5 ou 5 x 10^n) couvrant [0, max]. */
  function niceTicks(max, target) {
    if (max <= 0) return [0, 1];
    var raw = max / target;
    var pow = Math.pow(10, Math.floor(Math.log10(raw)));
    var step = [1, 2, 2.5, 5, 10].map(function (m) { return m * pow; }).find(function (s) { return s >= raw; });
    if (step < 1) step = 1;
    var ticks = [];
    for (var v = 0; v < max + step * 0.999; v += step) ticks.push(Math.round(v * 100) / 100);
    return ticks;
  }

  var measureCtx = document.createElement("canvas").getContext("2d");
  function textWidth(t) { measureCtx.font = "11.5px 'Segoe UI', system-ui, sans-serif"; return measureCtx.measureText(t).width; }

  // ---- Infobulle partagee ----
  var tip = html("div", "viz-tip", null, document.body);
  tip.setAttribute("role", "status");
  tip.hidden = true;
  function showTip(model, clientX, clientY) {
    tip.textContent = "";
    html("div", "viz-tip-title", model.title, tip);
    model.rows.forEach(function (r) {
      var row = html("div", "viz-tip-row", null, tip);
      var key = html("span", "viz-key", null, row);
      key.style.background = r.color;
      html("strong", "viz-tip-value", r.value, row);
      html("span", "viz-tip-label", r.label, row);
    });
    if (model.extra && model.extra.length) {
      var ex = html("div", "viz-tip-extra", null, tip);
      model.extra.forEach(function (e) {
        var row = html("div", "viz-tip-row", null, ex);
        html("span", "viz-tip-label", e.label, row);
        html("strong", "viz-tip-value", e.value, row);
      });
    }
    tip.hidden = false;
    var w = tip.offsetWidth, h = tip.offsetHeight, pad = 14;
    var x = clientX + pad, y = clientY + pad;
    if (x + w > window.innerWidth - 8) x = clientX - w - pad;
    if (y + h > window.innerHeight - 8) y = clientY - h - pad;
    tip.style.left = Math.max(8, x) + "px";
    tip.style.top = Math.max(8, y) + "px";
  }
  function hideTip() { tip.hidden = true; }

  // ---- Graphique temporel ----
  var VIEWS = [["bar", "Barres"], ["line", "Courbe"], ["area", "Aire"], ["scatter", "Points"], ["table", "Tableau"]];

  function TimeChart(root, cfg) {
    this.root = root;
    this.cfg = cfg;
    this.view = localStorage.getItem("nocturne.chart." + cfg.id) || cfg.defaultView || "bar";
    this.active = -1;
    this.build();
  }

  TimeChart.prototype.build = function () {
    var self = this, cfg = this.cfg;
    var bar = html("div", "viz-toolbar", null, this.root);
    if (cfg.series.length > 1) {
      var legend = html("div", "viz-legend", null, bar);
      cfg.series.forEach(function (s) {
        var item = html("span", "viz-legend-item", null, legend);
        var key = html("span", "viz-key", null, item);
        key.style.background = s.color;
        html("span", null, s.name, item);
      });
    } else {
      html("span", "viz-spacer", null, bar);
    }
    var seg = html("div", "viz-views", null, bar);
    seg.setAttribute("role", "group");
    seg.setAttribute("aria-label", "Type de vue");
    this.buttons = VIEWS.map(function (v) {
      var b = html("button", "viz-view", v[1], seg);
      b.type = "button";
      b.dataset.view = v[0];
      b.addEventListener("click", function () { self.setView(v[0]); });
      return b;
    });
    this.plot = html("div", "viz-plot", null, this.root);
    this.table = html("div", "viz-table", null, this.root);
    new ResizeObserver(function () { if (self.view !== "table") self.render(); }).observe(this.plot);
    this.setView(this.view);
  };

  TimeChart.prototype.setView = function (view) {
    this.view = view;
    localStorage.setItem("nocturne.chart." + this.cfg.id, view);
    this.buttons.forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.view === view)); });
    var isTable = view === "table";
    this.plot.hidden = isTable;
    this.table.hidden = !isTable;
    if (isTable) this.renderTable(); else this.render();
  };

  TimeChart.prototype.renderTable = function () {
    var cfg = this.cfg;
    this.table.textContent = "";
    var t = html("table", null, null, this.table);
    var head = html("tr", null, null, html("thead", null, null, t));
    html("th", null, "Jour", head);
    cfg.series.forEach(function (s) { html("th", "num", s.name, head); });
    var body = html("tbody", null, null, t);
    cfg.labels.slice().reverse().forEach(function (day, k) {
      var i = cfg.labels.length - 1 - k;
      var tr = html("tr", null, null, body);
      html("td", null, longDate(day), tr);
      cfg.series.forEach(function (s) { html("td", "num", nf.format(s.values[i]), tr); });
    });
  };

  TimeChart.prototype.render = function () {
    var self = this, cfg = this.cfg, view = this.view;
    var n = cfg.labels.length;
    var width = Math.max(280, this.plot.clientWidth);
    var height = cfg.height || 240;
    var max = Math.max.apply(null, cfg.series.map(function (s) { return Math.max.apply(null, s.values); }));
    var ticks = niceTicks(max, height < 200 ? 3 : 4);
    var top = ticks[ticks.length - 1];
    var left = Math.ceil(Math.max.apply(null, ticks.map(function (t) { return textWidth(tickLabel(t)); }))) + 14;
    var m = { l: left, r: 10, t: 10, b: 28 };
    var pw = width - m.l - m.r, ph = height - m.t - m.b;
    var band = pw / n;
    var y = function (v) { return m.t + ph - (v / top) * ph; };
    var cx = function (i) { return m.l + band * (i + 0.5); };

    this.plot.textContent = "";
    var root = svg("svg", { width: width, height: height, viewBox: "0 0 " + width + " " + height, class: "viz-svg", tabindex: "0", role: "img", "aria-label": cfg.title + " — survole ou utilise les flèches pour le détail" }, this.plot);

    ticks.forEach(function (t) {
      svg("line", { x1: m.l, x2: width - m.r, y1: y(t), y2: y(t), class: t === 0 ? "viz-baseline" : "viz-grid" }, root);
      var label = svg("text", { x: m.l - 8, y: y(t) + 4, class: "viz-axis", "text-anchor": "end" }, root);
      label.textContent = tickLabel(t);
    });

    // Dates en abscisse, espacees d'au moins 64 px.
    var every = Math.max(1, Math.ceil(64 / band));
    for (var i = 0; i < n; i += every) {
      var anchor = i === 0 ? "start" : "middle";
      var lx = i === 0 ? m.l : cx(i);
      var lab = svg("text", { x: lx, y: height - 8, class: "viz-axis", "text-anchor": anchor }, root);
      lab.textContent = shortDate(cfg.labels[i]);
    }

    var marks = svg("g", {}, root);
    var k = cfg.series.length;
    this.barGroups = [];
    if (view === "bar") {
      var inner = Math.max(2, band * (k > 1 ? 0.78 : 0.68));
      var bw = Math.max(1, (inner - (k - 1) * 2) / k);
      for (var b = 0; b < n; b++) {
        var g = svg("g", { class: "viz-bar-group" }, marks);
        cfg.series.forEach(function (s, si) {
          var v = s.values[b];
          var x = m.l + band * b + (band - inner) / 2 + si * (bw + 2);
          var h = (v / top) * ph;
          if (h <= 0) return;
          var r = Math.min(3, bw / 2, h);
          var yy = m.t + ph - h;
          svg("path", { d: "M" + x + "," + (m.t + ph) + "V" + (yy + r) + "Q" + x + "," + yy + " " + (x + r) + "," + yy + "H" + (x + bw - r) + "Q" + (x + bw) + "," + yy + " " + (x + bw) + "," + (yy + r) + "V" + (m.t + ph) + "Z", fill: s.color }, g);
        });
        this.barGroups.push(g);
      }
    } else {
      cfg.series.forEach(function (s) {
        var pts = s.values.map(function (v, idx) { return [cx(idx), y(v)]; });
        var d = pts.map(function (p, idx) { return (idx ? "L" : "M") + p[0].toFixed(1) + "," + p[1].toFixed(1); }).join("");
        if (view === "area") svg("path", { d: d + "L" + pts[pts.length - 1][0] + "," + (m.t + ph) + "L" + pts[0][0] + "," + (m.t + ph) + "Z", fill: s.color, "fill-opacity": "0.16" }, marks);
        if (view === "line" || view === "area") svg("path", { d: d, fill: "none", stroke: s.color, "stroke-width": "2", "stroke-linejoin": "round", "stroke-linecap": "round" }, marks);
        if (view === "scatter") pts.forEach(function (p) { svg("circle", { cx: p[0], cy: p[1], r: 4, fill: s.color, class: "viz-dot" }, marks); });
      });
    }

    // Couche de survol : la souris n'a qu'a viser la date.
    var cross = svg("line", { y1: m.t, y2: m.t + ph, class: "viz-cross", visibility: "hidden" }, root);
    var focusDots = cfg.series.map(function (s) { return svg("circle", { r: 5, fill: s.color, class: "viz-focus", visibility: "hidden" }, root); });
    var hit = svg("rect", { x: m.l, y: m.t, width: pw, height: ph + m.b, fill: "transparent" }, root);

    function focus(idx, clientX, clientY) {
      if (idx < 0 || idx >= n) return;
      self.active = idx;
      self.barGroups.forEach(function (g, gi) { g.classList.toggle("dim", gi !== idx); });
      if (view !== "bar") {
        cross.setAttribute("x1", cx(idx)); cross.setAttribute("x2", cx(idx)); cross.setAttribute("visibility", "visible");
        focusDots.forEach(function (dot, si) { dot.setAttribute("cx", cx(idx)); dot.setAttribute("cy", y(cfg.series[si].values[idx])); dot.setAttribute("visibility", "visible"); });
      }
      if (clientX === undefined) {
        var box = root.getBoundingClientRect();
        clientX = box.left + cx(idx);
        clientY = box.top + m.t + 10;
      }
      showTip(cfg.tooltip(idx), clientX, clientY);
    }
    function blur() {
      self.active = -1;
      self.barGroups.forEach(function (g) { g.classList.remove("dim"); });
      cross.setAttribute("visibility", "hidden");
      focusDots.forEach(function (d) { d.setAttribute("visibility", "hidden"); });
      hideTip();
    }
    hit.addEventListener("pointermove", function (e) {
      var box = root.getBoundingClientRect();
      focus(Math.min(n - 1, Math.max(0, Math.floor((e.clientX - box.left - m.l) / band))), e.clientX, e.clientY);
    });
    hit.addEventListener("pointerleave", blur);
    root.addEventListener("keydown", function (e) {
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        var next = self.active < 0 ? n - 1 : self.active + (e.key === "ArrowRight" ? 1 : -1);
        focus(Math.min(n - 1, Math.max(0, next)));
      } else if (e.key === "Escape") blur();
    });
    root.addEventListener("blur", blur);
  };

  // ---- Carte de chaleur : infobulle par case ----
  function heatmap(root, data) {
    var total = data.heatmap.reduce(function (a, row) { return a + row.reduce(function (x, y) { return x + y; }, 0); }, 0);
    var days = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"];
    root.querySelectorAll(".hm-cell").forEach(function (cell) {
      var d = +cell.dataset.day, h = +cell.dataset.hour, v = data.heatmap[d][h];
      cell.tabIndex = 0;
      function show(x, y) {
        showTip({
          title: days[d] + ", " + h + " h – " + ((h + 1) % 24) + " h",
          rows: [{ color: "#338ced", label: "messages", value: nf.format(v) }],
          extra: [{ label: "Part de l'activité", value: total ? (Math.round((v / total) * 1000) / 10).toLocaleString("fr-FR") + " %" : "—" }],
        }, x, y);
      }
      cell.addEventListener("pointermove", function (e) { show(e.clientX, e.clientY); });
      cell.addEventListener("pointerleave", hideTip);
      cell.addEventListener("focus", function () { var b = cell.getBoundingClientRect(); show(b.right, b.bottom); });
      cell.addEventListener("blur", hideTip);
    });
  }

  window.NocturneCharts = { TimeChart: TimeChart, heatmap: heatmap, nf: nf, longDate: longDate };
})();
