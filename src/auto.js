import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

import {
  AGENTS,
  MCP_SOURCE,
  CLI_SOURCE,
  CLI_BIN_DIRS,
  INSTRUCTIONS_SOURCE,
  PLUGIN_SOURCE,
  HOME,
  claudeConfigDir,
  codexHomeDir,
} from './registry.js';
import { localSourcePath } from './mcp.js';
import { resolveLang, makeT } from './i18n.js';
import { c, tildify, ensureDir, loadConfig, xdgConfigHome } from './core.js';
import { stableCliPath } from './install.js';

/**
 * Automatic MCP sync.
 *
 * `asl mcp sync` is a one-shot command, so a server added to the source only
 * reaches the agents when someone runs it. Most users won't know to. This wires
 * an OS-level watcher on the MCP source (`~/.agents/mcp.json`) that runs
 * `asl mcp sync` automatically whenever the source changes — so "add once,
 * every agent gets it" needs no manual step.
 *
 * macOS  : a launchd LaunchAgent with WatchPaths (no polling daemon).
 * Linux  : a systemd --user path+service pair.
 * others : not yet supported — falls back to the documented manual `mcp sync`.
 */

const LABEL = 'com.agentgear.sync';
// pre-rename launchd label / systemd unit names — cleaned up on install/uninstall
const LEGACY_LABEL = 'com.agent-skills-link.mcp-sync';
const LEGACY_SD_UNITS = ['asl-mcp-sync.path', 'asl-mcp-sync.service'];

// launchd/systemd bake an absolute node path, so prefer one on a stable (symlink)
// location that survives a Node version upgrade; fall back to the running interpreter.
function nodeBin() {
  const candidates = [
    path.join(HOME, '.local', 'bin', 'node'),
    '/opt/homebrew/bin/node',
    '/usr/local/bin/node',
    '/usr/bin/node',
  ];
  for (const cand of candidates) {
    try {
      fs.accessSync(cand, fs.constants.X_OK);
      return cand;
    } catch {
      /* keep looking */
    }
  }
  return process.execPath;
}
// the global copy when this one runs out of npx's cache, which npm may clear (see install.js)
const cliPath = () => stableCliPath();

// Direct argv avoids shell interpolation and preserves the five-stage exit code.
const watcherArgs = () => [nodeBin(), cliPath(), 'sync', '--all', '--watcher'];

/* the configured (or default) skills source directory — a new skill landing here
   must reach every agent with no manual step */
function skillSource() {
  const cfg = loadConfig();
  return (cfg && cfg.source) || AGENTS.find((a) => a.preferredSource).dir;
}

/* everything whose change should trigger a re-sync (a WatchPath that does not
   exist yet is fine — launchd/systemd fire when it appears) */
const watchPaths = () => [
  skillSource(),
  MCP_SOURCE,
  localSourcePath(MCP_SOURCE),
  CLI_SOURCE,
  INSTRUCTIONS_SOURCE,
  PLUGIN_SOURCE,
  ...CLI_BIN_DIRS,
];

/* keep the env the watcher needs (so it writes the same files this shell would) */
function watcherEnv() {
  const env = {};
  const claudeDir = claudeConfigDir();
  if (claudeDir) env.CLAUDE_CONFIG_DIR = claudeDir;
  const codexDir = codexHomeDir();
  if (codexDir) env.CODEX_HOME = codexDir;
  // our own config lives under $XDG_CONFIG_HOME when that is set; a watcher
  // without it looks in ~/.config, finds no config, and every sync it runs
  // fails or keeps its bookkeeping in a second, diverging config file
  const xdg = xdgConfigHome();
  if (xdg) env.XDG_CONFIG_HOME = xdg;
  const lang = process.env.AGENTGEAR_LANG || process.env.ASL_LANG;
  if (lang) env.AGENTGEAR_LANG = lang;
  return env;
}

function tryExec(file, args) {
  // Escape hatch for tests/CI running under a fake $HOME: launchctl/systemctl
  // operate on the per-USER service domain, not per-$HOME — the same label from
  // a sandboxed HOME would REPLACE the user's real watcher job (and RunAtLoad
  // would immediately run a sync against their real files with the test env).
  // With this set, unit files are still written; only activation is skipped.
  if (process.env.AGENTGEAR_NO_ACTIVATE) return true;
  try {
    execFileSync(file, args, { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/* ── macOS (launchd) ───────────────────────────────────────────────────── */

const macPlistPath = () => path.join(HOME, 'Library', 'LaunchAgents', `${LABEL}.plist`);
const macLegacyPlistPath = () => path.join(HOME, 'Library', 'LaunchAgents', `${LEGACY_LABEL}.plist`);
const macLogPath = () => path.join(HOME, 'Library', 'Logs', 'agentgear-sync.log');

function macRemoveLegacy() {
  const legacy = macLegacyPlistPath();
  if (fs.existsSync(legacy)) {
    tryExec('launchctl', ['unload', legacy]);
    try {
      fs.rmSync(legacy);
    } catch {}
  }
}

function macPlist() {
  const xmlStr = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const args = watcherArgs()
    .map((a) => `    <string>${xmlStr(a)}</string>`)
    .join('\n');
  const watch = watchPaths()
    .map((p) => `    <string>${xmlStr(p)}</string>`)
    .join('\n');
  const env = watcherEnv();
  const envXml = Object.keys(env).length
    ? '  <key>EnvironmentVariables</key>\n  <dict>\n' +
      Object.entries(env)
        .map(([k, v]) => `    <key>${xmlStr(k)}</key><string>${xmlStr(v)}</string>`)
        .join('\n') +
      '\n  </dict>\n'
    : '';
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${args}
  </array>
  <key>WatchPaths</key>
  <array>
${watch}
  </array>
${envXml}  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>${xmlStr(macLogPath())}</string>
  <key>StandardErrorPath</key><string>${xmlStr(macLogPath())}</string>
</dict>
</plist>
`;
}

function macInstall() {
  macRemoveLegacy();
  const plist = macPlistPath();
  ensureDir(path.dirname(plist));
  ensureDir(path.dirname(macLogPath()));
  fs.writeFileSync(plist, macPlist());
  tryExec('launchctl', ['unload', plist]); // ignore "not loaded"
  if (!tryExec('launchctl', ['load', '-w', plist])) return null;
  return plist;
}

function macUninstall() {
  macRemoveLegacy();
  const plist = macPlistPath();
  if (fs.existsSync(plist)) {
    if (!tryExec('launchctl', ['unload', plist]) && macActive()) throw new Error('launchctl unload failed');
    fs.rmSync(plist);
    return true;
  }
  return false;
}

function macActive() {
  if (!fs.existsSync(macPlistPath()) || process.env.AGENTGEAR_NO_ACTIVATE) return false;
  try {
    const out = execFileSync('launchctl', ['list'], { encoding: 'utf8' });
    return out.includes(LABEL);
  } catch {
    return false;
  }
}

/* ── Linux (systemd --user) ────────────────────────────────────────────── */

// systemd --user reads units from $XDG_CONFIG_HOME/systemd/user (default ~/.config)
const sdDir = () => path.join(xdgConfigHome() || path.join(HOME, '.config'), 'systemd', 'user');
const sdService = () => path.join(sdDir(), 'agentgear-sync.service');
const sdPath = () => path.join(sdDir(), 'agentgear-sync.path');

function linuxRemoveLegacy() {
  tryExec('systemctl', ['--user', 'disable', '--now', LEGACY_SD_UNITS[0]]);
  for (const u of LEGACY_SD_UNITS) {
    try {
      fs.rmSync(path.join(sdDir(), u));
    } catch {}
  }
}

function linuxInstall() {
  linuxRemoveLegacy();
  ensureDir(sdDir());
  const env = watcherEnv();
  // quoted, so a value with spaces (e.g. a config dir under "~/My Stuff")
  // stays one assignment; `%` is a unit-file specifier and must be doubled
  const sdQuote = (s) => String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/%/g, '%%');
  const envLines = Object.entries(env)
    .map(([k, v]) => `Environment="${sdQuote(`${k}=${v}`)}"`)
    .join('\n');
  fs.writeFileSync(
    sdService(),
    `[Unit]
Description=agentgear sync (skills + MCP servers + CLI awareness)

[Service]
Type=oneshot
${envLines}
ExecStart=:${watcherArgs().map(a => '"' + sdQuote(a) + '"').join(' ')}
`,
  );
  fs.writeFileSync(
    sdPath(),
    `[Unit]
Description=Watch the agentgear sources

[Path]
${watchPaths().map((p) => `PathChanged=${p.replace(/%/g, '%%')}`).join('\n')}
Unit=agentgear-sync.service

[Install]
WantedBy=default.target
`,
  );
  tryExec('systemctl', ['--user', 'daemon-reload']);
  if (!tryExec('systemctl', ['--user', 'enable', '--now', 'agentgear-sync.path'])) return null;
  return sdPath();
}

function linuxUninstall() {
  linuxRemoveLegacy();
  if (!tryExec('systemctl', ['--user', 'disable', '--now', 'agentgear-sync.path']) && linuxActive())
    throw new Error('systemctl disable failed');
  let removed = false;
  for (const f of [sdPath(), sdService()]) {
    if (fs.existsSync(f)) {
      fs.rmSync(f);
      removed = true;
    }
  }
  if (removed) tryExec('systemctl', ['--user', 'daemon-reload']);
  return removed;
}

function linuxActive() {
  if (!fs.existsSync(sdPath()) || process.env.AGENTGEAR_NO_ACTIVATE) return false;
  try {
    const out = execFileSync('systemctl', ['--user', 'is-active', 'agentgear-sync.path'], {
      encoding: 'utf8',
    });
    return out.trim() === 'active';
  } catch {
    return false;
  }
}

/* ── platform dispatch ─────────────────────────────────────────────────── */

const platform = process.platform; // 'darwin' | 'linux' | 'win32' | ...

function install() {
  if (platform === 'darwin') return { path: macInstall(), supported: true };
  if (platform === 'linux') return { path: linuxInstall(), supported: true };
  return { supported: false };
}
function uninstall() {
  if (platform === 'darwin') return { removed: macUninstall(), supported: true };
  if (platform === 'linux') return { removed: linuxUninstall(), supported: true };
  return { supported: false };
}
function active() {
  if (platform === 'darwin') return macActive();
  if (platform === 'linux') return linuxActive();
  return false;
}

/* ── command ───────────────────────────────────────────────────────────── */

export async function mcpAuto(options, sub) {
  const t = makeT(resolveLang(options));

  if (options.dryRun && (sub === 'on' || sub === 'off')) {
    console.log(t('mDryRun'));
    console.log(t('watchPreview', { action: sub }));
    return;
  }
  if (sub === 'on') {
    const r = install();
    if (!r.supported) {
      console.log(c.yellow(`\n  ${t('autoUnsupported')}\n`));
      return;
    }
    if (!r.path) { console.error(t('watchFailed')); process.exitCode = 1; return; }
    console.log(`\n  ${c.green('●')} ${t('autoOn')}`);
    console.log(c.dim(`  ${t('autoOnHint', { path: tildify(MCP_SOURCE) })}`));
    console.log(c.dim(`  ${tildify(r.path)}\n`));
    return;
  }

  if (sub === 'off') {
    const r = uninstall();
    if (!r.supported) {
      console.log(c.yellow(`\n  ${t('autoUnsupported')}\n`));
      return;
    }
    console.log(r.removed ? `\n  ${c.green('○')} ${t('autoOff')}\n` : `\n  ${c.dim(t('autoNotOn'))}\n`);
    return;
  }

  // status (default)
  if (platform !== 'darwin' && platform !== 'linux') {
    console.log(c.yellow(`\n  ${t('autoUnsupported')}\n`));
    return;
  }
  const unit = platform === 'darwin' ? macPlistPath() : sdPath();
  if (!fs.existsSync(unit)) { console.log(t('autoStatusOff')); return; }
  const running = active();
  console.log(running ? t('autoStatusOn') : t('watchInactive'));
  const unitText = fs.readFileSync(unit, 'utf8');
  const xmlText = (v) => v.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const watched = platform === 'darwin'
    ? [...(/<key>WatchPaths<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(unitText)?.[1] || '').matchAll(/<string>([^<]*)<\/string>/g)].map(m => xmlText(m[1]))
    : [...unitText.matchAll(/^PathChanged=(.*)$/gm)].map(m => m[1].replace(/%%/g, '%'));
  console.log(t('watchPathsLabel'));
  for (const p of watched) console.log('  ' + tildify(p));
  const runner = platform === 'darwin' ? unitText : fs.existsSync(sdService()) ? fs.readFileSync(sdService(), 'utf8') : '';
  if (!runner.includes('--watcher') || watchPaths().some(p => !watched.includes(p))) console.log(t('watchLegacy'));
  const { readHealth } = await import('./sync-all.js');
  const h = readHealth();
  console.log(t('watchLast') + ': ' + (h.at || t('watchUnknown')));
  console.log(t('watchSuccess') + ': ' + (h.lastSuccess || t('watchUnknown')));
  for (const failure of h.failures || []) console.log('  ! ' + failure.stage + ': ' + failure.reason);
  if (!running || h.failures?.length) process.exitCode = 1;
}

/** Used by `init` to switch automatic sync on without printing the full block. */
export function enableAuto() {
  const r = install();
  return r.supported && !!r.path;
}

export function autoSupported() {
  return platform === 'darwin' || platform === 'linux';
}
