// Review schedule (Leitner) in js/missions.js: nextReviewEntry rules + getReviewQueue ordering. No jsdom: localStorage shim.
global.window = global;
global.localStorage = (function () {
  let store = {};
  return {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; },
    _reset: () => { store = {}; },
  };
})();
require('./missions.js');

let pass = 0, fail = 0;
const check = (label, cond) => { if (cond) pass++; else { fail++; console.error('FAIL:', label); } };
const M = window.LWMissions;
const DAY = 24 * 60 * 60 * 1000;
const t0 = Date.UTC(2026, 0, 10, 12);

const first = M.nextReviewEntry(null, true, t0);
check('first correct -> box 0, due in 1 day', first.box === 0 && new Date(first.due).getTime() === t0 + DAY && first.misses === 0);

const sameDay = M.nextReviewEntry(first, true, t0 + 60 * 1000);
check('correct again before due does not promote', sameDay.box === 0 && sameDay.due === first.due);

const promoted = M.nextReviewEntry(first, true, t0 + DAY);
check('correct when due -> box 1, due in 3 days', promoted.box === 1 && new Date(promoted.due).getTime() === t0 + 4 * DAY);

const wrong = M.nextReviewEntry(promoted, false, t0 + 2 * DAY);
check('wrong -> box 0, due now, misses + 1', wrong.box === 0 && new Date(wrong.due).getTime() === t0 + 2 * DAY && wrong.misses === 1);

let e = null, now = t0;
for (let i = 0; i < 10; i++) { e = M.nextReviewEntry(e, true, now); now = new Date(e.due).getTime(); }
check('box caps at the last interval (30 days)', e.box === 4 && new Date(e.due).getTime() - new Date(e.last).getTime() === 30 * DAY);

// Queue: only learned signs; missed first, then most overdue; unreviewed learned signs due 1 day after the lesson.
const alpha = M.getMissionForCategory('alphabet');
const idx = (sign) => alpha.items.findIndex((it) => it.kind === 'LESSON' && it.signId === sign);
const id = (sign) => `${alpha.id}_${idx(sign)}_LESSON_${sign}`;
const iso = (ms) => new Date(ms).toISOString();
const nowMs = Date.now();
localStorage.setItem('lw_missions_progress_v1', JSON.stringify({
  uid: null,
  completedItemIds: [id('A'), id('B'), id('C'), id('D')],
  completedAt: { [id('A')]: iso(nowMs - 5 * DAY), [id('B')]: iso(nowMs - 5 * DAY), [id('C')]: iso(nowMs - 60 * 1000), [id('D')]: iso(nowMs - 3 * DAY) },
  review: {
    A: { box: 2, due: iso(nowMs - 2 * DAY), misses: 0, last: iso(nowMs - 9 * DAY) },
    B: { box: 0, due: iso(nowMs - 60 * 1000), misses: 2, last: iso(nowMs - 60 * 1000) },
    Z: { box: 0, due: iso(nowMs - DAY), misses: 5, last: iso(nowMs - DAY) },
  },
}));
const q = M.getReviewQueue(nowMs).map((r) => r.signId);
check('queue holds only learned, due signs', q.length === 3 && !q.includes('C') && !q.includes('Z'));
check('most-missed sign first', q[0] === 'B');
check('then most overdue (D due 2 days ago from lesson, A due 2 days ago)', q.slice(1).sort().join() === 'A,D');

const before = M.getSignReview('B');
M.recordSignResult('B', true);
const after = M.getSignReview('B');
check('recordSignResult persists and promotes a due sign', before.box === 0 && after.box === 1 && after.misses === 2);

console.log(`\n${pass} passed, ${fail} failed.`);
process.exit(fail > 0 ? 1 : 0);
