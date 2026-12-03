// Firebase Auth + Firestore auth layer, exposed as window.LWAuth. Only this file holds the Firebase config / initializeApp().
// Three states, decided ONLY from auth.currentUser.emailVerified (never localStorage): logged-out -> index.html,
// unverified -> pages/verify-email.html (stays signed in, no session cache), verified -> app.
// `lw_session` is written ONLY for verified users, so getCurrentUser() returns null for unverified ones.
// Guards wait for 'lwauth-ready'; they are routing, not a security boundary (firestore.rules protect data).
import { initializeApp } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-app.js";
import {
getAuth,
createUserWithEmailAndPassword,
signInWithEmailAndPassword,
sendEmailVerification,
signOut, 
onAuthStateChanged,
EmailAuthProvider,
reauthenticateWithCredential,
verifyBeforeUpdateEmail,
deleteUser,
sendPasswordResetEmail,
updatePassword,
GoogleAuthProvider,
signInWithPopup,
linkWithCredential
} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-auth.js";
import {
  getFirestore,
  doc,
  setDoc,
  getDoc,
  updateDoc,
  collection,
  getDocs,
  addDoc,
  deleteDoc,
  query,
  orderBy,
  onSnapshot
} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";
const firebaseConfig = {
  apiKey: "AIzaSyBpiKsa6ySEBy7IggejmT8TDWaxAFr5E2c",
  authDomain: "linguawave-63911.firebaseapp.com",
  projectId: "linguawave-63911",
  storageBucket: "linguawave-63911.firebasestorage.app",
  messagingSenderId: "34514540529",
  appId: "1:34514540529:web:18f5b1cd7f04e965fe1650",
  measurementId: "G-6CLTW0GZXJ"
};
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
'use strict';
// Stashed by loginWithGoogle() on account-exists-with-different-credential; consumed by linkPendingGoogleCredential().
let pendingGoogleCredential = null;
const LW_SESSION_KEY = 'lw_session';
const MAX_NAME_LENGTH = 30;
// 254 = practical max deliverable address length (RFC 5321 path limit).
const MAX_EMAIL_LENGTH = 254;
const DELETION_GRACE_PERIOD_DAYS = 30;
// UI courtesy only, on top of Firebase's own rate limit; stored in localStorage so refresh can't reset it. Not security-relevant.
const RESEND_COOLDOWN_SECONDS = 60;
const RESEND_KEY_PREFIX = 'lw_verify_resend_at:';
// Resolved from this file's location so redirects work from any page folder.
const LOGIN_PAGE_URL = new URL('../index.html', import.meta.url).href;
const VERIFY_PAGE_URL = new URL('../pages/verify-email.html', import.meta.url).href;
/* Admin "Reset progress" deletes Firestore progress/XP and stamps users/{uid}.progressResetAt (admin-only field).
 * A different stamp than last seen => wipe LOCAL copies so they can't be pushed back up.
 * Keep this key list in sync with js/engine/progress.js, js/missions.js, js/game.js, js/xp.js. */
const LOCAL_LEARNING_KEYS = [
  'lw_progress_v3',            // js/engine/progress.js
  'lw_missions_progress_v1',   // js/missions.js
  'lw_missions_streak_v1',
  'lw_missions_hearts_v1',
];
const RESET_SEEN_PREFIX = 'lw_reset_seen_v1:';
const RESET_CHECK_KEY = 'lw_reset_check_v1';          // sessionStorage { uid, at }
const RESET_CHECK_TTL_MS = 5 * 60 * 1000;
function clearLocalLearningState(uid) {
  try {
    LOCAL_LEARNING_KEYS.forEach((k) => localStorage.removeItem(k));
    if (uid) {
      localStorage.removeItem('lw_xp_pending_v1:' + uid);      // legacy queued XP claims
      localStorage.removeItem('lw_xp_pending_v2:' + uid);
      localStorage.removeItem('lw_xp_backfilled_v1:' + uid);
      localStorage.removeItem('lw_xp_backfilled_v2:' + uid);
      localStorage.removeItem(`lw_game_v2:${uid}`);
    }
    sessionStorage.removeItem('lw_missions_last_sync_v1');     // 60 s "already synced" shortcut
    sessionStorage.removeItem('lw_progress_last_sync_v1');     // same shortcut in js/engine/progress.js
  } catch (e) { /* storage blocked */ }
}
/* Must finish BEFORE 'lwauth-ready' so no page script pushes stale local state first. Local only: the admin's
 * batch already deleted the Firestore side, and a learner's browser must never delete remote progress. */
async function applyProgressResetIfNeeded(firebaseUser) {
  const uid = firebaseUser.uid;
  try {
    const last = JSON.parse(sessionStorage.getItem(RESET_CHECK_KEY) || 'null');
    if (last && last.uid === uid && Date.now() - last.at < RESET_CHECK_TTL_MS) return;
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) { clearLocalLearningState(uid); return; }   // profile missing: discard stale local caches.
    const marker = snap.data().progressResetAt;
    if (marker != null) {
      const seenKey = RESET_SEEN_PREFIX + uid;
      if (localStorage.getItem(seenKey) !== String(marker)) {
        clearLocalLearningState(uid);
        localStorage.setItem(seenKey, String(marker));
      }
    }
    sessionStorage.setItem(RESET_CHECK_KEY, JSON.stringify({ uid, at: Date.now() }));
  } catch (e) {
    console.warn('[auth] reset check failed, will retry on the next load:', e);
  }
}
let authReady = false;
let hasFiredReady = false;
let stopProfileListener = null;   // see startProfileWatch()
let profileWatchUid = null;
const ADMIN_LOGIN_EMAIL = 'linguawave.project@gmail.com';   // keep in sync with firestore.rules / admin-auth.js
function isAdminLogin(firebaseUser) {
  return !!firebaseUser && (firebaseUser.email || '').toLowerCase() === ADMIN_LOGIN_EMAIL;
}
onAuthStateChanged(auth, async (firebaseUser) => {
  // authReady MUST be set and 'lwauth-ready' MUST fire even if the Firestore read fails, or every page guard waits forever.
  try {
    if (firebaseUser && !firebaseUser.emailVerified) {
      // Authenticated but unverified: no session cache (wipe any stale/forged one); verify-email.html reads Firebase directly.
      localStorage.removeItem(LW_SESSION_KEY);
      stopProfileWatch();
    } else if (firebaseUser) {
      await applyProgressResetIfNeeded(firebaseUser);   // before the session-cache logic and before authReady
      const existing = getCurrentUser();
      if (existing && existing.uid === firebaseUser.uid) {
      } else {
        const userRef = doc(db, 'users', firebaseUser.uid);
        const snapshot = await getDoc(userRef);
        const profile = snapshot.exists() ? snapshot.data() : {};
        const user = {
          uid: firebaseUser.uid,
          name: profile.name || (firebaseUser.email || '').split('@')[0] || 'Learner',
          email: firebaseUser.email,
          level: profile.level || 'basic',
          joined: new Date(firebaseUser.metadata.creationTime).toISOString().slice(0, 10),
        };
        localStorage.setItem(LW_SESSION_KEY, JSON.stringify(user));
      }
      startProfileWatch(firebaseUser.uid);   // sign out live if the admin deletes this account
    } else {
      localStorage.removeItem(LW_SESSION_KEY);
      sessionStorage.removeItem(RESET_CHECK_KEY);       // a fresh sign-in must re-check
      stopProfileWatch();
    }
  } catch (syncError) {
    // Cache not written; guards still work because they read auth.currentUser.
    console.error('[auth] Could not sync the session cache:', syncError);
  }
  authReady = true;
  if (!hasFiredReady) {
    hasFiredReady = true;
    window.dispatchEvent(new Event('lwauth-ready'));
  }
});
function getCurrentUser() {
  try {
    const raw = localStorage.getItem(LW_SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}
/* From Firebase's live user, NOT localStorage. Only meaningful after 'lwauth-ready'. */
function getAuthState() {
  const firebaseUser = auth.currentUser;
  if (!firebaseUser) return 'logged-out';
  return firebaseUser.emailVerified ? 'verified' : 'unverified';
}
/* Returns plain strings only, never the Firebase user object (keeps user.delete() off window.LWAuth). */
function getVerificationInfo() {
  const firebaseUser = auth.currentUser;
  return {
    state: getAuthState(),
    email: firebaseUser ? firebaseUser.email : null,
    uid: firebaseUser ? firebaseUser.uid : null,
  };
}
function isLoggedIn() {
  // Authorization uses Firebase's live auth state, NOT the forgeable localStorage mirror. "Logged in" means logged in AND verified;
  // use getAuthState() to tell 'logged-out' from 'unverified'. Callers already wait for 'lwauth-ready'.
  const firebaseUser = auth.currentUser;
  return !!firebaseUser && firebaseUser.emailVerified === true;
}
// One canonical email for validation and Firebase. Trim only, NOT lowercased (local part is case-sensitive).
function normalizeEmail(email) {
  return (email === null || email === undefined ? '' : String(email)).trim();
}
// Errors thrown on purpose: plain Error with a `lw/...` code and a learner-safe message.
function lwError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}
const INVALID_EMAIL_MESSAGE = "That doesn't look like a valid email address. Please check it and try again.";
const GENERIC_AUTH_MESSAGE = 'Something went wrong. Please try again.';
/* Shared by register() (enforcement) and index.html via window.LWAuth (inline feedback) so they can't disagree.
 * SUPPORTED_EMAIL_DOMAINS is the single provider list. Domains match EXACTLY after lowercasing (never includes/endsWith). */
const SUPPORTED_EMAIL_DOMAINS = Object.freeze([
  'gmail.com',
  'yahoo.com',
  'yahoo.co.uk',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'icloud.com',
  'proton.me',
  'protonmail.com',
]);
const SUPPORTED_EMAIL_DOMAIN_SET = new Set(SUPPORTED_EMAIL_DOMAINS);
const MAX_LOCAL_PART_LENGTH = 64;   // RFC 5321 local-part limit
const MIN_PASSWORD_LENGTH = 8;      // same minimum changePassword() uses
const MAX_PASSWORD_LENGTH = 50;     // = "Maximum password length" in Firebase console > Authentication > Settings > Password policy
const VERY_STRONG_MIN_LENGTH = 12;  // "Very strong" also needs at least this many characters (display only — signup still accepts Strong)
const LOCAL_PART_CHARS_RE = /^[A-Za-z0-9._%+-]+$/;
const DOMAIN_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD_RE = /^[a-z]{2,}$/;
const UNSUPPORTED_PROVIDER_MESSAGE =
  'Please use an email address from a supported provider (' +
  SUPPORTED_EMAIL_DOMAINS.map(function (d) { return '@' + d; }).join(', ') + ').';
/* Returns { formatValid, providerSupported, valid, reason: null|'empty'|'format'|'provider' }. valid does NOT mean the mailbox exists. Never throws. */
function validateEmail(email) {
  const normalized = normalizeEmail(email);
  const result = {
    normalized: normalized,
    domain: '',
    formatValid: false,
    providerSupported: false,
    valid: false,
    reason: null,
  };
  if (!normalized) { result.reason = 'empty'; return result; }
  if (normalized.length > MAX_EMAIL_LENGTH || /\s/.test(normalized)) { result.reason = 'format'; return result; }
  const parts = normalized.split('@');            // "user@@x.com" -> 3 parts
  if (parts.length !== 2) { result.reason = 'format'; return result; }
  const local = parts[0];
  const domain = parts[1].toLowerCase();          // case-insensitive domain compare
  const localOk = local.length > 0 &&
    local.length <= MAX_LOCAL_PART_LENGTH &&
    LOCAL_PART_CHARS_RE.test(local) &&
    local.charAt(0) !== '.' &&
    local.charAt(local.length - 1) !== '.' &&
    local.indexOf('..') === -1;
  const labels = domain.split('.');               // "gmail..com" -> an empty label
  const domainOk = labels.length >= 2 &&
    labels.every(function (label) { return DOMAIN_LABEL_RE.test(label); }) &&
    TLD_RE.test(labels[labels.length - 1]);
  if (!localOk || !domainOk) { result.reason = 'format'; return result; }
  result.formatValid = true;
  result.domain = domain;
  if (!SUPPORTED_EMAIL_DOMAIN_SET.has(domain)) { result.reason = 'provider'; return result; }
  result.providerSupported = true;
  result.valid = true;
  return result;
}
/* Shared by register(), changePassword() and index.html's meter/checklist so they can't disagree.
 * PASSWORD_MIN_LEVEL 'strong' mirrors the Firebase console policy (upper+lower+numeric+special, 8-50 chars);
 * accepting 'medium' also requires unticking "Require special character" in the console.
 * UX check only: the server boundary is Firebase's policy in "Require enforcement" mode. Never trim, log, store or echo passwords. */
// Firebase's own "non-alphanumeric" list (what its Require-special-character policy accepts).
// Keep in sync with the console; the meter itself rewards ANY non-letter/non-digit (see scoring).
const PASSWORD_SPECIAL_CHARS = '^$*.[]{}()?"!@#%&/\\,><\':;|_~`=+-';
const PASSWORD_SPECIAL_EXAMPLES = '!@#$%&';   // short hint shown in labels/messages
const PASSWORD_MIN_LEVEL = 'strong';          // 'strong' | 'medium' — must match the Firebase console policy
const PASSWORD_REQUIREMENTS = Object.freeze([
  Object.freeze({
    key: 'length',
    label: 'At least ' + MIN_PASSWORD_LENGTH + ' characters',
    need: 'at least ' + MIN_PASSWORD_LENGTH + ' characters',
    test: function (p) { return p.length >= MIN_PASSWORD_LENGTH; },
  }),
  Object.freeze({
    key: 'lower',
    label: 'Contains lowercase',
    need: 'one lowercase letter',
    test: function (p) { return /[a-z]/.test(p); },
  }),
  Object.freeze({
    key: 'upper',
    label: 'Contains uppercase',
    need: 'one uppercase letter',
    test: function (p) { return /[A-Z]/.test(p); },
  }),
  Object.freeze({
    key: 'number',
    label: 'Contains number',
    need: 'one number',
    test: function (p) { return /[0-9]/.test(p); },
  }),
  Object.freeze({
    key: 'special',
    label: 'Contains special character (e.g. ' + PASSWORD_SPECIAL_EXAMPLES + ')',
    need: 'one special character (e.g. ' + PASSWORD_SPECIAL_EXAMPLES + ')',
    test: function (p) {
      for (let i = 0; i < p.length; i++) {
        if (PASSWORD_SPECIAL_CHARS.indexOf(p.charAt(i)) !== -1) return true;
      }
      return false;
    },
  }),
]);
const PASSWORD_CHECKLIST = Object.freeze(PASSWORD_REQUIREMENTS.map(function (r) {
  return Object.freeze({ key: r.key, label: r.label });
}));
const PASSWORD_REQUIRED_KEYS = PASSWORD_MIN_LEVEL === 'medium'
  ? ['length', 'lower', 'upper', 'number']
  : PASSWORD_REQUIREMENTS.map(function (r) { return r.key; });
// Exact lowercase match (never "contains"), so passphrases containing a word are fine.
const COMMON_PASSWORDS = new Set([
  'password', 'password12', 'password123', 'password1234',
  'passw0rd', 'p@ssw0rd', 'p@ssword', 'pass1234', 'passpass',
  '12345678', '123456789', '1234567890', '123123123', '11111111', '00000000',
  '87654321', '12341234', '1q2w3e4r', '1qaz2wsx',
  'qwerty', 'qwerty12', 'qwerty123', 'qwertyui', 'qwertyuiop', 'asdfghjk', 'zxcvbnm1',
  'abcdefgh', 'abcd1234', 'abc12345', 'abcdefg1',
  'iloveyou', 'letmein1', 'welcome1', 'welcome123', 'admin123', 'administrator',
  'changeme', 'trustno1', 'football', 'baseball', 'monkey123', 'dragon123',
  'linguawave', 'linguawave1', 'linguawave123', 'linguawave2026', 'learnasl', 'asl12345',
]);
function squashForCompare(value) {
  return String(value === null || value === undefined ? '' : value).toLowerCase().replace(/[^a-z0-9]/g, '');
}
/* Returns 'common' | 'personal' (built from the learner's email/name) | null. `context` is optional { email, name }. */
function findPasswordWeakness(password, context) {
  if (COMMON_PASSWORDS.has(password.toLowerCase())) return 'common';
  if (!context) return null;
  const pw = squashForCompare(password);
  const pwStem = pw.replace(/[0-9]+$/, '');       // "johnsmith2026" -> "johnsmith"
  const email = String(context.email || '').trim().toLowerCase();
  const local = email.split('@')[0];
  const parts = [local, email, context.name];
  for (let i = 0; i < parts.length; i++) {
    const part = squashForCompare(parts[i]);
    if (part.length < 3) continue;                // too short to be a meaningful match
    if (pw === part || pwStem === part) return 'personal';
    if (part.length >= 6 && pw.indexOf(part) !== -1) return 'personal';
  }
  return null;
}
/* Strength 0..100: length (<=40) + variety (<=40) + uniqueness (<=20) - pattern penalties (<=25).
 * 0-39 Weak, 40-69 Medium, 70-89 Strong, 90+ Very strong. Caps: common/personal/too long -> 25; < MIN_PASSWORD_LENGTH -> 39;
 * signup requirements unmet -> 69 (a green bar never sits next to a rejection); Very strong also needs VERY_STRONG_MIN_LENGTH. */
const STRENGTH_MEDIUM_AT = 40;
const STRENGTH_STRONG_AT = 70;
const STRENGTH_VERY_STRONG_AT = 90;
const KEYBOARD_ROWS = Object.freeze(['qwertyuiop', 'asdfghjkl', 'zxcvbnm', '1234567890']);
function patternPenalty(pw) {
  const chars = Array.from(pw.toLowerCase());
  let penalty = 0;
  const runs = chars.join('').match(/(.)\1{2,}/gu);
  if (runs) penalty += runs.length * 6;
  const isAlnum = function (c) { return /[a-z0-9]/.test(c); };
  for (let i = 2; i < chars.length; i++) {
    if (!isAlnum(chars[i]) || !isAlnum(chars[i - 1]) || !isAlnum(chars[i - 2])) continue;
    const d1 = chars[i - 1].codePointAt(0) - chars[i - 2].codePointAt(0);
    const d2 = chars[i].codePointAt(0) - chars[i - 1].codePointAt(0);
    if (d1 === d2 && (d1 === 1 || d1 === -1)) penalty += 4;
  }
  const lower = chars.join('');
  const reversed = chars.slice().reverse().join('');
  KEYBOARD_ROWS.forEach(function (row) {
    for (let i = 0; i + 4 <= row.length; i++) {
      const piece = row.slice(i, i + 4);
      if (lower.indexOf(piece) !== -1 || reversed.indexOf(piece) !== -1) { penalty += 10; break; }
    }
  });
  return Math.min(penalty, 25);
}
function computePasswordScore(pw) {
  if (!pw) return 0;
  const length = Array.from(pw).length;
  const distinct = new Set(Array.from(pw)).size;
  // Repeating the same few characters doesn't add length: 12 x "a" is not 12 characters of strength.
  const effectiveLength = Math.min(length, distinct * 1.5);
  let points = Math.min(effectiveLength, 16) / 16 * 40;
  if (/\p{Ll}/u.test(pw)) points += 8;
  if (/\p{Lu}/u.test(pw)) points += 8;
  if (/\p{N}/u.test(pw)) points += 8;
  if (/[^\p{L}\p{N}]/u.test(pw)) points += 16;
  points += Math.min(distinct, 12) / 12 * 20;
  points -= patternPenalty(pw);
  return Math.max(0, Math.min(100, points));
}
function levelFromPercent(percent, length) {
  if (percent >= STRENGTH_VERY_STRONG_AT && length >= VERY_STRONG_MIN_LENGTH) return 'very-strong';
  if (percent >= STRENGTH_STRONG_AT) return 'strong';
  if (percent >= STRENGTH_MEDIUM_AT) return 'medium';
  return 'weak';
}
/* Pure and cheap (every keystroke); never throws, logs or stores.
 * Returns { score, max, checks } for the 5 signup requirements plus { percent, level, progress } strength reading, tooLong, weakReason. */
function getPasswordStrength(password, context) {
  const pw = typeof password === 'string' ? password : '';
  const checks = {};
  let score = 0;
  PASSWORD_REQUIREMENTS.forEach(function (r) {
    const ok = r.test(pw);
    checks[r.key] = ok;
    if (ok) score += 1;
  });
  const length = Array.from(pw).length;
  const tooLong = pw.length > MAX_PASSWORD_LENGTH;
  const weakReason = pw.length > 0 ? findPasswordWeakness(pw, context) : null;
  let percent = computePasswordScore(pw);
  if (length < MIN_PASSWORD_LENGTH) percent = Math.min(percent, 39 * length / MIN_PASSWORD_LENGTH);
  const meetsSignup = PASSWORD_REQUIRED_KEYS.every(function (k) { return checks[k]; });
  if (!meetsSignup) percent = Math.min(percent, STRENGTH_STRONG_AT - 1);
  if (tooLong || weakReason) percent = Math.min(percent, 25);
  percent = Math.round(percent);
  return {
    score: score, max: PASSWORD_REQUIREMENTS.length,
    percent: percent, level: levelFromPercent(percent, length),
    progress: percent / 100,
    checks: checks, tooLong: tooLong, weakReason: weakReason,
  };
}
/* "Password needs ..." message naming only what is still missing; only the first item gets an article, no Oxford comma. */
const PASSWORD_NEED_ORDER = Object.freeze(['number', 'upper', 'lower', 'special']);
const PASSWORD_NEED_NOUNS = Object.freeze({
  number:  'number',
  upper:   'uppercase letter',
  lower:   'lowercase letter',
  special: 'special character (e.g. ' + PASSWORD_SPECIAL_EXAMPLES + ')',
});
function describePasswordNeeds(missingKeys) {
  const nouns = PASSWORD_NEED_ORDER
    .filter(function (k) { return missingKeys.indexOf(k) !== -1; })
    .map(function (k) { return PASSWORD_NEED_NOUNS[k]; });
  if (nouns.length === 0) return '';
  nouns[0] = (/^[aeiou]/i.test(nouns[0]) ? 'an ' : 'a ') + nouns[0];
  if (nouns.length === 1) return nouns[0];
  return nouns.slice(0, -1).join(', ') + ' and ' + nouns[nouns.length - 1];
}
/* The one password gate. Returns { valid, message, score, level, checks, missing }; message never contains the password. Never alters the password. */
function validatePassword(password, context) {
  const strength = getPasswordStrength(password, context);
  const result = {
    valid: false,
    message: '',
    score: strength.score,
    level: strength.level,
    checks: strength.checks,
    missing: [],
  };
  if (typeof password !== 'string' || password.length === 0) {
    result.message = 'Please choose a password.';
    return result;
  }
  if (strength.tooLong) {
    result.message = 'Password must be ' + MAX_PASSWORD_LENGTH + ' characters or fewer.';
    return result;
  }
  const missing = PASSWORD_REQUIREMENTS.filter(function (r) {
    return PASSWORD_REQUIRED_KEYS.indexOf(r.key) !== -1 && !strength.checks[r.key];
  });
  const missingKeys = missing.map(function (r) { return r.key; });
  // Length first (while typing, "ab" is "too short", not "too common").
  if (!strength.checks.length) {
    result.missing = missingKeys;
    result.message = 'Password is too short';
    return result;
  }
  // Common/personal next: suggesting a special character to Password123 just leads to another bad pick.
  if (strength.weakReason === 'common') {
    result.message = 'That password is too common. Choose something harder to guess.';
    return result;
  }
  if (strength.weakReason === 'personal') {
    result.message = 'Your password can\'t be based on your email address or name.';
    return result;
  }
  result.missing = missingKeys;
  if (missingKeys.length > 0) {
    result.message = 'Password needs ' + describePasswordNeeds(missingKeys);
    return result;
  }
  result.valid = true;
  result.message = 'Password meets all security requirements.';
  return result;
}
function validateConfirmPassword(password, confirmPassword) {
  if (typeof confirmPassword !== 'string' || confirmPassword.length === 0) {
    return { valid: false, message: 'Please confirm your password.' };
  }
  if (confirmPassword !== password) {
    return { valid: false, message: 'Passwords do not match.' };
  }
  return { valid: true, message: '' };
}
/* Any error -> learner-safe sentence; raw Firebase text is never shown. Use context 'session' for reload()/getIdToken()
 * errors, where "user-not-found" means the account is gone. */
function describeAuthError(err, context) {
  if (!err) return GENERIC_AUTH_MESSAGE;
  if (err.name !== 'FirebaseError') return err.message || GENERIC_AUTH_MESSAGE;
  const code = err.code || '';
  if (context === 'session' &&
      ['auth/user-not-found', 'auth/user-token-expired', 'auth/invalid-user-token', 'auth/user-disabled'].includes(code)) {
    return 'Your session has expired. Please log out and sign in again.';
  }
  switch (code) {
    case 'auth/invalid-email':
      return INVALID_EMAIL_MESSAGE;
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Try logging in instead. If you never verified it, logging in will take you to a page where you can get a new verification email.';
    case 'auth/invalid-credential':
    case 'auth/invalid-login-credentials':
      // Email-enumeration protection returns this for both wrong password and missing account.
      return 'Incorrect email or password. If you don\'t have an account yet, sign up first.';
    case 'auth/wrong-password':
      return 'Incorrect password. Please try again.';
    case 'auth/user-not-found':
      return 'No account found with that email. Check the address or sign up first.';
    case 'auth/missing-email':
    case 'auth/missing-password':
      return 'Please enter your email and password.';
    case 'auth/weak-password':
    case 'auth/password-does-not-meet-requirements':
      // Firebase password policy rejection; generic on purpose, no password echoed.
      return 'That password doesn\'t meet the security requirements. Use at least ' + MIN_PASSWORD_LENGTH +
        ' characters with an uppercase letter, a lowercase letter, a number and a special character (e.g. ' + PASSWORD_SPECIAL_EXAMPLES + ').';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a few minutes and try again.';
    case 'auth/network-request-failed':
      return 'Network problem. Check your connection and try again.';
    case 'auth/popup-blocked':
      return 'Your browser blocked the sign-in popup. Allow popups for this site and try again.';
    case 'auth/user-disabled':
      return 'This account has been disabled.';
    case 'auth/requires-recent-login':
      return 'For security, please log in again and retry.';
    default:
      console.error('[auth] Unhandled Firebase error:', code, err);
      return GENERIC_AUTH_MESSAGE;
  }
}
function resendKey(uid) { return RESEND_KEY_PREFIX + uid; }
/* Seconds before another verification email may be requested. The clamp stops a hand-edited future timestamp locking the button longer than one cooldown. */
function getResendCooldownRemaining(firebaseUser) {
  const user = firebaseUser || auth.currentUser;
  if (!user) return 0;
  try {
    const lastSent = Number(localStorage.getItem(resendKey(user.uid)) || 0);
    if (!lastSent) return 0;
    const remaining = Math.ceil((lastSent + RESEND_COOLDOWN_SECONDS * 1000 - Date.now()) / 1000);
    return remaining > 0 && remaining <= RESEND_COOLDOWN_SECONDS ? remaining : 0;
  } catch (e) {
    return 0;
  }
}
function markVerificationSent(firebaseUser) {
  try { localStorage.setItem(resendKey(firebaseUser.uid), String(Date.now())); } catch (e) { /* storage blocked — Firebase's own limit still applies */ }
}
const CONTINUE_URL_ERRORS = ['auth/unauthorized-continue-uri', 'auth/invalid-continue-uri', 'auth/missing-continue-uri'];
let verificationSendInFlight = false;
/* Used by register() and verify-email.html Resend. If the continue URL's domain isn't authorized (or file://), Firebase rejects it,
 * so retry once without it. Throws lw/already-verified, lw/resend-cooldown (err.remaining), or Firebase's error.
 * Returns true if sent, false if a send was already in flight. */
async function sendVerificationEmail(firebaseUser) {
  const user = firebaseUser || auth.currentUser;
  if (!user) throw lwError('lw/not-signed-in', 'You need to be signed in to do that.');
  if (user.emailVerified) throw lwError('lw/already-verified', 'Your email is already verified.');
  const remaining = getResendCooldownRemaining(user);
  if (remaining > 0) {
    const err = lwError('lw/resend-cooldown', 'Please wait ' + remaining + ' second' + (remaining === 1 ? '' : 's') + ' before requesting another email.');
    err.remaining = remaining;
    throw err;
  }
  if (verificationSendInFlight) return false;
  verificationSendInFlight = true;
  try {
    try {
      await sendEmailVerification(user, { url: VERIFY_PAGE_URL, handleCodeInApp: false });
    } catch (err) {
      if (err && CONTINUE_URL_ERRORS.includes(err.code)) {
        await sendEmailVerification(user);
      } else {
        throw err;
      }
    }
    markVerificationSent(user);
    return true;
  } catch (err) {
    // Firebase is already throttling: start our own countdown too.
    if (err && err.code === 'auth/too-many-requests') markVerificationSent(user);
    throw err;
  } finally {
    verificationSendInFlight = false;
  }
}
/* The ONLY place a session flips to verified. reload() is required (emailVerified is cached on device), then the ID token is
 * force-refreshed so Firestore rules see `email_verified`. onAuthStateChanged doesn't fire after reload(), so this writes the session itself.
 * Returns { verified:false } or { verified:true, user }; throws on network/session errors (use describeAuthError(err, 'session')). */
async function checkVerificationNow() {
  const firebaseUser = auth.currentUser;
  if (!firebaseUser) throw lwError('lw/not-signed-in', 'You need to be signed in to do that.');
  await firebaseUser.reload();
  if (!firebaseUser.emailVerified) return { verified: false };
  await firebaseUser.getIdToken(true);
  const user = await finishVerifiedLogin(firebaseUser);
  return { verified: true, user };
}
/* Shared by login() and checkVerificationNow(): read profile, cancel pending soft-delete, write session cache. Only for verified users. */
async function finishVerifiedLogin(firebaseUser) {
  const userRef = doc(db, 'users', firebaseUser.uid);
  const snapshot = await getDoc(userRef);
  if (!snapshot.exists() && !isAdminLogin(firebaseUser)) {
    // Admin deleted this learner but their login survived (delete service not deployed).
    await signOutRemovedAccount(firebaseUser.uid);
    throw lwError('lw/account-removed', ACCOUNT_REMOVED_MESSAGE);
  }
  const profile = snapshot.exists() ? snapshot.data() : {};
  const restoredDeletion = !!profile.deletionRequested;
  // Logging in cancels a pending soft-delete (see deleteAccount()).
  if (profile.deletionRequested) {
    await updateDoc(userRef, { deletionRequested: false, deletionRequestedAt: null });
    profile.deletionRequested = false;
    profile.deletionRequestedAt = null;
  }
  const user = {
    uid: firebaseUser.uid,
    name: profile.name || (firebaseUser.email || '').split('@')[0] || 'Learner',
    email: firebaseUser.email,
    level: profile.level || 'basic',
    joined: new Date(firebaseUser.metadata.creationTime).toISOString().slice(0, 10),
  };
  localStorage.setItem(LW_SESSION_KEY, JSON.stringify(user));
  if (restoredDeletion) void syncXpPublicProfile(); // Auth readiness completes after this callback returns.
  return user;
}
/* Unverified users STAY signed in (verify-email.html needs a real Firebase user) but get no session cache;
 * returns { verified: false, user: null }. Verified path returns { verified: true, user }. */
async function login(email, password) {
  const normalizedEmail = normalizeEmail(email);
  if (!normalizedEmail || !password) {
    throw lwError('lw/missing-credentials', 'Please enter your email and password.');
  }
  // Same email rules as register() so Log In and Sign Up can't disagree.
  const emailCheck = validateEmail(normalizedEmail);
  if (!emailCheck.formatValid) {
    throw lwError('lw/invalid-email', INVALID_EMAIL_MESSAGE);
  }
  if (!emailCheck.providerSupported) {
    throw lwError('lw/unsupported-email-provider', UNSUPPORTED_PROVIDER_MESSAGE);
  }
  const result = await signInWithEmailAndPassword(auth, normalizedEmail, password);
  const firebaseUser = result.user;
  if (!firebaseUser.emailVerified) {
    localStorage.removeItem(LW_SESSION_KEY); // never leave a session for an unverified account
    return { verified: false, user: null };
  }
  const user = await finishVerifiedLogin(firebaseUser);
  return { verified: true, user };
}
/* ORDER MATTERS: validate (email format -> provider -> password -> confirm) -> createUserWithEmailAndPassword
 * (throws auth/email-already-in-use) -> users/{uid} write (rolled back on failure) -> sendVerificationEmail.
 * Nothing is created or sent if validation fails. Returns { verificationSent, email }; verificationSent === false means
 * the account exists but the email failed, and the caller must route to verify-email.html. Length caps here are the real
 * backstop (HTML maxlength only blocks typing). `level` is always 'basic' so downstream never sees undefined. */
async function register(name, email, password, confirmPassword) {
  const trimmedName = (name || '').trim();
  if (trimmedName.length > MAX_NAME_LENGTH) {
    throw new Error('Name must be ' + MAX_NAME_LENGTH + ' characters or fewer.');
  }
  const normalizedEmail = normalizeEmail(email);
  if (!normalizedEmail) {
    throw lwError('lw/invalid-email', 'Enter your email address.');
  }
  if (normalizedEmail.length > MAX_EMAIL_LENGTH) {
    throw new Error('Email must be ' + MAX_EMAIL_LENGTH + ' characters or fewer.');
  }
  const emailCheck = validateEmail(normalizedEmail);
  if (!emailCheck.formatValid) {
    throw lwError('lw/invalid-email', INVALID_EMAIL_MESSAGE);
  }
  if (!emailCheck.providerSupported) {
    throw lwError('lw/unsupported-email-provider', UNSUPPORTED_PROVIDER_MESSAGE);
  }
  const passwordCheck = validatePassword(password, { email: normalizedEmail, name: trimmedName });
  if (!passwordCheck.valid) {
    throw lwError('lw/invalid-password', passwordCheck.message);
  }
  // confirmPassword is REQUIRED; omitting it fails rather than skipping the check.
  const confirmCheck = validateConfirmPassword(password, confirmPassword);
  if (!confirmCheck.valid) {
    throw lwError('lw/password-mismatch', confirmCheck.message);
  }
  const result = await createUserWithEmailAndPassword(auth, normalizedEmail, password);
  const firebaseUser = result.user;
  const user = {
    uid: firebaseUser.uid,
    // Display name = email local part, capped to MAX_NAME_LENGTH.
    name: trimmedName || (firebaseUser.email || '').split('@')[0].slice(0, MAX_NAME_LENGTH) || 'Learner',
    email: firebaseUser.email,
    level: 'basic',
    joined: new Date(firebaseUser.metadata.creationTime).toISOString().slice(0, 10),
  };
  const userRef = doc(db, 'users', firebaseUser.uid);
  try {
    await setDoc(userRef, user);
  } catch (firestoreError) {
    // Roll back the orphaned Auth account if the profile write fails.
    try {
      await firebaseUser.delete();
    } catch (deleteError) {
      console.error('Failed to roll back orphaned auth account:', deleteError);
    }
    throw firestoreError; // still let the caller show the real error
  }
  // Not fatal: caller is told via verificationSent:false and verify-email.html can resend.
  let verificationSent = true;
  try {
    await sendVerificationEmail(firebaseUser);
  } catch (sendError) {
    verificationSent = false;
    console.error('Failed to send verification email:', sendError);
  }
  // Intentionally NOT signed out and NOT cached.
  return { verificationSent, email: normalizedEmail };
}
/* New users/{uid}: clear stale local caches before protected page scripts run; Spark XP state is created on the first browser transaction. */
async function resetXpForNewProfile(uid) {
  clearLocalLearningState(uid);
}
/* signInWithPopup handles both sign-up and login. The users/{uid} doc is only filled on first sign-in so saved name/level aren't clobbered. */
async function loginWithGoogle() {
  const provider = new GoogleAuthProvider();
  let result;
  try {
    result = await signInWithPopup(auth, provider);
  } catch (error) {
    if (error && error.code === 'auth/account-exists-with-different-credential') {
      // Stash the Google credential; linkPendingGoogleCredential() attaches it after a password login proves ownership.
      pendingGoogleCredential = GoogleAuthProvider.credentialFromError(error);
    }
    throw error; // still let the caller show/handle the error
  }
  const firebaseUser = result.user;
  const userRef = doc(db, 'users', firebaseUser.uid);
  const snapshot = await getDoc(userRef);
  let profile;
  if (snapshot.exists()) {
    profile = snapshot.data();
    if (profile.deletionRequested) {
      await updateDoc(userRef, { deletionRequested: false, deletionRequestedAt: null });
      profile.deletionRequested = false;
      profile.deletionRequestedAt = null;
    }
  } else {
    const rawName = (firebaseUser.displayName || '').trim().slice(0, MAX_NAME_LENGTH);
    profile = {
      uid: firebaseUser.uid,
      name: rawName || firebaseUser.email.split('@')[0] || 'Learner',
      email: firebaseUser.email,
      level: 'basic',
      joined: new Date(firebaseUser.metadata.creationTime).toISOString().slice(0, 10),
    };
    await setDoc(userRef, profile);
    await resetXpForNewProfile(firebaseUser.uid);   // brand-new profile => XP/leaderboard start fresh too
  }
  const user = {
    uid: firebaseUser.uid,
    name: profile.name || firebaseUser.email.split('@')[0] || 'Learner',
    email: firebaseUser.email,
    level: profile.level || 'basic',
    joined: new Date(firebaseUser.metadata.creationTime).toISOString().slice(0, 10),
  };
  // An unverified Google account is treated like an unverified password account.
  if (firebaseUser.emailVerified) {
    localStorage.setItem(LW_SESSION_KEY, JSON.stringify(user));
  } else {
    localStorage.removeItem(LW_SESSION_KEY);
  }
  return user;
}
/* Links a credential stashed by loginWithGoogle(). Call after a successful password login(); no-op if nothing is pending. */
async function linkPendingGoogleCredential() {
  if (!pendingGoogleCredential || !auth.currentUser) return;
  const credential = pendingGoogleCredential;
  pendingGoogleCredential = null;
  await linkWithCredential(auth.currentUser, credential);
}
/* Clears session + progress caches so a shared computer doesn't expose the previous learner's progress. */
async function logout(redirectPath) {
  const uid = auth.currentUser?.uid;
  await signOut(auth);
  localStorage.removeItem(window.LWProgress?.STORE_KEY);
  if (uid) localStorage.removeItem(`lw_game_v2:${uid}`);
  localStorage.removeItem(LW_SESSION_KEY);
  window.location.href = redirectPath || '/index.html';
}
/* Never reveals whether the address has an account: auth/user-not-found is swallowed in case enumeration protection is off. */
async function sendPasswordReset(email) {
  const trimmed = (email || '').trim();
  if (!trimmed) throw new Error('Enter your email address.');
  try {
    await sendPasswordResetEmail(auth, trimmed);
  } catch (err) {
    if (err && err.code === 'auth/user-not-found') return; // don't leak account existence
    throw err;
  }
}
/* Each function touches only the signed-in user's own doc/account and named fields; firestore.rules must still enforce it.
 * reauthenticate() guards sensitive ops (auth/requires-recent-login) and unattended-tab hijacking. */
async function reauthenticate(currentPassword) {
  const firebaseUser = auth.currentUser;
  if (!firebaseUser) throw new Error('Not signed in.');
  const credential = EmailAuthProvider.credential(firebaseUser.email, currentPassword);
  await reauthenticateWithCredential(firebaseUser, credential);
  return firebaseUser;
}
/* A missing users/{uid} doc IS the signal that an admin removed the account; never test for the Auth login (tokens stay
 * valid up to an hour and deletes can half-finish). startProfileWatch() signs out on a server-confirmed missing doc that is
 * still gone 3 s later (new Google sign-ins create the doc after auth fires); updateOwnProfile() does the same on save failure.
 * This only signs out locally; it never deletes the Auth user. */
async function signOutRemovedAccount(uid) {
  stopProfileWatch();
  try { await signOut(auth); } catch (e) { /* already signed out */ }
  clearLocalLearningState(uid);
  try { localStorage.removeItem(window.LWProgress?.STORE_KEY); } catch (e) { /* storage blocked */ }
  localStorage.removeItem(LW_SESSION_KEY);
  sessionStorage.removeItem(RESET_CHECK_KEY);
}
const ACCOUNT_REMOVED_MESSAGE = 'This account was removed by an administrator. You have been signed out.';
function sendRemovedAccountToLogin() {
  const path = window.location.pathname || '';
  if (/\/index\.html$/.test(path) || path === '/' || path === '') return;   // already on the login page
  const toLogin = /\/pages\//.test(path) ? '../index.html' : 'index.html';
  try { window.LinguaWave && window.LinguaWave.showToast && window.LinguaWave.showToast(ACCOUNT_REMOVED_MESSAGE, 'error'); } catch (e) { /* toast optional */ }
  setTimeout(() => window.location.replace(toLogin), 2000);
}
function stopProfileWatch() {
  if (stopProfileListener) { stopProfileListener(); stopProfileListener = null; }
  profileWatchUid = null;
}
function startProfileWatch(uid) {
  if (isAdminLogin(auth.currentUser)) return;                   // the admin account is not a learner profile
  if (profileWatchUid === uid && stopProfileListener) return;   // already watching this learner
  stopProfileWatch();
  profileWatchUid = uid;
  let docExists = null;       // last server-confirmed state; null = nothing confirmed yet
  let recheckTimer = null;
  stopProfileListener = onSnapshot(doc(db, 'users', uid), (snap) => {
    if (snap.metadata.fromCache) return;      // offline / not confirmed by the server: never sign anyone out on that
    docExists = snap.exists();
    if (docExists) {
      if (recheckTimer) { clearTimeout(recheckTimer); recheckTimer = null; }
      return;
    }
    if (recheckTimer) return;
    recheckTimer = setTimeout(async () => {
      recheckTimer = null;
      if (docExists !== false || profileWatchUid !== uid) return;   // profile came back, or a different user is signed in now
      await signOutRemovedAccount(uid);
      sendRemovedAccountToLogin();
    }, 3000);
  }, (err) => {
    // A listener error (offline, rules...) must never sign anyone out.
    console.warn('[auth] profile watch stopped:', err?.code || '', err?.message || err);
  });
}
async function updateOwnProfile(fields) {
  const firebaseUser = auth.currentUser;
  if (!firebaseUser) throw new Error('Not signed in.');
  const userRef = doc(db, 'users', firebaseUser.uid);
  try {
    await updateDoc(userRef, fields);
    return;
  } catch (err) {
    // A missing doc surfaces as not-found, or permission-denied (update rule reads resource.data). Anything else is a real error.
    if (!err || (err.code !== 'not-found' && err.code !== 'permission-denied')) throw err;
    const snap = await getDoc(userRef);
    if (snap.exists()) throw err;   // profile is there: a genuine rules/validation failure
  }
  // Profile is gone: the admin removed this account. The login may still exist, so don't test for it.
  await signOutRemovedAccount(firebaseUser.uid);   // the calling page shows the message and redirects
  throw lwError('lw/account-removed', ACCOUNT_REMOVED_MESSAGE);
}
/* Firestore-only (Auth displayName is unused). Patches the session cache directly because onAuthStateChanged skips refetching when the uid matches. */
async function updateUsername(newName) {
  const firebaseUser = auth.currentUser;
  if (!firebaseUser) throw new Error('Not signed in.');
  const trimmed = (newName || '').trim();
  if (!trimmed) throw new Error('Enter a name first.');
  if (trimmed.length > MAX_NAME_LENGTH) {
    throw new Error('Name must be ' + MAX_NAME_LENGTH + ' characters or fewer.');
  }
  await updateOwnProfile({ name: trimmed });
  await syncXpPublicProfile();
  const cached = getCurrentUser();
  if (cached && cached.uid === firebaseUser.uid) {
    cached.name = trimmed;
    localStorage.setItem(LW_SESSION_KEY, JSON.stringify(cached));
  }
}
/* Only an avatar ID from js/avatars.js is stored (users/{uid}.avatar); firestore.rules enforce the same pattern.
 * Profile changes sync to the leaderboard via LWXP's paired transaction. getAvatar() reads the stored ID and refreshes the cache. */
const AVATAR_ID_RE = /^avatar-\d{2}$/;
async function getAvatar() {
  const firebaseUser = auth.currentUser;
  if (!firebaseUser) return null;
  const snap = await getDoc(doc(db, 'users', firebaseUser.uid));
  const id = snap.exists() ? snap.data().avatar : null;
  const valid = (typeof id === 'string' && AVATAR_ID_RE.test(id)) ? id : null;
  const cached = getCurrentUser();
  if (cached && cached.uid === firebaseUser.uid) {
    cached.avatar = valid;
    localStorage.setItem(LW_SESSION_KEY, JSON.stringify(cached));
  }
  return valid;
}
async function updateAvatar(avatarId) {
  const firebaseUser = auth.currentUser;
  if (!firebaseUser) throw new Error('Not signed in.');
  if (typeof avatarId !== 'string' || !AVATAR_ID_RE.test(avatarId)) {
    throw new Error('Pick one of the available profile pictures.');
  }
  await updateOwnProfile({ avatar: avatarId });
  await syncXpPublicProfile();
  const cached = getCurrentUser();
  if (cached && cached.uid === firebaseUser.uid) {
    cached.avatar = avatarId;
    localStorage.setItem(LW_SESSION_KEY, JSON.stringify(cached));
  }
}
/* verifyBeforeUpdateEmail: the login email changes only after the link is clicked, so cache and Firestore `email` aren't touched here. */
async function updateUserEmail(newEmail, currentPassword) {
  const trimmed = (newEmail || '').trim();
  if (!trimmed) throw new Error('Enter a new email address.');
  if (trimmed.length > MAX_EMAIL_LENGTH) {
    throw new Error('Email must be ' + MAX_EMAIL_LENGTH + ' characters or fewer.');
  }
  const firebaseUser = await reauthenticate(currentPassword);
  await verifyBeforeUpdateEmail(firebaseUser, trimmed);
}
/* Reauthenticates with the current password, then enforces the same validatePassword() policy as signup. */
async function changePassword(currentPassword, newPassword) {
  const check = validatePassword(newPassword, {
    email: auth.currentUser ? auth.currentUser.email : '',
  });
  if (!check.valid) throw lwError('lw/invalid-password', check.message);
  const firebaseUser = await reauthenticate(currentPassword);
  await updatePassword(firebaseUser, newPassword);
}
/* Grace-period soft delete: flags users/{uid} deletionRequested + deletionRequestedAt and signs out; logging back in clears it.
 * No purge job exists yet, so data past DELETION_GRACE_PERIOD_DAYS is not physically deleted. */
async function deleteAccount(currentPassword) {
  // Re-authenticate only when a password is passed (Delete Account confirms via typed DELETE).
  const firebaseUser = currentPassword ? await reauthenticate(currentPassword) : auth.currentUser;
  if (!firebaseUser) throw new Error('Not signed in.');
  const uid = firebaseUser.uid;
  await updateDoc(doc(db, 'users', uid), {
    deletionRequested: true,
    deletionRequestedAt: new Date().toISOString(),
  });
  await syncXpPublicProfile();
  await signOut(auth);
  localStorage.removeItem(window.LWProgress?.STORE_KEY);
  localStorage.removeItem(LW_SESSION_KEY);
}
/* requireAuth(): logged out -> loginPath, unverified -> verifyPath, verified -> stay. Also auto-run, see AUTO-GUARD.
 * redirectIfLoggedIn() (index.html): verified -> app, unverified -> verify-email.html.
 * Each state has exactly one home that never redirects it; location.replace() + redirectOnce() prevent loops. */
let redirecting = false;
function redirectOnce(url) {
  if (redirecting) return;
  redirecting = true;
  window.location.replace(url);
}
function enforceAccess(loginPath, verifyPath) {
  const state = getAuthState();
  if (state === 'logged-out') redirectOnce(loginPath || LOGIN_PAGE_URL);
  else if (state === 'unverified') redirectOnce(verifyPath || VERIFY_PAGE_URL);
}
function requireAuth(loginPath, verifyPath) {
  if (authReady) {
    enforceAccess(loginPath, verifyPath);
    return;
  }
  window.addEventListener('lwauth-ready', () => {
    enforceAccess(loginPath, verifyPath);
  }, { once: true });
}
function redirectIfLoggedIn(dashboardPath, verifyPath) {
  const state = getAuthState();
  if (state === 'verified') {
    redirectOnce(dashboardPath || 'pages/dashboard.html');
  } else if (state === 'unverified') {
    redirectOnce(verifyPath || VERIFY_PAGE_URL);
  }
}
/* Resolves once Firebase has restored (or found no) session; does NOT imply verified. */
function whenAuthReady() {
  return new Promise((resolve) => {
    if (authReady) {
      resolve();
    } else {
      window.addEventListener('lwauth-ready', () => resolve(), { once: true });
    }
  });
}
// XP is client-written on Spark; profile changes need the paired state/publicProfiles transaction, so load the XP bridge lazily.
async function syncXpPublicProfile() {
  try {
    if (!window.LWXP?.syncPublicProfile) await import('./xp.js');
    await window.LWXP?.syncPublicProfile?.();
  } catch (error) {
    console.warn('[auth] could not sync XP leaderboard profile:', error?.code || '', error?.message || error);
  }
}
/* Fixed-purpose Firestore helpers for progress.js / missions.js / game.js: whitelisted collections, the signed-in user's OWN doc only
 * (uid from Firebase Auth, never the caller), after auth restores. Do not re-export the raw SDK on window.LWAuth. */
const PROGRESS_COLLECTIONS = ['userProgress', 'userProgressV2', 'userGame'];
async function progressRef(name) {
  if (PROGRESS_COLLECTIONS.indexOf(name) === -1) throw new Error('progress collection not allowed: ' + name);
  await whenAuthReady();
  const u = auth.currentUser;               // request.auth on the server
  if (!u || !u.emailVerified) return null;
  return doc(db, name, u.uid);
}
/* → { exists: boolean, data: object|null } , or null when signed out */
async function readProgressDoc(name) {
  const ref = await progressRef(name);
  if (!ref) return null;
  const snap = await getDoc(ref);
  return { exists: snap.exists(), data: snap.exists() ? snap.data() : null };
}
/* → true when written, false when signed out. opts.merge = setDoc merge. */
async function writeProgressDoc(name, data, opts) {
  const ref = await progressRef(name);
  if (!ref) return false;
  await setDoc(ref, data, opts && opts.merge ? { merge: true } : {});
  return true;
}
window.LWAuth = {
  LW_SESSION_KEY,
  DELETION_GRACE_PERIOD_DAYS,
  RESEND_COOLDOWN_SECONDS,
  SUPPORTED_EMAIL_DOMAINS,     // frozen array — the one provider list
  MIN_PASSWORD_LENGTH,
  MAX_PASSWORD_LENGTH,
  VERY_STRONG_MIN_LENGTH,
  PASSWORD_SPECIAL_CHARS,
  PASSWORD_CHECKLIST,          // [{ key, label }]
  validateEmail,               // shared with index.html inline feedback so UI and register() can't drift
  validatePassword,
  getPasswordStrength,
  validateConfirmPassword,
  getCurrentUser,
  getAuthUid: () => auth.currentUser?.uid || null,
  isLoggedIn,
  getAuthState,
  getVerificationInfo,
  login,
  register,
  sendVerificationEmail,
  checkVerificationNow,
  getResendCooldownRemaining,
  describeAuthError,
  loginWithGoogle, 
  linkPendingGoogleCredential,
  logout,
  sendPasswordReset,
  updateUsername,
  updateAvatar,
  getAvatar,
  updateUserEmail,
  changePassword,
  deleteAccount,
  requireAuth,
  redirectIfLoggedIn,
  whenAuthReady,
  readProgressDoc,
  writeProgressDoc,
};
/* AUTO-GUARD: runs requireAuth() on every page after auth is ready. Exempt: index.html, verify-email.html, admin-*.html
 * (own guards; admin-login.html must stay public). Matches file name only (any sub-path, with/without .html). */
(function autoGuardProtectedPages() {
  const page = (window.location.pathname.split('/').pop() || 'index').toLowerCase().replace(/\.html$/, '');
  if (page === '' || page === 'index' || page === 'verify-email' || page.indexOf('admin-') === 0) return;
  requireAuth();
})();
// SECURITY: never put doc/db/getDoc/setDoc on window.LWAuth (console could write arbitrary profile fields). Exported LWAuth functions are
// fixed, narrow operations on the caller's own uid. firestore.rules remain the real protection.
// Module exports (not window.LWAuth) for js/admin-firebase.js; `setDoc` is for js/feedback.js only (surveys create-only per firestore.rules).
export { app, auth, db, collection, doc, getDocs, getDoc, setDoc, addDoc, updateDoc, deleteDoc, query, orderBy, clearLocalLearningState };