import fs from 'node:fs';
import path from 'node:path';

import { statements, splitKey, unescapeTomlBasic } from './codex-toml.js';
import { MCP_AGENTS, MCP_SOURCE } from './registry.js';
import { resolveLang, makeT } from './i18n.js';
import {
  c,
  tildify,
  expandTilde,
  existsResolved,
  realpathSafe,
  ensureDir,
  loadConfig,
  saveConfig,
  backupFile,
} from './core.js';

/**
 * MCP cross-agent sync.
 *
 * Skills are folders → symlink. MCP servers are config ENTRIES in each agent's
 * own file, in different formats (Codex = TOML, others = JSON). So we keep ONE
 * neutral source (~/.agents/mcp.json, shape: { mcpServers: { name: {...} } }) and
 * write each agent's format in place, touching only the servers we manage and
 * never overwriting an agent-owned / user-added entry.
 */

const BEGIN = '# >>> agentgear (managed) — do not edit inside this block >>>';
const END = '# <<< agentgear (managed) <<<';
// pre-rename markers (the tool used to be called agent-skills-link) — still
// stripped on every sync so existing blocks migrate to the new markers
const LEGACY_BEGIN = '# >>> agent-skills-link (managed) — do not edit inside this block >>>';
const LEGACY_END = '# <<< agent-skills-link (managed) <<<';

/* ── small helpers ─────────────────────────────────────────────────────── */

const backup = (file) => backupFile(file); // timestamped backup, keeps last 3

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

const record = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const nonempty = (value) => typeof value === 'string' && !!value.trim();

// Validate both layers before merging. A local definition may supply only
// headers or env, so require a transport only after applying both layers.
function validLayer(def) {
  return record(def) &&
    ['command', 'url', 'serverUrl'].every(key => !Object.hasOwn(def, key) || nonempty(def[key])) &&
    ['env', 'headers', 'http_headers'].every(key => !Object.hasOwn(def, key) || record(def[key])) &&
    (!Object.hasOwn(def, 'args') || Array.isArray(def.args) && def.args.every(arg => typeof arg === 'string'));
}

function validServer(def) {
  return validLayer(def) && Boolean(def.command) !== Boolean(def.url || def.serverUrl);
}

/** Read one source file → { missing } | { invalid, file } | { servers }. */
function readServerMapChecked(file) {
  try {
    if (!fs.lstatSync(file, { throwIfNoEntry: false })) return { missing: true };
    if (!fs.statSync(file).isFile()) return { invalid: true, file };
  } catch {
    return { invalid: true, file };
  }
  const raw = readJson(file);
  const servers = record(raw) && Object.hasOwn(raw, 'mcpServers') ? raw.mcpServers : raw;
  if (!record(servers) || Object.entries(servers).some(([name, def]) => !nonempty(name) || !validLayer(def)))
    return { invalid: true, file };
  return { servers };
}

/** `~/.agents/mcp.json` → `~/.agents/mcp.local.json` */
export function localSourcePath(srcPath) {
  const base = path.basename(srcPath);
  const stem = base.endsWith('.json') ? base.slice(0, -'.json'.length) : base;
  return path.join(path.dirname(srcPath), `${stem}.local.json`);
}

/**
 * Load the neutral source, overlaying the machine-local file when present.
 * Returns { missing: true }, { invalid: true, file }, or { servers }.
 *
 * `mcp.json` is meant to be shareable — committed to a repo, synced between
 * your machines. `mcp.local.json` holds what must never leave this machine:
 * API keys, absolute paths, a server only this box can reach. Local entries
 * win, and `env` is merged key-by-key, so the shared file can define a server
 * while the local file supplies nothing but its secret.
 */
function loadSourceChecked(srcPath) {
  const shared = readServerMapChecked(srcPath);
  if (shared.invalid) return shared;
  const local = readServerMapChecked(localSourcePath(srcPath));
  if (local.invalid) return local;
  if (shared.missing && local.missing) return { missing: true };
  const out = Object.create(null);
  const common = shared.servers || {};
  const overrides = local.servers || {};
  for (const name of new Set([...Object.keys(common), ...Object.keys(overrides)])) {
    const base = Object.hasOwn(common, name) ? common[name] : {};
    const overlay = Object.hasOwn(overrides, name) ? overrides[name] : {};
    const merged = { ...base, ...overlay };
    if (base.env || overlay.env) merged.env = { ...base.env, ...overlay.env };
    // Aliases in the local layer override the shared value regardless of dialect.
    if (overlay.serverUrl && !overlay.url) delete merged.url;
    if (merged.url && merged.serverUrl) delete merged.serverUrl;
    if (merged.url || merged.serverUrl) {
      if (merged.headers || merged.http_headers) {
        merged.headers = { ...base.http_headers, ...base.headers, ...overlay.http_headers, ...overlay.headers };
        delete merged.http_headers;
      }
    } else {
      for (const key of ['headers', 'http_headers']) {
        if (base[key] || overlay[key]) merged[key] = { ...base[key], ...overlay[key] };
      }
    }
    if (!validServer(merged)) return { invalid: true, file: Object.hasOwn(overrides, name) ? localSourcePath(srcPath) : srcPath };
    out[name] = normalizeHttpDef(merged);
  }
  return { servers: out };
}

/**
 * Bring HTTP server definitions from different agent dialects into the neutral
 * `{ type: 'http', url, headers? }` shape that Claude Code and Antigravity read:
 * - Antigravity's `agy mcp add` writes legacy `serverUrl` (plus `disabled: false`).
 * - Codex's `config.toml` omits `type = "http"` and names headers `http_headers`.
 * Stdio servers (`command` present) are returned untouched.
 */
function normalizeHttpDef(def) {
  if (!def || typeof def !== 'object' || Array.isArray(def) || def.command) return def;
  const url = typeof def.url === 'string' ? def.url : typeof def.serverUrl === 'string' ? def.serverUrl : null;
  if (!url) return def;
  const out = { ...def };
  if (!out.url && out.serverUrl) {
    out.url = out.serverUrl;
    delete out.serverUrl;
    if (out.disabled === false) delete out.disabled;
  }
  if (!out.type) out.type = 'http';
  if (out.http_headers && typeof out.http_headers === 'object') {
    out.headers = { ...out.http_headers, ...(out.headers && typeof out.headers === 'object' ? out.headers : {}) };
    delete out.http_headers;
  }
  return out;
}

function detect() {
  return MCP_AGENTS.map((a) => {
    // an unconfirmed path is only used where its file or that file's own
    // folder already exists — `base` alone is not enough evidence
    const installed = a.unconfirmed
      ? existsResolved(a.file) || existsResolved(path.dirname(a.file))
      : existsResolved(a.base) || existsResolved(a.file);
    return { ...a, installed };
  });
}

/* ── TOML emit (Codex) ─────────────────────────────────────────────────── */

const tomlStr = (s) =>
  '"' +
  String(s)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    // TOML basic strings cannot contain literal control chars (a raw newline
    // would truncate the string and corrupt the file)
    .replace(/[\x00-\x1f\x7f]/g, (ch) => {
      const short = { '\b': '\\b', '\t': '\\t', '\n': '\\n', '\f': '\\f', '\r': '\\r' }[ch];
      return short || '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0');
    }) +
  '"';
const tomlKey = (k) => (/^[A-Za-z0-9_-]+$/.test(k) ? k : tomlStr(k));
function tomlVal(v) {
  if (Array.isArray(v)) return '[' + v.filter((x) => x !== undefined && x !== null).map(tomlVal).join(', ') + ']';
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (v && typeof v === 'object') {
    // nested object (e.g. an http server's `headers`) → TOML inline table
    const inner = Object.entries(v)
      .filter(([, x]) => x !== undefined && x !== null)
      .map(([k, x]) => `${tomlKey(k)} = ${tomlVal(x)}`)
      .join(', ');
    return `{ ${inner} }`;
  }
  return tomlStr(v);
}

function serverToToml(name, def) {
  const lines = [`[mcp_servers.${tomlKey(name)}]`];
  const isHttp = !def.command && typeof def.url === 'string';
  for (const [k, v] of Object.entries(def)) {
    if (k === 'env' || v === undefined || v === null) continue;
    // Codex infers streamable HTTP from `url` (and drops `type = "http"` when
    // ChatGPT.app re-saves config.toml), and reads `http_headers`, not `headers`.
    if (isHttp && k === 'type' && v === 'http') continue;
    if (isHttp && k === 'headers' && typeof v === 'object') {
      lines.push(`http_headers = ${tomlVal(v)}`);
      continue;
    }
    lines.push(`${tomlKey(k)} = ${tomlVal(v)}`);
  }
  const env = def.env;
  if (env && typeof env === 'object') {
    const entries = Object.entries(env).filter(([, v]) => v !== undefined && v !== null);
    if (entries.length) {
      lines.push(`[mcp_servers.${tomlKey(name)}.env]`);
      for (const [k, v] of entries) lines.push(`${tomlKey(k)} = ${tomlVal(v)}`);
    }
  }
  return lines.join('\n');
}

const tableServer = (table) => table?.[0] === 'mcp_servers' ? table[1] ?? null : null;

/**
 * Remove our managed block(s), but hand back every table inside them that is
 * NOT ours so the caller can keep it.
 *
 * Why not just delete the block: the ChatGPT/Codex desktop app appends the
 * tables it creates (node_repl, cua_repl, …) at the end of config.toml, and its
 * TOML writer keeps a trailing comment last. While our block is the file's
 * tail, our END marker therefore stays below those new tables — they land
 * INSIDE our block. Deleting the block wholesale removed the app's own servers
 * on every sync; the app re-added them, and the loop rewrote the file (and
 * burned the backup ring) forever.
 */
function extractBlock(content, isOurs) {
  const rest = [], foreign = [];
  const removed = new Set();
  let end, chunk, hadBlock = false;
  for (const { raw, text, table } of statements(content)) {
    const marker = !text && raw.trim();
    if (!end && (marker === BEGIN || marker === LEGACY_BEGIN)) {
      hadBlock = true;
      end = marker === BEGIN ? END : LEGACY_END;
    } else if (!end) rest.push(raw);
    else if (marker === end) {
      end = chunk = undefined;
    } else if (table) {
      const name = tableServer(table);
      if (name !== null && isOurs(name)) {
        removed.add(name);
        chunk = undefined;
      } else {
        chunk = [raw];
        foreign.push(chunk);
      }
    } else if (chunk) chunk.push(raw);
  }
  if (end) throw new Error('Incomplete managed TOML block');
  return { content: rest.join('\n'), foreign: foreign.map(lines => lines.join('\n').trimEnd()), removed, hadBlock };
}

function tomlServerNames(content) {
  return new Set(Object.keys(codexMcp(content).servers));
}

function tomlPluginNames(content) {
  const set = new Set();
  for (const { table } of statements(content)) {
    if (table?.[0] !== 'plugins' || !table[1]?.includes('@')) continue;
    set.add(table[1].split('@')[0]);
  }
  return set;
}

/* ── minimal TOML read (only mcp_servers tables, for import) ────────────── */

function splitTomlArray(s) {
  const out = [];
  let cur = '';
  let dq = false;
  let sq = false;
  let esc = false;
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (dq) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') dq = false;
      cur += ch;
      continue;
    }
    if (sq) {
      if (ch === "'") sq = false;
      cur += ch;
      continue;
    }
    if (ch === '"') dq = true;
    else if (ch === "'") sq = true;
    else if (ch === '[' || ch === '{') depth++;
    else if (ch === ']' || ch === '}') depth = Math.max(0, depth - 1);
    if (ch === ',' && depth === 0) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

function parseTomlScalar(raw) {
  raw = raw.trim();
  if (raw.startsWith('[') && raw.endsWith(']')) {
    const inner = raw.slice(1, -1).trim();
    return inner ? splitTomlArray(inner).map(parseTomlScalar) : [];
  }
  if (raw.startsWith('{') && raw.endsWith('}')) {
    // inline table (e.g. an http server's `headers = { Authorization = "..." }`)
    const obj = Object.create(null);
    const inner = raw.slice(1, -1).trim();
    if (!inner) return obj;
    for (const part of splitTomlArray(inner)) {
      const { keys, value } = splitKey(part);
      if (keys.length && value !== undefined) assignField(obj, keys, parseTomlScalar(value));
    }
    return obj;
  }
  if (raw.startsWith("'") && raw.endsWith("'") && raw.length >= 2) return raw.slice(1, -1);
  if (raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2) return unescapeTomlBasic(raw.slice(1, -1));
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(raw)) return Number(raw);
  return raw.replace(/^["']|["']$/g, '');
}

function assignField(obj, path, value) {
  for (const key of path.slice(0, -1)) {
    if (!Object.hasOwn(obj, key)) obj[key] = Object.create(null);
    obj = obj[key];
  }
  obj[path.at(-1)] = value;
}

// Only entire server tables can be safely moved or removed. Dotted keys
// and inline values stay user-owned, even if identical to a shared server.
function codexMcp(content) {
  const servers = Object.create(null);
  const inline = new Set();
  let sealed = false;
  let section = [];
  for (const { text, table } of statements(content)) {
    if (table) {
      section = table;
      const name = tableServer(table);
      if (name !== null) servers[name] ??= Object.create(null);
      continue;
    }
    if (!text || (section.length && section[0] !== 'mcp_servers')) continue;
    const { keys, value } = splitKey(text);
    if (value === undefined) continue;
    const full = [...section, ...keys];
    if (full[0] !== 'mcp_servers') continue;
    const parsed = parseTomlScalar(value);
    if (full.length === 1) {
      sealed = true; // TOML forbids extending an inline table later.
      for (const name of Object.keys(parsed)) inline.add(name);
      Object.assign(servers, parsed);
    } else {
      if (section.length < 2) inline.add(full[1]);
      assignField(servers, full.slice(1), parsed);
    }
  }
  for (const [name, s] of Object.entries(servers)) servers[name] = normalizeHttpDef(s);
  return { servers, inline, sealed };
}

/**
 * Servers this agent must not receive: covered by its own official plugin
 * (officialPlugins / auto-detected from the agent's own `[plugins.*]` tables) or
 * unusable here, e.g. a remote that can't auth (skipServers). Shared by sync and
 * status so intentional exclusions are never reported as problems.
 */
function excludedFor(a) {
  const ownPlugins =
    a.format === 'toml' && existsResolved(a.file)
      ? [...tomlPluginNames(fs.readFileSync(a.file, 'utf8'))]
      : [];
  return new Set([...(a.officialPlugins || []), ...(a.skipServers || []), ...ownPlugins]);
}

/** Pad width that fits the longest agent name (CLAUDE_CONFIG_DIR names are long). */
const padFor = (agents) => Math.max(22, ...agents.map((a) => a.name.length + 1));

/** Server names currently registered in an agent's file (any source). */
function currentServers(a) {
  if (!existsResolved(a.file)) return new Set();
  if (a.format === 'toml') return tomlServerNames(fs.readFileSync(a.file, 'utf8'));
  const o = readJson(a.file) || {};
  return new Set(Object.keys(o.mcpServers || {}));
}

/** Read an agent's server defs (for import). */
function readServers(a) {
  if (!existsResolved(a.file)) return {};
  if (a.format === 'toml') return codexMcp(fs.readFileSync(a.file, 'utf8')).servers;
  const o = readJson(a.file) || {};
  const raw = o.mcpServers && typeof o.mcpServers === 'object' ? o.mcpServers : {};
  const out = Object.create(null);
  for (const [name, def] of Object.entries(raw)) out[name] = normalizeHttpDef(def);
  return out;
}

/* ── plans (compute next content, no writes) ───────────────────────────── */

/** Deterministic value copy for equality checks (sorts object keys, drops null/undefined). */
function canonical(v) {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === 'object') {
    const out = Object.create(null);
    for (const k of Object.keys(v).sort()) {
      if (v[k] === undefined || v[k] === null) continue;
      out[k] = canonical(v[k]);
    }
    return out;
  }
  return v;
}

const sameDef = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

/**
 * Remove `[mcp_servers.<name>]` tables (and their subtables like `.env`) whose
 * server name is in `names`, leaving every other line and table untouched.
 */
function stripTomlServers(content, names) {
  if (!names.size) return content;
  const sections = [];
  let cur = { server: null, lines: [] };
  for (const { raw: line, table } of statements(content)) {
    if (table) {
      sections.push(cur);
      cur = { server: tableServer(table), lines: [line] };
    } else {
      cur.lines.push(line);
    }
  }
  sections.push(cur);
  const outLines = [];
  for (const sec of sections) {
    if (sec.server !== null && names.has(sec.server)) continue;
    let lines = sec.lines;
    if (outLines.length && outLines[outLines.length - 1] === '' && lines[0] === '') {
      lines = lines.slice(1);
    }
    outLines.push(...lines);
  }
  if (
    sections[0].lines.every((l) => l === '') &&
    sections[1] &&
    sections[1].server !== null &&
    names.has(sections[1].server)
  ) {
    while (outLines.length && outLines[0] === '') outLines.shift();
  }
  return outLines.join('\n').replace(/\s+$/, '');
}

/**
 * `prevManaged` = server names this tool wrote into this file last time.
 * Older records lacking a file path can only identify tables inside our
 * markers. Everything else found inside the
 * block belongs to the agent or the user and is moved out, untouched.
 *
 * The ChatGPT/Codex desktop app also re-serializes config.toml without comments,
 * which strips our block markers and moves our tables into the main body. Like
 * planJson, we still recognize tables outside the block when they are in
 * `prevManaged` or identical to the source: unchanged ones stay in place (no
 * churn) while updates and removals follow the source. User-owned entries with
 * a different definition are never touched.
 */
function planToml(file, servers, protect, exclude, prevManaged, blockNames) {
  const content = existsResolved(file) ? fs.readFileSync(file, 'utf8') : '';
  const protectSet = new Set(protect || []);
  const excludeSet = new Set(exclude || []);
  const prevSet = new Set(Array.isArray(prevManaged) ? prevManaged : []);
  const ours = new Set(prevManaged ?? blockNames);
  const isOurs = (name) => ours.has(name) && !protectSet.has(name);
  const { content: rest, foreign, hadBlock, removed: removedInBlock } = extractBlock(content, isOurs);
  const kept = [rest.replace(/\s+$/, ''), ...foreign].filter(Boolean);
  let stripped = kept.join('\n\n');

  const { servers: outsideDefs, inline, sealed } = codexMcp(stripped);
  const toStripOutside = new Set();
  const inPlaceManaged = new Set();
  const pruned = [];

  for (const name of Object.keys(outsideDefs)) {
    if (protectSet.has(name) || inline.has(name)) continue;
    // An older writer could duplicate a quoted user table inside our block.
    // Only the marked copy was ever ours, even if bookkeeping lists its name.
    if (removedInBlock.has(name)) continue;
    const wasManaged = prevSet.has(name);
    const wanted = name in servers && !excludeSet.has(name);
    if (wasManaged && !wanted) {
      toStripOutside.add(name);
      pruned.push(name);
    } else if (wanted) {
      const defMatches = name in outsideDefs && sameDef(outsideDefs[name], servers[name]);
      if (defMatches) {
        inPlaceManaged.add(name);
      } else if (wasManaged) {
        toStripOutside.add(name);
      }
    }
  }
  if (toStripOutside.size) stripped = stripTomlServers(stripped, toStripOutside);

  for (const name of removedInBlock) {
    if (!(name in servers) || excludeSet.has(name)) {
      if (!pruned.includes(name)) pruned.push(name);
    }
  }

  const existing = new Set(Object.keys(outsideDefs).filter(name => !toStripOutside.has(name)));
  // `exclude` = servers this agent already covers via an official plugin → never sync a
  // duplicate. Folding them into `skip` means they are not re-emitted; since the managed
  // block (and any previously managed outside table) was stripped first, any previously-
  // synced copy is dropped on the next write.
  const skip = new Set([...protectSet, ...excludeSet, ...existing]);
  const written = [];
  const skipped = [];
  const parts = [];
  for (const [name, def] of Object.entries(servers)) {
    if (inPlaceManaged.has(name)) continue;
    if (skip.has(name)) {
      skipped.push(name);
      continue;
    }
    parts.push(serverToToml(name, def));
    written.push(name);
  }
  let next;
  if (parts.length && sealed) return { unreadable: 'mInlineMap' };
  if (parts.length) {
    const block = `${BEGIN}\n${parts.join('\n\n')}\n${END}\n`;
    next = (stripped ? stripped + '\n\n' : '') + block;
  } else if (hadBlock || toStripOutside.size) {
    next = stripped ? stripped + '\n' : ''; // had a managed block or pruned outside table → write cleaned file
  } else {
    next = content; // nothing to manage and never did → leave the file untouched
  }
  const changed = next !== content;
  const managed = [...new Set([...inPlaceManaged, ...written])].sort();
  // report "written" only when the file actually changes, like the JSON agents —
  // otherwise every no-op sync claimed "+N written" and real churn was invisible
  return {
    next,
    written: changed ? written : [],
    skipped,
    pruned: changed ? pruned : [],
    managed,
    changed,
  };
}

/**
 * `prevManaged` is the list of server names THIS tool previously wrote into THIS
 * agent's file (tracked per agent). Only those may ever be updated or pruned; a
 * same-named entry the user added themselves is never overwritten or removed.
 * Exception: an unmanaged entry that is byte-identical to the source def is
 * *adopted* as managed — writing it changes nothing, and it lets entries the
 * source was originally imported from be managed (updated/pruned) from then on.
 */
function planJson(file, servers, prevManaged, protect, exclude) {
  const exists = existsResolved(file);
  const obj = exists ? readJson(file) : {};
  // An existing file that fails to parse (partial write, corruption) must NOT be
  // treated as empty: writing the plan would replace the whole file with just our
  // servers — and for Claude that file is ~/.claude.json, which holds far more
  // than MCP config. Refuse instead; the caller skips this agent.
  if (exists && (!obj || typeof obj !== 'object' || Array.isArray(obj))) {
    return { unreadable: 'mUnreadable' };
  }
  if (obj.mcpServers !== undefined && (!obj.mcpServers || typeof obj.mcpServers !== 'object' || Array.isArray(obj.mcpServers))) {
    return { unreadable: 'mInvalidServerMap' };
  }
  const ms = obj.mcpServers = Object.assign(Object.create(null), obj.mcpServers);
  const written = [];
  const skipped = [];
  const pruned = [];
  const managed = new Set(prevManaged);
  const excludeSet = new Set(exclude || []);
  const sourceNames = new Set(Object.keys(servers));
  // Prune a previously-synced server when it leaves the source OR becomes excluded
  // (e.g. we discovered this agent has an official plugin for it).
  for (const name of [...managed]) {
    if (!sourceNames.has(name) || excludeSet.has(name)) {
      managed.delete(name);
      if (name in ms) {
        delete ms[name];
        pruned.push(name);
      }
    }
  }
  for (const [name, def] of Object.entries(servers)) {
    if ((protect || []).includes(name) || excludeSet.has(name)) {
      skipped.push(name);
      continue;
    }
    const same = name in ms && sameDef(ms[name], def);
    if (name in ms && !managed.has(name) && !same) {
      skipped.push(name); // user-owned entry with same name — never overwrite
      continue;
    }
    if (same) {
      managed.add(name); // unchanged (or adopted — identical to source)
      continue;
    }
    ms[name] = def;
    written.push(name);
    managed.add(name);
  }
  const changed = written.length > 0 || pruned.length > 0;
  return {
    next: JSON.stringify(obj, null, 2) + '\n',
    written,
    skipped,
    pruned,
    changed,
    managed: [...managed].sort(),
  };
}

/* ── commands ──────────────────────────────────────────────────────────── */

function sourcePath(options) {
  return options.source ? expandTilde(options.source) : MCP_SOURCE;
}

// A changed TOML block includes unchanged servers too. Compare definitions
// before printing a preview, and only ever print names, never their values.
function printMcpDiff(agent, plan, servers, t) {
  if (!plan.changed) return;
  const before = agent.format === 'toml' ? readServers(agent) : readJson(agent.file)?.mcpServers ?? {};
  let changes = 0;
  for (const name of plan.written) {
    const present = Object.hasOwn(before, name);
    if (present && sameDef(before[name], servers[name])) continue;
    console.log(`    ${present ? '~' : '+'} ${name}`);
    changes++;
  }
  for (const name of plan.pruned) console.log(`    - ${name}`);
  if (!changes && !plan.pruned.length) console.log(`    ~ ${t('mLayoutOnly')}`);
}

export async function mcpSync(options) {
  const t = makeT(resolveLang(options));
  const srcPath = sourcePath(options);
  const loaded = loadSourceChecked(srcPath);
  if (loaded.invalid) {
    const reason = t('mInvalidSource', { path: tildify(loaded.file) });
    options.onFailure?.(reason);
    console.log(c.yellow(`\n  ${reason}\n`));
    process.exitCode = 1;
    return;
  }
  if (loaded.missing) {
    console.log(c.yellow(`\n  ${t('mNoSource', { path: tildify(srcPath) })}\n`));
    process.exitCode = 1;
    return;
  }
  const servers = loaded.servers;
  const names = Object.keys(servers);
  const cfg = loadConfig() || {};
  // Keep the old per-agent snapshot for compatibility. Ownership belongs
  // to a particular config file, even if the agent ID stays the same.
  const managedByAgent =
    cfg.mcpManagedByAgent && typeof cfg.mcpManagedByAgent === 'object' ? { ...cfg.mcpManagedByAgent } : {};
  const managedByFile = { ...cfg.mcpManagedByFile };
  const disabled = new Set(Array.isArray(cfg.mcpDisabledAgents) ? cfg.mcpDisabledAgents : []);
  const dry = !!options.dryRun;
  let failed = false;

  console.log(c.bold(`\n${t('mSyncTitle')}\n`));
  console.log(`  ${t('sourceLabel')}: ${c.cyan(tildify(srcPath))} ${c.dim(t('mServersCount', { n: names.length }))}`);
  if (dry) console.log(c.yellow(`  ${t('mDryRun')}`));
  console.log('');

  const agents = detect();
  const pad = padFor(agents);
  for (const a of agents) {
    if (!a.installed) {
      console.log(`  ${c.dim('○')} ${a.name.padEnd(pad)} ${c.dim(t('notInstalled'))}`);
      continue;
    }
    // Auto-detecting the agent's own plugins prevents a name collision (e.g. a synced
    // `notion` clashing with Codex's official `notion` plugin, which left an OAuth-less
    // duplicate timing out).
    const exclude = [...excludedFor(a)];
    const agentServers = disabled.has(a.id) ? Object.create(null) : servers;
    const files = managedByFile[a.id];
    const file = realpathSafe(a.file);
    const tracked = file && files?.[file];
    // Old records cannot distinguish CODEX_HOME or CLAUDE_CONFIG_DIR profiles.
    // Trust those lists only inside marked TOML blocks. Elsewhere identical
    // definitions can still be safely adopted, and conflicts stay user-owned.
    const legacy = !files && Array.isArray(managedByAgent[a.id]) ? managedByAgent[a.id] : undefined;
    const fixed = a.id === 'claude-code' || a.id === 'antigravity';
    const prevManaged = Array.isArray(tracked) ? tracked : fixed ? legacy : undefined;
    const plan =
      a.format === 'toml'
        ? planToml(a.file, agentServers, a.protect, exclude, prevManaged, legacy ?? names)
        : planJson(a.file, agentServers, prevManaged ?? [], a.protect, exclude);

    if (plan.unreadable) {
      failed = true;
      const reason = t(plan.unreadable);
      options.onFailure?.(`${a.name}: ${reason}`);
      console.log(`  ${c.yellow('!')} ${a.name.padEnd(pad)} ${c.yellow(reason)}`);
      continue;
    }
    if (!dry && plan.changed) {
      if (existsResolved(a.file)) backup(a.file);
      ensureDir(path.dirname(a.file));
      fs.writeFileSync(a.file, plan.next);
    }
    if (!dry) {
      const target = file ?? realpathSafe(a.file); // the first sync may create the file
      if (target) managedByFile[a.id] = { ...files, [target]: plan.managed };
      managedByAgent[a.id] = plan.managed;
    }

    const isDisabled = disabled.has(a.id);
    const bits = [];
    if (isDisabled) bits.push(c.dim(t('mAgentDisabled')));
    if (dry && plan.changed) bits.push(t('mWouldChange'));
    if (!dry && plan.written.length) bits.push(c.green(t('mWrote', { n: plan.written.length })));
    if (!dry && plan.pruned.length) bits.push(c.red(t('mPruned', { n: plan.pruned.length })));
    if (plan.skipped.length && !isDisabled) bits.push(c.dim(t('mSkipped', { n: plan.skipped.length })));
    if (!plan.changed && !bits.length) bits.push(c.dim(t('wUpToDate')));
    console.log(`  ${isDisabled ? c.dim('⊘') : c.green('●')} ${a.name.padEnd(pad)} ${bits.join(', ')}`);
    if (dry) printMcpDiff(a, plan, agentServers, t);
    if (plan.skipped.length)
      console.log(`  ${' '.repeat(pad + 2)}${c.dim(t('mSkippedNames', { names: plan.skipped.join(', ') }))}`);
  }

  if (!dry) {
    delete cfg.mcpManaged; // legacy global list — superseded by mcpManagedByAgent
    saveConfig({ ...cfg, mcpManagedByAgent: managedByAgent, mcpManagedByFile: managedByFile, mcpUpdatedAt: new Date().toISOString() });
  }
  if (failed) {
    process.exitCode = 1;
    return;
  }
  console.log(`\n  ${c.green(dry ? t('mDryDone') : t('mSynced', { n: names.length }))}\n`);
}

export async function mcpStatus(options) {
  const t = makeT(resolveLang(options));
  const srcPath = sourcePath(options);
  const loaded = loadSourceChecked(srcPath);
  const servers = loaded.servers || {};
  const names = Object.keys(servers);

  console.log(c.bold(`\n${t('mStatusTitle')}\n`));
  console.log(`  ${t('sourceLabel')} : ${c.cyan(tildify(srcPath))} ${c.dim(t('mServersCount', { n: names.length }))}`);
  if (loaded.invalid) {
    console.log(c.yellow('  ' + t('mInvalidSource', { path: tildify(loaded.file) })));
    process.exitCode = 1;
  } else if (!existsResolved(srcPath) && loaded.missing) {
    console.log(c.yellow('  ' + t('mSrcMissing')));
  }
  console.log('');

  const cfg = loadConfig() || {};
  const disabled = new Set(Array.isArray(cfg.mcpDisabledAgents) ? cfg.mcpDisabledAgents : []);
  const agents = detect();
  const pad = padFor(agents);
  for (const a of agents) {
    if (!a.installed) {
      console.log(`  ${c.dim('○')} ${a.name.padEnd(pad)} ${c.dim(t('notInstalled'))}`);
      continue;
    }
    if (disabled.has(a.id)) {
      console.log(`  ${c.dim('⊘')} ${a.name.padEnd(pad)} ${c.dim(t('mAgentDisabled'))}`);
      continue;
    }
    const present = currentServers(a);
    // Intentional exclusions (official plugin / skipServers) are not "missing" —
    // counting them as such made status flag a permanent false problem.
    const excluded = excludedFor(a);
    const expected = names.filter((n) => !excluded.has(n));
    const have = expected.filter((n) => present.has(n)).length;
    const missing = expected.length - have;
    const nExcluded = names.length - expected.length;
    const parts = [c.green(t('mPresent', { n: have }))];
    if (missing > 0) parts.push(c.yellow(t('mMissing', { n: missing })));
    if (nExcluded > 0) parts.push(c.dim(t('mExcluded', { n: nExcluded })));
    console.log(`  ${c.green('●')} ${a.name.padEnd(pad)} ${parts.join(', ')}`);
  }
  console.log('');
}

export async function mcpImport(options) {
  const t = makeT(resolveLang(options));
  const srcPath = sourcePath(options);
  const dry = !!options.dryRun;
  // Merge INTO the source, never rebuild it from the agents: a server added to
  // the source but not synced yet is in no agent config, so replacing the file
  // with what the agents hold would silently delete it. The source wins every
  // clash; servers only the machine-local file defines count as known too, so
  // their secrets are not copied into the shareable file.
  const loaded = loadSourceChecked(srcPath);
  if (loaded.invalid) {
    console.log(c.yellow(`\n  ${t('mInvalidSource', { path: tildify(loaded.file) })}\n`));
    process.exitCode = 1;
    return;
  }
  const raw = existsResolved(srcPath) ? readJson(srcPath) : null;
  const sharedRes = readServerMapChecked(srcPath);
  const existing = sharedRes.servers || {};
  const known = loaded.servers || Object.create(null);
  const added = Object.create(null);
  const conflicts = [];
  let seen = 0;

  for (const a of detect()) {
    if (!a.installed) continue;
    const got = readServers(a);
    for (const [name, def] of Object.entries(got)) {
      if ((a.protect || []).includes(name)) continue;
      if (!validServer(def)) {
        console.log(c.yellow(t('mInvalidSource', { path: tildify(a.file) })));
        process.exitCode = 1;
        return;
      }
      seen++;
      const inSource = name in known;
      const have = inSource ? known[name] : added[name];
      if (have !== undefined) {
        if (!sameDef(have, def)) conflicts.push({ name, id: a.id, inSource });
        continue;
      }
      added[name] = def;
    }
  }

  const nAdded = Object.keys(added).length;
  const nKept = Object.keys(existing).length;
  console.log(c.bold(`\n${t('mImportTitle')}\n`));
  for (const name of Object.keys(added)) console.log(`  ${c.green('+')} ${name}`);
  for (const k of conflicts)
    console.log(`  ${c.yellow('!')} ${t(k.inSource ? 'mConflictSource' : 'mConflict', { name: k.name, id: k.id })}`);
  if (!seen) console.log(`  ${c.dim(t('mImportEmpty'))}`);
  else if (!nAdded) console.log(`  ${c.dim(t('mImportNothingNew'))}`);

  if (dry) {
    console.log(c.yellow(`\n  ${t('mDryRun')}\n`));
    return;
  }
  if (!nAdded) {
    console.log('');
    return; // nothing to add — leave the source (and its backups) alone
  }
  ensureDir(path.dirname(srcPath));
  if (existsResolved(srcPath)) backup(srcPath);
  const servers = { ...existing, ...added };
  // keep any other top-level keys the file has; a flat legacy map becomes { mcpServers }
  const doc = raw && raw.mcpServers && typeof raw.mcpServers === 'object' ? { ...raw, mcpServers: servers } : { mcpServers: servers };
  fs.writeFileSync(srcPath, JSON.stringify(doc, null, 2) + '\n');
  console.log(`\n  ${c.green(t('mImported', { n: nAdded, kept: nKept, path: tildify(srcPath) }))}\n`);
}

export async function mcpDisable(options, id, on) {
  const t = makeT(resolveLang(options));
  if (!id) {
    console.log(c.yellow(`\n  ${t('mDisableUsage')}\n`));
    return;
  }
  // Only validate on disable — a stale id must always be re-enable-able (e.g.
  // claude-code-configdir only registers while $CLAUDE_CONFIG_DIR is set).
  if (on && !MCP_AGENTS.some((a) => a.id === id)) {
    const ids = MCP_AGENTS.map((a) => a.id).join(', ');
    console.log(c.yellow(`\n  ${t('mUnknownAgent', { id, ids })}\n`));
    return;
  }
  if (options.dryRun) {
    console.log(`\n  ${c.yellow(t('mDryRun'))}\n  ${t(on ? 'mWouldDisable' : 'mWouldEnable', { id })}\n`);
    return;
  }
  const cfg = loadConfig() || {};
  let list = Array.isArray(cfg.mcpDisabledAgents) ? cfg.mcpDisabledAgents : [];
  if (on) {
    if (!list.includes(id)) list.push(id);
  } else {
    list = list.filter((x) => x !== id);
  }
  saveConfig({ ...cfg, mcpDisabledAgents: list });
  console.log(`\n  ${c.green(on ? t('mDisabled', { id }) : t('mEnabled', { id }))}`);
  console.log(c.dim(`  ${t('mDisableHint')}\n`));
}

/* ── doctor: liveness probe ────────────────────────────────────────────── */

/**
 * Probe an http(s) MCP server. ANY http response (including 401/405) proves the
 * server is alive — agents speak JSON-RPC over POST, so a plain GET is often
 * rejected, and that rejection is still a heartbeat. Only network-level
 * failures (DNS, refused, timeout) count as unreachable.
 */
async function probeHttp(url, timeoutMs = 5000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { method: 'GET', signal: ctl.signal, redirect: 'manual' });
    res.body?.cancel?.().catch(() => {});
    return { reachable: true, status: res.status };
  } catch (e) {
    // undici wraps the real error in `cause` (sometimes an AggregateError)
    const cause = e && e.cause;
    const code = (cause && cause.code) || cause?.errors?.[0]?.code;
    const err =
      e && e.name === 'AbortError' ? 'timeout' : code || (e && e.message) || 'error';
    return { reachable: false, error: err };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Doctor section: a correctly-synced config entry can still point at a dead
 * server (expired auth, moved URL) — the agents would only fail at use time.
 * Probes every http server in the source; stdio servers (local commands) are
 * noted but not spawned.
 */
export async function mcpDoctorSection({ ok, warn, note, t }) {
  const loaded = loadSourceChecked(MCP_SOURCE);
  if (loaded.invalid) {
    warn(t('mInvalidSource', { path: tildify(loaded.file) }));
    return;
  }
  if (loaded.missing) return;
  const entries = Object.entries(loaded.servers);
  const probes = await Promise.all(
    entries.map(([name, def]) => {
      const url = def && typeof def.url === 'string' ? def.url : null;
      return url ? probeHttp(url) : Promise.resolve(null);
    }),
  );
  entries.forEach(([name], i) => {
    const r = probes[i];
    if (r === null) note(t('dMcpStdio', { name }));
    else if (r.reachable) ok(t('dMcpReachable', { name, status: r.status }));
    else warn(t('dMcpUnreachable', { name, err: r.error }));
  });
}

export async function mcp(options, sub, arg) {
  const t = makeT(resolveLang(options));
  if (sub === 'sync') return mcpSync(options);
  if (sub === 'status') return mcpStatus(options);
  if (sub === 'import') return mcpImport(options);
  if (sub === 'disable') return mcpDisable(options, arg, true);
  if (sub === 'enable') return mcpDisable(options, arg, false);
  console.log(t('mUsage'));
}
