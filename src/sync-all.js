import fs from 'node:fs';
import path from 'node:path';
import { sync } from './commands.js';
import { cliSync } from './clis.js';
import { instructionsSync } from './instructions.js';
import { mcpSync, localSourcePath } from './mcp.js';
import { pluginSync } from './plugins.js';
import { CONFIG_DIR, HOME } from './core.js';
import { MCP_SOURCE } from './registry.js';
import { makeT, resolveLang } from './i18n.js';

export const healthFile = path.join(CONFIG_DIR, 'watcher-status.json');
export function readHealth() {
  try { return JSON.parse(fs.readFileSync(healthFile, 'utf8')); } catch { return {}; }
}

// Stages write to the same bookkeeping file. Run them in order, and allow an
// independent stage to finish even when an earlier one failed.
export async function syncAll(options) {
  const t = makeT(resolveLang(options));
  const watch = options.watcher && !options.dryRun;
  if (watch && process.platform === 'darwin') {
    const log = path.join(HOME, 'Library', 'Logs', 'agentgear-sync.log');
    if (fs.lstatSync(log, { throwIfNoEntry: false })?.isFile() && fs.statSync(log).size > 1048576) fs.truncateSync(log);
  }
  const stages = [['skills', sync], ['mcp', mcpSync], ['cli', cliSync], ['instructions', instructionsSync], ['plugin', pluginSync]];
  if (options.dryRun) console.log(t('mDryRun'));
  const failures = [];
  for (const [stage, run] of stages) {
    if (stage === 'mcp' && ![MCP_SOURCE, localSourcePath(MCP_SOURCE)].some(p => fs.lstatSync(p, { throwIfNoEntry: false }))) {
      console.log(t('allNoMcp')); continue;
    }
    process.exitCode = 0;
    let reason = '';
    try {
      await run({ ...options, source: stage === 'skills' ? options.source : undefined, ifChanged: watch,
        onFailure: (message) => { reason = message; } });
    } catch (e) {
      reason = e.code || t('stageFailed');
      console.error(stage, reason);
      process.exitCode = 1;
    }
    if (process.exitCode) failures.push({ stage, reason: reason || t('stageFailed') });
  }
  process.exitCode = failures.length ? 1 : 0;
  if (failures.length) console.error(t('allFailed', { names: failures.map(x => x.stage).join(', ') }));
  if (watch) {
    const at = new Date().toISOString();
    const status = { at, failures, lastSuccess: failures.length ? readHealth().lastSuccess || null : at };
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    const tmp = healthFile + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(status) + '\n', { mode: 0o600, flag: 'wx' });
    fs.renameSync(tmp, healthFile);
  }
}
