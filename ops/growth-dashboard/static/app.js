// pill.dev growth dashboard: the Growth View's figures and places (view/growth.html), served on this
// machine. No dependencies, no network beyond this origin, no storage beyond the theme choice. Every
// string from the API is set with textContent or a text node: nothing from the server is ever parsed as HTML.
"use strict";
(function () {
  var SVGNS = "http://www.w3.org/2000/svg";
  var NF = new Intl.NumberFormat("en-US");
  var NF1 = new Intl.NumberFormat("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var DASH = "—";
  var MINUS = "−";
  var PERIODS = ["today", "7", "30", "90", "365", "all"];
  var TABS = ["overview", "downloads", "acquisition", "fleet", "social"];
  var OS_NAMES = { macos: "macOS", linux: "Linux", windows: "Windows" };
  // A store's name where there is little room.
  var STORE_SHORT = { google_play: "Play", xiaomi: "GetApps", vivo: "vivo", honor: "HONOR", huawei: "Huawei" };
  var PLATFORMS = { ios: "iOS", android: "Android" };
  // Whose days a store counts in, where it is known. The page's own are UTC.
  var STORE_DAYS = { app_store: "PT", google_play: "PT", fdroid: "UTC" };
  // What each step of the funnel counts: six counts of different things, never shares of one.
  var UNITS = { Discovery: "clicks + views", Website: "visitor-days", Intent: "copies + clicks", Downloads: "daily uniques", Remote: "monthly" };
  // What the chart draws, as the Growth View names it. level: a count as of each day, whose change is
  // its net, never a sum.
  var METRICS = {
    visitors: { label: "Visitors", group: "Website" },
    pageviews: { label: "Pageviews", group: "Website" },
    intent: { label: "Website intent", group: "Website" },
    downloads: { label: "Desktop downloads", group: "Downloads" },
    app_downloads: { label: "Mobile app downloads", group: "Downloads" },
    app_downloads_app_store: { label: "App Store", group: "Mobile by store" },
    app_downloads_google_play: { label: "Google Play", group: "Mobile by store" },
    app_downloads_fdroid: { label: "F-Droid", group: "Mobile by store" },
    app_downloads_xiaomi: { label: "Xiaomi GetApps", group: "Mobile by store" },
    app_downloads_vivo: { label: "vivo V-Appstore", group: "Mobile by store" },
    app_downloads_honor: { label: "HONOR App Market", group: "Mobile by store" },
    app_downloads_huawei: { label: "Huawei AppGallery", group: "Mobile by store" },
    installs: { label: "Active hubs", group: "Product" },
    hubs: { label: "Remote hubs", group: "Product" },
    retention: { label: "Hub retention", group: "Product" },
    stars: { label: "New GitHub stars", group: "Social" },
    x_followers: { label: "X followers", group: "Social", level: true },
    x_impressions: { label: "X impressions", group: "Social" }
  };
  // The tiles: the metric each draws, and the headline it shows. What a name leaves out where there is
  // little room is in braces: read out, not drawn.
  var HEADS = [["visitors", "visitor_days", "Visitors"], ["downloads", "downloads", "Desktop downloads"],
    ["app_downloads", "app_downloads", "Mobile {app }downloads"], ["installs", "fleet_mau", "Confirmed installs"]];
  var PULSE = [["stars", "stars", "GitHub stars"], ["x_followers", "x_followers", "X followers"], ["hubs", "remote_mau", "Remote hubs"],
    ["retention", "hub_d30", "{Hub }D30 retention"], ["intent", "intent", "Website intent{ to download}"]];

  var state = { days: "30", live: false, scope: "public", tab: "overview", retMode: "rate", metric: "downloads", compare: "prior", fa: { pair: "", page: "", os: "" }, data: null, seq: 0, tiles: {} };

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
  // "Mobile {app }downloads": what is in braces is for a screen reader alone.
  function named(label) {
    return label.split(/[{}]/).map(function (t, i) { return !t ? null : i % 2 ? el("span", { class: "sr" }, t) : t; });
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
  // "25–29 Dec", "27 Oct–24 Nov", each end with its year when they differ.
  function dayRange(a, b) {
    if (a === b) return shortDay(a);
    if (a.slice(0, 7) === b.slice(0, 7)) return shortDay(a).split(" ")[0] + "–" + shortDay(b);
    var f = a.slice(0, 4) === b.slice(0, 4) ? shortDay : longDay;
    return f(a) + "–" + f(b);
  }
  function monthName(s) { var p = String(s).split("-"); return MONTHS[+p[1] - 1] ? MONTHS[+p[1] - 1] + " " + p[0] : String(s); }
  // Times are the team's own, UTC+4: "9 Dec 07:16 UAE". With `brief`, a time of today's alone.
  function stamp(iso, brief) {
    if (!iso) return DASH;
    var d = new Date(iso), ahead = 4 * 3600000;
    if (isNaN(d)) return DASH;
    var u = new Date(d.getTime() + ahead).toISOString(), today = dayStr(Date.now() + ahead);
    return (brief && u.slice(0, 10) === today ? "" : shortDay(u.slice(0, 10)) + " ") + u.slice(11, 16) + " UAE";
  }
  function signed(v, digits, suffix) {
    if (v === 0) return (digits ? NF1.format(0) : "0") + suffix;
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

  // What is asked of the server. The address also keeps the place and the chart that are open.
  function query() { return "?days=" + encodeURIComponent(state.days) + "&scope=" + encodeURIComponent(state.scope) + (state.live ? "&live=1" : ""); }
  function keepUrl() {
    var q = query() + (state.tab === "overview" ? "" : "&tab=" + state.tab) + (state.metric === "downloads" ? "" : "&metric=" + state.metric) +
      (state.compare === "prior" ? "" : "&compare=" + state.compare);
    try { history.replaceState(null, "", location.pathname + q); } catch (e) { /* file:// */ }
  }

  function load() {
    var seq = ++state.seq;
    $("main").setAttribute("aria-busy", "true");
    keepUrl();
    return getJSON("/api/overview" + query()).then(function (d) {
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
    var synced = (a.synced && a.synced.wae || {}).at;
    // How fresh the figures are, in one token.
    $("fresh").textContent = d.live && !d.synced_today ? "Not synced today" : synced ? "Synced " + stamp(synced, true) : a.db_exists ? "Not synced" : "No store";
    $("fresh").title = (synced ? "Last sync " + stamp(synced) : "") + (a.r2_last_sync ? " · R2 archive " + stamp(a.r2_last_sync) : "");
    $("unsynced-last").textContent = "Last sync " + stamp(synced);
    renderRange(d);
    renderTabs();
    $("relay-note").hidden = d.scope !== "public";
    $("empty").hidden = !d.empty;
    renderTiles(d);
    renderCanvas(d);
    renderFunnel("snap-funnel", d, false);
    renderMix(d);
    renderApps(d);
    renderDownloads(m.downloads, m.fleet);
    renderFunnel("funnel", d, true);
    renderWebsite(m.website);
    renderActions(m.website.funnel_actions);
    renderConfirmed(d);
    renderFleet(m.fleet, d.today);
    renderRelay(m.relay, d.live);
    renderRetention(m.relay.retention);
    renderX(d);
    renderDiscovery(m.discovery, d.github_live, d.search_through);
    renderFoot(d, a);
  }

  // A line of facts parted by dots, which wrap whole.
  function parts(list) {
    var words = [];
    list.forEach(function (t) { words = words.concat(typeof t === "string" ? t.split(" · ") : t); });
    return el("span", { class: "parts" }, words.filter(Boolean).map(function (t, i) {
      return el("span", null, i ? el("i", null, " · ") : null, t);
    }));
  }

  // The days counted, and once for the whole page what a change is measured against.
  function renderRange(d) {
    var prev = d.previous_window, since = d.counting_from || d.since, w = d.window;
    var same = w.end.slice(0, 4) === d.today.slice(0, 4);
    clear($("range")).appendChild(parts([(same ? dayRange(w.start, w.end) : longDay(w.start) + "–" + longDay(w.end)) + " UTC",
      d.days === "today" ? "vs yesterday" : d.days === "all" ? num(w.days) + " days"
        : prev.comparable === false ? (since ? "counting since " + longDay(since) : "not comparable")
        : (d.live ? num(prev.days) + " full days " : "") + "vs " + dayRange(prev.start, prev.end)]));
  }

  // --- the places ---------------------------------------------------------------------------
  function renderTabs() {
    var d = state.data;
    // Today before its first sync: nothing past the headlines and the chart is known yet.
    var unsynced = !!d && d.days === "today" && !d.synced_today;
    TABS.forEach(function (id) {
      var on = id === state.tab;
      $("t-" + id).setAttribute("aria-selected", on ? "true" : "false");
      $("t-" + id).tabIndex = on ? 0 : -1;
      $("p-" + id).hidden = !on || unsynced && id !== "overview";
    });
    $("snapshot").hidden = unsynced;
    $("unsynced").hidden = !unsynced || state.tab === "overview";
  }
  function openTab(id, focus) {
    if (TABS.indexOf(id) < 0) return;
    if (id !== state.tab) {
      state.tab = id;
      keepUrl();
      renderTabs();
      if (id === "overview") redraw(); // drawn at the width they are shown at
    }
    if (focus) $("t-" + id).focus();
    if ($("tabs").getBoundingClientRect().top < 0) scrollTo(0, 0);
  }

  // --- the tiles ----------------------------------------------------------------------------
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

  function kpiOf(d, key) {
    return key === "app_downloads" ? d.app_kpi : d.kpis.filter(function (k) { return k.key === key; })[0];
  }

  // A live window's change compares its full days only, never the part of today it holds.
  function deltaOf(k) {
    if (k.kind === "pct") return isNum(k.delta_pp) ? { text: signed(k.delta_pp, digits(k.delta_pp), " pp") } : null;
    if (k.previous === 0 && k.compared > 0) return { text: "+" + num(k.compared) + " new" };
    return isNum(k.delta_pct) ? { text: signed(k.delta_pct, digits(k.delta_pct), "%") } : null;
  }
  function digits(change) { return Math.abs(change) >= 100 ? 0 : 1; }

  // Homebrew's cask fetches from releases.pill.dev too: part of the figure, never on top of it.
  function viaHomebrew(n) { return n > 0 ? num(n) + " via Homebrew" : ""; }

  // --- the app stores' days -------------------------------------------------------------------
  // The stores whose first-time counts add up to the total, and the days each was read on: of the
  // window's own `series`, or of the days before it.
  function countedStores(d, series) {
    return d.metrics.app_downloads.stores.filter(function (s) { return s.in_total; }).map(function (s) {
      var read = {};
      (series["app_downloads_" + s.store] || []).forEach(function (p) { if (isNum(p[1])) read[p[0]] = true; });
      return read;
    });
  }

  // Whether a day's count is whole. Today's is still being counted, and a day some store was not read
  // on lacks its share, wherever in the window it falls.
  function wholeDays(d, key, series) {
    if (METRICS[key].level) return function () { return true; };
    var last = lastFullOf(d), counted = key === "app_downloads" ? countedStores(d, series || d.metrics.series) : [];
    return function (day) { return day <= last && counted.every(function (read) { return read[day]; }); };
  }
  function lastFullOf(d) { return d.live ? d.through_day : d.window.end; }

  // Of the window's full days: how many there are, on how many every counted store was read, and the
  // days one store was read on.
  function coverage(d) {
    var last = lastFullOf(d), span = Math.max(Math.round((parseDay(last) - parseDay(d.window.start)) / 86400000) + 1, 0);
    function days(key, is) {
      return (d.metrics.series[key] || []).filter(function (p) { return p[0] >= d.window.start && p[0] <= last && is(p); }).length;
    }
    var whole = wholeDays(d, "app_downloads"), some = d.metrics.app_downloads.stores.some(function (s) { return s.in_total; });
    return { span: span, whole: some ? days("app_downloads", function (p) { return whole(p[0]); }) : 0,
      of: function (store) { return days("app_downloads_" + store, function (p) { return isNum(p[1]); }); } };
  }

  // What a sum of the stores lacks, in one word: nothing when each was read on every day of it.
  function appLack(d) {
    var a = d.metrics.app_downloads, c = coverage(d);
    if (!isNum(a.total) || a.whole) return "";
    return d.live && c.span && c.whole === c.span && a.last_day <= d.through_day ? "to " + shortDay(d.through_day) : "Partial";
  }
  function lackWord(d) {
    var word = appLack(d);
    return word === "Partial" ? el("em", { class: "flag" }, word) : word;
  }
  function appWords(d) {
    var c = coverage(d);
    return c.span ? [appLack(d) === "Partial" ? lackWord(d) : "", num(c.whole) + "/" + num(c.span) + " days complete"] : [lackWord(d)];
  }

  // How far each counted store has reported: they come a day or more late, each at its own pace.
  function storeName(s) { return STORE_SHORT[s.store] || s.label; }
  function storesReach(a) {
    var read = a.stores.filter(function (s) { return s.in_total && s.last_day; });
    return read.length ? read.map(function (s) { return storeName(s) + " to " + shortDay(s.last_day); }) : ["Awaiting sync"];
  }
  function appSub(d) {
    var a = d.metrics.app_downloads, c = coverage(d), partial = appLack(d) === "Partial" && c.span > 0;
    var list = isNum(a.total) ? a.stores.filter(function (s) { return s.in_total && (isNum(s.count) || partial); }).map(function (s) {
      var days = c.of(s.store);
      return storeName(s) + " " + num(s.count) + (partial && days < c.span ? " (" + num(days) + "/" + num(c.span) + " d)" : "");
    }) : storesReach(a);
    return list.concat(a.stores.filter(function (s) { return !s.in_total && isNum(s.count); }).map(function (s) { return storeName(s) + " " + num(s.count) + " not in total"; }));
  }

  // The hubs the update checker confirmed, a calendar month at a time: their hash is new each month,
  // so months are never added up. `lead` is the one a headline stands on: the last one that is over, until
  // a later one has reached it. `other` stands beside it: the running one, or the month before that.
  function installMonths(d) {
    var f = d.metrics.fleet, back = !!f.prior_month && f.lead === f.prior_month.period;
    return { now: f.confirmed, before: f.prior_month, lead: d.metrics.fleet.months.find(function (x) { return x.period === f.lead; }), other: back ? f.confirmed : f.prior_month };
  }
  // The same hubs across months, by a hash that does not rotate; null before there was one. It starts
  // near 0, so it leads the month only once it has reached it: until then only the table of months has it.
  function installsEver(d) { return d.metrics.fleet.cumulative; }
  function everLeads(d) { var ever = installsEver(d); return !!ever && ever.leads; }
  function sinceDay(ever, d) { return "since " + (ever.since_day.slice(0, 4) === d.today.slice(0, 4) ? shortDay : longDay)(ever.since_day); }
  // What every one of these hashes is of, and so what the counts can miss: an address, not a hub.
  var BY_ADDRESS = ["By IP address", "Changed IP counts again", "Shared IP counts once"];
  // "in Dec 2026", of a month still running "in Jan so far". Never the bare month beside a count:
  // "32 Dec" and "Jan 3" are dates.
  function inMonth(m, brief) {
    var name = monthName(m.period);
    return "in " + (m.complete && !brief ? name : name.split(" ")[0]) + (m.complete ? "" : " so far");
  }
  // What the headline's count is of: the month that leads, or every day since there was a lasting hash.
  function installsOf(d, brief) { return everLeads(d) ? sinceDay(installsEver(d), d) : inMonth(installMonths(d).lead, brief); }
  function monthSub(d) {
    var m = installMonths(d), ever = installsEver(d), leads = everLeads(d);
    function count(x, what) { return x && isNum(x.total) ? num(x.total) + what + " " + inMonth(x, true) : ""; }
    // Active on the last day counted, or on the day it names.
    function part(x, key) { return isNum(x[key]) ? num(x[key]) + " " + key + (key === "active" && x.active_day !== x.period_end ? " on " + shortDay(x.active_day) : "") : ""; }
    function all() { return num(ever.total) + " confirmed " + sinceDay(ever, d); }
    // Today leads with today's hubs: of the month's, or of all of them, those and the rest.
    if (d.days !== "today") return leads ? [num(ever.active_7d) + " active in 7d", num(ever.inactive_7d) + " inactive", count(m.now, "")]
      : [part(m.lead, "active"), part(m.lead, "inactive"), count(m.other, "")];
    if (!d.synced_today) return ["Not synced today", leads ? all() : count(m.lead, " confirmed")];
    return leads ? [all(), ever.inactive_1d ? num(ever.inactive_1d) + " inactive" : "", count(m.now, "")]
      : [count(m.now, " confirmed"), m.now.active_day === d.window.end && m.now.inactive ? part(m.now, "inactive") : "", count(m.before, "")];
  }

  function tileSub(k, d) {
    var today = d.days === "today";
    if (k.key === "fleet_mau") return monthSub(d);
    if (k.key === "app_downloads") return appSub(d);
    if (k.key === "x_followers") return [xFollowersSub(k, d)];
    if (today && (k.key === "stars" ? k.gained : k.key === "hub_d30" ? 0 : k.current) === null) return ["Not synced today"];
    switch (k.key) {
      // Each person once a day: a longer period adds its days up.
      case "visitor_days": return [today ? "" : "Daily unique sum", num(kpiOf(d, "pageviews").current) + " pageviews"];
      case "downloads": return [today ? "" : "Daily unique sum", viaHomebrew(k.homebrew)];
      case "intent": return [num(k.install_copies) + (k.install_copies === 1 ? " copy" : " copies"), num(k.download_clicks) + " desktop /dl", pct(k.download_conversion) + " conv",
        k.email_links_sent > 0 ? num(k.email_links_sent) + " emailed" : ""];
      case "stars": return today ? [signed(k.gained, 0, "") + " today"] : [signed(k.gained, 0, "") + " in window", liveStars(k.gained_live, k.live_from)];
      case "remote_mau": return ["monthly", isNum(k.devices_per_hub) ? num(k.devices_per_hub) + " dev/hub" : ""];
      case "hub_d30": return [num(k.eligible) + " eligible"];
      default: return [];
    }
  }

  // Counts as of now, and shares of the last month: what moved is under the figure, in words.
  var STANDING = ["fleet_mau", "stars", "x_followers", "hub_d30"];

  // Beside the figure: its change; of part of a day, yesterday; of stores not all read, that it is a part;
  // of confirmed installs, the month they are of, or the day they count from.
  function tileDelta(k, d) {
    if (d.days === "today") { // part of a day has no fair change: yesterday, for reference
      var before = k.key === "fleet_mau" ? k.dau_avg_previous : k.previous;
      var late = k.key === "app_downloads" && !wholeDays(d, k.key)(d.previous_window.end);
      return !isNum(before) || late || STANDING.indexOf(k.key) >= 0 && k.key !== "fleet_mau" ? null : "yesterday " + num(before);
    }
    if (k.key === "app_downloads" && appLack(d) && !(d.live && isNum(k.delta_pct))) return lackWord(d);
    if (k.key === "fleet_mau") return installsOf(d);
    if (d.days === "all") return null; // no earlier period to compare with
    var c = STANDING.indexOf(k.key) >= 0 && k.key !== "hub_d30" ? null : deltaOf(k);
    return c && el(/^0/.test(c.text) ? "span" : "b", null, c.text);
  }

  // Today leads with today's hubs, as every other figure of Today does: the month's go under it.
  function tileName(t, d) { return t[1] === "fleet_mau" && d.days === "today" ? "Active hubs" : t[2]; }
  function tileValue(k, d) { return k.key === "fleet_mau" && d.days === "today" ? k.dau_avg : k.current; }

  function buildTiles(list, id, cls) {
    list.forEach(function (t) {
      var node = el("button", { type: "button", class: "pick-me " + cls, "data-metric": t[0], "aria-pressed": "false" },
        el("span", { class: "k-lbl" }, named(t[2])),
        el("span", { class: "k-fig" }, el("span", { class: "k-val" }, DASH), el("span", { class: "k-delta" })),
        cls === "head" ? el("span", { class: "spark", "aria-hidden": "true" }) : null,
        el("span", { class: "k-sub" }));
      state.tiles[t[0]] = node;
      $(id).appendChild(node);
    });
    $(id).addEventListener("click", function (ev) {
      var tile = ev.target.closest("button[data-metric]");
      if (tile) pickMetric(tile.getAttribute("data-metric"), true);
    });
  }

  function renderTiles(d) {
    HEADS.concat(PULSE).forEach(function (t) {
      var node = state.tiles[t[0]], k = kpiOf(d, t[1]), val = node.querySelector(".k-val");
      val.textContent = k.kind === "pct" ? pct(k.current) : num(tileValue(k, d));
      append(clear(node.querySelector(".k-lbl")), named(tileName(t, d)));
      val.toggleAttribute("data-empty", val.textContent === DASH);
      val.toggleAttribute("data-long", val.textContent.length > 7);
      append(clear(node.querySelector(".k-delta")), tileDelta(k, d));
      clear(node.querySelector(".k-sub")).appendChild(parts(tileSub(k, d)));
      if (k.key === "fleet_mau") node.title = installsEver(d) ? BY_ADDRESS.join(" · ") : "";
    });
    renderSparks(d);
  }

  // The days a figure adds up, whole ones only: part of a day would read as a fall. All four are on the
  // same days, so one not whole leaves its place empty.
  function renderSparks(d) {
    HEADS.forEach(function (t) {
      var whole = wholeDays(d, t[0]);
      sparkline(state.tiles[t[0]].querySelector(".spark"), pointsOf(d, t[0]).map(function (p) { return whole(p[0]) ? p : [p[0], null]; }));
    });
  }

  // --- the chart ----------------------------------------------------------------------------
  function isMetric(key) { return Object.keys(METRICS).indexOf(key) >= 0; }
  function pointsOf(d, key) { return d.metrics.series[key] || []; }

  // The equal span before, when the dashboard can be held to it. A day a store was not read on is left
  // out of the line: its sum would read as a fall.
  function priorPoints(d, key) {
    var pts = d.previous_series && key !== "retention" && d.days !== "today" && d.days !== "all" ? d.previous_series[key] : null;
    if (!pts) return null;
    var whole = wholeDays(d, key, d.previous_series);
    pts = pts.map(function (p) { return whole(p[0]) ? p : [p[0], null]; });
    return pts.some(function (p) { return isNum(p[1]); }) ? pts : null;
  }

  function storeOf(d, key) {
    return key.indexOf("app_downloads_") ? null : d.metrics.app_downloads.stores.filter(function (s) { return "app_downloads_" + s.store === key; })[0];
  }
  // A store is offered once it was ever read, whatever the period: one chosen stays chosen.
  function metricReady(d, key) {
    var s = storeOf(d, key);
    return !s || !!s.figure;
  }
  // A store's count that is in no total says so wherever it is named, by what was read of it.
  function metricName(d, key) {
    var s = storeOf(d, key);
    return METRICS[key].label + (s && s.figure && !s.in_total ? " (not in total)" : "");
  }

  function fillMetrics(select, d, lead, value) {
    append(clear(select), lead);
    var groups = {};
    Object.keys(METRICS).forEach(function (key) {
      if (!metricReady(d, key)) return;
      var g = METRICS[key].group;
      if (!groups[g]) select.appendChild(groups[g] = el("optgroup", { label: g }));
      groups[g].appendChild(el("option", { value: key }, metricName(d, key)));
    });
    select.value = value;
  }

  function renderCanvas(d) {
    if (!metricReady(d, state.metric)) state.metric = "downloads";
    var prior = priorPoints(d, state.metric), span = "prior " + num(d.previous_window.days) + "d";
    var with_ = state.compare;
    // What this window cannot be set against is no comparison, kept for the windows that can.
    if (with_ === state.metric || (with_ === "prior" ? !prior : !isMetric(with_) || !metricReady(d, with_))) with_ = "none";
    var two = isMetric(with_);
    fillMetrics($("metric"), d, null, state.metric);
    fillMetrics($("compare"), d, [el("option", { value: "none" }, two ? "No comparison" : "Compare"),
      prior ? el("option", { value: "prior" }, "vs " + span) : null], with_);
    Object.keys(state.tiles).forEach(function (key) {
      state.tiles[key].setAttribute("aria-pressed", key === state.metric ? "true" : "false");
    });
    $("canvas").toggleAttribute("data-two", two);
    // In the order they are seen: both pickers over one chart, or each over its own.
    $("canvas").insertBefore($("chart-a"), two ? $("pane-b") : $("chart-b"));
    $("chart-b").hidden = !two;
    $("total-b").hidden = !two;
    var a = renderTrend("a", d, state.metric, with_ === "prior" ? prior : null, span);
    var b = two ? renderTrend("b", d, with_, null, "") : null;
    // Two charts over the same days are read together.
    if (a && b && a.first === b.first && a.n === b.n) {
      a.moved = function (i) { if (i < 0) b.hide(); else b.show(i, false); };
      b.moved = function (i) { if (i < 0) a.hide(); else a.show(i, false); };
    }
  }

  // The figure over a chart. Today's chart leads up to it with the days before: the figure is the
  // window's alone.
  function chartStat(d, key, pts) {
    var own = pts.filter(function (p) { return isNum(p[1]) && p[0] >= d.window.start; }), today = d.days === "today";
    var sum = own.length ? own.reduce(function (s, p) { return s + p[1]; }, 0) : null;
    var top = own.reduce(function (best, p) { return !best || p[1] > best[1] ? p : best; }, null);
    var peak = !today && own.length > 1 && top[1] > 0 ? el("span", null, "Peak ", el("b", null, num(top[1])), " on " + shortDay(top[0])) : null;
    if (METRICS[key].level) {
      var net = kpiOf(d, key).gained;
      return [el("span", null, today ? "Today " : "Net ", el("b", null, isNum(net) ? signed(net, 0, "") : DASH))];
    }
    // Calendar months cannot be compared, the daily averages of two equal windows can.
    if (key === "installs" && !today) {
      var k = kpiOf(d, "fleet_mau");
      var change = d.days === "all" ? "" : k.dau_avg_previous === 0 && k.dau_avg > 0 ? "+" + num(k.dau_avg) + " new"
        : isNum(k.dau_avg_delta_pct) ? signed(k.dau_avg_delta_pct, digits(k.dau_avg_delta_pct), "%") : "";
      return [el("span", null, "Daily average ", el("b", null, num(k.dau_avg)), change ? " " + change : null), peak];
    }
    var total = el("span", null, today ? "Today " : key === "hubs" ? "Hub-days " : "Total ", el("b", null, num(sum)));
    // Of days not all read, how many were: the highest of the rest is no peak.
    if (key === "app_downloads" && sum !== null && appLack(d)) return [total].concat(appWords(d));
    var s = storeOf(d, key), c = s && !today && coverage(d);
    if (c && c.of(s.store) < c.span) return [total, num(c.of(s.store)) + "/" + num(c.span) + " days"];
    return [total, peak];
  }

  // Nothing read of the stores in these days: which, and how far it did report.
  function emptyStore(d, key) {
    var s = storeOf(d, key);
    return s ? ["No " + s.label + " figures in this window", s.last_day ? "Reported to " + shortDay(s.last_day) : "Awaiting sync"]
      : ["No store figures in this window"].concat(storesReach(d.metrics.app_downloads));
  }

  function renderTrend(slot, d, key, prior, span) {
    var host = clear($("chart-" + slot)), stat = clear($("total-" + slot));
    if (key === "retention") return renderCurve(host, stat, d.metrics.relay.retention);
    var pts = pointsOf(d, key);
    stat.appendChild(parts(chartStat(d, key, pts)));
    if (!pts.some(function (p) { return p[1] > 0; })) {
      var read = pts.some(function (p) { return isNum(p[1]); });
      host.appendChild(el("p", { class: "note" }, parts(read ? ["None in this window"] : key.indexOf("app_") === 0 ? emptyStore(d, key)
        : [key.indexOf("x_") === 0 ? "No snapshot in this window" : "Not synced yet"])));
      return null;
    }
    return lineChart(host, pts, metricName(d, key), { whole: wholeDays(d, key), level: METRICS[key].level, prior: prior, span: span,
      partly: key === "app_downloads" ? " partial" : " so far", unknown: key.indexOf("app_") === 0 ? "not reported" : "not synced" });
  }

  // Of the hubs first seen N days ago or more, the share back on day N: days since, not dates.
  function renderCurve(host, stat, ret) {
    var d30 = ret.all.d30, offs = ret.offsets.filter(function (n) { return ret.all["d" + n].eligible; });
    stat.appendChild(parts([el("span", null, "Day 30 ", el("b", null, pct(d30[state.retMode]))), num(d30.eligible) + " eligible"]));
    if (!offs.length) { host.appendChild(el("p", { class: "note" }, "No cohort old enough yet")); return null; }
    return lineChart(host, offs.map(function (n) { return ["Day " + n, ret.all["d" + n][state.retMode] * 100]; }), "Hub retention",
      { level: true, name: function (s) { return s; }, value: function (v) { return NF1.format(v) + "%"; } });
  }

  function redraw() {
    if (!state.data) return;
    renderSparks(state.data);
    renderCanvas(state.data);
  }

  function pickMetric(key, fromTile) {
    if (!isMetric(key)) return;
    if (key !== state.metric) {
      if (state.compare === key) state.compare = state.metric; // set against the metric now chosen: they change places
      state.metric = key;
      keepUrl();
      if (state.data) renderCanvas(state.data);
    }
    if (fromTile) showChart();
  }

  // A tile brings its chart into view, the one already drawn too.
  function showChart() {
    var r = $("canvas").getBoundingClientRect();
    if (r.bottom <= innerHeight && r.top >= 0) return;
    var calm = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    $("canvas").scrollIntoView({ block: "nearest", behavior: calm ? "auto" : "smooth" });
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

  function sparkline(host, pts) {
    clear(host);
    var known = pts.filter(function (p) { return isNum(p[1]); });
    var drawn = known.length > 1 && known.some(function (p) { return p[1] > 0; });
    host.toggleAttribute("data-none", !drawn);
    if (!drawn) return;
    var W = Math.max(host.clientWidth || 0, 80), H = 32, max = Math.max.apply(null, known.map(function (p) { return p[1]; }));
    var root = svg("svg", { viewBox: "0 0 " + W + " " + H, focusable: "false" }), run = [];
    function flush() {
      if (run.length > 1) root.appendChild(svg("polyline", { class: "line", points: run.join(" ") }));
      else if (run.length) root.appendChild(svg("circle", { class: "dot", cx: run[0].split(",")[0], cy: run[0].split(",")[1], r: 2 }));
      run = [];
    }
    pts.forEach(function (p, i) {
      if (!isNum(p[1])) { flush(); return; }
      run.push((2 + i * (W - 4) / (pts.length - 1)).toFixed(1) + "," + (H - 2 - p[1] / max * (H - 4)).toFixed(1));
    });
    flush();
    host.appendChild(root);
  }

  // o.whole: whether a day's count is whole. One that is not (still being counted, or not read of every
  // store) is a dashed stretch to the days beside it, with a hollow dot where it ends or stands alone.
  // A day with no count has no point, and no line runs across it. o.level: a count as of each day (followers), which has no total. o.prior: the days
  // before, day by day under these, named o.span. Answers {show, hide} to read two charts together.
  function lineChart(host, series, label, o) {
    clear(host);
    var name = o.name || shortDay, say = o.value || num, prior = (o.prior || []).slice(0, series.length);
    var W = Math.max(host.clientWidth || 0, 240), H = Math.max(host.clientHeight || 0, 160);
    var vals = series.map(function (p) { return isNum(p[1]) ? p[1] : 0; });
    var max = Math.max.apply(null, vals.concat(prior.map(function (p) { return p[1] || 0; }), [0]));
    var step = niceStep(max > 0 ? max : 4, 4);
    var top = Math.max(step * 4, Math.ceil(max / step) * step);
    var ticks = [];
    for (var tv = 0; tv <= top + 1e-9; tv += step) ticks.push(tv);
    // The left pad fits the widest tick, so the labels start at the card's text edge
    // whether the axis reads 4 or 100,000.
    var padL = Math.ceil(tickWidth(host, ticks.map(num))) + TICK_GAP, padR = prior.length ? 58 : 12, padT = 10, padB = 26;
    var iw = W - padL - padR, ih = H - padT - padB;
    var read = series.filter(function (p) { return isNum(p[1]); });
    var total = o.level ? (read.length ? read[read.length - 1][1] : null) : vals.reduce(function (s, v) { return s + v; }, 0);
    var summary = label + ", " + name(series[0][0]) + " to " + name(series[series.length - 1][0]) +
      (o.level ? ", last " : ", total ") + say(total) + ", peak " + say(Math.max.apply(null, vals));
    var root = svg("svg", { viewBox: "0 0 " + W + " " + H, role: "img", "aria-label": summary, tabindex: 0 });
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
    // x labels: up to 6, evenly spaced, ends pulled inside
    var n = series.length, count = Math.min(n, W < 420 ? 4 : 6);
    // Over a few days a label left out shows: as many as stand evenly.
    if (n <= 14) while (count > 2 && (n - 1) % (count - 1)) count--;
    var idx = [];
    for (var k = 0; k < count; k++) {
      var at = count === 1 ? 0 : Math.round((k * (n - 1)) / (count - 1));
      if (idx.indexOf(at) < 0) idx.push(at);
    }
    idx.forEach(function (i, j) {
      var anchor = n === 1 ? "middle" : j === 0 ? "start" : j === idx.length - 1 ? "end" : "middle";
      root.appendChild(svg("text", { class: "tick", x: x(i), y: H - 6, "text-anchor": anchor }, name(series[i][0])));
    });
    function runsOf(pts) {
      var runs = [];
      pts.forEach(function (p, i) {
        if (!isNum(p[1])) return;
        if (i && isNum(pts[i - 1][1])) runs[runs.length - 1].push(i); else runs.push([i]);
      });
      return runs;
    }
    runsOf(prior).forEach(function (run) {
      root.appendChild(svg("polyline", { class: "line prior", points: run.map(function (i) { return x(i).toFixed(1) + "," + y(prior[i][1]).toFixed(1); }).join(" ") }));
    });
    var isPart = function (i) { return !o.level && !!o.whole && isNum(series[i][1]) && !o.whole(series[i][0]); };
    var spot = function (i) { return x(i).toFixed(1) + "," + y(vals[i]).toFixed(1); };
    runsOf(series).forEach(function (run) {
      // Stretches of one kind, each joined to the next at the day between them.
      var legs = [];
      run.slice(1).forEach(function (i) {
        var part = isPart(i - 1) || isPart(i), leg = legs[legs.length - 1];
        if (leg && leg.part === part) leg.days.push(i); else legs.push({ part: part, days: [i - 1, i] });
      });
      legs.forEach(function (leg) {
        var line = leg.days.map(spot).join(" "), first = leg.days[0], end = leg.days[leg.days.length - 1];
        if (!leg.part && !o.level) root.appendChild(svg("polygon", { class: "area", points: x(first).toFixed(1) + "," + y(0) + " " + line + " " + x(end).toFixed(1) + "," + y(0) }));
        root.appendChild(svg("polyline", { class: leg.part ? "line part" : "line", points: line }));
      });
      run.forEach(function (i, at) {
        var ends = at === run.length - 1, alone = run.length === 1, gap = at > 0 && !ends && !isPart(i - 1) && !isPart(i + 1);
        if (alone || isPart(i) && (ends || gap)) root.appendChild(svg("circle", { class: isPart(i) ? "dot part" : "dot", cx: x(i), cy: y(vals[i]), r: 4 }));
      });
    });
    if (prior.length) {
      var last = prior.filter(function (p) { return isNum(p[1]); }).pop();
      root.appendChild(svg("text", { class: "name", x: W - padR + 8, y: y(last[1]) + 4 }, o.span));
    }
    var cursor = svg("line", { class: "cursor", y1: padT, y2: padT + ih, visibility: "hidden" });
    var dot = svg("circle", { class: "dot", r: 4, visibility: "hidden" });
    root.appendChild(cursor); root.appendChild(dot);
    root.appendChild(svg("rect", { x: padL, y: padT, width: iw, height: ih, fill: "transparent" }));
    host.appendChild(root);
    var tip = el("div", { class: "tip", hidden: true });
    var said = el("div", { class: "sr", "aria-live": "polite" });
    host.appendChild(tip); host.appendChild(said);
    var cur = n - 1, chart = { first: series[0][0], n: n, show: show, hide: hide, moved: null };
    function show(i, announce) {
      cur = Math.max(0, Math.min(n - 1, i));
      var cx = x(cur), cy = y(vals[cur]), has = isNum(series[cur][1]), before = prior[cur];
      cursor.setAttribute("x1", cx); cursor.setAttribute("x2", cx); cursor.setAttribute("visibility", "visible");
      dot.setAttribute("cx", cx); dot.setAttribute("cy", cy); dot.setAttribute("visibility", has ? "visible" : "hidden");
      var part = !has ? " " + o.unknown : isPart(cur) ? o.partly : "";
      append(clear(tip), [el("span", null, name(series[cur][0]) + part), say(series[cur][1]), before ? [el("span", null, shortDay(before[0])), say(before[1])] : null]);
      tip.hidden = false;
      var half = Math.min(tip.offsetWidth / 2, host.clientWidth / 2);
      tip.style.left = Math.max(half, Math.min(host.clientWidth - half, cx * host.clientWidth / W)) + "px";
      tip.style.top = Math.max(0, cy * host.clientHeight / H - 10) + "px";
      if (announce) said.textContent = (o.name ? name(series[cur][0]) : longDay(series[cur][0])) + part + ": " + say(series[cur][1]) + " " + label.toLowerCase() +
        (before ? ", " + longDay(before[0]) + ": " + say(before[1]) : "");
    }
    function hide() {
      cursor.setAttribute("visibility", "hidden"); dot.setAttribute("visibility", "hidden"); tip.hidden = true;
    }
    function move(i, announce) { show(i, announce); if (chart.moved) chart.moved(cur); }
    function leave() { hide(); if (chart.moved) chart.moved(-1); }
    root.addEventListener("pointermove", function (ev) {
      var r = root.getBoundingClientRect();
      var px = ((ev.clientX - r.left) / r.width) * W;
      move(n === 1 ? 0 : Math.round(((px - padL) / iw) * (n - 1)), false);
    });
    root.addEventListener("pointerleave", function () { if (document.activeElement !== root) leave(); });
    root.addEventListener("focus", function () { move(cur, true); });
    root.addEventListener("blur", leave);
    root.addEventListener("keydown", function (ev) {
      var j = { ArrowRight: cur + 1, ArrowLeft: cur - 1, Home: 0, End: n - 1, PageUp: cur - 7, PageDown: cur + 7 }[ev.key];
      if (j === undefined) return;
      ev.preventDefault();
      move(j, true);
    });
    return chart;
  }

  // --- bar lists -------------------------------------------------------------------------
  function track(ratio, dim) {
    var w = isNum(ratio) ? Math.max(0, Math.min(100, ratio * 100)) : 0;
    return el("span", { class: "track" + (dim ? " dim" : ""), "aria-hidden": "true" }, w > 0 ? el("span", { class: "fg", style: { width: w.toFixed(2) + "%" } }) : null);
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
  // The first column's head is the table's name.
  function table(id, head, rows, emptyText) {
    var t = clear($(id));
    var thead = el("thead", null, el("tr", null, head.map(function (h) { return el("th", { scope: "col", class: WORDS[h] }, named(h)); })));
    var tbody = el("tbody");
    if (!rows.length) tbody.appendChild(el("tr", { class: "none" }, el("td", { colspan: head.length }, emptyText || "None in this window")));
    rows.forEach(function (r) { tbody.appendChild(el("tr", { class: r.dim ? "dim" : null }, (r.cells || r).map(function (c, i) { return el("td", { class: WORDS[head[i]] }, c); }),
      r.rest ? el("td", { class: "rest", colspan: head.length - r.cells.length }, r.rest) : null)); });
    t.appendChild(thead); t.appendChild(tbody);
  }

  var STEPS = { Downloads: "Desktop downloads", "Active fleet": "Confirmed installs", Remote: "Remote hubs" };
  function renderFunnel(id, d, details) {
    var list = clear($(id)), steps = d.funnel;
    var max = Math.max.apply(null, steps.map(function (s) { return s.value || 0; }).concat([1]));
    steps.forEach(function (s) {
      list.appendChild(el("li", null,
        el("span", { class: "stage" }, el("b", null, STEPS[s.stage] || s.stage), details ? el("span", null, parts([s.detail])) : null),
        track((s.value || 0) / max),
        el("span", { class: "n" }, num(s.value)),
        details ? null : el("span", { class: "unit" }, s.stage === "Active fleet" ? installsOf(d, true) : UNITS[s.stage])));
    });
  }

  function facts(id, list) {
    var dl = clear($(id));
    list.forEach(function (f) {
      dl.appendChild(el("div", null, el("dt", null, f[0]), el("dd", null, f[1]), f.length > 2 ? el("dd", { class: "sub" }, f[2] ? parts([f[2]]) : null) : null));
    });
  }

  function renderWebsite(w) {
    fill("engaged", "Avg engaged ", el("b", null, secs(w.engaged_avg_ms)));
    bars("scroll", w.scroll_funnel.map(function (s) { return { depth: s.depth + "%", sessions: s.sessions, rate: s.rate }; }),
      "depth", "sessions", { ratioKey: "rate" });
    table("referrers", ["Top referrers", "Pageviews"], w.top_referrers.map(function (x) { return [x.referrer_host, num(x.events)]; }));
    table("ctas", ["Top CTAs", "Clicks"], w.top_ctas.map(function (x) { return [x.target, num(x.events)]; }));
    table("utm", ["UTM sources", "Views", "Visitors"], w.top_utm_sources.map(function (x) { return [x.utm_source, num(x.events), num(x.sessions)]; }));
    // /dl: clicks for a desktop file on pill.dev. Who asked, not who downloaded.
    table("inbound", ["{Inbound }Links", "Clicks", "Views", "/dl", "Emails"], (w.inbound_links || []).map(function (x) {
      return ["/" + x.slug, num(x.clicks), num(x.pageviews), num(x.downloads), num(x.email_links)];
    }));
    table("inbound-campaigns", ["{Inbound }Campaigns", "Channel", "Clicks", "Views", "/dl", "Emails"], (w.inbound_campaigns || []).map(function (x) {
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
    facts("fa-totals", [["Short-link visits", "short_link_visits"], ["Home views", "home_views"], ["All page views", "page_views"],
      ["Download requests", "download_requests"], ["Emails accepted", "emails_accepted"]].map(function (f) { return [f[0], num(sum(f[1]))]; }));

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
    clear($("fa-note")).appendChild(parts(notes)); $("fa-note").hidden = !notes.length;
  }

  // Two counts as parts of one bar.
  function shareBar(counts) {
    return el("div", { class: "share", "aria-hidden": "true" }, counts.map(function (n, i) {
      return n > 0 ? el("span", { "data-b": i ? "" : null, style: { flex: n + " 1 0px" } }) : null;
    }));
  }
  // A whole and its two parts, each [name, count, what it is], over the bar they share. One of them
  // unknown, there is no bar: the part that is known would fill it.
  function renderSplit(id, cells) {
    var host = clear($(id));
    cells.forEach(function (c, i) {
      host.appendChild(el("div", null,
        el("div", { class: "k-lbl" }, i ? el("span", { class: "key", "data-b": i > 1 ? "" : null, "aria-hidden": "true" }) : null, el("b", null, c[0])),
        el("div", { class: "k-fig" }, el("span", { class: "k-val", "data-empty": isNum(c[1]) ? null : "", "data-long": num(c[1]).length > 6 ? "" : null }, num(c[1]))),
        el("div", { class: "k-sub" }, c[2])));
    });
    if (cells.every(function (c) { return isNum(c[1]); })) host.appendChild(shareBar([cells[1][1], cells[2][1]]));
  }

  // Desktop beside mobile: downloads, not people, so always the two of them.
  function renderMix(d) {
    var dl = d.metrics.downloads, a = d.metrics.app_downloads, both = d.metrics.combined_downloads, host = clear($("mix"));
    // Set side by side only when the stores were read on every day. Each says what it counts.
    var whole = a.whole && both.total > 0;
    [["Desktop", "daily unique", dl.unique_downloads], ["Mobile", "first-time", a.total]].forEach(function (m, i) {
      host.appendChild(el("div", null,
        el("div", { class: "k-lbl" }, whole ? el("span", { class: "key", "data-b": i ? "" : null, "aria-hidden": "true" }) : null, el("b", null, m[0]), " " + m[1]),
        el("div", { class: "k-fig" }, el("span", { class: "k-val", "data-empty": isNum(m[2]) ? null : "" }, num(m[2])),
          el("span", { class: "k-delta" }, !isNum(m[2]) ? null : whole ? pct(m[2] / both.total) : i ? lackWord(d) : null))));
    });
    if (whole) host.appendChild(shareBar([both.desktop, both.mobile]));
    // One scale for both lists: a bar is as long as its count, whichever side it stands on.
    var read = a.stores.filter(function (s) { return isNum(s.count); }), counted = read.filter(function (s) { return s.in_total; });
    var max = Math.max.apply(null, dl.by_os.map(function (x) { return x.downloads; }).concat(counted.map(function (s) { return s.count; }), [1]));
    bars("mix-desktop", dl.by_os, "os", "downloads", { labels: OS_NAMES, max: max });
    bars("mix-mobile", counted, "label", "count", { max: max, empty: parts(storesReach(a)) });
    var apart = read.filter(function (s) { return !s.in_total; });
    $("mix-apart").hidden = !apart.length;
    clear($("mix-apart")).appendChild(parts(apart.map(function (s) { return s.label + " " + num(s.count); }).concat("not in total")));
  }

  // The mobile app as its stores count it, then who only looked at a store's page.
  function renderApps(d) {
    var a = d.metrics.app_downloads;
    clear($("app-total")).appendChild(parts([el("span", null, "First-time ", el("b", null, num(a.total)))].concat(isNum(a.total) ? appWords(d) : storesReach(a))));
    function known(s) { return !!s.last_day || isNum(s.count); }
    var rows = a.stores.filter(known).concat(a.stores.filter(function (s) { return !known(s); }));
    var max = Math.max.apply(null, rows.map(function (s) { return s.count || 0; }).concat([1]));
    // Under a store's name: what its figure is, and on how many of the window's days it was read, in its
    // own days. Under the day it reaches: how far that is behind the last full one.
    var cover = coverage(d);
    function behind(s) { return s.last_day ? Math.round((parseDay(d.through_day) - parseDay(s.last_day)) / 86400000) : 0; }
    table("stores", ["Store", "", "Downloads", "Redownloads", "Updates", "Reported to"], rows.map(function (s) {
      if (!known(s)) return { dim: true, cells: [s.label], rest: "Awaiting sync" };
      var basis = STORE_DAYS[s.store] ? STORE_DAYS[s.store] + " days" : "days";
      return { dim: !s.in_total, cells: [
        [s.label, el("small", null, parts([PLATFORMS[s.platform], cover.span ? num(cover.of(s.store)) + "/" + num(cover.span) + " " + basis : basis,
          s.in_total ? "first-time" : "may include updates", s.in_total ? "" : "not in total"]))],
        isNum(s.count) ? track(s.count / max, !s.in_total) : null, num(s.count), num(s.redownloads), num(s.updates),
        [s.last_day ? shortDay(s.last_day) : DASH, behind(s) > 0 ? el("small", null, num(behind(s)) + "d behind") : null]] };
    }));
    // On a phone a store's downloads and the day it reaches are what fits.
    Array.prototype.forEach.call($("stores").rows, function (tr) {
      if (tr.cells.length < 6) return;
      [1, 3, 4].forEach(function (i) { tr.cells[i].classList.add("prio2"); });
      tr.cells[1].classList.add("bar-cell");
    });

    var clicks = d.metrics.website.store_clicks, sum = clicks.reduce(function (n, c) { return n + c.clicks; }, 0);
    $("clicks-wrap").hidden = !clicks.length;
    clear($("clicks-total")).appendChild(parts([num(sum) + (sum === 1 ? " click" : " clicks"), "not in total"]));
    facts("clicks", clicks.map(function (c) { return [[c.store + " ", el("code", null, c.via)], num(c.clicks)]; }));
  }

  function renderDownloads(dl, f) {
    clear($("dl-total")).appendChild(parts([el("span", null, "Daily unique sum ", el("b", null, num(dl.unique_downloads))), viaHomebrew(dl.homebrew_downloads)]));
    bars("by-os", dl.by_os, "os", "downloads", { labels: OS_NAMES });
    bars("by-arch", dl.by_arch, "arch", "downloads");
    bars("by-format", dl.by_format, "format", "downloads");
    var r = f.tarball_macos_linux_ratio;
    clear($("tarball")).appendChild(parts(["Tarballs", "macOS " + num(f.tarball_macos), "Linux " + num(f.tarball_linux), isNum(r) ? "ratio " + num(r) : ""]));
    // A count per release asset, whoever fetched it: beside the downloads, never in them.
    clear($("gh-files-total")).appendChild(parts([num(dl.github_release_downloads), "not in total"]));
    bars("gh-files", dl.github_release_by_os, "os", "downloads", { labels: OS_NAMES });
    $("brew-wrap").hidden = !dl.homebrew.length;
    table("brew", ["Homebrew installs", "30d", "90d", "365d"], dl.homebrew.map(function (b) {
      return [b.cask, num(b.installs_30d), num(b.installs_90d), num(b.installs_365d)];
    }));
  }

  // A month as a row: its name and what it is, its count, those active on its last day or the one named, the rest.
  function monthRow(x, tag) {
    return [[monthName(x.period), tag ? " " : null, tag ? el("small", null, tag) : null], num(x.total),
      [num(x.active), x.active_day && x.active_day !== x.period_end ? el("small", null, shortDay(x.active_day)) : null], num(x.inactive), num(x.avg_daily)];
  }

  function renderConfirmed(d) {
    var m = installMonths(d), on = m.lead.active_day, ever = installsEver(d), leads = everLeads(d);
    clear($("confirmed-by")).appendChild(parts(ever ? BY_ADDRESS : ["Resets monthly"]));
    renderSplit("confirmed-now", leads ? [["Confirmed", ever.total, "since " + longDay(ever.since_day)], ["Active", ever.active_7d, "last 7 days"], ["Inactive", ever.inactive_7d, "over 7 days ago"]]
      : [["Confirmed", m.lead.total, inMonth(m.lead)], ["Active", m.lead.active, on ? "on " + shortDay(on) : ""],
        ["Inactive", m.lead.inactive, on ? "earlier " + inMonth(m.lead, true).replace(" so far", "") : ""]]);
    // The window's months. Under them, a tone back, the one row that is no month of it: the count across
    // months, active over its own days, until it leads; then the last whole month before it began.
    var base = leads ? d.metrics.fleet.baseline : null;
    var rows = d.metrics.fleet.months.filter(function (x) { return !base || x.period !== base.period; }).map(function (x) { return monthRow(x, x.complete ? "" : "so far"); });
    if (base) rows.push({ dim: true, cells: monthRow(base, "baseline") });
    else if (ever && !leads) rows.push({ dim: true, cells: [sinceDay(ever, d).replace("since", "Since"), num(ever.total), [num(ever.active_7d), el("small", null, "in 7d")], num(ever.inactive_7d), DASH] });
    table("months", [ever && !leads ? "Period" : "Month", "Confirmed", "Active", "Inactive", "Avg/d"], rows);
  }

  function renderFleet(f, today) {
    var chans = {};
    ["dau", "wau", "mau", "dau_avg"].forEach(function (k) { Object.keys(f[k] || {}).forEach(function (c) { chans[c] = 1; }); });
    var names = Object.keys(chans).sort();
    var rows = names.map(function (c) {
      // The month's column has its name: another month's count is not its own.
      function g(k) { var v = f[k] && f[k][c]; return v && (k !== "mau" || v.period === f.confirmed.period) ? num(v.installs) : DASH; }
      return [c, g("dau"), g("wau"), g("mau"), num(f.dau_avg && f.dau_avg[c])];
    });
    if (names.length > 1) rows.push([el("b", null, "Total"), num(f.dau_total), num(f.wau_total), num(f.mau_total), num(f.dau_avg_total)]);
    // The month by its name: a new one has fewer hubs than the week it starts in.
    table("fleet", ["Channel", "Daily", "Weekly", inMonth(f.confirmed).replace("in ", ""), "Avg/d"], rows);
    $("adoption-date").textContent = f.version_adoption_day ? longDay(f.version_adoption_day) + (f.version_adoption_day === today ? " so far" : "") : "";
    table("adoption", ["Version", "Channel", "Hubs"], f.version_adoption.map(function (v) {
      return [v.version, v.channel, num(v.installs)];
    }));
  }

  function renderRelay(r, live) {
    facts("relay-facts", [
      [live ? "Today" : "Last full day", num(r.hubs_dau)], ["Weekly", num(r.hubs_wau)], ["Monthly", num(r.hubs_mau)],
      ["Daily average", num(r.hubs_dau_avg)], ["New hubs", num(r.new_hubs)], ["Tunnels", num(r.tunnels_opened)],
      ["Tunnels per pair", times(r.pair_to_tunnel)], ["Devices per hub", num(r.devices_per_hub)]
    ]);
    // A remote hub keeps its hash from month to month: these never start over.
    var ever = r.confirmed_all_time;
    renderSplit("relay-ever", [["All-time", ever.total, ever.since ? "since " + longDay(ever.since) : ""],
      ["Active", ever.active_7d, "last 7 days"], ["Inactive", ever.inactive_7d, "over 7 days ago"]]);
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
      tb.appendChild(el("tr", { class: "none" }, el("td", { class: "na", colspan: offs.length + 2 }, "No cohort yet")));
    }
    t.appendChild(tb);
    var cap = [];
    if (ret.excluded_initial_day) cap.push("Excl. first relay day " + longDay(ret.excluded_initial_day));
    // A live window's rates stop at the last full day: a day N still under way is no miss.
    if (state.data.live) cap.push("Rates through " + longDay(ret.as_of));
    clear($("ret-caption")).appendChild(parts(cap)); $("ret-caption").hidden = !cap.length;
  }

  function renderX(d) {
    var x = d.metrics.discovery.x, now = d.x_live, eve = addDays(d.window.start, -1);
    var words = d.days === "today" ? "today" : "in window";
    $("x-synced").textContent = now.captured_at ? "Synced " + stamp(now.captured_at) : "Not synced yet";
    var read = x.content_days < d.window.days ? " · " + num(x.content_days) + " of " + num(d.window.days) + " days" : "";
    facts("x-facts", [["Followers", num(now.followers), xFollowersSub(kpiOf(d, "x_followers"), d)],
      ["Posts", num(now.posts_total), xChange(x.posts_total_gained, x.posts_total_from, eve, words)],
      ["Impressions", num(x.impressions), "Content" + read],
      ["Profile visits", num(x.profile_visits), isNum(x.new_follows) ? num(x.new_follows) + " new follows" : ""]
    ]);
    // X counts more than these four in its total: each bar is its share of that.
    fill("x-engagements", "Total ", el("b", null, num(x.engagements)));
    bars("x-kinds", [["Likes", x.likes], ["Replies", x.replies], ["Reposts", x.reposts], ["Bookmarks", x.bookmarks]].map(function (r) {
      return { kind: r[0], count: r[1] };
    }), "kind", "count", { max: x.engagements, empty: "No snapshot in this window" });
    // What X counts as promoted: beside the Content panel's impressions, never in them.
    $("x-promoted-wrap").hidden = !(x.promoted_impressions > 0);
    clear($("x-promoted")).appendChild(parts([num(x.promoted_impressions), "not in Content"]));
  }

  function renderDiscovery(d, live, through) {
    var spd = d.stars_per_day;
    // Today alone has no daily average: its own count.
    if (state.data.days === "today") fill("star-rate", el("b", null, signed(d.new_stars, 0, "")), " today");
    else clear($("star-rate")).appendChild(parts([el("span", null, el("b", null, isNum(spd) && spd > 0 && spd < 1 ? spd.toFixed(2) : num(spd)), " stars/d"),
      live.new_stars > 0 ? liveStars(live.new_stars, live.from_day) : ""]));
    // Stars as last synced, today included; the other columns are the window's.
    var repos = Object.keys(live.repos).sort();
    table("repos", ["Repo", "Stars", "Gained", "Views", "Clones", "Cloners"], repos.map(function (name) {
      var v = (d.github_repos || {})[name] || {}, tr = (d.github_traffic || {})[name] || {};
      var views = tr.views || {}, clones = tr.clones || {};
      return [name.split("/").pop(), num(live.repos[name]), num(v.stars_gained), num(views.count), num(clones.count), num(clones.daily_uniques)];
    }), "None tracked yet");
    table("gh-refs", ["Referrers, 14d", "Views", "Uniques"], (d.github_top_referrers || []).map(function (x) {
      return [x.referrer, num(x.count), num(x.uniques)];
    }));
    var s = d.search || {}, rows = [];
    var engines = [["gsc", "Google"], ["bing", "Bing"]].filter(function (e) { return s[e[0]]; });
    engines.forEach(function (e) {
      // An engine with nothing reported for these days yet: unknown, not 0.
      var v = through[e[0]] >= state.data.window.start ? s[e[0]] : {};
      rows.push([e[1], num(v.clicks), num(v.impressions), pct(v.ctr), num(v.brand_clicks)]);
      // Inside Google's own figures, never on top of them.
      if (e[0] === "gsc") {
        var ai = v === s.gsc && state.data.search_ai || {};
        rows.push({ dim: true, cells: ["of which AI Overview", num(ai.clicks), num(ai.impressions), pct(ai.ctr), ""] });
      }
    });
    table("engines", ["Engine", "Clicks", "Impr.", "CTR", "Brand"], rows);
    // Search engines report days late: how far each one's figures reach.
    clear($("search-through")).appendChild(parts(engines.map(function (e) {
      return e[1] + (through[e[0]] ? " to " + shortDay(through[e[0]]) : " no data");
    })));
    var q = [];
    engines.forEach(function (e) { (s[e[0]].top_queries || []).forEach(function (x) { q.push([x.query, e[1], x.clicks, x.impressions]); }); });
    q.sort(function (a, b) { return (b[2] - a[2]) || (b[3] - a[3]); });
    table("queries", ["Top queries", "Engine", "Clicks", "Impr."], q.slice(0, 10).map(function (r) { return [r[0], r[1], num(r[2]), num(r[3])]; }));
  }

  function renderFoot(d, a) {
    var line = [];
    var r = a.last_run;
    if (r) {
      // Where each source stands, not what the last run (often of a few sources) took in.
      var skipped = sourceNames(a.sources, "skipped"), failed = sourceNames(a.sources, "error");
      line.push("Snapshot " + stamp(r.finished_at || r.started_at) + (r.finished ? "" : " · unfinished") +
        " · " + num(sourceNames(a.sources, "ok").length) + " ok" + (skipped.length ? " · skipped: " + skipped.join(", ") : "") +
        (failed.length ? " · failed: " + failed.join(", ") : ""));
    } else {
      line.push("No snapshot yet");
    }
    if (a.earliest_day) line.push("Store " + dayRange(a.earliest_day, a.latest_day) + " · " + num(a.db_days) + "d" + (a.r2_last_sync ? " · R2 " + num(a.r2_archived_days) + "d" : ""));
    line.push("X (@pilldotdev) " + (d.x_live.captured_at ? stamp(d.x_live.captured_at) : "not synced yet"));
    line.push("Read " + stamp(d.generated_at));
    var f = clear($("foot"));
    line.forEach(function (p) { f.appendChild(parts([p])); });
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
      b.disabled = false; b.textContent = "Sync";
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
  // One report answers one set of inputs: from the edit on, until its own is drawn, nothing is exported.
  function dropReport(said) {
    clearTimeout(reportTimer);
    reportSeq++;
    setReportActions(false);
    $("r-frame").parentNode.toggleAttribute("data-stale", true);
    $("r-status").textContent = said;
  }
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
    dropReport("Updating…");
    var seq = reportSeq, box = $("r-frame").parentNode, bad = reportValid();
    Array.prototype.forEach.call(document.querySelectorAll("[data-preset]"), function (b) {
      var r = preset(b.getAttribute("data-preset"));
      b.setAttribute("aria-pressed", r[0] === $("r-from").value && r[1] === $("r-to").value ? "true" : "false");
    });
    if (bad) { box.setAttribute("data-error", bad); $("r-status").textContent = ""; return; }
    var url = reportParams("html", { embed: "1" });
    // One request: the checked HTML goes straight into the frame (srcdoc keeps this
    // page's CSP, and the export has no scripts).
    fetch(url, { credentials: "same-origin", cache: "no-store" }).then(function (r) {
      return r.text().then(function (t) { return { ok: r.ok, text: t }; });
    }).then(function (res) {
      if (seq !== reportSeq) return;
      if (res.ok) {
        box.removeAttribute("data-error");
        box.removeAttribute("data-stale");
        $("r-status").textContent = "";
        $("r-frame").srcdoc = res.text;
        setReportActions(true);
        prefetchMarkdown();
        return;
      }
      var b = null;
      try { b = JSON.parse(res.text); } catch (e) { b = null; }
      box.setAttribute("data-error", (b && b.error) || "Report failed");
      $("r-status").textContent = "";
    }).catch(function () {
      if (seq === reportSeq) { box.setAttribute("data-error", "Report failed"); $("r-status").textContent = ""; }
    });
  }

  function scheduleReport() {
    dropReport("Changed · Updating…");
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
    if (PERIODS.indexOf(q.get("days")) >= 0) state.days = q.get("days");
    state.live = q.get("live") === "1";
    if (["public", "all"].indexOf(q.get("scope")) >= 0) state.scope = q.get("scope");
    if (TABS.indexOf(q.get("tab")) >= 0) state.tab = q.get("tab");
    if (isMetric(q.get("metric"))) state.metric = q.get("metric");
    if (isMetric(q.get("compare")) || q.get("compare") === "none") state.compare = q.get("compare");
    buildTiles(HEADS, "heads", "head");
    buildTiles(PULSE, "pulse", "beat");
    renderTabs();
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
      if (!state.data) return;
      renderRetention(state.data.metrics.relay.retention);
      renderCanvas(state.data);
    });
    $("metric").addEventListener("change", function () { pickMetric(this.value, false); });
    $("compare").addEventListener("change", function () {
      state.compare = this.value;
      keepUrl();
      if (state.data) renderCanvas(state.data);
    });
    $("tabs").addEventListener("click", function (ev) {
      var tab = ev.target.closest("button[data-tab]");
      if (tab) openTab(tab.getAttribute("data-tab"), false);
    });
    $("tabs").addEventListener("keydown", function (ev) {
      var at = TABS.indexOf(state.tab), n = TABS.length;
      var to = { ArrowRight: (at + 1) % n, ArrowLeft: (at - 1 + n) % n, Home: 0, End: n - 1 }[ev.key];
      if (to === undefined) return;
      ev.preventDefault();
      openTab(TABS[to], true);
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-goto]"), function (b) {
      b.addEventListener("click", function () { openTab(b.getAttribute("data-goto"), true); scrollTo(0, 0); });
    });
    // 1 to 5 open a place, r reads the figures again; never while something is typed or chosen.
    document.addEventListener("keydown", function (ev) {
      if (ev.defaultPrevented || ev.repeat || ev.metaKey || ev.ctrlKey || ev.altKey || $("report").open) return;
      if (ev.target.closest && ev.target.closest("input, textarea, select")) return;
      if (/^[1-5]$/.test(ev.key)) openTab(TABS[+ev.key - 1], false);
      else if (ev.key === "r" || ev.key === "R") load();
      else return;
      ev.preventDefault();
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
        redraw();
      }).observe($("main"));
    }
    // Tick widths are measured in the web font: redraw once it has loaded.
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(redraw);
    load();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
