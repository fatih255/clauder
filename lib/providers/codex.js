'use strict';
// Codex: every named account is its own CODEX_HOME folder, signed in with the official
// `codex login` browser flow. Codex keeps the login, settings and conversations of a profile in
// that folder, so profiles are fully apart and can run in separate terminals at once.
// A profile's folder never changes after it is made: renaming changes only the name you type.

const fs = require('fs');
const os = require('os');
const path = require('path');
const ui = require('../ui');
const { Runner } = require('../exec');
const { load, save, has, HOME_DIR } = require('../store');
const perms = require('../permissions');
const picker = require('../picker');

const { green, red, yellow, bold, dim, fail } = ui;
const OWN = 'me';
const ROOT = path.join(HOME_DIR, 'codex');
const PREFIX = 'profile-';

const runner = new Runner({
  name: 'codex', title: 'Codex', envVar: 'AGENTSEAT_CODEX_BIN',
  install: 'Install it from https://learn.chatgpt.com/docs/cli',
});

const SKIP_FLAG = '--dangerously-bypass-approvals-and-sandbox';
// Settings in the environment that would point a profile at another login or folder.
const PROFILE_OVERRIDES = new Set([
  'CODEX_HOME', 'CODEX_SQLITE_HOME', 'CODEX_ACCESS_TOKEN', 'CODEX_API_KEY',
  'OPENAI_API_KEY', 'OPENAI_WORKLOAD_IDENTITY_CONTEXT', 'OPENAI_FEDERATION_RULE_ID',
  'OPENAI_WORKLOAD_IDENTITY_TOKEN_FILE',
]);

// `codex --help`: subcommands. Only sessions take the skip flag, and it goes after the
// subcommand's name (`codex resume --dangerously-bypass-approvals-and-sandbox --last`).
const SUBCOMMANDS = new Set(['agents', 'exec', 'e', 'review', 'login', 'logout', 'mcp', 'mcp-server',
  'plugin', 'app-server', 'remote-control', 'app', 'completion', 'update', 'doctor', 'sandbox',
  'debug', 'apply', 'a', 'resume', 'queue', 'archive', 'delete', 'migrate-rollouts', 'migrate-nfs-db',
  'unarchive', 'fork', 'cloud', 'exec-server', 'features', 'help']);
const SESSION_SUBCOMMANDS = new Set(['resume', 'fork', 'exec', 'e']);
// Options that take a value, so their value is not mistaken for a subcommand or prompt.
const VALUE_OPTIONS = new Set(['-c', '--config', '--enable', '--disable', '--remote',
  '--remote-auth-token-env', '-i', '--image', '-m', '--model', '--local-provider', '-p', '--profile',
  '-s', '--sandbox', '-a', '--ask-for-approval', '-C', '--cd', '--add-dir']);
const PERMISSION_KEYS = /^(approval_policy|sandbox_mode|sandbox_workspace_write|sandbox_permissions)\b/;

function firstPositional(args) {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') return i + 1 < args.length ? { index: i + 1, value: args[i + 1], prompt: true } : null;
    if (a.startsWith('-')) { if (VALUE_OPTIONS.has(a)) i++; continue; }
    return { index: i, value: a };
  }
  return null;
}

// An approval or sandbox choice made on the command line. Then the skip flag stays off.
function explicitPermission(args) {
  return args.some((a, i) => a === SKIP_FLAG || a === '--yolo' || a === '--full-auto' || a === '--approve-for-me'
    || /^(-a|--ask-for-approval|-s|--sandbox)(=.*)?$/.test(a)
    || ((a === '-c' || a === '--config') && PERMISSION_KEYS.test(args[i + 1] || ''))
    || /^--config=/.test(a) && PERMISSION_KEYS.test(a.slice(9)));
}

// The args with the skip flag in the right place, or null when it does not belong there.
function withSkip(args) {
  if (args.some(a => ['-h', '--help', '-V', '--version'].includes(a))) return null;
  const pos = firstPositional(args);
  if (!pos || pos.prompt || !SUBCOMMANDS.has(pos.value)) return [SKIP_FLAG, ...args]; // a session, maybe with a prompt
  if (!SESSION_SUBCOMMANDS.has(pos.value)) return null; // login, logout, mcp, ...
  return [...args.slice(0, pos.index + 1), SKIP_FLAG, ...args.slice(pos.index + 1)];
}

// ---------- profiles ----------

const RESERVED = new Set([OWN, 'add', 'list', 'ls', 'remove', 'rm', 'rename', 'mv', 'permissions',
  'bypass', 'path', 'help']);
const validName = name => /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,39}$/.test(name || '') && !name.endsWith('.')
  && !RESERVED.has(name.toLowerCase());

// db.codex.profiles: { <name>: { dir, addedAt, lastUsedAt, bypass } }. Folders made by the
// first Codex version of clauder (codex/profile-<name>) join under their own name, unless the
// profile was removed with its folder kept (db.codex.kept).
function codexData(db) {
  const c = db.codex = db.codex || {};
  c.profiles = c.profiles || {};
  const used = new Set([...Object.values(c.profiles).map(p => p.dir), ...(c.kept || [])].map(d => String(d).toLowerCase()));
  let dirs = [];
  try { dirs = fs.readdirSync(ROOT, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name); } catch {}
  for (const dir of dirs.sort()) {
    const name = dir.slice(PREFIX.length);
    if (dir.startsWith(PREFIX) && !used.has(dir.toLowerCase()) && validName(name) && !has(c.profiles, name)) {
      c.profiles[name] = { dir };
    }
  }
  return c;
}

const homeOf = (c, name) => (name === OWN
  ? process.env.CODEX_HOME || path.join(os.homedir(), '.codex')
  : path.join(ROOT, c.profiles[name].dir));

function envFor(c, name) {
  const env = { ...process.env };
  if (name !== OWN) {
    for (const key of Object.keys(env)) if (PROFILE_OVERRIDES.has(key.toUpperCase())) delete env[key];
    env.CODEX_HOME = homeOf(c, name);
  }
  return env;
}

function newDir(name) {
  const base = PREFIX + name.toLowerCase();
  let dir = base;
  for (let n = 2; fs.existsSync(path.join(ROOT, dir)); n++) dir = `${base}-${n}`;
  return dir;
}

function loginStatus(c, name) {
  const r = runner.capture(['login', 'status'], { env: envFor(c, name) });
  if (!r) return { t: '? codex not found', s: yellow('? codex not found') };
  if (r.status === 0) return { t: '✔ logged in', s: green('✔ logged in') };
  return /not logged in/i.test((r.stdout || '') + (r.stderr || ''))
    ? { t: '✘ not logged in', s: red('✘ not logged in') }
    : { t: '? status unavailable', s: yellow('? status unavailable') };
}

// ---------- conversations ----------

function readHead(file, size) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(Math.min(size, fs.fstatSync(fd).size));
    fs.readSync(fd, buf, 0, buf.length, 0);
    return buf.toString('utf8');
  } finally { fs.closeSync(fd); }
}

// Conversation names Codex keeps in session_index.jsonl; the last line for an id wins.
function threadNames(home) {
  const names = new Map();
  try {
    for (const line of fs.readFileSync(path.join(home, 'session_index.jsonl'), 'utf8').split('\n')) {
      try { const o = JSON.parse(line); if (o.id && o.thread_name) names.set(o.id, o.thread_name); } catch {}
    }
  } catch {}
  return names;
}

// The text a person typed, without the context blocks Codex adds (<environment_context> etc.).
function typedText(o) {
  if (o.type === 'event_msg' && o.payload && o.payload.type === 'user_message') return o.payload.message || '';
  if (o.type !== 'response_item' || !o.payload || o.payload.type !== 'message' || o.payload.role !== 'user') return '';
  const text = (o.payload.content || []).filter(p => p.type === 'input_text').map(p => p.text).join(' ').trim();
  return text.startsWith('<') || text.startsWith('# AGENTS.md') ? '' : text;
}

const MAX_LISTED = 200;

// A profile's conversations: <CODEX_HOME>/sessions/YYYY/MM/DD/rollout-*.jsonl, newest first.
function listConversations(home) {
  const files = [];
  const walk = dir => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.startsWith('rollout-') && e.name.endsWith('.jsonl')) {
        try { const st = fs.statSync(p); files.push({ file: p, mtime: st.mtimeMs, size: st.size }); } catch {}
      }
    }
  };
  walk(path.join(home, 'sessions'));
  files.sort((a, b) => b.mtime - a.mtime);
  const names = threadNames(home);
  const out = [];
  for (const f of files) {
    if (out.length >= MAX_LISTED) break;
    let lines;
    try {
      lines = readHead(f.file, 256 * 1024).split('\n').map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    } catch { continue; }
    const meta = (lines.find(o => o.type === 'session_meta') || {}).payload;
    if (!meta || !meta.id) continue;
    if (meta.source && meta.source !== 'cli' && meta.source !== 'vscode') continue; // exec runs and the like
    const typed = lines.map(typedText).find(Boolean);
    const title = names.get(meta.id) || typed;
    if (!title) continue; // opened and left without a word
    out.push({
      id: meta.id,
      title: title.replace(/\s+/g, ' ').trim(),
      cwd: meta.cwd || process.cwd(),
      branch: meta.git && meta.git.branch && meta.git.branch !== 'HEAD' ? meta.git.branch : null,
      mtime: f.mtime, size: f.size,
    });
  }
  return out;
}

// Which conversation to start. Returns { args, cwd } for launch(), or picker.BACK.
async function chooseConversation(c, name, { canGoBack }) {
  const pick = await picker.pickConversation({
    title: `Start Codex as ${name}`,
    list: listConversations(homeOf(c, name)),
    canGoBack,
  });
  if (pick === picker.BACK) return pick;
  if (pick === picker.NEW) return { args: [] };
  if (!fs.existsSync(pick.cwd)) fail(`the folder of "${pick.title}" no longer exists: ${pick.cwd}`);
  return { args: ['resume', pick.id], cwd: pick.cwd };
}

const shortPath = p => (p.startsWith(os.homedir()) ? '~' + p.slice(os.homedir().length) : p);

const codex = {
  id: 'codex',
  title: 'Codex',
  aliases: ['openai-codex'],
  runner,
  OWN,
  skip: {
    flag: SKIP_FLAG,
    short: 'no approval prompts, no sandbox',
    what: 'commands run without asking, outside the sandbox, with full machine access',
    normal: "Codex's own approval and sandbox settings",
  },

  names: db => [OWN, ...Object.keys(codexData(db).profiles)],
  exists: (db, name) => name === OWN || has(codexData(db).profiles, name),
  entry(db, name, create) {
    const c = codexData(db);
    if (name === OWN) return create ? (c.me = c.me || {}) : c.me;
    return has(c.profiles, name) ? c.profiles[name] : null;
  },
  hint: (db, name) => (name === OWN ? 'your normal Codex login' : 'own profile · ' + codexData(db).profiles[name].dir),
  validName,

  // `extra` goes to `codex login`, e.g. --device-auth on a machine without a browser.
  async add(ctx, name, extra = []) {
    if (!name) name = await ui.ask('Codex profile name (e.g. work): ');
    if (!name) return false;
    if (!validName(name)) fail('invalid profile name. Use letters, digits, dots, underscores or hyphens (up to 40); start with a letter or digit, do not end with a dot. "me" and command names are reserved.');
    const db = load();
    const c = codexData(db);
    const existed = has(c.profiles, name);
    if (existed && !(await ui.confirm(`"${name}" already exists. Sign in to it again?`))) { console.log('cancelled.'); return false; }
    if (!existed) { c.profiles[name] = { dir: newDir(name), addedAt: new Date().toISOString() }; }
    const home = homeOf(c, name);
    const made = !fs.existsSync(home);
    fs.mkdirSync(home, { recursive: true, mode: 0o700 });
    save(db);
    console.log(dim(`Signing in with \`codex login\`. Its login stays in ${home}`));
    const code = await runner.run(['login', ...extra], { env: envFor(c, name) });
    if (code !== 0) {
      if (!existed) {
        const fresh = load();
        delete codexData(fresh).profiles[name];
        save(fresh);
        if (made) fs.rmSync(home, { recursive: true, force: true });
      }
      const why = code === 130 || code === 3221225786 ? 'was cancelled' : `did not finish (exit code ${code})`; // 0xC000013A: Ctrl+C on Windows
      const err = new ui.UserError(`codex login ${why}; ${existed ? 'the profile is unchanged' : 'no profile was added'}.`);
      err.exitCode = code;
      throw err;
    }
    console.log(green('✔ ') + `added ${bold(name)}  ->  ${ctx.prefix(codex)} ${name}`);
    return true;
  },

  list(ctx) {
    const db = load();
    const c = codexData(db);
    const names = codex.names(db);
    ui.banner('Codex accounts');
    ui.table(['Account', 'Type', 'Status', 'Permissions', 'CODEX_HOME'], names.map(name => [
      { t: name, s: bold(name) },
      name === OWN ? 'your normal Codex login' : 'own profile',
      loginStatus(c, name),
      perms.getSkip(codex, db, name) ? { t: 'skip', s: yellow('skip') } : { t: 'normal', s: dim('normal') },
      name === OWN ? shortPath(homeOf(c, name)) : c.profiles[name].dir,
    ]));
    if (names.length > 1) console.log(dim(`\n  profile folders are in ${shortPath(ROOT)}`));
    if (names.length === 1) console.log(dim(`\n  no profiles yet. Add one with: ${ctx.prefix(codex)} add <name>`));
  },

  // `--keep-data` forgets the profile and keeps its folder; `--delete-data` signs out and deletes it.
  async remove(ctx, name, extra = []) {
    const db = load();
    const c = codexData(db);
    if (name === OWN) fail(`"${OWN}" is your normal Codex login. Sign out of it with: codex logout`);
    if (!name || !has(c.profiles, name)) fail(`no Codex profile named "${name || ''}". See: ${ctx.prefix(codex)} list`);
    const home = homeOf(c, name);
    if (path.dirname(path.resolve(home)) !== path.resolve(ROOT)) fail(`refusing to touch ${home}: it is not a profile folder.`);
    console.log(`${bold(name)} keeps its Codex login, settings and conversation history in`);
    console.log('  ' + home + '\n');
    let how = extra.includes('--delete-data') ? 'delete' : extra.includes('--keep-data') ? 'keep' : null;
    if (!how && ui.isTTY()) {
      how = await ui.menu({
        title: `Remove ${name}`,
        items: [
          { label: 'Keep the folder', hint: 'forget the name here; the login and conversations stay on disk', value: 'keep' },
          { label: 'Sign out and delete the folder', hint: 'runs codex logout, then deletes the login, settings and every conversation in it', value: 'delete' },
          { label: 'Cancel', value: null },
        ],
      });
    } else if (!how) {
      how = (await ui.ask('Type "keep" to keep the folder, "delete" to sign out and delete it, or Enter to cancel: ')).toLowerCase();
      if (!['keep', 'delete'].includes(how)) how = null;
    }
    if (!how) { console.log('cancelled.'); return false; }
    if (how === 'delete') {
      console.log(yellow('⚠ ') + `This deletes ${home}: the ${name} login, its settings and all of its Codex conversations. It cannot be undone.`);
      if (!(await ui.confirm(`Delete everything in ${name}'s folder?`))) { console.log('cancelled.'); return false; }
      const r = runner.capture(['logout'], { env: envFor(c, name) });
      if (!r || r.status !== 0) console.log(yellow('⚠ ') + 'codex logout did not succeed; deleting the folder removes the saved login anyway.');
      fs.rmSync(home, { recursive: true, force: true });
    }
    const fresh = load();
    const fc = codexData(fresh);
    if (how === 'keep') fc.kept = [...new Set([...(fc.kept || []), fc.profiles[name].dir])];
    delete fc.profiles[name];
    save(fresh);
    console.log(`removed: ${name}` + (how === 'keep' ? dim(`  (folder kept: ${home})`) : dim('  (folder deleted)')));
    return true;
  },

  rename(ctx, from, to) {
    const db = load();
    const c = codexData(db);
    if (!from || from === OWN || !has(c.profiles, from)) fail(`no Codex profile named "${from || ''}".`);
    if (!validName(to)) fail('invalid new name.');
    if (codex.exists(db, to)) fail(`"${to}" already exists.`);
    c.profiles[to] = c.profiles[from];
    delete c.profiles[from];
    save(db);
    console.log(`${from} -> ${to}` + dim(`  (login stays in ${homeOf(c, to)})`));
  },

  // `cwd`: start codex in that folder (where the conversation was held).
  async launch(ctx, name, args, { cwd } = {}) {
    const db = load();
    const c = codexData(db);
    if (!codex.exists(db, name)) fail(`no Codex profile named "${name}". See: ${ctx.prefix(codex)} list`);
    runner.command();
    const home = homeOf(c, name);
    if (name !== OWN) {
      if (!fs.existsSync(home)) fail(`the folder of ${name} is missing: ${home}\nSign in again with: ${ctx.prefix(codex)} add ${name}`);
      c.profiles[name].lastUsedAt = new Date().toISOString();
      save(db);
    }
    const explicit = explicitPermission(args);
    const skipped = perms.getSkip(codex, db, name) && !explicit ? withSkip(args) : null;
    const where = cwd && !picker.samePath(cwd, process.cwd()) ? dim(`  in ${cwd}`) : '';
    perms.launchLine(codex, name, { applied: !!skipped, explicit, where });
    await runner.exec(skipped || args, { env: envFor(c, name), cwd: cwd || process.cwd() });
  },

  // The same two actions as Claude Code's account screen.
  actions(ctx, name) {
    return [
      { label: 'New conversation', hint: 'start codex', run: () => codex.launch(ctx, name, []) },
      {
        label: 'Continue a conversation', hint: `${name}'s Codex conversations`,
        run: async () => {
          const picked = await chooseConversation(codexData(load()), name, { canGoBack: true });
          if (picked === picker.BACK) return;
          return codex.launch(ctx, name, picked.args, { cwd: picked.cwd });
        },
      },
    ];
  },

  // The account screen offers Sign out to a signed-in profile and Sign in to the others.
  signedIn(name) {
    const r = runner.capture(['login', 'status'], { env: envFor(codexData(load()), name) });
    return !!r && r.status === 0;
  },

  async signIn(ctx, name) {
    const c = codexData(load());
    const home = homeOf(c, name);
    if (name !== OWN) fs.mkdirSync(home, { recursive: true, mode: 0o700 });
    const code = await runner.run(['login'], { env: envFor(c, name) });
    if (code !== 0) fail(`codex login did not finish (exit code ${code}).`);
    console.log(green('✔ ') + `signed in: ${name}`);
  },

  // Sign out, offered in the account screen. Resolves true when it signed out, so the screen
  // goes back to the account list.
  async signOut(ctx, name) {
    const c = codexData(load());
    if (!(await ui.confirm(`Sign ${name} out of Codex? Its conversations stay.`))) return false;
    const r = runner.capture(['logout'], { env: envFor(c, name) });
    if (!r || r.status !== 0) fail(`codex logout did not succeed${r ? ` (exit code ${r.status})` : ''}.`);
    console.log(green('✔ ') + `signed out: ${name}`);
    return true;
  },

  commands: {},

  help: prefix => [
    `${prefix} add <name> --device-auth   sign in without a local browser`,
    `${prefix} <name> resume [--last]      continue one of that profile's conversations`,
    `${prefix} <name> logout               sign a profile out`,
    `${prefix} remove <name> [--keep-data|--delete-data]`,
    '',
    `Profiles live in ${ROOT}, one CODEX_HOME folder each.`,
    `Skip permissions adds ${SKIP_FLAG} to sessions (also after resume, fork and exec),`,
    'unless you pass -a, -s, --full-auto or a -c approval/sandbox setting yourself.',
  ],
};

codex._test = { withSkip, explicitPermission, firstPositional, listConversations };
module.exports = codex;
