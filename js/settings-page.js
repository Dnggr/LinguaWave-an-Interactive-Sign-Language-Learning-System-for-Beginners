// Preferences are local-device only (localStorage, same pattern as js/theme.js); no Firestore preferences doc exists.
'use strict';

const PREF_STORAGE_KEY = 'lw-preferences';
// js/tour.js retires any leftover showGuides value; this file never reads or writes it.
// dailyGoal: lesson steps per day (0 = off); js/dashboard.js reads the same key and default.
const DEFAULT_PREFS = { reducedMotion: false, mirrorCamera: true, lowResCamera: false, dailyGoal: 10 };

function loadPrefs() {
  try {
    const raw = localStorage.getItem(PREF_STORAGE_KEY);
    return raw ? { ...DEFAULT_PREFS, ...JSON.parse(raw) } : { ...DEFAULT_PREFS };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

function savePrefs(prefs) {
  try {
    localStorage.setItem(PREF_STORAGE_KEY, JSON.stringify(prefs));
  } catch (e) {
    console.warn('[settings-page.js] could not persist preferences:', e);
  }
}

function applyReducedMotion(enabled) {
  // Layers on top of css/style.css's prefers-reduced-motion query; only matters when the OS setting doesn't already request it.
  document.documentElement.classList.toggle('lw-force-reduced-motion', enabled);
}

function initThemeSelect() {
  // Intentional no-op: js/theme.js initThemeToggles() wires every .theme-segmented generically.
  if (typeof getThemePreference !== 'function' || typeof applyTheme !== 'function') {
    console.warn('[settings-page.js] js/theme.js globals not found — theme control will not work on this page.');
  }
}

// Dev toggle shown only with ?dev=1. Reads/writes the 'lw-missions-enabled' key directly (same key as LWMissions.isEnabled/setEnabled)
// so this page does not need the 450 KB js/missions.js.
const MISSIONS_FLAG_KEY = 'lw-missions-enabled';
function initMissionsDevBlock() {
  const block = document.getElementById('settings-missions-dev');
  if (!block || new URLSearchParams(window.location.search).get('dev') !== '1') return;
  block.hidden = false;
  const toggle = document.getElementById('pref-missions-enabled');
  if (!toggle) return;
  try { toggle.checked = localStorage.getItem(MISSIONS_FLAG_KEY) === 'true'; } catch { toggle.disabled = true; return; }
  toggle.addEventListener('change', () => {
    try { localStorage.setItem(MISSIONS_FLAG_KEY, toggle.checked ? 'true' : 'false'); } catch (e) { console.warn('[settings-page.js] could not save flag:', e); }
  });
}

// Session cache first, then one getAvatar() once auth is ready (cache may be stale or lack `avatar`).
function initProfileAvatar() {
  const slot = document.getElementById('settings-avatar-initial');
  if (!slot || !window.LWAvatars) return;

  const session = () => window.LWAuth?.getCurrentUser?.();
  const paint = (avatarId) => {
    const name = session()?.name || 'Learner';
    slot.innerHTML = window.LWAvatars.markup(avatarId, { name });
  };

  const cached = session();
  if (cached && window.LWAvatars.find(cached.avatar)) paint(cached.avatar);

  Promise.resolve()
    .then(() => window.LWAuth.whenAuthReady())
    .then(() => window.LWAuth.getAvatar())
    .then((stored) => paint(stored))
    .catch((e) => console.warn('[settings-page.js] profile picture not loaded:', e));

  // Bfcache can restore the old picture; repaint from the session cache.
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) paint(session()?.avatar);
  });
}

function initSettingsPage() {
  const prefs = loadPrefs();

  initProfileAvatar();
  initThemeSelect();
  initMissionsDevBlock();

  const motionEl = document.getElementById('pref-reduced-motion');
  const mirrorEl = document.getElementById('pref-mirror-camera');
  const lowResEl = document.getElementById('pref-lowres-camera');

  // Suppress the switch transition for the initial sync only, or it visibly slides on every load when stored != HTML default.
  const switchEls = [motionEl, mirrorEl, lowResEl]
    .filter(Boolean)
    .map((input) => input.closest('.toggle-switch'))
    .filter(Boolean);
  switchEls.forEach((el) => el.classList.add('toggle-switch--no-transition'));

  if (motionEl) motionEl.checked = prefs.reducedMotion;
  if (mirrorEl) mirrorEl.checked = prefs.mirrorCamera !== false;
  if (lowResEl) lowResEl.checked = !!prefs.lowResCamera;
  applyReducedMotion(prefs.reducedMotion);

  // Force layout so the class-add applies before it is removed next frame.
  void document.body.offsetHeight;

  requestAnimationFrame(() => {
    switchEls.forEach((el) => el.classList.remove('toggle-switch--no-transition'));
  });

  motionEl?.addEventListener('change', () => {
    prefs.reducedMotion = motionEl.checked;
    savePrefs(prefs);
    applyReducedMotion(prefs.reducedMotion);
  });
  mirrorEl?.addEventListener('change', () => {
    prefs.mirrorCamera = mirrorEl.checked;
    savePrefs(prefs);
    document.documentElement.classList.toggle('lw-camera-unmirrored', !prefs.mirrorCamera);
  });
  lowResEl?.addEventListener('change', () => {
    prefs.lowResCamera = lowResEl.checked;
    savePrefs(prefs);
  });
  const goalEl = document.getElementById('pref-daily-goal');
  if (goalEl) {
    goalEl.value = String(prefs.dailyGoal);
    if (goalEl.value !== String(prefs.dailyGoal)) goalEl.value = String(DEFAULT_PREFS.dailyGoal);   // unknown stored value
    goalEl.addEventListener('change', () => {
      prefs.dailyGoal = Number(goalEl.value) || 0;
      savePrefs(prefs);
    });
  }

  // js/tour.js owns tour state; resetAll() then opens the dashboard with ?tour=1. Guarded by LWConfirmGuard since it clears the whole account's tour progress.
  const replayEl = document.getElementById('btn-replay-guides');
  replayEl?.addEventListener('click', async () => {
    if (!window.LWTour) return;
    const confirmed = await window.LWConfirmGuard('Do you want to reset all guided tours so they play again from the start?');
    if (!confirmed) return;
    window.LWTour.resetAll();
    window.location.href = 'dashboard.html?tour=1';
  });

}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initSettingsPage);
} else {
  initSettingsPage();
}