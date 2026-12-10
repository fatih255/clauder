'use strict';
// Claude Code: accounts are OAuth tokens from `claude setup-token`. The token goes only to the
// `claude` process it starts, through CLAUDE_CODE_OAUTH_TOKEN, so your own login stays as it is.
// All accounts share Claude Code's conversation folder, so a conversation can be carried on as
// another Claude account.

const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { spawnSync } = require('child_process');
const ui = require('../ui');
const { Runner } = require('../exec');
const { load, save, has, DB_FILE } = require('../store');
const perms = require('../permissions');

const { brand, green, red, yellow, bold, dim, heading, fail, die } = ui;
const OWN = 'me';

const runner = new Runner({
  name: 'claude', title: 'Claude Code', envVar: 'AGENTSEAT_CLAUDE_BIN',
  install: 'Install it from https://code.claude.com/docs/en/setup',
});

const SKIP_FLAG = '--dangerously-skip-permissions';
// Subcommands that are not a session: the skip flag never goes in front of them.
const SUBCOMMANDS = new Set(['accept-program', 'agents', 'attach', 'auth', 'auto-mode', 'doctor',
  'gateway', 'import', 'install', 'logs', 'mcp', 'plugin', 'plugins', 'purge', 'respawn', 'rm',
  'setup-token', 'stop', 'kill', 'ultrareview', 'update', 'upgrade']);

const claudeDir = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');

function baseEnv(token) {
  const env = { ...process.env };
  delete env.CLAUDE_CODE_OAUTH_TOKEN;
  if (token) env.CLAUDE_CODE_OAUTH_TOKEN = token;
  return env;
}

const claudeSync = args => runner.capture(args, { env: baseEnv(null) }) || { status: 1, stdout: '', stderr: '' };

// `claude auth status --json` for an account. null if claude is missing.
function authStatus(token) {
  const r = runner.capture(['auth', 'status', '--json'], { env: baseEnv(token) });
  if (!r || r.error) return null;
  try { return JSON.parse(r.stdout.slice(r.stdout.indexOf('{'))); } catch { return {}; }
}

// ---------- conversations ----------

// Active sessions of every kind from `claude agents --json`, so the list can mark them. [] if that fails.
function activeSessions() {
  const r = claudeSync(['agents', '--json']);
  if (r.error || r.status !== 0) return [];
  try {
    // Without --all the list holds only live sessions. Don't filter on `state`: a session whose
    // task is "done" still runs and still blocks a resume, and the field stays "done" after a stop.
    return JSON.parse(r.stdout.slice(r.stdout.indexOf('['))).filter(s => s.sessionId);
  } catch { return []; }
}
const backgroundSessions = () => activeSessions().filter(s => s.kind === 'background');

const samePath = (a, b) => {
  const norm = p => path.resolve(p || '').replace(/[\\/]+$/, '');
  return process.platform === 'win32' || process.platform === 'darwin'
    ? norm(a).toLowerCase() === norm(b).toLowerCase()
    : norm(a) === norm(b);
};

// Where claude keeps a folder's conversations: <claude dir>/projects/<cwd with non-alphanumerics as ->
const projectDir = cwd => path.join(claudeDir(), 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));

function sessionFiles(cwd) {
  const dir = projectDir(cwd);
  try {
    return fs.readdirSync(dir).filter(f => f.endsWith('.jsonl'))
      .map(f => ({ id: f.slice(0, -'.jsonl'.length), file: path.join(dir, f), mtime: fs.statSync(path.join(dir, f)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime);
  } catch { return []; }
}

// Newest conversation in this folder, which is what `claude -c` continues.
function lastSessionId(cwd) {
  const files = sessionFiles(cwd);
  return files.length ? files[0].id : null;
}

function readPart(file, size, fromEnd) {
  const fd = fs.openSync(file, 'r');
  try {
    const len = fs.fstatSync(fd).size;
    const n = Math.min(size, len);
    const buf = Buffer.alloc(n);
    fs.readSync(fd, buf, 0, n, fromEnd ? len - n : 0);
    return buf.toString('utf8');
  } finally { fs.closeSync(fd); }
}

const parseLines = text => text.split('\n').map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);

function textOf(entry) {
  const c = entry && entry.message && entry.message.content;
  const text = typeof c === 'string' ? c
    : Array.isArray(c) ? c.filter(p => p.type === 'text').map(p => p.text).join(' ') : '';
  return text && !text.startsWith('<') ? text : ''; // skip <command-name> and other tool-made entries
}

// Title, folder and git branch of a conversation; null when nobody typed anything in it.
function sessionMeta(file) {
  try {
    const tail = parseLines(readPart(file, 64 * 1024, true));
    let custom = null, ai = null;
    for (const o of tail) {
      if (o.type === 'custom-title' && o.customTitle) custom = o.customTitle;
      if (o.type === 'ai-title' && o.aiTitle) ai = o.aiTitle;
    }
    const head = parseLines(readPart(file, 64 * 1024, false));
    const first = head.find(o => o.type === 'user' && !o.isSidechain && !o.isMeta && textOf(o));
    if (!first && !custom && !ai) return null;
    const withCwd = [...tail].reverse().find(o => o.cwd) || head.find(o => o.cwd) || {};
    return {
      title: (custom || ai || textOf(first)).replace(/\s+/g, ' ').trim(),
      cwd: withCwd.cwd || null,
      branch: withCwd.gitBranch && withCwd.gitBranch !== 'HEAD' ? withCwd.gitBranch : null,
    };
  } catch { return null; }
}

function ago(ms) {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  const n = (v, unit) => `${v} ${unit}${v === 1 ? '' : 's'} ago`;
  if (s < 60) return 'just now';
  if (s < 3600) return n(Math.floor(s / 60), 'minute');
  if (s < 86400) return n(Math.floor(s / 3600), 'hour');
  return n(Math.floor(s / 86400), 'day');
}

function fileSize(bytes) {
  if (bytes < 1024) return bytes + 'B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1).replace(/\.0$/, '') + 'KB';
  return (bytes / 1024 / 1024).toFixed(1).replace(/\.0$/, '') + 'MB';
}

// Every folder's conversation files: this folder's first, each group newest first.
function conversationFiles() {
  const root = path.join(claudeDir(), 'projects');
  let dirs = [];
  try { dirs = fs.readdirSync(root); } catch { return []; }
  const files = [];
  for (const d of dirs) {
    let names = [];
    try { names = fs.readdirSync(path.join(root, d)); } catch { continue; }
    for (const f of names) {
      if (!f.endsWith('.jsonl')) continue;
      const file = path.join(root, d, f);
      try { files.push({ id: f.slice(0, -'.jsonl'.length), file, mtime: fs.statSync(file).mtimeMs }); } catch {}
    }
  }
  const here = projectDir(process.cwd()).toLowerCase();
  const isHere = f => path.dirname(f.file).toLowerCase() === here;
  return files.sort((a, b) => isHere(b) - isHere(a) || b.mtime - a.mtime);
}

const MAX_LISTED = 200;

function listConversations(active) {
  const out = [];
  for (const f of conversationFiles()) {
    if (out.length >= MAX_LISTED) break;
    const meta = sessionMeta(f.file);
    if (!meta) continue;
    let size = 0;
    try { size = fs.statSync(f.file).size; } catch {}
    const a = active.find(s => s.sessionId === f.id);
    const cwd = meta.cwd || process.cwd();
    out.push({
      ...f, ...meta, size, cwd,
      here: samePath(cwd, process.cwd()),
      bg: a && a.kind === 'background' ? a : null,
      open: a && a.kind !== 'background' ? a : null,
    });
  }
  // open in another terminal can't be picked, so those go to the end of their group
  return out.sort((a, b) => b.here - a.here || !!a.open - !!b.open || b.mtime - a.mtime);
}

const SHOWN = 5; // conversations on screen at once
const NEW = Symbol('new');
const BACK = Symbol('back');

// Two-line list in the style of claude's own resume screen, with a search box.
// Resolves to NEW, BACK (esc) or a conversation from listConversations().
function pickSession(name, { canGoBack }) {
  return new Promise(resolve => {
    const out = process.stdout;
    const list = listConversations(activeSessions());
    const st = { query: '', sel: 0, top: 0 };
    let drawn = 0;

    const matches = () => {
      const q = st.query.toLowerCase();
      const hit = c => [c.title, c.branch, path.basename(c.cwd)].some(x => x && x.toLowerCase().includes(q));
      return q ? list.filter(hit) : [NEW, ...list];
    };

    const render = () => {
      const cols = out.columns || 80;
      const rows = out.rows || 24;
      const items = matches();
      st.sel = Math.min(st.sel, Math.max(0, items.length - 1));
      const boxW = Math.max(20, Math.min(cols - 2, 100));
      const search = ui.fitWidth('⌕ ' + (st.query ? st.query + brand('▏') : dim('Search…')), boxW - 4);
      const head = [
        bold(brand(`Start Claude Code as ${name}`)),
        dim('╭' + '─'.repeat(boxW - 2) + '╮'),
        dim('│ ') + search + ' '.repeat(Math.max(0, boxW - 4 - ui.visWidth(search))) + dim(' │'),
        dim('╰' + '─'.repeat(boxW - 2) + '╯'),
        '',
      ];
      const keys = ['Type to search', 'Enter to start', `Esc to ${st.query ? 'clear' : canGoBack ? 'go back' : 'close'}`];
      const help = [''];
      for (const k of keys) {
        const last = help.length - 1;
        if (help[last] && ui.visWidth(help[last] + ' · ' + k) > cols - 1) help.push(k);
        else help[last] = help[last] ? help[last] + ' · ' + k : k;
      }
      const foot = ['', ...help.map(l => dim(l))];
      const fit = Math.max(1, Math.min(SHOWN, Math.floor((rows - head.length - foot.length - 6) / 3)));
      if (st.sel < st.top) st.top = st.sel;
      if (st.sel >= st.top + fit) st.top = st.sel - fit + 1;
      st.top = Math.max(0, Math.min(st.top, Math.max(0, items.length - fit)));

      const body = [];
      if (!items.length) body.push('  ' + dim(st.query ? 'No conversations match.' : 'No conversations here yet.'));
      const isHere = c => c === NEW || c.here;
      const convs = items.filter(c => c !== NEW);
      const hereCount = convs.filter(c => c.here).length;
      const groupHeading = c => isHere(c)
        ? heading('● This folder · ' + path.basename(process.cwd())) + dim(`  ${hereCount} conversation${hereCount === 1 ? '' : 's'}`)
        : heading('○ Other folders') + dim(`  ${convs.length - hereCount}`);
      items.slice(st.top, st.top + fit).forEach((c, k) => {
        const i = st.top + k;
        if (k === 0 || isHere(items[i - 1]) !== isHere(c)) body.push(groupHeading(c), '');
        const on = i === st.sel;
        const mark = on ? brand('❯ ') : '  ';
        if (c === NEW) {
          body.push(mark + (on ? bold(brand('New conversation')) : 'New conversation'));
          body.push('  ' + dim('start fresh'));
        } else {
          body.push(mark + (on ? bold(brand(c.title)) : c.title));
          const bits = [ago(c.mtime)];
          if (!c.here) bits.push(brand(path.basename(c.cwd)));
          if (c.branch) bits.push(c.branch);
          bits.push(fileSize(c.size));
          if (c.bg) bits.push(yellow('bg · running, will be stopped'));
          else if (c.open) bits.push(red('open in another terminal'));
          body.push('  ' + bits.map(b => dim(b)).join(dim(' · ')));
        }
        body.push('');
      });
      const more = items.length - (st.top + fit);
      if (more > 0) body.push('  ' + dim(`↓ ${more} more`));
      return [...head, ...body, ...foot];
    };

    const draw = () => {
      if (drawn) out.write(`\x1b[${drawn}A\x1b[J`);
      const lines = render().map(l => ui.fitWidth(l, (out.columns || 80) - 1));
      out.write(lines.join('\n') + '\n');
      drawn = lines.length;
    };

    const done = value => {
      if (drawn) out.write(`\x1b[${drawn}A\x1b[J`);
      process.stdin.removeListener('keypress', onKey);
      process.stdin.setRawMode(false);
      process.stdin.pause();
      out.write('\x1b[?25h');
      resolve(value);
    };

    const onKey = (str, key = {}) => {
      const items = matches();
      if (key.ctrl && key.name === 'c') { done(BACK); process.exit(130); }
      switch (key.name) {
        case 'up': st.sel = (st.sel - 1 + items.length) % Math.max(1, items.length); return draw();
        case 'down': st.sel = (st.sel + 1) % Math.max(1, items.length); return draw();
        case 'pageup': st.sel = Math.max(0, st.sel - 5); return draw();
        case 'pagedown': st.sel = Math.min(items.length - 1, st.sel + 5); return draw();
        case 'home': st.sel = 0; return draw();
        case 'end': st.sel = Math.max(0, items.length - 1); return draw();
        case 'return': case 'enter': return items.length ? done(items[st.sel]) : undefined;
        case 'escape':
          if (st.query) { st.query = ''; st.sel = 0; return draw(); }
          return done(BACK);
        case 'backspace':
          st.query = st.query.slice(0, -1); st.sel = 0; return draw();
      }
      if (str && !key.ctrl && !key.meta && str >= ' ') { st.query += str; st.sel = 0; return draw(); }
    };

    readline.emitKeypressEvents(process.stdin);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    ui.hideCursor();
    process.stdin.on('keypress', onKey);
    draw();
  });
}

// Which conversation to start. Returns { args, cwd } for launch(), or BACK.
async function chooseConversation(name, args, { canGoBack }) {
  const pick = await pickSession(name, { canGoBack });
  if (pick === BACK) return BACK;
  if (pick === NEW) return { args };
  if (pick.open) fail(`"${pick.title}" is open in another terminal. Close it there first, then try again.`);
  if (!fs.existsSync(pick.cwd)) fail(`the folder of "${pick.title}" no longer exists: ${pick.cwd}`);
  if (pick.bg) stopSession(pick.bg);
  return { args: ['--resume', pick.id, ...args], cwd: pick.cwd };
}

// What the claude args ask to resume: { kind: 'id', value } | { kind: 'pick' } | { kind: 'last' } | null
function resumeTarget(args) {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--resume=')) return { kind: 'id', value: a.slice(9), index: i };
    if (a === '-r' || a === '--resume') {
      const next = args[i + 1];
      return next && !next.startsWith('-') ? { kind: 'id', value: next, index: i } : { kind: 'pick', index: i };
    }
    if (a === '-c' || a === '--continue') return { kind: 'last', index: i };
  }
  return null;
}

function matchSession(sessions, value) {
  const v = value.toLowerCase();
  return sessions.find(s => s.sessionId === value || s.id === value
    || (v.length >= 8 && s.sessionId.startsWith(v)) || (s.name && s.name.toLowerCase() === v));
}

function stopSession(s) {
  process.stderr.write(dim(`stopping ${s.id} …`));
  const r = claudeSync(['stop', s.id]);
  for (let i = 0; i < 20 && backgroundSessions().some(x => x.sessionId === s.sessionId); i++) {
    spawnSync(process.execPath, ['-e', 'setTimeout(()=>{},500)']);
  }
  process.stderr.write('\r\x1b[K');
  if (r.status !== 0) die(`could not stop ${s.id}: ${(r.stderr || r.stdout || '').trim()}`);
  console.error(green('✔ ') + `stopped "${s.name || s.id}"`);
}

const label = s => `"${s.name || s.id}"` + dim(` (${s.id})`);

// Returns { args, cwd } for launch(), after stopping a background session if the user agrees.
async function freeSession(ctx, name, args) {
  const target = resumeTarget(args);
  if (!target) return { args };
  if (target.kind === 'pick') {
    // `-r` with no id: our own list of conversations instead of claude's picker
    if (!ui.isTTY()) return { args };
    const rest = args.filter((_, i) => i !== target.index);
    const out = await chooseConversation(name, rest, { canGoBack: false });
    if (out === BACK) process.exit(0);
    return out;
  }
  const sessions = backgroundSessions();
  const s = target.kind === 'id'
    ? matchSession(sessions, target.value)
    : sessions.find(x => x.sessionId === lastSessionId(process.cwd()));
  if (!s) return { args };
  console.error(yellow('⚠ ') + `${label(s)} is running in the background, under the account it was started with.`);
  if (!ui.isTTY()) die(`stop it first with: claude stop ${s.id}`);
  if (!(await ui.confirm(`  Stop it and open it here as ${bold(name)}?`))) process.exit(0);
  stopSession(s);
  return { args };
}

// ---------- the provider ----------

const RESERVED = new Set([OWN, 'add', 'list', 'ls', 'remove', 'rm', 'rename', 'mv', 'permissions',
  'bypass', 'path', 'help']);
const validName = name => /^[a-zA-Z0-9._-]{1,40}$/.test(name || '') && !RESERVED.has(name);

const claude = {
  id: 'claude',
  title: 'Claude Code',
  aliases: ['claude-code', 'cc'],
  runner,
  OWN,
  skip: {
    flag: SKIP_FLAG,
    short: 'no permission prompts',
    what: 'Claude runs tools, commands and file edits without asking first',
    normal: 'Claude asks before running tools and editing files',
  },
  accountWord: 'account',

  names: db => [OWN, ...Object.keys(db.accounts)],
  exists: (db, name) => name === OWN || has(db.accounts, name),
  entry(db, name, create) {
    if (name === OWN) return create ? (db.me = db.me || {}) : db.me;
    return has(db.accounts, name) ? db.accounts[name] : null;
  },
  hint: (db, name) => name === OWN ? 'your own login (no token)'
    : 'token' + (db.accounts[name].note ? ' · ' + db.accounts[name].note : ''),
  validName,

  async add(ctx, name) {
    if (!name) name = await ui.ask('Account name (e.g. alice): ');
    if (!name) return false;
    if (!validName(name)) fail(`invalid name. Use letters, digits, . _ - (up to 40). "${OWN}" and command names are reserved.`);
    const db = load();
    if (has(db.accounts, name)) {
      if (!(await ui.confirm(`"${name}" already exists. Replace its token?`))) { console.log('cancelled.'); return false; }
    }
    const token = await ui.askHidden('Token (output of `claude setup-token`): ');
    if (!token) fail('empty token.');
    if (!token.startsWith('sk-ant-')) fail('this does not look like a Claude token (it should start with sk-ant-).');
    const note = process.stdin.isTTY ? await ui.ask('Note (optional, Enter to skip): ') : '';
    const keep = has(db.accounts, name) && db.accounts[name].bypass ? { bypass: true } : {};
    db.accounts[name] = { token, addedAt: new Date().toISOString(), ...(note ? { note } : {}), ...keep };
    save(db);
    console.log(green('✔ ') + `added ${bold(name)}  ->  ${ctx.prefix(claude)} ${name}`);
    return true;
  },

  list(ctx) {
    const db = load();
    const names = claude.names(db);
    const rows = names.map(name => {
      const own = name === OWN;
      const s = authStatus(own ? null : db.accounts[name].token);
      const state = s === null ? { t: '? claude not found', s: yellow('? claude not found') }
        : s.loggedIn ? { t: '✔', s: green('✔') }
        : { t: '✘ not logged in', s: red('✘ not logged in') };
      const details = own ? [s && s.email, s && s.orgName, s && s.subscriptionType] : [db.accounts[name].note];
      const skip = perms.getSkip(claude, db, name);
      return [
        { t: name, s: bold(name) },
        own ? 'your own login (no token)' : 'token',
        state,
        skip ? { t: 'skip', s: yellow('skip') } : { t: 'normal', s: dim('normal') },
        details.filter(Boolean).join('  '),
      ];
    });
    ui.banner('Claude Code accounts');
    ui.table(['Account', 'Type', 'Status', 'Permissions', 'Details'], rows);
    if (names.length === 1) console.log(dim(`\n  no token accounts yet. Add one with: ${ctx.prefix(claude)} add <name>`));
  },

  async remove(ctx, name) {
    const db = load();
    if (name === OWN) fail(`"${OWN}" is your normal claude login; there is nothing to remove.`);
    if (!name || !has(db.accounts, name)) fail(`no Claude Code account named "${name || ''}". See: ${ctx.prefix(claude)} list`);
    console.log(`Removing ${bold(name)} deletes only its saved token from ${DB_FILE}.`);
    console.log(dim('Claude Code conversations are shared by every account and stay where they are.'));
    if (!(await ui.confirm(`Remove "${name}"?`))) { console.log('cancelled.'); return false; }
    delete db.accounts[name];
    save(db);
    console.log('removed: ' + name);
    return true;
  },

  rename(ctx, from, to) {
    const db = load();
    if (!from || !has(db.accounts, from)) fail(`no Claude Code account named "${from || ''}".`);
    if (!validName(to)) fail('invalid new name. Use letters, digits, . _ - (up to 40).');
    if (has(db.accounts, to)) fail(`"${to}" already exists.`);
    db.accounts[to] = db.accounts[from];
    delete db.accounts[from];
    save(db);
    console.log(`${from} -> ${to}`);
  },

  // `cwd`: start claude in that folder (a conversation from another project resumes only there).
  async launch(ctx, name, args, { skipCheck, cwd } = {}) {
    let db = load();
    if (!claude.exists(db, name)) fail(`no Claude Code account named "${name}". See: ${ctx.prefix(claude)} list`);
    runner.command(); // a clear error now if claude is missing
    // Background sessions run in claude's background service, which uses the login saved on this
    // machine and ignores CLAUDE_CODE_OAUTH_TOKEN. With a saved login, `--bg` would quietly run
    // (and bill) your own account instead of this one, so refuse.
    if (name !== OWN && args.some(a => a === '--bg' || a === '--background')) {
      const own = authStatus(null);
      if (own && own.loggedIn) {
        fail(`--bg would not run as ${name}: background sessions use the login saved on this machine` +
          (own.email ? ` (${own.email})` : '') + `, not ${name}'s token.\n` +
          `Start it in the foreground instead: ${ctx.prefix(claude)} ${name} ${args.filter(a => a !== '--bg' && a !== '--background').map(a => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}`.trimEnd());
      }
    }
    if (!skipCheck) ({ args, cwd } = await freeSession(ctx, name, args));
    db = load();
    const env = baseEnv(name === OWN ? null : db.accounts[name].token);
    if (name !== OWN) { db.accounts[name].lastUsedAt = new Date().toISOString(); save(db); }

    // a permission choice on the command line wins; subcommands like `auth` never get the flag
    const explicit = args.some(a => a === SKIP_FLAG || a === '--allow-dangerously-skip-permissions'
      || a === '--permission-mode' || a.startsWith('--permission-mode='));
    const info = args.some(a => ['-h', '--help', '-v', '-V', '--version'].includes(a));
    const applied = perms.getSkip(claude, db, name) && !explicit && !info && !SUBCOMMANDS.has(args[0]);
    if (applied) args = [SKIP_FLAG, ...args];
    const where = cwd && !samePath(cwd, process.cwd()) ? dim(`  in ${cwd}`) : '';
    perms.launchLine(claude, name, { applied, explicit, where });
    await runner.exec(args, { env, cwd: cwd || process.cwd() });
  },

  // What the account screen offers before the shared settings.
  actions(ctx, name) {
    return [
      { label: 'New conversation', hint: 'start claude', run: () => claude.launch(ctx, name, [], { skipCheck: true }) },
      {
        label: 'Continue a conversation', hint: 'any Claude Code conversation on this machine',
        run: async () => {
          const picked = await chooseConversation(name, [], { canGoBack: true });
          if (picked === BACK) return;
          return claude.launch(ctx, name, picked.args, { skipCheck: true, cwd: picked.cwd });
        },
      },
    ];
  },

  commands: { path: () => console.log(DB_FILE) },

  help: prefix => [
    `${prefix} <name> -r             pick a conversation to continue as <name>`,
    `${prefix} path                  print where accounts.json lives`,
    '',
    'Add takes a token the account owner made with: claude setup-token',
    `Skip permissions starts claude with ${SKIP_FLAG}, unless you pass --permission-mode yourself.`,
    `Accounts file: ${DB_FILE}`,
  ],
};

module.exports = claude;
