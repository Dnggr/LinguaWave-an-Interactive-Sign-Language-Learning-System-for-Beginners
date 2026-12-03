'use strict';

function escapeHtml(str) {
  return String(str == null ? '' : str).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

// A missing/old missions layer answers false, so this can never lock anyone out by itself.
function orientationPending() {
  const m = window.LWMissions;
  return !!(m && typeof m.isOrientationComplete === 'function' && !m.isOrientationComplete());
}

function toastLocked() {
  window.LinguaWave?.showToast?.('Finish Orientation first. It unlocks Chapter 1.', 'info');
}

function pickCurrentMission(missions) {
  // First incomplete UNLOCKED mission: the first incomplete one in list order may sit in a locked chapter.
  const reachable = missions.filter((m) => window.LWMissions.getMissionStatus(m, missions) !== 'locked');
  return reachable.find((m) => window.LWMissions.getMissionProgress(m) < 1)
    || reachable[reachable.length - 1]
    || missions[0]
    || null;
}

function currentSignInProgress(mission) {
  if (!mission) return null;
  for (const item of mission.items) {
    if (!item.signId) continue;
    if (window.LWMissions.getLessonProgress(mission, item.signId) < 1) return item.signId;
  }
  return null;
}

// Same item roll-up as js/progress-page.js tallyItems() so Overall Progress agrees with pages/progress.html.
function tallyItems(missions) {
  let total = 0, done = 0;
  missions.forEach((m) => {
    m.items.forEach((item, i) => {
      total++;
      if (window.LWMissions.isItemComplete(m, i, item)) done++;
    });
  });
  return { total, done, pct: total > 0 ? Math.round((done / total) * 100) : 0 };
}

function statusMeta(status) {
  switch (status) {
    case 'done': return { label: 'Completed', badge: 'badge--done' };
    case 'current': return { label: 'In progress', badge: 'badge--intermediate' };
    case 'locked': return { label: 'Locked', badge: 'badge--locked' };
    default: return { label: 'Available', badge: 'badge--basic' };
  }
}

function greetingWord() {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good Morning,';
  if (hour < 18) return 'Good Afternoon,';
  return 'Good Evening,';
}

function renderGreeting() {
  const el = document.getElementById('dash-greeting-word');
  if (el) el.textContent = greetingWord();
}

const BANNER_ART = `
<div class="mission-banner__art" aria-hidden="true">
      <svg viewBox="0 0 320 320" fill="none" xmlns="http://www.w3.org/2000/svg">
        <circle cx="160" cy="160" r="150" fill="rgba(255,255,255,.14)" />
        <path d="M110 220c-6-40-14-70-14-100 0-14 10-24 22-24s20 10 20 24v50" stroke="#fff" stroke-opacity=".9" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
        <path d="M138 170V90c0-13 9-23 21-23s21 10 21 23v80" stroke="#fff" stroke-opacity=".9" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
        <path d="M180 170V100c0-13 9-23 21-23s21 10 21 23v90" stroke="#fff" stroke-opacity=".9" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
        <path d="M222 190v-60c0-12 8-21 19-21s19 9 19 21v70c0 44-30 80-74 80h-14c-38 0-58-20-70-50l-16-40c-5-13 1-24 12-28 9-3 18 1 23 12l14 28" stroke="#fff" stroke-opacity=".9" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="rgba(255,255,255,.12)"/>
        <path d="M90 250c22 20 46 30 72 30" stroke="#fff" stroke-width="4" stroke-linecap="round" fill="none" opacity=".5"/>
      </svg>
    </div>
`;

function renderOrientationBanner(el) {
  const o = window.LWMissions.getOrientation();
  el.innerHTML = `
    <div class="mission-banner__text">
      <p class="mission-banner__eyebrow">Start here</p>
      <h2 class="mission-banner__title">${escapeHtml(o.title)}</h2>
      <p class="mission-banner__desc">${escapeHtml(o.goal)} Finish it to unlock Chapter 1.</p>
      <a href="${o.href}" class="btn btn--primary btn--lg mission-banner__cta">
        ${window.LWIcons.markup('continue_mission', { size: 'sm' })}<span class="lw-icon-label">Start Orientation</span>
      </a>
    </div>
    ${BANNER_ART}
  `;
}

function renderMissionBanner(missions) {
  const el = document.getElementById('mission-banner');
  if (orientationPending()) { renderOrientationBanner(el); return; }
  const mission = pickCurrentMission(missions);

  if (!mission) {
    el.innerHTML = `<p class="text-muted">No live missions found — is <code>js/missions.js</code> loaded?</p>`;
    return;
  }

  const pct = Math.round(window.LWMissions.getMissionProgress(mission) * 100);
  const started = pct > 0;

  el.innerHTML = `
    <div class="mission-banner__text">
      <p class="mission-banner__eyebrow">${started ? "Continue your mission" : "Today's mission"}</p>
      <h2 class="mission-banner__title">${escapeHtml(mission.title)}</h2>
      <p class="mission-banner__desc">${escapeHtml(mission.goal)}</p>
      <a href="mission-overview.html?mission=${encodeURIComponent(mission.category)}" class="btn btn--primary btn--lg mission-banner__cta">
        ${window.LWIcons.markup('continue_mission', { size: 'sm' })}<span class="lw-icon-label">${started ? 'Continue Mission' : 'Start Mission'}</span>
      </a>
    </div>
    ${BANNER_ART}
  `;
}

function renderProgressCard(missions) {
  const el = document.getElementById('progress-card');
  const items = tallyItems(missions);
  const chapters = window.LWMissions.getCategoryGroups();
  const currentChId = window.LWMissions.getCurrentChapterId(missions);
  const chapter = orientationPending() ? null : (chapters.find((c) => c.id === currentChId) || null);
  const missionsCompleted = missions.filter((m) => window.LWMissions.getMissionProgress(m) >= 1).length;
  const streak = window.LWMissions.getStreakSummary();
  const hearts = window.LWMissions.getHeartsState();

  el.innerHTML = `
    <div class="progress-card__top">
      <div class="progress-ring" id="dash-progress-ring">
        <span class="progress-ring__pct">${items.pct}%</span>
      </div>
      <div class="progress-card__level">
        <span class="progress-card__level-eyebrow">${chapter ? `Chapter ${chapter.order}` : (orientationPending() ? 'Your first step' : 'Your Progress')}</span>
        <span class="progress-card__level-title">${chapter ? escapeHtml(chapter.title) : (orientationPending() ? 'Orientation' : 'Overall Progress')}</span>
      </div>
    </div>
    <div class="progress-card__stats">
      <div class="progress-card__stat">
        <span class="progress-card__stat-value">${missionsCompleted}/${missions.length}</span>
        <span class="progress-card__stat-label">Missions Complete</span>
      </div>
      <div class="progress-card__stat">
        <span class="progress-card__stat-value">${streak.currentStreak}d</span>
        <span class="progress-card__stat-label">Day Streak</span>
      </div>
      <div class="progress-card__stat">
        <span class="progress-card__stat-value">${hearts.hearts}/${hearts.maxHearts}</span>
        <span class="progress-card__stat-label">Mastery Hearts</span>
      </div>
    </div>
  `;
  const ring = document.getElementById('dash-progress-ring');
  if (ring) ring.style.setProperty('--pct', items.pct);
}

function renderOrientationCard() {
  const section = document.getElementById('orientation-section');
  const el = document.getElementById('orientation-card');
  if (!section || !el) return;
  if (!orientationPending()) {
    section.hidden = true;
    el.innerHTML = '';
    return;
  }
  // The mission banner already leads with Orientation while it is pending; a second card would repeat it.
  if (document.getElementById('mission-banner')?.textContent.includes(window.LWMissions.getOrientation().title)) {
    section.hidden = true;
    el.innerHTML = '';
    return;
  }
  const o = window.LWMissions.getOrientation();
  section.hidden = false;
  el.innerHTML = `
    <a href="${o.href}" class="card path-row path-row--orientation">
      <span class="path-row__num" aria-hidden="true">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>
      </span>
      <div class="path-row__body">
        <p class="path-row__title">${escapeHtml(o.title)}</p>
        <p class="path-row__goal">Read it through to unlock Chapter 1.</p>
      </div>
      <div class="path-row__meta">
        <span class="badge badge--basic">Start here</span>
        <svg class="path-row__chevron" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>
      </div>
    </a>
  `;
}

const LEARNING_PATH_TILE_COUNT = 6;

function collectLearningPathMissions(missions) {
  const chapters = window.LWMissions.getCategoryGroups();
  const currentChId = window.LWMissions.getCurrentChapterId(missions);
  const startIdx = Math.max(0, chapters.findIndex((c) => c.id === currentChId));
  const ordered = chapters.slice(startIdx).concat(chapters.slice(0, startIdx));

  const out = [];
  for (const ch of ordered) {
    const inChapter = missions.filter((m) => m.categoryGroup === ch.id);
    for (const m of inChapter) {
      out.push(m);
      if (out.length >= LEARNING_PATH_TILE_COUNT) return out;
    }
  }
  return out;
}

function renderLearningPath(missions) {
  const el = document.getElementById('learning-path-grid');
  const picked = collectLearningPathMissions(missions);

  if (!picked.length) {
    el.innerHTML = `<p class="text-muted">No live missions found.</p>`;
    return;
  }

  el.innerHTML = picked.map((m) => {
    const status = window.LWMissions.getMissionStatus(m, missions);
    const meta = statusMeta(status);
    const missionItems = tallyItems([m]);
    const locked = status === 'locked';
    const tag = locked ? 'div' : 'a';
    const hrefAttr = locked ? '' : `href="mission-overview.html?mission=${encodeURIComponent(m.category)}"`;
    return `
      <${tag} class="path-tile path-tile--${status}" ${hrefAttr}>
        <span class="path-tile__icon">${window.LWIcons.markup(m.category, { size: 'md' })}</span>
        <span class="path-tile__title">${escapeHtml(m.title)}</span>
        <span class="path-tile__count">${missionItems.done} / ${missionItems.total}</span>
        <span class="badge ${meta.badge} path-tile__badge">${meta.label}</span>
      </${tag}>
    `;
  }).join('');
}

function renderRecommended(missions) {
  const el = document.getElementById('recommended-grid');
  const gated = orientationPending();
  const mission = gated ? null : pickCurrentMission(missions);
  const signId = currentSignInProgress(mission);

  const practiceHref = mission
    ? `camera-practice.html?level=${encodeURIComponent(mission.level)}&category=${encodeURIComponent(mission.category)}${signId ? `&sign=${encodeURIComponent(signId)}` : ''}`
    : 'camera-practice.html';
  const quizHref = mission ? `mastery-quiz.html?mission=${encodeURIComponent(mission.category)}` : 'mastery-quiz.html';
  const missionHref = mission ? `mission-overview.html?mission=${encodeURIComponent(mission.category)}` : 'learn.html';

  const cards = [
    {
      icon: 'camera', tone: 'teal',
      title: 'Practice Check',
      desc: 'Record your sign and get instant feedback.',
      cta: 'Start Practice', href: practiceHref, btn: 'btn--secondary', gated: true,
    },
    {
      icon: 'asking_questions', tone: 'violet',
      title: 'Quick Quiz',
      desc: 'Test your knowledge in a short mastery quiz.',
      cta: 'Take Quiz', href: quizHref, btn: 'btn--secondary', gated: true,
    },
    {
      icon: 'celebration', tone: 'orange',
      title: 'Daily Challenge',
      desc: mission ? `Keep your streak alive with &ldquo;${escapeHtml(mission.title)}.&rdquo;` : 'Keep your streak alive.',
      cta: 'Start Challenge', href: missionHref, btn: 'btn--secondary', gated: true,
    },
    {
      icon: 'phrasebook', tone: 'success',
      title: 'Explore Dictionary',
      desc: 'Browse every chapter and sign at your own pace.',
      cta: 'Open Dictionary', href: 'learn.html', btn: 'btn--secondary',
    },
  ];

  el.innerHTML = cards.map((c) => {
    const locked = gated && c.gated;
    return `
    <div class="card rec-card${locked ? ' rec-card--locked' : ''}">
      <span class="rec-card__icon rec-card__icon--${c.tone}">${window.LWIcons.markup(c.icon, { size: 'md' })}</span>
      <p class="rec-card__title">${c.title}</p>
      <p class="rec-card__desc">${c.desc}</p>
      ${locked
        ? `<a role="link" aria-disabled="true" tabindex="0" class="btn ${c.btn} btn--sm rec-card__cta" title="Finish Orientation to unlock">${window.LWIcons.markup('chapter_lock', { size: 'sm' })}<span class="lw-icon-label">Locked</span></a>`
        : `<a href="${c.href}" class="btn ${c.btn} btn--sm rec-card__cta">${c.cta}</a>`}
    </div>
  `;
  }).join('');
}

// Daily goal (Settings > Preferences, lw-preferences.dailyGoal, default 10 lesson steps; 0 hides it). Local-only like other prefs.
function renderDailyGoal() {
  const el = document.getElementById('dash-goal');
  const M = window.LWMissions;
  if (!el || typeof M?.getTodayItemCount !== 'function') return;
  let goal = 10;
  try { const p = JSON.parse(localStorage.getItem('lw-preferences') || '{}'); if (p.dailyGoal !== undefined) goal = Number(p.dailyGoal) || 0; } catch { /* default */ }
  if (!goal || orientationPending()) { el.hidden = true; return; }
  const done = M.getTodayItemCount(), met = done >= goal, pct = Math.min(100, Math.round((done / goal) * 100));
  el.classList.toggle('is-met', met);
  el.innerHTML = `
    <span class="dash-goal__label">Today's goal</span>
    <div class="dash-goal__bar"><div class="xp-bar" role="progressbar" aria-label="Daily goal progress" aria-valuemin="0" aria-valuemax="${goal}" aria-valuenow="${Math.min(done, goal)}"><i style="--p:${pct / 100}"></i></div></div>
    <span class="dash-goal__text">${met ? `Done! ${done} steps today` : `${done} / ${goal} steps`}</span>
    <a class="dash-goal__edit" href="settings.html#settings-preferences">Change</a>`;
  el.hidden = false;
}

function renderDashboard() {
  const missions = window.LWMissions.getAllMissions();
  renderGreeting();
  renderMissionBanner(missions);
  renderProgressCard(missions);
  renderOrientationCard();
  renderDailyGoal();
  renderLearningPath(missions);
  renderRecommended(missions);
}

function initPage() {
  if (!window.LWMissions) {
    document.getElementById('mission-banner').innerHTML =
      `<p class="text-muted">Loading real content failed — check that js/missions.js loaded.</p>`;
    return;
  }

  // Render from localStorage first so paint never waits on the network; re-render only if the Firestore reconcile changes something.
  renderDashboard();
  window.LWMissions.whenMissionsSyncReady().then(renderDashboard);

  // Listeners sit on stable containers because tiles/shortcuts are re-rendered wholesale.
  function explainLock(e, selector) {
    const hit = e.target.closest(selector);
    if (!hit || !orientationPending()) return;
    e.preventDefault();
    window.LinguaWave?.triggerLockedFeedback?.(hit);
    toastLocked();
  }
  document.getElementById('learning-path-grid')?.addEventListener('click', (e) => explainLock(e, '.path-tile--locked'));
  document.getElementById('recommended-grid')?.addEventListener('click', (e) => explainLock(e, '.rec-card__cta[aria-disabled="true"]'));
  document.getElementById('recommended-grid')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') explainLock(e, '.rec-card__cta[aria-disabled="true"]');
  });

  // Back/forward cache restore would otherwise show a stale lock state.
  window.addEventListener('pageshow', (e) => { if (e.persisted) renderDashboard(); });
}

// XP level strip; LWXP is a module that may load after this classic script, hence lwxp-ready.
function renderXpStrip() {
  const el = document.getElementById('dash-xp');
  if (!el) return;
  const draw = (xp) => {
    const X = window.LWXP, p = X.levelProgress(xp || 0), tier = X.tierOf(p.level);
    el.style.setProperty('--tier', tier.color);
    el.innerHTML = `
      <a class="dash-xp__level" href="profile.html">Level ${p.level} <span>${escapeHtml(tier.name)}</span></a>
      <div class="dash-xp__bar"><div class="xp-bar" role="progressbar" aria-label="Progress to next level" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${p.pct}"><i style="--p:${p.pct / 100}"></i></div></div>
      <span class="dash-xp__text">${p.maxed ? 'Max level' : `${p.into} / ${p.need} XP`}</span>`;
    el.hidden = false;
  };
  const init = async () => {
    const X = window.LWXP;
    if (!X?.getMyState) return;
    try {
      const st = await X.getMyState();
      if (!st && !window.LWAuth?.getCurrentUser?.()) return;   // guest: no XP; a new account has no xpState yet and starts at Level 1
      draw(st?.xp);
      X.onUpdate((res) => { if (typeof res?.xp === 'number') draw(res.xp); });
    } catch (e) { console.warn('[dashboard] XP strip unavailable:', e); }
  };
  if (window.LWXP) init(); else document.addEventListener('lwxp-ready', init, { once: true });
}
renderXpStrip();

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initPage);
} else {
  initPage();
}