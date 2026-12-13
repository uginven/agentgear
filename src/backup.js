import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { CONFIG_PATH, HOME, expandTilde, loadConfig, tildify } from './core.js';
import { AGENTS, CLI_AGENTS, CLI_SOURCE, INSTRUCTIONS_SOURCE, MCP_AGENTS, MCP_SOURCE, PLUGIN_SOURCE } from './registry.js';
import { localSourcePath } from './mcp.js';
import { makeT, resolveLang } from './i18n.js';

const state = process.env.XDG_STATE_HOME;
const root = path.join(state && path.isAbsolute(state) ? state : path.join(HOME, '.local', 'state'), 'agentgear', 'backups');
const idPattern = /^\d{8}T\d{9}Z-[a-f0-9]{32}$/;
const hash = (data) => createHash('sha256').update(data).digest('hex');
function fail(key, file) {
  throw Object.assign(new Error(key), { key, file });
}

// Never follow a link in the destination, the snapshot or any of their parents.
// HOME itself is a trusted anchor (e.g. macOS temp homes can be under /var).
function inspect(file, directory = false) {
  const base = file.startsWith(HOME + path.sep) ? HOME : path.parse(file).root;
  const parts = path.relative(base, file).split(path.sep);
  let current = base;
  let stat;
  for (const [i, part] of parts.entries()) {
    current = path.join(current, part);
    stat = fs.lstatSync(current, { throwIfNoEntry: false });
    if (!stat) return null;
    const needsDir = i < parts.length - 1 || directory;
    if (needsDir ? !stat.isDirectory() : !stat.isFile()) fail('bUnsafe', current);
  }
  return stat;
}

function scope(options) {
  const legacy = path.join(path.dirname(path.dirname(CONFIG_PATH)), 'agent-skills-link', 'config.json');
  inspect(CONFIG_PATH);
  inspect(legacy);
  const skills = options.source ? expandTilde(options.source) :
    loadConfig()?.source || AGENTS.find((a) => a.preferredSource).dir;
  const shared = path.dirname(MCP_SOURCE);
  const files = [...new Set([
    CONFIG_PATH, legacy, path.join(shared, '.skill-lock.json'), MCP_SOURCE, localSourcePath(MCP_SOURCE),
    CLI_SOURCE, INSTRUCTIONS_SOURCE, PLUGIN_SOURCE, ...[...MCP_AGENTS, ...CLI_AGENTS].map((a) => a.file),
  ])];
  if (typeof skills !== 'string' || !path.isAbsolute(skills) ||
      [shared, path.resolve(skills)].some((p) => p === path.parse(p).root ||
        root === p || root.startsWith(p + path.sep) || p.startsWith(root + path.sep)))
    fail('bUnsafe');
  return { skills: path.resolve(skills), files };
}

// Include skill assets and executable scripts. Per-agent links, built-ins, Git
// history and installed plugin caches are outside this settings snapshot.
function* inventory({ skills, files }) {
  for (const file of files) if (inspect(file)) yield file;
  function* walk(dir) {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      if (item.name.toLowerCase() === '.git' || (dir === skills && item.name.startsWith('.'))) continue;
      const file = path.join(dir, item.name);
      if (item.isDirectory()) yield* walk(file);
      else if (!item.isFile()) fail('bUnsafe', file);
      else if (dir !== skills) yield file;
    }
  }
  if (inspect(skills, true)) yield* walk(skills);
}

function store(profile, changes = []) {
  const existing = inspect(root, true);
  if (existing && process.getuid && (existing.uid !== process.getuid() || (existing.mode & 0o022))) fail('bUnsafe');
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const temp = fs.mkdtempSync(path.join(root, '.pending-'));
  try {
    const files = [];
    for (const file of new Set(inventory(profile))) {
      const stat = inspect(file);
      if (!stat) fail('bChanged');
      const data = fs.readFileSync(file);
      fs.writeFileSync(path.join(temp, String(files.length)), data, { flag: 'wx', mode: 0o600 });
      files.push({ file, sha256: hash(data), mode: stat.mode & 0o777 });
    }
    const date = new Date().toISOString().replace(/[-:.]/g, '');
    // A recovery snapshot can also undo files that this restore is about to
    // create. Remove them only if their restored content is still present.
    const present = new Set(files.map((entry) => entry.file));
    const absent = changes.filter((c) => c.before === null && !c.remove && !present.has(c.file))
      .map(({ file, sha256 }) => ({ file, sha256 }));
    const manifest = JSON.stringify({ version: 1, nonce: randomUUID(), profile, files, absent });
    const id = date + '-' + hash(manifest).slice(0, 32);
    fs.writeFileSync(path.join(temp, 'manifest.json'), manifest, { flag: 'wx', mode: 0o600 });
    fs.renameSync(temp, path.join(root, id));
    return { id, files };
  } catch (error) {
    fs.rmSync(temp, { recursive: true, force: true });
    throw error;
  }
}

function payload(id, index, entry) {
  const file = path.join(root, id, String(index));
  if (!inspect(file)) fail('bInvalid');
  const data = fs.readFileSync(file);
  if (hash(data) !== entry.sha256) fail('bInvalid');
  return data;
}

function plan(id, profile) {
  const file = path.join(root, id, 'manifest.json');
  if (!inspect(file)) fail('bInvalid');
  const raw = fs.readFileSync(file);
  if (!id.endsWith('-' + hash(raw).slice(0, 32))) fail('bInvalid');
  const doc = JSON.parse(raw);
  if (doc?.version !== 1 || !Array.isArray(doc.files) || !Array.isArray(doc.absent)) fail('bInvalid');
  if (JSON.stringify(doc.profile) !== JSON.stringify(profile)) fail('bProfile');
  const changes = [];
  const seen = new Set();
  function checkEntry({ file, sha256 }) {
    if (typeof file !== 'string' || file !== path.resolve(file) || seen.has(file) ||
        typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) fail('bInvalid');
    seen.add(file);
    if (!profile.files.includes(file)) {
      const rel = path.relative(profile.skills, file).split(path.sep);
      if (rel.length < 2 || rel[0].startsWith('.') || rel.some((part) => part.toLowerCase() === '.git') ||
          !file.startsWith(profile.skills + path.sep)) fail('bUnsafe');
    }
  }
  for (const [index, entry] of doc.files.entries()) {
    checkEntry(entry);
    const { file, mode } = entry;
    if (!Number.isInteger(mode) || mode < 0 || mode > 0o777) fail('bInvalid');
    payload(id, index, entry); // Validate the whole snapshot before touching live files.
    const current = inspect(file);
    const before = current ? hash(fs.readFileSync(file)) : null;
    if (!current || before !== entry.sha256 || (current.mode & 0o777) !== mode)
      changes.push({ file, mode, sha256: entry.sha256, index, before });
  }
  for (const entry of doc.absent) {
    checkEntry(entry);
    if (!inspect(entry.file)) continue;
    const before = hash(fs.readFileSync(entry.file));
    if (before !== entry.sha256) fail('bChanged', entry.file);
    changes.push({ file: entry.file, remove: true, before });
  }
  return changes;
}

function replace(id, index, entry) {
  const data = payload(id, index, entry);
  const file = entry.file;
  inspect(file);
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = path.join(dir, '.agentgear-' + randomUUID());
  try {
    fs.writeFileSync(tmp, data, { flag: 'wx', mode: 0o600 });
    fs.chmodSync(tmp, entry.mode);
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

function apply(id, changes, before) {
  const previous = new Map(before.files.map((entry, i) => [entry.file, i]));
  const written = [];
  try {
    for (const change of changes) {
      const current = inspect(change.file) ? hash(fs.readFileSync(change.file)) : null;
      if (current !== change.before || (before.files[previous.get(change.file)]?.sha256 ?? null) !== current)
        fail('bChanged', change.file);
      if (change.remove) fs.unlinkSync(change.file);
      else replace(id, change.index, change);
      written.push(change);
    }
  } catch (error) {
    let failed = false;
    for (const change of written.reverse()) {
      try {
        const current = inspect(change.file) ? hash(fs.readFileSync(change.file)) : null;
        if (current !== (change.remove ? null : change.sha256)) fail('bChanged');
        const index = previous.get(change.file);
        if (index === undefined) fs.unlinkSync(change.file);
        else replace(before.id, index, before.files[index]);
      } catch {
        failed = true;
      }
    }
    if (failed) fail('bRollbackFailed');
    throw error;
  }
}

function reportError(t, error) {
  // Avoid including JSON parsing context or a file's contents in diagnostics.
  console.error(error.key ? t(error.key) : t('bError', { code: error.code || 'invalid data' }));
  if (error.file) console.error(tildify(error.file));
  process.exitCode = 1;
}

export async function backup(options, sub) {
  const t = makeT(resolveLang(options));
  try {
    if (sub === 'list') {
      const ids = inspect(root, true) ? fs.readdirSync(root, { withFileTypes: true })
        .filter((item) => item.isDirectory() && idPattern.test(item.name)).map((item) => item.name) : [];
      console.log(ids.length ? ids.sort().reverse().join('\n') : t('bEmpty'));
      return;
    }
    if (sub) fail('bUsage');
    const profile = scope(options);
    if (options.dryRun) {
      console.log(t('bPreview', { n: new Set(inventory(profile)).size }));
      return;
    }
    const { id, files } = store(profile);
    console.log(t('bSaved', { id, n: files.length, dir: tildify(root) }));
    console.log(t('bPrivate'));
  } catch (error) {
    reportError(t, error);
  }
}

export async function restore(options, id) {
  const t = makeT(resolveLang(options));
  try {
    if (!idPattern.test(id)) fail('bRestoreUsage');
    const profile = scope(options);
    const changes = plan(id, profile);
    if (!changes.length) return console.log(t('bUnchanged'));
    if (options.dryRun) {
      console.log(t('bPlan', { n: changes.length }));
      for (const { file, remove } of changes) console.log((remove ? '  - ' : '  + ') + tildify(file));
      return;
    }
    const before = store(profile, changes);
    console.log(t('bUndo', { id: before.id }));
    apply(id, changes, before);
    console.log(t('bRestored', { id, n: changes.length }));
  } catch (error) {
    reportError(t, error);
  }
}
