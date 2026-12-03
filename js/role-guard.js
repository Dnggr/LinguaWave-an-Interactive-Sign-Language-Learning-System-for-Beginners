// Load as a plain synchronous <script> in <head> on every pages/ page (not index.html). Routing only, not security: firestore.rules is the real lock.
// Keep ADMIN_EMAIL in sync with js/admin-auth.js, index.html (LW_ADMIN_EMAIL) and firestore.rules.
(function () {
  "use strict";

  var ADMIN_EMAIL = "linguawave.project@gmail.com";
  var SESSION_KEY = "lw_session";

  // Resolve targets relative to THIS script so it works from any folder.
  var base = document.currentScript && document.currentScript.src;
  if (!base) return;
  var ADMIN_HOME = new URL("../pages/admin-dashboard.html", base).href;
  var LEARNER_HOME = new URL("../pages/dashboard.html", base).href;
  var LOGIN_PAGE = new URL("../index.html", base).href;

  var page = (location.pathname.split("/").pop() || "index.html").toLowerCase();
  var isAdminPage = page.indexOf("admin-") === 0;
  var redirecting = false;

  function cachedEmail() {
    try {
      var raw = localStorage.getItem(SESSION_KEY);
      var u = raw ? JSON.parse(raw) : null;
      return u && u.email ? String(u.email).toLowerCase() : "";
    } catch (e) {
      return "";
    }
  }

  function go(url) {
    if (redirecting) return;
    if (location.href.split("#")[0] === url) return;
    redirecting = true;
    location.replace(url);
  }

  // authKnown = true once Firebase has reported its state (lwauth-ready).
  function check(authKnown) {
    if (redirecting) return;
    var email = cachedEmail();
    var isAdmin = email === ADMIN_EMAIL.toLowerCase();

    if (isAdmin && !isAdminPage) return go(ADMIN_HOME);          // admin -> admin only
    if (email && !isAdmin && isAdminPage) return go(LEARNER_HOME); // learner -> out of admin
    if (!email && authKnown && isAdminPage) return go(LOGIN_PAGE); // signed out -> login
  }

  check(false);
  window.addEventListener("lwauth-ready", function () { check(true); });
  window.addEventListener("storage", function (e) {
    if (e.key === SESSION_KEY || e.key === null) check(true);
  });
})();
