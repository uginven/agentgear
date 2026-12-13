import readline from 'node:readline';

import { c } from './core.js';

/**
 * Terminal choices without a dependency: a yes/no picked with the arrow keys
 * (y / n still answer at once) and a checklist toggled with the space bar.
 *
 * Without a terminal nothing is asked and the safe answer comes back (no / none).
 * With a terminal for input but not for output (piped), a plain "[y/N]" line is
 * asked instead, since the picker could not redraw itself there.
 */

const interactive = () => process.stdin.isTTY && process.stdout.isTTY;

function askLine(question) {
  if (!process.stdin.isTTY) return Promise.resolve(false);
  return new Promise((res) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(`${question} [y/N] `, (ans) => {
      rl.close();
      res(/^y(es)?$/i.test(ans.trim()));
    });
  });
}

/** Columns a string takes on screen: colour codes take none, CJK and emoji take two. */
function width(s) {
  let w = 0;
  for (const ch of s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')) {
    const cp = ch.codePointAt(0);
    const wide =
      (cp >= 0x1100 && cp <= 0x115f) ||
      (cp >= 0x2e80 && cp <= 0xa4cf) ||
      (cp >= 0xac00 && cp <= 0xd7a3) ||
      (cp >= 0xf900 && cp <= 0xfaff) ||
      (cp >= 0xfe30 && cp <= 0xfe4f) ||
      (cp >= 0xff00 && cp <= 0xff60) ||
      (cp >= 0xffe0 && cp <= 0xffe6) ||
      (cp >= 0x1f300 && cp <= 0x1faff) ||
      cp >= 0x20000;
    w += wide ? 2 : 1;
  }
  return w;
}

/** Lines that redraw in place: each call replaces what the previous one printed. */
function frame() {
  let rows = 0;
  return (lines) => {
    const cols = process.stdout.columns || 80;
    process.stdout.write((rows ? `\x1b[${rows}A\r` : '') + '\x1b[J' + lines.join('\n') + '\n');
    rows = lines.reduce((n, l) => n + Math.max(1, Math.ceil(width(l) / cols)), 0);
  };
}

/** Feed key presses to onKey(name, key, done) in raw mode until done(value) is called. */
function readKeys(onKey) {
  const { stdin, stdout } = process;
  readline.emitKeypressEvents(stdin);
  stdin.setRawMode(true);
  stdin.resume();
  stdout.write('\x1b[?25l'); // hide the cursor while picking
  const showCursor = () => stdout.write('\x1b[?25h');
  process.once('exit', showCursor);
  return new Promise((resolve) => {
    const done = (value) => {
      stdin.off('keypress', handler);
      stdin.setRawMode(false);
      stdin.pause();
      process.off('exit', showCursor);
      showCursor();
      resolve(value);
    };
    const handler = (str, key = {}) => {
      if (key.ctrl && key.name === 'c') {
        showCursor();
        stdout.write('\n');
        process.exit(130);
      }
      onKey(key.name || str, key, done);
    };
    stdin.on('keypress', handler);
  });
}

/** Yes or no, "No" picked to start with. labels = { yes, no, hint }. */
export async function confirm(question, labels) {
  if (!interactive()) return askLine(question);
  const draw = frame();
  let yes = false;
  const show = (final) => {
    if (final) return draw([`  ${yes ? c.green('› ' + labels.yes) : c.dim('› ' + labels.no)}`]);
    const opt = (on, label) => (on ? c.cyan(`❯ ${label}`) : `  ${c.dim(label)}`);
    draw([`  ${opt(yes, labels.yes)}    ${opt(!yes, labels.no)}`]);
  };
  // raw mode first, so a key pressed as soon as the question shows is not lost
  const answer = readKeys((name, key, done) => {
    if (['left', 'right', 'up', 'down', 'tab', 'h', 'l'].includes(name)) yes = !yes;
    else if (name === 'y') yes = true;
    else if (name === 'n' || name === 'escape') yes = false;
    if (['y', 'n', 'escape', 'return', 'enter'].includes(name)) return done(yes);
    show();
  });
  console.log(question);
  console.log(`  ${c.dim(labels.hint)}`);
  show();
  const yesNo = await answer;
  show(true);
  return yesNo;
}

/**
 * Pick any of `items` (strings), all ticked to start with. Returns the indices
 * picked. Without a terminal the items are only listed and none is picked.
 * labels = { hint }.
 */
export async function checklist(title, items, labels) {
  if (!interactive()) {
    console.log(title);
    for (const it of items) console.log(`    ${it}`);
    return (await askLine('  ')) ? items.map((_, i) => i) : [];
  }
  const draw = frame();
  const on = items.map(() => true);
  let at = 0;
  const show = (final) =>
    draw(
      items.map((it, i) => {
        const line = `${on[i] ? c.green('◉') : c.dim('◯')} ${on[i] ? it : c.dim(it)}`;
        return !final && i === at ? `  ${c.cyan('❯')} ${line}` : `    ${line}`;
      }),
    );
  const picked = readKeys((name, key, done) => {
    if (name === 'up' || name === 'k') at = (at + items.length - 1) % items.length;
    else if (name === 'down' || name === 'j' || name === 'tab') at = (at + 1) % items.length;
    else if (name === 'space') on[at] = !on[at];
    else if (name === 'a') on.fill(!on.every(Boolean));
    else if (name === 'escape' || name === 'n') on.fill(false);
    if (['return', 'enter', 'escape', 'n'].includes(name)) return done(on.flatMap((v, i) => (v ? [i] : [])));
    show();
  });
  console.log(title);
  console.log(`  ${c.dim(labels.hint)}`);
  show();
  const result = await picked;
  show(true);
  return result;
}
