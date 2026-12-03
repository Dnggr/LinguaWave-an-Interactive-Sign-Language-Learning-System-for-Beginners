// Pass rule: no score threshold. Each wrong answer spends a heart (consumeHeartForIncorrectAnswer); emptying the pool stops the quiz,
// so reaching finishQuiz() IS passing. ?review=due runs a hearts-free review round over LWMissions.getReviewQueue() instead:
// it never spends hearts or marks completion, only records results. SAMPLE_CATEGORY_GROUPS must match mission-overview.js / lesson.js SAMPLE_MASTERY_QUIZ_CHAPTERS.
'use strict';

const SAMPLE_CATEGORY_GROUPS = [
  'asl_foundations', 'introduce_yourself',
  'express_feelings', 'daily_actions', 'describing_things',
  'home_family', 'school_life', 'food_nature',
  'clothing_belongings', 'people_places_time', 'having_a_conversation',
];
const MAX_QUESTIONS = 15;
// Tiny missions (1-2 signs) are topped up to this many questions with signs from earlier missions in the same chapter.
const MIN_QUESTIONS = 4;
const MAX_REVIEW_QUESTIONS = 10;
const isReviewMode = () => new URLSearchParams(window.location.search).get('review') === 'due';
const AUTO_ADVANCE_DELAY_MS = 1500;

// Set on the first answer; blocks the post-sync re-render once a heart may already be spent.
let quizAnswerStarted = false;

function getMissionParam() {
  const params = new URLSearchParams(window.location.search);
  return params.get('mission');
}

function escapeHtml(str) {
  return String(str == null ? '' : str).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

// onerror on each <source>: Chromium fires 'error' on the failing <source>, not the <video> (see lesson.js mediaBlockHtml).
function mediaBlockHtml(sign) {
  if (!sign) {
    return `<div class="lesson-media lesson-media--missing">Sign data not found.</div>`;
  }
  const safeVideo = escapeHtml(sign.videoUrl || '');
  const safeImage = escapeHtml(sign.imageUrl || '');
  const safeTitle = escapeHtml(sign.title || sign.signId);
  return `
    <div class="lesson-media">
      <video class="lesson-media__video" autoplay muted loop playsinline
             onerror="var m=this.closest('.lesson-media'); if (!m) return; var v=m.querySelector('.lesson-media__video'); var f=m.querySelector('.lesson-media__fallback'); if (v) v.style.display='none'; if (f) f.style.display='flex'; var i=f&&f.querySelector('img[data-src]'); if (i) { if (i.dataset.src) { i.src=i.dataset.src; } else { i.style.display='none'; f.classList.add('lesson-media__fallback--text-only'); } i.removeAttribute('data-src'); }">
        <source src="${safeVideo}" type="video/mp4"
                onerror="var m=this.closest('.lesson-media'); if (!m) return; var v=m.querySelector('.lesson-media__video'); var f=m.querySelector('.lesson-media__fallback'); if (v) v.style.display='none'; if (f) f.style.display='flex'; var i=f&&f.querySelector('img[data-src]'); if (i) { if (i.dataset.src) { i.src=i.dataset.src; } else { i.style.display='none'; f.classList.add('lesson-media__fallback--text-only'); } i.removeAttribute('data-src'); }">
      </video>
      <div class="lesson-media__fallback">
        <img class="lesson-media__img" alt="${safeTitle}" data-src="${safeImage}"
             onerror="this.style.display='none'; this.parentElement.classList.add('lesson-media__fallback--text-only');">
        <p class="lesson-media__hint text-muted" data-video-path="${safeVideo || ''}">
          The video for this sign isn't available yet, so here's the sign name instead.
        </p>
      </div>
    </div>
  `;
}

function shuffleDeterministic(arr, seedStr) {
  let seed = 0;
  for (let i = 0; i < seedStr.length; i++) seed = (seed * 31 + seedStr.charCodeAt(i)) >>> 0;
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i--) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    const j = seed % (i + 1);
    const tmp = out[i]; out[i] = out[j]; out[j] = tmp;
  }
  return out;
}

function letterFor(i) {
  return String.fromCharCode(65 + i);
}

function formatCountdown(targetIso) {
  const ms = new Date(targetIso).getTime() - Date.now();
  if (ms <= 0) return 'less than a minute';
  const totalMin = Math.ceil(ms / 60000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function heartsRowHtml(heartsState) {
  const hearts = Array.from({ length: heartsState.maxHearts }, (_, i) =>
    `<span class="heart ${i < heartsState.hearts ? 'heart--full' : 'heart--empty'}" aria-hidden="true">&#10084;</span>`
  ).join('');
  // "remaining" wording: a heart is spent per wrong answer, not per attempt.
  return `<span class="quiz-hearts-row" id="mq-hearts-row" title="${heartsState.hearts} of ${heartsState.maxHearts} Mastery Hearts remaining">${hearts}</span>`;
}

function uniqueSignIds(mission) {
  const seen = new Set();
  const out = [];
  mission.items.forEach((item) => {
    if (item.signId && !seen.has(item.signId)) {
      seen.add(item.signId);
      out.push(item.signId);
    }
  });
  return out;
}

// Signs with a PRACTICE difficultyRamp get 3 options (near-neighbor distractor preferred); others get the flat 4-option grid.
function questionOptionCount(mission, signId) {
  const hasRamp = mission.items.some((it) => it.kind === 'PRACTICE' && it.signId === signId && !!it.difficultyRamp);
  return hasRamp ? 3 : 4;
}

// Random seed memoized per page load: a retake (fresh load) reshuffles, but the optimistic + post-sync double render
// within one attempt must produce the same order. Deliberately not persisted.
let quizAttemptSeed = null;
function getQuizAttemptSeed() {
  if (quizAttemptSeed === null) {
    quizAttemptSeed = Math.random().toString(36).slice(2);
  }
  return quizAttemptSeed;
}

// Option sets memoized per mission+sign for this page load so the double render (optimistic, then post-sync) agrees.
const quizOptionsCache = new Map();

function buildQuizQuestions(mission) {
  const allSignIds = uniqueSignIds(mission);
  const shuffled = shuffleDeterministic(allSignIds, `${mission.id}_mastery_quiz_${getQuizAttemptSeed()}`);
  // Signs answered wrong in the lesson (review box 0 with misses) are always asked; they fill the cap first.
  const missed = (id) => { const r = window.LWMissions.getSignReview?.(id); return !!(r && r.box === 0 && r.misses > 0); };
  const ordered = shuffled.filter(missed).concat(shuffled.filter((id) => !missed(id)));
  const picked = shuffleDeterministic(ordered.slice(0, Math.min(MAX_QUESTIONS, ordered.length)), `${mission.id}_order_${getQuizAttemptSeed()}`);
  const asked = picked.map((signId) => ({ signId, source: mission }));
  if (asked.length < MIN_QUESTIONS) {
    const all = window.LWMissions.getAllMissions();
    const earlier = all.slice(0, all.findIndex((m) => m.id === mission.id))
      .filter((m) => m.categoryGroup === mission.categoryGroup).reverse();
    const have = new Set(picked);
    for (const m of earlier) {
      for (const signId of shuffleDeterministic(uniqueSignIds(m), `${m.id}_topup_${getQuizAttemptSeed()}`)) {
        if (asked.length >= MIN_QUESTIONS) break;
        if (!have.has(signId)) { have.add(signId); asked.push({ signId, source: m }); }
      }
      if (asked.length >= MIN_QUESTIONS) break;
    }
  }

  return asked.map(({ signId, source }) => {
    const count = questionOptionCount(source, signId);
    const cacheKey = `${mission.id}::${source.id}::${signId}`;
    let built = quizOptionsCache.get(cacheKey);
    if (!built) {
      const categorySignIds = window.LWMissions.getCategorySigns(source.level, source.category);
      built = (window.LWMissionsLoop && typeof window.LWMissionsLoop.buildRecognizeOptions === 'function')
        ? window.LWMissionsLoop.buildRecognizeOptions(source.level, signId, categorySignIds, count, true)
        : { correct: signId, options: [signId] };
      quizOptionsCache.set(cacheKey, built);
    }
    return { signId, level: source.level, correct: built.correct, options: built.options.slice() };
  });
}

function buildReviewQuestions(queue) {
  return queue.slice(0, MAX_REVIEW_QUESTIONS).map((entry) => {
    const categorySignIds = window.LWMissions.getCategorySigns(entry.level, entry.mission.category);
    const built = window.LWMissionsLoop.buildRecognizeOptions(entry.level, entry.signId, categorySignIds, 4, true);
    return { signId: entry.signId, level: entry.level, correct: built.correct, options: built.options.slice() };
  });
}

// `from` is an allow-list (only "lesson"); anything else returns to the mission overview.
function configureBackLink(mission) {
  const link = document.getElementById('mq-back');
  const label = document.getElementById('mq-back-label');
  if (!link || !label) return;
  const from = new URLSearchParams(window.location.search).get('from');
  const category = encodeURIComponent(mission.category);
  if (from === 'lesson') {
    link.href = `lesson.html?mission=${category}`;
    label.textContent = 'Back to lesson';
  } else {
    link.href = `mission-overview.html?mission=${category}`;
    label.textContent = 'Back to mission overview';
  }
}

function renderNotFound() {
  document.getElementById('mq-content').innerHTML =
    `<p class="text-muted">No mission found for that link. <a href="learn.html">Back to all missions</a>.</p>`;
}

function renderNotSampledYet(mission) {
  // Defensive only: every real categoryGroup is in SAMPLE_CATEGORY_GROUPS.
  document.getElementById('mq-content').innerHTML = `
    <div class="note-banner">
      This sample build of the Mastery Quiz now covers all 12 chapters. "${escapeHtml(mission.title)}"
      isn't part of it. This can happen with a stale link, a typed URL, or a category not yet added to
      SAMPLE_CATEGORY_GROUPS.
    </div>
    <div class="lesson-actions">
      <a href="mission-overview.html?mission=${encodeURIComponent(mission.category)}" class="btn btn--secondary btn--lg">Back to Mission Overview</a>
    </div>
  `;
}

// Used as both the pre-quiz gate and the mid-quiz stop. The popup can't be dismissed; its actions are the only way out.
// opts.justFailed (from handleAnswer only) changes wording and plays the heart-break animation.
function renderOutOfHearts(mission, heartsState, opts) {
  const category = encodeURIComponent(mission.category);
  const canReview = window.LWMissions.canReviewMission(mission);
  const lessonHref = `lesson.html?mission=${category}${canReview ? '&review=1' : ''}`;
  if (opts && opts.justFailed) {
    // Leave the last question frozen behind the popup; disabled options keep it inert for keyboard/assistive tech too.
    document.querySelectorAll('#mq-options .lesson-option').forEach((btn) => { btn.disabled = true; });
    const heartsRow = document.getElementById('mq-hearts-row');
    if (heartsRow) heartsRow.outerHTML = heartsRowHtml(heartsState);
  } else {
    document.getElementById('mq-content').innerHTML = '';
    const backLink = document.getElementById('mq-back');
    if (backLink) backLink.hidden = true;
  }
  openOutOfHeartsDialog({
    heartsState,
    lessonHref,
    lessonLabel: canReview ? 'Review the mission' : 'Start the mission',
    overviewHref: `mission-overview.html?mission=${category}`,
    justFailed: !!(opts && opts.justFailed)
  });
}

// At most one interval: cleared on every open, on close, and on pagehide.
let outOfHeartsTimerId = null;

function clearOutOfHeartsTimer() {
  if (outOfHeartsTimerId !== null) {
    clearInterval(outOfHeartsTimerId);
    outOfHeartsTimerId = null;
  }
}
window.addEventListener('pagehide', clearOutOfHeartsTimer);

function oohHeartSvg() {
  return '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 21.2c-.3 0-.6-.1-.8-.3C7.3 17.9 2 13.6 2 8.9 2 6.2 4.1 4 6.8 4c1.9 0 3.7 1 5.2 2.9C13.5 5 15.3 4 17.2 4 19.9 4 22 6.2 22 8.9c0 4.7-5.3 9-9.2 12-.2.2-.5.3-.8.3z"/></svg>';
}

// Heart 0 is the last to go (row drains from the right), so it starts red and breaks to grey.
function oohHeartsHtml(maxHearts, justFailed) {
  return Array.from({ length: maxHearts }, (_, i) =>
    `<span class="ooh-heart${justFailed && i === 0 ? ' ooh-heart--breaking' : ''}" style="--i:${i}">${oohHeartSvg()}</span>`
  ).join('');
}

function openOutOfHeartsDialog(cfg) {
  // renderQuizEntry() can paint twice (optimistic + after sync); never stack two dialogs.
  const stale = document.getElementById('ooh-dialog');
  if (stale) stale.remove();
  clearOutOfHeartsTimer();

  const { heartsState, lessonHref, lessonLabel, overviewHref, justFailed } = cfg;
  const title = justFailed ? 'Nice try, but it wasn\u2019t right' : 'You\u2019re out of hearts';
  const msg = justFailed
    ? 'You\u2019re out of hearts, so the quiz has stopped here.'
    : 'Come back once a heart has refilled to take the Mastery Quiz.';

  const dialog = document.createElement('dialog');
  dialog.id = 'ooh-dialog';
  dialog.className = 'ooh-dialog';
  dialog.setAttribute('aria-labelledby', 'ooh-title');
  dialog.setAttribute('aria-describedby', 'ooh-msg');
  dialog.innerHTML = `
    <div class="ooh-dialog__body">
      <div class="ooh-hearts" aria-hidden="true">${oohHeartsHtml(heartsState.maxHearts, justFailed)}</div>
      <h2 class="ooh-dialog__title" id="ooh-title">${title}</h2>
      <p class="ooh-dialog__msg" id="ooh-msg">${msg}</p>
      <p class="ooh-dialog__timer" data-ooh-timer>Next heart in <strong data-ooh-countdown>${formatCountdown(heartsState.nextRefillAt)}</strong></p>
      <div class="ooh-dialog__actions" data-ooh-actions>
        <a href="${lessonHref}" class="btn btn--primary btn--lg" autofocus>${lessonLabel}</a>
        <a href="${overviewHref}" class="btn btn--secondary btn--lg">Back to Mission Overview</a>
      </div>
    </div>
  `;

  // Not dismissable: Esc is swallowed and a browser-forced close (Chrome repeated Esc) reopens it while out of hearts.
  dialog.addEventListener('cancel', (e) => e.preventDefault());
  dialog.addEventListener('close', () => {
    if (dialog.isConnected && window.LWMissions.getHeartsState().hearts <= 0
        && typeof dialog.showModal === 'function') {
      dialog.showModal();
      return;
    }
    clearOutOfHeartsTimer();
    dialog.remove();
  });

  document.body.appendChild(dialog);
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', '');

  // If a heart refills while open, swap the countdown for "Try again".
  outOfHeartsTimerId = setInterval(() => {
    if (!dialog.isConnected) { clearOutOfHeartsTimer(); return; }
    const now = window.LWMissions.getHeartsState();
    if (now.hearts > 0) {
      clearOutOfHeartsTimer();
      showHeartsBack(dialog, overviewHref);
      return;
    }
    const el = dialog.querySelector('[data-ooh-countdown]');
    if (el) el.textContent = formatCountdown(now.nextRefillAt);
  }, 15000);
}

function showHeartsBack(dialog, overviewHref) {
  const first = dialog.querySelector('.ooh-heart');
  if (first) first.className = 'ooh-heart ooh-heart--full';
  dialog.querySelector('#ooh-title').textContent = 'Your hearts are back!';
  dialog.querySelector('#ooh-msg').textContent = 'You can take the Mastery Quiz again.';
  const timer = dialog.querySelector('[data-ooh-timer]');
  if (timer) timer.hidden = true;
  const actions = dialog.querySelector('[data-ooh-actions]');
  actions.innerHTML = `
    <button type="button" class="btn btn--primary btn--lg" id="ooh-retry">Try again</button>
    <a href="${overviewHref}" class="btn btn--secondary btn--lg">Back to Mission Overview</a>
  `;
  const retry = actions.querySelector('#ooh-retry');
  retry.addEventListener('click', () => window.location.reload());
  retry.focus();
}

function renderQuestion(state) {
  const el = document.getElementById('mq-content');
  const q = state.questions[state.currentIndex];
  const sign = window.LWMissions.getSign(q.level, q.signId);
  const heartsState = window.LWMissions.getHeartsState();
  const review = !!state.review;
  const pct = Math.round((state.currentIndex / state.questions.length) * 100);

  el.innerHTML = `
    <div class="quiz-progress">
      <span>Question ${state.currentIndex + 1} of ${state.questions.length} &middot; ${escapeHtml(state.mission.title)}</span>
      ${review ? '' : heartsRowHtml(heartsState)}
    </div>
    <div class="progress-bar quiz-progress-bar"><div class="progress-bar__fill" style="--p:${pct}"></div></div>

    <div class="lesson-stage-label">${review ? 'Review' : 'Mastery Quiz'}</div>
    <h1 class="lesson-prompt">What does this sign mean?</h1>
    ${mediaBlockHtml(sign)}

    <div class="lesson-options" id="mq-options">
      ${q.options.map((id, i) => {
        const s = window.LWMissions.getSign(q.level, id);
        return `<button type="button" class="lesson-option" data-value="${escapeHtml(id)}">
          <span class="quiz-option-letter">${letterFor(i)}</span>${escapeHtml((s && s.title) || id)}
        </button>`;
      }).join('')}
    </div>
    <div id="mq-feedback"></div>
  `;

  document.querySelectorAll('#mq-options .lesson-option').forEach((btn) => {
    btn.addEventListener('click', () => handleAnswer(state, btn.dataset.value));
  });
}

function handleAnswer(state, chosenSignId) {
  // Never reset: once an answer is in, a sync-triggered re-render would clobber spent hearts and question index.
  quizAnswerStarted = true;

  const q = state.questions[state.currentIndex];
  const correct = chosenSignId === q.correct;
  window.LWMissions.recordSignResult(q.signId, correct);
  if (!correct) (state.missedSignIds = state.missedSignIds || []).push(q.signId);

  if (correct) {
    state.numCorrect += 1;
  } else if (!state.review) {
    // 1 wrong answer = 1 heart; floors at 0 (missions.js).
    const heartsAfterMiss = window.LWMissions.consumeHeartForIncorrectAnswer();

    // Emptying the pool ends the quiz before any per-question UI renders.
    if (heartsAfterMiss.hearts <= 0) {
      renderOutOfHearts(state.mission, heartsAfterMiss, { justFailed: true });
      return;
    }

    const heartsRow = document.getElementById('mq-hearts-row');
    if (heartsRow) heartsRow.outerHTML = heartsRowHtml(heartsAfterMiss);
  }

  document.querySelectorAll('#mq-options .lesson-option').forEach((btn) => {
    btn.disabled = true;
    if (btn.dataset.value === q.correct) btn.classList.add('lesson-option--correct');
    else if (btn.dataset.value === chosenSignId) btn.classList.add('lesson-option--incorrect');
  });

  const correctSign = window.LWMissions.getSign(q.level, q.correct);
  const isLast = state.currentIndex === state.questions.length - 1;

  function advance() {
    if (isLast) {
      finishQuiz(state);
    } else {
      state.currentIndex += 1;
      renderQuestion(state);
    }
  }

  if (correct) {
    // correct: no Continue button, auto-advance
    document.getElementById('mq-feedback').innerHTML = `
      <div class="lesson-feedback lesson-feedback--correct">${window.LWIcons.markup('complete', { size: 'sm', className: 'lw-icon--tone-success' })}<span class="lw-icon-label">Correct!</span></div>
    `;
    window.setTimeout(advance, AUTO_ADVANCE_DELAY_MS);
  } else {
    // incorrect: manual Continue, no auto-advance
    document.getElementById('mq-feedback').innerHTML = `
      <div class="lesson-feedback lesson-feedback--incorrect">
        Not quite. This sign means "${escapeHtml((correctSign && correctSign.title) || q.correct)}".
      </div>
      <div class="lesson-actions">
        <button type="button" class="btn btn--primary btn--lg" id="mq-continue">${isLast ? 'See results' : 'Continue'}</button>
      </div>
    `;
    document.getElementById('mq-continue').addEventListener('click', advance);
  }
}

function finishQuiz(state) {
  const scoreFraction = state.numCorrect / state.questions.length;
  if (state.review) { renderReviewSummary(state); return; }

  // Reaching here means passed (wrong answer emptying hearts exits earlier); hearts were already spent per answer.
  // markMissionComplete() marks every item so the quiz is a full skip path and unlocks the next chapter.
  window.LWMissions.markMissionComplete(state.mission);
  // DAY STREAK: only a passed quiz reaches here.
  window.LWMissions.recordActivity('mastery_quiz');
  // XP engine picks the full mission bonus if lesson items are complete, else the reduced skip-path rate.
  if (window.LWXP) window.LWXP.claimMission(state.mission);
  const recap = window.LWMissions.getRecap(state.mission);

  renderSummary(state, { scoreFraction, recap });
}

function renderSummary(state, result) {
  const el = document.getElementById('mq-content');
  const mission = state.mission;
  const pct = Math.round(result.scoreFraction * 100);

  const missedCount = new Set(state.missedSignIds || []).size;
  const recapLine = missedCount
    ? `<p class="quiz-summary__recap">You missed ${missedCount} sign${missedCount === 1 ? '' : 's'}. ${missedCount === 1 ? 'It is' : 'They are'} now first in your review list on the Progress page.</p>`
    : (result.recap.length
      ? `<p class="quiz-summary__recap">You've mastered all ${result.recap.length} sign${result.recap.length === 1 ? '' : 's'} in ${escapeHtml(mission.title)}.</p>`
      : '');

  el.innerHTML = `
    <div class="quiz-summary">
      <div class="quiz-summary__score quiz-summary__score--pass">${pct}%</div>
      <h1>${window.LWIcons.markup('celebration', { size: 'sm' })}<span class="lw-icon-label">Mission mastered!</span></h1>
      <p class="text-muted">${state.numCorrect} of ${state.questions.length} correct.</p>
      ${recapLine}
      <div class="lesson-actions quiz-summary__actions">
        <a href="learn.html" class="btn btn--primary btn--lg">Back to your missions</a>
        <a href="mission-overview.html?mission=${encodeURIComponent(mission.category)}" class="btn btn--secondary btn--lg">Mission Overview</a>
      </div>
    </div>
  `;
}

function renderReviewSummary(state) {
  const missed = [...new Set(state.missedSignIds || [])];
  const left = window.LWMissions.getReviewQueue().length;
  document.getElementById('mq-content').innerHTML = `
    <div class="quiz-summary">
      <div class="quiz-summary__score quiz-summary__score--pass">${state.numCorrect}/${state.questions.length}</div>
      <h1>${window.LWIcons.markup('celebration', { size: 'sm' })}<span class="lw-icon-label">Review done</span></h1>
      <p class="text-muted">${missed.length
        ? `Signs you missed come back sooner: ${missed.map((id) => escapeHtml(window.LWMissionsLoop.signTitle(state.questions.find((q) => q.signId === id).level, id))).join(', ')}.`
        : 'Every sign you got right moves further out in your schedule.'}</p>
      <div class="lesson-actions quiz-summary__actions">
        ${left ? `<a href="mastery-quiz.html?review=due" class="btn btn--primary btn--lg">Review ${Math.min(left, MAX_REVIEW_QUESTIONS)} more</a>` : ''}
        <a href="progress.html" class="btn ${left ? 'btn--secondary' : 'btn--primary'} btn--lg">Back to Progress</a>
      </div>
    </div>
  `;
}

function initReviewPage() {
  const el = document.getElementById('mq-content');
  document.title = 'Review | LinguaWave';
  const back = document.getElementById('mq-back');
  if (back) { back.href = 'progress.html'; document.getElementById('mq-back-label').textContent = 'Back to Progress'; }
  let started = false;
  const paint = () => {
    if (started) return;
    const queue = window.LWMissions.getReviewQueue();
    if (!queue.length) {
      el.innerHTML = `<p class="text-muted">Nothing is due for review right now. Signs come back here on a schedule after you learn them.</p>
        <div class="lesson-actions"><a href="progress.html" class="btn btn--primary btn--lg">Back to Progress</a></div>`;
      return;
    }
    const questions = buildReviewQuestions(queue);
    renderQuestion({ mission: { title: 'Review', category: '' }, review: true, questions, currentIndex: 0, numCorrect: 0 });
    el.addEventListener('click', () => { started = true; }, { once: true });
  };
  paint();
  window.LWMissions.whenMissionsSyncReady().then(paint);
}

// Callable twice (optimistic, then post-sync); question order is stable across both via the memoized seed.
function renderQuizEntry(mission) {
  const heartsState = window.LWMissions.getHeartsState();
  if (heartsState.hearts <= 0) {
    renderOutOfHearts(mission, heartsState);
    return;
  }

  const questions = buildQuizQuestions(mission);
  if (!questions.length) {
    document.getElementById('mq-content').innerHTML = `<p class="text-muted">No signs found to quiz for this mission.</p>`;
    return;
  }

  renderQuestion({ mission, questions, currentIndex: 0, numCorrect: 0 });
}

async function initPage() {
  const el = document.getElementById('mq-content');
  if (!window.LWMissions) {
    el.innerHTML = `<p class="text-muted">Loading real content failed — check that js/missions.js loaded.</p>`;
    return;
  }

  if (isReviewMode()) { initReviewPage(); return; }

  const categoryId = getMissionParam();
  const mission = categoryId ? window.LWMissions.getMissionForCategory(categoryId) : null;
  if (!mission) {
    renderNotFound();
    return;
  }

  document.title = `Mastery Quiz: ${mission.title} | LinguaWave (preview)`;
  configureBackLink(mission);

  // Not sync-sensitive (static mission data), so checked once before the optimistic paint.
  if (SAMPLE_CATEGORY_GROUPS.indexOf(mission.categoryGroup) === -1) {
    renderNotSampledYet(mission);
    return;
  }

  // Typed URLs must respect the chapter lock; a locally-locked mission waits for sync before redirecting (another device may have unlocked it).
  const isLocked = () => window.LWMissions.getMissionStatus(mission, window.LWMissions.getAllMissions()) === 'locked';
  if (isLocked()) {
    await window.LWMissions.whenMissionsSyncReady();
    if (isLocked()) { window.location.replace(`mission-overview.html?mission=${encodeURIComponent(mission.category)}`); return; }
  }

  // Paint from localStorage, then reconcile after sync only if hearts differ AND no answer has been submitted (quizAnswerStarted).
  renderQuizEntry(mission);

  await window.LWMissions.whenMissionsSyncReady();
  if (!quizAnswerStarted) renderQuizEntry(mission);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initPage);
} else {
  initPage();
}
