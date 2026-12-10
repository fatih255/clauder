#!/usr/bin/env node
// Stand-in for `codex` in the demo recordings. See docs/demo/setup.sh.
const fs = require('fs');
const os = require('os');
const path = require('path');
const args = process.argv.slice(2);
const home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
const auth = path.join(home, 'auth.json');

if (args[0] === 'login' && args[1] === 'status') {
  if (fs.existsSync(auth)) { console.log('Logged in using ChatGPT'); process.exit(0); }
  console.error('Not logged in'); process.exit(1);
} else if (args[0] === 'login') {
  console.log('Starting local login server on http://localhost:1455.');
  console.log('If your browser did not open, navigate to this URL to authenticate: https://auth.openai.com/…');
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(auth, '{}');
  console.log('\x1b[32mSuccessfully logged in\x1b[0m');
} else if (args[0] === 'logout') {
  fs.rmSync(auth, { force: true });
  console.log('Successfully logged out');
} else {
  console.log('');
  console.log(' \x1b[1m>_ OpenAI Codex\x1b[0m \x1b[2m(stand-in for this demo)\x1b[0m');
  console.log('   CODEX_HOME:   ' + home.replace(os.homedir(), '~'));
  console.log('   started with: ' + (args.length ? args.join(' ') : '(no arguments)'));
  console.log('');
}
