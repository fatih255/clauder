'use strict';
// The conversation list both providers open after you pick an account: "New conversation" first,
// then this folder's conversations, then other folders', with a search box. It looks like
// Claude Code's own resume screen.
//
// A provider hands it items of this shape:
//   { id, title, cwd, mtime, size, branch?, note?: { text, color: 'yellow' | 'red' } }
// `note` is a state shown last on the details line, such as "running in the background".

const path = require('path');
const readline = require('readline');
const ui = require('./ui');

const { brand, red, yellow, bold, dim, heading } = ui;
const SHOWN = 5; // conversations on screen at once, like Claude Code's resume screen
const NEW = Symbol('new');
const BACK = Symbol('back');

const samePath = (a, b) => {
  const norm = p => path.resolve(p || '').replace(/[\\/]+$/, '');
  return process.platform === 'win32' || process.platform === 'darwin'
    ? norm(a).toLowerCase() === norm(b).toLowerCase()
    : norm(a) === norm(b);
};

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

// This folder's conversations first, then the rest; newest first in each. Items whose note is
// red (they can't be opened) go to the end of their group.
function sortConversations(list) {
  const cwd = process.cwd();
  return list
    .map(c => ({ ...c, here: samePath(c.cwd, cwd) }))
    .sort((a, b) => b.here - a.here
      || (a.note && a.note.color === 'red') - (b.note && b.note.color === 'red')
      || b.mtime - a.mtime);
}

// Resolves to NEW, BACK (esc) or one of the items.
function pickConversation({ title, list, canGoBack }) {
  return new Promise(resolve => {
    const out = process.stdout;
    const all = sortConversations(list);
    const st = { query: '', sel: 0, top: 0 };
    let drawn = 0;

    const matches = () => {
      const q = st.query.toLowerCase();
      const hit = c => [c.title, c.branch, path.basename(c.cwd || '')].some(x => x && x.toLowerCase().includes(q));
      return q ? all.filter(hit) : [NEW, ...all];
    };

    const render = () => {
      const cols = out.columns || 80;
      const rows = out.rows || 24;
      const items = matches();
      st.sel = Math.min(st.sel, Math.max(0, items.length - 1));
      const boxW = Math.max(20, Math.min(cols - 2, 100));
      const search = ui.fitWidth('⌕ ' + (st.query ? st.query + brand('▏') : dim('Search…')), boxW - 4);
      const head = [
        bold(brand(title)),
        dim('╭' + '─'.repeat(boxW - 2) + '╮'),
        dim('│ ') + search + ' '.repeat(Math.max(0, boxW - 4 - ui.visWidth(search))) + dim(' │'),
        dim('╰' + '─'.repeat(boxW - 2) + '╯'),
        '',
      ];
      const keys = ['Type to search', 'Enter to start', `Esc to ${st.query ? 'clear' : canGoBack ? 'go back' : 'close'}`];
      const help = [''];
      for (const k of keys) { // wrap the key help instead of cutting it
        const last = help.length - 1;
        if (help[last] && ui.visWidth(help[last] + ' · ' + k) > cols - 1) help.push(k);
        else help[last] = help[last] ? help[last] + ' · ' + k : k;
      }
      const foot = ['', ...help.map(l => dim(l))];
      // each conversation takes 3 rows (title, details, gap); 6 more for two group headings,
      // the "↓ more" line and the cursor's line. Never more than the terminal can show.
      const fit = Math.max(1, Math.min(SHOWN, Math.floor((rows - head.length - foot.length - 6) / 3)));
      if (st.sel < st.top) st.top = st.sel;
      if (st.sel >= st.top + fit) st.top = st.sel - fit + 1;
      st.top = Math.max(0, Math.min(st.top, Math.max(0, items.length - fit)));

      const body = [];
      if (!items.length) body.push('  ' + dim(st.query ? 'No conversations match.' : 'No conversations yet.'));
      const isHere = c => c === NEW || c.here;
      const convs = items.filter(c => c !== NEW);
      const hereCount = convs.filter(c => c.here).length;
      const groupHeading = c => isHere(c)
        ? heading('● This folder · ' + path.basename(process.cwd())) + dim(`  ${hereCount} conversation${hereCount === 1 ? '' : 's'}`)
        : heading('○ Other folders') + dim(`  ${convs.length - hereCount}`);
      items.slice(st.top, st.top + fit).forEach((c, k) => {
        const i = st.top + k;
        // a heading where a group starts, and at the top of the window
        if (k === 0 || isHere(items[i - 1]) !== isHere(c)) body.push(groupHeading(c), '');
        const on = i === st.sel;
        const mark = on ? brand('❯ ') : '  ';
        if (c === NEW) {
          body.push(mark + (on ? bold(brand('New conversation')) : 'New conversation'));
          body.push('  ' + dim('start fresh'));
        } else {
          body.push(mark + (on ? bold(brand(c.title)) : c.title));
          const bits = [ago(c.mtime)];
          if (!c.here) bits.push(brand(path.basename(c.cwd || '')));
          if (c.branch) bits.push(c.branch);
          if (c.size) bits.push(fileSize(c.size));
          if (c.note) bits.push((c.note.color === 'red' ? red : yellow)(c.note.text));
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
      out.removeListener('resize', draw);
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

    ui.listenKeys();
    process.stdin.on('keypress', onKey);
    ui.hideCursor();
    out.on('resize', draw);
    draw();
  });
}

module.exports = { pickConversation, NEW, BACK, samePath };
