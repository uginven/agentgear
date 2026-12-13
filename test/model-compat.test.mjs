import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { makeHome } from './helpers.mjs';

function setup(t) {
  const h = makeHome();
  t.after(() => fs.rmSync(h.home, { recursive: true, force: true }));
  fs.mkdirSync(h.p('.codex'));
  fs.mkdirSync(h.p('.agents/skills'), { recursive: true });
  h.writeJson(h.p('.config/agentgear/config.json'), { source: h.p('.agents/skills') });
  return { ...h, file: h.p('.codex/config.toml'), source: h.p('.agents/mcp.json') };
}
const read = (file) => fs.readFileSync(file, 'utf8');

test('model settings, named profiles and user-owned TOML tables survive a full sync', (t) => {
  const { p, run, file, source, writeJson, readJson } = setup(t);
  const settings = [
    'model = "gpt-6.3-astra"',
    'model_reasoning_effort = "ultra"',
    '[notice.model_migrations]',
    '"gpt-6.2-astra" = "gpt-6.3-astra"',
    "[ 'mcp_servers' . 'private.svc' ] # local",
    "command = 'personal'",
    "[ mcp_servers . 'private.svc' . env ]",
    "EXAMPLE = 'test'",
    "[ plugins . 'calendar@local' ]",
    'enabled = true',
    '',
  ].join('\n');
  fs.writeFileSync(file, settings);
  const profile = p('.codex/work.config.toml');
  const other = 'model = "gpt-6.2-sol"\nmodel_reasoning_effort = "high"\n';
  fs.writeFileSync(profile, other);
  const claude = p('.claude/settings.json');
  const agy = p('.gemini/antigravity-cli/settings.json');
  fs.mkdirSync(p('.gemini/config'), { recursive: true });
  writeJson(claude, { model: 'opus', effortLevel: 'high' });
  writeJson(agy, { model: 'Gemini 4 Neon (High)' });
  const unchanged = [claude, agy, profile].map(read);
  writeJson(source, { mcpServers: {
    'private.svc': { command: 'wrong' }, calendar: { command: 'redundant' }, demo: { command: 'good' },
  } });
  run('diff');
  assert.equal(read(file), settings);
  run('sync', '--all');
  const synced = read(file);
  assert.ok(synced.startsWith(settings));
  assert.equal(readJson(p('.gemini/config/mcp_config.json')).mcpServers.demo.command, 'good');
  assert.doesNotMatch(synced, /wrong|redundant/);
  assert.match(synced, /command = "good"/);
  run('sync', '--all');
  assert.equal(read(file), synced);
  assert.deepEqual([claude, agy, profile].map(read), unchanged);
  writeJson(source, { mcpServers: {} });
  run('mcp', 'sync');
  assert.equal(read(file), settings);
  run('mcp', 'import');
  assert.deepEqual(readJson(source).mcpServers['private.svc'], { command: 'personal', env: { EXAMPLE: 'test' } });
});

test('examples in multiline model instructions cannot become MCP or plugin registrations', (t) => {
  const { run, file, source, writeJson, readJson } = setup(t);
  const instructions = [
    'model = "future-model"',
    "developer_instructions = '''",
    '# >>> agentgear (managed) — do not edit inside this block >>>',
    '[mcp_servers.example]',
    'command = "never-import-this"',
    '# <<< agentgear (managed) <<<',
    '[plugins."demo@sample"]',
    "'''",
    '',
  ].join('\n');
  fs.writeFileSync(file, instructions);
  writeJson(source, { mcpServers: { demo: { command: 'real' } } });
  run('mcp', 'import');
  assert.deepEqual(Object.keys(readJson(source).mcpServers), ['demo']);
  run('mcp', 'sync');
  assert.ok(read(file).startsWith(instructions));
  assert.match(read(file), /command = "real"/);
  writeJson(source, { mcpServers: {} });
  run('mcp', 'sync');
  assert.equal(read(file), instructions);
});

test('MCP sync ignores literal table headers in multiline text and handles multiline arguments', (t) => {
  const { run, file, source, readJson } = setup(t);
  fs.writeFileSync(file, [
    'developer_instructions = """',
    '[mcp_servers.example]',
    'command = "example"',
    '"""',
    '[mcp_servers.real]',
    'command = "node"',
    'args = [',
    '  "a]b", # first',
    '  "two#2",',
    ']',
    '',
  ].join('\n'));
  run('mcp', 'import');
  assert.deepEqual(readJson(source).mcpServers, { real: { command: 'node', args: ['a]b', 'two#2'] } });
});

test('malformed MCP definitions and partial local entries leave previous settings intact', (t) => {
  const { p, file, source, run, writeJson } = setup(t);
  writeJson(p('.claude.json'), { preference: 'keep' });
  writeJson(source, { mcpServers: { example: { command: 'good' } } });
  run('mcp', 'sync');
  const files = [file, p('.claude.json'), p('.config/agentgear/config.json')];
  const before = files.map(read);
  for (const def of [null, [], 'invalid', {}, { command: '' }, { command: 'new', args: 'text' }, { env: [] }]) {
    writeJson(source, { mcpServers: { example: def } });
    assert.throws(() => run('mcp', 'sync'), e => e.status === 1 && /invalid MCP/.test(e.stdout));
    assert.deepEqual(files.map(read), before);
  }
  writeJson(source, { mcpServers: { example: { command: 'new' } } });
  writeJson(p('.agents/mcp.local.json'), { mcpServers: { orphan: { env: { SECRET: 'local-value' } } } });
  assert.throws(() => run('mcp', 'sync', '--dry-run'), e =>
    e.status === 1 && e.stdout.includes('mcp.local.json') && !e.stdout.includes('local-value'));
  assert.deepEqual(files.map(read), before);
});

test('local HTTP settings win across header and URL dialects', (t) => {
  const { p, run, file, source, writeJson, readJson } = setup(t);
  writeJson(p('.claude.json'), {});
  writeJson(source, { mcpServers: { example: { url: 'https://old.invalid', headers: { A: 'shared', B: 'keep' } } } });
  writeJson(p('.agents/mcp.local.json'), { mcpServers: {
    example: { serverUrl: 'https://new.invalid', http_headers: { A: 'local' } },
  } });
  run('mcp', 'sync');
  assert.deepEqual(readJson(p('.claude.json')).mcpServers.example, {
    url: 'https://new.invalid', type: 'http', headers: { A: 'local', B: 'keep' },
  });
  assert.match(read(file), /http_headers = \{ A = "local", B = "keep" \}/);
  assert.doesNotMatch(read(file), /old\.invalid|shared|serverUrl/);
});

test('a managed duplicate from an older sync is removed without claiming the original', (t) => {
  const { run, file, source, writeJson } = setup(t);
  writeJson(source, { mcpServers: { svc: { command: 'shared' } } });
  run('mcp', 'sync');
  const original = "[mcp_servers.'svc']\ncommand = 'personal'\n";
  fs.writeFileSync(file, original + '\n' + read(file));
  run('mcp', 'sync');
  assert.equal(read(file), original);
  writeJson(source, { mcpServers: {} });
  run('mcp', 'sync');
  assert.equal(read(file), original);
});

test('the global Codex override is reported without editing it or exposing its text', (t) => {
  const { p, runEnv } = setup(t);
  const home = p('other-codex');
  const env = { CODEX_HOME: home };
  fs.mkdirSync(home);
  const file = p('other-codex/AGENTS.override.md');
  fs.writeFileSync(file, 'private-override\n');
  fs.writeFileSync(p('.agents/AGENTS.md'), 'base rules\n');
  runEnv(env, 'instructions', 'sync');
  const out = runEnv(env, 'doctor', '--fix');
  assert.match(out, /other-codex\/AGENTS.override.md/);
  assert.doesNotMatch(out, /private-override/);
  assert.equal(read(file), 'private-override\n');
  fs.writeFileSync(file, '  \n');
  assert.doesNotMatch(runEnv(env, 'doctor'), /AGENTS.override.md/);
});

test('dotted and inline server definitions cannot create a duplicate or reopen a sealed table', (t) => {
  const { run, file, source, writeJson, readJson } = setup(t);
  for (const original of [
    "mcp_servers.local.command = 'private'\n",
    "[mcp_servers]\nlocal = { command = 'private' }\n",
    "mcp_servers = { local = { command = 'private' } }\n",
  ]) {
    fs.writeFileSync(file, original);
    writeJson(source, { mcpServers: { local: { command: 'other' } } });
    run('mcp', 'sync');
    assert.equal(read(file), original);
    writeJson(source, { mcpServers: {} });
    run('mcp', 'import');
    assert.equal(readJson(source).mcpServers.local.command, 'private');
  }
  const original = read(file);
  writeJson(source, { mcpServers: { new: { command: 'shared' } } });
  assert.throws(() => run('mcp', 'sync'), e => e.status === 1 && e.stdout.includes('inline'));
  assert.equal(read(file), original);
});
