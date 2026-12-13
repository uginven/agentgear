import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/**
 * Global install.
 *
 * `npx @uginven/agentgear` runs from npm's cache (…/_npx/<hash>/node_modules/@uginven/agentgear),
 * which npm may clear at any time. The watcher stores the path of the CLI it
 * runs, so a watcher set up from there would stop working the day the cache is
 * cleaned. Run from npx, `init` therefore installs the same version globally,
 * and the watcher runs that copy instead. `--no-global` skips it.
 *
 * AGENTGEAR_NPM replaces the npm binary (tests point it at a fake).
 */

const NPM_TIMEOUT = 300_000;

const ownCli = () => fileURLToPath(new URL('../bin/cli.js', import.meta.url));
const ownPkg = () => JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const ownName = () => ownPkg().name;
const ownVersion = () => ownPkg().version;

/** Is this copy running out of npx's cache? */
export function fromNpxCache(file = ownCli()) {
  return file.split(path.sep).includes('_npx');
}

function npm(args) {
  const override = process.env.AGENTGEAR_NPM;
  const win = process.platform === 'win32';
  const r = spawnSync(override || (win ? 'npm.cmd' : 'npm'), args, {
    encoding: 'utf8',
    timeout: NPM_TIMEOUT,
    shell: win && !override, // npm.cmd needs a shell on Windows
  });
  if (r.error) return { ok: false, out: '', err: r.error.code === 'ETIMEDOUT' ? 'timed out' : r.error.message };
  // npm prints progress and notices too; the reason is the first line that names an error
  const lines = String(r.stderr || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const err = lines.find((l) => /error|ERR!|EACCES|EPERM/i.test(l)) || lines[lines.length - 1] || `exit ${r.status}`;
  return { ok: r.status === 0, out: String(r.stdout || '').trim(), err };
}

/** The globally installed copy's cli.js, or null when there is none. */
export function globalCli() {
  const r = npm(['root', '-g']);
  if (!r.ok || !r.out) return null;
  const root = r.out.split('\n').pop().trim();
  const cli = path.join(root, ...ownName().split('/'), 'bin', 'cli.js');
  return fs.existsSync(cli) ? cli : null;
}

/** The cli.js a watcher should run: the global copy when this one lives in npx's cache. */
export function stableCliPath() {
  if (!fromNpxCache()) return ownCli();
  return globalCli() || ownCli();
}

/**
 * From npx, install this version globally. Returns { state } where state is
 * 'not-npx' (nothing to do), 'installed' (with `path`) or 'failed' (with `err`).
 */
export function installGlobally() {
  if (!fromNpxCache()) return { state: 'not-npx' };
  const name = ownName();
  const version = ownVersion();
  const r = npm(['install', '-g', `${name}@${version}`]);
  if (!r.ok) return { state: 'failed', version, err: r.err };
  const cli = globalCli();
  if (!cli) return { state: 'failed', version, err: 'installed, but not found under `npm root -g`' };
  return { state: 'installed', version, path: cli };
}

export { ownName, ownVersion };
