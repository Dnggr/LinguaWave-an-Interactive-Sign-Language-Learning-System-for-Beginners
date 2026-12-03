// Helpers shared by the three games (game.js = Wall Breaker, time-attack.js, construct-sentence.js). ES module.

// Lazy so a leaderboard outage never delays or breaks gameplay; never rejects.
export const reportScore = (game, difficulty, result) => import('./game-scores.js')
  .then((m) => m.submitScore(game, difficulty, result))
  .catch((error) => console.warn('[game-scores] unavailable:', error));

// Tracked timeouts: clear() on reset, quit and page hide (AGENTS.md timer-safety rule).
export function createTimers() {
  const ids = new Set();
  return {
    later(fn, ms) { const id = setTimeout(() => { ids.delete(id); fn(); }, ms); ids.add(id); return id; },
    clear() { ids.forEach(clearTimeout); ids.clear(); },
  };
}

// Rejects with "<label> timed out after N seconds." so callers can show a real error.
export function withTimeout(promise, ms, label) {
  let id;
  return Promise.race([
    Promise.resolve(promise),
    new Promise((_, reject) => { id = setTimeout(() => reject(new Error(`${label} timed out after ${Math.round(ms / 1000)} seconds.`)), ms); }),
  ]).finally(() => clearTimeout(id));
}

// Resolves undefined on timeout instead of rejecting: for optional waits where "not ready yet" means "carry on".
export function settleWithin(promise, ms) {
  let id;
  return Promise.race([Promise.resolve(promise), new Promise((resolve) => { id = setTimeout(resolve, ms); })])
    .finally(() => clearTimeout(id));
}

// Returns a shuffled copy (Fisher-Yates); the input is never mutated.
export function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// Badge chips for a result card (.gm-badges styles them); one look across all games.
export function appendBadgeChips(container, badgeIds) {
  if (!container) return;
  const X = window.LWXP;
  for (const id of badgeIds || []) {
    const name = X?.badgeInfo?.(id)?.name || id;
    const chip = document.createElement('span');
    window.LWIcons?.setLabel?.(chip, X?.badgeIconId?.(id) || 'medal', name, { size: 'sm' });
    if (!chip.textContent) chip.textContent = name;
    container.append(chip);
  }
}
