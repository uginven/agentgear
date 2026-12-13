import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const HOME = os.homedir();

/** $XDG_CONFIG_HOME when set to an absolute path (the spec says to ignore a relative one). */
export function xdgConfigHome() {
  const v = process.env.XDG_CONFIG_HOME;
  return v && path.isAbsolute(v) ? v : null;
}
const XDG = xdgConfigHome() || path.join(HOME, '.config');
export const CONFIG_DIR = path.join(XDG, 'agentgear');
export const CONFIG_PATH = path.join(CONFIG_DIR, 'config.json');
// pre-rename location (the tool used to be called agent-skills-link) — read as
// fallback so existing installs migrate on their next save
const LEGACY_CONFIG_PATH = path.join(XDG, 'agent-skills-link', 'config.json');

/* ── output helpers ────────────────────────────────────────────────────── */

const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const wrap = (code) => (s) => (useColor ? `\x1b[${code}m${s}\x1b[0m` : String(s));
export const c = {
  bold: wrap('1'),
  dim: wrap('2'),
  red: wrap('31'),
  green: wrap('32'),
  yellow: wrap('33'),
  blue: wrap('34'),
  cyan: wrap('36'),
};

// path.join collapses repeated separators in HOME. Match both spellings in output.
const displayHome = path.join(HOME, '.');
const homePrefix = path.join(HOME, path.sep);
export function tildify(p) {
  if (p === HOME || p === displayHome) return '~';
  if (p.startsWith(homePrefix)) return '~' + p.slice(homePrefix.length - 1);
  return p.startsWith(HOME + path.sep) ? '~' + p.slice(HOME.length) : p;
}

export function expandTilde(p) {
  if (p === '~') return HOME;
  if (p.startsWith('~/')) return path.join(HOME, p.slice(2));
  return path.resolve(p);
}

/* ── filesystem primitives ─────────────────────────────────────────────── */

export function lstatSafe(p) {
  try {
    return fs.lstatSync(p);
  } catch {
    return null;
  }
}

/** Does the path resolve to something that exists (follows symlinks)? */
export function existsResolved(p) {
  try {
    fs.statSync(p);
    return true;
  } catch {
    return false;
  }
}

/** fs.realpathSync, or null when the path (or a link on the way) does not exist. */
export function realpathSafe(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return null;
  }
}

/**
 * Do two paths name the same directory, links followed? A target dir that is a
 * whole-directory link to the source (`ln -s ~/.agents/skills ~/.claude/skills`,
 * the usual hand-made setup) IS the source: every skill seen through it is the
 * store's own folder, so "fold it into the source" would delete the store.
 */
export function isSameDir(a, b) {
  if (path.resolve(a) === path.resolve(b)) return true;
  const ra = realpathSafe(a);
  return !!ra && ra === realpathSafe(b);
}

/** 'symlink' | 'dir' | 'file' | 'missing' (does NOT follow symlinks) */
export function kind(p) {
  const st = lstatSafe(p);
  if (!st) return 'missing';
  if (st.isSymbolicLink()) return 'symlink';
  if (st.isDirectory()) return 'dir';
  return 'file';
}

export function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
}

/** Back up a file (timestamped) and keep only the most recent `keep` backups of it. */
export function backupFile(file, keep = 3) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const b = `${file}.asl-backup-${stamp}`;
  fs.copyFileSync(file, b);
  const dir = path.dirname(file);
  const prefix = `${path.basename(file)}.asl-backup-`;
  let entries;
  try {
    entries = fs.readdirSync(dir);
  } catch {
    return b;
  }
  const old = entries.filter((e) => e.startsWith(prefix)).sort(); // ISO stamps sort chronologically
  for (const name of old.slice(0, Math.max(0, old.length - keep))) {
    try {
      fs.rmSync(path.join(dir, name));
    } catch {
      /* ignore */
    }
  }
  return b;
}

/* ── managed markdown blocks ───────────────────────────────────────────── */

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Strip every managed block (current + legacy marker pairs) from `content`. */
function stripBlocks(content, markers) {
  for (const [b, e] of markers) {
    content = content.replace(new RegExp(`\\n*${escapeRe(b)}[\\s\\S]*?${escapeRe(e)}\\n*`, 'g'), '\n');
  }
  return content;
}

/**
 * Plan an idempotent write of ONE managed block into an agent's markdown
 * instructions file. `markers` = [[BEGIN, END], ...] with the current pair
 * first and legacy pairs after; `block` is the rendered text (newline-
 * terminated), or '' to prune the block.
 *
 * An existing block is rewritten IN PLACE. Stripping it and re-appending at
 * the end — which each pillar used to do on its own — makes the two managed
 * blocks that share these files (CLI awareness + shared instructions) fight
 * over the last position: every sync moves its own block back to the end, so
 * both rewrite the file forever, never report "up to date", and burn the
 * backup ring on churn instead of keeping the user's real history.
 */
export function planManagedBlock(file, block, markers, content = existsResolved(file) ? fs.readFileSync(file, 'utf8') : '') {
  const hadBlock = markers.some(([b]) => content.includes(b));
  const appendFresh = () => {
    const stripped = stripBlocks(content, markers).replace(/\s+$/, '');
    return (stripped ? stripped + '\n\n' : '') + block;
  };

  let next;
  if (block) {
    // the span excludes the trailing newline, so the surrounding text is untouched
    const body = block.replace(/\n+$/, '');
    let placed = false;
    let inPlace = content;
    for (const [b, e] of markers) {
      inPlace = inPlace.replace(new RegExp(`${escapeRe(b)}[\\s\\S]*?${escapeRe(e)}`, 'g'), () => {
        if (placed) return ''; // a hand-copied duplicate — keep only the first
        placed = true;
        return body;
      });
    }
    // not placed = first write, or a block whose END marker was lost → append
    next = placed ? inPlace : appendFresh();
  } else if (hadBlock) {
    const stripped = stripBlocks(content, markers).replace(/\s+$/, '');
    next = stripped ? stripped + '\n' : '';
  } else {
    next = content;
  }
  return { next, changed: next !== content, hadBlock };
}

function readlinkSafe(p) {
  try {
    return fs.readlinkSync(p);
  } catch {
    return null;
  }
}

/** Immediate sub-directories that look like skills (real dir or symlink-to-dir, not hidden). */
export function listSkillDirs(dir, { strict = false } = {}) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    if (strict) throw e; // an unreadable store is not an empty store
    return [];
  }
  return entries
    .filter((e) => !e.name.startsWith('.'))
    .filter((e) => {
      if (e.isDirectory()) return true;
      if (e.isSymbolicLink()) {
        try {
          return fs.statSync(path.join(dir, e.name)).isDirectory();
        } catch (err) {
          if (strict && err.code !== 'ENOENT') throw err;
          return false;
        }
      }
      return false;
    })
    .map((e) => e.name)
    .sort();
}

function symlinkType() {
  // Junctions work for directories on Windows without admin / developer mode.
  return process.platform === 'win32' ? 'junction' : 'dir';
}

const COPY_FALLBACK_CODES = new Set(['EPERM', 'ENOSYS', 'EACCES']);

/** Link srcPath -> linkPath. Falls back to a recursive copy when symlinks are unavailable. */
export function createLink(srcPath, linkPath, { copy = false } = {}) {
  if (copy) {
    fs.cpSync(srcPath, linkPath, { recursive: true });
    return 'copied';
  }
  try {
    fs.symlinkSync(srcPath, linkPath, symlinkType());
    return 'linked';
  } catch (e) {
    if (COPY_FALLBACK_CODES.has(e.code)) {
      fs.cpSync(srcPath, linkPath, { recursive: true });
      return 'copied';
    }
    throw e;
  }
}

function moveDir(from, to) {
  try {
    fs.renameSync(from, to);
  } catch (e) {
    if (e.code === 'EXDEV') {
      fs.cpSync(from, to, { recursive: true });
      fs.rmSync(from, { recursive: true, force: true });
    } else {
      throw e;
    }
  }
}

function listAll(dir) {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

/**
 * Content signature of a skill folder: every file's relative path, size and
 * mtime, hashed. Cheap enough to run on each sync, and it changes whenever a
 * file in the skill is added, removed or edited — which is when a copy made
 * from it has gone stale.
 */
export function treeSignature(dir) {
  const h = crypto.createHash('sha1');
  const walk = (d, rel) => {
    let entries;
    try {
      entries = fs.readdirSync(d).sort();
    } catch {
      return;
    }
    for (const name of entries) {
      const full = path.join(d, name);
      let st;
      try {
        st = fs.statSync(full);
      } catch {
        continue; // dangling link inside the skill
      }
      const r = rel ? `${rel}/${name}` : name;
      if (st.isDirectory()) {
        h.update(`d:${r}\n`);
        walk(full, r);
      } else {
        h.update(`f:${r}:${st.size}:${st.mtimeMs}\n`);
      }
    }
  };
  walk(dir, '');
  return h.digest('hex').slice(0, 16);
}

/** Only adopt or remove provably identical trees. Never follow a link into
 * the other tree, skip unreadable entries, or open a pipe as a regular file. */
function sameTree(a, b) {
  try {
    const left = fs.lstatSync(a);
    const right = fs.lstatSync(b);
    if ((left.mode & 0o777) !== (right.mode & 0o777)) return false;
    if (left.isFile() && right.isFile())
      return left.size === right.size && fs.readFileSync(a).equals(fs.readFileSync(b));
    if (!left.isDirectory() || !right.isDirectory()) return false;
    const names = fs.readdirSync(a).sort();
    const other = fs.readdirSync(b).sort();
    return names.length === other.length && names.every((name, i) =>
      name === other[i] && sameTree(path.join(a, name), path.join(b, name)));
  } catch {
    return false;
  }
}

/**
 * What a sync would remove from one target dir — the read-only half of
 * relink's prune, shared with status/doctor so they report exactly what sync
 * would clean up:
 *  - links: symlinks into OUR source whose skill is gone. (A link named
 *    after a skill that IS in the source is relink's to repair, not prune.)
 *    A user's own symlink, even a dangling one, is never listed.
 *  - copies: copies THIS tool made (`tracked`) whose skill left the source.
 *    An untracked real folder is agent- or user-owned and never listed.
 */
export function orphans(dir, sourceResolved, skills, tracked = {}) {
  const links = [];
  const copies = [];
  // Only actual, visible children can be skills. Never construct a removal
  // path from a config key (it could contain ".." or name a nested folder).
  for (const name of listAll(dir)) {
    if (name.startsWith('.') || skills.includes(name)) continue;
    const k = kind(path.join(dir, name));
    if (k === 'symlink' && pointsToSkill(dir, name, sourceResolved)) links.push(name);
    if (k === 'dir' && Object.hasOwn(tracked, name)) copies.push(name);
  }
  return { links, copies };
}

/* ── core engine ───────────────────────────────────────────────────────── */

/**
 * Link every skill in `source` into each target directory.
 * Idempotent. NEVER removes or overwrites a real directory this tool did not
 * create.
 *
 * Copies (copy mode, or the per-link fallback when the OS refuses a symlink)
 * are recorded in `copies` — { [targetDir]: { [skill]: treeSignature } } —
 * because, unlike a symlink, a copy cannot be told apart from an agent's own
 * folder by looking at it. Only recorded copies are refreshed when their
 * skill changes and removed when it leaves the source. The updated record is
 * returned as `report.copies` for the caller to persist.
 *
 * targets: [{ id, dir, protect: [], legacyDirs?: [] }]
 */
export function relink({ source, targets, copy = false, prune = false, copies, dryRun = false, pendingSkill }) {
  copies = copies && typeof copies === 'object' ? copies : {};
  const skills = listSkillDirs(source, { strict: true });
  if (dryRun && pendingSkill && !skills.includes(pendingSkill)) skills.push(pendingSkill);
  const sourceResolved = path.resolve(source);
  const report = { skills: skills.length, perTarget: [], copies: { ...copies } };

  for (const t of targets) {
    if (isSameDir(t.dir, source)) continue; // the source itself, reached through a link
    if (!dryRun) ensureDir(t.dir);
    const r = {
      id: t.id,
      dir: t.dir,
      linked: 0,
      repointed: 0,
      copied: 0,
      refreshed: 0,
      skipped: [],
      pruned: [],
      legacyPruned: [],
      changes: [],
    };
    const tracked = { __proto__: null, ...copies[t.dir] };
    // A target volume can forbid symlinks even when the temp directory allows them.
    let relinkCopies;
    const place = (src, link, name) => {
      if (dryRun) return copy ? 'copied' : 'linked';
      const how = createLink(src, link, { copy });
      if (how === 'copied') tracked[name] = treeSignature(src);
      else delete tracked[name];
      return how;
    };

    for (const name of skills) {
      const src = path.join(source, name);
      const link = path.join(t.dir, name);
      const k = kind(link);

      if (k === 'symlink') {
        const cur = readlinkSafe(link);
        if (cur && path.resolve(path.dirname(link), cur) === path.resolve(src)) continue; // already correct
        r.changes.push('~ ' + name);
        if (!dryRun) fs.rmSync(link, { force: true });
        place(src, link, name) === 'copied' ? r.copied++ : r.repointed++;
      } else if (k === 'missing') {
        r.changes.push('+ ' + name);
        place(src, link, name) === 'copied' ? r.copied++ : r.linked++;
      } else if (k === 'dir' && Object.hasOwn(tracked, name)) {
        // our own copy: bring it up to date with the source
        relinkCopies ??= !copy && (dryRun || canSymlink(t.dir, src));
        if (relinkCopies || tracked[name] !== treeSignature(src)) {
          r.changes.push('~ ' + name);
          if (!dryRun) fs.rmSync(link, { recursive: true, force: true });
          place(src, link, name);
          r.refreshed++;
        }
      } else if (copy && k === 'dir' && sameTree(src, link)) {
        // copy mode, and an exact copy of the skill made before copies were
        // recorded — adopt it so it is kept up to date from now on
        tracked[name] = treeSignature(src);
      } else {
        // a real dir/file is already there (agent-owned, e.g. .system) — never overwrite
        delete tracked[name];
        r.skipped.push(name);
      }
    }

    if (prune) {
      const o = orphans(t.dir, sourceResolved, skills, tracked);
      if (!dryRun) for (const name of o.links) fs.rmSync(path.join(t.dir, name), { force: true });
      if (!dryRun) for (const name of o.copies) fs.rmSync(path.join(t.dir, name), { recursive: true, force: true });
      r.pruned.push(...o.links, ...o.copies);
    }
    // forget records of copies that are gone, whoever removed them
    for (const name of Object.keys(tracked)) {
      if (!name || name.startsWith('.') || path.basename(name) !== name || kind(path.join(t.dir, name)) !== 'dir')
        delete tracked[name];
    }
    if (Object.keys(tracked).length) report.copies[t.dir] = tracked;
    else delete report.copies[t.dir];

    // Links made before the agent's real skills path was known (registry
    // `legacyDirs`): the agent never read them, so remove them. Only symlinks
    // into OUR source go — anything else in that directory is left alone.
    if (prune) {
      for (const ld of t.legacyDirs || []) {
        for (const name of legacySourceLinks(ld, sourceResolved)) {
          if (!dryRun) fs.rmSync(path.join(ld, name), { force: true });
          r.legacyPruned.push(name);
        }
        if (r.legacyPruned.length) r.legacyDir = ld;
      }
    }

    report.perTarget.push(r);
  }
  return report;
}

/** We only create same-name links. Aliases into the store belong to the user. */
export function pointsToSkill(dir, name, sourceResolved) {
  const dest = readlinkSafe(path.join(dir, name));
  return !!dest && path.resolve(dir, dest) === path.join(sourceResolved, name);
}

export function legacySourceLinks(dir, sourceResolved) {
  return listAll(dir).filter((name) => !name.startsWith('.') && pointsToSkill(dir, name, sourceResolved));
}

/** Plan: real skill folders sitting in target dirs that should move into the source. */
export function migratePlan({ source, targets }) {
  // The first planned move may supply the canonical skill for a later agent.
  const originals = new Map(listSkillDirs(source).map((name) => [name, path.join(source, name)]));
  const moves = [];
  const dups = [];
  for (const t of targets) {
    if (isSameDir(t.dir, source)) continue; // its "copies" are the source's own folders
    for (const name of listSkillDirs(t.dir)) {
      if ((t.protect || []).includes(name)) continue;
      const full = path.join(t.dir, name);
      if (kind(full) !== 'dir') continue; // only real dirs (skip symlinks already pointing at source)
      if (originals.has(name)) {
        if (sameTree(originals.get(name), full)) dups.push({ id: t.id, name, path: full });
      } else {
        const to = path.join(source, name);
        if (kind(to) !== 'missing') continue; // file or dangling link in the store
        moves.push({ id: t.id, name, from: full, to });
        originals.set(name, full);
      }
    }
  }
  return { moves, dups, source };
}

export function applyMigration(plan) {
  // Belt and braces: a folder that already lives inside the source (reached
  // through a linked target dir) is the store's own copy — never move or delete it.
  const sourceReal = plan.source ? realpathSafe(plan.source) : null;
  const inSource = (p) => {
    const r = realpathSafe(p);
    return !!sourceReal && !!r && r.startsWith(sourceReal + path.sep);
  };
  for (const m of plan.moves) {
    if (inSource(m.from) || kind(m.to) !== 'missing') continue;
    ensureDir(path.dirname(m.to));
    moveDir(m.from, m.to);
  }
  for (const d of plan.dups) {
    // The user may have changed either folder while the prompt was open.
    if (inSource(d.path) || !sameTree(path.join(plan.source, d.name), d.path)) continue;
    fs.rmSync(d.path, { recursive: true, force: true });
  }
}

/** Probe the actual destination when deciding whether to replace a copy. */
export function canSymlink(dir = os.tmpdir(), src = os.tmpdir()) {
  const probe = path.join(dir, `.asl-probe-${crypto.randomUUID()}`);
  try {
    fs.symlinkSync(src, probe, symlinkType());
  } catch {
    return false;
  }
  fs.unlinkSync(probe);
  return true;
}

/* ── bundled skill ─────────────────────────────────────────────────────── */

/** The skill that ships inside this package; once in the source it shows up as /agentgear. */
export const BUNDLED_SKILL_NAME = 'agentgear';
export const BUNDLED_SKILL_DIR = fileURLToPath(new URL('../skills/agentgear', import.meta.url));

/**
 * Hash of every file's relative path and bytes. Unlike treeSignature it
 * survives a copy (cpSync does not keep mtimes), so a copy can be matched
 * against what was copied. Null when the folder is missing or empty.
 */
export function contentSignature(dir) {
  const h = crypto.createHash('sha1');
  let files = 0;
  const walk = (d, rel) => {
    let entries;
    try {
      entries = fs.readdirSync(d).sort();
    } catch {
      return;
    }
    for (const name of entries) {
      const full = path.join(d, name);
      const r = rel ? `${rel}/${name}` : name;
      try {
        if (fs.statSync(full).isDirectory()) {
          h.update(`d:${r}\n`);
          walk(full, r);
        } else {
          h.update(`f:${r}\n`);
          h.update(fs.readFileSync(full));
          files++;
        }
      } catch {
        h.update(`x:${r}\n`); // dangling link inside the folder
      }
    }
  };
  walk(dir, '');
  return files ? h.digest('hex').slice(0, 16) : null;
}

/**
 * Put the bundled skill into the source so relink spreads it to every agent.
 * It is a copy, not a link: an npx run lives in a cache that gets cleaned.
 * `prev` is the signature recorded the last time it was put there; it tells
 * our copy apart from a folder the user made or edited (never touched), and
 * remembers a deletion so sync does not put it back (`force` — init — does).
 *
 * Returns { state, signature } with state one of
 * 'installed' | 'updated' | 'current' | 'kept' | 'removed'.
 */
export function installBundledSkill(source, prev, { force = false, dryRun = false } = {}) {
  const dest = path.join(source, BUNDLED_SKILL_NAME);
  const bundled = contentSignature(BUNDLED_SKILL_DIR);
  if (!bundled) return { state: 'kept', signature: prev || null };
  const k = kind(dest);
  if (k === 'missing') {
    if (prev && !force) return { state: 'removed', signature: prev };
    if (!dryRun) {
      ensureDir(source);
      fs.cpSync(BUNDLED_SKILL_DIR, dest, { recursive: true });
    }
    return { state: 'installed', signature: bundled };
  }
  if (k !== 'dir') return { state: 'kept', signature: prev || null };
  const current = contentSignature(dest);
  if (current === bundled) return { state: 'current', signature: bundled };
  if (prev && current === prev) {
    if (!dryRun) {
      fs.rmSync(dest, { recursive: true, force: true });
      fs.cpSync(BUNDLED_SKILL_DIR, dest, { recursive: true });
    }
    return { state: 'updated', signature: bundled };
  }
  return { state: 'kept', signature: prev || null };
}

/* ── config ────────────────────────────────────────────────────────────── */

export function loadConfig() {
  for (const p of [CONFIG_PATH, LEGACY_CONFIG_PATH]) {
    try {
      return JSON.parse(fs.readFileSync(p, 'utf8'));
    } catch {
      /* try next */
    }
  }
  return null;
}

export function saveConfig(cfg) {
  ensureDir(CONFIG_DIR);
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2) + '\n');
}
