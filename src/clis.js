import fs from 'node:fs';
import path from 'node:path';

import { optionalStat, readTextSource, planTextBlock, sourceFailure } from './text-source.js';
import { CLI_AGENTS, CLI_SOURCE, CLI_BIN_DIRS } from './registry.js';
import { resolveLang, makeT } from './i18n.js';
import { c, tildify, expandTilde, existsResolved, ensureDir, backupFile } from './core.js';

/**
 * CLI awareness sync.
 *
 * Scan the user's bin dirs for installed CLIs, merge optional descriptions from
 * ~/.agents/clis.json, and write the list as a managed block into each agent's
 * instructions file (CLAUDE.md / AGENTS.md). Every agent reads that file each
 * session, so a CLI installed once becomes *known* to every agent — no reminding.
 */

const BEGIN = '<!-- >>> agentgear (managed: available CLIs) — do not edit inside this block >>> -->';
const END = '<!-- <<< agentgear (managed: available CLIs) <<< -->';
// pre-rename markers (agent-skills-link) — still stripped so old blocks migrate
const LEGACY_BEGIN = '<!-- >>> agent-skills-link (managed: available CLIs) — do not edit inside this block >>> -->';
const LEGACY_END = '<!-- <<< agent-skills-link (managed: available CLIs) <<< -->';

const MARKERS = [
  [BEGIN, END],
  [LEGACY_BEGIN, LEGACY_END],
];

const backup = (file) => backupFile(file); // timestamped backup, keeps last 3

/* ── source (descriptions + ignore list) ───────────────────────────────── */

function loadSource(srcPath) {
  const text = readTextSource(srcPath);
  const data = text === null ? {} : JSON.parse(text);
  const record = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  if (!record(data) || (Object.hasOwn(data, 'describe') && (!record(data.describe) ||
      !Object.values(data.describe).every((v) => typeof v === 'string'))) ||
      (Object.hasOwn(data, 'ignore') && (!Array.isArray(data.ignore) ||
      !data.ignore.every((v) => typeof v === 'string')))) throw new Error('invalid CLI list');
  return { ...data, describe: Object.assign(Object.create(null), data.describe), ignore: data.ignore || [] };
}

function saveSource(srcPath, data) {
  ensureDir(path.dirname(srcPath));
  fs.writeFileSync(srcPath, JSON.stringify(data, null, 2) + '\n');
}

/* ── scan user bin dirs ─────────────────────────────────────────────────── */

function isExec(p) {
  try {
    const st = fs.statSync(p); // follows symlinks
    return st.isFile() && (st.mode & 0o111) !== 0;
  } catch (error) {
    if (error.code === 'ENOENT') return false; // a removed executable or dangling bin link
    throw error;
  }
}

// Self-updaters leave the previous binary next to the new one (agy keeps
// `agy.<timestamp>.old`); advertising those to every agent is pure noise.
const BACKUP_NAME = /(\.(old|bak|orig|backup|prev|tmp)|~)$/i;

function scanClis() {
  const names = new Set();
  for (const dir of CLI_BIN_DIRS) {
    if (!optionalStat(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      if (name.startsWith('.') || BACKUP_NAME.test(name)) continue;
      if (isExec(path.join(dir, name))) names.add(name);
    }
  }
  return names;
}

/**
 * The CLIs to advertise → sorted [{name, desc}].
 * Only CLIs actually present in the scanned bin dirs are advertised; `describe` merely
 * supplies text. A described-but-uninstalled name is NOT advertised — otherwise deleting
 * a CLI would leave agents told about a command that no longer exists.
 */
function buildList(srcPath) {
  const { describe, ignore } = loadSource(srcPath);
  const ig = new Set(ignore);
  return [...scanClis()]
    .filter((n) => !ig.has(n))
    .sort((a, b) => a.localeCompare(b))
    .map((name) => ({ name, desc: describe[name] || '' }));
}

/* ── render + write the managed block ───────────────────────────────────── */

function renderBlock(list, t) {
  if (!list.length) return '';
  const lines = list.map((e) =>
    e.desc ? `- \`${e.name}\` — ${e.desc}` : `- \`${e.name}\` — ${t('cliRunHelp', { name: e.name })}`,
  );
  return `${BEGIN}\n## ${t('cliHeading')}\n\n${t('cliIntro')}\n\n${lines.join('\n')}\n${END}\n`;
}

const planFile = (file, block) => planTextBlock(file, block, MARKERS);

function detect() {
  return CLI_AGENTS.map((a) => ({ ...a, installed: existsResolved(a.base) || existsResolved(a.file) }));
}

function sourcePath(options) {
  return options.source ? expandTilde(options.source) : CLI_SOURCE;
}

// Read only the managed CLI list. User notes can contain unrelated commands
// and descriptions must not be printed as part of a preview.
function advertisedLines(content) {
  const names = new Map();
  for (const [begin, end] of MARKERS) {
    let start = content.indexOf(begin);
    while (start !== -1) {
      const stop = content.indexOf(end, start + begin.length);
      if (stop === -1) break;
      for (const line of content.slice(start + begin.length, stop).split('\n')) {
        const name = /^- `([^`]+)` — /.exec(line)?.[1];
        if (name) names.set(name, line);
      }
      start = content.indexOf(begin, stop + end.length);
    }
  }
  return names;
}

function showChanges(oldContent, block) {
  const previous = advertisedLines(oldContent);
  const next = advertisedLines(block);
  for (const [name, line] of next) {
    if (!previous.has(name)) console.log('    + ' + name);
    else if (previous.get(name) !== line) console.log('    ~ ' + name);
  }
  for (const name of previous.keys()) if (!next.has(name)) console.log('    - ' + name);
}

/* ── commands ──────────────────────────────────────────────────────────── */

export async function cliSync(options) {
  const t = makeT(resolveLang(options));
  const srcPath = sourcePath(options);
  let list;
  try {
    list = buildList(srcPath);
  } catch {
    return sourceFailure(options, t, srcPath, 'cliSourceError');
  }
  const block = renderBlock(list, t);
  const dry = !!options.dryRun;

  console.log(c.bold(`\n${t('cliSyncTitle')}\n`));
  console.log(`  ${t('cliFound', { n: list.length })}`);
  if (dry) console.log(c.yellow(`  ${t('mDryRun')}`));
  console.log('');

  const agents = detect();
  const pad = Math.max(24, ...agents.map((a) => a.name.length + 1));
  for (const a of agents) {
    if (!a.installed) {
      console.log(`  ${c.dim('○')} ${a.name.padEnd(pad)} ${c.dim(t('notInstalled'))}`);
      continue;
    }
    const plan = planFile(a.file, block);
    if (!dry && plan.changed) {
      if (existsResolved(a.file)) backup(a.file);
      ensureDir(path.dirname(a.file));
      fs.writeFileSync(a.file, plan.next);
    }
    const action = !block ? 'textWouldRemove' : plan.hadBlock ? 'textWouldUpdate' : 'textWouldAdd';
    const state = plan.changed ? c.green(t(dry ? action : 'cliWrote')) : c.dim(t('wUpToDate'));
    console.log(`  ${c.green('●')} ${a.name.padEnd(pad)} ${state} ${c.dim(tildify(a.file))}`);
    if (dry && plan.changed) showChanges(plan.previous, block);
  }
  console.log(`\n  ${c.green(dry ? t('mDryDone') : t('cliSynced', { n: list.length }))}\n`);
}

export async function cliList(options) {
  const t = makeT(resolveLang(options));
  const srcPath = sourcePath(options);
  let list;
  try {
    list = buildList(srcPath);
  } catch {
    return sourceFailure(options, t, srcPath, 'cliSourceError');
  }
  console.log(c.bold(`\n${t('cliListTitle')}\n`));
  if (!list.length) {
    console.log(c.dim(`  ${t('cliNone')}\n`));
    return;
  }
  for (const e of list) {
    console.log(`  ${c.green('•')} ${c.bold(e.name.padEnd(20))} ${e.desc || c.dim(t('cliNoDesc'))}`);
  }
  console.log('');
}

export async function cliAdd(options, name, desc) {
  const t = makeT(resolveLang(options));
  if (!name) {
    console.log(c.yellow(`\n  ${t('cliAddUsage')}\n`));
    return;
  }
  const srcPath = sourcePath(options);
  let data;
  try {
    data = loadSource(srcPath);
  } catch {
    return sourceFailure(options, t, srcPath, 'cliSourceError');
  }
  data.describe[name] = desc || data.describe[name] || '';
  data.ignore = (data.ignore || []).filter((n) => n !== name);
  saveSource(srcPath, data);
  console.log(`\n  ${c.green('+')} ${t('cliAdded', { name })}`);
  if (!scanClis().has(name)) console.log(c.dim(`  ${t('cliAddNotFound', { name })}`));
  console.log('');
}

export async function cliRemove(options, name) {
  const t = makeT(resolveLang(options));
  if (!name) {
    console.log(c.yellow(`\n  ${t('cliRemoveUsage')}\n`));
    return;
  }
  const srcPath = sourcePath(options);
  let data;
  try {
    data = loadSource(srcPath);
  } catch {
    return sourceFailure(options, t, srcPath, 'cliSourceError');
  }
  delete data.describe[name];
  if (!data.ignore.includes(name)) data.ignore.push(name);
  saveSource(srcPath, data);
  console.log(`\n  ${c.red('-')} ${t('cliRemoved', { name })}\n`);
}

export async function cli(options, sub, ...rest) {
  const t = makeT(resolveLang(options));
  if (sub === 'sync') return cliSync(options);
  if (sub === 'list' || sub === undefined) return cliList(options);
  if (sub === 'add') return cliAdd(options, rest[0], rest.slice(1).join(' ') || options.desc);
  if (sub === 'remove') return cliRemove(options, rest[0]);
  console.log(t('cliUsage'));
}
