'use strict';
// The per-account "Normal / Skip permissions" switch every provider has, and the launch line
// that says what it turned off. Each provider says where an account keeps the switch
// (provider.entry) and what skipping means for it (provider.skip).

const { yellow, dim } = require('./ui');

const getSkip = (p, db, name) => {
  const e = p.entry(db, name, false);
  return !!(e && e.bypass);
};

function setSkip(p, db, name, on) {
  const e = p.entry(db, name, true);
  if (on) e.bypass = true; // "bypass" is what clauder called it, so existing files keep their choice
  else delete e.bypass;
}

const modeName = on => (on ? 'Skip permissions' : 'Normal');

// What the menus show next to an account with skipping on.
const skipTag = p => yellow('⚠ skip permissions') + dim(` (${p.skip.short})`);

// "> codex (work)  ⚠ skip permissions: no approval prompts, no sandbox  (--dangerously-...)"
function launchLine(p, name, { applied, explicit, where = '' }) {
  let line = `> ${p.runner.name} (${name})`;
  if (applied) line += yellow(`  ⚠ skip permissions: ${p.skip.short}`) + dim(`  (${p.skip.flag})`);
  else if (explicit) line += dim('  permissions as given on the command line');
  console.error(line + where);
}

module.exports = { getSkip, setSkip, modeName, skipTag, launchLine };
