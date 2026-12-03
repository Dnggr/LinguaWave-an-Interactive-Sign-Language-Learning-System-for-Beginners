// No jsdom: uses a localStorage shim.
global.window = global;
global.localStorage = (function () {
  let store = {};
  return {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; },
    _dump: () => store,
    _reset: () => { store = {}; },
  };
})();
global.console = console;

require('./missions.js');
require('./lesson-loop.js');

const assert = require('assert');
let pass = 0, fail = 0;
function check(label, cond) {
  if (cond) { pass++; }
  else { fail++; console.error('FAIL:', label); }
}

check('LWMissions loaded', !!window.LWMissions);
check('LWMissionsLoop loaded', !!window.LWMissionsLoop);

const alphaMission = window.LWMissions.getMissionForCategory('alphabet');
check('alphabet mission built', !!alphaMission && alphaMission.items.length > 0);

const aNeighbors = window.LWMissionsLoop.getNearNeighbors('basic', 'A');
check('A has resolved neighbors', aNeighbors.length > 0);
check('A neighbors are real signs', aNeighbors.every((id) => !!window.LWMissions.getSign('basic', id)));
check('A neighbors include S (closed-fist family)', aNeighbors.indexOf('S') !== -1);

const numMission = window.LWMissions.getMissionForCategory('numbers');
const sixNeighbors = window.LWMissionsLoop.getNearNeighbors('basic', '6');
check('6 neighbors include W (cross-unit collision)', sixNeighbors.indexOf('W') !== -1);

const catSigns = window.LWMissions.getCategorySigns('basic', 'alphabet');
const opts4 = window.LWMissionsLoop.buildRecognizeOptions('basic', 'A', catSigns, 4);
check('recognize options includes correct answer', opts4.options.indexOf('A') !== -1);
check('recognize options length == 4', opts4.options.length === 4);
check('recognize options are unique', new Set(opts4.options).size === opts4.options.length);

const opts2 = window.LWMissionsLoop.buildRecognizeOptions('basic', 'A', catSigns, 2);
check('recognize options respects count=2', opts2.options.length === 2);

const pairA = window.LWMissionsLoop.buildDiscriminatePair('basic', 'A', catSigns);
check('discriminate pair for A exists', !!pairA && !!pairA.neighborSignId);

// Sign with NO curated neighbor list at all (e.g. a chapter-3+ sign,
// simulated here via a category we know is uncurated: 'feelings')
const feelSigns = window.LWMissions.getCategorySigns('medium', 'feelings');
if (feelSigns.length > 1) {
  const pairFallback = window.LWMissionsLoop.buildDiscriminatePair('medium', feelSigns[0], feelSigns);
  check('discriminate pair falls back gracefully for uncurated sign', !!pairFallback);
}

check('HI is flagged same-sign-as HELLO', window.LWMissionsLoop.sameSignAs('HI') === 'HELLO');
check('BYE is flagged same-sign-as GOODBYE', window.LWMissionsLoop.sameSignAs('BYE') === 'GOODBYE');
check('NIGHT is flagged same-sign-as EVENING', window.LWMissionsLoop.sameSignAs('NIGHT') === 'EVENING');
check('HELLO itself is not flagged as a duplicate', window.LWMissionsLoop.sameSignAs('HELLO') === null);
check('register prompt exists for HI', !!window.LWMissionsLoop.registerPromptFor('HI'));

global.localStorage._reset();
check('BOY not learned anywhere yet (empty storage)',
  window.LWMissionsLoop.hasSignLearnedElsewhere('BOY', 'm_personal_information') === false);

// Simulate: the 'family' mission's BOY LESSON item was completed
const familyMission = window.LWMissions.getMissionForCategory('family');
check('family mission built', !!familyMission);
const boyIndex = familyMission.items.findIndex((it) => it.kind === 'LESSON' && it.signId === 'BOY');
check('family mission has a BOY LESSON item', boyIndex !== -1);
window.LWMissions.markItemComplete(familyMission, boyIndex, familyMission.items[boyIndex]);

check('BOY now detected as learned elsewhere (from family mission)',
  window.LWMissionsLoop.hasSignLearnedElsewhere('BOY', 'm_personal_information') === true);
check('BOY still not "learned elsewhere" when excluding family itself',
  window.LWMissionsLoop.hasSignLearnedElsewhere('BOY', 'm_family') === false);

global.localStorage._reset();
const greetMission = window.LWMissions.getMissionForCategory('essentials_greetings');
check('greetings mission built', !!greetMission);

const planBySign = {};
greetMission.items.forEach((item, i) => {
  const plan = window.LWMissionsLoop.planForItem(greetMission, i, item);
  check(`plan for item ${i} (${item.kind}/${item.signId || item.category}) has a render mode`, !!plan.render);
  if (item.signId) planBySign[`${item.kind}:${item.signId}`] = plan;
});

check('HELLO LESSON uses full Watch stage', planBySign['LESSON:HELLO'].render === 'lesson-watch');
check('HI LESSON uses the lighter path', planBySign['LESSON:HI'].render === 'lesson-lighter');
check('HI LESSON cites HELLO as the reason', /HELLO/.test(planBySign['LESSON:HI'].reason));
check('HI BOOSTER uses register discrimination, not handshape recognize',
  planBySign['BOOSTER:HI'].render === 'booster-register');
check('HELLO BOOSTER uses normal recognize', planBySign['BOOSTER:HELLO'].render === 'booster-recognize');
// Distractors are a random on-topic sample; a physical duplicate of the answer (HI for HELLO) is excluded.
const helloOpts = planBySign['BOOSTER:HELLO'].options.options;
const greetChapter = window.LWMissions.getCategorySigns(greetMission.level, greetMission.category);
check('HELLO BOOSTER recognize options include HELLO', helloOpts.indexOf('HELLO') !== -1);
check('HELLO BOOSTER recognize options exclude the identical sign HI', helloOpts.indexOf('HI') === -1);
check('HELLO BOOSTER recognize options all come from the Greetings chapter',
  helloOpts.every((id) => greetChapter.indexOf(id) !== -1));

// Randomization: over many draws the distractor set and answer position must vary.
{
  const sets = new Set(), positions = new Set();
  for (let t = 0; t < 200; t++) {
    const r = window.LWMissionsLoop.buildRecognizeOptions('basic', 'A', catSigns, 4, true);
    sets.add(r.options.slice().sort().join(','));
    positions.add(r.options.indexOf('A'));
    if (t === 0) {
      check('random options include correct answer', r.options.indexOf('A') !== -1);
      check('random options length == 4', r.options.length === 4);
      check('random options unique', new Set(r.options).size === 4);
      check('random options all from the chapter', r.options.every((id) => catSigns.indexOf(id) !== -1));
    }
  }
  check('random distractor sets vary', sets.size > 3);
  check('correct answer lands in all 4 positions', positions.size === 4);
  const dp = window.LWMissionsLoop.buildDiscriminatePair('basic', 'HELLO', greetChapter, true);
  check('random discriminate pair is on-topic and not the identical sign',
    greetChapter.indexOf(dp.neighborSignId) !== -1 && dp.neighborSignId !== 'HI' && dp.neighborSignId !== 'HELLO');
}

const quizItem = greetMission.items.find((it) => it.kind === 'QUIZ');
const quizPlan = window.LWMissionsLoop.planForItem(greetMission, greetMission.items.indexOf(quizItem), quizItem);
check('QUIZ item plans as quiz-handoff', quizPlan.render === 'quiz-handoff');

global.localStorage._reset();
const peopleMission = window.LWMissions.getMissionForCategory('people');
const piMission = window.LWMissions.getMissionForCategory('personal_information');
check('people mission built', !!peopleMission);
check('personal_information mission built', !!piMission);

// Before People is learned: PERSON in Personal Info should be a full lesson
const piPersonIdxBefore = piMission.items.findIndex((it) => it.kind === 'LESSON' && it.signId === 'PERSON');
const planBefore = window.LWMissionsLoop.planForItem(piMission, piPersonIdxBefore, piMission.items[piPersonIdxBefore]);
check('PERSON in Personal Info is a full lesson before People is learned', planBefore.render === 'lesson-watch');

// Complete People's own PERSON lesson
const peoplePersonIdx = peopleMission.items.findIndex((it) => it.kind === 'LESSON' && it.signId === 'PERSON');
window.LWMissions.markItemComplete(peopleMission, peoplePersonIdx, peopleMission.items[peoplePersonIdx]);

// Now Personal Info's PERSON should be lighter
const planAfter = window.LWMissionsLoop.planForItem(piMission, piPersonIdxBefore, piMission.items[piPersonIdxBefore]);
check('PERSON in Personal Info is lighter after People is learned', planAfter.render === 'lesson-lighter');
check('PERSON lighter reason cites earlier mission', /earlier mission/i.test(planAfter.reason));

global.localStorage._reset();
let crashed = 0;
window.LWMissions.getAllMissions().forEach((m) => {
  m.items.forEach((item, i) => {
    try { window.LWMissionsLoop.planForItem(m, i, item); }
    catch (e) { crashed++; console.error('planForItem crashed on', m.id, i, item.kind, e.message); }
  });
});
check('planForItem never throws across all 65 live missions', crashed === 0);

global.localStorage._reset();
const walkMission = window.LWMissions.getMissionForCategory('essentials_greetings');
const quizIdx = walkMission.items.findIndex((it) => it.kind === 'QUIZ');
walkMission.items.forEach((item, i) => {
  if (item.kind === 'QUIZ') return; // never marked here — see KNOWN LIMITATION note
  window.LWMissions.markItemComplete(walkMission, i, item);
});
check('getDropOffIndex resumes exactly at the QUIZ item after all else is done',
  window.LWMissions.getDropOffIndex(walkMission) === quizIdx);
const finalRecap = window.LWMissions.getRecap(walkMission);
check('recap has one line per LESSON item', finalRecap.length === walkMission.items.filter((it) => it.kind === 'LESSON').length);

// Resume mid-mission: lesson.js must pick up exactly at item index 3.
global.localStorage._reset();
for (let i = 0; i < 3; i++) window.LWMissions.markItemComplete(walkMission, i, walkMission.items[i]);
check('getDropOffIndex resumes mid-mission at the right index',
  window.LWMissions.getDropOffIndex(walkMission) === 3);

global.localStorage._reset();
{
  const L = window.LWMissionsLoop, M = window.LWMissions;
  const g = M.getMissionForCategory('essentials_greetings');
  const chap = M.getCategorySigns(g.level, g.category);

  // register question: one right answer, answer is the twin, no own word, no shared-sign distractor
  [['HI', 'HELLO'], ['BYE', 'GOODBYE'], ['NIGHT', 'EVENING']].forEach(([id, twin]) => {
    const r = L.registerPromptFor(id, g.level, chap);
    const twinTitle = L.signTitle(g.level, twin), ownTitle = L.signTitle(g.level, id);
    check(`${id} register answer is its twin ${twin}`, r.answer === twinTitle);
    check(`${id} register options include the answer exactly once`, r.options.filter((o) => o === r.answer).length === 1);
    check(`${id} register options never repeat the sign being asked about`, r.options.indexOf(ownTitle) === -1);
    check(`${id} register options are unique and 3 long`, new Set(r.options).size === 3 && r.options.length === 3);
  });

  check('no register prompt asks "fits best"', ['HI', 'BYE', 'NIGHT'].every((id) => !/fits best|Which fits/i.test(L.registerPromptFor(id, g.level, chap).prompt)));

  // across EVERY live mission: no recognize option / discriminate partner is the same sign as the answer
  let bad = 0, checked = 0;
  M.getAllMissions().forEach((m) => {
    const cs = M.getCategorySigns(m.level, m.category);
    m.items.forEach((item, i) => {
      if (!item.signId) return;
      const plan = L.planForItem(m, i, item);
      const opts = plan.options || plan.recognizeOptions;
      if (opts) {
        opts.options.forEach((id) => { checked++; if (id !== opts.correct && L.areSameSign(id, opts.correct, m.level)) { bad++; console.error('same-sign option', m.id, item.signId, id); } });
        if (new Set(opts.options).size !== opts.options.length) { bad++; console.error('duplicate option', m.id, item.signId); }
      }
      if (plan.discriminatePair && L.areSameSign(plan.discriminatePair.neighborSignId, item.signId, m.level)) { bad++; console.error('same-sign pair', m.id, item.signId); }
      if (plan.registerPrompt) {
        const r = plan.registerPrompt;
        if (r.options.filter((o) => o === r.answer).length !== 1) { bad++; console.error('register answer count', m.id, item.signId); }
      }
    });
  });
  check(`no unfair/duplicate answer options across all missions (${checked} options checked)`, bad === 0);

  // BATHROOM/TOILET-style: two signs sharing one video are never offered against each other
  check('areSameSign catches identical-video signs', L.areSameSign('BATHROOM', 'TOILET', 'medium'));
  check('areSameSign does not flag different signs', !L.areSameSign('HELLO', 'MORNING', 'medium'));

  // context prompts: no leftover blanks
  check('no CONTEXT_PROMPT contains a ___ blank', Object.values(L._internals.CONTEXT_PROMPTS).every((p) => p.indexOf('___') === -1));
}

{
  const L = window.LWMissionsLoop, M = window.LWMissions;
  let generic = 0, blanks = 0, total = 0;
  M.getAllMissions().forEach((m) => m.items.forEach((item) => {
    if (!item.signId) return;
    total++;
    const p = L.contextPromptFor(m.level, item.signId);
    if (/^Now sign /.test(p)) { generic++; console.error('generic context prompt for', m.id, item.signId); }
    if (p.indexOf('___') !== -1 || !p.trim()) blanks++;
  }));
  check(`every sign item (${total}) has a specific context prompt`, generic === 0);
  check('no context prompt has a blank', blanks === 0);
}

// Distractor priority: curated look-alikes, then the mission, then learned signs, then the rest.
{
  const L = window.LWMissionsLoop;
  global.localStorage._reset();
  let withNeighbor = 0;
  for (let i = 0; i < 30; i++) {
    const r = L.buildRecognizeOptions('basic', 'A', [], 4, true);
    if (r.options.some((o) => ['S', 'T', 'E', 'M', 'N'].includes(o))) withNeighbor++;
  }
  check('random options for A always include a curated look-alike', withNeighbor === 30);

  const pair = L.buildDiscriminatePair('basic', 'M', window.LWMissions.getCategorySigns('basic', 'alphabet'), true);
  check('discriminate pair for M uses a curated look-alike', ['N', 'A', 'S', 'T', 'E'].includes(pair.neighborSignId));

  const greet = window.LWMissions.getMissionForCategory('alphabet');
  const learnedIds = ['B', 'C', 'D', 'F', 'G', 'H'];
  global.localStorage.setItem('lw_missions_progress_v1', JSON.stringify({
    completedItemIds: learnedIds.map((id) => `${greet.id}_0_LESSON_${id}`),
  }));
  check('learnedSignIdSet reads LESSON completions', learnedIds.every((id) => L.learnedSignIdSet().has(id)));
  const r = L.buildRecognizeOptions('basic', 'Z', [], 4, true);
  check('top-up distractors come from learned signs first', r.options.filter((o) => o !== 'Z').every((o) => learnedIds.includes(o)));
  global.localStorage._reset();

  const practices = greet.items.map((it, i) => ({ it, i })).filter(({ it }) => it.kind === 'PRACTICE');
  const first = L.planForItem(greet, practices[0].i, practices[0].it);
  const second = L.planForItem(greet, practices[1].i, practices[1].it);
  check('first PRACTICE is 2-option', first.recognizeOptions.options.length === 2);
  check('later PRACTICE is 3-option', second.recognizeOptions.options.length === 3);
}

console.log(`\n${pass} passed, ${fail} failed.`);
process.exit(fail > 0 ? 1 : 0);