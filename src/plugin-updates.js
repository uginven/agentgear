import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { expandTilde } from './core.js';
import { HOME, codexHomeDir } from './registry.js';

export function marketplaceEntry(doc, name) {
  const entry = doc.plugins?.find((p) => p?.name === name);
  if (!entry) throw new Error(`Plugin "${name}" is missing from the marketplace`);
  const src = entry.source;
  const rel = typeof src === 'string' ? src : ['local', 'directory'].includes(src?.source) ? src.path : null;
  if (typeof rel !== 'string' || !rel) throw new Error(`"${name}" is hosted outside its marketplace`);
  const root = !rel.startsWith('./') && doc.metadata?.pluginRoot || '';
  if (typeof root !== 'string' || path.isAbsolute(root) || path.isAbsolute(rel)) throw new Error('Expected a relative plugin directory');
  const relative = path.normalize(path.join(root, rel));
  if (relative.split(path.sep).some((part) => ['..', '.git'].includes(part))) throw new Error('Plugin directory is outside its marketplace');
  return { relative, version: entry.version };
}

function readJson(file) {
  if (!fs.lstatSync(file).isFile()) throw new Error(`Expected a regular file: ${path.basename(file)}`);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

// A path-stable digest of the installed payload also works when neither the
// plugin author nor the native CLI supplies a version.
function fingerprint(dir, omit = new Set()) {
  if (!fs.lstatSync(dir).isDirectory()) throw new Error('Expected a plugin directory');
  const hash = crypto.createHash('sha256');
  function visit(folder, prefix) {
    for (const name of fs.readdirSync(folder).sort()) {
      const relative = prefix + name;
      if (name === '.git' || omit.has(relative)) continue;
      const full = path.join(folder, name);
      const stat = fs.lstatSync(full);
      if (stat.isDirectory()) {
        visit(full, relative + '/');
      } else if (stat.isFile()) {
        hash.update(`${relative}\0${stat.size}\0`);
        hash.update(fs.readFileSync(full));
      } else {
        throw new Error(`Cannot compare a linked or special file: ${relative}`);
      }
    }
  }
  visit(dir, '');
  return hash.digest('hex');
}

function checked(run, bin, args) {
  const result = run(bin, args);
  if (!result.ok) {
    // Git and native CLIs may echo credentials embedded in URLs or paths.
    const reason = /timed out/i.test(result.err) ? 'timeout' : /authentication|permission denied|403|401/i.test(result.err) ? 'access denied' : 'command failed';
    const operation = bin === 'git' ? 'Git marketplace lookup' : `${path.basename(bin)} ${args.slice(0, 2).join(' ')}`;
    throw new Error(`${operation} (${reason})`);
  }
  return result.out.trim();
}

function localDirectory(source) {
  if (!source) return null;
  const local = expandTilde(source);
  return fs.statSync(local, { throwIfNoEntry: false })?.isDirectory() ? fs.realpathSync(local) : null;
}

// Inspect only the selected plugin from a fresh, disposable marketplace clone.
// The native agent's marketplace and the watcher's cache both stay untouched.
function sourcePayload({ src, id, splitId, gitTarget, run, temp }) {
  const { name, mp } = splitId(id);
  const source = src.marketplaces[mp];
  if (!source) throw new Error(`Marketplace "${mp}" has no source`);
  const git = (...args) => checked(run, 'git', args);
  let root = localDirectory(source);
  const clone = !root;
  let revision;
  let doc;
  if (clone) {
    const target = gitTarget(source);
    root = fs.realpathSync(fs.mkdtempSync(path.join(temp, 'market-')));
    git('clone', '--quiet', '--depth', '1', '--no-checkout', '--filter=blob:none', ...(target.ref ? ['--branch', target.ref] : []), '--', target.url, root);
    revision = git('-C', root, 'rev-parse', 'HEAD');
    doc = JSON.parse(git('-C', root, 'show', 'HEAD:.claude-plugin/marketplace.json'));
  } else {
    doc = readJson(path.join(root, '.claude-plugin', 'marketplace.json'));
  }
  if (doc.name !== mp) throw new Error(`Expected marketplace "${mp}" but found "${doc.name}"`);
  const { relative, version } = marketplaceEntry(doc, name);
  if (clone) git('--literal-pathspecs', '-C', root, 'checkout', '--quiet', 'HEAD', '--', relative);
  const dir = fs.realpathSync(path.join(root, relative));
  if (dir !== root && !dir.startsWith(root + path.sep)) throw new Error('Plugin directory is outside its marketplace');
  // Perform all containment/type checks before invoking a native installer.
  const digest = fingerprint(dir);
  const manifestFile = path.join(dir, '.claude-plugin', 'plugin.json');
  const manifest = fs.existsSync(manifestFile) ? readJson(manifestFile) : {};
  if (manifest.name && manifest.name !== name) throw new Error(`Plugin manifest names "${manifest.name}", expected "${name}"`);
  return { dir, digest, version: manifest.version || version, revision, source, local: !clone };
}

function installDetails(a, row, name, mp, target) {
  let dir = row.installPath || row.path;
  if (a.id === 'codex') {
    // The list can already describe an upgraded marketplace version. Read the
    // installed cache, not the version or source path advertised by that list.
    const cache = path.join(codexHomeDir() || path.join(HOME, '.codex'), 'plugins', 'cache', mp, name);
    if (!fs.existsSync(cache)) return null;
    const dirs = fs.readdirSync(cache, { withFileTypes: true })
      .filter((d) => d.isDirectory() && fs.readdirSync(path.join(cache, d.name)).length)
      .map((d) => path.join(cache, d.name));
    const native = row.installedPath || row.installPath;
    const selected = dirs.find((p) => native && fs.realpathSync(p) === path.resolve(native)) ||
      dirs.find((p) => path.basename(p) === row.version) || (dirs.length === 1 && dirs[0]);
    if (!selected) return null;
    dir = selected;
  }
  if (typeof dir !== 'string' || !path.isAbsolute(dir) || !fs.existsSync(dir)) return null;
  const omit = new Set();
  if (a.id === 'codex' && !fs.existsSync(path.join(target.dir, '.codex-marketplace-install.json'))) omit.add('.codex-marketplace-install.json');
  if (a.id === 'antigravity' && !fs.existsSync(path.join(target.dir, 'plugin.json'))) omit.add('plugin.json');
  const digest = fingerprint(dir, omit);
  const manifest = path.join(dir, '.claude-plugin', 'plugin.json');
  const version = fs.existsSync(manifest) ? readJson(manifest).version : row.version;
  return { version: version === 'local' ? null : version, digest };
}

function sourceKey(source, gitTarget) {
  const local = localDirectory(source);
  if (local) return local;
  if (!source) return '';
  const { url, ref } = gitTarget(source);
  return url.replace(/\.git\/?$/, '').replace(/\/$/, '') + (ref ? '#' + ref : '');
}

function plainOlder(target, installed) {
  if (![target, installed].every((v) => typeof v === 'string' && /^\d+\.\d+\.\d+$/.test(v))) return false;
  const a = target.split('.').map(BigInt);
  const b = installed.split('.').map(BigInt);
  const i = a.findIndex((n, index) => n !== b[index]);
  return i >= 0 && a[i] < b[i];
}

function refreshAgent({ a, id, row, target, mp, run, agentState, t, temp }) {
  if (a.id === 'antigravity') {
    // A marketplace can expose a plugin at its repository root. Stage only the
    // payload, excluding Git's internal files from a converted agy installation.
    const staged = fs.mkdtempSync(path.join(temp, 'plugin-'));
    fs.cpSync(target.dir, staged, { recursive: true, filter: (p) => path.basename(p) !== '.git' });
    checked(run, a.bin, ['plugin', 'install', staged]);
  } else if (a.id === 'codex') {
    if (!target.local) {
      checked(run, a.bin, ['plugin', 'marketplace', 'upgrade', mp]);
      row = agentState(a).details?.get(id);
    }
    const ignore = fs.existsSync(path.join(target.dir, '.codex-marketplace-install.json')) ? new Set() : new Set(['.codex-marketplace-install.json']);
    if (!row?.source?.path || fingerprint(row.source.path, ignore) !== target.digest) throw new Error(t('pSourceMoved'));
    checked(run, a.bin, ['plugin', 'add', id]);
  } else {
    checked(run, a.bin, ['plugin', 'update', id, '--scope', 'user']);
  }
}

export function pluginUpdates({ ids, src, agents, update, dry, t, run, gitTarget, splitId, agentState, shareState }) {
  let eligible = 0;
  let failed = false;
  if (update && dry) console.log(t('mDryRun'));
  if (!ids.length) { console.log(t('pCount', { n: 0 })); return; }
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'agentgear-plugin-check-'));
  try {
    for (const id of ids) {
      console.log(id);
      let target;
      try {
        target = sourcePayload({ src, id, splitId, gitTarget, run, temp });
        console.log(`  ${t('pUpstream')}  ${target.version || t('pVersionMissing')}  ${target.digest.slice(0, 12)}${target.revision ? '  git ' + target.revision.slice(0, 12) : ''}`);
      } catch (err) {
        console.log(`  ! ${err.message}`);
        failed = true;
        continue;
      }
      const { name, mp } = splitId(id);
      for (const a of agents) {
        const line = (message) => console.log(`  ${a.name}  ${message}`);
        if (!a.bin) { line(t('notInstalled')); continue; }
        if (a.error) { line(a.error); failed = true; continue; }
        const plan = shareState(a);
        if (!plan.want.includes(id)) continue;
        if (plan.conflicts.has(id)) { line(t('pConflict', { other: plan.conflicts.get(id) })); failed = true; continue; }
        const key = a.id === 'antigravity' ? name : id;
        const row = a.details.get(key);
        if (!row) { line(t('notInstalled')); continue; }
        try {
          const current = installDetails(a, row, name, mp, target);
          if (!current) throw new Error(t('pUnknownInstall'));
          const same = current.digest === target.digest;
          const state = `${current.version || t('pVersionMissing')}  ${current.digest.slice(0, 12)}  ${t(same ? 'pCurrent' : 'pDiffers')}`;
          const managed = a.managed.has(id);
          if (!managed || row.enabled === false) { line(`${state}  (${t(managed ? 'pDisabled' : 'pUnmanaged')})`); continue; }
          eligible++;
          if (same || !update) { line(state); continue; }
          if (plainOlder(target.version, current.version)) throw new Error(t('pSourceNewer'));
          if (a.marketplaces && sourceKey(a.marketplaces.get(mp), gitTarget) !== sourceKey(target.source, gitTarget)) throw new Error(t('pWrongSource'));
          if (dry) { line(`${state}  → ${t('pWouldUpdate')}`); continue; }
          refreshAgent({ a, id, row, target, mp, run, agentState, t, temp });
          const afterRow = agentState(a).details?.get(key);
          const after = afterRow && installDetails(a, afterRow, name, mp, target);
          if (!after || after.digest !== target.digest || afterRow.enabled === false) throw new Error(t('pUpdateFailed'));
          line(`${state}  → ${t('pUpdated')}`);
        } catch (err) {
          line(`! ${err.message}`);
          failed = true;
        }
      }
    }
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
  if (update && !eligible) { console.log(t('pNothingToUpdate')); failed = true; }
  if (failed) process.exitCode = 1;
}
