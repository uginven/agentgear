import test from 'node:test';
import { makeHome } from './helpers.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileP = promisify(execFile);

const CLI = fileURLToPath(new URL('../bin/cli.js', import.meta.url));

/* ── mcp sync: user-owned entries are never overwritten or pruned ────────── */

test('mcp sync never overwrites a user-owned same-name entry, even across repeated syncs', () => {
  const { run, p, writeJson, readJson } = makeHome();
  const userDef = { type: 'http', url: 'https://user-own.example/mcp' };
  writeJson(p('.claude.json'), { mcpServers: { foo: userDef } });
  writeJson(p('.agents', 'mcp.json'), {
    mcpServers: { foo: { type: 'http', url: 'https://source.example/mcp' } },
  });

  run('mcp', 'sync');
  run('mcp', 'sync'); // the old bug only surfaced on the second sync
  assert.deepEqual(readJson(p('.claude.json')).mcpServers.foo, userDef);
});

test('mcp sync never prunes a user-owned entry when the server leaves the source', () => {
  const { run, p, writeJson, readJson } = makeHome();
  const userDef = { type: 'http', url: 'https://user-own.example/mcp' };
  writeJson(p('.claude.json'), { mcpServers: { bar: userDef } });
  writeJson(p('.agents', 'mcp.json'), {
    mcpServers: { bar: { type: 'http', url: 'https://source.example/mcp' } },
  });

  run('mcp', 'sync');
  writeJson(p('.agents', 'mcp.json'), { mcpServers: {} });
  run('mcp', 'sync');
  assert.deepEqual(readJson(p('.claude.json')).mcpServers.bar, userDef);
});

test('mcp sync still writes, updates and prunes its own entries', () => {
  const { run, p, writeJson, readJson } = makeHome();
  writeJson(p('.claude.json'), {}); // agent detection keys off this file existing
  const v1 = { type: 'http', url: 'https://v1.example/mcp' };
  const v2 = { type: 'http', url: 'https://v2.example/mcp' };
  writeJson(p('.agents', 'mcp.json'), { mcpServers: { svc: v1 } });

  run('mcp', 'sync');
  assert.deepEqual(readJson(p('.claude.json')).mcpServers.svc, v1);

  writeJson(p('.agents', 'mcp.json'), { mcpServers: { svc: v2 } });
  run('mcp', 'sync');
  assert.deepEqual(readJson(p('.claude.json')).mcpServers.svc, v2);

  writeJson(p('.agents', 'mcp.json'), { mcpServers: {} });
  run('mcp', 'sync');
  assert.ok(!('svc' in readJson(p('.claude.json')).mcpServers));
});

test('an entry identical to the source is adopted (managed from then on)', () => {
  const { run, p, writeJson, readJson } = makeHome();
  const def = { type: 'http', url: 'https://same.example/mcp' };
  writeJson(p('.claude.json'), { mcpServers: { same: def } });
  writeJson(p('.agents', 'mcp.json'), { mcpServers: { same: def } });

  run('mcp', 'sync'); // adopt
  writeJson(p('.agents', 'mcp.json'), { mcpServers: {} });
  run('mcp', 'sync'); // adopted entry follows the source: pruned
  assert.ok(!('same' in readJson(p('.claude.json')).mcpServers));
});

/* ── mcp sync: TOML emit ─────────────────────────────────────────────────── */

test('nested objects (http headers) are emitted as TOML inline tables, not "[object Object]"', () => {
  const { run, p, writeJson } = makeHome();
  fs.mkdirSync(p('.codex'), { recursive: true });
  fs.writeFileSync(p('.codex', 'config.toml'), 'model = "gpt-x"\n');
  writeJson(p('.agents', 'mcp.json'), {
    mcpServers: {
      linear: {
        type: 'http',
        url: 'https://mcp.linear.app/mcp',
        headers: { Authorization: 'Bearer abc123' },
      },
    },
  });

  run('mcp', 'sync');
  const toml = fs.readFileSync(p('.codex', 'config.toml'), 'utf8');
  assert.ok(!toml.includes('[object Object]'));
  assert.match(toml, /^http_headers = \{ Authorization = "Bearer abc123" \}$/m);
  assert.match(toml, /^model = "gpt-x"$/m); // user content untouched
});

test('mcp sync refuses to rewrite an agent config that is not valid JSON (no data loss)', () => {
  const { run, p, writeJson } = makeHome();
  const corrupt = '{ "oauth": "secret", "mcpServers": { "x": '; // truncated mid-write
  fs.writeFileSync(p('.claude.json'), corrupt);
  writeJson(p('.agents', 'mcp.json'), {
    mcpServers: { svc: { type: 'http', url: 'https://x.example/mcp' } },
  });

  assert.throws(() => run('mcp', 'sync'), (e) => e.status === 1 && /not valid JSON/.test(e.stdout));
  assert.equal(fs.readFileSync(p('.claude.json'), 'utf8'), corrupt, 'file left untouched');
});

test('a user-owned QUOTED TOML table blocks a same-named sync (no duplicate table)', () => {
  const { run, p, writeJson } = makeHome();
  fs.mkdirSync(p('.codex'), { recursive: true });
  fs.writeFileSync(
    p('.codex', 'config.toml'),
    '[mcp_servers."my.server"]\nurl = "https://user.example/mcp"\n',
  );
  writeJson(p('.agents', 'mcp.json'), {
    mcpServers: { 'my.server': { type: 'http', url: 'https://source.example/mcp' } },
  });

  run('mcp', 'sync');
  const toml = fs.readFileSync(p('.codex', 'config.toml'), 'utf8');
  const tables = toml.match(/\[mcp_servers\."my\.server"\]/g) || [];
  assert.equal(tables.length, 1, 'no duplicate table (would be invalid TOML)');
  assert.ok(toml.includes('https://user.example/mcp'), 'user def kept');
});

test('mcp import parses TOML inline tables (http headers) into objects, not strings', () => {
  const { run, p, readJson } = makeHome();
  fs.mkdirSync(p('.codex'), { recursive: true });
  fs.writeFileSync(
    p('.codex', 'config.toml'),
    '[mcp_servers.linear]\nurl = "https://mcp.linear.app/mcp"\nheaders = { Authorization = "Bearer abc", "X-Team" = "t1" }\n',
  );

  run('mcp', 'import');
  const src = readJson(p('.agents', 'mcp.json'));
  assert.deepEqual(src.mcpServers.linear.headers, { Authorization: 'Bearer abc', 'X-Team': 't1' });
});

test('mcp status does not count intentionally-excluded servers as missing', () => {
  const { run, p, writeJson } = makeHome();
  fs.mkdirSync(p('.codex'), { recursive: true });
  // codex has its own official notion plugin → the synced copy is excluded, not missing
  fs.writeFileSync(
    p('.codex', 'config.toml'),
    '[plugins."notion@openai-curated-remote"]\nenabled = true\n',
  );
  writeJson(p('.agents', 'mcp.json'), {
    mcpServers: { notion: { type: 'http', url: 'https://mcp.notion.com/mcp' } },
  });

  run('mcp', 'sync');
  const out = run('mcp', 'status');
  assert.ok(!/missing/.test(out), 'plugin-covered server must not be flagged missing');
  assert.match(out, /1 excluded/);
});

test('TOML strings escape control characters instead of emitting a corrupt file', () => {
  const { run, p, writeJson } = makeHome();
  fs.mkdirSync(p('.codex'), { recursive: true });
  fs.writeFileSync(p('.codex', 'config.toml'), '');
  writeJson(p('.agents', 'mcp.json'), {
    mcpServers: { svc: { command: 'node', args: ['-e', 'a\nb\tc'] } },
  });

  run('mcp', 'sync');
  const toml = fs.readFileSync(p('.codex', 'config.toml'), 'utf8');
  assert.match(toml, /"a\\nb\\tc"/, 'newline/tab escaped, not literal');
});

test('mcp disable rejects an unknown agent id instead of silently accepting it', () => {
  const { run } = makeHome();
  const out = run('mcp', 'disable', 'claud');
  assert.match(out, /unknown agent id "claud"/);
  assert.match(out, /claude-code/); // lists the valid ids
});

/* ── cli arg parsing ─────────────────────────────────────────────────────── */

test('global flags may precede the command', () => {
  const { run } = makeHome();
  const out = run('--lang', 'en', 'status');
  assert.match(out, /agentgear · status/);
});

/* ── skills relink: prune stays inside the source ────────────────────────── */

test("relink prune never removes a user's own symlink, dangling or not", () => {
  const { run, p } = makeHome();
  fs.mkdirSync(p('.agents', 'skills', 'myskill'), { recursive: true });
  fs.writeFileSync(p('.agents', 'skills', 'myskill', 'SKILL.md'), '# skill\n');
  fs.mkdirSync(p('.claude', 'skills'), { recursive: true });
  fs.symlinkSync(p('devwork', 'wip'), p('.claude', 'skills', 'my-wip')); // dangling, not ours

  run('init', '-y');
  assert.ok(fs.lstatSync(p('.claude', 'skills', 'my-wip')).isSymbolicLink());
  assert.ok(fs.lstatSync(p('.claude', 'skills', 'myskill')).isSymbolicLink());
});

test('relink prune still removes its own stale source links', () => {
  const { run, p } = makeHome();
  fs.mkdirSync(p('.agents', 'skills', 'keep'), { recursive: true });
  fs.mkdirSync(p('.claude', 'skills'), { recursive: true });
  fs.symlinkSync(p('.agents', 'skills', 'gone'), p('.claude', 'skills', 'gone')); // ours, removed from source

  run('init', '-y');
  assert.equal(fs.existsSync(p('.claude', 'skills', 'gone')), false);
  assert.ok(fs.lstatSync(p('.claude', 'skills', 'keep')).isSymbolicLink());
});

/* ── bundled skill: init/sync put /agentgear into every agent ─────────────── */

const BUNDLED_SKILL_MD = fileURLToPath(new URL('../skills/agentgear/SKILL.md', import.meta.url));

test('init copies the bundled agentgear skill into the source and links it into each agent', () => {
  const { run, p } = makeHome();
  fs.mkdirSync(p('.claude', 'skills'), { recursive: true });

  run('init', '-y');
  const src = p('.agents', 'skills', 'agentgear');
  assert.ok(fs.lstatSync(src).isDirectory(), 'a real copy, not a link into the package (npx caches get cleaned)');
  assert.equal(fs.readFileSync(path.join(src, 'SKILL.md'), 'utf8'), fs.readFileSync(BUNDLED_SKILL_MD, 'utf8'));
  assert.ok(fs.lstatSync(p('.claude', 'skills', 'agentgear')).isSymbolicLink());
  assert.ok(fs.existsSync(p('.claude', 'skills', 'agentgear', 'SKILL.md')));
});

test('sync refreshes its own outdated copy but never a folder the user changed', () => {
  const { run, p, readJson, writeJson, baseEnv } = makeHome();
  // in a child: importing core.js here would pin its config path for the whole file
  const coreUrl = new URL('../src/core.js', import.meta.url).href;
  const contentSignature = (dir) =>
    execFileSync(
      process.execPath,
      ['--input-type=module', '-e', `import(${JSON.stringify(coreUrl)}).then((m) => process.stdout.write(m.contentSignature(process.argv[1])))`, dir],
      { encoding: 'utf8', env: baseEnv },
    );
  fs.mkdirSync(p('.claude', 'skills'), { recursive: true });
  run('init', '-y');
  const dir = p('.agents', 'skills', 'agentgear');
  const md = path.join(dir, 'SKILL.md');
  const cfgFile = p('.config', 'agentgear', 'config.json');

  // an older agentgear copied its own (older) skill and recorded it
  fs.writeFileSync(md, '# old version\n');
  writeJson(cfgFile, { ...readJson(cfgFile), bundledSkill: contentSignature(dir) });
  assert.match(run('sync'), /agentgear skill updated/);
  assert.equal(fs.readFileSync(md, 'utf8'), fs.readFileSync(BUNDLED_SKILL_MD, 'utf8'));

  // the user edits it: from now on it is theirs
  fs.writeFileSync(md, '# my notes\n');
  assert.doesNotMatch(run('sync'), /agentgear skill/);
  assert.equal(fs.readFileSync(md, 'utf8'), '# my notes\n');
});

test('sync does not put the bundled skill back after the user deletes it; init does', () => {
  const { run, p } = makeHome();
  fs.mkdirSync(p('.claude', 'skills'), { recursive: true });
  run('init', '-y');
  fs.rmSync(p('.agents', 'skills', 'agentgear'), { recursive: true });

  run('sync');
  assert.equal(fs.existsSync(p('.agents', 'skills', 'agentgear')), false);
  assert.equal(fs.existsSync(p('.claude', 'skills', 'agentgear')), false, 'its link is pruned too');

  run('init', '-y');
  assert.ok(fs.existsSync(p('.agents', 'skills', 'agentgear', 'SKILL.md')));
});

test('an existing config without the record (older agentgear) gets the skill on the next sync', () => {
  const { run, p, readJson, writeJson } = makeHome();
  fs.mkdirSync(p('.claude', 'skills'), { recursive: true });
  run('init', '-y');
  const cfgFile = p('.config', 'agentgear', 'config.json');
  const { bundledSkill, ...older } = readJson(cfgFile);
  assert.ok(bundledSkill);
  writeJson(cfgFile, older);
  fs.rmSync(p('.agents', 'skills', 'agentgear'), { recursive: true });

  assert.match(run('sync'), /agentgear skill added/);
  assert.ok(fs.lstatSync(p('.claude', 'skills', 'agentgear')).isSymbolicLink());
});

/* ── skills relink: honour $CLAUDE_CONFIG_DIR (the dir the CLI actually reads) ─ */

test('with CLAUDE_CONFIG_DIR set, skills link into <config>/skills and a broken relative link there is repaired', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'asl-cfgdir-'));
  const cfgDir = path.join(home, 'relocated', 'claude config');
  const run = (...args) =>
    execFileSync(process.execPath, [CLI, ...args], {
      encoding: 'utf8',
      env: {
        ...process.env,
        HOME: home,
        USERPROFILE: home,
        CLAUDE_CONFIG_DIR: cfgDir,
        CODEX_HOME: '',
        XDG_CONFIG_HOME: '',
        ASL_LANG: 'en',
        // this test runs `init -y`, which enables auto-sync — never let it
        // touch the per-user launchctl domain from a fake HOME
        AGENTGEAR_NO_ACTIVATE: '1',
        // never run the host machine's real plugin CLIs during isolated tests
        AGENTGEAR_PLUGIN_BIN_DIRS: path.join(home, 'no-plugin-clis'),
      },
    });
  const p = (...seg) => path.join(home, ...seg);

  // one skill in the source
  fs.mkdirSync(p('.agents', 'skills', 'frontend-slides'), { recursive: true });
  fs.writeFileSync(p('.agents', 'skills', 'frontend-slides', 'SKILL.md'), '# s\n');
  // the CLAUDE_CONFIG_DIR skills dir exists with a BROKEN relative link (the real bug)
  fs.mkdirSync(path.join(cfgDir, 'skills'), { recursive: true });
  fs.symlinkSync('../../.agents/skills/frontend-slides', path.join(cfgDir, 'skills', 'frontend-slides'));
  assert.ok(!fs.existsSync(path.join(cfgDir, 'skills', 'frontend-slides', 'SKILL.md')), 'starts broken');
  // the default ~/.claude/skills must still be targeted too
  fs.mkdirSync(p('.claude', 'skills'), { recursive: true });

  run('init', '-y');

  const cfgLink = path.join(cfgDir, 'skills', 'frontend-slides');
  assert.ok(fs.lstatSync(cfgLink).isSymbolicLink(), 'cfgdir link exists');
  assert.ok(fs.existsSync(path.join(cfgLink, 'SKILL.md')), 'cfgdir link now resolves (repaired)');
  assert.ok(
    fs.existsSync(path.join(p('.claude', 'skills', 'frontend-slides'), 'SKILL.md')),
    'default ~/.claude/skills still linked',
  );
});

/* ── auto sync: watcher covers all three pillars ─────────────────────────── */

test('mcp auto on watches the skills source and runs all five stages (macOS plist)', (t) => {
  if (process.platform !== 'darwin') return t.skip('launchd plist is macOS-only');
  const { run, p } = makeHome();
  fs.mkdirSync(p('.agents', 'skills'), { recursive: true });

  run('mcp', 'auto', 'on'); // launchctl may fail in a sandbox; plist write is what matters
  const plist = fs.readFileSync(
    p('Library', 'LaunchAgents', 'com.agentgear.sync.plist'),
    'utf8',
  );
  assert.ok(plist.includes(p('.agents', 'skills')), 'skills source dir is watched');
  assert.ok(plist.includes(p('.agents', 'mcp.json')), 'mcp source is watched');
  assert.match(plist, /<string>sync<\/string>\s*<string>--all<\/string>\s*<string>--watcher<\/string>/);
});

/* ── rename migration: legacy agent-skills-link artefacts ────────────────── */

test('cli sync migrates a legacy agent-skills-link managed block instead of duplicating it', () => {
  const { run, p } = makeHome();
  fs.mkdirSync(p('.local', 'bin'), { recursive: true });
  fs.writeFileSync(p('.local', 'bin', 'mytool'), '#!/bin/sh\n', { mode: 0o755 });
  fs.mkdirSync(p('.claude'), { recursive: true });
  fs.writeFileSync(
    p('.claude', 'CLAUDE.md'),
    '# my notes\n\n' +
      '<!-- >>> agent-skills-link (managed: available CLIs) — do not edit inside this block >>> -->\n' +
      'old content\n' +
      '<!-- <<< agent-skills-link (managed: available CLIs) <<< -->\n',
  );

  run('cli', 'sync');
  const md = fs.readFileSync(p('.claude', 'CLAUDE.md'), 'utf8');
  assert.ok(!md.includes('agent-skills-link (managed'), 'legacy block removed');
  assert.ok(!md.includes('old content'), 'legacy content replaced');
  assert.equal(md.match(/agentgear \(managed/g).length, 2, 'exactly one new block (begin+end)');
  assert.ok(md.includes('mytool'));
  assert.ok(md.includes('# my notes'), 'user content preserved');
});

test('legacy ~/.config/agent-skills-link config is still read after the rename', () => {
  const { run, p, writeJson, readJson } = makeHome();
  writeJson(p('.claude.json'), {});
  writeJson(p('.agents', 'mcp.json'), {
    mcpServers: { svc: { type: 'http', url: 'https://x.example/mcp' } },
  });
  // seed per-agent managed state in the LEGACY config location only
  writeJson(p('.config', 'agent-skills-link', 'config.json'), {
    mcpManagedByAgent: { 'claude-code': ['svc'] },
  });
  writeJson(p('.claude.json'), {
    mcpServers: { svc: { type: 'http', url: 'https://stale.example/mcp' } },
  });

  run('mcp', 'sync'); // managed per legacy config → entry is ours → gets updated
  assert.equal(readJson(p('.claude.json')).mcpServers.svc.url, 'https://x.example/mcp');
  assert.ok(fs.existsSync(p('.config', 'agentgear', 'config.json')), 'saved to new location');
});

/* ── i18n locale resolution ──────────────────────────────────────────────── */

test('en_HK / en_TW resolve to English; zh locales to Chinese', async () => {
  // Point the config dir at an empty temp dir BEFORE importing, so a saved
  // `lang` in the developer's real config can't leak into locale resolution.
  process.env.XDG_CONFIG_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'asl-i18n-'));
  const { resolveLang } = await import('../src/i18n.js');
  const withEnv = (env, fn) => {
    const saved = {};
    for (const k of ['AGENTGEAR_LANG', 'ASL_LANG', 'LC_ALL', 'LC_MESSAGES', 'LANG']) {
      saved[k] = process.env[k];
      delete process.env[k];
    }
    Object.assign(process.env, env);
    try {
      return fn();
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  };
  assert.equal(withEnv({ LANG: 'en_HK.UTF-8' }, () => resolveLang({})), 'en');
  assert.equal(withEnv({ LANG: 'en_TW.UTF-8' }, () => resolveLang({})), 'en');
  assert.equal(withEnv({ LANG: 'zh_HK.UTF-8' }, () => resolveLang({})), 'zh');
  assert.equal(withEnv({ LANG: 'zh_TW.UTF-8' }, () => resolveLang({})), 'zh');
});

/* ── skill sync must not clobber the MCP pillar's bookkeeping ────────────── */

test('skill sync preserves mcp bookkeeping and saved lang in config.json', () => {
  const { run, p, writeJson, readJson } = makeHome();
  fs.mkdirSync(p('.agents', 'skills', 'demo'), { recursive: true });
  fs.writeFileSync(p('.agents', 'skills', 'demo', 'SKILL.md'), '# demo\n');
  fs.mkdirSync(p('.claude'), { recursive: true }); // one linkable agent
  writeJson(p('.config', 'agentgear', 'config.json'), {
    source: p('.agents', 'skills'),
    copy: false,
    targets: [],
    lang: 'en',
    mcpManagedByAgent: { 'claude-code': ['notion'] },
    mcpDisabledAgents: ['antigravity'],
  });

  run('sync'); // used to rebuild the config from scratch, wiping the mcp fields

  const cfg = readJson(p('.config', 'agentgear', 'config.json'));
  assert.deepEqual(cfg.mcpManagedByAgent, { 'claude-code': ['notion'] });
  assert.deepEqual(cfg.mcpDisabledAgents, ['antigravity']);
  assert.equal(cfg.lang, 'en');
});

/* ── Codex built-ins (node_repl, computer-use) stay out of import and sync ─ */

test('mcp import does not lift Codex built-ins (node_repl, computer-use) into the source', () => {
  const { run, p, readJson } = makeHome();
  fs.mkdirSync(p('.codex'), { recursive: true });
  fs.writeFileSync(
    p('.codex', 'config.toml'),
    [
      '[mcp_servers.node_repl]',
      'command = "node"',
      '',
      // added by the ChatGPT desktop app (Codex merge, July 2026): app-internal,
      // relative command path — meaningless and broken on any other agent
      '[mcp_servers.computer-use]',
      'command = "./Codex Computer Use.app/Contents/MacOS/client"',
      'enabled = false',
      '',
      '[mcp_servers.custom]',
      'command = "my-server"',
      '',
    ].join('\n')
  );

  run('mcp', 'import');

  const src = readJson(p('.agents', 'mcp.json')).mcpServers;
  assert.deepEqual(Object.keys(src), ['custom']);
});

test('mcp sync never writes a Codex built-in name into config.toml even if the source has it', () => {
  const { run, p, writeJson } = makeHome();
  fs.mkdirSync(p('.codex'), { recursive: true });
  fs.writeFileSync(p('.codex', 'config.toml'), '[features]\nx = 1\n');
  writeJson(p('.agents', 'mcp.json'), {
    mcpServers: {
      'computer-use': { command: 'polluted-import' },
      ok: { type: 'http', url: 'https://x.example/mcp' },
    },
  });

  run('mcp', 'sync');

  const toml = fs.readFileSync(p('.codex', 'config.toml'), 'utf8');
  assert.ok(toml.includes('[mcp_servers.ok]'), 'normal server is synced');
  assert.ok(!toml.includes('computer-use'), 'protected built-in name is never written');
});

/* ── language: persisted config choice beats the ambient locale ──────────── */

test('saved config lang wins over ambient locale (no more per-context flip-flop)', () => {
  const { runEnv, p, writeJson } = makeHome();
  fs.mkdirSync(p('.agents', 'skills'), { recursive: true });
  writeJson(p('.config', 'agentgear', 'config.json'), {
    source: p('.agents', 'skills'),
    targets: [],
    lang: 'zh',
  });

  const out = runEnv(
    { ASL_LANG: '', AGENTGEAR_LANG: '', LC_ALL: '', LC_MESSAGES: '', LANG: 'en_US.UTF-8' },
    'status'
  );

  assert.ok(/[\u4e00-\u9fff]/.test(out), 'expected Chinese output from saved config lang');
});

/* ── doctor: MCP liveness probe ──────────────────────────────────────────── */

test('doctor probes http MCP servers — alive passes, dead is flagged, stdio is skipped', async () => {
  const { baseEnv, p, writeJson } = makeHome();
  fs.mkdirSync(p('.agents', 'skills'), { recursive: true });

  // a live local "server": any http response (even 405) counts as a heartbeat
  const srv = http.createServer((req, res) => {
    res.statusCode = 405;
    res.end();
  });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const port = srv.address().port;

  writeJson(p('.agents', 'mcp.json'), {
    mcpServers: {
      alive: { type: 'http', url: `http://127.0.0.1:${port}/mcp` },
      dead: { type: 'http', url: 'http://127.0.0.1:9/mcp' }, // nothing listens → refused fast
      local: { command: 'some-cmd' }, // stdio → not spawned, only noted
    },
  });

  // must be an ASYNC child run: a sync exec would block this process's event
  // loop and the local server could never answer the probe
  let out = '';
  try {
    const r = await execFileP(process.execPath, [CLI, 'doctor'], { encoding: 'utf8', env: baseEnv });
    out = r.stdout;
  } catch (e) {
    out = e.stdout || ''; // the dead server makes doctor exit 1 — expected
  } finally {
    srv.close();
  }

  assert.match(out, /mcp "alive": server responds/);
  assert.match(out, /mcp "dead": unreachable/);
  assert.match(out, /mcp "local": stdio server/);
});

/* ── shared instructions (fourth pillar) ─────────────────────────────────── */

test('instructions sync writes the shared block into every agent file, coexisting with the CLI block and user content', () => {
  const { run, p } = makeHome();
  fs.mkdirSync(p('.agents'), { recursive: true });
  fs.writeFileSync(p('.agents', 'AGENTS.md'), '- Keep answers concise.\n- Run tests before finishing.\n');
  fs.mkdirSync(p('.claude'), { recursive: true });
  fs.writeFileSync(p('.claude', 'CLAUDE.md'), '# my own notes\n\nClaude-specific stuff.\n');
  fs.mkdirSync(p('.codex'), { recursive: true });
  fs.mkdirSync(p('.local', 'bin'), { recursive: true });
  fs.writeFileSync(p('.local', 'bin', 'mytool'), '#!/bin/sh\n', { mode: 0o755 });

  run('cli', 'sync'); // both managed blocks must coexist in the same file
  run('instructions', 'sync');

  for (const file of [p('.claude', 'CLAUDE.md'), p('.codex', 'AGENTS.md')]) {
    const md = fs.readFileSync(file, 'utf8');
    assert.ok(md.includes('Keep answers concise.'), `shared content in ${file}`);
    assert.ok(md.includes('managed: shared instructions'), 'shared block markers present');
  }
  const claude = fs.readFileSync(p('.claude', 'CLAUDE.md'), 'utf8');
  assert.ok(claude.includes('Claude-specific stuff.'), 'user content preserved');
  assert.ok(claude.includes('managed: available CLIs'), 'CLI block still present');
});

/* ── remote: multi-machine sync ──────────────────────────────────────────── */

const hasGit = (() => {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

test('mcp.local.json overlays the shareable source and never has to be committed', { skip: !hasGit }, () => {
  const { run, p, writeJson } = makeHome();
  writeJson(p('.agents', 'mcp.json'), {
    mcpServers: { notion: { type: 'http', url: 'https://mcp.notion.com/mcp' } },
  });
  // the shared file names the server; the local file supplies only its secret
  writeJson(p('.agents', 'mcp.local.json'), {
    notion: { env: { TOKEN: 'secret-value' } },
    'local-only': { command: 'run-me' },
  });
  fs.mkdirSync(p('.claude'), { recursive: true });
  fs.writeFileSync(p('.claude.json'), '{}\n');

  run('mcp', 'sync');
  const written = JSON.parse(fs.readFileSync(p('.claude.json'), 'utf8')).mcpServers;
  assert.equal(written.notion.url, 'https://mcp.notion.com/mcp', 'shared definition kept');
  assert.equal(written.notion.env.TOKEN, 'secret-value', 'local secret merged in');
  assert.ok(written['local-only'], 'local-only server also synced');
});

test('remote push refuses to publish env secrets left in the shareable mcp.json', { skip: !hasGit }, () => {
  const { run, p, writeJson } = makeHome();
  const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'asl-origin-'));
  execFileSync('git', ['init', '-q', '--bare', bare]);
  writeJson(p('.agents', 'mcp.json'), {
    mcpServers: { gh: { command: 'x', env: { GITHUB_TOKEN: 'ghp_leak' } } },
  });

  run('remote', 'init', bare);
  // a blocked push exits non-zero on purpose, so the throw is part of the contract
  let out = '';
  try {
    out = run('remote', 'push');
    assert.fail('push should have been refused');
  } catch (e) {
    out = String(e.stdout || '');
    assert.equal(e.status, 1, 'blocked push exits 1');
  }
  assert.match(out, /Refusing to publish/, 'push blocked');
  assert.match(out, /gh/, 'names the offending server');
  // nothing reached the remote (an empty repo makes `git log` exit 128)
  let log = '';
  try {
    log = execFileSync('git', ['-C', bare, 'log', '--oneline'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    log = '';
  }
  assert.equal(log, '', 'no commit was pushed');
});

test('a second machine with an existing ~/.agents can join and stays free of secrets', { skip: !hasGit }, () => {
  const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'asl-origin-'));
  execFileSync('git', ['init', '-q', '--bare', bare]);

  const a = makeHome();
  fs.mkdirSync(a.p('.agents', 'skills', 'code-review'), { recursive: true });
  fs.writeFileSync(a.p('.agents', 'skills', 'code-review', 'SKILL.md'), '# review\n');
  a.writeJson(a.p('.agents', 'mcp.json'), { mcpServers: {} });
  a.writeJson(a.p('.agents', 'mcp.local.json'), { gh: { env: { TOKEN: 'ghp_leak' } } });
  a.run('remote', 'init', bare);
  a.run('remote', 'push', 'first');

  // second machine: ~/.agents already exists (the Codex app creates it), so
  // `git clone` into it is impossible — init + pull has to work instead
  const b = makeHome();
  fs.mkdirSync(b.p('.agents', 'skills'), { recursive: true });
  b.run('remote', 'init', bare);
  b.run('remote', 'pull');

  assert.ok(fs.existsSync(b.p('.agents', 'skills', 'code-review', 'SKILL.md')), 'skill arrived');
  assert.ok(!fs.existsSync(b.p('.agents', 'mcp.local.json')), 'machine-local secrets never travel');
  const files = execFileSync('git', ['-C', bare, 'ls-tree', '-r', '--name-only', 'main'], {
    encoding: 'utf8',
  });
  assert.ok(!files.includes('mcp.local.json'), 'secret file is not even tracked');
});

test('the CLI block and the shared-instructions block do not fight over position', () => {
  const { run, p } = makeHome();
  fs.mkdirSync(p('.agents'), { recursive: true });
  fs.writeFileSync(p('.agents', 'AGENTS.md'), '- Keep answers concise.\n');
  fs.mkdirSync(p('.claude'), { recursive: true });
  fs.writeFileSync(p('.claude', 'CLAUDE.md'), '# my own notes\n\nkeep me.\n');
  fs.mkdirSync(p('.local', 'bin'), { recursive: true });
  fs.writeFileSync(p('.local', 'bin', 'mytool'), '#!/bin/sh\n', { mode: 0o755 });

  // Each pillar used to strip its own block and re-append it at the END of the
  // file, so the two blocks swapped places on every run: both commands rewrote
  // every instructions file forever and never reported "up to date" — which
  // also burned the backup ring within a few watcher triggers.
  run('cli', 'sync');
  run('instructions', 'sync');
  const settled = fs.readFileSync(p('.claude', 'CLAUDE.md'), 'utf8');

  const cliOut = run('cli', 'sync');
  const instrOut = run('instructions', 'sync');
  assert.equal(fs.readFileSync(p('.claude', 'CLAUDE.md'), 'utf8'), settled, 'file is stable');
  assert.match(cliOut, /up to date/, 'cli sync reports no change');
  assert.match(instrOut, /up to date/, 'instructions sync reports no change');

  // and a sync of ONE pillar must not move the OTHER pillar's block
  const order = (md) => [md.indexOf('managed: available CLIs'), md.indexOf('managed: shared instructions')];
  run('cli', 'sync');
  assert.deepEqual(order(fs.readFileSync(p('.claude', 'CLAUDE.md'), 'utf8')), order(settled));
  assert.ok(fs.readFileSync(p('.claude', 'CLAUDE.md'), 'utf8').includes('keep me.'), 'user content kept');
});

test('instructions sync is idempotent and follows source edits', () => {
  const { run, p } = makeHome();
  fs.mkdirSync(p('.agents'), { recursive: true });
  fs.writeFileSync(p('.agents', 'AGENTS.md'), 'v1 instruction\n');
  fs.mkdirSync(p('.claude'), { recursive: true });

  run('instructions', 'sync');
  const after1 = fs.readFileSync(p('.claude', 'CLAUDE.md'), 'utf8');
  run('instructions', 'sync'); // no change → no rewrite
  assert.equal(fs.readFileSync(p('.claude', 'CLAUDE.md'), 'utf8'), after1);

  fs.writeFileSync(p('.agents', 'AGENTS.md'), 'v2 instruction\n');
  run('instructions', 'sync');
  const after2 = fs.readFileSync(p('.claude', 'CLAUDE.md'), 'utf8');
  assert.ok(after2.includes('v2 instruction'));
  assert.ok(!after2.includes('v1 instruction'), 'old copy replaced, not appended');
});

test('deleting the instructions source prunes the shared block but never user content', () => {
  const { run, p } = makeHome();
  fs.mkdirSync(p('.agents'), { recursive: true });
  fs.writeFileSync(p('.agents', 'AGENTS.md'), 'shared rule\n');
  fs.mkdirSync(p('.claude'), { recursive: true });
  fs.writeFileSync(p('.claude', 'CLAUDE.md'), '# mine\n');

  run('instructions', 'sync');
  assert.ok(fs.readFileSync(p('.claude', 'CLAUDE.md'), 'utf8').includes('shared rule'));

  fs.rmSync(p('.agents', 'AGENTS.md'));
  run('instructions', 'sync');
  const md = fs.readFileSync(p('.claude', 'CLAUDE.md'), 'utf8');
  assert.ok(!md.includes('shared rule'), 'shared block pruned');
  assert.ok(!md.includes('managed: shared instructions'), 'markers gone');
  assert.ok(md.includes('# mine'), 'user content untouched');
});

test('instructions sync with no source and nothing synced leaves files untouched', () => {
  const { run, p } = makeHome();
  fs.mkdirSync(p('.claude'), { recursive: true });
  fs.writeFileSync(p('.claude', 'CLAUDE.md'), '# untouched\n');

  const out = run('instructions', 'sync');
  assert.equal(fs.readFileSync(p('.claude', 'CLAUDE.md'), 'utf8'), '# untouched\n');
  assert.match(out, /No shared instructions yet/);
});

/* ── Oct 2026 agent drift ───────────────────────────────────────────────── */

test('Codex app tables that landed inside our TOML block survive sync, and sync then settles', () => {
  const { run, p, writeJson } = makeHome();
  writeJson(p('.agents', 'mcp.json'), { mcpServers: { billing: { command: 'billing-mcp' } } });
  fs.mkdirSync(p('.codex'), { recursive: true });
  fs.writeFileSync(p('.codex', 'config.toml'), '[features]\nx = 1\n');
  run('mcp', 'sync');

  // the ChatGPT desktop app appends its own tables at EOF — i.e. before our
  // trailing END marker, so they end up inside the managed block
  const END = '# <<< agentgear (managed) <<<';
  const file = p('.codex', 'config.toml');
  const appTables = [
    '[mcp_servers.node_repl]',
    'command = "/Applications/ChatGPT.app/Contents/Resources/cua_node/bin/node_repl"',
    '',
    '[mcp_servers.node_repl.env]',
    'CODEX_HOME = "/x/.codex"',
    '',
    '[mcp_servers.cua_repl]',
    'command = "/Applications/ChatGPT.app/Contents/MacOS/ChatGPT"',
    'enabled = false',
  ].join('\n');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(END, `\n${appTables}\n${END}`));

  run('mcp', 'sync');
  const toml = fs.readFileSync(file, 'utf8');
  assert.ok(toml.includes('[mcp_servers.node_repl]'), 'node_repl kept');
  assert.ok(toml.includes('CODEX_HOME = "/x/.codex"'), 'node_repl env kept');
  assert.ok(toml.includes('[mcp_servers.cua_repl]'), 'cua_repl kept');
  assert.ok(toml.includes('[mcp_servers.billing]'), 'our server still synced');
  const block = toml.slice(toml.indexOf('# >>> agentgear'));
  assert.ok(!block.includes('node_repl') && !block.includes('cua_repl'), 'app tables moved out of our block');

  assert.match(run('mcp', 'sync'), /Codex\s+up to date/, 'second sync changes nothing');
  assert.equal(fs.readFileSync(file, 'utf8'), toml);
});

test('a server removed from the source is still pruned from the Codex block', () => {
  const { run, p, writeJson } = makeHome();
  fs.mkdirSync(p('.codex'), { recursive: true });
  fs.writeFileSync(p('.codex', 'config.toml'), '');
  writeJson(p('.agents', 'mcp.json'), { mcpServers: { a: { command: 'a' }, b: { command: 'b' } } });
  run('mcp', 'sync');
  writeJson(p('.agents', 'mcp.json'), { mcpServers: { a: { command: 'a' } } });
  run('mcp', 'sync');
  const toml = fs.readFileSync(p('.codex', 'config.toml'), 'utf8');
  assert.ok(toml.includes('[mcp_servers.a]'));
  assert.ok(!toml.includes('[mcp_servers.b]'), 'b was ours and left the source → pruned');
});

test("Antigravity skills go to ~/.gemini/config/skills and our old .agents/skills links are cleaned up", () => {
  const { run, p } = makeHome();
  fs.mkdirSync(p('.agents', 'skills', 'demo'), { recursive: true });
  fs.writeFileSync(p('.agents', 'skills', 'demo', 'SKILL.md'), '# demo\n');
  const legacy = p('.gemini', 'config', '.agents', 'skills');
  fs.mkdirSync(legacy, { recursive: true });
  fs.symlinkSync(p('.agents', 'skills', 'demo'), path.join(legacy, 'demo')); // made by an older agentgear
  fs.mkdirSync(path.join(legacy, 'mine')); // the user's own — never touched
  fs.symlinkSync(p('elsewhere'), path.join(legacy, 'their-link'));
  run('init', '-y');

  assert.ok(fs.existsSync(p('.gemini', 'config', 'skills', 'demo', 'SKILL.md')), 'linked into the real path');
  assert.ok(!fs.existsSync(path.join(legacy, 'demo')) && !fs.lstatSync(path.join(legacy, 'demo'), { throwIfNoEntry: false }), 'old link removed');
  assert.ok(fs.statSync(path.join(legacy, 'mine')).isDirectory(), "user's dir kept");
  assert.ok(fs.lstatSync(path.join(legacy, 'their-link')).isSymbolicLink(), "user's own link kept");

  // doctor flags leftovers an older version would have left behind
  fs.symlinkSync(p('.agents', 'skills', 'demo'), path.join(legacy, 'demo'));
  assert.throws(() => run('doctor'), (e) => /old location/.test(e.stdout));
  run('sync');
  assert.match(run('doctor'), /All good/);
});

test('cli list skips backup binaries that self-updaters leave behind', () => {
  const { run, p } = makeHome();
  fs.mkdirSync(p('.local', 'bin'), { recursive: true });
  for (const name of ['agy', 'agy.1792251842769157000.old', 'tool.bak', 'tool~']) {
    fs.writeFileSync(p('.local', 'bin', name), '#!/bin/sh\n', { mode: 0o755 });
  }
  const out = run('cli', 'list');
  assert.match(out, /\bagy\b/);
  assert.ok(!out.includes('.old') && !out.includes('tool'), out);
});

test('--version prints the package version', () => {
  const { run } = makeHome();
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(run('--version').trim(), pkg.version);
  assert.equal(run('-v').trim(), pkg.version);
});

/* ── copy mode: copies this tool made follow the source ─────────────────── */

/** A fake HOME with one shared skill and Claude Code installed. */
function skillHome() {
  const h = makeHome();
  const skill = (name, body) => {
    fs.mkdirSync(h.p('.agents', 'skills', name), { recursive: true });
    fs.writeFileSync(h.p('.agents', 'skills', name, 'SKILL.md'), body);
  };
  fs.mkdirSync(h.p('.claude'), { recursive: true });
  return { ...h, skill, target: (...seg) => h.p('.claude', 'skills', ...seg) };
}

test('prune protects user aliases and hidden links into the skill store', () => {
  const { run, p, skill, target } = skillHome();
  skill('demo', 'shared');
  fs.mkdirSync(target());
  const legacy = p('.gemini', 'config', '.agents', 'skills');
  fs.mkdirSync(legacy, { recursive: true });
  for (const link of [target('alias'), target('.private'), path.join(legacy, 'alias')])
    fs.symlinkSync(p('.agents', 'skills', 'demo'), link);
  run('init', '--auto', 'no');
  assert.ok(fs.lstatSync(target('alias')).isSymbolicLink());
  assert.ok(fs.lstatSync(target('.private')).isSymbolicLink());
  assert.ok(fs.lstatSync(path.join(legacy, 'alias')).isSymbolicLink());
  assert.match(run('doctor'), /All good/);
});

test('prune protects built-ins and paths outside the target even with corrupt copy records', () => {
  const { run, p, skill, writeJson } = skillHome();
  skill('demo', 'shared');
  const dir = p('.codex', 'skills');
  for (const name of ['.system', '../other', 'local/subdir'])
    fs.mkdirSync(path.join(dir, name), { recursive: true });
  writeJson(p('.config', 'agentgear', 'config.json'), {
    source: p('.agents', 'skills'),
    skillCopies: { [dir]: { '.system': 'x', '../other': 'x', 'local/subdir': 'x' } },
  });
  run('sync');
  assert.ok(fs.existsSync(path.join(dir, '.system')));
  assert.ok(fs.existsSync(p('.codex', 'other')));
  assert.ok(fs.existsSync(path.join(dir, 'local', 'subdir')));
});

test('prune protects copies when the source cannot be listed', async () => {
  const { relink } = await import('../src/core.js');
  const { p, target } = skillHome();
  const source = p('not-a-directory');
  fs.writeFileSync(source, 'unavailable');
  fs.mkdirSync(target('demo'), { recursive: true });
  const targets = [{ id: 'test', dir: target() }];
  const copies = { [target()]: { demo: 'old' } };
  assert.throws(() => relink({ source, targets, copies, prune: true }), { code: 'ENOTDIR' });
  assert.ok(fs.existsSync(target('demo')));
});

test('migration only folds identical skills and preserves divergent agent files', () => {
  const { run, skill, target, p } = skillHome();
  for (const name of ['same', 'edited', 'extra']) {
    skill(name, 'shared');
    fs.mkdirSync(target(name), { recursive: true });
    fs.writeFileSync(target(name, 'SKILL.md'), name === 'edited' ? 'custom' : 'shared');
  }
  fs.writeFileSync(target('extra', 'notes'), 'private');
  const plan = JSON.parse(run('init', '--plan'));
  run('init', '--migrate', 'yes', '--auto', 'no');
  assert.equal(fs.readFileSync(target('edited', 'SKILL.md'), 'utf8'), 'custom');
  assert.equal(fs.readFileSync(target('extra', 'notes'), 'utf8'), 'private');
  assert.equal(fs.readFileSync(p('.agents', 'skills', 'edited', 'SKILL.md'), 'utf8'), 'shared');
  assert.ok(fs.lstatSync(target('same')).isSymbolicLink());
  assert.deepEqual(plan.questions.find((q) => q.id === 'migrate').items.map((i) => i.skill), ['same']);
});

test('migration preserves a different version in a second agent when the source starts empty', () => {
  const { run, p, target } = skillHome();
  for (const agent of ['.claude', '.codex']) {
    fs.mkdirSync(p(agent, 'skills', 'demo'), { recursive: true });
    fs.writeFileSync(p(agent, 'skills', 'demo', 'SKILL.md'), agent);
  }
  run('init', '--migrate', 'yes', '--auto', 'no');
  assert.ok(fs.lstatSync(target('demo')).isSymbolicLink());
  assert.equal(fs.readFileSync(p('.codex', 'skills', 'demo', 'SKILL.md'), 'utf8'), '.codex');
});

test('migration rechecks duplicates after planning and never folds a link back into itself', async () => {
  const { migratePlan, applyMigration } = await import('../src/core.js');
  const { skill, target, p } = skillHome();
  const source = p('.agents', 'skills');
  skill('edited', 'original');
  fs.cpSync(source, target(), { recursive: true });
  fs.mkdirSync(target('local'));
  fs.symlinkSync(target('local'), path.join(source, 'local'));
  const plan = migratePlan({ source, targets: [{ id: 'test', dir: target() }] });
  fs.writeFileSync(target('edited', 'SKILL.md'), 'changed');
  applyMigration(plan);
  assert.equal(fs.readFileSync(target('edited', 'SKILL.md'), 'utf8'), 'changed');
  assert.ok(fs.statSync(path.join(source, 'local')).isDirectory());
});

test('sync never treats inherited object keys as tracked copies', () => {
  const { run, skill, target } = skillHome();
  run('init', '--auto', 'no');
  for (const name of ['constructor', 'toString', '__proto__']) {
    skill(name, 'shared');
    fs.mkdirSync(target(name));
    fs.writeFileSync(target(name, 'SKILL.md'), 'mine');
  }
  run('sync');
  assert.match(run('status'), /3 own-copy/);
  assert.throws(() => run('doctor'), (e) => /real folder "constructor"/.test(e.stdout));
  for (const name of ['constructor', 'toString', '__proto__'])
    assert.equal(fs.readFileSync(target(name, 'SKILL.md'), 'utf8'), 'mine');
});

test('copy tracking handles __proto__ like any other skill', () => {
  const { run, skill, target, p } = skillHome();
  skill('__proto__', 'shared');
  run('init', '--copy', '--auto', 'no');
  fs.rmSync(p('.agents', 'skills', '__proto__'), { recursive: true });
  run('sync');
  assert.ok(!fs.existsSync(target('__proto__')));
});

test('sync keeps unchanged fallback copies on a target that rejects symlinks', () => {
  const { run, runEnv, skill, target, p } = skillHome();
  const preload = p('deny-target-links.cjs');
  fs.writeFileSync(preload, `
    const fs = require('node:fs');
    const symlink = fs.symlinkSync;
    fs.symlinkSync = (src, dest, type) => {
      if (require('node:path').dirname(dest) === ${JSON.stringify(target())})
        throw Object.assign(new Error('links unavailable'), { code: 'EPERM' });
      return symlink(src, dest, type);
    };
  `);
  const restricted = (...args) => runEnv({ NODE_OPTIONS: '--require ' + JSON.stringify(preload) }, ...args);
  skill('foo', 'v1');
  restricted('init', '--auto', 'no');
  assert.ok(fs.lstatSync(target('foo')).isDirectory());
  assert.doesNotMatch(restricted('sync'), /copies refreshed/);
  skill('foo', 'version two');
  restricted('sync');
  assert.equal(fs.readFileSync(target('foo', 'SKILL.md'), 'utf8'), 'version two');
  run('sync');
  assert.ok(fs.lstatSync(target('foo')).isSymbolicLink());
});

test('--copy: an updated skill reaches the copy, and a removed skill takes its copy with it', () => {
  const { run, skill, target, p } = skillHome();
  skill('foo', 'v1\n');
  run('init', '--copy', '-y');
  assert.ok(fs.lstatSync(target('foo')).isDirectory(), 'a real copy, not a link');
  assert.equal(fs.readFileSync(target('foo', 'SKILL.md'), 'utf8'), 'v1\n');

  skill('foo', 'version two\n');
  const out = run('sync');
  assert.equal(fs.readFileSync(target('foo', 'SKILL.md'), 'utf8'), 'version two\n');
  assert.ok(!/kept/.test(out), 'our own copy is not reported as agent-owned');

  fs.rmSync(p('.agents', 'skills', 'foo'), { recursive: true });
  run('sync');
  assert.ok(!fs.existsSync(target('foo')), 'copy pruned with its skill');
});

test('--copy never touches a real folder it did not make', () => {
  const { run, skill, target, p } = skillHome();
  skill('foo', 'v1\n');
  run('init', '--copy', '-y');
  // made by the user after init: one named like a shared skill, one not
  fs.mkdirSync(target('bar'), { recursive: true });
  fs.writeFileSync(target('bar', 'SKILL.md'), 'mine\n');
  fs.mkdirSync(target('mine'), { recursive: true });
  skill('bar', 'shared\n');
  run('sync');
  assert.equal(fs.readFileSync(target('bar', 'SKILL.md'), 'utf8'), 'mine\n', 'shadowing folder kept');

  fs.rmSync(p('.agents', 'skills', 'bar'), { recursive: true });
  run('sync');
  assert.equal(fs.readFileSync(target('bar', 'SKILL.md'), 'utf8'), 'mine\n', 'not pruned either');
  assert.ok(fs.statSync(target('mine')).isDirectory());
});

test('--copy adopts an exact copy made before copies were recorded', () => {
  const { run, skill, target, p, readJson, writeJson } = skillHome();
  skill('foo', 'v1\n');
  run('init', '--copy', '-y');
  const cfgPath = p('.config', 'agentgear', 'config.json');
  const cfg = readJson(cfgPath);
  delete cfg.skillCopies; // as an older version left it
  writeJson(cfgPath, cfg);

  run('sync'); // identical → adopted
  skill('foo', 'v2\n');
  run('sync');
  assert.equal(fs.readFileSync(target('foo', 'SKILL.md'), 'utf8'), 'v2\n');
});

test('doctor and status see what a sync would prune, and stale copies', () => {
  const { run, skill, target, p } = skillHome();
  skill('foo', 'x\n');
  skill('bar', 'x\n');
  run('init', '-y');
  fs.rmSync(p('.agents', 'skills', 'bar'), { recursive: true }); // removed, no sync yet
  assert.throws(() => run('doctor'), (e) => /"bar" is left over/.test(e.stdout));
  assert.match(run('status'), /1 left over/);
  run('sync');
  assert.match(run('doctor'), /All good/);

  const c = skillHome();
  c.skill('foo', 'v1\n');
  c.run('init', '--copy', '-y');
  c.skill('foo', 'v2 is longer\n');
  assert.throws(() => c.run('doctor'), (e) => /copy of "foo" is older than the source/.test(e.stdout));
  assert.match(c.run('status'), /1 outdated copy/);
});

/* ── environment: the watcher and a relative CLAUDE_CONFIG_DIR ──────────── */

test('the watcher keeps XDG_CONFIG_HOME, so its syncs find the same config (macOS plist)', (t) => {
  if (process.platform !== 'darwin') return t.skip('launchd plist is macOS-only');
  const { runEnv, p } = makeHome();
  const xdg = p('xdg');
  runEnv({ XDG_CONFIG_HOME: xdg }, 'mcp', 'auto', 'on');
  const plist = fs.readFileSync(p('Library', 'LaunchAgents', 'com.agentgear.sync.plist'), 'utf8');
  assert.match(plist, new RegExp(`<key>XDG_CONFIG_HOME</key><string>${xdg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</string>`));
});

test('a relative CLAUDE_CONFIG_DIR is ignored instead of resolved against the cwd', () => {
  const { runEnv, p, home } = makeHome();
  fs.mkdirSync(p('.claude'), { recursive: true });
  fs.writeFileSync(p('.claude.json'), '{}\n');
  fs.mkdirSync(p('.agents'), { recursive: true });
  fs.writeFileSync(p('.agents', 'mcp.json'), JSON.stringify({ mcpServers: { s: { type: 'http', url: 'https://x.example/mcp' } } }));
  const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'asl-cwd-'));
  const env = { CLAUDE_CONFIG_DIR: '.claude' };
  const inCwd = (...args) =>
    execFileSync(process.execPath, [CLI, ...args], {
      encoding: 'utf8',
      cwd: elsewhere,
      env: {
        ...process.env,
        HOME: home,
        USERPROFILE: home,
        CODEX_HOME: '',
        XDG_CONFIG_HOME: '',
        ASL_LANG: 'en',
        AGENTGEAR_NO_ACTIVATE: '1',
        AGENTGEAR_PLUGIN_BIN_DIRS: path.join(home, 'no-plugin-clis'),
        ...env,
      },
    });

  const mcpStatus = inCwd('mcp', 'status');
  assert.equal((mcpStatus.match(/Claude Code/g) || []).length, 1, mcpStatus);
  inCwd('mcp', 'sync');
  assert.deepEqual(fs.readdirSync(elsewhere), [], 'nothing written into the cwd');
  // `~/` is expanded: the same dir as the default, so it is listed once
  const tilde = runEnv({ CLAUDE_CONFIG_DIR: '~/.claude' }, 'status');
  assert.equal((tilde.match(/Claude Code/g) || []).length, 1, tilde);
});

/* ── mcp import merges into the source ───────────────────────────────────── */

test('mcp import adds to the source and never drops a server that is not synced yet', () => {
  const { run, p, writeJson, readJson } = makeHome();
  const pending = { type: 'http', url: 'https://pending.example/mcp' };
  const mine = { type: 'http', url: 'https://source.example/mcp' };
  writeJson(p('.agents', 'mcp.json'), { mcpServers: { pending, shared: mine } });
  writeJson(p('.claude.json'), {
    mcpServers: {
      shared: { type: 'http', url: 'https://agent-edit.example/mcp' }, // clashes: source wins
      fresh: { type: 'http', url: 'https://fresh.example/mcp' },
    },
  });

  const out = run('mcp', 'import');
  const src = readJson(p('.agents', 'mcp.json')).mcpServers;
  assert.deepEqual(src.pending, pending, 'unsynced source server kept');
  assert.deepEqual(src.shared, mine, 'source definition wins a clash');
  assert.equal(src.fresh.url, 'https://fresh.example/mcp', 'new server added');
  assert.match(out, /differs from the source \(source kept\)/);

  // nothing new → the file is not rewritten (no backup churn)
  const before = fs.readFileSync(p('.agents', 'mcp.json'), 'utf8');
  const backups = () => fs.readdirSync(p('.agents')).filter((f) => f.includes('asl-backup')).length;
  const n = backups();
  assert.match(run('mcp', 'import'), /nothing new/);
  assert.equal(fs.readFileSync(p('.agents', 'mcp.json'), 'utf8'), before);
  assert.equal(backups(), n);
});

test('mcp import does not copy a machine-local server into the shareable source', () => {
  const { run, p, writeJson, readJson } = makeHome();
  writeJson(p('.agents', 'mcp.json'), { mcpServers: {} });
  writeJson(p('.agents', 'mcp.local.json'), {
    mcpServers: { secret: { command: 'srv', env: { TOKEN: 'abc' } } },
  });
  writeJson(p('.claude.json'), {}); // agent detection keys off this file existing
  run('mcp', 'sync'); // the merged definition (with its secret) lands in the agent
  assert.equal(readJson(p('.claude.json')).mcpServers.secret.env.TOKEN, 'abc');
  run('mcp', 'import');
  assert.ok(!('secret' in readJson(p('.agents', 'mcp.json')).mcpServers));
});

/* ── plugins: installed through each agent's own CLI (faked here) ─────────── */

// One fake for all three CLIs; it keeps its state in $FAKE_STATE/<cli>.json and
// logs every call, so tests can assert exactly what agentgear asked for.
const FAKE_CLI = `
const fs = require('fs'), path = require('path');
const cli = path.basename(process.argv[1]);
const args = process.argv.slice(2);
const file = path.join(process.env.FAKE_STATE, cli + '.json');
const st = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { marketplaces: {}, installed: [], log: [] };
st.log.push(args.join(' '));
const save = () => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(st, null, 2)); };
const out = (v) => { save(); process.stdout.write(JSON.stringify(v)); process.exit(0); };
const fail = (m) => { save(); process.stderr.write(m + '\\n'); process.exit(1); };
const doc = (src) => JSON.parse(fs.readFileSync(path.join(src, '.claude-plugin', 'marketplace.json'), 'utf8'));
const split = (id) => { const i = id.lastIndexOf('@'); return [id.slice(0, i), id.slice(i + 1)]; };
const install = (id) => {
  const [name, mp] = split(id);
  if (!st.marketplaces[mp]) fail('marketplace ' + mp + ' not found');
  if (name === 'needs-trust') fail('this plugin runs a command: confirm with -y (required when stdin is not a TTY)');
  if (name === 'noisy') { process.stdout.write('Installing plugin…'); fail('✘ Failed to install: clone timed out\\n  try again later'); }
  if (name === 'slow') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5000);
  if (!doc(st.marketplaces[mp]).plugins.some((p) => p.name === name)) fail('plugin ' + name + ' not found');
  if (process.env.FAKE_PLUGIN_PAYLOAD) {
    const src = path.join(st.marketplaces[mp], doc(st.marketplaces[mp]).plugins.find((p) => p.name === name).source);
    const base = cli === 'codex' ? path.join(process.env.HOME, '.codex/plugins/cache', mp, name) : path.join(process.env.HOME, '.claude/plugins/cache', mp, name);
    const version = JSON.parse(fs.readFileSync(path.join(src, '.claude-plugin/plugin.json'))).version || 'local';
    const dst = path.join(base, version);
    fs.mkdirSync(base, {recursive:true}); fs.cpSync(src, dst, {recursive:true});
    (st.details ||= {})[id] = {version, installPath:dst, source:{path:src}, enabled:true};
  }
  if (!st.installed.includes(id)) st.installed.push(id);
  save(); process.exit(0);
};
const [a0, a1, a2] = args;
if (process.env.FAKE_UNKNOWN_LIST && a1 === 'list') out({ unexpected: [] });
if (cli === 'claude') {
  if (a1 === 'list') out(st.installed.map((id) => ({ id, scope: 'user', enabled: true, ...st.details?.[id] })));
  if (a1 === 'marketplace' && a2 === 'list') out(Object.entries(st.marketplaces).map(([name, p]) => ({ name, source: 'directory', path: p })));
  if (a1 === 'marketplace' && a2 === 'add') {
    if (!fs.existsSync(args[3])) fail('fake claude: no network for ' + args[3]);
    st.marketplaces[doc(args[3]).name] = args[3]; save(); process.exit(0);
  }
  if (a1 === 'install' || a1 === 'update') install(a2);
  if (a1 === 'uninstall') { st.installed = st.installed.filter((x) => x !== a2); save(); process.exit(0); }
}
if (cli === 'codex') {
  if (a1 === 'marketplace' && a2 === 'list') {
    if (process.env.FAKE_CODEX_NO_MP_LIST) fail('unknown subcommand list');
    const marketplaces = Object.entries(st.marketplaces).map(([name, src]) => ({
      name,
      root: src,
      marketplaceSource: { sourceType: 'local', source: src },
    }));
    if (process.env.FAKE_CODEX_BLOCK_REMOTE) {
      marketplaces.push({ name: 'openai-curated-remote', root: '/tmp/remote' });
    }
    out({ marketplaces });
  }
  if (a1 === 'list') {
    const mIdx = args.indexOf('-m');
    const mpFilter = mIdx >= 0 ? args[mIdx + 1] : null;
    if (process.env.FAKE_CODEX_BLOCK_REMOTE && (!mpFilter || mpFilter === 'openai-curated-remote')) {
      fail('remote marketplace query blocked in test');
    }
    const row = (id, installed) => {
      const mp = split(id)[1];
      return {
        pluginId: id,
        ...st.details?.[id],
        marketplaceName: mp,
        installed,
        marketplaceSource: st.marketplaces[mp] ? { sourceType: 'local', source: st.marketplaces[mp] } : undefined,
      };
    };
    const inst = st.installed.filter((id) => !mpFilter || split(id)[1] === mpFilter);
    const avail = [];
    for (const [mp, src] of Object.entries(st.marketplaces)) {
      if (mpFilter && mp !== mpFilter) continue;
      for (const p of doc(src).plugins) if (!st.installed.includes(p.name + '@' + mp)) avail.push(row(p.name + '@' + mp, false));
    }
    out({ installed: inst.map((id) => row(id, true)), available: avail });
  }
  if (a1 === 'marketplace' && a2 === 'add') {
    const name = doc(args[3]).name;
    st.marketplaces[name] = args[3];
    const toml = path.join(process.env.CODEX_HOME || path.join(process.env.HOME, '.codex'), 'config.toml');
    fs.mkdirSync(path.dirname(toml), { recursive: true });
    fs.appendFileSync(toml, '\\n[marketplaces.' + name + ']\\nsource_type = "local"\\nsource = "' + args[3] + '"\\n');
    save(); process.exit(0);
  }
  if (a1 === 'add') install(a2);
  if (a1 === 'remove') { st.installed = st.installed.filter((x) => x !== a2); save(); process.exit(0); }
}
if (cli === 'agy') {
  if (a1 === 'list') out(st.installed.map((name) => ({ name, ...st.details?.[name] })));
  if (a1 === 'install') {
    const name = JSON.parse(fs.readFileSync(path.join(a2, '.claude-plugin', 'plugin.json'), 'utf8')).name;
    if (process.env.FAKE_PLUGIN_PAYLOAD) {
      const dst = path.join(process.env.HOME, '.gemini/config/plugins', name);
      fs.mkdirSync(path.dirname(dst), {recursive:true});
      fs.cpSync(a2, dst, {recursive:true});
      fs.writeFileSync(path.join(dst, 'plugin.json'), JSON.stringify({name}));
      (st.details ||= {})[name] = {path:dst, enabled:true};
    }
    if (!st.installed.includes(name)) st.installed.push(name);
    save(); process.exit(0);
  }
  if (a1 === 'uninstall') { st.installed = st.installed.filter((x) => x !== a2); save(); process.exit(0); }
}
fail('fake ' + cli + ': unexpected ' + args.join(' '));
`;

// Shared by every test: macOS vets a freshly written executable on its first
// run (~0.7 s each), so the fakes are written once; state lives per test.
let fakeBinDir;
function fakeBin() {
  if (fakeBinDir) return fakeBinDir;
  fakeBinDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asl-fakebin-'));
  for (const name of ['claude', 'codex', 'agy']) {
    fs.writeFileSync(path.join(fakeBinDir, name), `#!${process.execPath}\n${FAKE_CLI}`, { mode: 0o755 });
  }
  return fakeBinDir;
}

function pluginHome() {
  const h = makeHome();
  const bin = fakeBin();
  // a Claude-format marketplace on disk, so nothing touches the network
  const mkt = h.p('mkt');
  const plugin = (name) => {
    fs.mkdirSync(path.join(mkt, 'plugins', name, '.claude-plugin'), { recursive: true });
    h.writeJson(path.join(mkt, 'plugins', name, '.claude-plugin', 'plugin.json'), { name });
  };
  const names = ['alpha', 'beta', 'needs-trust', 'noisy', 'slow'];
  names.forEach(plugin);
  h.writeJson(path.join(mkt, '.claude-plugin', 'marketplace.json'), {
    name: 'demo-mp',
    plugins: names.map((name) => ({ name, source: `./plugins/${name}` })),
  });
  const env = { AGENTGEAR_PLUGIN_BIN_DIRS: bin, FAKE_STATE: h.p('fakestate'), XDG_CACHE_HOME: h.p('cache') };
  const run = (...args) => h.runEnv(env, ...args);
  const state = (cli) => {
    try {
      return h.readJson(h.p('fakestate', `${cli}.json`));
    } catch {
      return { marketplaces: {}, installed: [], log: [] };
    }
  };
  const seed = (cli, s) => h.writeJson(h.p('fakestate', `${cli}.json`), { marketplaces: {}, installed: [], log: [], ...s });
  return { ...h, run, mkt, state, seed, env };
}

test('plugin import shares what one agent has; sync installs it in the others through their own CLIs', () => {
  const { run, mkt, state, seed, p, readJson } = pluginHome();
  seed('claude', { marketplaces: { 'demo-mp': mkt }, installed: ['alpha@demo-mp'] });
  seed('codex', { installed: ['gmail@openai-curated-remote'] }); // app-owned
  seed('agy', {});

  run('plugin', 'import');
  const list = readJson(p('.agents', 'plugins.json'));
  assert.deepEqual(Object.keys(list.plugins), ['alpha@demo-mp']);
  assert.equal(list.marketplaces['demo-mp'], mkt);

  run('plugin', 'sync');
  assert.ok(state('codex').installed.includes('alpha@demo-mp'), 'codex: marketplace added, plugin installed');
  assert.ok(state('agy').installed.includes('alpha'), 'agy: installed from the marketplace folder');
  assert.ok(state('codex').installed.includes('gmail@openai-curated-remote'), 'app-owned plugin untouched');
  assert.ok(!state('claude').log.some((l) => /install/.test(l)), 'claude already had it — not reinstalled');
  assert.match(run('plugin', 'status'), /Codex\s+1 shared installed/);
});

test('a plugin leaving the list is removed only where agentgear installed it', () => {
  const { run, mkt, state, seed } = pluginHome();
  seed('claude', { marketplaces: { 'demo-mp': mkt }, installed: ['alpha@demo-mp'] }); // the user's own
  run('plugin', 'import');
  run('plugin', 'sync');
  run('plugin', 'remove', 'alpha@demo-mp');
  run('plugin', 'sync');
  assert.ok(!state('codex').installed.includes('alpha@demo-mp'));
  assert.ok(!state('agy').installed.includes('alpha'));
  assert.ok(state('claude').installed.includes('alpha@demo-mp'), "the user's own install stays");
});

test('plugin add --from, and a trust prompt is reported — never answered with -y', () => {
  const { run, mkt, state } = pluginHome();
  run('plugin', 'add', 'beta@demo-mp', '--from', mkt);
  run('plugin', 'add', 'needs-trust@demo-mp');
  let out = '';
  assert.throws(() => run('plugin', 'sync'), (e) => ((out = e.stdout), true));
  assert.match(out, /needs-trust@demo-mp: .*confirm/);
  assert.ok(state('claude').installed.includes('beta@demo-mp'));
  for (const cli of ['claude', 'codex', 'agy']) assert.ok(!state(cli).log.some((l) => /(^| )(-y|--yes)( |$)/.test(l)), cli);
});

test('a failed install shows the real error, not a progress line, and sync does not claim success', () => {
  const { run, mkt } = pluginHome();
  run('plugin', 'add', 'noisy@demo-mp', '--from', mkt);
  let out = '';
  assert.throws(() => run('plugin', 'sync'), (e) => ((out = e.stdout), true));
  assert.match(out, /noisy@demo-mp: ✘ Failed to install: clone timed out/);
  assert.doesNotMatch(out, /noisy@demo-mp: Installing plugin…/);
  assert.doesNotMatch(out, /Synced\./);
  assert.match(out, /Not fully synced: 2 failure\(s\) across 1 shared plugin\(s\)/); // claude + codex; the fake agy installs from the folder
});

test('AGENTGEAR_PLUGIN_TIMEOUT_MS caps each agent CLI call, and a timeout says how to raise it', () => {
  const { runEnv, env, mkt, state } = pluginHome();
  const run = (...args) => runEnv({ ...env, AGENTGEAR_PLUGIN_TIMEOUT_MS: '1000' }, ...args);
  run('plugin', 'add', 'slow@demo-mp', '--from', mkt);
  let out = '';
  assert.throws(() => run('plugin', 'sync'), (e) => ((out = e.stdout), true));
  assert.match(out, /slow@demo-mp: timed out after 1s — raise AGENTGEAR_PLUGIN_TIMEOUT_MS/);
  assert.ok(!state('claude').installed.includes('slow@demo-mp'));
});

test('no plugin list = no plugin activity; the watcher only acts when the list changes', () => {
  const { run, mkt, state } = pluginHome();
  run('plugin', 'sync');
  run('plugin', 'sync', '--if-changed');
  for (const cli of ['claude', 'codex', 'agy']) assert.equal(state(cli).log.length, 0, `${cli} never called`);

  run('plugin', 'add', 'alpha@demo-mp', '--from', mkt);
  run('plugin', 'sync', '--if-changed');
  const calls = state('codex').log.length;
  assert.ok(state('codex').installed.includes('alpha@demo-mp'));
  run('plugin', 'sync', '--if-changed'); // unchanged list → no CLI calls at all
  assert.equal(state('codex').log.length, calls);
});

test('doctor flags a shared plugin missing from an agent and hints at unshared ones', () => {
  const { run, mkt, seed } = pluginHome();
  seed('codex', { marketplaces: { 'demo-mp': mkt }, installed: ['beta@demo-mp'] });
  run('plugin', 'add', 'alpha@demo-mp', '--from', mkt);
  let out = '';
  assert.throws(() => run('doctor'), (e) => ((out = e.stdout), true));
  assert.match(out, /codex: shared plugin "alpha@demo-mp" is not installed/);
  assert.match(out, /codex: 1 plugin\(s\) not shared \(beta@demo-mp\)/);
});

test('the watcher also watches the plugin list (macOS plist)', (t) => {
  if (process.platform !== 'darwin') return t.skip('launchd plist is macOS-only');
  const { run, p } = makeHome();
  run('mcp', 'auto', 'on');
  const plist = fs.readFileSync(p('Library', 'LaunchAgents', 'com.agentgear.sync.plist'), 'utf8');
  assert.ok(plist.includes(p('.agents', 'plugins.json')));
  assert.match(plist, /<string>--watcher<\/string>/);
});

test('Claude gets a GitHub owner/repo marketplace as an HTTPS URL, not the shorthand it clones over SSH', () => {
  const { runEnv, env, state, p, writeJson } = pluginHome();
  const onlyClaude = p('claudebin');
  fs.mkdirSync(onlyClaude);
  fs.symlinkSync(path.join(fakeBin(), 'claude'), path.join(onlyClaude, 'claude'));
  writeJson(p('.agents', 'plugins.json'), {
    marketplaces: { gh: 'someone/demo-repo', pinned: 'someone/other@v2', plain: 'https://example.com/x.git' },
    plugins: { 'a@gh': {}, 'b@pinned': {}, 'c@plain': {} },
  });
  assert.throws(() => runEnv({ ...env, AGENTGEAR_PLUGIN_BIN_DIRS: onlyClaude }, 'plugin', 'sync'));
  const adds = state('claude').log.filter((l) => l.startsWith('plugin marketplace add '));
  assert.deepEqual(adds.sort(), [
    'plugin marketplace add https://example.com/x.git',
    'plugin marketplace add https://github.com/someone/demo-repo.git',
    'plugin marketplace add https://github.com/someone/other.git#v2',
  ]);
});

test('agy installs from agentgear\'s own clone when the marketplace is a git repo', () => {
  const { runEnv, env, mkt, state, p, writeJson } = pluginHome();
  // only agy on PATH; the marketplace is served as a git repo, not a folder
  const onlyAgy = p('agybin');
  fs.mkdirSync(onlyAgy);
  fs.symlinkSync(path.join(fakeBin(), 'agy'), path.join(onlyAgy, 'agy'));
  const git = (...a) => execFileSync('git', a, { cwd: mkt, stdio: 'ignore' });
  git('init', '-q');
  git('add', '-A');
  git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'mkt');
  writeJson(p('.agents', 'plugins.json'), {
    marketplaces: { 'demo-mp': `file://${mkt}` },
    plugins: { 'alpha@demo-mp': {} },
  });
  runEnv({ ...env, AGENTGEAR_PLUGIN_BIN_DIRS: onlyAgy }, 'plugin', 'sync');
  assert.ok(state('agy').installed.includes('alpha'));
  assert.ok(fs.existsSync(p('cache', 'agentgear', 'marketplaces', 'demo-mp', '.claude-plugin', 'marketplace.json')));
});

/* ── init offers to share the plugins the agents already have ─────────────── */

// The pickers only show on a terminal, so these answer them through a pseudo-terminal:
// each prompt (its "Enter to confirm" hint) gets the next answer, "n" once they run out.
// An answer is keys joined by "+": ENTER, SPACE, UP, DOWN, LEFT, RIGHT, or plain text.
const PTY_DRIVER = `
import os, pty, select, sys, time
KEYS = {'ENTER': '\\r', 'SPACE': ' ', 'UP': '\\x1b[A', 'DOWN': '\\x1b[B', 'RIGHT': '\\x1b[C', 'LEFT': '\\x1b[D'}
answers = [a for a in sys.argv[1].split(',') if a]
pid, fd = pty.fork()
if pid == 0:
    os.execvp(sys.argv[2], sys.argv[2:])
out, asked, end = b'', 0, time.time() + 60
while time.time() < end:
    if fd in select.select([fd], [], [], 0.2)[0]:
        try:
            chunk = os.read(fd, 4096)
        except OSError:
            break
        if not chunk:
            break
        out += chunk
        while asked < out.count(b'Enter to confirm'):
            keys = (answers[asked] if asked < len(answers) else 'n').split('+')
            os.write(fd, ''.join(KEYS.get(k, k) for k in keys).encode())
            asked += 1
os.waitpid(pid, 0)
sys.stdout.buffer.write(out)
`;

function hasPython() {
  try {
    execFileSync('python3', ['-c', 'import pty'], { stdio: 'ignore' });
    return process.platform !== 'win32';
  } catch {
    return false;
  }
}

function initHome() {
  const h = pluginHome();
  fs.mkdirSync(h.p('.claude', 'skills'), { recursive: true }); // something to link, so init runs through
  h.seed('claude', { marketplaces: { 'demo-mp': h.mkt }, installed: ['alpha@demo-mp'] });
  h.seed('codex', {});
  const answer = (...answers) =>
    execFileSync('python3', ['-c', PTY_DRIVER, answers.join(','), process.execPath, CLI, 'init'], {
      encoding: 'utf8',
      env: { ...h.baseEnv, ...h.env },
    }).replace(/\x1b\[[0-9;]*[A-Za-z]/g, ''); // a terminal gets colours
  return { ...h, answer };
}

test('init lists unshared plugins as a checklist and shares the ticked ones', (t) => {
  if (!hasPython()) return t.skip('needs python3 for a pseudo-terminal');
  const all = initHome();
  const out = all.answer('ENTER'); // everything starts ticked
  assert.match(out, /1 plugin\(s\) that are not shared yet/);
  assert.match(out, /alpha@demo-mp \(claude-code\)/);
  assert.match(out, /Added 1 plugin\(s\)/);
  const list = all.readJson(all.p('.agents', 'plugins.json'));
  assert.deepEqual(Object.keys(list.plugins), ['alpha@demo-mp']);
  assert.equal(list.marketplaces['demo-mp'], all.mkt);

  const none = initHome();
  assert.match(none.answer('SPACE+ENTER'), /skipped \(run `agentgear plugin import`/); // unticked
  assert.ok(!fs.existsSync(none.p('.agents', 'plugins.json')));
});

test('init: untick one plugin with the arrow keys; yes/no questions answer with arrows too', (t) => {
  if (!hasPython()) return t.skip('needs python3 for a pseudo-terminal');
  const h = initHome();
  h.seed('claude', { marketplaces: { 'demo-mp': h.mkt }, installed: ['alpha@demo-mp', 'beta@demo-mp'] });
  const out = h.answer('DOWN+SPACE+ENTER', 'RIGHT+ENTER'); // drop beta; then "No" → "Yes" for auto-sync
  assert.deepEqual(Object.keys(h.readJson(h.p('.agents', 'plugins.json')).plugins), ['alpha@demo-mp']);
  assert.match(out, /Added 1 plugin\(s\)/);
  assert.match(out, /automatic sync enabled/);
});

test('init -y shares the listed plugins; init without a terminal does not', () => {
  const h = initHome();
  assert.match(h.run('init'), /skipped \(run `agentgear plugin import`/); // stdin is not a TTY
  assert.ok(!fs.existsSync(h.p('.agents', 'plugins.json')));

  const out = h.run('init', '-y');
  assert.match(out, /alpha@demo-mp \(claude-code\)/);
  assert.match(out, /Added 1 plugin\(s\)/);
  assert.deepEqual(Object.keys(h.readJson(h.p('.agents', 'plugins.json')).plugins), ['alpha@demo-mp']);
});

test('init stays quiet about plugins with nothing to share or only one agent', () => {
  const shared = initHome();
  shared.run('plugin', 'import');
  assert.doesNotMatch(shared.run('init', '-y'), /not shared yet/);

  const alone = initHome();
  const onlyClaude = alone.p('claudebin');
  fs.mkdirSync(onlyClaude);
  fs.symlinkSync(path.join(fakeBin(), 'claude'), path.join(onlyClaude, 'claude'));
  const out = alone.runEnv({ ...alone.env, AGENTGEAR_PLUGIN_BIN_DIRS: onlyClaude }, 'init', '-y');
  assert.doesNotMatch(out, /not shared yet|Checking the plugins/); // one agent: not even asked
});

/* ── an agent runs init for the user: --plan, ask in its own UI, pass the answers ── */

function agentInitHome() {
  const h = initHome();
  h.seed('claude', { marketplaces: { 'demo-mp': h.mkt }, installed: ['alpha@demo-mp', 'beta@demo-mp'] });
  fs.mkdirSync(h.p('.claude', 'skills', 'stray'), { recursive: true });
  fs.writeFileSync(h.p('.claude', 'skills', 'stray', 'SKILL.md'), '# stray\n');
  return h;
}

test('init --plan lists the questions as JSON and writes nothing', () => {
  const h = agentInitHome();
  const plan = JSON.parse(h.run('init', '--plan'));
  assert.deepEqual(plan.questions.map((q) => q.id), ['migrate', 'share-plugins', 'auto']);
  assert.deepEqual(plan.questions[0].items.map((x) => x.skill), ['stray']);
  assert.deepEqual(plan.questions[1].items.map((x) => x.id), ['alpha@demo-mp', 'beta@demo-mp']);
  assert.equal(plan.questions[1].flag, '--share-plugins');
  assert.ok(!fs.existsSync(h.p('.agents', 'plugins.json')));
  assert.ok(!fs.existsSync(h.p('.agents', 'skills', 'agentgear')), 'bundled skill not installed by a plan');
  assert.ok(!fs.existsSync(h.p('.config', 'agentgear')), 'no config written');
  assert.ok(fs.lstatSync(h.p('.claude', 'skills', 'stray')).isDirectory(), 'stray not moved');
});

test('init takes each answer from its flag: --migrate, --share-plugins <ids>, --auto', () => {
  const h = agentInitHome();
  const out = h.run('init', '--migrate', 'no', '--share-plugins', 'beta@demo-mp,nope@demo-mp', '--auto', 'no');
  assert.ok(!fs.lstatSync(h.p('.claude', 'skills', 'stray')).isSymbolicLink(), 'migration declined');
  assert.deepEqual(Object.keys(h.readJson(h.p('.agents', 'plugins.json')).plugins), ['beta@demo-mp']);
  assert.match(out, /nope@demo-mp: not offered/);
  assert.match(out, /skipped \(run `agentgear mcp auto on`/);

  const yes = agentInitHome();
  yes.run('init', '--migrate', 'yes', '--share-plugins', 'all', '--auto', 'no');
  assert.ok(fs.lstatSync(yes.p('.claude', 'skills', 'stray')).isSymbolicLink(), 'migrated and linked');
  assert.deepEqual(Object.keys(yes.readJson(yes.p('.agents', 'plugins.json')).plugins).sort(), ['alpha@demo-mp', 'beta@demo-mp']);
});

test('init rejects an answer it does not understand before touching anything', () => {
  const h = agentInitHome();
  let out = '';
  assert.throws(() => h.run('init', '--migrate', 'maybe'), (e) => ((out = e.stdout), true));
  assert.match(out, /--migrate takes yes or no, not "maybe"/);
  assert.ok(!fs.existsSync(h.p('.config', 'agentgear')));
});

test('plugin import <id> shares only the plugins named', () => {
  const h = agentInitHome();
  h.run('plugin', 'import', 'alpha@demo-mp');
  assert.deepEqual(Object.keys(h.readJson(h.p('.agents', 'plugins.json')).plugins), ['alpha@demo-mp']);
});

/* ── run through npx: init installs agentgear globally for the watcher ─────── */

// fake npm: `root -g` prints FAKE_NPM_ROOT; `install -g <pkg>@<ver>` puts a copy there
const FAKE_NPM = `
const fs = require('fs'), path = require('path');
const a = process.argv.slice(2);
fs.appendFileSync(process.env.FAKE_NPM_LOG, a.join(' ') + '\\n');
const root = process.env.FAKE_NPM_ROOT;
if (a[0] === 'root' && a[1] === '-g') { process.stdout.write(root + '\\n'); process.exit(0); }
if (a[0] === 'install' && a[1] === '-g') {
  if (process.env.FAKE_NPM_FAIL) { process.stderr.write('npm notice x\\nnpm error code EACCES\\n'); process.exit(243); }
  const spec = String(a[2] || 'agentgear');
  const pkgName = spec.replace(/(?<=.)@[^@]+$/, '');
  const bin = path.join(root, ...pkgName.split('/'), 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'cli.js'), '// global copy\\n');
  process.exit(0);
}
process.exit(1);
`;

/** A fake HOME with this package copied into an npx cache path, and a fake npm. */
function npxHome() {
  const h = makeHome();
  const repo = path.dirname(path.dirname(CLI));
  const pkgJson = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8'));
  const pkg = h.p('.npm', '_npx', 'abc123', 'node_modules', ...pkgJson.name.split('/'));
  for (const d of ['bin', 'src', 'skills']) fs.cpSync(path.join(repo, d), path.join(pkg, d), { recursive: true });
  fs.copyFileSync(path.join(repo, 'package.json'), path.join(pkg, 'package.json'));
  fs.mkdirSync(h.p('.claude'), { recursive: true }); // an agent to link, so init reaches automatic sync
  const npm = h.p('fake-npm');
  fs.writeFileSync(npm, `#!${process.execPath}\n${FAKE_NPM}`, { mode: 0o755 });
  const root = h.p('global', 'lib', 'node_modules');
  const env = { AGENTGEAR_NPM: npm, FAKE_NPM_ROOT: root, FAKE_NPM_LOG: h.p('npm.log') };
  const npx = (extraEnv, ...args) =>
    execFileSync(process.execPath, [path.join(pkg, 'bin', 'cli.js'), ...args], {
      encoding: 'utf8',
      env: { ...h.baseEnv, ...env, ...extraEnv },
    });
  const npmLog = () => (fs.existsSync(h.p('npm.log')) ? fs.readFileSync(h.p('npm.log'), 'utf8') : '');
  const plist = () => fs.readFileSync(h.p('Library', 'LaunchAgents', 'com.agentgear.sync.plist'), 'utf8');
  return { ...h, pkg, root, env, npx, npmLog, plist };
}

test('init run through npx installs the same version globally, and the watcher runs that copy', (t) => {
  const h = npxHome();
  const { name, version } = h.readJson(path.join(h.pkg, 'package.json'));
  const out = h.npx({}, 'init', '-y');
  assert.match(out, new RegExp(`Installing agentgear ${version.replace(/\./g, '\\.')} globally`));
  assert.match(out, /installed globally/);
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  assert.match(h.npmLog(), new RegExp(`install -g ${esc(name)}@${esc(version)}`));
  if (process.platform !== 'darwin') return t.skip('the watcher check reads the launchd plist');
  assert.ok(h.plist().includes(path.join(h.root, ...name.split('/'), 'bin', 'cli.js')), 'watcher runs the global copy');
  assert.ok(!h.plist().includes('_npx'), "watcher never runs npx's cache");
});

test('a failed global install is reported and init still finishes', () => {
  const h = npxHome();
  const out = h.npx({ FAKE_NPM_FAIL: '1' }, 'init', '-y');
  assert.match(out, /Couldn't install globally \(npm error code EACCES\)/);
  assert.match(out, /Done\./);
});

test('--no-global skips it, and a copy outside npx never calls npm', () => {
  const h = npxHome();
  h.npx({}, 'init', '-y', '--no-global');
  assert.doesNotMatch(h.npmLog(), /install/);
  assert.equal(JSON.parse(h.npx({}, 'init', '--plan')).installsGlobally, true);

  const plain = makeHome();
  fs.mkdirSync(plain.p('.claude'), { recursive: true });
  plain.runEnv({ ...h.env, FAKE_NPM_LOG: plain.p('npm.log') }, 'init', '-y');
  assert.ok(!fs.existsSync(plain.p('npm.log')), 'npm not called');
});

/* ── a skills dir that is a link to the source IS the source ──────────────── */

test('a skills dir linked to the source IS the source: init never deletes the store as "duplicates"', () => {
  const { run, p } = makeHome();
  fs.mkdirSync(p('.agents', 'skills', 'alpha'), { recursive: true });
  fs.writeFileSync(p('.agents', 'skills', 'alpha', 'SKILL.md'), '# alpha\n');
  fs.mkdirSync(p('.claude'));
  fs.symlinkSync(p('.agents', 'skills'), p('.claude', 'skills')); // the usual hand-made setup
  fs.mkdirSync(p('.codex', 'skills'), { recursive: true }); // a real target, so init runs through

  const out = run('init', '-y');
  assert.ok(fs.existsSync(p('.agents', 'skills', 'alpha', 'SKILL.md')), 'store intact');
  assert.doesNotMatch(out, /dedup/, 'the store is not its own duplicate');
  assert.match(out, /Claude Code \(default\).*source — read directly/);
  assert.ok(fs.lstatSync(p('.codex', 'skills', 'alpha')).isSymbolicLink(), 'the real target is linked');
  assert.match(run('status'), /Claude Code \(default\).*source \(read directly\)/);
  assert.match(run('sync'), /Synced\. 2 skill/); // alpha + the bundled skill, still there
});

test('init with no agent besides the source still saves the config, so sync and the watcher work', () => {
  const { run, p } = makeHome();
  fs.mkdirSync(p('.agents', 'skills', 'alpha'), { recursive: true }); // Codex alone reads the source directly
  const out = run('init', '-y');
  assert.match(out, /only the source was found/);
  assert.doesNotMatch(out, /Linking:/);
  assert.ok(fs.existsSync(p('.config', 'agentgear', 'config.json')), 'config saved');
  assert.match(run('sync'), /Synced\./);
});

test('remote push also refuses to publish http header secrets (bearer tokens)', { skip: !hasGit }, () => {
  const { run, p, writeJson } = makeHome();
  const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'asl-origin-'));
  execFileSync('git', ['init', '-q', '--bare', bare]);
  writeJson(p('.agents', 'mcp.json'), {
    mcpServers: {
      linear: { type: 'http', url: 'https://mcp.linear.app/mcp', headers: { Authorization: 'Bearer leak' } },
    },
  });
  run('remote', 'init', bare);
  let out = '';
  assert.throws(
    () => run('remote', 'push'),
    (e) => ((out = String(e.stdout || '')), e.status === 1),
    'blocked push exits 1',
  );
  assert.match(out, /Refusing to publish/);
  assert.match(out, /linear/, 'names the offending server');
  assert.match(run('remote', 'status'), /Refusing to publish/);
});

test('tildify only shortens paths inside HOME, not a sibling that shares its prefix', async () => {
  const { tildify, HOME } = await import('../src/core.js');
  assert.equal(tildify(path.join(HOME, 'x')), path.join('~', 'x'));
  assert.equal(tildify(HOME), '~');
  assert.equal(tildify(`${HOME}-backup${path.sep}x`), `${HOME}-backup${path.sep}x`);
});

test('tildify hides the home path even when HOME contains repeated separators', () => {
  const { home, baseEnv } = makeHome();
  const raw = home + path.sep.repeat(2) + 'user' + path.sep;
  const normalized = path.join(home, 'user');
  const sibling = path.join(home, 'user-backup', 'x');
  const paths = [raw, normalized, path.join(raw, 'x'), sibling];
  const script = `
    import { tildify } from ${JSON.stringify(new URL('../src/core.js', import.meta.url).href)};
    console.log(JSON.stringify(process.argv.slice(1).map(tildify)));
  `;
  const output = execFileSync(process.execPath, ['--input-type=module', '-e', script, ...paths], {
    env: { ...baseEnv, HOME: raw, USERPROFILE: raw }, encoding: 'utf8',
  });
  assert.deepEqual(JSON.parse(output), ['~', '~', path.join('~', 'x'), sibling]);
});

/* ── Nov 2026 Codex drift & audit fixes ──────────────────────────────────── */

test('Codex plugin survey queries per-marketplace and never hits protected remote marketplaces', () => {
  const { runEnv, env, mkt, state, seed } = pluginHome();
  seed('codex', { marketplaces: { 'demo-mp': mkt }, installed: ['alpha@demo-mp', 'gmail@openai-curated-remote'] });
  seed('agy', {});

  const e = { ...env, FAKE_CODEX_BLOCK_REMOTE: '1' };
  runEnv(e, 'plugin', 'import');
  runEnv(e, 'plugin', 'sync');
  assert.match(runEnv(e, 'plugin', 'status'), /Codex\s+1 shared installed/);
  assert.ok(state('agy').installed.includes('alpha'));
  const calls = state('codex').log;
  assert.ok(calls.includes('plugin marketplace list --json'));
  assert.ok(calls.includes('plugin list -m demo-mp --json'));
  assert.ok(!calls.some((l) => l.includes('openai-curated-remote')));

  // older Codex CLI without `marketplace list` still works via fallback
  assert.match(runEnv({ ...env, FAKE_CODEX_NO_MP_LIST: '1' }, 'plugin', 'status'), /Codex\s+1 shared installed/);
});

test('Codex stripping # agentgear comments from config.toml does not break ownership (adopt, update, prune)', () => {
  const { run, p, writeJson, readJson } = makeHome();
  fs.mkdirSync(p('.codex'), { recursive: true });
  writeJson(p('.agents', 'mcp.json'), {
    mcpServers: {
      billing: { command: '/usr/local/bin/node', args: ['/srv/billing.mjs'] },
      keepme: { command: '/usr/local/bin/node', args: ['/srv/keep.mjs'] },
    },
  });
  // Simulate ChatGPT.app re-serializing config.toml with no comments, plus a user-owned
  // server and Codex's built-in openaiDeveloperDocs.
  const rewritten = [
    'model = "gpt-x"',
    '',
    '[mcp_servers.openaiDeveloperDocs]',
    'url = "https://developers.openai.com/mcp"',
    '',
    '[mcp_servers.billing]',
    'command = "/usr/local/bin/node"',
    'args = ["/srv/billing.mjs"]',
    '',
    '[mcp_servers.keepme]',
    'command = "/usr/local/bin/node"',
    'args = ["/srv/keep.mjs"]',
    '',
    '[mcp_servers.user-only]',
    'command = "my-custom"',
    '',
  ].join('\n');
  fs.writeFileSync(p('.codex', 'config.toml'), rewritten);

  // First sync adopts identical entries in place without churning config.toml
  run('mcp', 'sync');
  assert.equal(fs.readFileSync(p('.codex', 'config.toml'), 'utf8'), rewritten, 'no unnecessary rewrite');
  assert.deepEqual(readJson(p('.config', 'agentgear', 'config.json')).mcpManagedByAgent.codex, ['billing', 'keepme']);

  // Updating one server and removing the other in the source now updates and prunes Codex cleanly
  writeJson(p('.agents', 'mcp.json'), {
    mcpServers: {
      billing: { command: '/usr/local/bin/node', args: ['/srv/billing-v2.mjs'] },
    },
  });
  const out = run('mcp', 'sync');
  assert.match(out, /1 pruned/);
  const after = fs.readFileSync(p('.codex', 'config.toml'), 'utf8');
  assert.ok(after.includes('/srv/billing-v2.mjs'), 'updated server written');
  assert.ok(!after.includes('/srv/billing.mjs'), 'old copy replaced');
  assert.ok(!after.includes('[mcp_servers.keepme]'), 'removed server pruned');
  assert.ok(after.includes('[mcp_servers.user-only]'), 'user-owned entry untouched');
  assert.ok(after.includes('[mcp_servers.openaiDeveloperDocs]'), 'Codex built-in untouched');

  // mcp import skips openaiDeveloperDocs (protected built-in)
  run('mcp', 'import');
  const imported = readJson(p('.agents', 'mcp.json')).mcpServers;
  assert.ok(!('openaiDeveloperDocs' in imported), 'built-in docs server not imported');
  assert.ok('user-only' in imported, 'user server still imported');
});

test('invalid JSON in mcp.json or mcp.local.json fails safely without pruning agents, and doctor warns', () => {
  const { run, p, writeJson, readJson } = makeHome();
  writeJson(p('.claude.json'), {});
  writeJson(p('.agents', 'mcp.json'), { mcpServers: { alpha: { type: 'http', url: 'https://a.example/mcp' } } });
  writeJson(p('.agents', 'mcp.local.json'), { mcpServers: { beta: { command: 'beta-cmd' } } });
  run('mcp', 'sync');
  assert.ok('alpha' in readJson(p('.claude.json')).mcpServers);

  // Break mcp.json syntax: sync must NOT treat it as empty and prune alpha
  fs.writeFileSync(p('.agents', 'mcp.json'), '{ "mcpServers": { "alpha": ');
  let syncOut = '';
  assert.throws(
    () => run('mcp', 'sync'),
    (e) => ((syncOut = String(e.stdout || '')), e.status === 1),
  );
  assert.match(syncOut, /not valid JSON/);
  assert.ok('alpha' in readJson(p('.claude.json')).mcpServers, 'existing synced server untouched');

  // doctor must flag invalid mcp.json instead of silently succeeding
  let docOut = '';
  assert.throws(
    () => run('doctor'),
    (e) => ((docOut = String(e.stdout || '')), e.status === 1),
  );
  assert.match(docOut, /not valid JSON/);
});

test('watcher watches mcp.local.json and preserves CODEX_HOME (macOS plist)', (t) => {
  if (process.platform !== 'darwin') return t.skip('launchd plist is macOS-only');
  const { runEnv, p } = makeHome();
  const customCodex = p('custom-codex');
  runEnv({ CODEX_HOME: customCodex }, 'mcp', 'auto', 'on');
  const plist = fs.readFileSync(p('Library', 'LaunchAgents', 'com.agentgear.sync.plist'), 'utf8');
  assert.ok(plist.includes(p('.agents', 'mcp.local.json')), 'mcp.local.json is watched');
  assert.match(plist, new RegExp(`<key>CODEX_HOME</key><string>${customCodex.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</string>`));
});

test('init --plan still asks share-plugins and auto when there are no extra skill targets', () => {
  const h = pluginHome();
  fs.mkdirSync(h.p('.agents', 'skills', 'demo'), { recursive: true });
  h.seed('claude', { marketplaces: { 'demo-mp': h.mkt }, installed: ['alpha@demo-mp'] });
  h.seed('codex', {});
  const plan = JSON.parse(h.run('init', '--plan'));
  const ids = plan.questions.map((q) => q.id);
  assert.ok(ids.includes('share-plugins'), 'offers plugin sharing even with 0 skill targets');
  if (process.platform === 'darwin' || process.platform === 'linux') {
    assert.ok(ids.includes('auto'), 'offers auto-sync even with 0 skill targets');
  }
});

test('TOML import handles literal strings, escape sequences, inline comments and subtables', () => {
  const { run, p, readJson } = makeHome();
  fs.mkdirSync(p('.codex'), { recursive: true });
  fs.writeFileSync(
    p('.codex', 'config.toml'),
    [
      '[mcp_servers.rich] # comment on header',
      'command = "node" # inline comment',
      'args = ["-e", "line1\\nline2"]',
      '',
      '[mcp_servers.rich.env]',
      'JSON_BLOB = \'{"a":1}\'',
      '',
      '[mcp_servers.rich.http_headers]',
      '"X-Custom" = "val"',
      '',
    ].join('\n'),
  );
  run('mcp', 'import');
  const rich = readJson(p('.agents', 'mcp.json')).mcpServers.rich;
  assert.equal(rich.command, 'node');
  assert.deepEqual(rich.args, ['-e', 'line1\nline2']);
  assert.equal(rich.env.JSON_BLOB, '{"a":1}');
  assert.deepEqual(rich.http_headers, { 'X-Custom': 'val' });
});

test('agy marketplace clone refreshes when the marketplace source URL changes', { skip: !hasGit }, () => {
  const { runEnv, env, state, p, writeJson } = pluginHome();
  const onlyAgy = p('agybin');
  fs.mkdirSync(onlyAgy);
  fs.symlinkSync(path.join(fakeBin(), 'agy'), path.join(onlyAgy, 'agy'));

  const makeGitMkt = (dir, pluginName) => {
    fs.mkdirSync(path.join(dir, 'plugins', pluginName, '.claude-plugin'), { recursive: true });
    writeJson(path.join(dir, 'plugins', pluginName, '.claude-plugin', 'plugin.json'), { name: pluginName });
    writeJson(path.join(dir, '.claude-plugin', 'marketplace.json'), {
      name: 'shared-mp',
      plugins: [{ name: pluginName, source: `./plugins/${pluginName}` }],
    });
    const g = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'ignore' });
    g('init', '-q');
    g('add', '-A');
    g('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'init');
  };

  const repoA = p('repoA');
  const repoB = p('repoB');
  makeGitMkt(repoA, 'first-plug');
  makeGitMkt(repoB, 'second-plug');

  writeJson(p('.agents', 'plugins.json'), {
    marketplaces: { 'shared-mp': `file://${repoA}` },
    plugins: { 'first-plug@shared-mp': {} },
  });
  runEnv({ ...env, AGENTGEAR_PLUGIN_BIN_DIRS: onlyAgy }, 'plugin', 'sync');
  assert.ok(state('agy').installed.includes('first-plug'));

  // Same marketplace name now points to a different git repo
  writeJson(p('.agents', 'plugins.json'), {
    marketplaces: { 'shared-mp': `file://${repoB}` },
    plugins: { 'second-plug@shared-mp': {} },
  });
  runEnv({ ...env, AGENTGEAR_PLUGIN_BIN_DIRS: onlyAgy }, 'plugin', 'sync');
  assert.ok(state('agy').installed.includes('second-plug'), 'cache re-cloned from the new URL');
});

test('CODEX_HOME relocates Codex skills, MCP config and instructions consistently', () => {
  const { runEnv, p, writeJson } = makeHome();
  const codexDir = p('alt-codex');
  fs.mkdirSync(codexDir, { recursive: true });
  fs.mkdirSync(p('.agents', 'skills', 'demo'), { recursive: true });
  fs.writeFileSync(p('.agents', 'skills', 'demo', 'SKILL.md'), '# demo\n');
  writeJson(p('.agents', 'mcp.json'), { mcpServers: { svc: { command: 'svc-cmd' } } });
  fs.writeFileSync(p('.agents', 'AGENTS.md'), 'Shared rule.\n');

  runEnv({ CODEX_HOME: codexDir }, 'init', '-y');
  runEnv({ CODEX_HOME: codexDir }, 'mcp', 'sync');
  runEnv({ CODEX_HOME: codexDir }, 'instructions', 'sync');

  assert.ok(fs.existsSync(path.join(codexDir, 'skills', 'demo', 'SKILL.md')));
  assert.ok(fs.readFileSync(path.join(codexDir, 'config.toml'), 'utf8').includes('[mcp_servers.svc]'));
  assert.ok(fs.readFileSync(path.join(codexDir, 'AGENTS.md'), 'utf8').includes('Shared rule.'));
});

test('backupFile keeps only the 3 most recent backups by default', async () => {
  const { backupFile } = await import('../src/core.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asl-bak-'));
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, '{"v":0}\n');
  for (let i = 1; i <= 5; i++) {
    fs.writeFileSync(file, `{"v":${i}}\n`);
    backupFile(file);
    // distinct ISO timestamps (millisecond precision)
    const until = Date.now() + 5;
    while (Date.now() < until) {}
  }
  const backups = fs.readdirSync(dir).filter((f) => f.startsWith('config.json.asl-backup-')).sort();
  assert.equal(backups.length, 3);
  assert.deepEqual(
    backups.map((b) => JSON.parse(fs.readFileSync(path.join(dir, b), 'utf8')).v),
    [3, 4, 5],
  );
});

/* ── Dec 2026 HTTP MCP dialect & CLI flag=value fixes ─────────────────────── */

test('Codex HTTP MCP headers emit as http_headers, settle across app rewrites, and import back cleanly', { skip: !hasGit }, () => {
  const { run, p, writeJson, readJson } = makeHome();
  fs.mkdirSync(p('.codex'), { recursive: true });
  writeJson(p('.agents', 'mcp.json'), {
    mcpServers: {
      api: {
        type: 'http',
        url: 'https://api.example/mcp',
        headers: { Authorization: 'Bearer tok', 'X-Org': 'acme' },
      },
    },
  });

  run('mcp', 'sync');
  const first = fs.readFileSync(p('.codex', 'config.toml'), 'utf8');
  assert.match(first, /^http_headers = \{ Authorization = "Bearer tok", X-Org = "acme" \}$/m);
  assert.doesNotMatch(first, /^headers =/m, 'Codex ignores bare headers');
  assert.doesNotMatch(first, /^type = "http"$/m, 'Codex infers HTTP from url and drops type on save');

  // Simulate ChatGPT.app stripping managed comments; next sync must settle with zero churn
  const stripped = first
    .split('\n')
    .filter((l) => !l.startsWith('#'))
    .join('\n')
    .trim() + '\n';
  fs.writeFileSync(p('.codex', 'config.toml'), stripped);
  assert.match(run('mcp', 'sync'), /Codex\s+up to date/);
  assert.equal(fs.readFileSync(p('.codex', 'config.toml'), 'utf8'), stripped);

  // Importing a Codex-added HTTP server brings http_headers into neutral headers + type: "http"
  const imp = makeHome();
  fs.mkdirSync(imp.p('.codex'), { recursive: true });
  fs.writeFileSync(
    imp.p('.codex', 'config.toml'),
    '[mcp_servers.ctx]\nurl = "https://ctx.example/mcp"\nhttp_headers = { Authorization = "Bearer c1" }\n',
  );
  imp.run('mcp', 'import');
  assert.deepEqual(imp.readJson(imp.p('.agents', 'mcp.json')).mcpServers.ctx, {
    type: 'http',
    url: 'https://ctx.example/mcp',
    headers: { Authorization: 'Bearer c1' },
  });

  // remote push also blocks raw http_headers secrets if hand-written in mcp.json
  const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'asl-origin-'));
  execFileSync('git', ['init', '-q', '--bare', bare]);
  const sec = makeHome();
  sec.writeJson(sec.p('.agents', 'mcp.json'), {
    mcpServers: { leak: { command: 'srv', http_headers: { Authorization: 'Bearer secret' } } },
  });
  sec.run('remote', 'init', bare);
  assert.throws(() => sec.run('remote', 'push'), (e) => /Refusing to publish/.test(e.stdout) && e.status === 1);
});

test('Antigravity serverUrl imports as standard HTTP and doctor probes serverUrl entries', async () => {
  const { run, baseEnv, p, writeJson, readJson } = makeHome();
  writeJson(p('.gemini', 'config', 'mcp_config.json'), {
    mcpServers: {
      agyApi: {
        disabled: false,
        serverUrl: 'https://agy.example/mcp',
        headers: { Authorization: 'Bearer agy-tok' },
      },
    },
  });
  writeJson(p('.claude.json'), {});
  fs.mkdirSync(p('.codex'), { recursive: true });

  run('mcp', 'import');
  const imported = readJson(p('.agents', 'mcp.json')).mcpServers.agyApi;
  assert.deepEqual(imported, {
    type: 'http',
    url: 'https://agy.example/mcp',
    headers: { Authorization: 'Bearer agy-tok' },
  });

  run('mcp', 'sync');
  assert.deepEqual(readJson(p('.claude.json')).mcpServers.agyApi, imported);
  assert.match(fs.readFileSync(p('.codex', 'config.toml'), 'utf8'), /url = "https:\/\/agy\.example\/mcp"/);

  // Hand-written serverUrl in mcp.json is still probed as HTTP by doctor
  const doc = makeHome();
  fs.mkdirSync(doc.p('.agents', 'skills'), { recursive: true });
  doc.writeJson(doc.p('.config', 'agentgear', 'config.json'), { source: doc.p('.agents', 'skills') });
  const srv = http.createServer((_, res) => {
    res.statusCode = 401;
    res.end();
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  doc.writeJson(doc.p('.agents', 'mcp.json'), {
    mcpServers: { legacyHttp: { serverUrl: `http://127.0.0.1:${port}/mcp` } },
  });
  try {
    const { stdout } = await execFileP(process.execPath, [CLI, 'doctor'], { encoding: 'utf8', env: doc.baseEnv });
    assert.match(stdout, /mcp "legacyHttp": server responds \(HTTP 401\)/);
  } finally {
    srv.close();
  }
});

test('mcp.local.json merges headers key-by-key, and key order differences do not cause false conflicts', () => {
  const { run, p, writeJson, readJson } = makeHome();
  writeJson(p('.agents', 'mcp.json'), {
    mcpServers: {
      svc: { type: 'http', url: 'https://svc.example/mcp', headers: { 'X-Team': 'core' } },
    },
  });
  writeJson(p('.agents', 'mcp.local.json'), {
    mcpServers: {
      svc: { headers: { Authorization: 'Bearer local-secret' } },
    },
  });
  // Existing Claude entry has identical fields in reverse key order → adopted without rewrite or conflict
  writeJson(p('.claude.json'), {
    mcpServers: {
      svc: {
        headers: { Authorization: 'Bearer local-secret', 'X-Team': 'core' },
        url: 'https://svc.example/mcp',
        type: 'http',
      },
    },
  });

  const syncOut = run('mcp', 'sync');
  assert.match(syncOut, /up to date/, 'different key order alone does not rewrite JSON');
  const impOut = run('mcp', 'import', '--dry-run');
  assert.doesNotMatch(impOut, /conflict/, 'different key order does not report a conflict');

  // Fresh agent receives both shared and local headers merged
  fs.mkdirSync(p('.gemini', 'config'), { recursive: true });
  run('mcp', 'sync');
  assert.deepEqual(readJson(p('.gemini', 'config', 'mcp_config.json')).mcpServers.svc.headers, {
    'X-Team': 'core',
    Authorization: 'Bearer local-secret',
  });
});

test('--flag=value syntax works for init answers and global options', () => {
  const h = agentInitHome();
  const out = h.run('--lang=en', 'init', '--migrate=no', '--share-plugins=beta@demo-mp', '--auto=no');
  assert.ok(!fs.lstatSync(h.p('.claude', 'skills', 'stray')).isSymbolicLink(), 'migration declined');
  assert.deepEqual(Object.keys(h.readJson(h.p('.agents', 'plugins.json')).plugins), ['beta@demo-mp']);
  assert.match(out, /skipped \(run `agentgear mcp auto on`/);

  const bad = agentInitHome();
  assert.throws(
    () => bad.run('init', '--migrate=invalid'),
    (e) => /--migrate takes yes or no, not "invalid"/.test(e.stdout) && e.status === 1,
  );
});

test('plugin add and remove previews leave the source and backups untouched', () => {
  const { run, mkt, p } = pluginHome();
  const file = p('.agents', 'plugins.json');
  assert.match(run('plugin', 'add', 'alpha@demo-mp', '--from', mkt, '--dry-run'), /\+ alpha@demo-mp/);
  assert.ok(!fs.existsSync(file));
  run('plugin', 'add', 'alpha@demo-mp', '--from', mkt);
  const before = fs.readFileSync(file, 'utf8');
  const files = fs.readdirSync(path.dirname(file));
  assert.match(run('plugin', 'remove', 'alpha@demo-mp', '--dry-run'), /- alpha@demo-mp/);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), files);
  assert.match(run('plugin', 'sync', '--dry-run'), /\+ alpha@demo-mp/);
});

test('a malformed shared plugin list never uninstalls or forgets managed plugins', () => {
  const { run, p, mkt, seed, state, writeJson, readJson } = pluginHome();
  const id = 'alpha@demo-mp';
  const config = p('.config', 'agentgear', 'config.json');
  const source = p('.agents', 'plugins.json');
  const managed = { pluginManagedByAgent: { antigravity: [id] } };
  seed('agy', { installed: ['alpha'] });
  writeJson(config, managed);
  for (const bad of [{}, {plugins: null}, {plugins: 'alpha'}, {plugins: [id, 1]}, {plugins: {alpha: {}}},
      {plugins: {[id]: {skip: 'codex'}}}, {plugins: {}, marketplaces: []}]) {
    writeJson(source, bad);
    assert.throws(() => run('plugin', 'sync', '--if-changed'), (e) => e.status === 1 && /Invalid plugin list/.test(e.stdout));
    assert.deepEqual(readJson(config), managed);
    assert.equal(state('agy').log.length, 0);
  }
  writeJson(source, { marketplaces: {'demo-mp': mkt}, plugins: [id] });
  run('plugin', 'sync');
  assert.deepEqual(state('agy').installed, ['alpha']);
  writeJson(source, { plugins: [] });
  run('plugin', 'sync');
  assert.deepEqual(state('agy').installed, []);
});

test('agy leaves a same-name marketplace switch intact and distinguishes conflicts from installed plugins', () => {
  const { env, runEnv, p, mkt, state, seed, writeJson, readJson } = pluginHome();
  const bin = p('only-agy');
  fs.mkdirSync(bin);
  fs.symlinkSync(path.join(fakeBin(), 'agy'), path.join(bin, 'agy'));
  const run = (...args) => runEnv({...env, AGENTGEAR_PLUGIN_BIN_DIRS: bin}, ...args);
  const old = 'alpha@old', next = 'alpha@demo-mp';
  const config = p('.config', 'agentgear', 'config.json');
  const source = p('.agents', 'plugins.json');
  const wanted = (ids) => writeJson(source, { marketplaces: { 'demo-mp': mkt }, plugins: ids });
  writeJson(config, {pluginManagedByAgent: {antigravity: [old]}});
  seed('agy', {installed: ['alpha']});
  wanted([next]);
  assert.throws(() => run('plugin', 'sync'), (e) => /conflict with "alpha@old"/.test(e.stdout));
  assert.deepEqual(readJson(config).pluginManagedByAgent.antigravity, [old]);
  assert.match(run('plugin', 'status'), /0 shared installed.*\n.*conflict with "alpha@old"/);
  assert.throws(() => run('doctor'), (e) => /conflict with "alpha@old"/.test(e.stdout));
  assert.ok(!state('agy').log.some((line) => /plugin (un)?install /.test(line)));
  seed('agy', {installed: []});
  wanted([old, next]);
  assert.throws(() => run('plugin', 'sync'), (e) => /conflict/.test(e.stdout));
  assert.deepEqual(state('agy').installed, []);
  wanted([next]);
  run('plugin', 'sync');
  assert.deepEqual(state('agy').installed, ['alpha']);
  assert.deepEqual(readJson(config).pluginManagedByAgent.antigravity, [next]);
});

test('manual plugin update previews, checks ownership, and verifies each installed payload', () => {
  const { env, runEnv, p, mkt, state, seed, writeJson, readJson } = pluginHome();
  const run = (...args) => runEnv({...env, FAKE_PLUGIN_PAYLOAD: '1'}, 'plugin', ...args);
  const id = 'alpha@demo-mp';
  const src = path.join(mkt, 'plugins', 'alpha');
  const edit = (version, payload) => {
    writeJson(path.join(src, '.claude-plugin', 'plugin.json'), {name: 'alpha', version});
    fs.writeFileSync(path.join(src, 'readme.txt'), payload);
  };
  edit('1.0.0', 'one');
  run('add', id, '--from', mkt);
  run('sync');
  const cache = p('.codex/plugins/cache/demo-mp/alpha');
  fs.mkdirSync(path.join(cache, '1.0.0 2')); // empty stale cache directory
  assert.equal(run('versions', id).match(/matches source/g)?.length, 3);
  edit('2.0.0', 'two');
  assert.equal(run('versions').match(/content differs/g)?.length, 3);
  const preview = run('update', id, '--dry-run');
  assert.equal(preview.match(/would update/g)?.length, 3);
  assert.equal(fs.readFileSync(path.join(cache, '1.0.0/readme.txt'), 'utf8'), 'one');
  assert.equal(run('update', id).match(/updated and verified/g)?.length, 3);
  assert.equal(run('versions').match(/matches source/g)?.length, 3);
  edit('2.0.0', 'same version, different bytes');
  const cfgPath = p('.config/agentgear/config.json');
  const cfg = readJson(cfgPath);
  delete cfg.pluginManagedByAgent.codex;
  writeJson(cfgPath, cfg);
  const agy = state('agy');
  agy.details.alpha.enabled = false;
  seed('agy', agy);
  const result = run('update', id);
  assert.match(result, /Codex.*managed by the user/);
  assert.match(result, /Antigravity.*disabled in this agent/);
  assert.equal(result.match(/updated and verified/g)?.length, 1);
  assert.equal(fs.readFileSync(path.join(cache, '2.0.0/readme.txt'), 'utf8'), 'two');
  assert.equal(fs.readFileSync(p('.gemini/config/plugins/alpha/readme.txt'), 'utf8'), 'two');
  assert.ok(!state('codex').log.some((call) => call.startsWith('plugin remove ')));
});

test('version queries compare the selected Git commit and leave the shared source unchanged', () => {
  const { env, runEnv, p, mkt, writeJson } = pluginHome();
  const git = (...args) => execFileSync('git', args, {cwd:mkt, stdio:'ignore'});
  git('init', '-q'); git('add', '-A'); git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','-m','fixture');
  const file = p('.agents/plugins.json');
  writeJson(file, {marketplaces: {'demo-mp': 'file://' + mkt}, plugins: ['alpha@demo-mp']});
  const before = fs.readFileSync(file);
  const out = runEnv({...env, AGENTGEAR_PLUGIN_BIN_DIRS: p('empty')}, 'plugin', 'versions');
  assert.match(out, /unversioned\s+[0-9a-f]{12}\s+git [0-9a-f]{12}/);
  assert.deepEqual(fs.readFileSync(file), before);
  assert.equal(fs.existsSync(p('cache')), false);
});

test('plugin ownership follows each Codex and Claude config directory, including directory aliases', () => {
  const { p, run, runEnv, env, mkt, readJson, writeJson, state } = pluginHome();
  const id = 'alpha@demo-mp';
  const work = { ...env, CODEX_HOME: p('work-codex'), CLAUDE_CONFIG_DIR: p('work-claude'), FAKE_STATE: p('work-state') };
  for (const dir of [work.CODEX_HOME, work.CLAUDE_CONFIG_DIR]) fs.mkdirSync(dir);
  const installed = (cli) => readJson(path.join(work.FAKE_STATE, cli + '.json')).installed;
  run('plugin', 'add', id, '--from', mkt);
  run('plugin', 'sync');
  for (const cli of ['codex', 'claude']) {
    writeJson(path.join(work.FAKE_STATE, cli + '.json'), { installed: [id], marketplaces: { 'demo-mp': mkt }, log: [] });
  }
  run('plugin', 'remove', id);
  runEnv(work, 'plugin', 'sync');
  for (const cli of ['codex', 'claude']) assert.deepEqual(installed(cli), [id], 'manual install in work profile');
  run('plugin', 'sync', '--if-changed');
  for (const cli of ['codex', 'claude']) assert.deepEqual(state(cli).installed, [], 'pruned in default profile');

  run('plugin', 'add', 'beta@demo-mp', '--from', mkt);
  run('plugin', 'sync');
  runEnv(work, 'plugin', 'sync', '--if-changed');
  for (const cli of ['codex', 'claude']) assert.deepEqual(installed(cli), [id, 'beta@demo-mp']);
  run('plugin', 'remove', 'beta@demo-mp');
  fs.symlinkSync(work.CODEX_HOME, p('link'), 'dir');
  runEnv({ ...work, CODEX_HOME: p('link') }, 'plugin', 'sync');
  for (const cli of ['codex', 'claude']) assert.deepEqual(installed(cli), [id]);
});

test('the watcher notices a newly installed agent even if the plugin list has not changed', () => {
  const { run, runEnv, p, env, state, mkt } = pluginHome();
  run('plugin', 'add', 'alpha@demo-mp', '--from', mkt);
  runEnv({ ...env, AGENTGEAR_PLUGIN_BIN_DIRS: p('no-tools') }, 'plugin', 'sync');
  run('plugin', 'sync', '--if-changed');
  assert.deepEqual(state('codex').installed, ['alpha@demo-mp']);
});

test('an unrecognized native CLI response never erases plugin ownership or triggers a reinstall', () => {
  const { run, runEnv, env, mkt, p, readJson, state } = pluginHome();
  run('plugin', 'add', 'alpha@demo-mp', '--from', mkt);
  run('plugin', 'sync');
  const config = p('.config/agentgear/config.json');
  const before = readJson(config).pluginManagedByAgent;
  const tools = ['claude', 'codex', 'agy'];
  const writes = () => tools.map(cli => state(cli).log.filter(s => /plugin (add|install|remove|uninstall) /.test(s)));
  const calls = writes();
  assert.throws(() => runEnv({ ...env, FAKE_UNKNOWN_LIST: '1' }, 'plugin', 'sync'), e =>
    e.status === 1 && e.stdout.match(/Unexpected .* plugin list format/g)?.length === 3);
  assert.deepEqual(readJson(config).pluginManagedByAgent, before);
  assert.deepEqual(writes(), calls);
});
