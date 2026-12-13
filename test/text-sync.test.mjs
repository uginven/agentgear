import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeHome } from './helpers.mjs';

const read = (p) => fs.readFileSync(p, 'utf8');
function setup(t) {
  const h = makeHome();
  t.after(() => fs.rmSync(h.home, { force: true, recursive: true }));
  const { p, run, writeJson } = h;
  const target = p('.codex', 'AGENTS.md'), bin = p('.local', 'bin');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.mkdirSync(bin, { recursive: true });
  fs.mkdirSync(p('.agents', 'skills'), { recursive: true });
  run('init', '--auto', 'no', '--migrate', 'no', '--share-plugins', 'none');
  fs.writeFileSync(target, 'user notes\n- `leave-alone` — user sentence\n');
  const clis = p('.agents', 'clis.json'), instructions = p('.agents', 'AGENTS.md');
  writeJson(clis, { describe: { example: 'private description' } });
  fs.writeFileSync(instructions, 'private instruction');
  fs.writeFileSync(path.join(bin, 'example'), '#!/bin/sh\n', { mode: 0o755 });
  return { ...h, target, bin, clis, instructions };
}

test('diff previews block changes per agent and lists CLI names without disclosing text', (t) => {
  const { run, p, writeJson, target, bin, clis, instructions } = setup(t);
  const initial = run('diff');
  assert.match(initial, /would add block ~\/.codex\/AGENTS.md/);
  assert.match(initial, /\+ example/);
  assert.doesNotMatch(initial, /private (description|instruction)|leave-alone/);
  run('sync', '--all');
  const before = read(target);
  fs.writeFileSync(path.join(bin, 'new'), '', { mode: 0o755 });
  writeJson(clis, { describe: { example: 'private changed' } });
  fs.writeFileSync(instructions, 'another private instruction');
  let preview = run('diff');
  assert.match(preview, /~ example/);
  assert.match(preview, /\+ new/);
  assert.match(preview, /would update block ~\/.codex\/AGENTS.md/);
  assert.doesNotMatch(preview, /private|leave-alone/);
  assert.equal(read(target), before);
  fs.unlinkSync(path.join(bin, 'example'));
  preview = run('cli', 'sync', '--dry-run');
  assert.match(preview, /- example/);
  assert.match(preview, /\+ new/);
  fs.unlinkSync(instructions);
  assert.match(run('instructions', 'sync', '--dry-run'), /would remove block/);
  run('sync', '--all');
  const settled = read(target);
  assert.match(settled, /user notes/);
  assert.doesNotMatch(settled, /private/);
  assert.match(settled, /- `new`/);
  const backups = () => fs.readdirSync(p('.codex')).filter(n => n.includes('.asl-backup-'));
  const existing = backups();
  run('sync', '--all');
  assert.equal(read(target), settled);
  assert.deepEqual(backups(), existing);
});

test('invalid source data fails closed and the watcher records both safe reasons', (t) => {
  const { run, readJson, target, clis, instructions, p } = setup(t);
  run('sync', '--all');
  const before = read(target);
  for (const invalid of ['{"private":"private-value",', '[]', '{"ignore":null}', '{"describe":{"example":5}}']) {
    fs.writeFileSync(clis, invalid);
    assert.throws(() => run('cli', 'sync'), (e) => e.status === 1 && !e.stderr.includes('private-value'));
    assert.equal(read(target), before);
  }
  fs.writeFileSync(instructions, Buffer.from([0xff, 0x00]));
  assert.throws(() => run('sync', '--all', '--watcher'), (e) => e.status === 1);
  const { failures } = readJson(p('.config', 'agentgear', 'watcher-status.json'));
  assert.deepEqual(failures.map(x => x.stage), ['cli', 'instructions']);
  assert.match(failures[0].reason, /clis\.json/);
  assert.match(failures[1].reason, /AGENTS\.md/);
  assert.doesNotMatch(JSON.stringify(failures), /private-value/);
  assert.equal(read(target), before);
});

test('broken sources, parent links and bin directories cannot prune managed blocks', (t) => {
  const { run, p, target, bin, clis, instructions } = setup(t);
  run('sync', '--all');
  const before = read(target);
  fs.renameSync(bin, p('bin-kept'));
  fs.symlinkSync(p('missing-bin'), bin);
  assert.throws(() => run('cli', 'sync'), (e) => e.status === 1);
  fs.unlinkSync(bin); fs.renameSync(p('bin-kept'), bin);
  for (const [pillar, source] of [['cli', clis], ['instructions', instructions]]) {
    fs.unlinkSync(source);
    fs.symlinkSync(p('missing'), source);
    assert.throws(() => run(pillar, 'sync'), (e) => e.status === 1);
    assert.equal(read(target), before);
    fs.unlinkSync(source);
    fs.mkdirSync(source);
    assert.throws(() => run(pillar, 'sync'), (e) => e.status === 1);
    assert.equal(read(target), before);
  }
  fs.renameSync(p('.agents'), p('sources'));
  fs.symlinkSync(p('missing-dir'), p('.agents'));
  assert.throws(() => run('instructions', 'sync'), (e) => e.status === 1);
  assert.equal(read(target), before);
});
