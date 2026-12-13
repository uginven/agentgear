import fs from 'node:fs';
import path from 'node:path';

import { readTextSource, planTextBlock, sourceFailure } from './text-source.js';
import { CLI_AGENTS, INSTRUCTIONS_SOURCE } from './registry.js';
import { resolveLang, makeT } from './i18n.js';
import { c, tildify, expandTilde, existsResolved, ensureDir, backupFile } from './core.js';

/**
 * Shared instructions sync — the fourth pillar.
 *
 * Every agent reads its own instructions file (CLAUDE.md / AGENTS.md), so the
 * same standing instruction ("keep answers concise", "prefer tool X") has to be
 * written once per agent and drifts the moment one copy is edited. This keeps
 * ONE canonical file (~/.agents/AGENTS.md) and writes its content as a managed
 * block into every agent's instructions file — the same mechanism as the CLI
 * awareness pillar, and the two blocks coexist in the same file.
 *
 * The block is a synced COPY (not an @-include): every target agent renders it
 * natively, and the file watcher keeps it fresh the moment the source changes.
 * Deleting the source prunes the block from every agent on the next sync.
 */

const BEGIN = '<!-- >>> agentgear (managed: shared instructions) — do not edit inside this block >>> -->';
const END = '<!-- <<< agentgear (managed: shared instructions) <<< -->';

const MARKERS = [[BEGIN, END]];

const backup = (file) => backupFile(file); // timestamped backup, keeps last 3

/* ── render + write the managed block ───────────────────────────────────── */

function renderBlock(sourceContent, srcPath) {
  const body = String(sourceContent).trim();
  if (!body) return '';
  // provenance note lives INSIDE the block (the markers must stay byte-stable
  // across versions or old blocks would stop being recognised and stripped)
  const note = `<!-- source of truth: ${tildify(srcPath)} — edit THAT file; this copy is rewritten on every sync -->`;
  return `${BEGIN}\n${note}\n\n${body}\n${END}\n`;
}

const planFile = (file, block) => planTextBlock(file, block, MARKERS);

function detect() {
  return CLI_AGENTS.map((a) => ({ ...a, installed: existsResolved(a.base) || existsResolved(a.file) }));
}

function sourcePath(options) {
  return options.source ? expandTilde(options.source) : INSTRUCTIONS_SOURCE;
}

function loadSource(srcPath) {
  const text = readTextSource(srcPath);
  if (text?.includes(BEGIN) || text?.includes(END)) throw new Error('embedded managed block');
  return text;
}

/* ── commands ──────────────────────────────────────────────────────────── */

export async function instructionsSync(options) {
  const t = makeT(resolveLang(options));
  const srcPath = sourcePath(options);
  let src;
  try {
    src = loadSource(srcPath);
  } catch {
    return sourceFailure(options, t, srcPath, 'iSourceError');
  }
  const block = src === null ? '' : renderBlock(src, srcPath);
  const dry = !!options.dryRun;

  console.log(c.bold(`\n${t('iSyncTitle')}\n`));
  const agents = detect();
  // no source and nothing previously synced → nothing to do, just point the way
  if (src === null && !agents.some((a) => a.installed && planFile(a.file, '').hadBlock)) {
    console.log(c.yellow(`  ${t('iNoSource', { path: tildify(srcPath) })}\n`));
    return;
  }
  console.log(
    `  ${t('sourceLabel')}: ${c.cyan(tildify(srcPath))} ${src === null ? c.yellow(t('iSourceGone')) : ''}`,
  );
  if (dry) console.log(c.yellow(`  ${t('mDryRun')}`));
  console.log('');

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
    const state = !plan.changed ? c.dim(t('wUpToDate')) :
      c.green(t(dry ? action : block ? 'iWrote' : 'iRemoved'));
    console.log(`  ${c.green('●')} ${a.name.padEnd(pad)} ${state} ${c.dim(tildify(a.file))}`);
  }
  console.log(`\n  ${c.green(dry ? t('mDryDone') : block ? t('iSynced') : t('iPrunedAll'))}\n`);
}

export async function instructionsStatus(options) {
  const t = makeT(resolveLang(options));
  const srcPath = sourcePath(options);
  let src;
  try {
    src = loadSource(srcPath);
  } catch {
    return sourceFailure(options, t, srcPath, 'iSourceError');
  }
  const block = src === null ? '' : renderBlock(src, srcPath);

  console.log(c.bold(`\n${t('iStatusTitle')}\n`));
  console.log(
    `  ${t('sourceLabel')} : ${c.cyan(tildify(srcPath))} ${
      src === null ? c.yellow(t('iSourceMissing')) : c.dim(t('iSourceLines', { n: String(src).trim().split('\n').length }))
    }`,
  );
  console.log('');

  const agents = detect();
  const pad = Math.max(24, ...agents.map((a) => a.name.length + 1));
  for (const a of agents) {
    if (!a.installed) {
      console.log(`  ${c.dim('○')} ${a.name.padEnd(pad)} ${c.dim(t('notInstalled'))}`);
      continue;
    }
    const plan = planFile(a.file, block);
    const state = !plan.changed
      ? c.green(t('iUpToDate'))
      : plan.hadBlock
        ? c.yellow(t('iStale'))
        : c.dim(t('iNoBlock'));
    console.log(`  ${c.green('●')} ${a.name.padEnd(pad)} ${state} ${c.dim(tildify(a.file))}`);
  }
  console.log('');
}

export async function instructions(options, sub) {
  const t = makeT(resolveLang(options));
  if (sub === 'sync') return instructionsSync(options);
  if (sub === 'status' || sub === undefined) return instructionsStatus(options);
  console.log(t('iUsage'));
}
