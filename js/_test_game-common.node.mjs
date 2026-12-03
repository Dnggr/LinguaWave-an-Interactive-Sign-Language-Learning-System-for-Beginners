// Pure helpers in js/game-common.js shared by the three games.
import { createTimers, withTimeout, settleWithin, shuffle } from './game-common.js';

let pass = 0, fail = 0;
const check = (label, cond) => { if (cond) pass++; else { fail++; console.error('FAIL:', label); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const t = createTimers();
let fired = 0;
t.later(() => fired++, 5);
t.later(() => fired++, 5);
t.clear();
await sleep(20);
check('clear() cancels pending timers', fired === 0);
t.later(() => fired++, 1);
await sleep(10);
check('later() fires when not cleared', fired === 1);

check('withTimeout resolves a fast promise', (await withTimeout(Promise.resolve(7), 50, 'x')) === 7);
try { await withTimeout(new Promise(() => {}), 10, 'Loading thing'); check('withTimeout rejects', false); }
catch (e) { check('withTimeout rejects with a labelled message', /^Loading thing timed out/.test(e.message)); }

check('settleWithin resolves undefined on timeout', (await settleWithin(new Promise(() => {}), 10)) === undefined);
check('settleWithin passes a fast value through', (await settleWithin(Promise.resolve('ok'), 50)) === 'ok');

const input = Array.from({ length: 20 }, (_, i) => i);
const out = shuffle(input);
check('shuffle returns a copy and leaves the input alone', out !== input && input.every((v, i) => v === i));
check('shuffle keeps every element', [...out].sort((a, b) => a - b).every((v, i) => v === i));

console.log(`\n${pass} passed, ${fail} failed.`);
process.exit(fail > 0 ? 1 : 0);
