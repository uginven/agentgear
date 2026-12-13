import fs from 'node:fs';
import path from 'node:path';

import { realpathSafe } from './core.js';

function isInside(root, file) {
  const relative = path.relative(root, file);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

// Resolve one component at a time. A linked directory may belong to another
// skill or to a project outside the store. Never inspect its contents.
function localFile(root, relative) {
  let file = root;
  for (const part of relative.split('/').filter((part) => part && part !== '.')) {
    const resolved = realpathSafe(path.join(file, part));
    if (!resolved) return { missing: true };
    if (!isInside(root, resolved)) return { external: true };
    file = resolved;
  }
  return { file };
}

function attachments(markdown) {
  const paths = new Set();
  function add(raw) {
    let file;
    try {
      file = decodeURIComponent(raw.split(/[?#]/)[0]);
    } catch {
      return;
    }
    if (!file || /^(?:[a-z][a-z\d+.-]*:|[~/])/i.test(file) ||
        /[\\<>*`{}$\x00-\x1f]/.test(file) || file.split('/').includes('..')) return;
    paths.add(file.replace(/^\.\//, ''));
  }

  let fence;
  let fenceLength;
  for (const line of markdown.replace(/<!--[\s\S]*?(?:-->|$)/g, '').split(/\r?\n/)) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (marker) {
      if (!fence) {
        fence = marker[1][0];
        fenceLength = marker[1].length;
      } else if (marker[1][0] === fence && marker[1].length >= fenceLength && !marker[2].trim()) {
        fence = undefined;
      }
      continue;
    }
    if (fence || /^(?: {4}|\t|\s*>)/.test(line)) continue;

    // Inline examples often demonstrate Markdown syntax. Only their surrounding
    // prose can contain a real link. Also accept reference-style destinations.
    const prose = line.replace(/`+([^`]*?)`+/g, '');
    for (const m of prose.matchAll(/\]\(\s*(?:<([^>]+)>|((?:[^\s()]|\([^()\s]*\))+))(?:\s+["'][^"']*["'])?\s*\)/g)) add(m[1] ?? m[2]);
    const definition = /^ {0,3}\[[^\]]+\]:\s*(?:<([^>]+)>|(\S+))/.exec(prose);
    if (definition) add(definition[1] ?? definition[2]);

    // In file lists or direct instructions, concrete, code-formatted paths
    // to bundled resources also identify required files. Free-form mentions
    // can be optional overrides, examples, or links into another skill.
    const fileRef = /^\s*(?:(?:[-*+] |\d+[.)] |\|\s*)\s*)?(?:(?:read|load|run|open|see|use)\s+)?`((?:\.\/)?(?:scripts|references?|assets|templates)\/[\w./-]+\.[\w-]+)`/i.exec(line);
    if (fileRef && !/\b(?:optional|if present|if available|if it exists|example|in `[^\x60]+`)\b/i.test(line)) add(fileRef[1]);
  }
  return paths;
}

export function skillIssues(source, names, t) {
  const issues = [];
  const store = realpathSafe(source);
  if (!store) return issues;
  for (const name of names) {
    if (path.basename(name) !== name || name === '.' || name === '..') continue;
    const root = realpathSafe(path.join(store, name));
    if (!root || !isInside(store, root)) continue;
    const entry = localFile(root, 'SKILL.md');
    let markdown;
    try {
      if (entry.file && fs.statSync(entry.file).isFile()) markdown = fs.readFileSync(entry.file, 'utf8');
    } catch { /* reported below */ }
    if (markdown === undefined) {
      issues.push(t('dSkillEntry', { name }));
      continue;
    }
    for (const file of attachments(markdown)) {
      if (localFile(root, file).missing) issues.push(t('dSkillAttachment', { name, file }));
    }
  }
  return issues;
}
