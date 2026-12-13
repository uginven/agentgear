import fs from 'node:fs';
import path from 'node:path';
import { planManagedBlock, tildify } from './core.js';

// A missing source can mean "remove the shared block". An unreadable file
// or a broken link (including one in its parent path) cannot mean that.
export function optionalStat(file) {
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  if (stat) return stat;
  for (let parent = file; ; parent = path.dirname(parent)) {
    if (fs.lstatSync(parent, { throwIfNoEntry: false })) {
      if (parent === file || !fs.statSync(parent).isDirectory()) throw new Error('unavailable path');
      break;
    }
    if (parent === path.dirname(parent)) break;
  }
  return null;
}

export function readTextSource(file, preserveBom = false) {
  const stat = optionalStat(file);
  if (!stat) return null;
  if (!stat.isFile()) throw new Error('expected a file');
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: preserveBom }).decode(fs.readFileSync(file));
  if (text.includes('\0')) throw new Error('expected text');
  return text;
}

// Parser errors can quote the invalid input, including private instructions.
export function sourceFailure(options, t, file, key) {
  const reason = t(key, { path: tildify(file) });
  console.error(reason);
  options.onFailure?.(reason);
  process.exitCode = 1;
}

export function planTextBlock(file, block, markers) {
  const previous = readTextSource(file, true) ?? '';
  return { ...planManagedBlock(file, block, markers, previous), previous };
}
