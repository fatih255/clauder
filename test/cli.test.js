'use strict';
// End-to-end tests: run bin/agentseat.js and bin/clauder.js against fake `claude` and `codex`
// (test/fixtures) in throwaway home folders, and check what the fakes were started with.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const AGENTSEAT = path.join(ROOT, 'bin', 'agentseat.js');
const CLAUDER = path.join(ROOT, 'bin', 'clauder.js');
const FAKE_CLAUDE = path.join(__dirname, 'fixtures', 'fake-claude.js');
const FAKE_CODEX = path.join(__dirname, 'fixtures', 'fake-codex.js');
const CLAUDE_SKIP = '--dangerously-skip-permissions';
const CODEX_SKIP = '--dangerously-bypass-approvals-and-sandbox';

function sandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agentseat-test-'));
  const home = path.join(dir, 'home');
  fs.mkdirSync(home);
  const log = path.join(dir, 'log.jsonl');
  const env = { ...process.env };
  for (const k of Object.keys(env)) {
    if (/^(AGENTSEAT_|CLAUDER_|CODEX_|CLAUDE_|OPENAI_|FAKE_)/i.test(k) || /^(NO_COLOR|FORCE_COLOR)$/.test(k)) delete env[k];
  }
  Object.assign(env, {
    HOME: home, USERPROFILE: home, AGENTSEAT_HOME: path.join(dir, 'data'),
    AGENTSEAT_CLAUDE_BIN: FAKE_CLAUDE, AGENTSEAT_CODEX_BIN: FAKE_CODEX, FAKE_LOG: log, NO_COLOR: '1',
  });
  const run = (bin, args, { input = '', extraEnv = {} } = {}) => {
    const r = spawnSync(process.execPath, [bin, ...args], { env: { ...env, ...extraEnv }, input, encoding: 'utf8', cwd: dir });
    return { code: r.status, out: r.stdout, err: r.stderr, all: r.stdout + r.stderr };
  };
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : []);
  const last = () => calls().at(-1);
  const clear = () => fs.rmSync(log, { force: true });
  const db = () => JSON.parse(fs.readFileSync(path.join(env.AGENTSEAT_HOME, 'accounts.json'), 'utf8'));
  return {
    dir, home, env, calls, last, clear, db,
    agentseat: (args, o) => run(AGENTSEAT, args, o),
    clauder: (args, o) => run(CLAUDER, args, o),
  };
}

const TOKEN = 'sk-ant-oat01-test-alice-secret';

test('help and version work without a terminal', () => {
  const s = sandbox();
  const none = s.agentseat([]);
  assert.strictEqual(none.code, 0);
  assert.match(none.out, /agentseat <provider> <name> \[args\]/);
  assert.match(s.agentseat(['--help']).out, /Providers: claude \(Claude Code\), codex \(Codex\)/);
  assert.strictEqual(s.agentseat(['--version']).out.trim(), require('../package.json').version);
  assert.match(s.agentseat(['codex']).out, /agentseat codex - Codex accounts/); // no menu without a terminal
  assert.match(s.agentseat(['claude', '--help']).out, /agentseat claude - Claude Code accounts/);
  assert.deepStrictEqual(s.calls(), []);
});

test('an unknown provider or account is a clear error', () => {
  const s = sandbox();
  const r = s.agentseat(['gemini']);
  assert.strictEqual(r.code, 1);
  assert.match(r.err, /^error: unknown provider or command: "gemini"/);
  const a = s.agentseat(['codex', 'nobody']);
  assert.strictEqual(a.code, 1);
  assert.match(a.err, /unknown command or Codex account: "nobody"/);
});

test('clauder commands keep working on the Claude side', () => {
  const s = sandbox();
  const add = s.clauder(['add', 'alice'], { input: TOKEN + '\n' });
  assert.strictEqual(add.code, 0, add.all);
  assert.match(add.out, /added alice\s+->\s+clauder alice/);
  assert.strictEqual(s.db().accounts.alice.token, TOKEN);
  assert.strictEqual(s.db().accounts.alice.bypass, undefined, 'new accounts start with normal permissions');

  const list = s.clauder(['list']);
  assert.strictEqual(list.code, 0);
  assert.match(list.out, /alice/);
  assert.ok(!list.all.includes(TOKEN), 'list never shows a token');

  s.clear();
  const go = s.clauder(['alice', '-c']);
  assert.strictEqual(go.code, 0, go.all);
  const call = s.calls().find(c => c.args[0] === '-c');
  assert.deepStrictEqual(call.args, ['-c']);
  assert.strictEqual(call.env.CLAUDE_CODE_OAUTH_TOKEN, TOKEN);
  assert.ok(!go.all.includes(TOKEN));

  assert.strictEqual(s.clauder(['path']).out.trim(), path.join(s.env.AGENTSEAT_HOME, 'accounts.json'));
  assert.match(s.clauder(['bypass', 'alice', 'on']).out, /skip permissions/);
  s.clear();
  s.clauder(['alice']);
  assert.deepStrictEqual(s.last().args, [CLAUDE_SKIP]);
  s.clauder(['alice', '--permission-mode', 'plan']);
  assert.deepStrictEqual(s.last().args, ['--permission-mode', 'plan'], 'an explicit permission mode wins');
  s.clauder(['alice', 'auth', 'status']);
  assert.ok(!s.last().args.includes(CLAUDE_SKIP), 'no skip flag on auth commands');

  assert.strictEqual(s.clauder(['rename', 'alice', 'alicia']).code, 0);
  assert.ok(s.db().accounts.alicia && !s.db().accounts.alice);
  const rm = s.clauder(['remove', 'alicia'], { input: 'y\n' });
  assert.strictEqual(rm.code, 0, rm.all);
  assert.match(rm.out, /deletes only its saved token/);
  assert.deepStrictEqual(s.db().accounts, {});
});

test('an existing clauder accounts.json is read as it is, from CLAUDER_HOME', () => {
  const s = sandbox();
  const legacy = path.join(s.dir, 'old-clauder');
  fs.mkdirSync(legacy);
  const before = { accounts: { mehmet: { token: TOKEN, addedAt: '2026-11-26T10:00:00.000Z', bypass: true } }, me: { bypass: true } };
  fs.writeFileSync(path.join(legacy, 'accounts.json'), JSON.stringify(before));
  const env = { AGENTSEAT_HOME: '', CLAUDER_HOME: legacy };
  s.agentseat(['claude', 'mehmet', 'hello world'], { extraEnv: env });
  assert.deepStrictEqual(s.last().args, [CLAUDE_SKIP, 'hello world'], 'saved skip choice kept');
  assert.strictEqual(s.last().env.CLAUDE_CODE_OAUTH_TOKEN, TOKEN);
  s.agentseat(['claude', 'me'], { extraEnv: env });
  assert.deepStrictEqual(s.last().args, [CLAUDE_SKIP]);
  assert.strictEqual(s.last().env.CLAUDE_CODE_OAUTH_TOKEN, undefined, 'me uses the normal login');
  const after = JSON.parse(fs.readFileSync(path.join(legacy, 'accounts.json'), 'utf8'));
  assert.strictEqual(after.accounts.mehmet.token, TOKEN);
  assert.strictEqual(after.accounts.mehmet.bypass, true);
  assert.deepStrictEqual(after.me, { bypass: true });
});

test('~/.clauder is used when it exists and ~/.agentseat does not', () => {
  const s = sandbox();
  fs.mkdirSync(path.join(s.home, '.clauder'));
  const r = s.agentseat(['claude', 'path'], { extraEnv: { AGENTSEAT_HOME: '' } });
  assert.strictEqual(r.out.trim(), path.join(s.home, '.clauder', 'accounts.json'));
  fs.mkdirSync(path.join(s.home, '.agentseat'));
  const r2 = s.agentseat(['claude', 'path'], { extraEnv: { AGENTSEAT_HOME: '' } });
  assert.strictEqual(r2.out.trim(), path.join(s.home, '.agentseat', 'accounts.json'));
});

test('codex profiles each get their own CODEX_HOME and sign in with codex login', () => {
  const s = sandbox();
  const add = s.agentseat(['codex', 'add', 'work']);
  assert.strictEqual(add.code, 0, add.all);
  s.agentseat(['codex', 'add', 'personal']);
  const logins = s.calls().filter(c => c.args[0] === 'login');
  assert.deepStrictEqual(logins.map(c => c.args), [['login'], ['login']], 'the official browser flow, no extra flags');
  const [work, personal] = logins.map(c => c.env.CODEX_HOME);
  assert.notStrictEqual(work, personal);
  assert.ok(work.startsWith(path.join(s.env.AGENTSEAT_HOME, 'codex')));

  const list = s.agentseat(['codex', 'list']);
  assert.match(list.out, /work .*✔ logged in/);
  assert.match(list.out, /me .*✘ not logged in/);
  assert.ok(!list.all.includes('SECRET-ACCESS-TOKEN'));
  assert.ok(s.calls().filter(c => c.args[0] === 'login' && c.args[1] === 'status').every(c => !c.args.includes(CODEX_SKIP)));

  s.agentseat(['codex', 'work', 'resume', '--last'], { extraEnv: { OPENAI_API_KEY: 'sk-other', CODEX_HOME: '/elsewhere' } });
  assert.deepStrictEqual(s.last().args, ['resume', '--last']);
  assert.strictEqual(s.last().env.CODEX_HOME, work);
  assert.strictEqual(s.last().env.OPENAI_API_KEY, undefined, 'outside credentials do not leak into a profile');

  s.agentseat(['codex', 'me'], { extraEnv: { CODEX_HOME: path.join(s.dir, 'mine') } });
  assert.strictEqual(s.last().env.CODEX_HOME, path.join(s.dir, 'mine'), 'me keeps the normal Codex setup');
});

test('two codex profiles run at the same time', async () => {
  const s = sandbox();
  s.agentseat(['codex', 'add', 'a1']);
  s.agentseat(['codex', 'add', 'b2']);
  s.clear();
  const start = name => new Promise(res => {
    const c = spawn(process.execPath, [AGENTSEAT, 'codex', name], { env: { ...s.env, FAKE_SLEEP: '800' }, stdio: 'ignore' });
    c.on('exit', res);
  });
  const t0 = Date.now();
  assert.deepStrictEqual(await Promise.all([start('a1'), start('b2')]), [0, 0]);
  assert.ok(Date.now() - t0 < 1500 + 1500, 'they overlap');
  const homes = s.calls().map(c => c.env.CODEX_HOME);
  assert.strictEqual(new Set(homes).size, 2);
});

test('folders from the first Codex version are picked up, and rename keeps the folder', () => {
  const s = sandbox();
  const old = path.join(s.env.AGENTSEAT_HOME, 'codex', 'profile-old');
  fs.mkdirSync(old, { recursive: true });
  fs.writeFileSync(path.join(old, 'auth.json'), '{}');
  assert.match(s.agentseat(['codex', 'list']).out, /old .*✔ logged in/);
  assert.strictEqual(s.agentseat(['codex', 'rename', 'old', 'legacy']).code, 0);
  s.agentseat(['codex', 'legacy']);
  assert.strictEqual(s.last().env.CODEX_HOME, old);
  assert.ok(!/\bold\b/.test(s.agentseat(['codex', 'list']).out.replace(/profile-old/g, '')), 'old name is gone');
});

test('codex skip permissions goes in the right place and never on login commands', () => {
  const s = sandbox();
  s.agentseat(['codex', 'add', 'work']);
  assert.strictEqual(s.db().codex.profiles.work.bypass, undefined, 'new profiles start normal');
  const on = s.agentseat(['codex', 'permissions', 'work', 'skip']);
  assert.match(on.out, /no approval prompts, no sandbox/);
  const cases = [
    [[], [CODEX_SKIP]],
    [['fix the bug'], [CODEX_SKIP, 'fix the bug']],
    [['resume', '--last'], ['resume', CODEX_SKIP, '--last']],
    [['-m', 'o3', 'resume', 'abc'], ['-m', 'o3', 'resume', CODEX_SKIP, 'abc']],
    [['exec', 'do it'], ['exec', CODEX_SKIP, 'do it']],
    [['fork', '--last'], ['fork', CODEX_SKIP, '--last']],
    [['login', 'status'], ['login', 'status']],
    [['logout'], ['logout']],
    [['mcp', 'list'], ['mcp', 'list']],
    [['-a', 'never'], ['-a', 'never']],
    [['--sandbox', 'read-only'], ['--sandbox', 'read-only']],
    [['-c', 'approval_policy="never"'], ['-c', 'approval_policy="never"']],
    [['resume', '--ask-for-approval=on-request'], ['resume', '--ask-for-approval=on-request']],
    [['--help'], ['--help']],
  ];
  for (const [given, want] of cases) {
    const r = s.agentseat(['codex', 'work', ...given]);
    assert.deepStrictEqual(s.last().args, want, `codex work ${given.join(' ')}`);
    if (want.includes(CODEX_SKIP)) assert.match(r.err, /skip permissions: no approval prompts, no sandbox/);
  }
  s.clear();
  s.agentseat(['codex', 'add', 'work'], { input: 'y\n' }); // sign in again
  assert.deepStrictEqual(s.last().args, ['login']);
  assert.strictEqual(s.agentseat(['codex', 'permissions', 'work', 'normal']).code, 0);
  s.agentseat(['codex', 'work']);
  assert.deepStrictEqual(s.last().args, []);
});

test('arguments reach the provider exactly, with spaces, quotes and Unicode', () => {
  const s = sandbox();
  const weird = ['a b', 'say "hi"', "it's", 'ünïcødé 🚀 çğış', '%PATH%', 'a&b|c', '^x', '$HOME', '', '--flag=x y'];
  s.agentseat(['claude', 'me', ...weird]);
  assert.deepStrictEqual(s.last().args, weird);
  s.agentseat(['codex', 'me', ...weird]);
  assert.deepStrictEqual(s.last().args, weird);
});

test('a provider found on PATH (npm .cmd shim on Windows) gets the arguments unchanged', () => {
  const s = sandbox();
  const bin = path.join(s.dir, 'bin');
  const pkg = path.join(bin, 'node_modules', '@openai', 'codex', 'bin');
  fs.mkdirSync(pkg, { recursive: true });
  fs.writeFileSync(path.join(pkg, 'codex.js'), `process.env.FAKE_KIND='codex';require(${JSON.stringify(path.join(__dirname, 'fixtures', 'fake-provider.js'))});`);
  if (process.platform === 'win32') {
    fs.writeFileSync(path.join(bin, 'codex.cmd'), '@ECHO off\r\nGOTO start\r\n:start\r\nSETLOCAL\r\n' +
      'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n');
  } else {
    const sh = path.join(bin, 'codex');
    fs.writeFileSync(sh, `#!/bin/sh\nexec "${process.execPath}" "${path.join(pkg, 'codex.js')}" "$@"\n`);
    fs.chmodSync(sh, 0o755);
  }
  const weird = ['a "b" c', 'ünïcødé', '%OS%', 'x&y'];
  const r = s.agentseat(['codex', 'me', ...weird], { extraEnv: { AGENTSEAT_CODEX_BIN: '', PATH: bin + path.delimiter + path.dirname(process.execPath) } });
  assert.strictEqual(r.code, 0, r.all);
  assert.deepStrictEqual(s.last().args, weird);
});

test('a missing provider is a clear error, and the exit code of the provider is kept', () => {
  const s = sandbox();
  const empty = path.join(s.dir, 'empty');
  fs.mkdirSync(empty);
  const r = s.agentseat(['codex', 'me'], { extraEnv: { AGENTSEAT_CODEX_BIN: '', PATH: empty } });
  assert.strictEqual(r.code, 1);
  assert.match(r.err, /Codex CLI \(`codex`\) not found/);
  const c = s.agentseat(['claude', 'me'], { extraEnv: { AGENTSEAT_CLAUDE_BIN: '', PATH: empty } });
  assert.match(c.err, /Claude Code CLI \(`claude`\) not found/);
  assert.strictEqual(s.agentseat(['claude', 'me'], { extraEnv: { FAKE_EXIT: '7' } }).code, 7);
  assert.strictEqual(s.agentseat(['codex', 'me'], { extraEnv: { FAKE_EXIT: '42' } }).code, 42);
});

test('a failed codex login adds nothing and keeps its exit code', () => {
  const s = sandbox();
  const r = s.agentseat(['codex', 'add', 'work'], { extraEnv: { FAKE_LOGIN_FAIL: '3' } });
  assert.strictEqual(r.code, 3);
  assert.match(r.err, /no profile was added/);
  assert.deepStrictEqual(s.db().codex.profiles, {});
  assert.deepStrictEqual(fs.readdirSync(path.join(s.env.AGENTSEAT_HOME, 'codex')), []);
});

test('removing a codex profile says what goes, and deletes only when asked', () => {
  const s = sandbox();
  s.agentseat(['codex', 'add', 'keepme']);
  s.agentseat(['codex', 'add', 'dropme']);
  const dirOf = n => path.join(s.env.AGENTSEAT_HOME, 'codex', s.db().codex.profiles[n].dir);
  const keepDir = dirOf('keepme');
  const dropDir = dirOf('dropme');

  const keep = s.agentseat(['codex', 'remove', 'keepme', '--keep-data']);
  assert.strictEqual(keep.code, 0, keep.all);
  assert.match(keep.out, /login, settings and conversation history/);
  assert.ok(fs.existsSync(path.join(keepDir, 'auth.json')), 'folder kept');

  const no = s.agentseat(['codex', 'remove', 'dropme', '--delete-data'], { input: 'n\n' });
  assert.match(no.out, /cancelled/);
  assert.ok(fs.existsSync(dropDir));

  s.clear();
  const yes = s.agentseat(['codex', 'remove', 'dropme', '--delete-data'], { input: 'y\n' });
  assert.strictEqual(yes.code, 0, yes.all);
  assert.match(yes.out, /cannot be undone/);
  assert.deepStrictEqual(s.calls().map(c => c.args), [['logout']]);
  assert.ok(!fs.existsSync(dropDir), 'folder deleted');
  assert.deepStrictEqual(Object.keys(s.db().codex.profiles), []);
  assert.strictEqual(s.agentseat(['codex', 'remove', 'me']).code, 1);
});

test('clauder codex is agentseat codex', () => {
  const s = sandbox();
  assert.strictEqual(s.clauder(['codex', 'add', 'work']).code, 0);
  assert.match(s.clauder(['codex', 'list']).out, /work/);
  s.clauder(['codex', 'work', 'resume']);
  assert.deepStrictEqual(s.last().args, ['resume']);
});

test("a codex profile's conversations are listed with the name codex gave them", () => {
  const codex = require('../lib/providers/codex');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agentseat-codex-'));
  const day = path.join(home, 'sessions', '2026', '12', '10');
  fs.mkdirSync(day, { recursive: true });
  const write = (id, lines) => fs.writeFileSync(path.join(day, `rollout-2026-12-10T09-00-00-${id}.jsonl`),
    lines.map(o => JSON.stringify(o)).join('\n') + '\n');
  const user = text => ({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } });
  write('a', [{ type: 'session_meta', payload: { id: 'a', cwd: home, source: 'cli', git: { branch: 'main' } } },
    user('<environment_context>x</environment_context>'), user('fix the build')]);
  write('b', [{ type: 'session_meta', payload: { id: 'b', cwd: home, source: 'cli' } }, user('first words')]);
  write('c', [{ type: 'session_meta', payload: { id: 'c', cwd: home, source: 'cli' } }, user('<environment_context/>')]);
  write('d', [{ type: 'session_meta', payload: { id: 'd', cwd: home, source: 'exec' } }, user('a script run')]);
  fs.writeFileSync(path.join(home, 'session_index.jsonl'), JSON.stringify({ id: 'b', thread_name: 'Old name' }) + '\n'
    + JSON.stringify({ id: 'b', thread_name: 'Renamed thread' }) + '\n');
  const list = codex._test.listConversations(home);
  assert.deepStrictEqual(list.map(c => [c.id, c.title, c.branch]).sort(),
    [['a', 'fix the build', 'main'], ['b', 'Renamed thread', null]]);
  fs.rmSync(home, { recursive: true, force: true });
});

test('keys are read in every keyboard mode a program can leave on', () => {
  const { parse } = require('../lib/keys');
  const names = text => {
    const { keys, rest } = parse(text);
    return keys.map(([str, k]) => (k.ctrl ? 'ctrl+' : '') + (k.meta ? 'alt+' : '') + (str && k.name !== 'space' ? str : k.name)).join(' ') + (rest ? ` |rest ${JSON.stringify(rest)}` : '');
  };
  // plain keys, as Node's readline reads them
  assert.strictEqual(names('\x1b[A\x1b[B\x1bOA\r\x03ab\x7f'), 'up down up return ctrl+c a b backspace');
  assert.strictEqual(names('\x1b'), ' |rest "\\u001b"'); // a lone Esc waits for the rest
  assert.strictEqual(names('\x1b\x1b[A'), 'escape up');
  // kitty keyboard protocol: Esc, Enter, Ctrl+C, an arrow with event types, a key release
  assert.strictEqual(names('\x1b[27u\x1b[13u\x1b[99;5u\x1b[1;1:1A\x1b[1;1:3A\x1b[97;1:3u'), 'escape return ctrl+c up');
  // xterm modifyOtherKeys
  assert.strictEqual(names('\x1b[27;5;99~\x1b[27;1;27~'), 'ctrl+c escape');
  // Windows Terminal win32-input-mode: down (press, release), Esc, Ctrl+C, the letter q
  assert.strictEqual(names('\x1b[40;80;0;1;0;1_\x1b[40;80;0;0;0;1_\x1b[27;1;27;1;0;1_\x1b[67;46;3;1;8;1_\x1b[81;16;113;1;0;1_'),
    'down escape ctrl+c q');
  // mouse, focus and paste markers are ignored
  assert.strictEqual(names('\x1b[<35;10;5M\x1b[I\x1b[O\x1b[200~x\x1b[201~\x1b[B'), 'x down');
  // a sequence split between two reads is kept for the next one
  assert.strictEqual(names('\x1b[1;5'), ' |rest "\\u001b[1;5"');
});
