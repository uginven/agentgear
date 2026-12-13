import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

import { statements } from './codex-toml.js';
import { PLUGIN_AGENTS, PLUGIN_SOURCE, HOME, codexHomeDir, claudeConfigDir } from './registry.js';
import { resolveLang, makeT } from './i18n.js';
import { c, tildify, expandTilde, realpathSafe, existsResolved, ensureDir, loadConfig, saveConfig, backupFile } from './core.js';
import { checklist } from './prompt.js';
import { pluginUpdates, marketplaceEntry } from './plugin-updates.js';

/**
 * Plugin cross-agent sync.
 *
 * A plugin is installed as ONE unit through each agent's own plugin command —
 * its skills and MCP servers are never pulled out and re-shared separately, and
 * no agent file is written directly. One neutral list, ~/.agents/plugins.json:
 *
 *   { "marketplaces": { "<name>": "<owner/repo | git URL | local path>" },
 *     "plugins": { "<plugin>@<marketplace>": {}, "<other>@<mp>": { "skip": ["codex"] } } }
 *
 * `sync` installs what an agent lacks and removes what it installed itself once
 * a plugin leaves the list; a plugin the user installed by hand is never removed.
 * `import` adds what the agents already have to the list. Trust prompts are
 * never answered for the user: a plugin that asks for confirmation is reported
 * and left for the user to install in that agent.
 */

// a first install clones a repo; AGENTGEAR_PLUGIN_TIMEOUT_MS raises it for big marketplaces
const RUN_TIMEOUT = Number(process.env.AGENTGEAR_PLUGIN_TIMEOUT_MS) || 300_000;

/* ── source ────────────────────────────────────────────────────────────── */

const record = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const nonempty = (s) => typeof s === 'string' && !!s.trim() && s.trim() === s && !/[\x00-\x1f]/.test(s);
const validPart = (s) => nonempty(s) && !s.startsWith('-') && s !== '.' && s !== '..' && !/[\\/]/.test(s);
const validId = (id) => {
  if (!nonempty(id)) return false;
  const { name, mp } = splitId(id);
  return validPart(name) && validPart(mp);
};

/** A missing list disables sync. Only an explicit empty object/array requests removal of every managed plugin. */
function readSource(file) {
  if (!existsResolved(file)) return null;
  let raw, bytes;
  try {
    bytes = fs.readFileSync(file);
    raw = JSON.parse(bytes.toString('utf8'));
  } catch {
    return { invalid: true };
  }
  if (!record(raw) || (raw.marketplaces !== undefined && !record(raw.marketplaces))) return { invalid: true };
  const marketplaces = Object.assign(Object.create(null), raw.marketplaces);
  if (Object.entries(marketplaces).some(([mp, source]) => !validPart(mp) || !nonempty(source) || source.startsWith('-')))
    return { invalid: true };
  const plugins = Object.create(null);
  if (Array.isArray(raw.plugins)) {
    if (!raw.plugins.every(validId)) return { invalid: true };
    for (const id of raw.plugins) plugins[id] = {};
  } else if (record(raw.plugins)) {
    for (const [id, v] of Object.entries(raw.plugins)) {
      if (!validId(id) || !record(v)) return { invalid: true };
      if (v.skip !== undefined && (!Array.isArray(v.skip) || !v.skip.every(nonempty))) return { invalid: true };
      plugins[id] = v;
    }
  } else return { invalid: true };
  return { raw, marketplaces, plugins, hash: crypto.createHash('sha1').update(bytes).digest('hex') };
}

function writeSource(file, src) {
  ensureDir(path.dirname(file));
  if (existsResolved(file)) backupFile(file);
  const doc = { ...(src.raw || {}), marketplaces: src.marketplaces, plugins: src.plugins };
  fs.writeFileSync(file, JSON.stringify(doc, null, 2) + '\n');
}

const splitId = (id) => {
  const at = id.lastIndexOf('@');
  return at > 0 ? { name: id.slice(0, at), mp: id.slice(at + 1) } : { name: id, mp: '' };
};

const sourcePath = (options) => (options.source ? expandTilde(options.source) : PLUGIN_SOURCE);

/* ── agent CLIs ────────────────────────────────────────────────────────── */

function isExecutable(p) {
  try {
    fs.accessSync(p, fs.constants.X_OK);
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

/**
 * Locate an agent's CLI. A watcher job runs with a minimal PATH, so the path
 * found by an interactive run is remembered in the config (`pluginBins`).
 * AGENTGEAR_PLUGIN_BIN_DIRS (colon-separated) replaces every other lookup.
 */
function findBin(agent, cfg) {
  const only = process.env.AGENTGEAR_PLUGIN_BIN_DIRS;
  const onPath = (dirs) => dirs.filter(Boolean).map((d) => path.join(d, agent.bin));
  const candidates = only
    ? onPath(only.split(path.delimiter))
    : [
        cfg.pluginBins && cfg.pluginBins[agent.id],
        ...onPath((process.env.PATH || '').split(path.delimiter)),
        ...agent.binPaths,
      ];
  return candidates.find((p) => p && isExecutable(p)) || null;
}

function run(bin, args) {
  try {
    const out = execFileSync(bin, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: RUN_TIMEOUT,
      maxBuffer: 32 * 1024 * 1024,
    });
    return { ok: true, out };
  } catch (e) {
    if (e.code === 'ETIMEDOUT')
      return { ok: false, out: e.stdout || '', err: `timed out after ${RUN_TIMEOUT / 1000}s — raise AGENTGEAR_PLUGIN_TIMEOUT_MS (ms)` };
    // the reason is on stderr; stdout may end in a progress line ("Adding marketplace…")
    const lines = String(String(e.stderr || '').trim() || String(e.stdout || '').trim() || e.message || e)
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const msg = lines.find((l) => /✘|error|fail|fatal/i.test(l)) || lines[lines.length - 1];
    return { ok: false, out: e.stdout || '', err: msg || 'failed' };
  }
}

function runJson(bin, args) {
  const r = run(bin, args);
  if (!r.ok) return { ok: false, err: r.err };
  try {
    return { ok: true, data: JSON.parse(r.out) };
  } catch {
    return { ok: false, err: `unrecognised output from ${path.basename(bin)} ${args.join(' ')}` };
  }
}

/** "github"/"git"/"directory"/"url" marketplace record → the string `marketplace add` accepts */
const sourceString = (m) => m.repo || m.url || m.path || (typeof m.source === 'string' && m.source.includes('/') ? m.source : '');

/** Read Codex's config.toml for marketplace sources and marketplaces referenced by installed plugins. */
function readCodexConfig() {
  const file = path.join(codexHomeDir() || path.join(HOME, '.codex'), 'config.toml');
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return { sources: {}, pluginMps: [] };
  }
  const sources = Object.create(null);
  const pluginMps = new Set();
  let current = null;
  for (const { text: line, table } of statements(text)) {
    if (table) {
      current = table[0] === 'marketplaces' && table.length === 2 ? table[1] : null;
      if (table[0] === 'plugins' && table[1]?.includes('@')) pluginMps.add(splitId(table[1]).mp);
      continue;
    }
    const src = current && line.match(/^\s*source\s*=\s*"((?:[^"\\]|\\.)*)"/);
    if (src) sources[current] = src[1].replace(/\\(.)/g, '$1');
  }
  return { sources, pluginMps: [...pluginMps] };
}

/**
 * One adapter per agent. state() → { installed: Map(key → id|null), marketplaces: Map(name → source) }
 * where `key` is how the agent names an installed plugin (agy: the bare name).
 */
const ADAPTERS = {
  'claude-code': {
    key: (id) => id,
    state(bin) {
      const list = runJson(bin, ['plugin', 'list', '--json']);
      if (!list.ok) return { error: list.err };
      const mps = runJson(bin, ['plugin', 'marketplace', 'list', '--json']);
      if (!mps.ok) return { error: mps.err };
      if (!Array.isArray(list.data) || !Array.isArray(mps.data) ||
          list.data.some(p => !nonempty(p?.id)) || mps.data.some(m => !nonempty(m?.name)))
        return { error: 'Unexpected Claude plugin list format' };
      const installed = new Map();
      const details = new Map();
      for (const p of list.data) {
        if ((p.scope || 'user') === 'user') {
          installed.set(p.id, p.id);
          details.set(p.id, p);
        }
      }
      const marketplaces = new Map();
      for (const m of mps.data) marketplaces.set(m.name, sourceString(m));
      return { installed, marketplaces, details };
    },
    addMarketplace: (bin, source) => run(bin, ['plugin', 'marketplace', 'add', claudeSource(source)]),
    install: (bin, id) => run(bin, ['plugin', 'install', id, '--scope', 'user']),
    uninstall: (bin, id) => run(bin, ['plugin', 'uninstall', id, '--scope', 'user']),
  },
  codex: {
    key: (id) => id,
    state(bin, agent) {
      const installed = new Map();
      const details = new Map();
      const marketplaces = new Map();
      const { sources, pluginMps } = readCodexConfig();
      const protectedMps = new Set((agent && agent.protectMarketplaces) || []);

      // Prefer marketplace list + per-marketplace `plugin list -m <mp> --json`:
      // an unfiltered `codex plugin list` queries remote app-owned marketplaces
      // (such as openai-curated-remote), which can stall until timeout even
      // though those marketplaces are protected and never touched by agentgear.
      const mps = runJson(bin, ['plugin', 'marketplace', 'list', '--json']);
      if (mps.ok) {
        if (!Array.isArray(mps.data?.marketplaces) || mps.data.marketplaces.some(m => !nonempty(m?.name)))
          return { error: 'Unexpected Codex marketplace list format' };
        for (const m of mps.data.marketplaces) {
          const src = (m.marketplaceSource && m.marketplaceSource.source) || sources[m.name] || '';
          marketplaces.set(m.name, src);
        }
        for (const [name, src] of Object.entries(sources)) if (!marketplaces.has(name)) marketplaces.set(name, src);

        const toQuery = [...new Set([...marketplaces.keys(), ...pluginMps])].filter((mp) => !protectedMps.has(mp));
        for (const mp of toQuery) {
          const list = runJson(bin, ['plugin', 'list', '-m', mp, '--json']);
          if (!list.ok) return { error: list.err };
          if (!Array.isArray(list.data?.installed) || list.data.installed.some(p => !nonempty(p?.pluginId)))
            return { error: 'Unexpected Codex plugin list format' };
          for (const p of list.data.installed) {
            if (p.installed === false) continue;
            installed.set(p.pluginId, p.pluginId);
            details.set(p.pluginId, p);
            if (p.marketplaceName && p.marketplaceSource && p.marketplaceSource.source && !marketplaces.get(p.marketplaceName))
              marketplaces.set(p.marketplaceName, p.marketplaceSource.source);
          }
        }
        return { installed, marketplaces, details };
      }

      // Fallback for older Codex CLIs that lack `plugin marketplace list --json`.
      const list = runJson(bin, ['plugin', 'list', '--json', '--available']);
      if (!list.ok) return { error: list.err };
      if (!Array.isArray(list.data?.installed) || !Array.isArray(list.data.available ?? []))
        return { error: 'Unexpected Codex plugin list format' };
      const rows = [...list.data.installed, ...(list.data.available ?? [])];
      for (const p of rows) {
        if (!p || typeof p.pluginId !== 'string') continue;
        if (p.marketplaceName && !marketplaces.has(p.marketplaceName))
          marketplaces.set(p.marketplaceName, (p.marketplaceSource && p.marketplaceSource.source) || sources[p.marketplaceName] || '');
        if (p.installed) {
          installed.set(p.pluginId, p.pluginId);
          details.set(p.pluginId, p);
        }
      }
      for (const [name, src] of Object.entries(sources)) if (!marketplaces.has(name)) marketplaces.set(name, src);
      return { installed, marketplaces, details };
    },
    addMarketplace: (bin, source) => run(bin, ['plugin', 'marketplace', 'add', source]),
    install: (bin, id) => run(bin, ['plugin', 'add', id]),
    uninstall: (bin, id) => run(bin, ['plugin', 'remove', id]),
  },
  antigravity: {
    key: (id) => splitId(id).name,
    state(bin) {
      const list = runJson(bin, ['plugin', 'list', '--json']);
      if (!list.ok) return { error: list.err };
      const installed = new Map();
      const details = new Map();
      if (!Array.isArray(list.data) || list.data.some(p => !nonempty(p?.name)))
        return { error: 'Unexpected Antigravity plugin list format' };
      for (const p of list.data) {
        installed.set(p.name, null);
        details.set(p.name, p);
      }
      return { installed, marketplaces: null, details }; // installs from a folder, not a marketplace
    },
    // agy cannot add a Claude-format marketplace, but converts a Claude-format
    // plugin folder on install — so install from our own clone of the marketplace
    install(bin, id, ctx) {
      const dir = ctx.pluginDir(id);
      if (!dir.ok) return dir;
      return run(bin, ['plugin', 'install', dir.path]);
    },
    uninstall: (bin, id) => run(bin, ['plugin', 'uninstall', splitId(id).name]),
  },
};

/* ── marketplace clones (for agents that install from a folder) ────────── */

const cacheRoot = () => {
  const x = process.env.XDG_CACHE_HOME;
  return path.join(x && path.isAbsolute(x) ? x : path.join(HOME, '.cache'), 'agentgear', 'marketplaces');
};

/** owner/repo[@ref] → { url, ref } ; anything else is passed to git as is */
function gitTarget(source) {
  const gh = source.match(/^([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:@(.+))?$/);
  if (gh) return { url: `https://github.com/${gh[1]}/${gh[2]}.git`, ref: gh[3] };
  return { url: source };
}

/** Claude clones `owner/repo` over SSH, which fails on a machine without a GitHub key — hand it the HTTPS URL */
function claudeSource(source) {
  if (existsResolved(expandTilde(source))) return source; // a local folder that happens to look like owner/repo
  const { url, ref } = gitTarget(source);
  if (url === source) return source;
  return ref ? `${url}#${ref}` : url;
}

function makeCtx(src) {
  const dirs = new Map(); // one clone/pull per marketplace per run
  const marketplaceDir = (mp) => {
    if (dirs.has(mp)) return dirs.get(mp);
    const source = src.marketplaces[mp];
    let res;
    if (!source) res = { ok: false, err: `marketplace "${mp}" has no source in the plugin list` };
    else {
      const local = expandTilde(source);
      if (existsResolved(local) && fs.statSync(local).isDirectory()) res = { ok: true, path: local };
      else {
        const dir = path.join(cacheRoot(), mp.replace(/[^\w.-]/g, '_'));
        const { url, ref } = gitTarget(source);
        const marker = path.join(dir, '.git', 'agentgear-source');
        const wantSpec = `${url}\n${ref || ''}`;
        if (existsResolved(path.join(dir, '.git'))) {
          let same = false;
          if (existsResolved(marker)) {
            same = fs.readFileSync(marker, 'utf8') === wantSpec;
          } else if (!ref) {
            const cur = run('git', ['-C', dir, 'remote', 'get-url', 'origin']);
            same = cur.ok && cur.out.trim() === url;
          }
          if (!same) fs.rmSync(dir, { recursive: true, force: true });
        }
        if (existsResolved(path.join(dir, '.git'))) {
          run('git', ['-C', dir, 'pull', '--ff-only', '-q']); // stale clone still installs
          try {
            fs.writeFileSync(marker, wantSpec);
          } catch {}
          res = { ok: true, path: dir };
        } else {
          ensureDir(path.dirname(dir));
          const r = run('git', ['clone', '-q', '--depth', '1', ...(ref ? ['--branch', ref] : []), url, dir]);
          if (r.ok) {
            try {
              fs.writeFileSync(marker, wantSpec);
            } catch {}
            res = { ok: true, path: dir };
          } else {
            res = { ok: false, err: r.err };
          }
        }
      }
    }
    dirs.set(mp, res);
    return res;
  };
  const pluginDir = (id) => {
    const { name, mp } = splitId(id);
    const m = marketplaceDir(mp);
    if (!m.ok) return m;
    let doc;
    try {
      doc = JSON.parse(fs.readFileSync(path.join(m.path, '.claude-plugin', 'marketplace.json'), 'utf8'));
    } catch {
      return { ok: false, err: `no .claude-plugin/marketplace.json in marketplace "${mp}"` };
    }
    try {
      const entry = marketplaceEntry(doc, name);
      const root = fs.realpathSync(m.path);
      const dir = fs.realpathSync(path.join(root, entry.relative));
      if (dir !== root && !dir.startsWith(root + path.sep)) throw new Error('Plugin directory is outside its marketplace');
      return { ok: true, path: dir };
    } catch (e) {
      return { ok: false, err: e.message };
    }
  };
  return { pluginDir };
}

/* ── shared helpers ────────────────────────────────────────────────────── */

const padFor = (agents) => Math.max(20, ...agents.map((a) => a.name.length + 1));
const protectedId = (agent, id) => (agent.protectMarketplaces || []).includes(splitId(id).mp);

// The same plugin ID in another config directory is a separate installation.
// Keep the original bookkeeping for default locations only. Resolve existing
// parent directories too, as an install can create the profile itself.
function canonicalDir(dir) {
  const parent = path.dirname(dir);
  return realpathSafe(dir) || (parent === dir ? dir : path.join(canonicalDir(parent), path.basename(dir)));
}

function pluginTargets(cfg) {
  return PLUGIN_AGENTS.map((a) => {
    const bin = findBin(a, cfg);
    const custom = a.id === 'codex' ? codexHomeDir() : a.id === 'claude-code' ? claudeConfigDir() : null;
    const location = custom && canonicalDir(custom);
    const defaultDir = path.join(HOME, a.id === 'codex' ? '.codex' : '.claude');
    const profile = location && location !== canonicalDir(defaultDir) ? location : null;
    return { ...a, bin, profile };
  });
}

function survey(cfg, targets = pluginTargets(cfg)) {
  return targets.map((a) => {
    if (!a.bin) return a;
    const managed = a.profile ? cfg.pluginManagedByProfile?.[a.id]?.[a.profile] : cfg.pluginManagedByAgent?.[a.id];
    return { ...a, managed: new Set(Array.isArray(managed) ? managed.filter(validId) : []), ...ADAPTERS[a.id].state(a.bin, a) };
  });
}

function rememberBins(cfg, agents) {
  if (process.env.AGENTGEAR_PLUGIN_BIN_DIRS) return cfg.pluginBins || {};
  const bins = { ...(cfg.pluginBins || {}) };
  for (const a of agents) if (a.bin) bins[a.id] = a.bin;
  return bins;
}

/* ── commands ──────────────────────────────────────────────────────────── */

export async function pluginSync(options) {
  const t = makeT(resolveLang(options));
  const srcPath = sourcePath(options);
  const src = readSource(srcPath);
  const cfg = loadConfig() || {};
  const quiet = !!options.ifChanged;

  if (!src) {
    // no list = the pillar is off; nothing is ever removed for a missing file
    if (!quiet) console.log(c.dim(`\n  ${t('pNoSource', { path: tildify(srcPath) })}\n`));
    return;
  }
  if (src.invalid) {
    const reason = t('pInvalidSource', { path: tildify(srcPath) });
    console.log(c.yellow(reason));
    options.onFailure?.(reason);
    process.exitCode = 1;
    return;
  }
  // A change of profile or available CLIs also invalidates the previous
  // result. A failed install is not retried on every trigger (a plugin
  // that waits for a trust prompt would fail forever) — doctor reports it, and
  // a manual `plugin sync` retries.
  const targets = pluginTargets(cfg);
  const { hash } = src;
  const scope = JSON.stringify(targets.map(({ id, bin, profile }) => [id, bin, profile]));
  if (quiet && cfg.pluginSync?.hash === hash && cfg.pluginSync.scope === scope) {
    if (!cfg.pluginSync.ok) {
      const reason = t('pLastFailed');
      console.error(reason);
      options.onFailure?.(reason);
      process.exitCode = 1;
    }
    return;
  }

  const dry = !!options.dryRun;
  const managedByAgent = cfg.pluginManagedByAgent && typeof cfg.pluginManagedByAgent === 'object' ? { ...cfg.pluginManagedByAgent } : {};
  const managedByProfile = { ...cfg.pluginManagedByProfile };
  const ids = Object.keys(src.plugins);
  const ctx = makeCtx(src);
  let allOk = true;
  let failures = 0;

  console.log(c.bold(`\n${t('pSyncTitle')}\n`));
  console.log(`  ${t('sourceLabel')}: ${c.cyan(tildify(srcPath))} ${c.dim(t('pCount', { n: ids.length }))}`);
  if (dry) console.log(c.yellow(`  ${t('mDryRun')}`));
  console.log('');

  const agents = survey(cfg, targets);
  const pad = padFor(agents);
  for (const a of agents) {
    if (!a.bin) {
      console.log(`  ${c.dim('○')} ${a.name.padEnd(pad)} ${c.dim(t('notInstalled'))}`);
      continue;
    }
    if (a.error) {
      allOk = false;
      failures++;
      console.log(`  ${c.yellow('!')} ${a.name.padEnd(pad)} ${c.yellow(t('pAgentError', { err: a.error }))}`);
      continue;
    }
    const ad = ADAPTERS[a.id];
    const managed = a.managed;
    const { want, conflicts } = shareState(a, src, ids);
    const added = [];
    const removed = [];
    const failed = [...conflicts].map(([id, other]) => ({ id, err: t('pConflict', { other }) }));

    for (const id of want) {
      if (conflicts.has(id)) continue;
      if (a.installed.has(ad.key(id))) continue; // already there (ours or the user's)
      if (dry) {
        added.push(id);
        continue;
      }
      const { mp } = splitId(id);
      if (a.marketplaces && !a.marketplaces.has(mp)) {
        const source = src.marketplaces[mp];
        const r = source ? ad.addMarketplace(a.bin, source) : { ok: false, err: t('pNoMarketplace', { mp }) };
        if (!r.ok) {
          failed.push({ id, err: r.err });
          continue;
        }
        a.marketplaces.set(mp, source);
      }
      const r = ad.install(a.bin, id, ctx);
      if (r.ok) {
        managed.add(id);
        added.push(id);
      } else failed.push({ id, err: r.err });
    }

    for (const id of [...managed]) {
      if (want.includes(id)) continue;
      if (!a.installed.has(ad.key(id))) {
        managed.delete(id); // already gone
        continue;
      }
      if (want.some((x) => ad.key(x) === ad.key(id))) continue; // never remove another marketplace's same-name plugin
      if (dry) {
        removed.push(id);
        continue;
      }
      const r = ad.uninstall(a.bin, id);
      if (r.ok) {
        managed.delete(id);
        removed.push(id);
      } else failed.push({ id, err: r.err });
    }

    if (!dry) {
      const ids = [...managed].sort();
      if (a.profile) managedByProfile[a.id] = { ...managedByProfile[a.id], [a.profile]: ids };
      else managedByAgent[a.id] = ids;
    }
    if (failed.length) allOk = false;
    failures += failed.length;
    const bits = [];
    if (added.length) bits.push(c.green(t('pInstalled', { n: added.length })));
    if (removed.length) bits.push(c.red(t('pRemoved', { n: removed.length })));
    if (failed.length) bits.push(c.yellow(t('pFailed', { n: failed.length })));
    if (!bits.length) bits.push(c.dim(t('wUpToDate')));
    console.log(`  ${failed.length ? c.yellow('!') : c.green('●')} ${a.name.padEnd(pad)} ${bits.join(', ')}`);
    if (dry) {
      for (const id of added) console.log(`    + ${id}`);
      for (const id of removed) console.log(`    - ${id}`);
    }
    for (const f of failed) console.log(`  ${' '.repeat(pad + 2)}${c.yellow(t('pFailedLine', { id: f.id, err: f.err }))}`);
  }

  if (!dry) {
    saveConfig({
      ...cfg,
      pluginManagedByAgent: managedByAgent,
      pluginManagedByProfile: managedByProfile,
      pluginBins: rememberBins(cfg, agents),
      pluginSync: { hash, scope, ok: allOk, at: new Date().toISOString() },
    });
  }
  if (dry) console.log(`\n  ${c.green(t('mDryDone'))}\n`);
  else if (allOk) console.log(`\n  ${c.green(t('pSynced', { n: ids.length }))}\n`);
  else console.log(`\n  ${c.yellow(t('pSyncedFailed', { n: ids.length, m: failures }))}\n`);
  if (!allOk) {
    options.onFailure?.(t('pSyncedFailed', { n: ids.length, m: failures }));
    process.exitCode = 1;
  }
}

export async function pluginStatus(options) {
  const t = makeT(resolveLang(options));
  const srcPath = sourcePath(options);
  const src = readSource(srcPath);
  const ids = src && !src.invalid ? Object.keys(src.plugins) : [];
  const cfg = loadConfig() || {};

  console.log(c.bold(`\n${t('pStatusTitle')}\n`));
  console.log(`  ${t('sourceLabel')} : ${c.cyan(tildify(srcPath))} ${c.dim(t('pCount', { n: ids.length }))}`);
  if (!src) console.log(c.yellow('  ' + t('pSourceMissing')));
  if (src && src.invalid) {
    console.log(c.yellow('  ' + t('pInvalidSource', { path: tildify(srcPath) })));
    process.exitCode = 1;
    return;
  }
  console.log('');

  const agents = survey(cfg);
  const pad = padFor(agents);
  for (const a of agents) {
    if (!a.bin) {
      console.log(`  ${c.dim('○')} ${a.name.padEnd(pad)} ${c.dim(t('notInstalled'))}`);
      continue;
    }
    if (a.error) {
      console.log(`  ${c.yellow('!')} ${a.name.padEnd(pad)} ${c.yellow(t('pAgentError', { err: a.error }))}`);
      continue;
    }
    const s = shareState(a, src, ids);
    const parts = [c.green(t('pPresent', { n: s.present }))];
    if (s.missing.length) parts.push(c.yellow(t('pMissing', { n: s.missing.length })));
    if (s.unshared.length) parts.push(c.dim(t('pUnshared', { n: s.unshared.length })));
    console.log(`  ${s.conflicts.size ? c.yellow('!') : c.green('●')} ${a.name.padEnd(pad)} ${parts.join(', ')}`);
    for (const [id, other] of s.conflicts) console.log(c.yellow(`    ${id}: ${t('pConflict', { other })}`));
  }
  console.log('');
}

/** For one surveyed agent: shared plugins present/missing, and installed ones not in the list. */
function shareState(a, src, ids) {
  const ad = ADAPTERS[a.id];
  const want = ids.filter((id) => !protectedId(a, id) && !((src.plugins[id].skip || []).includes(a.id)));
  // agy only reports bare names. An existing managed copy from a different
  // marketplace, or two simultaneous requests for one name, cannot be resolved safely.
  const conflicts = new Map();
  if (a.id === 'antigravity') {
    const byName = new Map();
    for (const id of a.managed) if (a.installed.has(ad.key(id))) byName.set(ad.key(id), id);
    for (const id of want) {
      const key = ad.key(id);
      const other = byName.get(key);
      if (other && other !== id) {
        conflicts.set(id, other);
        if (want.includes(other)) conflicts.set(other, id);
      } else byName.set(key, id);
    }
  }
  const missing = want.filter((id) => !conflicts.has(id) && !a.installed.has(ad.key(id)));
  const sharedKeys = new Set(ids.map((id) => ad.key(id)));
  const unshared = a.marketplaces
    ? [...a.installed.keys()].filter((k) => !sharedKeys.has(k) && !protectedId(a, k))
    : [];
  return { want, conflicts, present: want.length - missing.length - conflicts.size, missing, unshared };
}

/** The plugins the agents have that `src` does not share yet; `skipped` lack a known source. */
function collectImports(src, agents) {
  const added = [];
  const skipped = [];
  const seen = new Set(Object.keys(src.plugins));
  for (const a of agents) {
    if (!a.bin || a.error || !a.marketplaces) continue; // agy keeps no marketplace to share from
    for (const id of a.installed.keys()) {
      if (protectedId(a, id) || seen.has(id)) continue;
      const { mp } = splitId(id);
      const source = src.marketplaces[mp] || a.marketplaces.get(mp);
      if (!validId(id) || !nonempty(source) || source.startsWith('-')) {
        skipped.push({ id, agent: a.id });
        continue;
      }
      seen.add(id);
      added.push({ id, agent: a.id, mp, source });
    }
  }
  return { added, skipped };
}

function applyImports(src, entries) {
  for (const x of entries) {
    src.marketplaces[x.mp] = src.marketplaces[x.mp] || x.source;
    src.plugins[x.id] = {};
  }
}

export async function pluginImport(options, ids = []) {
  const t = makeT(resolveLang(options));
  const srcPath = sourcePath(options);
  const dry = !!options.dryRun;
  const existing = readSource(srcPath);
  if (existing && existing.invalid) {
    console.log(c.yellow(`\n  ${t('pInvalidSource', { path: tildify(srcPath) })}\n`));
    process.exitCode = 1;
    return;
  }
  const src = existing || { raw: null, marketplaces: {}, plugins: {} };
  const cfg = loadConfig() || {};

  console.log(c.bold(`\n${t('pImportTitle')}\n`));
  const agents = survey(cfg);
  const found = collectImports(src, agents);
  const skipped = found.skipped;
  const added = ids.length ? pickByValue(found.added, ids.join(','), t) : found.added;
  applyImports(src, added);
  if (!dry) saveConfig({ ...cfg, pluginBins: rememberBins(cfg, agents) }); // for the watcher's bare PATH
  for (const x of added) console.log(`  ${c.green('+')} ${x.id} ${c.dim(`(${x.agent})`)}`);
  for (const x of skipped) console.log(`  ${c.yellow('!')} ${t('pNoSourceFor', { id: x.id, agent: x.agent })}`);
  if (!added.length) console.log(`  ${c.dim(t('pImportNothing'))}`);

  if (dry) {
    console.log(c.yellow(`\n  ${t('mDryRun')}\n`));
    return;
  }
  if (!added.length) {
    console.log('');
    return;
  }
  writeSource(srcPath, src);
  console.log(`\n  ${c.green(t('pImported', { n: added.length, path: tildify(srcPath) }))}`);
  console.log(c.dim(`  ${t('pImportNext')}\n`));
}

/**
 * What init can offer to share: the plugins the agents have that are not shared
 * yet. null when there is nothing to offer or fewer than two agents to share
 * between. onSurvey() runs just before the (possibly slow) agent survey.
 */
async function pluginOffer(onSurvey = () => {}) {
  const existing = readSource(PLUGIN_SOURCE);
  if (existing && existing.invalid) return null; // doctor reports it
  const cfg = loadConfig() || {};
  if (PLUGIN_AGENTS.filter((a) => findBin(a, cfg)).length < 2) return null;
  onSurvey();
  const agents = survey(cfg);
  if (agents.filter((a) => a.bin && !a.error).length < 2) return null;
  const src = existing || { raw: null, marketplaces: {}, plugins: {} };
  const { added } = collectImports(src, agents);
  return added.length ? { added, src, agents, cfg } : null;
}

/** For `init --plan`: the plugins init would offer, as { id, agent }. */
export async function plannedPluginOffer() {
  const offer = await pluginOffer();
  return offer ? offer.added.map(({ id, agent }) => ({ id, agent })) : [];
}

/** Pick from `offered` by a --share-plugins value: all, none, or comma-separated ids. */
function pickByValue(offered, value, t) {
  const v = value.trim();
  if (v === 'all') return offered;
  if (v === 'none') return [];
  const want = v.split(',').map((x) => x.trim()).filter(Boolean);
  for (const id of want)
    if (!offered.some((x) => x.id === id)) console.log(c.yellow(`  ! ${t('pNotOffered', { id })}`));
  return offered.filter((x) => want.includes(x.id));
}

/**
 * init's offer, as a checklist (all ticked); the ones left ticked are shared.
 * --share-plugins answers it without asking (an agent running init for the user
 * asks in its own UI first); `-y` shares them all, like init's other questions;
 * without a terminal they are only listed.
 */
export async function offerPluginImport(options) {
  const t = makeT(resolveLang(options));
  // asking every agent can take a while (a CLI may refresh its marketplaces first)
  const offer = await pluginOffer(() => console.log(c.dim(`\n  ${t('pInitChecking')}`)));
  if (!offer) return;
  const { added, src, agents, cfg } = offer;

  const label = (x) => `${x.id} ${c.dim(`(${x.agent})`)}`;
  let picked;
  if (options.sharePlugins !== undefined || options.yes) {
    console.log(c.bold(`\n  ${t('pInitFound', { n: added.length })}`));
    for (const x of added) console.log(`    ${c.green('+')} ${label(x)}`);
    picked = options.sharePlugins !== undefined ? pickByValue(added, options.sharePlugins, t) : added;
  } else {
    const title = c.bold(`\n  ${t('pInitPick', { n: added.length })}`);
    picked = (await checklist(title, added.map(label), { hint: t('pickHint') })).map((i) => added[i]);
  }
  if (!picked.length) {
    console.log(c.dim(`  ${t('pInitSkipped')}`));
    return;
  }
  applyImports(src, picked);
  writeSource(PLUGIN_SOURCE, src);
  saveConfig({ ...cfg, pluginBins: rememberBins(cfg, agents) });
  console.log(c.green(`  ${t('pImported', { n: picked.length, path: tildify(PLUGIN_SOURCE) })}`));
  console.log(c.dim(`  ${t('pImportNext')}`));
}

export async function pluginAdd(options, id, on) {
  const t = makeT(resolveLang(options));
  const srcPath = sourcePath(options);
  const { mp } = id ? splitId(id) : {};
  if (!validId(id) || (on && options.from !== undefined && (!nonempty(options.from) || options.from.startsWith('-')))) {
    console.log(c.yellow(`\n  ${t(on ? 'pAddUsage' : 'pRemoveUsage')}\n`));
    process.exitCode = 1;
    return;
  }
  const existing = readSource(srcPath);
  if (existing && existing.invalid) {
    console.log(c.yellow(`\n  ${t('pInvalidSource', { path: tildify(srcPath) })}\n`));
    process.exitCode = 1;
    return;
  }
  const src = existing || { raw: null, marketplaces: {}, plugins: {} };
  if (on) {
    if (options.from) src.marketplaces[mp] = options.from;
    if (!src.marketplaces[mp]) {
      console.log(c.yellow(`\n  ${t('pNeedFrom', { mp })}\n`));
      process.exitCode = 1;
      return;
    }
    src.plugins[id] = src.plugins[id] || {};
  } else {
    if (!(id in src.plugins)) {
      console.log(c.dim(`\n  ${t('pNotListed', { id })}\n`));
      return;
    }
    delete src.plugins[id];
  }
  if (options.dryRun) {
    console.log(`\n  ${on ? '+' : '-'} ${id}\n  ${c.yellow(t('mDryRun'))}\n`);
    return;
  }
  writeSource(srcPath, src);
  console.log(`\n  ${c.green(t(on ? 'pAdded' : 'pDropped', { id }))}`);
  console.log(c.dim(`  ${t('pImportNext')}\n`));
}

/**
 * Doctor section: a shared plugin missing from an agent is a problem; a plugin
 * an agent has that is not shared is only a hint (it may be meant for that agent
 * alone). Skipped entirely while no agent has a plugin CLI.
 */
export async function pluginDoctorSection({ ok, warn, note, t }) {
  const src = readSource(PLUGIN_SOURCE);
  if (src && src.invalid) {
    warn(t('pInvalidSource', { path: tildify(PLUGIN_SOURCE) }));
    return;
  }
  const ids = src ? Object.keys(src.plugins) : [];
  for (const a of survey(loadConfig() || {})) {
    if (!a.bin) continue;
    if (a.error) {
      note(t('dPluginAgentError', { id: a.id, err: a.error }));
      continue;
    }
    const s = shareState(a, src || { plugins: {} }, ids);
    for (const [id, other] of s.conflicts) warn(`${a.id}: ${id}: ${t('pConflict', { other })}`);
    for (const id of s.missing) warn(t('dPluginMissing', { id: a.id, plugin: id }));
    if (ids.length && !s.missing.length && !s.conflicts.size) ok(t('dPluginsOk', { id: a.id, n: s.present }));
    if (s.unshared.length) note(t('dPluginUnshared', { id: a.id, n: s.unshared.length, names: s.unshared.join(', ') }));
  }
}

export async function plugin(options, sub, ...args) {
  const t = makeT(resolveLang(options));
  const arg = args[0];
  if (sub === 'sync') return pluginSync(options);
  if (sub === 'status') return pluginStatus(options);
  if (sub === 'versions' || sub === 'update') {
    if (args.length > 1 || (sub === 'update' && !arg)) {
      console.log(t('pVersionsUsage'));
      process.exitCode = 1;
      return;
    }
    const file = sourcePath(options);
    const src = readSource(file);
    if (!src || src.invalid || (arg && !Object.hasOwn(src.plugins, arg))) {
      console.log(src?.invalid ? t('pInvalidSource', { path: tildify(file) }) : arg ? t('pNotListed', { id: arg }) : t('pNoSource', { path: tildify(file) }));
      if (src?.invalid || arg) process.exitCode = 1;
      return;
    }
    const ids = Object.keys(src.plugins);
    return pluginUpdates({
      ids: arg ? [arg] : ids, src, agents: survey(loadConfig() || {}), update: sub === 'update', dry: options.dryRun,
      t, run, gitTarget, splitId, agentState: (a) => ADAPTERS[a.id].state(a.bin, a),
      shareState: (a) => shareState(a, src, ids),
    });
  }
  if (sub === 'import') return pluginImport(options, args);
  if (sub === 'add') return pluginAdd(options, arg, true);
  if (sub === 'remove') return pluginAdd(options, arg, false);
  console.log(t('pUsage'));
}
