'use strict';
// accounts.json: the one file AgentSeat keeps. Claude accounts sit under "accounts" and "me"
// exactly as clauder wrote them, so the old command keeps reading the same file; Codex
// profiles sit under "codex".

const fs = require('fs');
const os = require('os');
const path = require('path');
const { die } = require('./ui');

// AGENTSEAT_HOME, else the CLAUDER_HOME of earlier installs, else ~/.clauder if it already
// exists (it holds your accounts), else ~/.agentseat.
function resolveHome() {
  const env = process.env.AGENTSEAT_HOME || process.env.CLAUDER_HOME;
  if (env) return path.resolve(env);
  const fresh = path.join(os.homedir(), '.agentseat');
  const legacy = path.join(os.homedir(), '.clauder');
  return !fs.existsSync(fresh) && fs.existsSync(legacy) ? legacy : fresh;
}

const HOME_DIR = resolveHome();
const DB_FILE = path.join(HOME_DIR, 'accounts.json');

function load() {
  if (!fs.existsSync(DB_FILE)) return { accounts: {} };
  try {
    const db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    db.accounts = db.accounts || {};
    return db;
  } catch (e) {
    die(`could not read ${DB_FILE} (invalid JSON): ${e.message}`);
  }
}

function save(db) {
  fs.mkdirSync(HOME_DIR, { recursive: true, mode: 0o700 });
  // A temporary file of its own, because accounts started in two terminals can save at once.
  const tmp = `${DB_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2) + '\n', { mode: 0o600 });
  for (let tries = 0; ; tries++) {
    try { fs.renameSync(tmp, DB_FILE); break; } catch (e) {
      // Windows refuses to replace a file another process has open for a moment
      if (tries >= 20 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) { fs.rmSync(tmp, { force: true }); throw e; }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
  if (process.platform !== 'win32') fs.chmodSync(DB_FILE, 0o600);
}

const has = (obj, key) => !!obj && Object.prototype.hasOwnProperty.call(obj, key);

module.exports = { HOME_DIR, DB_FILE, load, save, has };
