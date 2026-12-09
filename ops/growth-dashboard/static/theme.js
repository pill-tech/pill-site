// Runs before first paint (loaded without defer in <head>): applies the saved or system
// theme so the page never flashes the wrong one. External file because the CSP forbids
// inline scripts.
(function () {
  var t = null;
  // ?theme=dark|light forces a theme for this load only (QA, shared links); not saved.
  var m = /[?&]theme=(dark|light)(?:&|$)/.exec(location.search);
  if (m) t = m[1];
  if (!t) { try { t = localStorage.getItem("pill-growth-theme"); } catch (e) { /* storage off */ } }
  if (t !== "light" && t !== "dark") {
    t = window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches
      ? "light" : "dark";
  }
  document.documentElement.setAttribute("data-theme", t);
})();
