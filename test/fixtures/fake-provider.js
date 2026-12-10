#!/usr/bin/env node
// Stands in for `claude` or `codex` in tests. Appends what it was started with to $FAKE_LOG
// and answers the few status commands AgentSeat asks.
'use strict';
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const kind = process.env.FAKE_KIND;
const pick = ['CLAUDE_CODE_OAUTH_TOKEN', 'CODEX_HOME', 'OPENAI_API_KEY', 'CODEX_API_KEY'];
const env = Object.fromEntries(pick.filter(k => k in process.env).map(k => [k, process.env[k]]));
if (process.env.FAKE_LOG) {
  fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ kind, args, env, cwd: process.cwd(), t: Date.now() }) + '\n');
}
const wait = ms => { const end = Date.now() + ms; while (Date.now() < end); };
if (process.env.FAKE_SLEEP) wait(+process.env.FAKE_SLEEP);

const home = process.env.CODEX_HOME;
const auth = home && path.join(home, 'auth.json');
const is = (...a) => a.every((x, i) => args[i] === x);

if (kind === 'claude') {
  if (is('auth', 'status')) {
    const token = process.env.CLAUDE_CODE_OAUTH_TOKEN;
    console.log(JSON.stringify(token ? { loggedIn: true, authMethod: 'oauth_token' }
      : { loggedIn: !!process.env.FAKE_OWN_LOGIN, email: 'own@example.com' }));
    process.exit(0);
  }
  if (is('agents', '--json')) { console.log('[]'); process.exit(0); }
} else {
  if (is('login', 'status')) {
    if (auth && fs.existsSync(auth)) { console.log('Logged in using ChatGPT'); process.exit(0); }
    console.error('Not logged in'); process.exit(1);
  }
  if (is('login') && !process.env.FAKE_LOGIN_FAIL) {
    fs.writeFileSync(auth, JSON.stringify({ tokens: { access_token: 'SECRET-ACCESS-TOKEN' } }));
    process.exit(0);
  }
  if (is('login')) process.exit(+process.env.FAKE_LOGIN_FAIL);
  if (is('logout')) { if (auth) fs.rmSync(auth, { force: true }); console.log('Successfully logged out'); process.exit(0); }
}
process.exit(+(process.env.FAKE_EXIT || 0));
