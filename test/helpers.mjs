import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../bin/cli.js', import.meta.url));

/** Run the CLI inside an isolated fake HOME. */
export function makeHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'asl-test-'));
  const baseEnv = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    CLAUDE_CONFIG_DIR: '',
    CODEX_HOME: '',
    XDG_CONFIG_HOME: '',
    XDG_CACHE_HOME: path.join(home, '.cache'),
    XDG_STATE_HOME: path.join(home, '.local', 'state'),
    AGENTGEAR_LANG: '',
    GIT_AUTHOR_NAME: 'Agentgear Test',
    GIT_AUTHOR_EMAIL: 'agentgear@example.invalid',
    GIT_COMMITTER_NAME: 'Agentgear Test',
    GIT_COMMITTER_EMAIL: 'agentgear@example.invalid',
    ASL_LANG: 'en',
    // NEVER let a fake-HOME test touch launchctl/systemd: the service domain is
    // per-user, so activating here would replace the user's real watcher job.
    AGENTGEAR_NO_ACTIVATE: '1',
    // nor run the real claude/codex/agy (doctor surveys plugins): plugin tests
    // point this at fake CLIs, every other test at an empty folder
    AGENTGEAR_PLUGIN_BIN_DIRS: path.join(home, 'no-plugin-clis'),
  };
  const runEnv = (envOverrides, ...args) =>
    execFileSync(process.execPath, [CLI, ...args], {
      encoding: 'utf8',
      env: { ...baseEnv, ...envOverrides },
    });
  const run = (...args) => runEnv({}, ...args);
  const p = (...seg) => path.join(home, ...seg);
  const writeJson = (file, obj) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(obj, null, 2) + '\n');
  };
  const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
  return { home, run, runEnv, baseEnv, p, writeJson, readJson };
}
