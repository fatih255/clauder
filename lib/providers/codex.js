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
      const err = new ui.UserError(`codex login did not finish (exit code ${code}); ${existed ? 'the profile is unchanged' : 'no profile was added'}.`);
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

  async launch(ctx, name, args) {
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
    perms.launchLine(codex, name, { applied: !!skipped, explicit });
    await runner.exec(skipped || args, { env: envFor(c, name) });
  },

  actions(ctx, name) {
    return [
      { label: 'New conversation', hint: 'start codex', run: () => codex.launch(ctx, name, []) },
      { label: 'Continue a conversation', hint: `codex resume · ${name}'s own conversations`, run: () => codex.launch(ctx, name, ['resume']) },
      { label: 'Continue the last one', hint: 'codex resume --last', run: () => codex.launch(ctx, name, ['resume', '--last']) },
      {
        label: 'Sign out', hint: 'codex logout · keeps the profile and its conversations',
        run: async () => {
          const c = codexData(load());
          const code = await runner.run(['logout'], { env: envFor(c, name) });
          if (code !== 0) fail(`codex logout exited with code ${code}.`);
          console.log(dim(`Sign in again with: ${ctx.prefix(codex)} add ${name}`));
        },
      },
    ];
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

codex._test = { withSkip, explicitPermission, firstPositional };
module.exports = codex;
