// Each page's inline <head> snippet paints data-theme from localStorage 'lw-theme' before CSS loads (prevents flash);
// renaming that key resets saved preferences. Preference is 'system'|'light'|'dark'; data-theme is always light|dark.

const THEME_STORAGE_KEY = 'lw-theme';
// Must mirror --clr-bg light/dark in css/style.css and the inline <head> snippet.
const THEME_BG = { light: '#F8FAFC', dark: '#0F172A' };
const systemSchemeQuery = matchMedia('(prefers-color-scheme: light)');

function getThemePreference() {
  return localStorage.getItem(THEME_STORAGE_KEY) || 'system';
}

function resolveTheme(pref) {
  return pref === 'system' ? (systemSchemeQuery.matches ? 'light' : 'dark') : pref;
}

function getCurrentTheme() {
  return document.documentElement.getAttribute('data-theme') || 'dark';
}

// Only writer of theme attributes (instant, animated and cross-tab paths all funnel here). Persistence lives in applyTheme().
function commitTheme(pref, resolved) {
  const root = document.documentElement;
  root.setAttribute('data-theme', resolved);
  root.setAttribute('data-theme-pref', pref);
  root.style.colorScheme = resolved;
  root.style.background = THEME_BG[resolved];
  syncToggleButtons(resolved);
  syncSegmentedControls(pref);
}

// originSource: pressed Element or {x, y} viewport px; omitted means reveal from a visible theme control.
function applyTheme(pref, originSource) {
  const resolved = resolveTheme(pref);
  const root = document.documentElement;
  const changes = root.getAttribute('data-theme') !== resolved;

  // Persist before animating so an interrupted reveal still saves; localStorage can throw in private mode.
  try { localStorage.setItem(THEME_STORAGE_KEY, pref); } catch (e) { }

  // Finish an in-flight fallback transition so this change sees the real DOM.
  if (activeThemeVeil) activeThemeVeil.abort();

  if (!changes || !canAnimateTheme()) {
    commitTheme(pref, resolved);
    return;
  }
  runThemeTransition(resolveThemeOrigin(originSource), resolved, () => commitTheme(pref, resolved));
}

// Quick toggle always picks explicit light/dark (overrides 'system').
function toggleTheme(source) {
  if (source && source.currentTarget) source = source.currentTarget;
  // pendingTheme makes a mid-animation second press flip back instead of re-choosing the same theme.
  applyTheme((pendingTheme || getCurrentTheme()) === 'light' ? 'dark' : 'light', source);
}

let themeTransitionSeq = 0;   // older transition's cleanup must not strip a newer one's state
let activeThemeVeil = null;
let pendingTheme = null;

function prefersReducedMotionTheme() {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
      document.documentElement.classList.contains('lw-force-reduced-motion');
  } catch (e) {
    return false;
  }
}

function canAnimateTheme() {
  // Pages opt out via data-lw-theme-transition="off" on <html> (index.html keeps its own hero spin).
  return document.documentElement.dataset.lwThemeTransition !== 'off' &&
    document.visibilityState !== 'hidden' && !prefersReducedMotionTheme();
}

// Origin: pressed control, else on-screen .theme-switch, else active segment. Zero-size rects (hidden controls) are skipped;
// result is clamped into the viewport so an off-screen control still sweeps from its side.
function resolveThemeOrigin(source) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const clamp = (v, max) => Math.min(Math.max(v, 0), max);
  const centre = (el, rect) => ({
    x: clamp(rect.left + rect.width / 2, vw),
    y: clamp(rect.top + rect.height / 2, vh),
    el,
  });

  if (source && typeof source.x === 'number' && typeof source.y === 'number') {
    return { x: clamp(source.x, vw), y: clamp(source.y, vh), el: null };
  }
  if (source && typeof source.getBoundingClientRect === 'function') {
    const rect = source.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) return centre(source, rect);
  }

  const candidates = Array.from(document.querySelectorAll('.theme-switch'));
  const activeOpt = document.querySelector('.theme-segmented__opt--active');
  if (activeOpt) candidates.push(activeOpt);
  let offscreen = null;
  for (const el of candidates) {
    const rect = el.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) continue;
    const onScreen = rect.right > 0 && rect.left < vw && rect.bottom > 0 && rect.top < vh;
    if (onScreen) return centre(el, rect);
    if (!offscreen) offscreen = centre(null, rect);
  }
  return offscreen || { x: vw / 2, y: vh / 2, el: null };
}

// +2px so anti-aliasing can't leave a hairline gap in the farthest corner.
function themeCoverRadius(x, y) {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const farthest = Math.max(
    Math.hypot(x, y),
    Math.hypot(w - x, y),
    Math.hypot(x, h - y),
    Math.hypot(w - x, h - y)
  );
  return Math.ceil(farthest) + 2;
}

function pulseThemeControl(el) {
  if (!el || !el.classList || !el.classList.contains('theme-switch')) return;
  el.classList.remove('is-theme-pulse');
  void el.offsetWidth; // reflow restarts the animation if one is still running
  el.classList.add('is-theme-pulse');
  el.addEventListener('animationend', () => el.classList.remove('is-theme-pulse'), { once: true });
}

function runThemeTransition(origin, resolved, commit) {
  const root = document.documentElement;
  const seq = ++themeTransitionSeq;
  const radius = themeCoverRadius(origin.x, origin.y);

  // css/style.css §5c reads these three.
  root.style.setProperty('--theme-origin-x', `${origin.x}px`);
  root.style.setProperty('--theme-origin-y', `${origin.y}px`);
  root.style.setProperty('--theme-transition-radius', `${radius}px`);
  // Freeze element colour transitions; the live new snapshot would otherwise fade inside the revealed area.
  root.classList.add('lw-theme-switching');

  pendingTheme = resolved;
  let committed = false;
  const commitOnce = () => {
    if (committed) return;
    committed = true;
    commit();
    if (seq === themeTransitionSeq) pendingTheme = null; // a newer transition may already own it
    pulseThemeControl(origin.el);
  };
  const cleanup = () => {
    if (seq !== themeTransitionSeq) return; // a newer transition owns these now
    root.classList.remove('lw-theme-switching');
    root.style.removeProperty('--theme-origin-x');
    root.style.removeProperty('--theme-origin-y');
    root.style.removeProperty('--theme-transition-radius');
  };

  if (typeof document.startViewTransition === 'function') {
    try {
      const vt = document.startViewTransition(commitOnce);
      vt.ready.catch(() => { });
      vt.finished.then(cleanup, cleanup);
      return;
    } catch (err) {
      // fall through to the overlay (commitOnce guards a double commit)
    }
  }
  runThemeVeil(origin, radius, resolved, commitOnce, cleanup);
}

function runThemeVeil(origin, radius, resolved, commitOnce, cleanup) {
  const veil = document.createElement('div');
  veil.className = 'lw-theme-veil';
  veil.setAttribute('aria-hidden', 'true');
  veil.style.background = THEME_BG[resolved];
  const at = `${origin.x}px ${origin.y}px`;

  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    commitOnce();
    veil.remove();
    if (activeThemeVeil === handle) activeThemeVeil = null;
    cleanup();
  };
  const handle = { abort: finish };
  activeThemeVeil = handle;

  document.body.appendChild(veil);
  if (typeof veil.animate !== 'function') { finish(); return; }
  const grow = veil.animate(
    [{ clipPath: `circle(0px at ${at})` }, { clipPath: `circle(${radius}px at ${at})` }],
    { duration: 680, easing: 'cubic-bezier(.4, .1, .2, 1)', fill: 'forwards' }
  );
  grow.finished.then(() => {
    if (finished) return;
    commitOnce();
    return veil.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 240, easing: 'ease-out', fill: 'forwards' }).finished;
  }).then(finish, finish);
}

// Switch visuals are driven solely by aria-checked in CSS.
function syncToggleButtons(resolvedTheme) {
  const isDark = resolvedTheme === 'dark';
  document.querySelectorAll('.theme-switch').forEach((btn) => {
    btn.setAttribute('aria-checked', isDark ? 'true' : 'false');
    const label = `Switch to ${isDark ? 'light' : 'dark'} theme`;
    btn.setAttribute('aria-label', label);
    btn.setAttribute('title', label);
  });
}

function syncSegmentedControls(pref) {
  document.querySelectorAll('.theme-segmented').forEach((group) => {
    group.querySelectorAll('.theme-segmented__opt').forEach((opt) => {
      const active = opt.dataset.themeValue === pref;
      opt.classList.toggle('theme-segmented__opt--active', active);
      opt.setAttribute('aria-checked', active ? 'true' : 'false');
    });
  });
}

function initThemeToggles() {
  // Suppress transitions for the initial sync so the hardcoded aria-checked default doesn't animate on every load.
  const switches = document.querySelectorAll('.theme-switch');
  const segmented = document.querySelectorAll('.theme-segmented');
  switches.forEach((btn) => btn.classList.add('theme-switch--no-transition'));
  segmented.forEach((el) => el.classList.add('theme-segmented--no-transition'));

  syncToggleButtons(getCurrentTheme());
  syncSegmentedControls(getThemePreference());

  // Force layout so the no-transition classes take effect before removal next frame.
  void document.body.offsetHeight;

  requestAnimationFrame(() => {
    switches.forEach((btn) => btn.classList.remove('theme-switch--no-transition'));
    segmented.forEach((el) => el.classList.remove('theme-segmented--no-transition'));
  });

  switches.forEach((btn) => {
    btn.onclick = (e) => toggleTheme(e.currentTarget);
  });

  segmented.forEach((group) => {
    group.querySelectorAll('.theme-segmented__opt').forEach((opt) => {
      opt.onclick = () => applyTheme(opt.dataset.themeValue, opt);
    });
  });
}

window.addEventListener('storage', (e) => {
  if (e.key === THEME_STORAGE_KEY && e.newValue) {
    // Instant: no origin in this tab.
    commitTheme(e.newValue, resolveTheme(e.newValue));
  }
});

// Fallback for pages whose <head> snippet lacks the Reduced Motion line; also applies the camera mirror pref and syncs both across tabs.
function applyStoredPrefs(raw) {
  let prefs = {};
  try { prefs = JSON.parse(raw || '{}') || {}; } catch (err) { }
  document.documentElement.classList.toggle('lw-force-reduced-motion', !!prefs.reducedMotion);
  document.documentElement.classList.toggle('lw-camera-unmirrored', prefs.mirrorCamera === false);
}
try { applyStoredPrefs(localStorage.getItem('lw-preferences')); } catch (err) { }

window.addEventListener('storage', (e) => {
  if (e.key === 'lw-preferences') applyStoredPrefs(e.newValue);
});

systemSchemeQuery.addEventListener('change', () => {
  if (getThemePreference() === 'system') applyTheme('system');
});

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initThemeToggles);
} else {
  initThemeToggles();
}