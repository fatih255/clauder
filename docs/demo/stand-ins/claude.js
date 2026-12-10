#!/usr/bin/env node
// Stand-in for `claude` in the demo recordings. See docs/demo/setup.sh.
const fs = require('fs');
const args = process.argv.slice(2);
const token = process.env.CLAUDE_CODE_OAUTH_TOKEN;
const BG = '/tmp/demo-bg.json';
const bg = () => { try { return JSON.parse(fs.readFileSync(BG, 'utf8')); } catch { return []; } };

if (args[0] === 'auth' && args[1] === 'status') {
  console.log(JSON.stringify(token ? { loggedIn: true, authMethod: 'oauth_token' }
    : { loggedIn: true, authMethod: 'claude.ai', email: 'you@example.com', orgName: 'Acme Inc', subscriptionType: 'team' }));
} else if (args[0] === 'agents') {
  console.log(JSON.stringify(bg()));
} else if (args[0] === 'stop') {
  fs.writeFileSync(BG, JSON.stringify(bg().filter(s => s.id !== args[1])));
} else {
  const who = token ? token.replace('sk-ant-oat01-demo-', '') + "'s token" : 'your own login';
  const o = s => `\x1b[38;2;217;119;87m${s}\x1b[0m`;
  console.log('');
  console.log(o(' ✻ ') + '\x1b[1mClaude Code\x1b[0m \x1b[2m(stand-in for this demo)\x1b[0m');
  console.log('   signed in with: ' + who);
  console.log('   started with:   ' + (args.length ? args.join(' ') : '(no arguments)'));
  console.log('   in folder:      ' + process.cwd().replace(require('os').homedir(), '~'));
  console.log('');
}
