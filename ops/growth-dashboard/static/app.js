// pill.dev growth dashboard. No dependencies, no network beyond this origin, no storage
// beyond the theme choice. Every string from the API is set with textContent or a text
// node: nothing from the server is ever parsed as HTML.
"use strict";
(function () {
  var SVGNS = "http://www.w3.org/2000/svg";
  var NF = new Intl.NumberFormat("en-US");
  var NF1 = new Intl.NumberFormat("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var DASH = "—";
  var MINUS = "−";
  var SERIES = {
    pageviews: "Pageviews", hubs: "Active remote hubs",
    downloads: "Unique downloads", stars: "New GitHub stars",
    x_followers: "X followers", x_impressions: "X impressions"
  };
  var OS_NAMES = { macos: "macOS", linux: "Linux", windows: "Windows" };
  var WINDOW_TITLES = { "today": "Today", "7": "Last 7 days", "30": "Last 30 days", "90": "Last 90 days", "365": "Last 12 months", "all": "All time" };

  var state = { days: "30", live: false, scope: "public", retMode: "rate", series: { a: "pageviews", b: "downloads" }, fa: { pair: "", page: "", os: "" }, data: null, seq: 0 };

  function $(id) { return document.getElementById(id); }

  // --- DOM helpers (text only) -------------------------------------------------------
  function el(tag, attrs) {
    var n = document.createElement(tag);
    setAttrs(n, attrs);
    for (var i = 2; i < arguments.length; i++) append(n, arguments[i]);
    return n;
  }
  function svg(tag, attrs) {
    var n = document.createElementNS(SVGNS, tag);
    setAttrs(n, attrs);
    for (var i = 2; i < arguments.length; i++) append(n, arguments[i]);
    return n;
  }
  function setAttrs(n, attrs) {
    if (!attrs) return;
    Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v === null || v === undefined || v === false) return;
      if (k === "class") n.setAttribute("class", v);
      else if (k === "style") Object.keys(v).forEach(function (p) { n.style.setProperty(p, v[p]); });
      else n.setAttribute(k, String(v));
    });
  }
  function append(n, kid) {
    if (kid === null || kid === undefined || kid === false) return;
    if (Array.isArray(kid)) { kid.forEach(function (k) { append(n, k); }); return; }
    n.appendChild(typeof kid === "object" ? kid : document.createTextNode(String(kid)));
  }
  function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); return n; }
  function fill(id) { var n = clear($(id)); for (var i = 1; i < arguments.length; i++) append(n, arguments[i]); return n; }

  // --- formatting --------------------------------------------------------------------
  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function num(v) {
    if (!isNum(v)) return DASH;
    return Number.isInteger(v) ? NF.format(v) : NF1.format(v);
  }
  function pct(r) { return isNum(r) ? NF1.format(r * 100) + "%" : DASH; }
  function times(r) { return isNum(r) ? NF1.format(r) + "×" : DASH; }
  function secs(ms) { return isNum(ms) ? NF1.format(ms / 1000) + " s" : DASH; }
  function parseDay(s) { var p = String(s).split("-"); return Date.UTC(+p[0], +p[1] - 1, +p[2]); }
  function dayStr(t) { return new Date(t).toISOString().slice(0, 10); }
  function addDays(s, n) { return dayStr(parseDay(s) + n * 86400000); }
  function shortDay(s) { var d = new Date(parseDay(s)); return d.getUTCDate() + " " + MONTHS[d.getUTCMonth()]; }
  function longDay(s) { var d = new Date(parseDay(s)); return shortDay(s) + " " + d.getUTCFullYear(); }
  // "27 Oct–24 Nov", each end with its year when they differ.
  function dayRange(a, b) {
    var f = a.slice(0, 4) === b.slice(0, 4) ? shortDay : longDay;
    return f(a) + "–" + f(b);
  }
  function monthName(s) { var p = String(s).split("-"); return MONTHS[+p[1] - 1] ? MONTHS[+p[1] - 1] + " " + p[0] : String(s); }
  function stamp(iso) {
    if (!iso) return DASH;
    var d = new Date(iso);
    if (isNaN(d)) return DASH;
    var hh = String(d.getUTCHours()).padStart(2, "0"), mm = String(d.getUTCMinutes()).padStart(2, "0");
    return d.getUTCDate() + " " + MONTHS[d.getUTCMonth()] + " " + hh + ":" + mm + " UTC";
  }
  function signed(v, digits, suffix) {
    if (v === 0) return NF1.format(0) + suffix;
    return (v > 0 ? "+" : MINUS) + Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits }) + suffix;
  }

  // --- API -----------------------------------------------------------------------------
  function getJSON(url, opts) {
    return fetch(url, Object.assign({ credentials: "same-origin", cache: "no-store" }, opts || {}))
      .then(function (r) {
        return r.text().then(function (t) {
          var body = null;
          try { body = t ? JSON.parse(t) : null; } catch (e) { body = null; }
          if (!r.ok) {
            var err = new Error((body && body.error) || ("HTTP " + r.status));
            err.status = r.status; err.body = body;
            throw err;
          }
          return body;
        });
      });
  }

  function notice(text, kind) {
    var n = $("notice");
    if (!text) { n.hidden = true; n.textContent = ""; return; }
    n.hidden = false; n.textContent = text;
    if (kind) n.setAttribute("data-kind", kind); else n.removeAttribute("data-kind");
  }

  function load() {
    var seq = ++state.seq;
    $("main").setAttribute("aria-busy", "true");
    var q = "?days=" + encodeURIComponent(state.days) + "&scope=" + encodeURIComponent(state.scope) + (state.live ? "&live=1" : "");
    try { history.replaceState(null, "", location.pathname + q); } catch (e) { /* file:// */ }
    return getJSON("/api/overview" + q).then(function (d) {
      if (seq !== state.seq) return;
      state.data = d;
      render(d);
    }).catch(function (e) {
      if (seq !== state.seq) return;
      notice("Not loaded · " + e.message, "error");
      state.loadError = true;
    }).then(function () {
      if (seq === state.seq) $("main").setAttribute("aria-busy", "false");
    });
  }

  // --- radio groups (roving tabindex, arrow keys) ---------------------------------------
  function radioGroup(group, onChange) {
    var buttons = Array.prototype.slice.call(group.querySelectorAll('[role="radio"]'));
    function select(btn, focus) {
      buttons.forEach(function (b) {
        var on = b === btn;
        b.setAttribute("aria-checked", on ? "true" : "false");
        b.tabIndex = on ? 0 : -1;
      });
      if (focus) btn.focus();
    }
    buttons.forEach(function (b) {
      b.tabIndex = b.getAttribute("aria-checked") === "true" ? 0 : -1;
      b.addEventListener("click", function () {
        if (b.getAttribute("aria-checked") === "true") return;
        select(b, false); onChange(b);
      });
      b.addEventListener("keydown", function (ev) {
        var i = buttons.indexOf(b), j = null;
        if (ev.key === "ArrowRight" || ev.key === "ArrowDown") j = (i + 1) % buttons.length;
        else if (ev.key === "ArrowLeft" || ev.key === "ArrowUp") j = (i - 1 + buttons.length) % buttons.length;
        else if (ev.key === "Home") j = 0;
        else if (ev.key === "End") j = buttons.length - 1;
        if (j === null) return;
        ev.preventDefault();
        if (buttons[j].disabled) return;
        select(buttons[j], true); onChange(buttons[j]);
      });
    });
    return { set: function (pred) { buttons.forEach(function (b) { if (pred(b)) select(b, false); }); } };
  }

  // --- rendering ---------------------------------------------------------------------------
  function render(d) {
    var m = d.metrics, a = d.archive_status;
    // Clear only a failed load's message; a sync result must outlive the reload it causes.
    if (state.loadError) { notice(""); state.loadError = false; }
    $("title").textContent = WINDOW_TITLES[d.days] || "Growth";
    var today = d.days === "today";
    var prev = d.previous_window, since = d.counting_from || d.since;
    fill("window-meta",
      (today ? "" : d.days === "all" ? longDay(d.window.start) + "–" : "Through ") + longDay(d.window.end) + " UTC" +
      (d.days === "all" || today ? "" : prev.comparable === false
        ? " · " + (since ? "counting since " + longDay(since) : "not comparable")
        : " · " + num(prev.days) + " full days vs " + dayRange(prev.start, prev.end)));
    // Which days are counted, and how fresh they are.
    var pulled = (a.synced && a.synced.wae || {}).at;
    $("live-state").hidden = false;
    $("live-state").toggleAttribute("data-live", d.live && d.synced_today);
    $("live-state").textContent = !d.live ? "Complete" + (pulled ? " · synced " + stamp(pulled) : "")
      : d.synced_today ? "Live · synced " + stamp(pulled)
      : "Not synced today" + (pulled ? " · last " + stamp(pulled) : "");
    // Today before its first sync: nothing below the charts is known yet.
    $("main").toggleAttribute("data-unsynced", today && !d.synced_today);
    $("relay-note").hidden = d.scope !== "public";
    $("empty").hidden = !d.empty;
    renderArchive(a);
    renderKpis(d);
    renderTrend("trend-a", m.series, state.series.a);
    renderTrend("trend-b", m.series, state.series.b);
    renderFunnel(d.funnel);
    renderWebsite(m.website);
    renderActions(m.website.funnel_actions);
    renderDownloads(m.downloads, m.fleet, m.website.store_clicks, m.app_downloads);
    renderFleet(m.fleet, d.today);
    renderRelay(m.relay, d.live);
    renderRetention(m.relay.retention);
    renderX(d);
    renderDiscovery(m.discovery, d.github_live, d.search_through);
    renderFoot(d, a);
  }

  function renderArchive(a) {
    var t;
    if (a.r2_last_sync) t = "R2 · " + num(a.r2_archived_days) + "d";
    else if (a.db_exists) t = "Local · " + num(a.db_days) + "d";
    else t = "No store";
    $("archive").textContent = t;
    if (a.r2_last_sync) $("archive").title = "Last R2 archive " + stamp(a.r2_last_sync);
    else $("archive").removeAttribute("title");
  }

  // Stars synced after the window's last full day: "today", or the day they count from
  // while the store's last full day is older than yesterday.
  function liveStars(n, from) {
    return n > 0 ? "+" + num(n) + (from === state.data.today ? " today" : " since " + shortDay(from)) : "";
  }

  // How a count of the X account moved, from the day it is measured from: in the window's own
  // words when that is the evening before, `eve`.
  function xChange(n, from, eve, words) {
    if (!isNum(n)) return "";
    return signed(n, 0, "") + " " + (from === eve ? words : "since " + shortDay(from));
  }
  function xFollowersSub(k, d) {
    var today = d.days === "today";
    if (!k.day) return "";
    if (today && k.day !== d.today) return "Not synced today";
    return [xChange(k.gained, k.gained_from, addDays(d.window.start, -1), today ? "today" : "in window"),
      k.gained_live ? xChange(k.gained_live, k.live_from, addDays(d.today, -1), "today") : ""].filter(Boolean).join(" · ") || "Counting since " + shortDay(k.day);
  }

  // A live window's change compares its full days only, never the part of today it holds.
  function windowWords(d) { return "vs prior " + num(d.previous_window.days) + "d"; }

  function deltaOf(k) {
    if (k.key === "fleet_mau") {
      // Monthly actives come from calendar-month buckets: the comparable change is the
      // average daily active installs over the two equal windows.
      if (k.dau_avg_previous === 0 && isNum(k.dau_avg) && k.dau_avg > 0) return { text: "+" + num(k.dau_avg) + " new", dir: "up", what: "avg/d " };
      if (!isNum(k.dau_avg_delta_pct)) return null;
      return { text: signed(k.dau_avg_delta_pct, 1, "%"), dir: k.dau_avg_delta_pct > 0 ? "up" : k.dau_avg_delta_pct < 0 ? "down" : "flat", what: "avg/d " };
    }
    if (k.kind === "pct") {
      if (!isNum(k.delta_pp)) return null;
      return { text: signed(k.delta_pp, 1, " pp"), dir: k.delta_pp > 0 ? "up" : k.delta_pp < 0 ? "down" : "flat" };
    }
    if (k.previous === 0 && k.compared > 0) return { text: "+" + num(k.compared) + " new", dir: "up" };
    if (!isNum(k.delta_pct)) return null;
    return { text: signed(k.delta_pct, 1, "%"), dir: k.delta_pct > 0 ? "up" : k.delta_pct < 0 ? "down" : "flat" };
  }

  // Homebrew's cask fetches from releases.pill.dev too: part of the figure, never on top of it.
  // A narrow tile breaks its line before this, never inside.
  function viaHomebrew(n) { return n > 0 ? num(n) + "\u00a0via\u00a0Homebrew" : ""; }

  function kpiSub(k, d) {
    var today = d.days === "today";
    if (k.key === "x_followers") return xFollowersSub(k, d);
    if (today && (k.key === "fleet_mau" ? k.dau_avg : k.key === "stars" ? k.gained : k.key === "hub_d30" ? 0 : k.current) === null) return "Not synced today";
    switch (k.key) {
      case "visitor_days": return "Daily unique sum";
      case "intent": return num(k.install_copies) + " copies · " + num(k.download_clicks) + " desktop /dl · " + pct(k.download_conversion) + " conv" +
        (isNum(k.email_links_sent) && k.email_links_sent > 0 ? " · " + num(k.email_links_sent) + " emailed" : "");
      // Each person once a day, as in visitor-days: a longer period adds its days up.
      case "downloads": return [today ? "" : "Daily unique sum", viaHomebrew(k.homebrew)].filter(Boolean).join(" · ");
      case "fleet_mau": return (k.mau_period ? monthName(k.mau_period) + " · " : "") + num(k.dau_avg) + (today ? " today" : " avg/d");
      case "stars": return today ? (k.gained > 0 ? "+" : "") + num(k.gained) + " today" : [(k.gained > 0 ? "+" : "") + num(k.gained) + " in window", liveStars(k.gained_live, k.live_from)].filter(Boolean).join(" · ");
      case "remote_mau": return isNum(k.devices_per_hub) ? num(k.devices_per_hub) + " dev/hub" : null;
      case "hub_d30": return num(k.eligible) + " eligible";
      default: return null;
    }
  }

  function renderKpis(d) {
    var box = clear($("kpis"));
    box.classList.toggle("kpis-no-delta", d.days === "all");
    d.kpis.forEach(function (k) {
      var delta = deltaOf(k);
      var value = k.kind === "pct" ? pct(k.current) : num(k.current);
      var sub = kpiSub(k, d);
      var line = null;
      if (d.days === "today") { // part of a day has no fair change: yesterday, for reference
        var y = k.key === "fleet_mau" ? k.dau_avg_previous : k.previous;
        line = el("span", { class: "kpi-delta" }, "Yesterday ", el("b", null, k.kind === "pct" ? pct(y) : num(y)), k.key === "fleet_mau" ? " daily" : "");
      } else if (d.days !== "all") { // "All" has no earlier period to compare with
        line = delta ? el("span", { class: "kpi-delta", "data-dir": delta.dir }, el("b", null, delta.text), " " + (delta.what || "") + windowWords(d))
          : el("span", { class: "kpi-delta" }, DASH + " ", el("span", { class: "sr" }, "nothing to compare "), windowWords(d));
      }
      box.appendChild(el("div", { class: "kpi" },
        el("span", { class: "kpi-label" }, k.label),
        el("span", { class: "kpi-value" }, value),
        line,
        sub ? el("span", { class: "kpi-sub" }, sub) : null));
    });
  }

  // --- line chart -----------------------------------------------------------------------
  function niceStep(max, ticks) {
    var raw = max / ticks, mag = Math.pow(10, Math.floor(Math.log10(raw)));
    var f = raw / mag;
    var nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
    var step = nice * mag;
    return step < 1 ? 1 : step; // counts: integer ticks
  }

  // Width of the widest y tick label, measured in the chart's own tick style.
  var TICK_GAP = 8;
  function tickWidth(host, labels) {
    var widest = labels.reduce(function (a, b) { return b.length > a.length ? b : a; }, "");
    var probe = svg("svg", { width: 0, height: 0, "aria-hidden": "true", style: { position: "absolute" } },
      svg("text", { class: "tick" }, widest));
    host.appendChild(probe);
    var w = 0;
    try { w = probe.firstChild.getComputedTextLength(); } catch (e) { w = 0; }
    host.removeChild(probe);
    return w > 0 ? w : widest.length * 7; // not laid out yet: estimate 11px digits
  }

  // full: the last full day of a live window. The days after it are still being collected:
  // their stretch is dashed and ends in a hollow dot. A day with no count has no point, and no
  // line runs across it. level: a count as of each day (followers), which has no total.
  function lineChart(host, series, label, full, level) {
    clear(host);
    var W = Math.max(host.clientWidth || 0, 240), H = Math.max(host.clientHeight || 0, 160);
    var vals = series.map(function (p) { return isNum(p[1]) ? p[1] : 0; });
    var max = vals.length ? Math.max.apply(null, vals) : 0;
    var step = niceStep(max > 0 ? max : 4, 4);
    var top = Math.max(step * 4, Math.ceil(max / step) * step);
    if (top <= max) top += step;
    var ticks = [];
    for (var tv = 0; tv <= top + 1e-9; tv += step) ticks.push(tv);
    // The left pad fits the widest tick, so the labels start at the card's text edge
    // whether the axis reads 4 or 100,000.
    var padL = Math.ceil(tickWidth(host, ticks.map(num))) + TICK_GAP, padR = 12, padT = 10, padB = 26;
    var iw = W - padL - padR, ih = H - padT - padB;
    var read = series.filter(function (p) { return isNum(p[1]); });
    var total = level ? (read.length ? read[read.length - 1][1] : null) : vals.reduce(function (s, v) { return s + v; }, 0);
    var summary = label + ", " + (series.length ? shortDay(series[0][0]) + " to " + shortDay(series[series.length - 1][0]) : "no days") +
      (level ? ", last " : ", total ") + num(total) + ", peak " + num(max);
    var root = svg("svg", { viewBox: "0 0 " + W + " " + H, role: "img", "aria-label": summary, tabindex: series.length ? 0 : null });
    var y = function (v) { return padT + ih - (v / top) * ih; };
    var x = function (i) { return series.length <= 1 ? padL + iw / 2 : padL + (i * iw) / (series.length - 1); };
    var grid = svg("g", { class: "grid" });
    ticks.forEach(function (t) {
      var yy = y(t);
      if (t > 0) grid.appendChild(svg("line", { x1: padL, x2: W - padR, y1: yy, y2: yy }));
      grid.appendChild(svg("text", { class: "tick", x: padL - TICK_GAP, y: yy + 4, "text-anchor": "end" }, num(t)));
    });
    root.appendChild(grid);
    root.appendChild(svg("line", { class: "base", x1: padL, x2: W - padR, y1: y(0), y2: y(0) }));
    if (!series.length) {
      root.appendChild(svg("text", { class: "empty-note", x: padL + iw / 2, y: padT + ih / 2, "text-anchor": "middle" }, "No days in this window"));
      host.appendChild(root);
      return;
    }
    // x labels: up to 6, evenly spaced, ends pulled inside
    var n = series.length, count = Math.min(n, W < 420 ? 4 : 6);
    var idx = [];
    for (var k = 0; k < count; k++) {
      var i = count === 1 ? 0 : Math.round((k * (n - 1)) / (count - 1));
      if (idx.indexOf(i) < 0) idx.push(i);
    }
    idx.forEach(function (i, j) {
      var anchor = n === 1 ? "middle" : j === 0 ? "start" : j === idx.length - 1 ? "end" : "middle";
      root.appendChild(svg("text", { class: "tick", x: x(i), y: H - 6, "text-anchor": anchor }, shortDay(series[i][0])));
    });
    var isPart = function (i) { return !!full && series[i][0] > full; };
    var at = function (i) { return x(i).toFixed(1) + "," + y(vals[i]).toFixed(1); };
    var runs = [];
    series.forEach(function (p, i) {
      if (!isNum(p[1])) return;
      if (i && isNum(series[i - 1][1])) runs[runs.length - 1].push(i); else runs.push([i]);
    });
    runs.forEach(function (run) {
      var whole = run.filter(function (i) { return !isPart(i); }), end = run[run.length - 1];
      if (whole.length > 1) {
        var line = whole.map(at).join(" ");
        root.appendChild(svg("polygon", { class: "area", points: x(whole[0]).toFixed(1) + "," + y(0) + " " + line + " " + x(whole[whole.length - 1]).toFixed(1) + "," + y(0) }));
        root.appendChild(svg("polyline", { class: "line", points: line }));
      }
      if (isPart(end) && run.length > 1) root.appendChild(svg("polyline", { class: "line part", points: run.slice(Math.max(whole.length - 1, 0)).map(at).join(" ") }));
      if (run.length === 1 || isPart(end)) root.appendChild(svg("circle", { class: isPart(end) ? "dot part" : "dot", cx: x(end), cy: y(vals[end]), r: 4 }));
    });
    var cursor = svg("line", { class: "cursor", y1: padT, y2: padT + ih, visibility: "hidden" });
    var dot = svg("circle", { class: "dot", r: 4, visibility: "hidden" });
    root.appendChild(cursor); root.appendChild(dot);
    var hit = svg("rect", { x: padL, y: padT, width: iw, height: ih, fill: "transparent" });
    root.appendChild(hit);
    host.appendChild(root);
    var tip = el("div", { class: "tip", hidden: true });
    var said = el("div", { class: "sr", "aria-live": "polite" });
    host.appendChild(tip); host.appendChild(said);
    var cur = n - 1;
    function show(i, announce) {
      cur = Math.max(0, Math.min(n - 1, i));
      var cx = x(cur), cy = y(vals[cur]);
      cursor.setAttribute("x1", cx); cursor.setAttribute("x2", cx); cursor.setAttribute("visibility", "visible");
      var has = isNum(series[cur][1]);
      dot.setAttribute("cx", cx); dot.setAttribute("cy", cy); dot.setAttribute("visibility", has ? "visible" : "hidden");
      clear(tip);
      var part = !has ? " not synced" : isPart(cur) ? " so far" : "";
      append(tip, [el("span", null, shortDay(series[cur][0]) + part), num(series[cur][1])]);
      tip.hidden = false;
      var sx = host.clientWidth / W, sy = host.clientHeight / H;
      var left = Math.max(48, Math.min(host.clientWidth - 48, cx * sx));
      tip.style.left = left + "px"; tip.style.top = Math.max(0, cy * sy - 10) + "px";
      if (announce) said.textContent = longDay(series[cur][0]) + part + ": " + num(series[cur][1]) + " " + label.toLowerCase();
    }
    function hide() {
      cursor.setAttribute("visibility", "hidden"); dot.setAttribute("visibility", "hidden"); tip.hidden = true;
    }
    root.addEventListener("pointermove", function (ev) {
      var r = root.getBoundingClientRect();
      var px = ((ev.clientX - r.left) / r.width) * W;
      show(n === 1 ? 0 : Math.round(((px - padL) / iw) * (n - 1)), false);
    });
    root.addEventListener("pointerleave", function () { if (document.activeElement !== root) hide(); });
    root.addEventListener("focus", function () { show(cur, true); });
    root.addEventListener("blur", hide);
    root.addEventListener("keydown", function (ev) {
      var j = null;
      if (ev.key === "ArrowRight") j = cur + 1;
      else if (ev.key === "ArrowLeft") j = cur - 1;
      else if (ev.key === "Home") j = 0;
      else if (ev.key === "End") j = n - 1;
      else if (ev.key === "PageUp") j = cur - 7;
      else if (ev.key === "PageDown") j = cur + 7;
      if (j === null) return;
      ev.preventDefault();
      show(j, true);
    });
  }

  function redrawTrends() {
    if (!state.data) return;
    renderTrend("trend-a", state.data.metrics.series, state.series.a);
    renderTrend("trend-b", state.data.metrics.series, state.series.b);
  }

  function renderTrend(cardId, series, key) {
    var card = $(cardId), data = (series && series[key]) || [], d = state.data;
    // Today's chart leads up to it with the days before: the total is the window's alone.
    var own = data.filter(function (p) { return isNum(p[1]) && p[0] >= d.window.start; });
    // Followers are a count as of a day, not one day's own: their net change, never a sum.
    var level = key === "x_followers";
    var net = level ? d.kpis.filter(function (k) { return k.key === key; })[0].gained : null;
    var total = own.length ? own.reduce(function (s, p) { return s + p[1]; }, 0) : null;
    var t = clear(card.querySelector("[data-total]"));
    append(t, [d.days === "today" ? "Today " : level ? "Net " : key === "hubs" ? "Hub-days " : "Total ",
      el("b", null, isNum(net) ? signed(net, 0, "") : level ? DASH : num(total))]);
    lineChart(card.querySelector("[data-chart]"), data, SERIES[key], d.live && !level ? d.through_day : null, level);
  }

  // --- bar lists -------------------------------------------------------------------------
  function track(ratio) {
    var r = isNum(ratio) ? Math.max(0, Math.min(1, ratio)) : 0;
    // Percent widths and no viewBox: the round ends stay round at any width.
    return svg("svg", { class: "track", "aria-hidden": "true", focusable: "false" },
      svg("rect", { class: "bg", x: 0, y: 0, width: "100%", height: "100%", rx: 5 }),
      r > 0 ? svg("rect", { class: "fg", x: 0, y: 0, width: Math.max(1, r * 100).toFixed(2) + "%", height: "100%", rx: 5 }) : null);
  }

  function bars(id, items, labelKey, valueKey, opts) {
    opts = opts || {};
    var list = clear($(id));
    list.classList.toggle("bars-ratio", !!opts.ratioKey);
    var rows = (items || []).filter(function (x) { return isNum(x[valueKey]); });
    if (!rows.length) { list.appendChild(el("li", { class: "dim" }, el("span", { class: "lbl" }, opts.empty || "None in this window"))); return; }
    var max = opts.max || Math.max.apply(null, rows.map(function (x) { return x[valueKey]; })) || 1;
    rows.forEach(function (x) {
      var lbl = x[labelKey] === null || x[labelKey] === undefined || x[labelKey] === "" ? "unknown" : String(x[labelKey]);
      var ratio = opts.ratioKey ? x[opts.ratioKey] : x[valueKey] / max;
      list.appendChild(el("li", null,
        el("span", { class: "lbl", title: lbl }, opts.labels && opts.labels[lbl] ? opts.labels[lbl] : lbl),
        track(ratio),
        el("span", { class: "val" }, opts.ratioKey ? pct(x[opts.ratioKey]) : num(x[valueKey]),
          opts.ratioKey ? el("small", null, num(x[valueKey])) : null)));
    });
  }

  var WORDS = { Channel: "txt", Engine: "txt", Metric: "txt" }; // columns of words read from the left, as the first does
  function table(id, head, rows, emptyText) {
    var t = clear($(id));
    var thead = el("thead", null, el("tr", null, head.map(function (h) { return el("th", { scope: "col", class: WORDS[h] }, h); })));
    var tbody = el("tbody");
    if (!rows.length) tbody.appendChild(el("tr", { class: "none" }, el("td", { colspan: head.length }, emptyText || "None in this window")));
    rows.forEach(function (r) { tbody.appendChild(el("tr", null, r.map(function (c, i) { return el("td", { class: WORDS[head[i]] }, c); }))); });
    t.appendChild(thead); t.appendChild(tbody);
  }

  function renderFunnel(steps) {
    var list = clear($("funnel"));
    var max = Math.max.apply(null, steps.map(function (s) { return s.value || 0; }).concat([1]));
    steps.forEach(function (s, i) {
      var prev = i ? steps[i - 1].value : null;
      // Stages count different things (clicks, visitor-days, installs), so a step can
      // exceed the one before: shown as a multiple rather than a share over 100%.
      var ratio = i && prev && isNum(s.value) ? s.value / prev : null;
      var conv = i === 0 ? "" : ratio > 1 ? times(ratio) : pct(ratio);
      list.appendChild(el("li", null,
        el("span", { class: "stage" }, el("b", null, s.stage), el("span", null, s.detail)),
        track((s.value || 0) / max),
        el("span", { class: "n" }, num(s.value)),
        el("span", { class: "conv", title: i ? "Share of the step before" : null },
          i ? el("span", { class: "sr" }, "of the step before: ") : null, conv)));
    });
  }

  function renderWebsite(w) {
    fill("engaged", "Avg engaged ", el("b", null, secs(w.engaged_avg_ms)));
    bars("scroll", w.scroll_funnel.map(function (s) { return { depth: s.depth + "%", sessions: s.sessions, rate: s.rate }; }),
      "depth", "sessions", { ratioKey: "rate" });
    table("referrers", ["Host", "Pageviews"], w.top_referrers.map(function (x) { return [x.referrer_host, num(x.events)]; }));
    table("ctas", ["Target", "Clicks"], w.top_ctas.map(function (x) { return [x.target, num(x.events)]; }));
    table("utm", ["Source", "Pageviews", "Visitor-days"], w.top_utm_sources.map(function (x) { return [x.utm_source, num(x.events), num(x.sessions)]; }));
    table("inbound", ["Link", "Clicks", "Pageviews", "Downloads", "Email links"], (w.inbound_links || []).map(function (x) {
      return ["/" + x.slug, num(x.clicks), num(x.pageviews), num(x.downloads), num(x.email_links)];
    }));
    table("inbound-campaigns", ["Link", "Channel", "Clicks", "Pageviews", "Downloads", "Email links"], (w.inbound_campaigns || []).map(function (x) {
      return [x.path, x.channel, num(x.clicks), num(x.pageviews), num(x.downloads), num(x.email_links)];
    }));
  }

  // Funnel actions: every pair of source and campaign together, or one of them with every defined
  // action, zeros included. Filters work on the loaded window; nothing is fetched again.
  function pairKey(x) { return JSON.stringify([x.source, x.campaign]); }
  function pairName(x) {
    if (!x.source && !x.campaign) return "Untagged";
    return (x.source || "no source") + " / " + (x.campaign || "no campaign");
  }
  function renderActions(fa) {
    fa = fa || { actions: [], campaigns: [], totals: [], rows: [], campaigns_total: 0 };
    var pick = $("fa-campaign");
    // A campaign that is not in this window falls back to all of them.
    if (!fa.campaigns.some(function (c) { return pairKey(c) === state.fa.pair; })) state.fa.pair = "";
    clear(pick).appendChild(el("option", { value: "" }, "All campaigns"));
    fa.campaigns.forEach(function (c) { pick.appendChild(el("option", { value: pairKey(c) }, pairName(c))); });
    pick.value = state.fa.pair;
    var one = state.fa.pair ? JSON.parse(state.fa.pair) : null;
    function mine(x) { return (!one || (x.source === one[0] && x.campaign === one[1])) && (!state.fa.os || x.os === state.fa.os); }

    var totals = fa.totals.filter(mine);
    function sum(k) { return totals.reduce(function (n, t) { return n + t[k]; }, 0); }
    var box = clear($("fa-totals"));
    [["Short-link visits", "short_link_visits"], ["Home views", "home_views"], ["All page views", "page_views"],
      ["Download requests", "download_requests"], ["Emails accepted", "emails_accepted"]].forEach(function (f) {
      box.appendChild(el("div", null, el("dt", null, f[0]), el("dd", null, num(sum(f[1])))));
    });

    var by = {}, order = [];
    function add(source, campaign, a, n) {
      var k = JSON.stringify([source, campaign, a.event, a.target]);
      if (!by[k]) { by[k] = { source: source, campaign: campaign, action: a.action, placement: a.placement, count: 0 }; order.push(k); }
      by[k].count += n;
    }
    if (one) fa.actions.forEach(function (a) { add(one[0], one[1], a, 0); });
    fa.rows.filter(mine).forEach(function (r) { if (!state.fa.page || r.page === state.fa.page) add(r.source, r.campaign, r, r.count); });
    table("funnel-actions", ["Source", "Campaign", "Action", "Placement", "Count"], order.map(function (k) {
      var r = by[k];
      return [r.source || "Untagged", r.campaign || DASH, r.action, r.placement, num(r.count)];
    }), "None in this window");
    Array.prototype.forEach.call($("funnel-actions").querySelectorAll("tbody tr"), function (tr, i) {
      if (order[i] && !by[order[i]].count) tr.className = "dim";
    });

    var notes = [];
    // Only that there were none: a source and a campaign cannot tell where a link was made.
    if ((one || state.fa.os) && !sum("short_link_visits")) notes.push("0 short-link visits for these filters");
    if (state.fa.page) notes.push("Page filter: table only");
    if (fa.campaigns_total > fa.campaigns.length) notes.push("First " + num(fa.campaigns.length) + " of " + num(fa.campaigns_total) + " campaigns");
    fill("fa-note", notes.join(" · ")); $("fa-note").hidden = !notes.length;
  }

  function renderDownloads(dl, f, storeClicks, apps) {
    var r = f.tarball_macos_linux_ratio;
    fill("tarball", "Tarballs · macOS " + num(f.tarball_macos) + " · Linux " + num(f.tarball_linux) + (isNum(r) ? " · ratio " + num(r) : ""));
    var brew = viaHomebrew(dl.homebrew_downloads);
    fill("dl-total", "Total ", el("b", null, num(dl.unique_downloads)), brew ? " · " + brew : null);
    bars("by-os", dl.by_os, "os", "downloads", { labels: OS_NAMES });
    bars("by-arch", dl.by_arch, "arch", "downloads");
    bars("by-format", dl.by_format, "format", "downloads");
    // A count per release asset, whoever fetched it: beside the downloads, never in them.
    fill("gh-files-total", num(dl.github_release_downloads) + " · not in total");
    bars("gh-files", dl.github_release_by_os, "os", "downloads", { labels: OS_NAMES });
    // A visit to an app store's page: beside the downloads as well, a line for each store.
    var stores = clear($("store-clicks"));
    storeClicks.forEach(function (s) {
      stores.appendChild(el("div", { class: "group-h" },
        el("h3", null, s.store + " clicks ", el("code", null, s.via)),
        el("span", { class: "card-total" }, num(s.clicks) + " · not in total")));
    });
    $("brew-wrap").hidden = !dl.homebrew.length;
    table("brew", ["Cask", "30 days", "90 days", "365 days"], dl.homebrew.map(function (b) {
      return [b.cask, num(b.installs_30d), num(b.installs_90d), num(b.installs_365d)];
    }));
    // The mobile app, as its stores count it: never part of the figures above.
    var read = apps.stores.filter(function (x) { return x.last_day; });
    $("stores-wrap").hidden = !read.length;
    table("stores", ["Store", "First-time", "Not split", "Through"], read.map(function (x) {
      return [x.label, x.in_total ? num(x.count) : "—", x.in_total ? "—" : num(x.count), shortDay(x.last_day)];
    }));
  }

  function renderFleet(f, today) {
    var chans = {};
    ["dau", "wau", "mau"].forEach(function (k) { Object.keys(f[k] || {}).forEach(function (c) { chans[c] = 1; }); });
    Object.keys(f.dau_avg || {}).forEach(function (c) { chans[c] = 1; });
    var names = Object.keys(chans).sort();
    var rows = names.map(function (c) {
      function g(k) { return f[k] && f[k][c] ? num(f[k][c].installs) : DASH; }
      return [c, g("dau"), g("wau"), g("mau"), num(f.dau_avg && f.dau_avg[c])];
    });
    if (names.length > 1) rows.push([el("b", null, "Total"), num(f.dau_total), num(f.wau_total), num(f.mau_total), num(f.dau_avg_total)]);
    table("fleet", ["Channel", "Daily", "Weekly", "Monthly", "Avg daily"], rows, "None in this window");
    $("adoption-h").textContent = f.version_adoption_day ? "Version adoption · " + longDay(f.version_adoption_day) + (f.version_adoption_day === today ? " so far" : "") : "Version adoption";
    table("adoption", ["Version", "Channel", "Installs"], f.version_adoption.map(function (v) {
      return [v.version, v.channel, num(v.installs)];
    }), "None in this window");
  }

  function renderRelay(r, live) {
    var facts = [
      [live ? "Today" : "Last full day", num(r.hubs_dau)], ["Weekly", num(r.hubs_wau)], ["Monthly", num(r.hubs_mau)],
      ["Avg daily", num(r.hubs_dau_avg)], ["New hubs", num(r.new_hubs)], ["Tunnels opened", num(r.tunnels_opened)],
      ["Tunnels per pair", times(r.pair_to_tunnel)], ["Devices per hub", num(r.devices_per_hub)]
    ];
    var dl = clear($("relay-facts"));
    facts.forEach(function (f) { dl.appendChild(el("div", null, el("dt", null, f[0]), el("dd", null, f[1]))); });
    var total = (r.intensity || []).reduce(function (s, x) { return s + (x.windows || 0); }, 0);
    bars("intensity", (r.intensity || []).map(function (x) {
      return { bucket: x.bucket, windows: x.windows, share: total ? x.windows / total : 0 };
    }), "bucket", "windows", { ratioKey: "share" });
  }

  function renderRetention(ret) {
    var mode = state.retMode, offs = ret.offsets || [];
    var t = clear($("retention"));
    t.appendChild(el("caption", { class: "sr" }, "Share of hubs active " + (mode === "rate" ? "exactly" : "on or after") + " N days after first seen, by month first seen"));
    t.appendChild(el("thead", null, el("tr", null,
      el("th", { scope: "col" }, "First seen"), el("th", { scope: "col" }, "Hubs"),
      offs.map(function (n) { return el("th", { scope: "col" }, "D" + n); }))));
    var tb = el("tbody");
    var rows = ret.all && ret.all.size ? (ret.cohorts || []).concat([ret.all]) : [];
    rows.forEach(function (c) {
      var isAll = c.cohort === "all";
      var tr = el("tr", { class: isAll ? "all" : null },
        el("th", { scope: "row" }, isAll ? "All" : monthName(c.cohort)), el("td", null, num(c.size)));
      offs.forEach(function (n) {
        var cell = c["d" + n] || {};
        if (!cell.eligible) { tr.appendChild(el("td", { class: "na", title: "0 eligible for D" + n }, DASH)); return; }
        var rate = cell[mode];
        var kept = mode === "rate" ? cell.retained : cell.retained_on_or_after;
        // Tints stop at 30% so the figure keeps body-text contrast in both themes.
        var alpha = isNum(rate) ? 0.03 + 0.27 * Math.max(0, Math.min(1, rate)) : 0;
        tr.appendChild(el("td", {
          class: "cell", style: { "--a": alpha.toFixed(3) },
          title: num(kept) + " of " + num(cell.eligible) + " hubs"
        }, pct(rate)));
      });
      tb.appendChild(tr);
    });
    if (!rows.length) {
      tb.appendChild(el("tr", { class: "none" }, el("td", { colspan: offs.length + 2 }, "No cohort yet")));
    }
    t.appendChild(tb);
    var cap = [];
    if (ret.excluded_initial_day) cap.push("Excl. first relay day " + longDay(ret.excluded_initial_day));
    // A live window's rates stop at the last full day: a day N still under way is no miss.
    if (state.data.live) cap.push("Rates through " + longDay(ret.as_of));
    $("ret-caption").textContent = cap.join(" · "); $("ret-caption").hidden = !cap.length;
  }

  function renderX(d) {
    var x = d.metrics.discovery.x, now = d.x_live, eve = addDays(d.window.start, -1);
    var words = d.days === "today" ? "today" : "in window";
    var followers = d.kpis.filter(function (k) { return k.key === "x_followers"; })[0];
    if (now.captured_at) fill("x-synced", "Last synced ", el("b", null, stamp(now.captured_at)));
    else fill("x-synced", "Not synced yet");
    var read = x.content_days < d.window.days ? " · " + num(x.content_days) + " of " + num(d.window.days) + " days" : "";
    var box = clear($("x-facts"));
    [["Followers", now.followers, xFollowersSub(followers, d)],
      ["Posts", now.posts_total, xChange(x.posts_total_gained, x.posts_total_from, eve, words)],
      ["Impressions", x.impressions, "Content" + read],
      ["Profile visits", x.profile_visits, isNum(x.new_follows) ? num(x.new_follows) + " new follows" : ""]
    ].forEach(function (f) {
      box.appendChild(el("div", null, el("dt", null, f[0]), el("dd", null, num(f[1])), el("dd", { class: "sub" }, f[2])));
    });
    // X counts more than these four in its total: each bar is its share of that.
    fill("x-engagements", "Total ", el("b", null, num(x.engagements)));
    bars("x-kinds", [["Likes", x.likes], ["Replies", x.replies], ["Reposts", x.reposts], ["Bookmarks", x.bookmarks]].map(function (r) {
      return { kind: r[0], count: r[1] };
    }), "kind", "count", { max: x.engagements, empty: "No snapshot in this window" });
    // What X counts as promoted: beside the Content panel's impressions, never in them.
    $("x-promoted-wrap").hidden = !(x.promoted_impressions > 0);
    fill("x-promoted", num(x.promoted_impressions) + " · not in Content");
  }

  function renderDiscovery(d, live, through) {
    var spd = d.stars_per_day;
    // Today alone has no daily average: its own count.
    if (state.data.days === "today") fill("star-rate", el("b", null, (d.new_stars > 0 ? "+" : "") + num(d.new_stars)), " today");
    else fill("star-rate", el("b", null, isNum(spd) && spd > 0 && spd < 1 ? spd.toFixed(2) : num(spd)), " stars/d",
      live.new_stars > 0 ? " · " + liveStars(live.new_stars, live.from_day) : null);
    // Stars as last synced, today included; the other columns are the window's.
    var repos = Object.keys(live.repos).sort();
    table("repos", ["Repository", "Stars", "Gained", "Views", "Clones", "Cloners"], repos.map(function (name) {
      var v = (d.github_repos || {})[name] || {}, tr = (d.github_traffic || {})[name] || {};
      var views = tr.views || {}, clones = tr.clones || {};
      return [name, num(live.repos[name]), num(v.stars_gained), num(views.count), num(clones.count), num(clones.daily_uniques)];
    }), "None tracked yet");
    table("gh-refs", ["Referrer", "Views", "Uniques"], (d.github_top_referrers || []).map(function (x) {
      return [x.referrer, num(x.count), num(x.uniques)];
    }));
    var s = d.search || {};
    var engines = [["gsc", "Google"], ["bing", "Bing"]].filter(function (e) { return s[e[0]]; });
    table("engines", ["Engine", "Clicks", "Impressions", "CTR", "Brand clicks"], engines.map(function (e) {
      // An engine with nothing reported for these days yet: unknown, not 0.
      var v = through[e[0]] >= state.data.window.start ? s[e[0]] : {};
      return [e[1], num(v.clicks), num(v.impressions), pct(v.ctr), num(v.brand_clicks)];
    }));
    // Search engines report days late: how far each one's figures reach.
    fill("search-through", engines.map(function (e) {
      return e[1] + (through[e[0]] ? " to " + shortDay(through[e[0]]) : " no data");
    }).join(" · "));
    var q = [];
    engines.forEach(function (e) { (s[e[0]].top_queries || []).forEach(function (x) { q.push([x.query, e[1], x.clicks, x.impressions]); }); });
    q.sort(function (a, b) { return (b[2] - a[2]) || (b[3] - a[3]); });
    table("queries", ["Query", "Engine", "Clicks", "Impressions"], q.slice(0, 10).map(function (r) { return [r[0], r[1], num(r[2]), num(r[3])]; }));
  }

  function renderFoot(d, a) {
    var parts = [];
    var r = a.last_run;
    if (r) {
      // Where each source stands, not what the last run (often of a few sources) took in.
      var skipped = sourceNames(a.sources, "skipped"), failed = sourceNames(a.sources, "error");
      parts.push("Snapshot " + stamp(r.finished_at || r.started_at) + (r.finished ? "" : " · unfinished") +
        " · " + num(sourceNames(a.sources, "ok").length) + " ok" + (skipped.length ? " · skipped: " + skipped.join(", ") : "") +
        (failed.length ? " · failed: " + failed.join(", ") : ""));
    } else {
      parts.push("No snapshot yet");
    }
    if (a.earliest_day) parts.push("Store " + dayRange(a.earliest_day, a.latest_day) + " · " + num(a.db_days) + "d");
    parts.push("X (@pilldotdev) " + (d.x_live.captured_at ? stamp(d.x_live.captured_at) : "not synced yet"));
    parts.push("Read " + stamp(d.generated_at));
    var f = clear($("foot"));
    parts.forEach(function (p) { f.appendChild(el("span", null, p)); });
  }

  // X is read by hand, not by a sync: here only when that failed. The footer says when it was.
  function sourceNames(list, status) {
    return (list || []).filter(function (x) { return x.status === status && (x.name !== "x" || status === "error"); }).map(function (x) { return x.name; });
  }

  // --- sync ---------------------------------------------------------------------------------
  function sync() {
    var b = $("sync");
    b.disabled = true; b.textContent = "Syncing…";
    notice("");
    getJSON("/api/sync", { method: "POST", headers: { "X-Pill-Growth": "1" } }).then(function (res) {
      var skipped = sourceNames(res.sources, "skipped"), failed = sourceNames(res.sources, "error");
      var tail = skipped.length ? " · skipped: " + skipped.join(", ") : "";
      if (failed.length) notice("Synced · failed: " + failed.join(", ") + tail, "error");
      else notice("Synced" + tail);
      return load();
    }).catch(function (e) {
      notice(e.status === 409 ? "Sync already running" : "Sync failed · " + e.message, "error");
    }).then(function () {
      b.disabled = false; b.textContent = "Sync now";
    });
  }

  // --- theme ----------------------------------------------------------------------------------
  function applyThemeButton() {
    var t = document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
    var other = t === "light" ? "dark" : "light";
    var b = $("theme");
    b.textContent = other === "light" ? "Light" : "Dark";
    b.setAttribute("aria-label", "Switch to " + other + " theme");
  }
  function toggleTheme() {
    var t = document.documentElement.getAttribute("data-theme") === "light" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", t);
    try { localStorage.setItem("pill-growth-theme", t); } catch (e) { /* storage off */ }
    applyThemeButton();
  }

  // --- investor report drawer -----------------------------------------------------------------
  var reportTimer = null, reportSeq = 0;
  var md = { key: null, text: null, pending: null }; // Markdown for the current report

  function today() { return (state.data && state.data.today) || dayStr(Date.now()); }
  // Quick ranges end on the last complete UTC day; dates can still be picked up to today.
  function lastFull() { return (state.data && state.data.through_day) || addDays(today(), -1); }

  function preset(kind) {
    var t = lastFull(), c = today(), y = +c.slice(0, 4), mo = +c.slice(5, 7) - 1;
    if (kind === "30") return [addDays(t, -29), t];
    if (kind === "90") return [addDays(t, -89), t];
    if (kind === "mtd") return [t.slice(0, 8) + "01", t]; // taste-skill-ignore: first day of the month
    var q = Math.floor(mo / 3), start = q === 0 ? Date.UTC(y - 1, 9, 1) : Date.UTC(y, (q - 1) * 3, 1);
    var end = Date.UTC(y, q * 3, 1) - 86400000;
    return [dayStr(start), dayStr(end)];
  }

  function reportParams(fmt, extra) {
    var p = new URLSearchParams();
    p.set("from", $("r-from").value); p.set("to", $("r-to").value); p.set("format", fmt);
    var title = $("r-title").value.trim(), note = $("r-note").value.trim();
    if (title) p.set("title", title);
    if (note) p.set("note", note);
    Object.keys(extra || {}).forEach(function (k) { p.set(k, extra[k]); });
    return "/api/investor-report?" + p.toString();
  }

  function reportValid() {
    var f = $("r-from"), t = $("r-to"), ok = /^\d{4}-\d{2}-\d{2}$/.test(f.value) && /^\d{4}-\d{2}-\d{2}$/.test(t.value);
    var order = ok && f.value <= t.value;
    var span = ok ? (parseDay(t.value) - parseDay(f.value)) / 86400000 + 1 : 0;
    f.setAttribute("aria-invalid", ok && order ? "false" : "true");
    t.setAttribute("aria-invalid", ok && order ? "false" : "true");
    if (!ok) return "From and To needed";
    if (!order) return "To is before From";
    if (span > 366) return "366 days at most";
    return null;
  }

  function setReportActions(enabled) {
    ["r-json", "r-csv"].forEach(function (id) {
      var a = $(id);
      a.setAttribute("aria-disabled", enabled ? "false" : "true");
      if (enabled) a.href = reportParams(id === "r-json" ? "json" : "csv", { download: "1" });
      else a.removeAttribute("href");
    });
    $("r-print").disabled = !enabled;
    $("r-copy").disabled = !enabled;
  }

  function refreshReport() {
    var seq = ++reportSeq, box = $("r-frame").parentNode, bad = reportValid();
    Array.prototype.forEach.call(document.querySelectorAll("[data-preset]"), function (b) {
      var r = preset(b.getAttribute("data-preset"));
      b.setAttribute("aria-pressed", r[0] === $("r-from").value && r[1] === $("r-to").value ? "true" : "false");
    });
    if (bad) { box.setAttribute("data-error", bad); setReportActions(false); return; }
    var url = reportParams("html", { embed: "1" });
    $("r-status").textContent = "";
    // One request: the checked HTML goes straight into the frame (srcdoc keeps this
    // page's CSP, and the export has no scripts).
    fetch(url, { credentials: "same-origin", cache: "no-store" }).then(function (r) {
      return r.text().then(function (t) { return { ok: r.ok, text: t }; });
    }).then(function (res) {
      if (seq !== reportSeq) return;
      if (res.ok) {
        box.removeAttribute("data-error");
        $("r-frame").srcdoc = res.text;
        setReportActions(true);
        prefetchMarkdown();
        return;
      }
      var b = null;
      try { b = JSON.parse(res.text); } catch (e) { b = null; }
      box.setAttribute("data-error", (b && b.error) || "Report failed");
      setReportActions(false);
    }).catch(function () {
      if (seq === reportSeq) { box.setAttribute("data-error", "Report failed"); setReportActions(false); }
    });
  }

  function scheduleReport() {
    clearTimeout(reportTimer);
    reportTimer = setTimeout(refreshReport, 350);
  }

  function prefetchMarkdown() {
    var key = reportParams("md");
    if (md.key === key) return md.pending;
    md = { key: key, text: null, pending: null };
    md.pending = fetch(key, { credentials: "same-origin", cache: "no-store" }).then(function (r) {
      return r.text().then(function (t) { if (!r.ok) throw new Error("not ok"); return t; });
    }).then(function (t) { if (md.key === key) md.text = t; return t; });
    md.pending.catch(function () { if (md.key === key) md.key = null; });
    return md.pending;
  }

  function copiedOk() {
    var b = $("r-copy");
    b.textContent = "Copied";
    $("r-status").textContent = "Markdown copied";
    setTimeout(function () { b.textContent = "Copy Markdown"; }, 2000);
  }
  function copyFailed() { $("r-status").textContent = "Copy failed"; }

  function textareaCopy(text) {
    var ta = el("textarea", { readonly: "", style: { position: "fixed", left: "-9999px" } });
    ta.value = text;
    $("report").appendChild(ta); ta.select();
    var ok = false;
    try { ok = document.execCommand("copy"); } finally { ta.parentNode.removeChild(ta); }
    if (!ok) throw new Error("copy failed");
  }

  function copyNow(text) {
    // Called inside the click: Safari and iPadOS only allow clipboard writes there.
    function fallback() { try { textareaCopy(text); copiedOk(); } catch (e) { copyFailed(); } }
    if (navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(copiedOk, fallback);
    } else {
      fallback();
    }
  }

  function copyMarkdown() {
    var key = reportParams("md");
    if (md.key === key && md.text !== null) { copyNow(md.text); return; }
    var pending = prefetchMarkdown();
    if (navigator.clipboard && navigator.clipboard.write && window.ClipboardItem && window.isSecureContext) {
      // Not loaded yet: hand the clipboard a promise now, inside the gesture.
      var item = new ClipboardItem({ "text/plain": pending.then(function (t) { return new Blob([t], { type: "text/plain" }); }) });
      navigator.clipboard.write([item]).then(copiedOk, function () {
        pending.then(function (t) { textareaCopy(t); }).then(copiedOk, copyFailed);
      });
      return;
    }
    pending.then(function (t) { textareaCopy(t); }).then(copiedOk, copyFailed);
  }

  function printReport() {
    var f = $("r-frame");
    try { f.contentWindow.focus(); f.contentWindow.print(); }
    catch (e) { window.open(reportParams("html"), "_blank", "noopener"); }
  }

  function openReport() {
    if (!$("r-from").value || !$("r-to").value) {
      var r = preset("30"); $("r-from").value = r[0]; $("r-to").value = r[1];
    }
    $("r-from").max = today(); $("r-to").max = today(); // manual picks may include today
    $("report").showModal();
    refreshReport();
  }

  // --- wiring ------------------------------------------------------------------------------------
  function init() {
    var q = new URLSearchParams(location.search);
    if (["today", "7", "30", "90", "365", "all"].indexOf(q.get("days")) >= 0) state.days = q.get("days");
    state.live = q.get("live") === "1";
    if (["public", "all"].indexOf(q.get("scope")) >= 0) state.scope = q.get("scope");
    var mode = radioGroup($("mode"), function (b) { state.live = b.getAttribute("data-live") === "1"; load(); });
    // Today is always live: the switch says so, and keeps the choice for the other periods.
    function showMode() {
      var today = state.days === "today";
      mode.set(function (b) { return (b.getAttribute("data-live") === "1") === (today || state.live); });
      $("mode").querySelector('[data-live="0"]').disabled = today;
    }
    radioGroup($("period"), function (b) { state.days = b.getAttribute("data-days"); showMode(); load(); })
      .set(function (b) { return b.getAttribute("data-days") === state.days; });
    showMode();
    radioGroup($("scope"), function (b) { state.scope = b.getAttribute("data-scope"); load(); })
      .set(function (b) { return b.getAttribute("data-scope") === state.scope; });
    radioGroup($("ret-mode"), function (b) {
      state.retMode = b.getAttribute("data-mode");
      if (state.data) renderRetention(state.data.metrics.relay.retention);
    });
    [["trend-a", "a"], ["trend-b", "b"]].forEach(function (p) {
      radioGroup($(p[0]).querySelector(".seg"), function (b) {
        state.series[p[1]] = b.getAttribute("data-series");
        if (state.data) renderTrend(p[0], state.data.metrics.series, state.series[p[1]]);
      });
    });
    [["fa-campaign", "pair"], ["fa-page", "page"], ["fa-os", "os"]].forEach(function (p) {
      $(p[0]).addEventListener("change", function () {
        state.fa[p[1]] = this.value;
        if (state.data) renderActions(state.data.metrics.website.funnel_actions);
      });
    });
    $("sync").addEventListener("click", sync);
    $("theme").addEventListener("click", toggleTheme);
    applyThemeButton();
    $("open-report").addEventListener("click", openReport);
    // Enter in a field must never close the drawer: only the Close button and Esc do.
    $("report-form").addEventListener("submit", function (ev) { ev.preventDefault(); });
    $("close-report").addEventListener("click", function () { $("report").close(); });
    ["r-from", "r-to", "r-title", "r-note"].forEach(function (id) { $(id).addEventListener("input", scheduleReport); });
    Array.prototype.forEach.call(document.querySelectorAll("[data-preset]"), function (b) {
      b.addEventListener("click", function () {
        var r = preset(b.getAttribute("data-preset"));
        $("r-from").value = r[0]; $("r-to").value = r[1];
        refreshReport();
      });
    });
    $("r-copy").addEventListener("click", copyMarkdown);
    $("r-print").addEventListener("click", printReport);
    var lastW = 0;
    if (window.ResizeObserver) {
      new ResizeObserver(function (entries) {
        var w = Math.round(entries[0].contentRect.width);
        if (w === lastW) return;
        lastW = w;
        redrawTrends();
      }).observe($("main"));
    }
    // Tick widths are measured in the web font: redraw once it has loaded.
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(redrawTrends);
    load();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
