import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

import { MCP_SOURCE, CLI_SOURCE, INSTRUCTIONS_SOURCE, AGENTS } from './registry.js';
import { localSourcePath } from './mcp.js';
import { resolveLang, makeT } from './i18n.js';
import { c, tildify, existsResolved, loadConfig } from './core.js';

/**
 * Multi-machine sync — keep the same setup on a work machine and a home machine.
 *
 * The source of truth is already one folder (`~/.agents`: the skills store plus
 * `mcp.json`, `clis.json` and `AGENTS.md`), so "sync it" means "put that folder
 * in a git repo you own". This wraps the handful of git commands and, more
 * importantly, gets the two things wrong-by-default right:
 *
 *   1. Secrets never leave. `mcp.json` is shareable; `mcp.local.json` is not and
 *      is git-ignored. A push is REFUSED if the shareable file carries `env` or
 *      `headers` values (API keys, bearer tokens), rather than quietly publishing one.
 *   2. A pull needs no follow-up. The watcher already watches every path in this
 *      folder, so pulled changes reach every agent on their own.
 *
 * git is the only thing this shells out to. It is not an npm dependency, and
 * every other command still works without it.
 */

const IGNORE_BEGIN = '# >>> agentgear (managed) >>>';
const IGNORE_END = '# <<< agentgear (managed) <<<';

const IGNORE_RULES = [
  '# Machine-local, never shared: API keys, absolute paths, host-only servers.',
  '*.local.json',
  '',
  '# Tool-written backups — noise in a shared history.',
  '*.asl-backup-*',
  '.skill-lock.json.before-*',
  '',
  '# OS cruft',
  '.DS_Store',
  'Thumbs.db',
];

/* ── git plumbing ──────────────────────────────────────────────────────── */

function git(dir, args, { capture = true } = {}) {
  return execFileSync('git', args, {
    cwd: dir,
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
  });
}

function gitTry(dir, args) {
  try {
    return { ok: true, out: git(dir, args).trim() };
  } catch (e) {
    const err = (e.stderr || e.stdout || e.message || '').toString().trim();
    return { ok: false, out: err };
  }
}

function hasGit() {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const isRepo = (dir) => {
  const top = gitTry(dir, ['rev-parse', '--show-toplevel']);
  return top.ok && fs.realpathSync(top.out) === fs.realpathSync(dir);
};

/* ── what we sync ──────────────────────────────────────────────────────── */

/**
 * The folder that holds every source of truth. `mcp.json`, `clis.json` and
 * `AGENTS.md` live side by side, and the default skills store is right there
 * too — so the parent of the MCP source is the natural sync root.
 */
export const syncRoot = () => path.dirname(MCP_SOURCE);

/** The configured skills dir, and whether it actually sits inside the sync root. */
function skillsInfo(root) {
  const cfg = loadConfig();
  const dir = (cfg && cfg.source) || AGENTS.find((a) => a.preferredSource).dir;
  const rel = path.relative(path.resolve(root), path.resolve(dir));
  const inside = rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  return { dir, inside };
}

/* ── safety: never publish a secret ────────────────────────────────────── */

/** Where a server definition keeps its secrets: `env` (API keys) and `headers` / `http_headers` (HTTP bearer tokens). */
const SECRET_FIELDS = ['env', 'headers', 'http_headers'];

/**
 * Server names in the SHAREABLE mcp.json that carry `env` or `headers` values.
 * Those are the ones that would be published by a push, so they block it — the
 * fix is to move the values into `mcp.local.json`, which is git-ignored.
 */
export function sharedSecretNames(mcpPath = MCP_SOURCE) {
  if (!fs.lstatSync(mcpPath, { throwIfNoEntry: false })) return [];
  try { return secretNamesFromText(fs.readFileSync(mcpPath, 'utf8')); }
  catch { return ['mcp.json (unreadable)']; }
}

function secretNamesFromText(text) {
  let raw;
  try { raw = JSON.parse(text); } catch { return ['mcp.json (invalid JSON)']; }
  const servers = raw && Object.hasOwn(raw, 'mcpServers') ? raw.mcpServers : raw;
  if (!servers || typeof servers !== 'object' || Array.isArray(servers)) return ['mcp.json (invalid format)'];
  return Object.entries(servers)
    .filter(([, def]) =>
      SECRET_FIELDS.some((field) => {
        const vals = def && typeof def === 'object' ? def[field] : null;
        return vals && typeof vals === 'object' && Object.values(vals).some((v) => String(v ?? '') !== '');
      }),
    )
    .map(([name]) => name);
}

/* ── .gitignore (managed block, user's own rules untouched) ────────────── */

function writeIgnore(root) {
  const file = path.join(root, '.gitignore');
  const existing = fs.lstatSync(file, { throwIfNoEntry: false });
  if (existing && !existing.isFile()) throw new Error('Expected a regular .gitignore file');
  const block = `${IGNORE_BEGIN}\n${IGNORE_RULES.join('\n')}\n${IGNORE_END}\n`;
  const prev = existsResolved(file) ? fs.readFileSync(file, 'utf8') : '';
  if (prev.includes(IGNORE_BEGIN)) {
    const re = new RegExp(
      `${IGNORE_BEGIN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${IGNORE_END.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\n?`,
    );
    const next = prev.replace(re, block);
    if (next !== prev) fs.writeFileSync(file, next);
    return false;
  }
  fs.writeFileSync(file, prev ? `${prev.replace(/\s+$/, '')}\n\n${block}` : block);
  return true;
}

/* ── commands ──────────────────────────────────────────────────────────── */

function preflight(t) {
  if (!hasGit()) {
    console.log(c.yellow(`\n  ${t('rNoGit')}\n`));
    return null;
  }
  const root = syncRoot();
  if (!existsResolved(root)) {
    console.log(c.yellow(`\n  ${t('rNoRoot', { path: tildify(root) })}\n`));
    return null;
  }
  return root;
}

export async function remoteInit(options, url) {
  const t = makeT(resolveLang(options));
  const root = preflight(t);
  if (!root) return;

  console.log(c.bold(`\n${t('rInitTitle')}\n`));
  console.log(`  ${t('rRoot')}: ${c.cyan(tildify(root))}`);

  const skills = skillsInfo(root);
  if (!skills.inside) {
    console.log(c.yellow(`  ${t('rSkillsOutside', { dir: tildify(skills.dir) })}`));
  }

  const fresh = !isRepo(root);
  if (fresh) {
    const r = gitTry(root, ['init', '-b', 'main']);
    if (!r.ok) {
      console.log(c.red(`\n  ${t('rGitFailed', { err: r.out })}\n`));
      return;
    }
  }
  console.log(`  ${fresh ? c.green(t('rRepoCreated')) : c.dim(t('rRepoExists'))}`);

  let joining = false;
  if (url) {
    const has = gitTry(root, ['remote', 'get-url', 'origin']).ok;
    const r = gitTry(root, has ? ['remote', 'set-url', 'origin', url] : ['remote', 'add', 'origin', url]);
    if (!r.ok) {
      console.log(c.red(`\n  ${t('rGitFailed', { err: r.out })}\n`));
      return;
    }
    console.log(`  ${c.green(t('rRemoteSet', { url }))}`);
    // Does the remote already hold a setup? If so this is the SECOND machine
    // joining, and everything tracked (including .gitignore) arrives on pull.
    // Writing our own copy first would collide and block the checkout.
    gitTry(root, ['fetch', 'origin']);
    joining = !!gitTry(root, ['rev-list', '-n', '1', '--all', '--remotes']).out;
  }

  if (joining) {
    console.log(`  ${c.dim(t('rIgnoreFromRemote'))}`);
    console.log(`\n  ${c.green(t('rInitDone'))}`);
    console.log(c.dim(`  ${t('rJoinNext')}\n`));
    return;
  }

  const added = writeIgnore(root);
  console.log(`  ${added ? c.green(t('rIgnoreWritten')) : c.dim(t('rIgnoreUpdated'))}`);
  console.log(`\n  ${c.green(t('rInitDone'))}`);
  console.log(c.dim(`  ${t('rInitNext')}\n`));
}

// .gitignore does not protect already tracked files or unpublished commits.
// Inspect object contents locally and only ever include names in diagnostics.
const privatePaths = ['*.local.json', '*.asl-backup-*'];
function publishCheck(root, head, t) {
  const deny = (names) => { throw new Error(t('rPrivateTracked', { names })); };
  if (git(root, ['ls-files', '-z', '--', ...privatePaths])) deny('*.local.json / *.asl-backup-*');
  if (head) {
    if (git(root, ['log', '--full-history', '-1', '--format=%H', head, '--', ...privatePaths]).trim()) deny('*.local.json / *.asl-backup-*');
    const checked = new Set();
    // A key removed from a later commit remains present in the earlier blob.
    const history = git(root, ['rev-list', '--full-history', head, '--', 'mcp.json']).trim();
    for (const rev of history ? history.split('\n') : []) {
      const entry = git(root, ['ls-tree', rev, '--', 'mcp.json']).trim();
      if (!entry) continue;
      const match = /^100(?:644|755) blob ([0-9a-f]+)\tmcp\.json$/.exec(entry);
      if (!match) deny('mcp.json');
      if (checked.has(match[1])) continue;
      checked.add(match[1]);
      const names = secretNamesFromText(git(root, ['cat-file', 'blob', match[1]]));
      if (names.length) deny('mcp.json (' + names.join(', ') + ')');
    }
  }
}

export async function remotePush(options, message) {
  const t = makeT(resolveLang(options));
  const root = preflight(t);
  if (!root || !isRepo(root)) {
    console.log(t('rNotRepo'));
    process.exitCode = 1;
    return;
  }
  console.log(c.bold('\n' + t('rPushTitle') + '\n'));
  const hasHead = () => gitTry(root, ['rev-parse', '--verify', 'HEAD']).ok;
  try {
    const branch = git(root, ['symbolic-ref', '--short', 'HEAD']).trim();
    const leaking = sharedSecretNames();
    if (leaking.length) {
      console.log(c.red(t('rSecretBlocked', { names: leaking.join(', ') })));
      console.log(t('rSecretFix', { path: tildify(localSourcePath(MCP_SOURCE)) }));
      process.exitCode = 1;
      return;
    }
    publishCheck(root, hasHead() && 'HEAD', t);
    if (!options.dryRun) writeIgnore(root);
    const dirty = git(root, ['status', '--porcelain']).trimEnd();
    if (dirty) console.log(t('rChangedFiles', { n: dirty.split('\n').length }));
    if (options.dryRun) { console.log(t('mDryRun')); return; }
    if (dirty) {
      git(root, ['add', '-A', '--', '.']);
      publishCheck(root, false, t);
      git(root, ['commit', '-m', message || t('rDefaultMessage', { when: new Date().toISOString().slice(0, 16) })]);
      console.log(t('rCommitted'));
    }
    if (!hasHead()) { console.log(t('rNothingToPush')); return; }
    if (!gitTry(root, ['remote', 'get-url', 'origin']).ok) { console.log(t('rNoRemote')); return; }
    const head = git(root, ['rev-parse', 'HEAD']).trim();
    publishCheck(root, head, t);
    // Push the exact history just checked, including a retry with a clean worktree.
    git(root, ['-c', 'push.followTags=false', 'push', 'origin', head + ':refs/heads/' + branch]);
    git(root, ['branch', '--set-upstream-to=origin/' + branch, branch]);
    console.log(c.green(t('rPushed')));
  } catch (e) {
    // Git errors can echo remote URLs or include diff fragments. No object contents here.
    console.error(e.status != null ? t('rCommandFailed', { code: e.status }) : e.message);
    process.exitCode = 1;
  }
}

export async function remotePull(options) {
  const t = makeT(resolveLang(options));
  const root = preflight(t);
  if (!root) return;
  if (!isRepo(root)) {
    console.log(c.yellow(`\n  ${t('rNotRepo')}\n`));
    return;
  }

  console.log(c.bold(`\n${t('rPullTitle')}\n`));

  // Second machine, first time: ~/.agents usually already exists (the Codex app
  // creates it), so `git clone` into it is not an option and there is no local
  // commit to fast-forward. Fetch and adopt the remote branch instead — git
  // itself refuses if that would clobber a file already sitting here, and that
  // refusal is exactly the warning the user needs.
  if (!gitTry(root, ['rev-parse', '--verify', 'HEAD']).ok) {
    const fetched = gitTry(root, ['fetch', 'origin']);
    if (!fetched.ok) {
      console.log(c.red(`  ${t('rPullFailed', { err: fetched.out })}\n`));
      process.exitCode = 1;
      return;
    }
    const head = gitTry(root, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']);
    const branch = (head.ok ? head.out.replace(/^origin\//, '') : '') || 'main';
    const adopt = gitTry(root, ['checkout', '-B', branch, `origin/${branch}`]);
    if (!adopt.ok) {
      console.log(c.red(`  ${t('rAdoptFailed', { branch, err: adopt.out })}\n`));
      process.exitCode = 1;
      return;
    }
    console.log(`  ${c.green(t('rAdopted', { branch }))}`);
    console.log(c.dim(`  ${t('rPullNext')}\n`));
    return;
  }

  const dirty = gitTry(root, ['status', '--porcelain']).out;
  if (dirty) {
    console.log(c.yellow(`  ${t('rDirtyFirst', { n: dirty.split('\n').length })}\n`));
    process.exitCode = 1;
    return;
  }
  const before = gitTry(root, ['rev-parse', 'HEAD']).out;
  // --ff-only: a surprise merge commit in a config repo is worse than a clear stop
  const pull = gitTry(root, ['pull', '--ff-only']);
  if (!pull.ok) {
    console.log(c.red(`  ${t('rPullFailed', { err: pull.out })}\n`));
    process.exitCode = 1;
    return;
  }
  const after = gitTry(root, ['rev-parse', 'HEAD']).out;
  if (before === after) {
    console.log(c.dim(`  ${t('rAlreadyCurrent')}\n`));
    return;
  }
  const changed = gitTry(root, ['diff', '--name-only', `${before}..${after}`]).out;
  console.log(`  ${c.green(t('rPulled', { n: changed ? changed.split('\n').length : 0 }))}`);
  console.log(c.dim(`  ${t('rPullNext')}\n`));
}

export async function remoteStatus(options) {
  const t = makeT(resolveLang(options));
  const root = preflight(t);
  if (!root) return;

  console.log(c.bold(`\n${t('rStatusTitle')}\n`));
  console.log(`  ${t('rRoot')} : ${c.cyan(tildify(root))}`);
  if (!isRepo(root)) {
    console.log(c.yellow(`\n  ${t('rNotRepo')}\n`));
    return;
  }

  const skills = skillsInfo(root);
  console.log(
    `  ${t('rSkills')} : ${c.dim(tildify(skills.dir))} ${skills.inside ? c.green(t('rIncluded')) : c.yellow(t('rExcluded'))}`,
  );

  const url = gitTry(root, ['remote', 'get-url', 'origin']);
  console.log(`  ${t('rRemote')} : ${url.ok ? c.cyan(url.out) : c.yellow(t('rNoRemoteSet'))}`);

  const branch = gitTry(root, ['rev-parse', '--abbrev-ref', 'HEAD']).out || '?';
  const dirty = gitTry(root, ['status', '--porcelain']).out;
  console.log(`  ${t('rBranch')} : ${branch} ${dirty ? c.yellow(t('rDirty', { n: dirty.split('\n').length })) : c.green(t('rClean'))}`);

  const counts = gitTry(root, ['rev-list', '--left-right', '--count', 'HEAD...@{upstream}']);
  if (counts.ok) {
    const [ahead, behind] = counts.out.split(/\s+/);
    console.log(`  ${t('rSync')} : ${t('rAheadBehind', { ahead, behind })}`);
  }

  const leaking = sharedSecretNames();
  console.log(
    leaking.length
      ? `\n  ${c.red(t('rSecretBlocked', { names: leaking.join(', ') }))}`
      : `\n  ${c.green(t('rSecretsOk'))}`,
  );
  console.log('');
}

export async function remote(options, sub, ...rest) {
  const t = makeT(resolveLang(options));
  if (sub === 'init') return remoteInit(options, rest[0]);
  if (sub === 'push') return remotePush(options, rest.join(' ') || undefined);
  if (sub === 'pull') return remotePull(options);
  if (sub === 'status' || sub === undefined) return remoteStatus(options);
  console.log(t('rUsage'));
}
