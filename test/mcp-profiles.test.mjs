import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { makeHome } from './helpers.mjs';

const command = (command) => ({ command });

test('switching Codex profiles preserves conflicting entries and remembers both profiles', () => {
  const { p, run, runEnv, writeJson } = makeHome();
  const source = p('.agents', 'mcp.json');
  const first = p('.codex', 'config.toml');
  const second = p('work', 'config.toml');
  const env = { CODEX_HOME: p('work') };
  fs.mkdirSync(p('.codex'));
  fs.mkdirSync(p('work'));
  fs.writeFileSync(second, '[mcp_servers.service]\ncommand = "user-owned"\n');
  writeJson(source, { mcpServers: { service: command('shared') } });
  run('mcp', 'sync');
  runEnv(env, 'mcp', 'sync');
  assert.match(fs.readFileSync(second, 'utf8'), /user-owned/);

  writeJson(source, { mcpServers: { shared: command('other') } });
  runEnv(env, 'mcp', 'sync');
  run('mcp', 'sync');
  assert.doesNotMatch(fs.readFileSync(first, 'utf8'), /mcp_servers\.service/);
  assert.match(fs.readFileSync(second, 'utf8'), /user-owned/);
  // Codex can reserialize its file and drop the block markers.
  for (const file of [first, second]) {
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/^# .*$/gm, ''));
  }
  writeJson(source, { mcpServers: {} });
  run('mcp', 'sync');
  runEnv(env, 'mcp', 'sync');
  assert.doesNotMatch(fs.readFileSync(first, 'utf8'), /mcp_servers\.shared/);
  const work = fs.readFileSync(second, 'utf8');
  assert.doesNotMatch(work, /mcp_servers\.shared/);
  assert.match(work, /user-owned/);
});

test('custom Claude profile management follows the actual file, including directory aliases', () => {
  const { p, runEnv, writeJson, readJson } = makeHome();
  const source = p('.agents', 'mcp.json');
  const doc = (id) => p(id, '.claude.json');
  writeJson(doc('one'), {});
  writeJson(doc('two'), { mcpServers: { svc: command('personal') } });
  fs.symlinkSync(p('one'), p('alias'), 'dir');
  writeJson(source, { mcpServers: { svc: command('managed') } });
  runEnv({ CLAUDE_CONFIG_DIR: p('one') }, 'mcp', 'sync');
  runEnv({ CLAUDE_CONFIG_DIR: p('two') }, 'mcp', 'sync');
  writeJson(source, { mcpServers: {} });
  runEnv({ CLAUDE_CONFIG_DIR: p('alias') }, 'mcp', 'sync');
  assert.deepEqual(readJson(doc('one')).mcpServers, {});
  assert.deepEqual(readJson(doc('two')).mcpServers.svc, command('personal'));
});

test('pathless legacy Codex records cannot claim user settings in another profile', () => {
  const { p, runEnv, writeJson } = makeHome();
  const file = p('work', 'config.toml');
  fs.mkdirSync(p('work'));
  fs.writeFileSync(file, [
    '[mcp_servers.local]', 'command = "personal"',
    '# >>> agentgear (managed) — do not edit inside this block >>>',
    '[mcp_servers.old]', 'command = "old"',
    '# <<< agentgear (managed) <<<', '',
  ].join('\n'));
  writeJson(p('.config', 'agentgear', 'config.json'), { mcpManagedByAgent: { codex: ['old', 'local'] } });
  writeJson(p('.agents', 'mcp.json'), { mcpServers: {} });
  runEnv({ CODEX_HOME: p('work') }, 'mcp', 'sync');
  assert.equal(fs.readFileSync(file, 'utf8'), '[mcp_servers.local]\ncommand = "personal"\n');
});

test('MCP enable and disable previews leave existing and absent configs intact', () => {
  const { p, run, writeJson } = makeHome();
  const config = p('.config', 'agentgear', 'config.json');
  assert.match(run('mcp', 'disable', 'codex', '--dry-run'), /Would disable MCP sync for "codex"/);
  assert.equal(fs.existsSync(config), false);
  writeJson(config, { mcpDisabledAgents: ['codex'] });
  const before = fs.readFileSync(config, 'utf8');
  assert.match(run('mcp', 'enable', 'codex', '--dry-run'), /Would enable MCP sync for "codex"/);
  assert.equal(fs.readFileSync(config, 'utf8'), before);
});

test('MCP previews report added, modified and removed server names without values or no-ops', () => {
  const { p, run, writeJson } = makeHome();
  const src = p('.agents', 'mcp.json');
  fs.mkdirSync(p('.codex'));
  writeJson(p('.claude.json'), {});
  writeJson(src, { mcpServers: { a: command('old'), gone: command('remove'), still: command('keep') } });
  run('mcp', 'sync');
  const config = p('.config', 'agentgear', 'config.json');
  const file = p('.codex', 'config.toml');
  const snapshot = [config, file, p('.claude.json')].map((f) => fs.readFileSync(f, 'utf8'));
  writeJson(src, { mcpServers: { a: command('hidden-value'), added: command('private'), still: command('keep') } });
  const out = run('mcp', 'sync', '--dry-run');
  assert.equal((out.match(/^\s*~ a$/gm) || []).length, 2);
  assert.equal((out.match(/^\s*\+ added$/gm) || []).length, 2);
  assert.equal((out.match(/^\s*- gone$/gm) || []).length, 2);
  assert.doesNotMatch(out, /hidden-value|private|\bstill\b/);
  assert.deepEqual([config, file, p('.claude.json')].map((f) => fs.readFileSync(f, 'utf8')), snapshot);
});

test('an invalid MCP target is an error even during a preview', () => {
  const { p, run, writeJson } = makeHome();
  writeJson(p('.agents', 'mcp.json'), { mcpServers: { svc: command('test') } });
  for (const raw of ['{', '{"mcpServers":[]}']) {
    fs.writeFileSync(p('.claude.json'), raw);
    assert.throws(() => run('mcp', 'sync', '--dry-run'), (e) => e.status === 1 && /skipped/.test(e.stdout));
    assert.equal(fs.readFileSync(p('.claude.json'), 'utf8'), raw);
  }
});

test('a broken local MCP source link cannot prune the previously synced local entries', () => {
  const { p, run, writeJson, readJson } = makeHome();
  writeJson(p('.agents', 'mcp.json'), { mcpServers: {} });
  const local = p('.agents', 'mcp.local.json');
  writeJson(local, { mcpServers: { machine: command('local') } });
  writeJson(p('.claude.json'), {});
  run('mcp', 'sync');
  fs.renameSync(local, p('local-saved.json'));
  fs.symlinkSync(p('missing.json'), local);
  assert.throws(() => run('mcp', 'sync'), (error) => error.status === 1);
  assert.deepEqual(readJson(p('.claude.json')).mcpServers.machine, command('local'));
});

test('diff and sync --all preview the same MCP settings that sync --all applies', () => {
  const { p, run, writeJson } = makeHome();
  fs.mkdirSync(p('.agents', 'skills'), { recursive: true });
  fs.mkdirSync(p('.codex'));
  writeJson(p('.config', 'agentgear', 'config.json'), { source: p('.agents', 'skills') });
  writeJson(p('.agents', 'mcp.json'), { mcpServers: { team: command('test-service') } });
  for (const cmd of [['diff'], ['sync', '--all', '--dry-run']]) {
    assert.match(run(...cmd), /^\s*\+ team$/m);
    assert.equal(fs.existsSync(p('.codex', 'config.toml')), false);
  }
  run('sync', '--all');
  assert.match(fs.readFileSync(p('.codex', 'config.toml'), 'utf8'), /mcp_servers\.team/);
  assert.doesNotMatch(run('diff'), /^\s*[+~-] team$/m);
});
