#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { init, sync, status, doctor } from '../src/commands.js';
import { mcp } from '../src/mcp.js';
import { cli as cliCmd } from '../src/clis.js';
import { instructions } from '../src/instructions.js';
import { remote } from '../src/remote.js';
import { plugin } from '../src/plugins.js';
import { mcpAuto } from '../src/auto.js';
import { syncAll } from '../src/sync-all.js';
import { makeT, resolveLang, helpText } from '../src/i18n.js';

const argv = process.argv.slice(2);

const VALUE_FLAGS = new Set(['--source', '--lang', '--desc', '--from', '--migrate', '--share-plugins', '--auto']);
const flagValues = new Map();
const flagValueIdx = new Set();
let badOption = false;

for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  const eq = a.startsWith('--') ? a.indexOf('=') : -1;
  if (eq > 0 && VALUE_FLAGS.has(a.slice(0, eq))) {
    if (!a.slice(eq + 1).trim() && a.slice(0, eq) !== '--desc') badOption = true;
    flagValues.set(a.slice(0, eq), a.slice(eq + 1));
  } else if (a.startsWith('--dry-run=')) {
    badOption = true;
  } else if (VALUE_FLAGS.has(a)) {
    // A missing option value must never turn a preview into a real write.
    const next = argv[i + 1];
    if (next === undefined || next === '--dry-run' || next.startsWith('--dry-run=') ||
        (a !== '--desc' && (!next.trim() || next.startsWith('--')))) {
      badOption = true;
      continue;
    }
    flagValues.set(a, next);
    flagValueIdx.add(i + 1);
    i++;
  }
}

const has = (...names) => argv.some((a, i) => !flagValueIdx.has(i) && names.includes(a));
const valueOf = (name) => flagValues.get(name);

const options = {
  yes: has('-y', '--yes'),
  copy: has('--copy'),
  dryRun: has('--dry-run'),
  all: has('--all'),
  watcher: has('--watcher'),
  fix: has('--fix'),
  ifChanged: has('--if-changed'),
  source: valueOf('--source'),
  lang: valueOf('--lang'),
  desc: valueOf('--desc'),
  from: valueOf('--from'),
  // init answers, for an agent that asked the user in its own UI (see init --plan)
  plan: has('--plan'),
  noGlobal: has('--no-global'),
  migrate: valueOf('--migrate'),
  sharePlugins: valueOf('--share-plugins'),
  auto: valueOf('--auto'),
};

// positional args = non-flag tokens that aren't the value of a known flag
const positional = argv.filter((a, i) => !a.startsWith('-') && !flagValueIdx.has(i));

// the command is the first positional token, so flags may precede it
// (`agentgear --lang zh status` works the same as `agentgear status --lang zh`)
const cmd = positional[0];

// help flags only count outside flag-value positions (`--desc "-h"` is a value, not help)
const wantsHelp = argv.some((a, i) => (a === '-h' || a === '--help') && !flagValueIdx.has(i));

const commands = { init, sync, status, doctor };

// Unknown preview modes must never fall through to a mutating command.
const unsupportedPreview = options.dryRun && (
  cmd === 'init' || (cmd === 'cli' && ['add', 'remove'].includes(positional[1])) ||
  (cmd === 'remote' && ['init', 'pull'].includes(positional[1]))
);

const wantsVersion = cmd === 'version' || (!cmd && argv.some((a) => a === '-v' || a === '--version'));

try {
  if (wantsVersion) {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    console.log(pkg.version);
  } else if (!cmd || wantsHelp || cmd === 'help') {
    console.log(helpText(resolveLang(options)));
  } else if (badOption) {
    console.error(makeT(resolveLang(options))('badOption'));
    process.exitCode = 1;
  } else if (unsupportedPreview) {
    console.error(makeT(resolveLang(options))('noPreview'));
    process.exitCode = 1;
  } else if (cmd === 'diff' || (cmd === 'sync' && options.all)) {
    await syncAll({ ...options, dryRun: cmd === 'diff' || options.dryRun });
  } else if (cmd === 'backup' || cmd === 'restore') {
    const snapshots = await import('../src/backup.js');
    await snapshots[cmd](options, positional[1]);
  } else if (cmd === 'mcp') {
    const sub = positional[1];
    if (sub === 'auto') {
      await mcpAuto(options, positional[2]);
    } else {
      await mcp(options, sub, positional[2]);
    }
  } else if (cmd === 'cli') {
    await cliCmd(options, positional[1], ...positional.slice(2));
  } else if (cmd === 'instructions') {
    await instructions(options, positional[1]);
  } else if (cmd === 'plugin' || cmd === 'plugins') {
    await plugin(options, positional[1], ...positional.slice(2));
  } else if (cmd === 'remote') {
    await remote(options, positional[1], ...positional.slice(2));
  } else if (Object.hasOwn(commands, cmd)) {
    await commands[cmd](options);
  } else {
    console.error(`Unknown command: ${cmd}`);
    console.log(helpText(resolveLang(options)));
    process.exit(1);
  }
} catch (e) {
  console.error(e && e.stack ? e.stack : String(e));
  process.exit(1);
}
