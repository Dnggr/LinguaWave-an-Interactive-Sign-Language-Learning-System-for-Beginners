// Usage: node scripts/sync-sidebar.mjs [--dry]  (idempotent)
// Single source for the learner app sidebar links: rewrites <nav class="app-sidebar__nav"> in every non-admin page from NAV,
// keeping each page's current active link. Edit NAV here, never the copies in pages/*.html.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const NAV = [
  ['dashboard.html', 'dashboard', 'Dashboard'],
  ['learn.html', 'learn', 'Learn'],
  ['progress.html', 'progress', 'Progress'],
  ['game.html', 'game', 'Game'],
  ['leaderboard.html', 'trophy', 'Leaderboard'],
  ['feedback.html', 'feedback', 'Feedback'],
  ['settings.html', 'settings', 'Settings'],
];

const dry = process.argv.includes('--dry');
const pagesDir = resolve('pages');
let changed = 0;

for (const name of readdirSync(pagesDir).filter((n) => n.endsWith('.html') && !n.startsWith('admin-'))) {
  const file = join(pagesDir, name);
  const html = readFileSync(file, 'utf8');
  const m = html.match(/([ \t]*)<nav class="app-sidebar__nav"[^>]*>[\s\S]*?<\/nav>/);
  if (!m) continue;
  const nl = html.includes('\r\n') ? '\r\n' : '\n';
  const indent = m[1];
  const active = (m[0].match(/<a href="([^"]+)" class="app-sidebar__link active"/) || m[0].match(/<a href="([^"]+)"[^>]*aria-current="page"/) || [])[1];
  const links = NAV.map(([href, icon, label]) => {
    const on = href === active;
    return [
      `${indent}  <a href="${href}" class="app-sidebar__link${on ? ' active' : ''}"${on ? ' aria-current="page"' : ''}>`,
      `${indent}    <span class="app-sidebar__icon" aria-hidden="true" data-lw-icon="${icon}"></span>`,
      `${indent}    ${label}`,
      `${indent}  </a>`,
    ].join(nl);
  });
  const next = [`${indent}<nav class="app-sidebar__nav" aria-label="Main">`, ...links, `${indent}</nav>`].join(nl);
  if (next === m[0]) continue;
  changed++;
  console.log(`${dry ? 'would update' : 'updated'}: ${name} (active: ${active || 'none'})`);
  if (!dry) writeFileSync(file, html.replace(m[0], next), 'utf8');
}
console.log(`${changed} page(s) ${dry ? 'would change' : 'changed'}.`);
