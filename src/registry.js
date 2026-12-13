import os from 'node:os';
import path from 'node:path';

const home = os.homedir();
const h = (...p) => path.join(home, ...p);

/**
 * $CLAUDE_CONFIG_DIR as an absolute path, or null when unset or unusable.
 * A leading `~/` is expanded (a quoted value never reaches the shell's own
 * expansion). A relative value is ignored: Claude Code resolves it against
 * whatever directory it was started in, so there is no one place to sync —
 * resolving it against OUR cwd would scatter config files into the current
 * directory and list the same directory twice under two spellings.
 */
export function claudeConfigDir() {
  let v = process.env.CLAUDE_CONFIG_DIR;
  if (!v) return null;
  if (v === '~') v = home;
  else if (v.startsWith('~/')) v = path.join(home, v.slice(2));
  return path.isAbsolute(v) ? path.resolve(v) : null;
}

/**
 * $CODEX_HOME as an absolute path, or null when unset or relative.
 * Codex CLI honors $CODEX_HOME in place of ~/.codex.
 */
export function codexHomeDir() {
  let v = process.env.CODEX_HOME;
  if (!v) return null;
  if (v === '~') v = home;
  else if (v.startsWith('~/')) v = path.join(home, v.slice(2));
  return path.isAbsolute(v) ? path.resolve(v) : null;
}

const codexBase = () => codexHomeDir() || h('.codex');

/**
 * Where each AI agent reads its skills, and which entries must never be touched.
 *
 * - `base`    : a directory whose existence implies the agent is installed.
 * - `dir`     : the directory the agent reads skills from.
 * - `protect` : entry names that are agent-owned and must never be moved/linked/removed.
 * - `preferredSource` : the recommended single source-of-truth directory.
 * - `unconfirmed`     : the skills path is not yet verified; only used if it already exists.
 * - `legacyDirs`      : directories this tool linked into before the agent's real path was
 *                       known; our own links there are removed on sync (nothing else is touched).
 */

/**
 * Claude Code reads its skills from `<config>/skills`. The CLI honours
 * $CLAUDE_CONFIG_DIR (so the config can live outside HOME), but the desktop
 * app does NOT inherit shell env and reads the default ~/.claude/skills. To make
 * a synced skill visible to BOTH surfaces we register each distinct directory —
 * the same dual-surface handling as Claude's MCP config and CLI instructions.
 */
function claudeSkillAgents() {
  const out = [
    {
      id: 'claude-code',
      name: 'Claude Code (default)',
      base: h('.claude'),
      dir: h('.claude', 'skills'),
      protect: [],
      note: 'Default skills dir — the desktop app reads this (it does not inherit shell env). Cursor connected to the Claude Code CLI follows this directory automatically.',
    },
  ];
  const cfgDir = claudeConfigDir();
  if (cfgDir) {
    const dir = path.join(cfgDir, 'skills');
    if (dir !== h('.claude', 'skills')) {
      out.push({
        id: 'claude-code-configdir',
        name: 'Claude Code (CLAUDE_CONFIG_DIR)',
        base: cfgDir,
        dir,
        protect: [],
        note: 'CLI skills dir relocated via $CLAUDE_CONFIG_DIR — this is what the CLI actually reads.',
      });
    }
  }
  return out;
}

export const AGENTS = [
  {
    id: 'codex-app',
    name: 'Codex (desktop app)',
    base: h('.agents'),
    dir: h('.agents', 'skills'),
    protect: [],
    preferredSource: true,
    note: 'Tool-managed standard store (.skill-lock.json). Recommended single source. Since July 2026 the Codex app ships inside the ChatGPT desktop app; it keeps reading this directory and ~/.codex/, so both targets stay valid.',
  },
  ...claudeSkillAgents(),
  {
    id: 'codex-cli',
    name: 'Codex CLI',
    base: codexBase(),
    dir: path.join(codexBase(), 'skills'),
    protect: ['.system'],
    note: '.system/ holds Codex built-in skills — never touched.',
  },
  {
    id: 'antigravity',
    name: 'Antigravity',
    base: h('.gemini', 'config'),
    dir: h('.gemini', 'config', 'skills'),
    legacyDirs: [h('.gemini', 'config', '.agents', 'skills')],
    protect: [],
    note: "~/.gemini/config/ is Antigravity's global customization root and skills live in its skills/ folder — read by both the desktop app and the agy CLI (their bundled agy-customizations guide). `.agents/skills` is the WORKSPACE layout; links placed under ~/.gemini/config/.agents/skills were never discovered (verified Oct 2026, agy 1.4 / desktop 2.24), so that old target is cleaned up on sync.",
  },
];

/**
 * Where each AI agent stores its MCP-server registrations.
 *
 * Unlike skills (folders that can be symlinked), MCP servers are config ENTRIES
 * in each agent's own file, in different formats. So instead of linking we keep a
 * single neutral source (~/.agents/mcp.json) and write each agent's format in place.
 *
 * Principle — sync everywhere by default, but skip an agent for any server it already
 * covers via its OWN official plugin/integration. Pushing a second, bare (often OAuth-less)
 * copy of the same remote server to such an agent only adds a redundant, failing entry.
 * So: install to every agent; where a server collides with an agent's official plugin,
 * exclude it for that one agent only and keep syncing it to the rest.
 *
 * - `file`           : the agent's MCP config file.
 * - `base`           : a directory/file whose existence implies the agent is installed.
 * - `format`         : 'json' (top-level `mcpServers` object) or 'toml' (Codex `[mcp_servers.x]`).
 * - `protect`        : server names that are agent-owned built-ins and must never be touched.
 * - `officialPlugins`: server names this agent already provides via an official plugin —
 *                      excluded from sync for this agent only (any prior synced copy is pruned).
 * - `skipServers`    : server names to exclude from this agent for any OTHER reason — e.g. a
 *                      remote MCP this agent can't authenticate (Antigravity desktop + Notion
 *                      OAuth). Same effect as officialPlugins; the separate field documents intent.
 * - `unconfirmed`    : the path/key is not fully verified; only used if the file or its parent exists.
 */
/**
 * Claude Code reads its MCP servers from `.claude.json`. The CLI honours
 * $CLAUDE_CONFIG_DIR (so the config can live outside HOME), but the desktop
 * app does NOT inherit shell env and reads the default ~/.claude.json. To make
 * a synced server visible to BOTH surfaces we register each distinct path.
 */
function claudeMcpAgents() {
  const out = [
    {
      id: 'claude-code',
      name: 'Claude Code (default)',
      base: h('.claude.json'),
      file: h('.claude.json'),
      format: 'json',
      protect: [],
      note: 'Default config — the desktop app reads this (it does not inherit shell env).',
    },
  ];
  const cfgDir = claudeConfigDir();
  if (cfgDir) {
    const file = path.join(cfgDir, '.claude.json');
    if (file !== h('.claude.json')) {
      out.push({
        id: 'claude-code-configdir',
        name: 'Claude Code (CLAUDE_CONFIG_DIR)',
        base: file,
        file,
        format: 'json',
        protect: [],
        note: 'CLI config relocated via $CLAUDE_CONFIG_DIR.',
      });
    }
  }
  return out;
}

export const MCP_AGENTS = [
  ...claudeMcpAgents(),
  {
    id: 'codex',
    name: 'Codex',
    base: codexBase(),
    file: path.join(codexBase(), 'config.toml'),
    format: 'toml',
    protect: ['node_repl', 'computer-use', 'cua_repl', 'openaiDeveloperDocs'],
    officialPlugins: ['notion'],
    note: 'node_repl, computer-use, cua_repl and openaiDeveloperDocs are Codex built-in MCP servers — never touched, never imported. (computer-use appeared when the Codex app merged into the ChatGPT desktop app, July 2026: an app-internal entry with a relative command path that would break any other agent; cua_repl and openaiDeveloperDocs followed.) notion is in officialPlugins because Codex ships its own official notion plugin ([plugins."notion@openai-curated"]); syncing a bare http mcp_server would only add a redundant, OAuth-less duplicate.',
  },
  // Note: Cursor is treated as an IDE host, not a target agent. The tool reaches it
  // through whatever agent runs inside it (e.g. Claude Code) — not Cursor's own assistant.
  {
    id: 'antigravity',
    name: 'Antigravity',
    base: h('.gemini', 'config'),
    file: h('.gemini', 'config', 'mcp_config.json'),
    format: 'json',
    protect: [],
    skipServers: ['notion'],
    unconfirmed: true,
    note: 'Global MCP config, read by the desktop app and — since agy 1.x — the agy CLI as well (Antigravity\'s own agy-customizations guide names this file). notion is in skipServers because the desktop app cannot complete the Notion remote OAuth handshake and errors with "initialize: Unauthorized". Only used if the file or its parent exists.',
  },
];

/** Default single source of truth for MCP server definitions. */
export const MCP_SOURCE = h('.agents', 'mcp.json');

/**
 * CLI awareness — making installed command-line tools *discoverable* to every agent.
 *
 * A CLI on PATH is runnable by any agent, but agents don't KNOW it exists until told.
 * So we keep one neutral list (auto-scanned from user bin dirs + optional descriptions
 * in `~/.agents/clis.json`) and write it as a managed block into each agent's
 * instructions file (CLAUDE.md / AGENTS.md), which every agent reads each session.
 *
 * - `file` : the agent's instructions file (markdown). Same dual-surface handling as
 *            Claude's MCP config: with $CLAUDE_CONFIG_DIR set, both are written.
 */
function claudeCliAgents() {
  const out = [
    { id: 'claude-code', name: 'Claude Code (default)', base: h('.claude'), file: h('.claude', 'CLAUDE.md') },
  ];
  const cfgDir = claudeConfigDir();
  if (cfgDir) {
    const file = path.join(cfgDir, 'CLAUDE.md');
    if (file !== h('.claude', 'CLAUDE.md'))
      out.push({ id: 'claude-code-configdir', name: 'Claude Code (CLAUDE_CONFIG_DIR)', base: cfgDir, file });
  }
  return out;
}

export const CLI_AGENTS = [
  ...claudeCliAgents(),
  { id: 'codex', name: 'Codex', base: codexBase(), file: path.join(codexBase(), 'AGENTS.md') },
  { id: 'antigravity', name: 'Antigravity', base: h('.gemini', 'config'), file: h('.gemini', 'config', 'AGENTS.md') },
];

/** Source list of CLI descriptions, and the user bin dirs scanned for installed CLIs. */
export const CLI_SOURCE = h('.agents', 'clis.json');
export const CLI_BIN_DIRS = [h('.local', 'bin'), h('bin')];

/**
 * Shared-instructions pillar: ONE canonical instructions file whose content is
 * synced as a managed block into every agent's own instructions file. The
 * targets are the same files as CLI_AGENTS (each agent has exactly one
 * instructions file); the two managed blocks coexist.
 */
export const INSTRUCTIONS_SOURCE = h('.agents', 'AGENTS.md');

/**
 * Plugins — whole bundles (skills, MCP servers, hooks, commands) that each agent
 * installs through its OWN plugin command. We never write an agent's plugin files
 * ourselves: a plugin can run code, and each agent keeps its own trust prompts,
 * caches and enabled state. Claude's plugin format is the common one — Codex adds a
 * Claude-format marketplace as is, and agy converts a Claude-format plugin folder
 * when it installs it (verified Oct 2026: Claude Code 2.1.251, Codex CLI 0.163,
 * agy 1.x). The other way round does not work, so Codex-only plugins stay put.
 *
 * - `bin`                 : the agent's CLI name, looked up on PATH.
 * - `binPaths`            : where that CLI lives when it is not on PATH (a watcher
 *                           job's PATH is minimal; Codex ships inside ChatGPT.app).
 * - `protectMarketplaces` : marketplaces the agent's app owns — never imported,
 *                           never uninstalled from.
 */
export const PLUGIN_AGENTS = [
  {
    id: 'claude-code',
    name: 'Claude Code',
    bin: 'claude',
    binPaths: [h('.local', 'bin', 'claude'), h('.claude', 'local', 'claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude'],
    // a plugin folder inside the skills dir loads as <name>@skills-dir — it already
    // reaches every agent as a skill, so it is not shared a second time as a plugin
    protectMarketplaces: ['skills-dir'],
    note: 'Follows $CLAUDE_CONFIG_DIR like the claude CLI itself (plugins live in <config>/plugins).',
  },
  {
    id: 'codex',
    name: 'Codex',
    bin: 'codex',
    binPaths: [
      '/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex',
      '/Applications/ChatGPT.app/Contents/Resources/codex',
      h('Applications', 'ChatGPT.app', 'Contents', 'Resources', 'codex-cli', 'bin', 'codex'),
      '/Applications/Codex.app/Contents/Resources/codex',
      '/opt/homebrew/bin/codex',
      '/usr/local/bin/codex',
    ],
    protectMarketplaces: ['openai-bundled', 'openai-primary-runtime', 'openai-curated', 'openai-curated-remote'],
    note: "OpenAI's own marketplaces are app-owned (several plugins carry ChatGPT-account connectors that no other agent can use).",
  },
  {
    id: 'antigravity',
    name: 'Antigravity (agy)',
    bin: 'agy',
    binPaths: [h('.local', 'bin', 'agy')],
    note: 'agy installs from a plugin folder (or its own marketplace), so Claude-format plugins are installed from a local clone of their marketplace.',
  },
];

/** Shared plugin list: { marketplaces: { name: source }, plugins: { "name@marketplace": { skip?: [agentId] } } } */
export const PLUGIN_SOURCE = h('.agents', 'plugins.json');

export const HOME = home;
