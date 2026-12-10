'use strict';
// Turns terminal input into keypress events: process.stdin emits ('keypress', str, key) with
// key = { name, ctrl, meta, shift, sequence }, the shape Node's readline uses.
//
// It is ours instead of readline.emitKeypressEvents because a program that ran before AgentSeat
// in the same terminal (Codex is one) can leave a keyboard mode on, and then keys arrive in a
// form readline does not know: Esc, Ctrl+C and arrows looked dead. This decoder also reads
// kitty keyboard protocol keys (CSI ... u), xterm modifyOtherKeys (CSI 27;m;c ~), Windows
// Terminal's win32-input-mode (CSI Vk;Sc;Uc;Kd;Cs;Rc _), and ignores mouse, focus and paste
// markers. resetModes() asks the terminal to turn those modes off.

const fs = require('fs');
const { StringDecoder } = require('string_decoder');

const ESC_WAIT = 50; // ms to wait after a lone Esc for the rest of a sequence

// Turn off what a full-screen program may leave on: mouse reporting, focus reporting, bracketed
// paste, kitty keyboard flags (pop up to 16 levels) and modifyOtherKeys.
const RESET = '\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1005l\x1b[?1006l\x1b[?1015l\x1b[?1004l\x1b[?2004l\x1b[<16u\x1b[>4;0m';

function resetModes() {
  if (process.stdout.isTTY) process.stdout.write(RESET);
}

const NAMED = { 9: 'tab', 13: 'return', 27: 'escape', 32: 'space', 127: 'backspace', 8: 'backspace' };
const VK = {
  8: 'backspace', 9: 'tab', 13: 'return', 27: 'escape', 32: 'space', 33: 'pageup', 34: 'pagedown',
  35: 'end', 36: 'home', 37: 'left', 38: 'up', 39: 'right', 40: 'down', 46: 'delete',
};
const CSI_LETTER = { A: 'up', B: 'down', C: 'right', D: 'left', H: 'home', F: 'end', Z: 'tab' };
const CSI_TILDE = { 1: 'home', 2: 'insert', 3: 'delete', 4: 'end', 5: 'pageup', 6: 'pagedown', 7: 'home', 8: 'end' };

const key = (name, sequence, mods = {}) => ({ name, ctrl: false, meta: false, shift: false, sequence, ...mods });

// A key from a character code and xterm-style modifier value (1 + shift 1, alt 2, ctrl 4).
function fromCode(code, mod, sequence) {
  const m = Math.max(0, (mod || 1) - 1);
  const mods = { shift: !!(m & 1), meta: !!(m & 2), ctrl: !!(m & 4) };
  if (NAMED[code]) return { str: code === 32 ? ' ' : undefined, key: key(NAMED[code], sequence, mods) };
  const ch = String.fromCodePoint(code);
  if (mods.ctrl || mods.meta) return { str: undefined, key: key(ch.toLowerCase(), sequence, mods) };
  return { str: ch, key: key(/[a-z]/i.test(ch) ? ch.toLowerCase() : ch, ch, { shift: ch !== ch.toLowerCase() }) };
}

// One complete CSI sequence (params, final byte) to a key, or null to ignore it.
function fromCsi(params, final, sequence) {
  if (params.startsWith('<') || params.startsWith('?') || params.startsWith('>')) return null; // mouse, reports
  if ((final === 'I' || final === 'O') && !params) return null; // focus in/out
  const parts = params.split(';');
  const num = i => parseInt((parts[i] || '').split(':')[0], 10);
  const event = i => parseInt((parts[i] || '').split(':')[1] || '1', 10); // kitty: 1 press, 2 repeat, 3 release
  if (final === '_') { // win32-input-mode: Vk;Sc;Uc;Kd;Cs;Rc
    const [vk, , uc, kd, cs] = parts.map(n => parseInt(n || '0', 10));
    if (!kd) return null; // key up
    const ctrl = !!(cs & 0x0c), meta = !!(cs & 0x03), shift = !!(cs & 0x10);
    if (VK[vk]) return { str: vk === 32 ? ' ' : undefined, key: key(VK[vk], sequence, { ctrl, meta, shift }) };
    if (!uc) return null; // a modifier key on its own
    if (uc < 32) return { str: undefined, key: key(String.fromCharCode(uc + 96), sequence, { ctrl: true }) };
    const ch = String.fromCodePoint(uc);
    if (ctrl || meta) return { str: undefined, key: key(ch.toLowerCase(), sequence, { ctrl, meta, shift }) };
    return { str: ch, key: key(/[a-z]/i.test(ch) ? ch.toLowerCase() : ch, ch, { shift }) };
  }
  if (final === 'u') { // kitty keyboard protocol: code[:alt];mods[:event]
    if (event(1) === 3) return null;
    return fromCode(num(0), num(1), sequence);
  }
  if (final === '~') {
    if (num(0) === 200 || num(0) === 201) return null; // bracketed paste markers
    if (num(0) === 27) return fromCode(num(2), num(1), sequence); // modifyOtherKeys
    if (event(1) === 3) return null;
    const name = CSI_TILDE[num(0)];
    return name ? { str: undefined, key: key(name, sequence, { shift: final === 'Z' }) } : null;
  }
  if (CSI_LETTER[final]) {
    if (event(1) === 3) return null;
    const m = Math.max(0, (num(1) || 1) - 1);
    return { str: undefined, key: key(CSI_LETTER[final], sequence, { shift: !!(m & 1) || final === 'Z', meta: !!(m & 2), ctrl: !!(m & 4) }) };
  }
  return null;
}

// Splits text into keys. Returns { keys: [[str, key]], rest } where rest is an unfinished
// escape sequence to keep for the next chunk.
function parse(text) {
  const keys = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '\x1b') {
      const next = text[i + 1];
      if (next === undefined) return { keys, rest: text.slice(i) };
      if (next === '[') {
        const m = /^\x1b\[([0-9;:<=>?]*)([\x20-\x2f]*)([\x40-\x7e])/.exec(text.slice(i));
        if (!m) {
          // unfinished, unless it can never become one
          if (/^\x1b\[[0-9;:<=>?\x20-\x2f]*$/.test(text.slice(i))) return { keys, rest: text.slice(i) };
          keys.push([undefined, key('escape', '\x1b')]); i += 1; continue;
        }
        const k = fromCsi(m[1], m[3], m[0]);
        if (k) keys.push([k.str, k.key]);
        i += m[0].length;
        continue;
      }
      if (next === 'O') {
        const f = text[i + 2];
        if (f === undefined) return { keys, rest: text.slice(i) };
        if (CSI_LETTER[f]) keys.push([undefined, key(CSI_LETTER[f], text.slice(i, i + 3))]);
        i += 3;
        continue;
      }
      if (next === '\x1b') { keys.push([undefined, key('escape', '\x1b')]); i += 1; continue; }
      // Alt + a key
      const ch = String.fromCodePoint(text.codePointAt(i + 1));
      keys.push([undefined, key(ch.toLowerCase(), '\x1b' + ch, { meta: true })]);
      i += 1 + ch.length;
      continue;
    }
    const ch = String.fromCodePoint(text.codePointAt(i));
    i += ch.length;
    const code = ch.codePointAt(0);
    if (ch === '\r' || ch === '\n') {
      if (ch === '\n' && text[i - 2] === '\r') continue; // \r\n is one Enter
      keys.push([undefined, key('return', ch)]);
    } else if (ch === '\x7f' || ch === '\b') keys.push([undefined, key('backspace', ch)]);
    else if (ch === '\t') keys.push([undefined, key('tab', ch)]);
    else if (code < 32) keys.push([undefined, key(String.fromCharCode(code + 96), ch, { ctrl: true })]);
    else if (ch === ' ') keys.push([' ', key('space', ' ')]);
    else keys.push([ch, key(/[a-z]/i.test(ch) ? ch.toLowerCase() : ch, ch, { shift: ch !== ch.toLowerCase() })]);
  }
  return { keys, rest: '' };
}

let installed = false;
// Makes process.stdin emit 'keypress' events (once per process).
function install() {
  if (installed) return;
  installed = true;
  const stdin = process.stdin;
  const decoder = new StringDecoder('utf8');
  let pending = '';
  let timer = null;
  const emit = list => list.forEach(([str, k]) => stdin.emit('keypress', str, k));
  // AGENTSEAT_DEBUG_KEYS=<file>: write what the terminal sends to that file, to see why a key
  // is not understood. Typed text lands there too, so don't use it while typing a token.
  const log = process.env.AGENTSEAT_DEBUG_KEYS;
  stdin.on('data', chunk => {
    clearTimeout(timer);
    const text = typeof chunk === 'string' ? chunk : decoder.write(chunk);
    if (log) try { fs.appendFileSync(log, JSON.stringify(text) + '\n'); } catch {}
    const { keys, rest } = parse(pending + text);
    pending = rest;
    emit(keys);
    // A lone Esc, or a sequence cut short: after a moment, read what we have as it stands.
    if (pending) {
      timer = setTimeout(() => {
        const text = pending;
        pending = '';
        if (text === '\x1b') emit([[undefined, key('escape', '\x1b')]]);
        else emit(parse(text + '\x00').keys.filter(([, k]) => k.sequence !== '\x00'));
      }, ESC_WAIT);
    }
  });
}

module.exports = { install, parse, resetModes, RESET };
