'use strict';
// Finding and running a provider's CLI without a shell, so arguments with spaces, quotes or
// Unicode reach it exactly as given, on Windows and macOS alike.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { die, leaveRawMode } = require('./ui');

// npm's .cmd shim names the real entry point: "%dp0%\node_modules\...\cli.js" %*
function shimTarget(cmdFile) {
  try {
    const m = fs.readFileSync(cmdFile, 'utf8').match(/"%~?dp0%?\\([^"%]+?\.(?:js|cjs|mjs|exe))"/i);
    if (!m) return null;
    const target = path.join(path.dirname(cmdFile), m[1]);
    return fs.existsSync(target) ? target : null;
  } catch { return null; }
}

const isScript = file => /\.(c|m)?js$/i.test(file);

// [file, ...leading args] to run `name`, or null when it is not installed.
// `envVar` (e.g. AGENTSEAT_CODEX_BIN) points at another executable or a .js file: tests use it
// for fake providers, and it helps with unusual installs.
function resolveCommand(name, envVar) {
  const override = envVar && process.env[envVar];
  if (override) return isScript(override) ? [process.execPath, override] : [override];
  if (process.platform !== 'win32') return [name]; // spawn looks it up on PATH
  for (const entry of (process.env.PATH || '').split(path.delimiter)) {
    const dir = entry.replace(/^"(.*)"$/, '$1');
    if (!dir) continue;
    const exe = path.join(dir, name + '.exe');
    if (fs.existsSync(exe)) return [exe];
    // An npm install puts a .cmd shim on PATH. Run what it points at directly, because a .cmd
    // only runs through cmd.exe, which would re-read quotes, %, ^ and & in the arguments.
    const cmd = path.join(dir, name + '.cmd');
    if (fs.existsSync(cmd)) {
      const target = shimTarget(cmd);
      if (target) return isScript(target) ? [process.execPath, target] : [target];
    }
  }
  return null;
}

class Runner {
  constructor({ name, title, envVar, install }) {
    Object.assign(this, { name, title, envVar, install });
  }

  notFound() {
    die(`${this.title} CLI (\`${this.name}\`) not found. ${this.install}\n` +
      `Check that \`${this.name} --version\` works in this terminal.`);
  }

  command() {
    return resolveCommand(this.name, this.envVar) || this.notFound();
  }

  // Run and collect the output. Returns null when the CLI is missing (callers show that).
  capture(args, { env, cwd } = {}) {
    const cmd = resolveCommand(this.name, this.envVar);
    if (!cmd) return null;
    const [file, ...pre] = cmd;
    const r = spawnSync(file, [...pre, ...args], { env, cwd, encoding: 'utf8', windowsHide: true });
    if (r.error && r.error.code === 'ENOENT') return null;
    return r;
  }

  // Run in this terminal and wait. Resolves to the exit code (128 + n for a signal).
  run(args, { env, cwd } = {}) {
    const [file, ...pre] = this.command();
    return new Promise(resolve => {
      const ignore = () => {}; // Ctrl+C belongs to the child while it runs
      process.on('SIGINT', ignore);
      leaveRawMode(); // the program reads the terminal itself
      const child = spawn(file, [...pre, ...args], { stdio: 'inherit', env, cwd });
      child.on('error', e => {
        process.removeListener('SIGINT', ignore);
        if (e.code === 'ENOENT') this.notFound();
        die(`could not start ${this.name}: ${e.message}`);
      });
      child.on('exit', (code, signal) => {
        process.removeListener('SIGINT', ignore);
        require('./keys').resetModes(); // what the program may have left on (mouse, focus, keyboard modes)
        resolve(code ?? 128 + (os.constants.signals[signal] || 1));
      });
    });
  }

  // Run in this terminal and leave with its exit code.
  async exec(args, opts) {
    process.exit(await this.run(args, opts));
  }
}

module.exports = { Runner, resolveCommand, shimTarget };
