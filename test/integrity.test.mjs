import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { skillIssues } from '../src/integrity.js';
import { makeT } from '../src/i18n.js';
import { makeHome } from './helpers.mjs';

test('skill integrity reports a missing entry and concrete missing local attachments', () => {
  const { p } = makeHome();
  for (const dir of ['empty', 'docs']) fs.mkdirSync(p('skills', dir), { recursive: true });
  fs.writeFileSync(p('skills', 'docs', 'SKILL.md'), [
    '[API](references/missing.md#usage)', '[API again](./references/missing.md)',
    'Run `scripts/render.py`.', '[demo]: <assets/Missing File.png> "Preview"', ''
  ].join('\n'));
  const issues = skillIssues(p('skills'), ['docs', 'empty'], makeT('en'));
  assert.equal(issues.length, 4);
  for (const ref of ['references/missing.md', 'scripts/render.py', 'assets/Missing File.png', 'SKILL.md']) {
    assert.ok(issues.some((issue) => issue.includes(ref)), ref);
  }
});

test('skill integrity accepts bundled resources and ignores examples, templates and external paths', () => {
  const { p } = makeHome();
  fs.mkdirSync(p('skills', 'docs', 'assets'), { recursive: true });
  fs.mkdirSync(p('outside'));
  fs.symlinkSync(p('outside'), p('skills', 'docs', 'elsewhere'), 'dir');
  fs.writeFileSync(p('skills', 'docs', 'assets', 'an image.png'), '');
  fs.writeFileSync(p('skills', 'docs', 'SKILL.md'), [
    '![image](./assets/an%20image.png "Preview")', '[remote](https://example.invalid/a)',
    '[optional](../another)', '[external](elsewhere/a)', '[home](~/out)', '[anchor](#local)',
    '`[literal](unshipped.md)`', '<!-- [comment](unshipped.md) -->',
    '~~~md', '[example](unshipped.md)', '~~~', '    [code](unshipped.md)',
    'Use `references/optional.md` if present.', '> Read `scripts/example.sh`.',
    '[placeholder](assets/{name}.png)', '[encoded outside](%2e%2e/private)', '',
  ].join('\n'));
  assert.deepEqual(skillIssues(p('skills'), ['docs'], makeT('en')), []);
});

test('a SKILL.md link outside its skill cannot make doctor read an unrelated file', () => {
  const { p } = makeHome();
  fs.mkdirSync(p('skills', 'docs'), { recursive: true });
  fs.writeFileSync(p('external.md'), '[should not be inspected](missing-resource.md)');
  fs.symlinkSync(p('external.md'), p('skills', 'docs', 'SKILL.md'));
  const issues = skillIssues(p('skills'), ['docs'], makeT('en'));
  assert.equal(issues.length, 1);
  assert.match(issues[0], /SKILL\.md/);
  assert.doesNotMatch(issues[0], /missing-resource/);
});

test('doctor reports an incomplete installed skill and clears the warning when restored', () => {
  const { p, run, writeJson } = makeHome();
  const source = p('.agents', 'skills');
  const root = p('.agents', 'skills', 'demo');
  fs.mkdirSync(root, { recursive: true });
  writeJson(p('.config', 'agentgear', 'config.json'), { source });
  fs.writeFileSync(p('.agents', 'skills', 'demo', 'SKILL.md'), 'See [guide](references/guide.md).\n');
  assert.throws(() => run('doctor'), (error) =>
    error.status === 1 && error.stdout.includes('references/guide.md'));
  fs.mkdirSync(p('.agents', 'skills', 'demo', 'references'));
  fs.writeFileSync(p('.agents', 'skills', 'demo', 'references', 'guide.md'), '# Guide\n');
  assert.match(run('doctor'), /All good/);
});
