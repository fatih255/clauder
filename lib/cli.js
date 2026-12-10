'use strict';
// The command line and menus every provider shares. A provider (lib/providers/*.js) brings its
// own login, launch and conversation handling; adding one means adding it to PROVIDERS.

const ui = require('./ui');
const perms = require('./permissions');
const { load, save } = require('./store');
const { resolveCommand } = require('./exec');

const { brand, bold, dim, yellow } = ui;
const PROVIDERS = [require('./providers/claude'), require('./providers/codex')];
const VERSION = require('../package.json').version;

const findProvider = id => PROVIDERS.find(p => p.id === id || p.aliases.includes(id));

const ADD = Symbol('add');
const PERMS = Symbol('permissions');
const RENAME = Symbol('rename');
const REMOVE = Symbol('remove');
const SIGN_IN = Symbol('sign in');
const SIGN_OUT = Symbol('sign out');

// ---------- menus ----------

// Runs fn; a UserError is shown and the menu carries on.
async function guarded(fn) {
  try { return await fn(); } catch (e) {
    if (!(e instanceof ui.UserError)) throw e;
    ui.showError(e.message);
    return undefined;
  }
}

const accountItem = (p, db, name) => ({
  label: name,
  hint: p.hint(db, name),
  tag: perms.getSkip(p, db, name) ? perms.skipTag(p) : '',
  value: name,
});

async function chooseProvider() {
  ui.banner();
  for (;;) {
    const db = load();
    const items = PROVIDERS.map(p => {
      const n = p.names(db).length - 1;
      const missing = process.platform === 'win32' && !resolveCommand(p.runner.name, p.runner.envVar);
      return {
        label: p.title,
        hint: `your login + ${n} ${n === 1 ? 'account' : 'accounts'}` + (missing ? ` · ${p.runner.name} not found` : ''),
        value: p,
      };
    });
    const p = await ui.menu({ title: 'Which assistant?', items, footer: '↑/↓ move · enter select · esc quit' });
    if (!p) return;
    if ((await accountMenu(p, { canGoBack: true })) !== 'back') return;
  }
}

// Resolves to 'back' when esc was pressed (and going back makes sense).
async function accountMenu(p, { canGoBack }) {
  let initial = 0;
  for (;;) {
    const db = load();
    const names = p.names(db);
    const items = [...names.map(n => accountItem(p, db, n)), { label: '+ Add an account', hint: '', value: ADD }];
    const choice = await ui.menu({
      title: `${p.title} · which account?`,
      items, initial,
      footer: `↑/↓ move · enter open · a add account · b skip permissions on/off · esc ${canGoBack ? 'back' : 'quit'}`,
      keys: {
        a: () => ADD,
        b: item => {
          if (item.value === ADD) return undefined;
          const fresh = load();
          perms.setSkip(p, fresh, item.value, !perms.getSkip(p, fresh, item.value));
          save(fresh);
          Object.assign(item, accountItem(p, fresh, item.value));
          return undefined;
        },
      },
    });
    if (choice === null) return canGoBack ? 'back' : undefined;
    if (choice === ADD) { await guarded(() => p.add(ctx)); initial = 0; continue; }
    initial = Math.max(0, names.indexOf(choice));
    await accountScreen(p, choice);
  }
}

// One account: the provider's own actions, then the settings every provider has.
async function accountScreen(p, name) {
  let initial = 0;
  for (;;) {
    const db = load();
    if (!p.exists(db, name)) return;
    const skip = perms.getSkip(p, db, name);
    const actions = p.actions(ctx, name);
    const signedIn = p.signedIn ? p.signedIn(name) : null;
    const items = [
      ...actions.map(a => ({ label: a.label, hint: a.hint, value: a })),
      {
        label: 'Permissions', value: PERMS,
        hint: skip ? `Skip permissions · ${p.skip.short}` : 'Normal',
        tag: skip ? yellow('⚠') : '',
      },
      ...(name === p.OWN ? [] : [
        { label: 'Rename', hint: '', value: RENAME },
        { label: 'Remove', hint: '', value: REMOVE },
      ]),
      ...(signedIn === null ? [] : [signedIn
        ? { label: 'Sign out', hint: 'conversations stay', value: SIGN_OUT }
        : { label: 'Sign in', hint: 'opens the browser', value: SIGN_IN }]),
    ];
    const intro = [dim(p.hint(db, name) + (signedIn === false ? ' · not signed in' : ''))];
    if (skip) intro.push(yellow(`⚠ skip permissions`) + dim(`  ${p.skip.flag}`), yellow(`  ${p.skip.what}`));
    const choice = await ui.menu({ title: `${p.title} · ${name}`, intro, items, initial });
    if (choice === null) return;
    initial = items.findIndex(i => i.value === choice);
    if (choice === PERMS) await choosePermissions(p, name);
    else if (choice === SIGN_OUT) {
      if (await guarded(() => p.signOut(ctx, name))) return; // back to the account list
    } else if (choice === SIGN_IN) await guarded(() => p.signIn(ctx, name));
    else if (choice === RENAME) {
      const to = await ui.ask(`New name for ${name}: `);
      if (to) {
        await guarded(() => p.rename(ctx, name, to));
        const now = load();
        if (p.exists(now, to) && !p.exists(now, name)) name = to;
      }
    } else if (choice === REMOVE) {
      if (await guarded(() => p.remove(ctx, name))) return;
    } else await guarded(() => choice.run());
  }
}

async function choosePermissions(p, name) {
  const db = load();
  const on = perms.getSkip(p, db, name);
  const mode = await ui.menu({
    title: `Permissions for ${name} (${p.title})`,
    intro: [
      dim('Applies to every session this account starts, until you change it.'), '',
      dim('Normal:           ') + p.skip.normal,
      dim('Skip permissions: ') + yellow(p.skip.what),
      dim('                  ') + dim(`starts ${p.runner.name} with ${p.skip.flag}`),
    ],
    items: [
      { label: 'Normal', hint: '', value: 'normal' },
      { label: 'Skip permissions', hint: p.skip.short, tag: yellow('⚠'), value: 'skip' },
    ],
    initial: on ? 1 : 0,
  });
  if (!mode) return;
  const fresh = load();
  perms.setSkip(p, fresh, name, mode === 'skip');
  save(fresh);
}

// ---------- commands ----------

async function cmdPermissions(p, name, value) {
  if (!name) {
    if (!ui.isTTY()) ui.fail(`usage: ${ctx.prefix(p)} permissions <name> [normal|skip]`);
    const db = load();
    const names = p.names(db);
    const checked = await ui.checklist({
      title: `${p.title} · skip permissions`,
      intro: [dim(`Checked accounts start ${p.runner.name} with ${p.skip.flag}: ${p.skip.short}.`)],
      items: names.map(n => ({ label: n, hint: p.hint(db, n), value: n })),
      checked: names.filter(n => perms.getSkip(p, db, n)),
    });
    if (checked === null) return console.log(dim('cancelled, nothing changed.'));
    const fresh = load();
    names.forEach(n => perms.setSkip(p, fresh, n, checked.has(n)));
    save(fresh);
    const on = names.filter(n => checked.has(n));
    return console.log('skip permissions: ' + (on.length ? yellow(on.join(', ')) : dim('none')));
  }
  const db = load();
  if (!p.exists(db, name)) ui.fail(`no ${p.title} account named "${name}". See: ${ctx.prefix(p)} list`);
  const words = { on: true, skip: true, off: false, normal: false };
  if (value !== undefined && !(value in words)) ui.fail('use normal or skip (on and off work too).');
  const on = value !== undefined ? words[value] : !perms.getSkip(p, db, name);
  perms.setSkip(p, db, name, on);
  save(db);
  console.log(`${name}: ` + (on
    ? yellow('skip permissions') + dim(`  (${p.runner.name} starts with ${p.skip.flag}: ${p.skip.short})`)
    : 'normal permissions'));
}

function help() {
  console.log(`agentseat ${VERSION} - start Claude Code or Codex as one of your accounts

Usage:
  agentseat                                  choose Claude Code or Codex, then an account
  agentseat <provider>                       choose an account of that provider
  agentseat <provider> <name> [args]         start it as <name>; [args] go to it unchanged
  agentseat <provider> me [args]             start it with your normal login
  agentseat <provider> add [name]            add an account
  agentseat <provider> list                  accounts and their login status
  agentseat <provider> permissions [<name> [normal|skip]]
  agentseat <provider> rename <old> <new>
  agentseat <provider> remove <name>
  agentseat <provider> help                  what is special about that provider
  agentseat --version

Providers: ${PROVIDERS.map(p => `${p.id} (${p.title})`).join(', ')}

Examples:
  agentseat claude add alice
  agentseat claude alice -c
  agentseat codex add work
  agentseat codex work resume --last`);
}

function providerHelp(p) {
  const pre = ctx.prefix(p);
  const w = pre.length + 26;
  const line = (cmd, text) => (cmd.length + 2 > w ? `  ${cmd}\n${' '.repeat(w + 2)}${text}` : `  ${cmd.padEnd(w)}${text}`);
  console.log([
    `${pre} - ${p.title} accounts`, '',
    line(pre, 'choose an account, then what to do'),
    line(`${pre} <name> [args]`, `start ${p.runner.name} as <name>; [args] go to ${p.runner.name} unchanged`),
    line(`${pre} me [args]`, `start ${p.runner.name} with your normal login`),
    line(`${pre} add [name]`, 'add an account'),
    line(`${pre} list`, 'accounts and their login status'),
    line(`${pre} permissions`, 'check which accounts skip permissions'),
    line(`${pre} permissions <name> [normal|skip]`, 'set it for one account (flips it without a value)'),
    line(`${pre} rename <old> <new>`, 'rename an account'),
    line(`${pre} remove <name>`, 'remove an account'),
    '',
    ...p.help(pre).map(l => (l ? '  ' + l : l)),
  ].join('\n'));
}

async function providerCommand(p, args) {
  const [cmd, ...rest] = args;
  switch (cmd) {
    case undefined:
      if (!ui.isTTY()) return providerHelp(p);
      ui.banner(p.title);
      return accountMenu(p, { canGoBack: false });
    case 'help': case '-h': case '--help': return providerHelp(p);
    case '-v': case '-V': case '--version': return console.log(VERSION);
    case 'add': return p.add(ctx, rest[0], rest.slice(1));
    case 'list': case 'ls': return p.list(ctx);
    case 'remove': case 'rm': return p.remove(ctx, rest[0], rest.slice(1));
    case 'rename': case 'mv': return p.rename(ctx, rest[0], rest[1]);
    case 'permissions': case 'bypass': return cmdPermissions(p, rest[0], rest[1]);
  }
  if (Object.prototype.hasOwnProperty.call(p.commands, cmd)) return p.commands[cmd](ctx, rest);
  if (p.exists(load(), cmd)) return p.launch(ctx, cmd, rest);
  ui.fail(`unknown command or ${p.title} account: "${cmd}". See: ${ctx.prefix(p)} help`);
}

// How messages spell a command: `agentseat claude` here, `clauder` when started as clauder.
const ctx = { legacy: false, prefix: p => `agentseat ${p.id}` };

async function run(argv, { legacy = false } = {}) {
  if (legacy) {
    ctx.legacy = true;
    ctx.prefix = p => (p.id === 'claude' ? 'clauder' : `clauder ${p.id}`);
  }
  try {
    if (legacy) {
      // clauder [args] is `agentseat claude [args]`; clauder codex [args] is `agentseat codex [args]`
      return argv[0] === 'codex' ? await providerCommand(findProvider('codex'), argv.slice(1))
        : await providerCommand(findProvider('claude'), argv);
    }
    const [first, ...rest] = argv;
    switch (first) {
      case undefined: return ui.isTTY() ? await chooseProvider() : help();
      case 'help': case '-h': case '--help': return help();
      case '-v': case '-V': case '--version': case 'version': return console.log(VERSION);
    }
    const p = findProvider(first);
    if (!p) ui.fail(`unknown provider or command: "${first}". Use one of: ${PROVIDERS.map(x => x.id).join(', ')}. See: agentseat --help`);
    return await providerCommand(p, rest);
  } catch (e) {
    if (!(e instanceof ui.UserError)) throw e;
    ui.showError(e.message);
    process.exit(e.exitCode || 1);
  }
}

module.exports = { run, PROVIDERS };
