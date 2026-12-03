// Look-alike/twin sign groups shared by the classifier (pooled scoring) and training-status (labels.json lookups).
// Kept free of TF.js so light pages can import it.
// Equivalent-sign groups (identical gestures or synonyms): scores are pooled, a winner in the target's group is reported as the target,
// and group-mates never count as runner-up. Members need not be model classes. A label may appear in only ONE group.
export const SIGN_GROUPS = [
  ['0', 'O'],
  ['BRING', 'CARRY'],
  ['PLANT', 'SPRING'],
  ['COLD', 'WINTER'],
  ['HELLO', 'HI'],
  ['GOODBYE', 'BYE'],
  ['NIGHT', 'EVENING'],
  ['SLEEP', 'SLEEPY'],
  ['LOOK', 'SEE'],
  ['CLEAN', 'NEAT', 'NICE'],
  ['BIRD', 'CHICKEN'],
  ['DRAW', 'ART'],
  ['COOK', 'CHEF'],
  ['BACK', 'BEHIND'],
  ['NOW', 'TODAY'],
  ['FORWARD', 'PUSH'],
  ['SURE', 'TRUE', 'REALLY'],
  ['SING', 'MUSIC'],
  ['TABLE', 'DESK'],
  ['DOOR', 'CABINET', 'CLOSET'],
  ['BATHROOM', 'TOILET'],
  ['HAT', 'CAP'],
  ['BOAT', 'SHIP'],
  ['MELON', 'PUMPKIN'],
  ['CLOUD', 'CLOUDY'],
  ['WIND', 'WINDY', 'STORMY'],
  ['RAIN', 'RAINY'],
  ['BITTER', 'SOUR'],
  // Curriculum spelling vs trained-label spelling of the same sign.
  ['FINISH', 'FINISHED'],
  ['THANK YOU', 'THANKS'],
];
export const GROUP_OF = (() => {
  const m = new Map();
  for (const g of SIGN_GROUPS) for (const l of g) m.set(l, g);
  return m;
})();

/** Every sign equivalent to `label` (see SIGN_GROUPS), including `label` itself. */
export function getSignGroup(label) {
  return GROUP_OF.get(label) ? [...GROUP_OF.get(label)] : [label];
}
