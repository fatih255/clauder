'use strict';
// Terminal look and input: colors, tables, prompts and the arrow-key menus every provider shares.

const readline = require('readline');

// Colors on a real terminal (or with FORCE_COLOR), never when NO_COLOR is set.
const COLOR = (process.stdout.isTTY || !!process.env.FORCE_COLOR) && !process.env.NO_COLOR;
const paint = code => s => (COLOR ? `\x1b[${code}m${s}\x1b[0m` : s);
const brand = paint('38;2;217;119;87'); // orange #D97757
const shade = paint('38;2;140;74;51'); // darker orange for the letter shadows
const green = paint('32');
const red = paint('31');
const yellow = paint('33');
const bold = paint('1');
const dim = paint('2');
const heading = paint('1;38;2;128;128;128');

const isTTY = () => !!(process.stdin.isTTY && process.stdout.isTTY);

// Every error goes out the same way. die() ends the process with code 1; fail() throws a
// UserError, which a menu shows and carries on from, and the command line reports like die().
class UserError extends Error {}
const showError = msg => console.error(red('error: ') + msg);
function die(msg) {
  showError(msg);
  process.exit(1);
}
function fail(msg) { throw new UserError(msg); }

// "AGENTSEAT" in block letters with box-drawing shadows. Every row of a letter has the same width.
const L = {
  A: [' █████╗ ', '██╔══██╗', '███████║', '██╔══██║', '██║  ██║', '╚═╝  ╚═╝'],
  G: [' ██████╗ ', '██╔════╝ ', '██║  ███╗', '██║   ██║', '╚██████╔╝', ' ╚═════╝ '],
  E: ['███████╗', '██╔════╝', '█████╗  ', '██╔══╝  ', '███████╗', '╚══════╝'],
  N: ['███╗   ██╗', '████╗  ██║', '██╔██╗ ██║', '██║╚██╗██║', '██║ ╚████║', '╚═╝  ╚═══╝'],
  T: ['████████╗', '╚══██╔══╝', '   ██║   ', '   ██║   ', '   ██║   ', '   ╚═╝   '],
  S: ['███████╗', '██╔════╝', '███████╗', '╚════██║', '███████║', '╚══════╝'],
};
const LOGO = [...'AGENTSEAT'].map(c => L[c]);

function banner(sub) {
  const { version } = require('../package.json');
  const rows = LOGO[0].map((_, r) => LOGO.map(letter => letter[r]).join(''));
  console.log();
  if ((process.stdout.columns || 80) < rows[0].length + 2) {
    console.log('  ' + brand('✻ ') + bold(brand('agentseat'))); // narrow terminal
  } else {
    for (const row of rows) {
      console.log('  ' + row.replace(/█+/g, m => brand(m)).replace(/[╗║╚═╔╝]+/g, m => shade(m)));
    }
  }
  console.log('\n  ' + dim(`v${version}  •  ${sub || 'one terminal, many accounts: Claude Code and Codex'}`) + '\n');
}

// A cell is a plain string, or { t: plain text, s: styled text } when colored.
function table(head, rows) {
  const txt = x => (typeof x === 'string' ? x : x.t);
  const fmt = x => (typeof x === 'string' ? x : x.s);
  const w = head.map((h, i) => Math.max(visWidth(h), ...rows.map(r => visWidth(txt(r[i])))));
  const rule = (l, m, r) => brand(l + w.map(n => '─'.repeat(n + 2)).join(m) + r);
  const bar = brand('│');
  const row = cells => bar + cells.map((x, i) => ' ' + fmt(x) + ' '.repeat(w[i] - visWidth(txt(x)) + 1)).join(bar) + bar;
  console.log(rule('╭', '┬', '╮'));
  console.log(row(head.map(h => ({ t: h, s: bold(h) }))));
  console.log(rule('├', '┼', '┤'));
  rows.forEach(r => console.log(row(r)));
  console.log(rule('╰', '┴', '╯'));
}

// Columns a character takes: 2 for East Asian wide characters and emoji, and for ⚠, which
// Windows Terminal draws two columns wide; 1 for everything else.
function charWidth(ch) {
  const c = ch.codePointAt(0);
  if (c === 0x26a0) return 2;
  return (c >= 0x1100 && c <= 0x115f) || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3)
    || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe30 && c <= 0xfe4f) || (c >= 0xff00 && c <= 0xff60)
    || (c >= 0xffe0 && c <= 0xffe6) || (c >= 0x1f300 && c <= 0x1faff) ? 2 : 1;
}

// Visible columns of a line with color codes.
const visWidth = line => [...String(line).replace(/\x1b\[[0-9;]*m/g, '')].reduce((n, ch) => n + charWidth(ch), 0);

// Cut a line with color codes to at most `max` visible columns.
function fitWidth(line, max) {
  let width = 0, out = '', cut = false;
  for (const part of line.split(/(\x1b\[[0-9;]*m)/)) {
    if (part.startsWith('\x1b[')) { out += part; continue; }
    for (const ch of part) {
      const w = charWidth(ch);
      if (width + w > max) { cut = true; break; }
      width += w; out += ch;
    }
    if (cut) break;
  }
  return cut && COLOR ? out + '\x1b[0m' : out;
}

// Keys come through readline's keypress events. Node holds a lone Esc for 500 ms to see whether
// an escape sequence follows; an arrow pressed in that time was read as Esc+arrow and lost. A
// terminal sends a whole sequence at once, so 50 ms is plenty.
function initKeys() {
  if (process.stdin.isTTY) readline.emitKeypressEvents(process.stdin, { escapeCodeTimeout: 50 });
}

// Raw keypresses on, for a screen that reads keys.
function listenKeys() {
  initKeys();
  process.stdin.setRawMode(true);
  process.stdin.resume();
}

function ask(question) {
  initKeys();
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(res => {
    let answered = false;
    rl.question(question, a => { answered = true; rl.close(); res(a.trim()); });
    rl.on('close', () => { if (!answered) res(''); }); // end of piped input
  });
}

// Read input without echoing it.
function askHidden(question) {
  return new Promise(resolve => {
    const stdin = process.stdin;
    process.stdout.write(question);
    if (!stdin.isTTY) {
      let buf = '';
      stdin.setEncoding('utf8');
      stdin.on('data', d => (buf += d));
      stdin.on('end', () => { process.stdout.write('\n'); resolve(buf.trim()); });
      stdin.resume();
      return;
    }
    let value = '';
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const onData = chunk => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          stdin.setRawMode(false); stdin.pause(); stdin.removeListener('data', onData);
          process.stdout.write('\n');
          return resolve(value.trim());
        } else if (ch === '\u0003') { // Ctrl+C
          stdin.setRawMode(false); process.stdout.write('\n'); process.exit(130);
        } else if (ch === '\u007f' || ch === '\b') {
          if (value.length) { value = value.slice(0, -1); process.stdout.write('\b \b'); }
        } else if (ch >= ' ') {
          value += ch; process.stdout.write('*');
        }
      }
    };
    stdin.on('data', onData);
  });
}

// Yes/no on one key: Enter or y = yes, Esc, n or Ctrl+C = no. Without a terminal, a y/n line.
async function confirm(question) {
  if (!isTTY()) return /^y/i.test(await ask(question + ' (y/n): '));
  return new Promise(resolve => {
    process.stderr.write(question + dim('  enter yes · esc cancel '));
    listenKeys();
    const onKey = (str, key = {}) => {
      const yes = key.name === 'return' || key.name === 'enter' || key.name === 'y';
      const no = key.name === 'escape' || key.name === 'n' || (key.ctrl && key.name === 'c');
      if (!yes && !no) return;
      process.stdin.removeListener('keypress', onKey);
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stderr.write('\n');
      resolve(yes);
    };
    process.stdin.on('keypress', onKey);
  });
}

let cursorHook = false;
function hideCursor() {
  if (!cursorHook) { process.on('exit', () => process.stdout.write('\x1b[?25h')); cursorHook = true; }
  process.stdout.write('\x1b[?25l');
}

// Redraws render(state) in place and feeds keys to onKey(str, key, state) until it calls
// state.done(value). state.sel is the highlighted row; arrows, j/k, home/end and 1-9 move it.
// Esc and q resolve to null; Ctrl+C too.
function interactive(count, render, onKey, { initial = 0 } = {}) {
  return new Promise(resolve => {
    const out = process.stdout;
    const state = { sel: Math.min(initial, Math.max(0, count - 1)) };
    let drawn = 0;

    const draw = () => {
      if (drawn) out.write(`\x1b[${drawn}A\x1b[J`); // back to the top of the screen, clear below
      // A line wider than the terminal would wrap and the next redraw would not go up far enough.
      const lines = render(state).map(l => fitWidth(l, (out.columns || 80) - 1));
      out.write(lines.join('\n') + '\n');
      drawn = lines.length;
    };
    state.redraw = draw;
    state.done = value => {
      if (drawn) out.write(`\x1b[${drawn}A\x1b[J`);
      process.stdin.removeListener('keypress', handler);
      out.removeListener('resize', draw);
      process.stdin.setRawMode(false);
      process.stdin.pause();
      out.write('\x1b[?25h');
      resolve(value);
    };
    const handler = (str, key = {}) => {
      if (key.ctrl && key.name === 'c') { state.done(null); process.exit(130); }
      switch (key.name) {
        case 'up': case 'k': state.sel = (state.sel - 1 + count) % count; return draw();
        case 'down': case 'j': state.sel = (state.sel + 1) % count; return draw();
        case 'home': state.sel = 0; return draw();
        case 'end': state.sel = count - 1; return draw();
        case 'escape': case 'q': return state.done(null);
      }
      if (/^[1-9]$/.test(str || '') && +str <= count) { state.sel = +str - 1; return draw(); }
      onKey(str, key, state);
    };

    listenKeys();
    hideCursor();
    process.stdin.on('keypress', handler);
    out.on('resize', draw);
    draw();
  });
}

// The one list menu every screen uses.
// items: [{ label, hint, tag, value }]. keys: { <key name>: (item, state) => value | undefined }
// where a value other than undefined closes the menu with it. Enter picks the item's value.
function menu({ title, intro = [], items, footer, keys = {}, initial = 0 }) {
  let top = 0;
  const render = ({ sel }) => {
    const labelW = Math.max(...items.map(i => visWidth(i.label)));
    const head = [bold(title), ...intro, ''];
    const foot = ['', dim(footer || '↑/↓ move · enter select · esc back')];
    // A screen taller than the terminal can't be redrawn in place, so show a window of the list.
    const room = Math.max(3, (process.stdout.rows || 24) - head.length - foot.length - 1);
    const fit = items.length > room ? room - 2 : items.length;
    if (sel < top) top = sel;
    if (sel >= top + fit) top = sel - fit + 1;
    top = Math.max(0, Math.min(top, items.length - fit));
    const rows = items.slice(top, top + fit).map((it, j) => {
      const k = top + j;
      const num = items.length > 1 ? `${k + 1}. ` : '';
      const label = num + it.label + ' '.repeat(labelW - visWidth(it.label));
      const rest = (it.hint ? '  ' + dim(it.hint) : '') + (it.tag ? '  ' + it.tag : '');
      return (k === sel ? brand('❯ ') + bold(brand(label)) : '  ' + label) + rest;
    });
    if (fit < items.length) {
      rows.unshift(dim(top > 0 ? `  ↑ ${top} more` : ''));
      rows.push(dim(top + fit < items.length ? `  ↓ ${items.length - top - fit} more` : ''));
    }
    return [...head, ...rows, ...foot];
  };
  return interactive(items.length, render, (str, key, s) => {
    if (key.name === 'return' || key.name === 'enter') return s.done(items[s.sel].value);
    const fn = keys[key.name];
    if (!fn) return;
    const v = fn(items[s.sel], s);
    if (v !== undefined) s.done(v);
    else s.redraw();
  }, { initial });
}

// Checkbox list. Resolves to the set of checked values, or null if cancelled.
function checklist({ title, intro = [], items, checked }) {
  const set = new Set(checked);
  const labelW = Math.max(...items.map(i => visWidth(i.label)));
  const render = ({ sel }) => [
    bold(title), ...intro, '',
    ...items.map((it, k) => {
      const box = set.has(it.value) ? yellow('[✔]') : dim('[ ]');
      const label = it.label + ' '.repeat(labelW - visWidth(it.label));
      const hint = it.hint ? '  ' + dim(it.hint) : '';
      return (k === sel ? brand('❯ ') + box + ' ' + bold(brand(label)) : '  ' + box + ' ' + label) + hint;
    }),
    '', dim('↑/↓ move · space check/uncheck · enter save · esc cancel'),
  ];
  return interactive(items.length, render, (str, key, s) => {
    if (key.name === 'space') {
      const v = items[s.sel].value;
      if (set.has(v)) set.delete(v); else set.add(v);
      return s.redraw();
    }
    if (key.name === 'return' || key.name === 'enter') return s.done(set);
  });
}

module.exports = {
  COLOR, brand, shade, green, red, yellow, bold, dim, heading,
  isTTY, die, fail, showError, UserError, banner, table, visWidth, fitWidth, charWidth,
  ask, askHidden, confirm, interactive, menu, checklist, hideCursor, listenKeys,
};
