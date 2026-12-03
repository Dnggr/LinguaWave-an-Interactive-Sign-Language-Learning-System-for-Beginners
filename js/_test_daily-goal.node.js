// LWMissions.getTodayItemCount(): counts completedAt stamps on the local calendar day only. No jsdom: localStorage shim.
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

const now = new Date(2026, 5, 15, 14, 0).getTime();
const at = (y, mo, d, h) => new Date(y, mo, d, h).toISOString();
localStorage.setItem('lw_missions_progress_v1', JSON.stringify({
  uid: null,
  completedItemIds: ['a', 'b', 'c', 'd'],
  completedAt: { a: at(2026, 5, 15, 0), b: at(2026, 5, 15, 13), c: at(2026, 5, 14, 23), d: at(2026, 5, 16, 1) },
}));
check('counts only stamps on the local day of `now`', M.getTodayItemCount(now) === 2);
localStorage.setItem('lw_missions_progress_v1', JSON.stringify({ uid: null, completedItemIds: [], completedAt: {} }));
check('empty progress counts zero', M.getTodayItemCount(now) === 0);

console.log(`\n${pass} passed, ${fail} failed.`);
process.exit(fail > 0 ? 1 : 0);
