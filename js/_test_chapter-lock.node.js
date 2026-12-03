// LWMissions.getChapterLockReason() must agree with isChapterUnlocked(): null when open, the matching reason when locked.
global.window = global;
global.localStorage = (function () {
  let store = {};
  return {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; },
  };
})();
require('./missions.js');

let pass = 0, fail = 0;
const check = (label, cond) => { if (cond) pass++; else { fail++; console.error('FAIL:', label); } };
const M = window.LWMissions;
const all = M.getAllMissions();
const [ch1, ch2, ch3] = M.getCategoryGroups();
const setProgress = (p) => localStorage.setItem('lw_missions_progress_v1', JSON.stringify({ uid: null, completedItemIds: [], completedAt: {}, ...p }));

setProgress({});
check('before Orientation every chapter names Orientation', [ch1, ch2, ch3].every((c) => /Orientation/.test(M.getChapterLockReason(c.id, all) || '')));

setProgress({ orientationDoneAt: new Date().toISOString() });
check('after Orientation Chapter 1 is open', M.getChapterLockReason(ch1.id, all) === null && M.isChapterUnlocked(ch1.id, all));
check('Chapter 2 asks for Chapter 1 only', /Chapter 1 to unlock this chapter/.test(M.getChapterLockReason(ch2.id, all) || ''));
check('Chapter 3 asks for Chapters 1 and 2', /Chapter 1 and Chapter 2/.test(M.getChapterLockReason(ch3.id, all) || ''));
check('reason is null exactly when unlocked', M.getCategoryGroups().every((c) => (M.getChapterLockReason(c.id, all) === null) === M.isChapterUnlocked(c.id, all)));

console.log(`\n${pass} passed, ${fail} failed.`);
process.exit(fail > 0 ? 1 : 0);
