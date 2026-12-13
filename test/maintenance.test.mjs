import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { makeHome } from './helpers.mjs';

function setup() {
  const h = makeHome();
  fs.mkdirSync(h.p('.codex'));
  fs.mkdirSync(h.p('.agents', 'skills', 'demo'), { recursive: true });
  fs.writeFileSync(h.p('.agents', 'skills', 'demo', 'SKILL.md'), '# demo\n');
  h.run('init', '--auto', 'no', '--migrate', 'no', '--share-plugins', 'none');
  return h;
}

test('doctor fixes a missing skill, retains foreign links and only prunes managed dangling links', () => {
  const { run, p } = setup();
  const dest = p('.codex', 'skills', 'demo');
  fs.unlinkSync(dest);
  const old = p('.codex', 'skills', 'old');
  fs.symlinkSync(p('.agents', 'skills', 'old'), old);
  assert.throws(() => run('doctor', '--fix', '--dry-run'), e => e.stdout.includes('+ ~/.codex/skills/demo'));
  assert.equal(fs.existsSync(dest), false);
  assert.ok(fs.lstatSync(old).isSymbolicLink());
  run('doctor', '--fix');
  assert.equal(fs.realpathSync(dest), fs.realpathSync(p('.agents', 'skills', 'demo')));
  assert.equal(fs.lstatSync(old, { throwIfNoEntry: false }), undefined);
  fs.unlinkSync(dest);
  fs.mkdirSync(p('mine'));
  fs.symlinkSync(p('mine'), dest);
  assert.match(run('status'), /1 wrong target/);
  assert.throws(() => run('doctor', '--fix'), e => e.status === 1 && /another location/.test(e.stdout));
  assert.equal(fs.readlinkSync(dest), p('mine'));
});

test('diff previews five stages without writes and sync --all applies them', () => {
  const { run, p, writeJson } = setup();
  fs.unlinkSync(p('.codex', 'skills', 'demo'));
  writeJson(p('.agents', 'mcp.json'), { local: { command: 'test-fixture' } });
  writeJson(p('.agents', 'plugins.json'), { marketplaces: {}, plugins: {} });
  fs.mkdirSync(p('bin'));
  fs.writeFileSync(p('bin', 'sample'), '', { mode: 0o755 });
  fs.writeFileSync(p('.agents', 'AGENTS.md'), 'Fixture instructions');
  const config = p('.config', 'agentgear', 'config.json');
  const old = fs.readFileSync(config, 'utf8');
  const preview = run('diff');
  for (const part of ['+ demo', 'local', 'cli sync', 'instructions sync', 'plugin sync']) assert.ok(preview.includes(part), part);
  assert.equal(fs.readFileSync(config, 'utf8'), old);
  assert.equal(fs.existsSync(p('.codex', 'skills', 'demo')), false);
  assert.equal(fs.existsSync(p('.codex', 'config.toml')), false);
  assert.equal(fs.existsSync(p('.codex', 'AGENTS.md')), false);
  run('sync', '--all');
  assert.ok(fs.existsSync(p('.codex', 'skills', 'demo', 'SKILL.md')));
  assert.match(fs.readFileSync(p('.codex', 'config.toml'), 'utf8'), /test-fixture/);
  const instructions = fs.readFileSync(p('.codex', 'AGENTS.md'), 'utf8');
  assert.ok(instructions.includes('sample') && instructions.includes('Fixture instructions'));
  assert.ok(!run('diff').includes('+ demo'));
});

test('watcher finishes remaining stages, records the failure and retains its last successful run', () => {
  const { run, p, readJson } = setup();
  const file = p('.config', 'agentgear', 'watcher-status.json');
  run('sync', '--all', '--watcher');
  const good = readJson(file).lastSuccess;
  assert.ok(good);
  fs.writeFileSync(p('.agents', 'mcp.json'), '{');
  fs.writeFileSync(p('.agents', 'AGENTS.md'), 'After the failure');
  assert.throws(() => run('sync', '--all', '--watcher'), e => e.status === 1 && e.stdout.includes('instructions sync'));
  assert.match(fs.readFileSync(p('.codex', 'AGENTS.md'), 'utf8'), /After the failure/);
  const result = readJson(file);
  assert.equal(result.lastSuccess, good);
  assert.deepEqual(result.failures.map(f => f.stage), ['mcp']);
  assert.match(result.failures[0].reason, /JSON/i);
  fs.writeFileSync(p('.agents', 'mcp.json'), '{}');
  run('sync', '--all', '--watcher');
  assert.deepEqual(readJson(file).failures, []);
});

test('watcher on/off previews leave the service definition untouched', { skip: !['darwin','linux'].includes(process.platform) }, () => {
  const { run, p } = makeHome();
  const unit = process.platform === 'darwin' ? p('Library', 'LaunchAgents', 'com.agentgear.sync.plist') : p('.config', 'systemd', 'user', 'agentgear-sync.path');
  assert.match(run('mcp', 'auto', 'on', '--dry-run'), /dry-run/);
  assert.equal(fs.existsSync(unit), false);
  run('mcp', 'auto', 'on');
  const before = fs.readFileSync(unit);
  run('mcp', 'auto', 'off', '--dry-run');
  assert.deepEqual(fs.readFileSync(unit), before);
  run('mcp', 'auto', 'off');
  assert.equal(fs.existsSync(unit), false);
});

function gitFixture() {
  const h = makeHome();
  const store = h.p('.agents');
  const bare = h.p('remote.git');
  h.writeJson(path.join(store, 'mcp.json'), { mcpServers: {} });
  const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { env: h.baseEnv, encoding: 'utf8', stdio: ['ignore','pipe','pipe'] }).trim();
  git(h.home, 'init', '-q', '-b', 'main', '--bare', bare);
  h.run('remote', 'init', bare);
  return { ...h, store, bare, git };
}

test('remote push refuses protected index entries and protected local history', () => {
  const { run, git, store, bare, p, writeJson } = gitFixture();
  writeJson(p('.agents', 'mcp.local.json'), { local: { command: 'fixture' } });
  git(store, 'add', '-f', 'mcp.local.json');
  const refused = () => assert.throws(() => run('remote', 'push'), e => e.status === 1 && /Refusing to publish/.test(e.stderr));
  refused();
  git(store, 'commit', '-qm', 'Fixture state');
  git(store, 'rm', '-q', 'mcp.local.json');
  git(store, 'commit', '-qm', 'Remove fixture');
  refused();
  assert.equal(git(bare, 'for-each-ref'), '');
});

test('remote push validates malformed MCP and all earlier shared MCP blobs before publishing', () => {
  const { run, git, store, bare, p, writeJson } = gitFixture();
  fs.writeFileSync(p('.agents', 'mcp.json'), '{');
  assert.throws(() => run('remote', 'push'), e => e.status === 1 && /Refusing to publish/.test(e.stdout));
  writeJson(p('.agents', 'mcp.json'), { demo: { env: { DEMO: 'fixture-value' } } });
  git(store, 'add', 'mcp.json'); git(store, 'commit', '-qm', 'Local draft');
  writeJson(p('.agents', 'mcp.json'), {});
  assert.throws(() => run('remote', 'push'), e => e.status === 1 && !e.stderr.includes('fixture-value'));
  assert.equal(git(bare, 'for-each-ref'), '');
});

test('remote push retries an existing commit with a clean worktree and sets the upstream', () => {
  const { run, git, store, bare, p } = gitFixture();
  git(store, 'remote', 'set-url', 'origin', p('unavailable.git'));
  assert.throws(() => run('remote', 'push'), e => e.status === 1);
  const commit = git(store, 'rev-parse', 'HEAD');
  assert.equal(git(store, 'status', '--porcelain'), '');
  git(store, 'remote', 'set-url', 'origin', bare);
  run('remote', 'push');
  assert.equal(git(bare, 'rev-parse', 'refs/heads/main'), commit);
  assert.equal(git(store, 'rev-parse', '--abbrev-ref', '@{upstream}'), 'origin/main');
});

test('doctor leaves an incomplete source skill unlinked', () => {
  const { run, p } = setup();
  fs.mkdirSync(p('.agents', 'skills', 'unfinished'));
  assert.throws(() => run('doctor', '--fix'), e => e.status === 1 && e.stdout.includes('SKILL.md'));
  assert.equal(fs.existsSync(p('.codex', 'skills', 'unfinished')), false);
});

test('watcher keeps an outstanding plugin failure visible until a successful retry', () => {
  const { run, p, readJson, writeJson } = setup();
  writeJson(p('.agents', 'plugins.json'), { plugins: {} });
  run('plugin', 'sync');
  const cfgPath = p('.config', 'agentgear', 'config.json');
  const cfg = readJson(cfgPath);
  cfg.pluginSync.ok = false;
  writeJson(cfgPath, cfg);
  assert.throws(() => run('sync', '--all', '--watcher'), e => e.status === 1 && e.stderr.includes('Previous plugin sync failed'));
  assert.equal(readJson(p('.config', 'agentgear', 'watcher-status.json')).failures[0].stage, 'plugin');
  run('plugin', 'sync');
  run('sync', '--all', '--watcher');
});

test('missing option values must not swallow a preview flag and apply changes', () => {
  const { run, p, writeJson } = setup();
  const file = p('.codex/config.toml');
  writeJson(p('.agents/mcp.json'), { service: { command: 'example' } });
  for (const args of [['--lang', '--dry-run'], ['--source'], ['--source='], ['--dry-run=true']]) {
    assert.throws(() => run('mcp', 'sync', ...args), error => error.status === 1);
    assert.equal(fs.existsSync(file), false);
  }
  run('mcp', 'sync', '--lang=en', '--dry-run');
  assert.equal(fs.existsSync(file), false);
});
