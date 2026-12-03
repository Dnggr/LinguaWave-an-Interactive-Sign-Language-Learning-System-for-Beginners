// UI gating only: checks the LIVE Firebase user (auth.currentUser), never the editable lw_session cache. firestore.rules is the real lock.
// Load order: js/auth.js -> js/admin-firebase.js -> js/admin-auth.js. Keep ADMIN_EMAIL in sync with role-guard.js, index.html and firestore.rules.
import { auth } from "./admin-firebase.js";

const ADMIN_EMAIL = "linguawave.project@gmail.com";
const SESSION_KEY = "lw_session";

function isAdminEmail(email) {
  return !!email && email.toLowerCase() === ADMIN_EMAIL.toLowerCase();
}

async function requireAdmin(opts) {
  const notLoggedInPath = (opts && opts.notLoggedInPath) || "../index.html";
  const notAdminPath = (opts && opts.notAdminPath) || "dashboard.html";

  // Let auth.js finish writing the session cache first, then wait for Firebase to settle.
  if (window.LWAuth?.whenAuthReady) {
    await window.LWAuth.whenAuthReady();
  }
  if (typeof auth.authStateReady === "function") {
    await auth.authStateReady();
  }

  const user = auth.currentUser; // LIVE Firebase user — not localStorage

  if (!user) {
    window.location.replace(notLoggedInPath);
    return false;
  }

  if (!isAdminEmail(user.email)) {
    // Drop a possibly forged/stale cache so role-guard.js cannot loop.
    try { localStorage.removeItem(SESSION_KEY); } catch (e) { /* ignore */ }
    window.LinguaWave?.showToast?.("This area is for the admin account only.", "error");
    window.location.replace(notAdminPath);
    return false;
  }

  document.body.classList.add("admin-ready");
  return true;
}

window.LWAdminAuth = {
  ADMIN_EMAIL,
  isAdminEmail,
  requireAdmin,
};
