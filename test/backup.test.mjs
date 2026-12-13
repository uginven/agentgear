import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { makeHome } from './helpers.mjs';

const idPattern = /\b\d{8}T\d{9}Z-[a-f0-9]{32}\b/;
const idFrom = (output) => output.match(idPattern)[0];
const read = (file) => fs.readFileSync(file, 'utf8');
const write = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
function fixture(t) {
  const h = makeHome();
  t.after(() => fs.rmSync(h.home, { recursive: true, force: true }));
  return { ...h, root: h.p('.local', 'state', 'agentgear', 'backups') };
}
function usedError(f, message) {
  assert.throws(f, (error) => error.status === 1 && message.test(error.stderr));
}

test('backs up the shared sources, skill assets and current agent settings, previews, restores and undoes', (t) => {
  const { run, p, root } = fixture(t);
  const skill = p('.agents/skills/demo/bin/example');
  const config = p('.codex/config.toml');
  const local = p('.agents/mcp.local.json');
  const later = p('.agents/skills/later/SKILL.md');
  write(skill, 'version one'); fs.chmodSync(skill, 0o755);
  write(config, '# original profile');
  write(local, '{"only-local":"demo-private-value"}');
  write(p('.agents/skills/demo/.git/HEAD'), 'ignored');
  write(p('.codex/skills/.system/native/SKILL.md'), 'ignored');
  write(p('.codex/plugins/cache/custom.txt'), 'ignored');
  assert.match(run('backup', 'list'), /No local snapshots/);
  assert.match(run('backup', '--dry-run'), /Would back up 3 file/);
  assert.equal(fs.existsSync(root), false);

  const output = run('backup');
  assert.doesNotMatch(output, /demo-private-value/);
  const id = idFrom(output);
  const snapshot = path.join(root, id);
  assert.equal(run('backup', 'list').trim(), id);
  assert.equal(fs.statSync(snapshot).mode & 0o777, 0o700);
  for (const file of fs.readdirSync(snapshot)) assert.equal(fs.statSync(path.join(snapshot, file)).mode & 0o777, 0o600);
  assert.match(run('restore', id), /already match/);

  fs.unlinkSync(skill);
  write(config, '# later profile');
  write(local, '{}');
  write(later, 'keep later skill');
  const preview = run('restore', id, '--dry-run');
  assert.match(preview, /Would restore 3/);
  assert.doesNotMatch(preview, /demo-private-value/);
  assert.equal(read(config), '# later profile');
  assert.equal(run('backup', 'list').trim(), id);
  const result = run('restore', id);
  assert.match(result, /Restored 3/);
  assert.equal(read(skill), 'version one');
  assert.equal(fs.statSync(skill).mode & 0o777, 0o755);
  assert.equal(read(config), '# original profile');
  assert.equal(read(local), '{"only-local":"demo-private-value"}');
  assert.equal(read(later), 'keep later skill');
  const undo = idFrom(result);
  assert.match(run('restore', undo, '--dry-run'), /- ~\/.agents\/skills\/demo\/bin\/example/);
  run('restore', undo);
  assert.equal(read(config), '# later profile');
  assert.equal(read(local), '{}');
  assert.equal(fs.existsSync(skill), false);
  assert.equal(read(later), 'keep later skill');
});

test('validates every payload and the manifest before changing live settings', (t) => {
  const { run, p, root } = fixture(t);
  const a = p('.agents/AGENTS.md'), b = p('.agents/clis.json');
  write(a, 'one'); write(b, 'two');
  const id = idFrom(run('backup')), dir = path.join(root, id);
  write(a, 'edited'); write(b, 'locally edited');
  const stored = read(path.join(dir, '1'));
  write(path.join(dir, '1'), 'corrupt');
  usedError(() => run('restore', id), /missing or damaged/i);
  assert.equal(read(a), 'edited');
  assert.equal(read(b), 'locally edited');
  write(path.join(dir, '1'), stored);
  fs.appendFileSync(path.join(dir, 'manifest.json'), ' ');
  usedError(() => run('restore', id), /missing or damaged/i);
  assert.equal(run('backup', 'list').trim(), id);
});

test('recovers a lost legacy config and its custom skill store with --source', (t) => {
  const { run, p } = fixture(t);
  const source = p('shared-skills');
  const config = p('.config/agent-skills-link/config.json');
  const asset = path.join(source, 'demo', 'SKILL.md');
  write(config, JSON.stringify({ source }));
  write(asset, 'local skill');
  const id = idFrom(run('backup'));
  fs.unlinkSync(config);
  fs.unlinkSync(asset);
  usedError(() => run('restore', id), /different home/);
  assert.match(run('restore', id, '--source', source), /Restored 2/);
  assert.equal(JSON.parse(read(config)).source, source);
  assert.equal(read(asset), 'local skill');
});

test('an undo snapshot preserves later user edits to recreated files', (t) => {
  const { run, p } = fixture(t);
  const file = p('.agents/clis.json');
  write(file, 'original');
  const id = idFrom(run('backup'));
  fs.unlinkSync(file);
  const undo = idFrom(run('restore', id));
  write(file, 'edited after restore');
  usedError(() => run('restore', undo), /file changed/i);
  assert.equal(read(file), 'edited after restore');
});

test('rejects path traversal, forged out-of-scope destinations and changed profiles', (t) => {
  const { run, runEnv, p, root } = fixture(t);
  const file = p('.codex/config.toml');
  write(file, 'original');
  const id = idFrom(run('backup'));
  const dir = path.join(root, id);
  usedError(() => run('restore', '../anything'), /Usage/);
  usedError(() => runEnv({ CODEX_HOME: p('alt') }, 'restore', id), /different home/);
  const manifest = JSON.parse(read(path.join(dir, 'manifest.json')));
  const outside = p('unrelated');
  write(outside, 'keep');
  manifest.files[0].file = outside;
  const bytes = JSON.stringify(manifest);
  write(path.join(dir, 'manifest.json'), bytes);
  const forged = id.replace(/[a-f0-9]{32}$/, createHash('sha256').update(bytes).digest('hex').slice(0, 32));
  fs.renameSync(dir, path.join(root, forged));
  usedError(() => run('restore', forged), /unsafe path/);
  assert.equal(read(outside), 'keep');
});

test('rejects symlinked destinations, source assets and snapshot payloads', (t) => {
  const { run, p, root } = fixture(t);
  const a = p('.agents/clis.json'), b = p('.agents/skills/example/SKILL.md'), outside = p('external-file');
  write(a, 'alpha'); write(b, 'skill'); write(outside, 'own');
  const id = idFrom(run('backup'));
  fs.unlinkSync(a); fs.symlinkSync(outside, a);
  usedError(() => run('restore', id), /unsafe path/);
  assert.equal(read(outside), 'own');
  fs.unlinkSync(a); write(a, 'repaired');
  fs.renameSync(p('.agents/skills'), p('skills-target'));
  fs.symlinkSync(p('skills-target'), p('.agents/skills'));
  usedError(() => run('backup'), /unsafe path/);
  usedError(() => run('restore', id), /unsafe path/);
  fs.unlinkSync(p('.agents/skills'));
  fs.renameSync(p('skills-target'), p('.agents/skills'));
  const blob = path.join(root, id, '0');
  fs.unlinkSync(blob); fs.symlinkSync(a, blob);
  usedError(() => run('restore', id), /unsafe path/);
  assert.equal(read(a), 'repaired');
});

test('rolls back applied writes after a later file replacement fails', (t) => {
  const { run, runEnv, p } = fixture(t);
  const a = p('.agents/clis.json'), b = p('.agents/AGENTS.md');
  write(a, 'first'); write(b, 'second');
  const id = idFrom(run('backup'));
  write(a, 'edited one'); write(b, 'edited two');
  const preload = p('one-error.cjs');
  write(preload, `const fs = require('node:fs');
const rename = fs.renameSync;
fs.renameSync = function (from, to) {
  if (to === process.env.FAIL_DEST) throw Object.assign(new Error('test rename failure'), {code:'EIO'});
  return rename(from, to);
};`);
  usedError(() => runEnv({ NODE_OPTIONS: '--require=' + preload, FAIL_DEST: b }, 'restore', id), /EIO/);
  assert.equal(read(a), 'edited one');
  assert.equal(read(b), 'edited two');
  assert.equal(run('backup', 'list').trim().split('\n').length, 2);
});
