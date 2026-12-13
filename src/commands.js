import path from 'node:path';
import fs from 'node:fs';

import { AGENTS, CLI_AGENTS } from './registry.js';
import { enableAuto, autoSupported } from './auto.js';
import { mcpDoctorSection } from './mcp.js';
import { pluginDoctorSection, offerPluginImport, plannedPluginOffer } from './plugins.js';
import { confirm } from './prompt.js';
import { fromNpxCache, installGlobally, ownVersion } from './install.js';
import { resolveLang, makeT } from './i18n.js';
import {
  c,
  tildify,
  expandTilde,
  existsResolved,
  listSkillDirs,
  kind,
  relink,
  orphans,
  treeSignature,
  migratePlan,
  applyMigration,
  legacySourceLinks,
  canSymlink,
  loadConfig,
  saveConfig,
  ensureDir,
  installBundledSkill,
  isSameDir,
  pointsToSkill,
  createLink,
  CONFIG_PATH,
} from './core.js';

/* ── shared helpers ────────────────────────────────────────────────────── */

function detectAgents() {
  return AGENTS.map((a) => {
    const installed = a.unconfirmed
      ? existsResolved(a.dir)
      : existsResolved(a.base) || existsResolved(a.dir);
    return { ...a, installed };
  });
}

function resolveSource(options, cfg) {
  if (options.source) return expandTilde(options.source);
  if (cfg && cfg.source) return cfg.source;
  return AGENTS.find((a) => a.preferredSource).dir;
}

/** Installed agents that are not themselves the source directory (links followed). */
function resolveTargets(source) {
  return detectAgents()
    .filter((a) => a.installed)
    .filter((a) => !isSameDir(a.dir, source))
    .map((a) => ({ id: a.id, name: a.name, dir: a.dir, protect: a.protect || [], legacyDirs: a.legacyDirs || [] }));
}

/** The skill copies this tool made in `dir` (see relink), as { name: signature }. */
function trackedCopies(cfg, dir) {
  const all = cfg && cfg.skillCopies && typeof cfg.skillCopies === 'object' ? cfg.skillCopies : {};
  return all[dir] && typeof all[dir] === 'object' ? all[dir] : {};
}

const yesNo = (t) => ({ yes: t('yes'), no: t('no'), hint: t('confirmHint') });

/** A yes/no answer given on the command line: true / false, undefined if not given, null if not understood. */
function flagAnswer(value) {
  if (value === undefined) return undefined;
  if (/^(y|yes|true|on)$/i.test(value)) return true;
  if (/^(n|no|false|off)$/i.test(value)) return false;
  return null;
}

/** One of init's questions: a command-line answer wins, then -y, then the picker. */
async function decide(given, options, question, t) {
  if (given !== undefined) return given;
  if (options.yes) return true;
  return confirm(question, yesNo(t));
}

/** Pad width that fits the longest agent name (CLAUDE_CONFIG_DIR names are long). */
const padFor = (agents) => Math.max(22, ...agents.map((a) => a.name.length + 1));

function printGlobalInstall(t) {
  console.log(c.dim(`\n  ${t('gInstalling', { version: ownVersion() })}`));
  const r = installGlobally();
  if (r.state === 'installed') console.log(c.green(`  ${t('gInstalled', { path: tildify(r.path) })}`));
  else console.log(c.yellow(`  ${t('gFailed', { err: r.err })}`));
}

/** One line when the bundled skill was just put into (or refreshed in) the source. */
function printBundledSkill(res, t, lead = '') {
  if (res.state === 'installed') console.log(lead + c.green(`  ${t('bundledInstalled')}`));
  else if (res.state === 'updated') console.log(lead + c.cyan(`  ${t('bundledUpdated')}`));
}

function printRelinkReport(report, t) {
  for (const r of report.perTarget) {
    const bits = [];
    if (r.linked) bits.push(c.green(t('wLinked', { n: r.linked })));
    if (r.repointed) bits.push(c.cyan(t('wRepointed', { n: r.repointed })));
    if (r.copied) bits.push(c.yellow(t('wCopied', { n: r.copied })));
    if (r.refreshed) bits.push(c.cyan(t('wRefreshed', { n: r.refreshed })));
    if (r.pruned.length) bits.push(c.red(t('wPruned', { n: r.pruned.length })));
    if (r.skipped.length) bits.push(c.dim(t('wKept', { n: r.skipped.length })));
    if (r.legacyPruned.length)
      bits.push(c.cyan(t('wLegacyPruned', { n: r.legacyPruned.length, dir: tildify(r.legacyDir) })));
    const summary = bits.length ? bits.join(', ') : c.dim(t('wUpToDate'));
    console.log(`  ${c.bold(r.id.padEnd(14))} ${tildify(r.dir)}`);
    console.log(`  ${' '.repeat(14)} ${summary}`);
  }
}

/* ── init ──────────────────────────────────────────────────────────────── */

export async function init(options) {
  const t = makeT(resolveLang(options));
  for (const [flag, value] of [['--migrate', options.migrate], ['--auto', options.auto]]) {
    if (flagAnswer(value) === null) {
      console.log(c.yellow(`\n  ${t('badAnswer', { flag, value })}\n`));
      process.exitCode = 1;
      return;
    }
  }
  if (options.plan) return initPlan(options, t);
  const cfg = loadConfig();
  const source = resolveSource(options, cfg);
  ensureDir(source);

  console.log(c.bold(`\n${t('initTitle')}\n`));
  console.log(`  ${t('sourceOfTruth')} : ${c.cyan(tildify(source))}`);

  if (!canSymlink() && !options.copy) {
    console.log(c.yellow(`\n  ⚠ ${t('cannotSymlink')}\n`));
  }

  const detected = detectAgents();
  const pad = padFor(detected);
  console.log(`\n  ${t('detected')}`);
  for (const a of detected) {
    const mark = a.installed ? c.green('●') : c.dim('○');
    const isSource = isSameDir(a.dir, source);
    const tag = isSource
      ? c.dim(' ' + t('tagSource'))
      : a.installed
        ? ''
        : c.dim(' ' + t('tagNotFound'));
    console.log(`    ${mark} ${a.name.padEnd(pad)} ${c.dim(tildify(a.dir))}${tag}`);
  }

  // Before the early return below: an agent that reads the source directly
  // (Codex) still gets the skill when there is nothing to link.
  const bundled = installBundledSkill(source, cfg && cfg.bundledSkill, { force: true });
  printBundledSkill(bundled, t, '\n');

  // Run through npx, install globally: the watcher must not run a copy npm may clear.
  if (!options.noGlobal && fromNpxCache()) printGlobalInstall(t);

  const targets = resolveTargets(source);
  // No other agent to link into (say, Codex alone): the config is still saved
  // below — `sync` and the watcher need it, and the other pillars work as is.
  if (targets.length === 0) console.log(c.yellow(`\n  ${t('noLinkable')}`));

  // Offer to fold real skills sitting in agent dirs into the source.
  const plan = migratePlan({ source, targets });
  if (plan.moves.length || plan.dups.length) {
    console.log(c.bold(`\n  ${t('foundStray')}`));
    for (const m of plan.moves)
      console.log(`    ${c.green(t('move'))} ${m.name}  ${c.dim('(' + m.id + ' → source)')}`);
    for (const d of plan.dups)
      console.log(`    ${c.dim(t('dedup'))} ${d.name}  ${c.dim('(' + d.id + ', ' + t('inSourceAlready') + ')')}`);

    const go = await decide(flagAnswer(options.migrate), options, '\n  ' + t('migratePrompt'), t);
    if (go) {
      applyMigration(plan);
      console.log(c.green('  ' + t('migrated')));
    } else {
      console.log(c.dim('  ' + t('skippedMigration')));
    }
  }

  if (targets.length) console.log(c.bold(`\n  ${t('linking')}`));
  const report = relink({ source, targets, copy: options.copy, prune: true, copies: cfg && cfg.skillCopies });
  printRelinkReport(report, t);

  // Spread the existing config: the same file also carries the MCP pillar's
  // bookkeeping (mcpManagedByAgent, mcpDisabledAgents), which must survive.
  // The resolved language is persisted so every later invocation context
  // (watcher without locale env, other shells) writes managed blocks in it.
  saveConfig({
    ...(cfg || {}),
    source,
    copy: !!options.copy,
    skillCopies: report.copies,
    bundledSkill: bundled.signature,
    lang: resolveLang(options),
    targets: targets.map((tg) => ({ id: tg.id, dir: tg.dir })),
    updatedAt: new Date().toISOString(),
  });

  console.log(targets.length ? `\n  ${c.green(t('done', { n: report.skills, m: targets.length }))}` : '');
  console.log(c.dim('  ' + t('configSaved', { path: tildify(CONFIG_PATH) })));

  // Plugins an agent already has are shared only when the user says so.
  await offerPluginImport(options);

  // Offer to make MCP sync automatic so the user never has to run it by hand.
  if (autoSupported()) {
    const go = await decide(flagAnswer(options.auto), options, '\n  ' + t('autoInitPrompt'), t);
    if (go) console.log(c.green('  ' + (enableAuto() ? t('autoInitEnabled') : t('autoUnsupported'))));
    else console.log(c.dim('  ' + t('autoInitSkipped')));
  }

  console.log(`\n  ${t('nextStep', { src: c.cyan(tildify(source)) })}\n`);
}

/**
 * `init --plan`: the questions init would ask, as JSON, and nothing written. An
 * agent running init for the user has no terminal for the pickers, so it asks
 * these in its own UI and passes the answers (--migrate, --share-plugins, --auto).
 */
async function initPlan(options, t) {
  const cfg = loadConfig();
  const source = resolveSource(options, cfg);
  const targets = resolveTargets(source);
  const questions = [];
  if (targets.length) {
    const plan = migratePlan({ source, targets });
    if (plan.moves.length || plan.dups.length)
      questions.push({
        id: 'migrate',
        flag: '--migrate',
        answers: ['yes', 'no'],
        question: t('migratePrompt'),
        items: [
          ...plan.moves.map((m) => ({ skill: m.name, agent: m.id, action: 'move into the source' })),
          ...plan.dups.map((d) => ({ skill: d.name, agent: d.id, action: 'already in the source; replace with a link' })),
        ],
      });
  }
  const plugins = await plannedPluginOffer();
  if (plugins.length)
    questions.push({
      id: 'share-plugins',
      flag: '--share-plugins',
      answers: ['all', 'none', 'comma-separated plugin ids'],
      question: t('pInitPick', { n: plugins.length }),
      items: plugins,
    });
  if (autoSupported())
    questions.push({ id: 'auto', flag: '--auto', answers: ['yes', 'no'], question: t('autoInitPrompt') });
  const agents = detectAgents().map((a) => ({ id: a.id, name: a.name, dir: tildify(a.dir), installed: a.installed }));
  // run through npx, init also installs agentgear globally (see install.js)
  const installsGlobally = !options.noGlobal && fromNpxCache();
  console.log(JSON.stringify({ source: tildify(source), agents, installsGlobally, questions }, null, 2));
}

/* ── sync ──────────────────────────────────────────────────────────────── */

export async function sync(options) {
  const t = makeT(resolveLang(options));
  const cfg = loadConfig();
  if (!cfg && !options.source) {
    console.log(c.yellow(`\n  ${t('noConfig')}\n`));
    process.exitCode = 1;
    return;
  }
  const source = resolveSource(options, cfg);
  if (!existsResolved(source)) {
    console.log(c.red(`\n  ${t('sourceNotFound', { src: tildify(source) })}\n`));
    process.exitCode = 1;
    return;
  }
  const targets = resolveTargets(source);

  const copy = !!(options.copy || (cfg && cfg.copy));
  console.log(c.bold(`\n${t('syncTitle')}\n`));
  console.log(`  ${t('sourceLabel')}: ${c.cyan(tildify(source))}\n`);
  const dryRun = !!options.dryRun;
  if (dryRun) console.log(t('mDryRun'));
  const bundled = installBundledSkill(source, cfg && cfg.bundledSkill, { dryRun });
  printBundledSkill(bundled, t);
  const report = relink({ source, targets, copy, prune: true, copies: cfg && cfg.skillCopies, dryRun, pendingSkill: bundled.state === 'installed' ? 'agentgear' : null });
  printRelinkReport(report, t);
  if (dryRun) {
    for (const r of report.perTarget) {
      for (const change of [...r.changes, ...r.pruned.map(n => '- ' + n)]) console.log('  ' + r.id + ' ' + change);
      for (const n of r.legacyPruned) console.log('  - ' + tildify(path.join(r.legacyDir, n)));
    }
    return;
  }

  // Spread the existing config — this file also carries the MCP pillar's
  // bookkeeping (mcpManagedByAgent, mcpDisabledAgents) and the saved language;
  // rebuilding it from scratch here used to wipe them on every skill sync.
  saveConfig({
    ...(cfg || {}),
    source,
    copy,
    skillCopies: report.copies,
    bundledSkill: bundled.signature,
    targets: targets.map((tg) => ({ id: tg.id, dir: tg.dir })),
    updatedAt: new Date().toISOString(),
  });
  console.log(`\n  ${c.green(t('synced', { n: report.skills, m: targets.length }))}\n`);
}

/* ── status ────────────────────────────────────────────────────────────── */

export async function status(options) {
  const t = makeT(resolveLang(options));
  const cfg = loadConfig();
  const source = resolveSource(options, cfg);
  const skills = listSkillDirs(source);

  console.log(c.bold(`\n${t('statusTitle')}\n`));
  console.log(`  ${t('sourceLabel')} : ${c.cyan(tildify(source))} ${c.dim(t('skillsCount', { n: skills.length }))}`);
  if (!existsResolved(source)) console.log(c.yellow('  ' + t('srcMissing')));
  console.log('');

  const agents = detectAgents();
  const pad = padFor(agents);
  for (const a of agents) {
    const isSource = isSameDir(a.dir, source);
    if (isSource) {
      console.log(`  ${c.green('●')} ${a.name.padEnd(pad)} ${c.dim(t('sourceRead'))}`);
      continue;
    }
    if (!a.installed) {
      console.log(`  ${c.dim('○')} ${a.name.padEnd(pad)} ${c.dim(t('notInstalled'))}`);
      continue;
    }
    const tracked = trackedCopies(cfg, a.dir);
    let linked = 0;
    let dangling = 0;
    let wrong = 0;
    let foreign = 0;
    let copied = 0;
    let stale = 0;
    for (const name of skills) {
      const p = path.join(a.dir, name);
      const k = kind(p);
      if (k === 'symlink') {
        if (!existsResolved(p)) dangling++;
        else if (isSameDir(p, path.join(source, name))) linked++;
        else wrong++;
      }
      else if (k === 'dir' && Object.hasOwn(tracked, name))
        tracked[name] === treeSignature(path.join(source, name)) ? copied++ : stale++;
      else if (k === 'dir') foreign++;
    }
    const o = orphans(a.dir, path.resolve(source), skills, tracked);
    const left = o.links.length + o.copies.length;
    const missing = skills.length - linked - dangling - wrong - foreign - copied - stale;
    const parts = [c.green(t('sLinked', { n: linked }))];
    if (copied) parts.push(c.green(t('sCopied', { n: copied })));
    if (stale) parts.push(c.yellow(t('sStale', { n: stale })));
    if (missing > 0) parts.push(c.yellow(t('sMissing', { n: missing })));
    if (wrong) parts.push(c.yellow(t('sWrong', { n: wrong })));
    if (dangling) parts.push(c.red(t('sDangling', { n: dangling })));
    if (left) parts.push(c.red(t('sOrphan', { n: left })));
    if (foreign) parts.push(c.dim(t('sOwnCopy', { n: foreign })));
    console.log(`  ${c.green('●')} ${a.name.padEnd(pad)} ${parts.join(', ')}`);
  }
  console.log('');
}

/* ── doctor ────────────────────────────────────────────────────────────── */

export async function doctor(options) {
  const t = makeT(resolveLang(options));
  const cfg = loadConfig();
  const source = resolveSource(options, cfg);
  let problems = 0;
  const ok = (m) => console.log(`  ${c.green('✓')} ${m}`);
  const warn = (m) => {
    problems++;
    console.log(`  ${c.yellow('!')} ${m}`);
  };

  console.log(c.bold(`\n${t('doctorTitle')}\n`));

  if (!options.dryRun) canSymlink() ? ok(t('dCanSymlink')) : warn(t('dCannotSymlink'));
  cfg ? ok(t('dConfig', { path: tildify(CONFIG_PATH) })) : warn(t('dNoConfig'));
  existsResolved(source)
    ? ok(t('dSourceOk', { src: tildify(source), n: listSkillDirs(source).length }))
    : warn(t('dSourceMissing', { src: tildify(source) }));

  const skills = existsResolved(source) ? listSkillDirs(source, { strict: true }) : [];
  if (options.dryRun && options.fix) console.log(t('mDryRun'));
  const { skillIssues } = await import('./integrity.js');
  const invalid = new Set();
  for (const name of skills) {
    const issues = skillIssues(source, [name], t);
    if (issues.length) invalid.add(name);
    for (const issue of issues) warn(issue);
  }
  for (const a of detectAgents()) {
    if (!a.installed || isSameDir(a.dir, source)) continue;
    const tracked = trackedCopies(cfg, a.dir);
    for (const name of skills) {
      const p = path.join(a.dir, name);
      let k = kind(p);
      const src = path.join(source, name);
      // Only fill a vacant name. A foreign or dangling link may be intentional.
      if (k === 'missing' && options.fix && !invalid.has(name) && !a.protect.includes(name) && kind(a.dir) !== 'symlink') {
        if (!options.dryRun) {
          ensureDir(a.dir);
          const how = createLink(src, p, { copy: !!cfg?.copy });
          if (how === 'copied' && cfg) {
            const copies = { ...cfg.skillCopies };
            copies[a.dir] = { ...copies[a.dir], [name]: treeSignature(src) };
            cfg.skillCopies = copies;
            saveConfig(cfg);
          }
          k = kind(p);
          ok(t('dFixed', { id: a.id, name }));
          continue;
        }
        console.log('  + ' + tildify(p));
      }
      if (k === 'missing' || k === 'file') warn(t('dMissing', { id: a.id, name }));
      else if (k === 'symlink') {
        if (!existsResolved(p)) warn(t('dDangling', { id: a.id, name }));
        else if (!isSameDir(src, p)) warn(t('dWrong', { id: a.id, name }));
      } else if (Object.hasOwn(tracked, name)) {
        if (tracked[name] !== treeSignature(src)) warn(t('dStaleCopy', { id: a.id, name }));
      } else warn(t('dShadow', { id: a.id, name }));
    }
    const o = orphans(a.dir, path.resolve(source), skills, tracked);
    for (const name of o.links) {
      const p = path.join(a.dir, name);
      if (options.fix && existsResolved(source) && kind(a.dir) !== 'symlink' &&
          kind(path.join(source, name)) === 'missing' && pointsToSkill(a.dir, name, path.resolve(source))) {
        if (!options.dryRun) {
          fs.unlinkSync(p);
          ok(t('dPruned', { id: a.id, name }));
          continue;
        }
        console.log('  - ' + tildify(p));
      }
      warn(t('dOrphan', { id: a.id, name }));
    }
    for (const name of o.copies) warn(t('dOrphan', { id: a.id, name }));
    for (const prot of a.protect || []) {
      if (kind(path.join(a.dir, prot)) === 'dir') ok(t('dProtected', { id: a.id, name: prot }));
    }
    for (const ld of a.legacyDirs || []) {
      const n = legacySourceLinks(ld, path.resolve(source)).length;
      if (n) warn(t('dLegacyLinks', { id: a.id, n, dir: tildify(ld) }));
    }
  }

  // MCP liveness — a synced entry can still point at a dead server
  const note = (m) => console.log(`  ${c.dim('·')} ${c.dim(m)}`);
  // Global overrides are intentional. Never write through them or treat
  // them as a broken configuration, even when running doctor --fix.
  const codex = CLI_AGENTS.find(a => a.id === 'codex');
  const override = path.join(codex.base, 'AGENTS.override.md');
  if (existsResolved(codex.file) && fs.statSync(override, { throwIfNoEntry: false })?.isFile() &&
      fs.readFileSync(override, 'utf8').trim()) note(t('dOverride', { path: tildify(override) }));
  await mcpDoctorSection({ ok, warn, note, t });
  // shared plugins present in every agent; unshared ones are only a hint
  await pluginDoctorSection({ ok, warn, note, t });

  console.log(
    problems === 0
      ? `\n  ${c.green(t('dAllGood'))}\n`
      : `\n  ${c.yellow(t('dIssues', { n: problems }))}\n`,
  );
  if (problems > 0) process.exitCode = 1;
}
