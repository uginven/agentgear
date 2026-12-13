<div align="center">

# agentgear

**One setup for every coding agent you use.**<br>
Sync skills, plugins, MCP servers, and CLIs across **Claude Code**, **Codex**, and **Antigravity** from one `~/.agents` folder — no need to install, update, or sync them per agent.<br>
Also syncs global memory and rules (`CLAUDE.md` / `AGENTS.md`): update preferences and standing rules once instead of repeating them to each agent.

**English** · [繁體中文](README.zh-Hant.md) · [简体中文](README.zh-Hans.md)

<p>
  <a href="https://www.npmjs.com/package/@uginven/agentgear"><img alt="npm" src="https://img.shields.io/npm/v/@uginven/agentgear?style=flat-square&color=E8553A&label=npm"></a>
  <a href="https://github.com/uginven/agentgear/actions/workflows/test.yml"><img alt="Tests" src="https://img.shields.io/github/actions/workflow/status/uginven/agentgear/test.yml?branch=main&style=flat-square&label=tests"></a>
  <img alt="Node 18+" src="https://img.shields.io/badge/node-%3E%3D18-339933?style=flat-square">
  <img alt="Zero dependencies" src="https://img.shields.io/badge/dependencies-0-2EA44F?style=flat-square">
  <a href="#license"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-blue?style=flat-square"></a>
</p>

<p>
  <a href="#quick-start">Quick start</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#supported-agents">Supported agents</a> ·
  <a href="#commands">Commands</a> ·
  <a href="#safety">Safety</a> ·
  <a href="#faq">FAQ</a>
</p>

<br>

<img src=".github/assets/demo.gif" alt="agentgear init -y and agentgear sync --all syncing skills, MCP servers, CLIs, global memory/rules, and plugins across Claude Code, Codex, and Antigravity" width="820">

<p><sub><code>agentgear init -y</code> sets up detected agents, then <code>agentgear sync --all</code> syncs skills, MCP, CLIs, global memory/rules, and plugins.</sub></p>

</div>

---

## Quick start

### In a terminal (recommended)

```sh
npx @uginven/agentgear init
```

- Installs `@uginven/agentgear` globally so the `agentgear` command and automatic sync stay available after npm clears its cache (add `--no-global` to skip).
- Detects your installed agents, links your skills, and asks before touching existing files or sharing plugins.
- Turn on automatic sync once, and every change propagates to all agents within seconds.

### Or let your agent set it up

Paste this into **Claude Code**, **Codex**, or **Antigravity**:

```text
Set up agentgear for me (https://github.com/uginven/agentgear): run `npx @uginven/agentgear init --plan`, ask me each question in it, then run `npx @uginven/agentgear init` with my answers.
```

The agent asks you one question at a time using its native UI (`AskUserQuestion`, `request_user_input`, or `ask_question`) and runs `init` with your exact choices.

Once set up, every agent gets the `/agentgear` skill so you can manage things in plain language:

> *"Add this MCP server to all my agents."*<br>
> *"I installed a plugin in Claude Code — sync it to Codex and Antigravity."*<br>
> *"Save this rule to my global memory so every agent follows it."*<br>
> *"Why isn't Codex seeing the skill I just installed?"*

---

## How it works

Use Claude Code, Codex, and Antigravity side by side and every change turns into three: three skills folders, two MCP config formats, three plugin CLIs, and three copies of global rules and preferences (`CLAUDE.md` / `AGENTS.md`) that drift apart within a week.

**agentgear** keeps a single source of truth in `~/.agents/` and keeps every agent in sync with a lightweight OS file watcher (`launchd` on macOS, `systemd` on Linux):

```text
~/.agents/                        (single source of truth)
├── skills/       ── symlink ──▶  Claude Code · Codex · Antigravity
├── mcp.json      ── format  ──▶  JSON (.claude.json, mcp_config.json) · TOML (config.toml)
├── plugins.json  ── native  ──▶  claude plugin · codex plugin · agy plugin
├── clis.json     ── block   ──▶  CLAUDE.md · AGENTS.md (auto-scanned from ~/.local/bin, ~/bin)
└── AGENTS.md     ── block   ──▶  CLAUDE.md · AGENTS.md (global memory & standing rules)
```

| Pillar | What agentgear does | Why it matters |
| --- | --- | --- |
| **Skills** | Per-skill symlinks from `~/.agents/skills/` | Edit once, live everywhere; never touches agent-owned dirs like `.system/` |
| **MCP servers** | Translates `~/.agents/mcp.json` (+ git-ignored `mcp.local.json`) to JSON & TOML | Keeps API keys local; skips servers an agent already ships via official plugins |
| **Plugins** | Runs each agent's native plugin CLI from `~/.agents/plugins.json` | Never writes plugin files directly; never auto-approves trust prompts |
| **CLI awareness** | Scans `~/.local/bin` and `~/bin`, injects a managed block into instructions | Agents actually *know* which local CLIs exist without reminding them |
| **Global memory & rules** | Syncs `~/.agents/AGENTS.md` into each agent's `CLAUDE.md` / `AGENTS.md` | Write standing rules and preferences once; keeps per-agent notes and private auto-memory separate |

> [!NOTE]
> **Not a skill collection.** agentgear installs zero third-party skills — only one small `/agentgear` skill that teaches your agents how to use it. Zero npm dependencies, zero telemetry, Node 18+.

---

## What `init` asks

Before changing anything outside `~/.agents`, `init` asks at most three questions:

1. **Migrate stray skills** — move skills installed directly inside an agent's folder into `~/.agents/skills/` and replace them with links?
2. **Share plugins** — pick which existing plugins to share across agents (each plugin runs its own code there, so nothing spreads without your yes).
3. **Automatic sync** — install an OS file watcher so future edits sync on their own?

In a terminal, answer with arrow keys (<kbd>←</kbd> <kbd>→</kbd> for yes/no; <kbd>↑</kbd> <kbd>↓</kbd> + <kbd>Space</kbd> + <kbd>Enter</kbd> for plugins):

```text
  Your agents have 2 plugin(s) that are not shared yet. Tick the ones to share (each runs its own code there):
  (↑/↓ move, space toggles, a: all / none, Enter to confirm)
  ❯ ◉ code-review@my-team (claude-code)
    ◉ release-notes@my-team (claude-code)
```

Pass `-y` to accept all three, or run `init --plan` to inspect the questions as JSON (used when an agent drives setup via `--migrate`, `--share-plugins`, and `--auto`).

---

## Supported agents

| Agent | Skills | MCP servers | Global memory / rules | Plugins |
| --- | --- | --- | --- | --- |
| **Claude Code** (desktop app & CLI) | `~/.claude/skills/` | `~/.claude.json` | `~/.claude/CLAUDE.md` | `claude plugin` |
| **Codex** (ChatGPT app & CLI) | reads `~/.agents/skills/`; CLI uses `~/.codex/skills/` | `~/.codex/config.toml` | `~/.codex/AGENTS.md` | `codex plugin` |
| **Antigravity** (app & `agy` CLI) | `~/.gemini/config/skills/` | `~/.gemini/config/mcp_config.json` | `~/.gemini/config/AGENTS.md` | `agy plugin` |

- `$CLAUDE_CONFIG_DIR` is synced alongside `~/.claude/` so the Claude Code CLI and desktop app (which ignores shell env) stay identical.
- `$CODEX_HOME` is honoured across skills, MCP, instructions, plugins, and the watcher.

---

## Day-to-day

| Goal | Action |
| --- | --- |
| Add a skill | Put it in `~/.agents/skills/`, or run `npx skills add <repo> -g` |
| Add an MCP server | Edit `~/.agents/mcp.json` (or `mcp.local.json` for secrets), or run `agentgear mcp import` |
| Share a newly installed plugin | `agentgear plugin import` |
| Update global memory / rules | Edit `~/.agents/AGENTS.md` |
| Sync a second machine | `agentgear remote init <repo>` then `agentgear remote pull` |
| Check for issues | `agentgear doctor` |

With automatic sync on, file edits reach every agent automatically (open a new agent session to pick them up). Without it, run `agentgear sync`, `agentgear mcp sync`, or `agentgear plugin sync`.

## Maintenance

| Command | What it does |
| --- | --- |
| `agentgear diff` | Preview the next sync across skills, MCP, CLI entries, instructions and plugins. MCP changes show server names. |
| `agentgear sync --all` | Run all five stages. Each stage runs even if a previous one fails. A failed stage returns a nonzero exit status. |
| `agentgear doctor --fix` | Fill missing links to complete skills and prune stale managed links. Custom links, conflicting folders and source contents stay available for inspection. Add `--dry-run` to preview. |
| `agentgear doctor` | Check skill entry files and concrete local attachments referenced by them, along with links, MCP reachability and plugin presence. |
| `agentgear mcp auto status` | Inspect service activation, configured paths, last recorded run, last success and failed stages. Run `agentgear mcp auto on` once after upgrading an existing watcher to start recording results. |
| `agentgear plugin versions [id]` | Compare installed plugin contents and available versions with each configured marketplace. |
| `agentgear plugin update <id> --dry-run` | Preview an update for an enabled, managed plugin. Omit the flag to apply it and verify the installed contents. Use the full `name@marketplace` ID. |
| `agentgear backup` / `agentgear backup list` | Create a private local snapshot or list snapshot IDs. |
| `agentgear restore <id> --dry-run` | Preview the files to restore. Omit the flag to create a recovery snapshot and apply the changes. |

Snapshots contain skill files, shared settings, the skill lockfile, agentgear bookkeeping, agent MCP configs and instructions. They can contain credentials in **plain text**. The default location is `~/.local/state/agentgear/backups`, or `$XDG_STATE_HOME/agentgear/backups`. Restore uses the original profile paths, verifies SHA-256 checksums and preserves unrelated files. Installed plugin payloads and OS service definitions are outside the snapshot. An enabled OS watcher can pick up restored source changes.

## Commands

| Command | Description |
| --- | --- |
| `agentgear init` | Detect agents, migrate stray skills, link everything, offer auto-sync |
| `agentgear sync` | Re-link skills and prune stale links |
| `agentgear status` | Show link state across all agents |
| `agentgear doctor` | Check broken links, shadowed skills, MCP reachability, and missing plugins |
| `agentgear mcp sync \| import \| status` | Sync or import MCP servers |
| `agentgear mcp disable \| enable <agent>` | Exclude/re-enable an agent for MCP sync on this machine |
| `agentgear mcp auto on \| off \| status` | Enable or inspect OS-level automatic sync |
| `agentgear plugin import \| sync \| add \| remove \| status` | Share plugins via native CLIs |
| `agentgear cli list \| sync \| add \| remove` | Advertise local CLIs in agent instructions |
| `agentgear instructions sync \| status` | Sync global memory & standing rules from `~/.agents/AGENTS.md` |
| `agentgear remote init \| push \| pull \| status` | Sync `~/.agents` across machines via your own git repo |

<details>
<summary>All CLI options</summary>

| Option | Meaning |
| --- | --- |
| `--source <path>` | Override the source (folder for skills, file for MCP) |
| `--copy` | Copy skills instead of symlinking (e.g. Windows without symlink privileges); copies auto-refresh |
| `--dry-run` | Preview changes for a supported sync, restore, or maintenance command without writing |
| `--lang <en\|zh>` | Output language (or `AGENTGEAR_LANG`); persisted by `init` |
| `-y`, `--yes` | Answer yes to all `init` prompts |
| `--plan` | `init`: print questions as JSON without writing anything |
| `--no-global` | `init`: skip global install when invoked through `npx` |
| `--migrate <yes\|no>` `--share-plugins <all\|none\|id,id>` `--auto <yes\|no>` | `init`: pass answers directly without interactive menus |
| `--from <owner/repo>` | `plugin add`: marketplace source (GitHub shorthand, git URL, or local path) |
| `--desc "<text>"` | `cli add`: one-line description for a CLI |

</details>

---

## Deep dives

<details>
<summary>Skills — symlinks, Windows junctions, and <code>--copy</code></summary>

<br>

Copying skills between agents drifts immediately. agentgear links each skill folder individually from `~/.agents/skills/` (which the Codex app reads natively). On Windows it creates NTFS junctions (no admin rights required), with `--copy` as a tracked fallback that refreshes when the source changes.

- Agent-owned folders (like Codex's `.system/`) are never touched.
- `init` offers to move stray skills installed directly inside an agent dir into the source — moves only, never deletes.
- The bundled `/agentgear` skill is copied into the source on `init` and `sync`, and refreshes on upgrades unless you edit or delete it.

</details>

<details>
<summary>MCP servers — JSON/TOML conversion, secrets, and official plugins</summary>

<br>

Each agent stores MCP servers in a different file and format. Keep one neutral source in `~/.agents/mcp.json`:

```json
{
  "mcpServers": {
    "filesystem": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "/path/to/dir"] },
    "context7": { "type": "http", "url": "https://mcp.context7.com/mcp" }
  }
}
```

```sh
agentgear mcp import          # collect existing servers from installed agents
agentgear mcp sync --dry-run  # preview changes without writing
agentgear mcp sync            # write JSON and TOML configs in place
```

- **Built-ins & hand-edits are safe**: Codex built-ins (`node_repl`, `computer-use`, `cua_repl`, `openaiDeveloperDocs`) and any user-added entry with a different definition are never overwritten or removed.
- **Official plugins don't collide**: if an agent already covers a service with its own official plugin (such as Codex's `notion`), that server is skipped for that agent only.
- **Liveness checks**: `agentgear doctor` pings every HTTP MCP server in your source before an agent trips over a dead URL.

> [!WARNING]
> Keep API keys and bearer tokens out of `~/.agents/mcp.json` if you sync via git. Put secrets in `~/.agents/mcp.local.json` (automatically git-ignored and watched by auto-sync) — agentgear merges it server-by-server and never prints `env` values.

</details>

<details>
<summary>Plugins — native CLIs, opt-in sharing, and trust prompts</summary>

<br>

Plugins bundle skills, MCP servers, hooks, and commands. agentgear never writes agent plugin files itself — it maintains `~/.agents/plugins.json` and delegates to each agent's own CLI:

```sh
agentgear plugin import                 # share plugins your agents already have
agentgear plugin import <id> <id>       # share specific plugins only
agentgear plugin add <plugin@marketplace> --from <owner/repo>
agentgear plugin sync                   # install listed plugins across agents
agentgear plugin status                 # installed / missing / unshared per agent
```

- Claude-format plugins work across all three agents: Codex adds Claude-format marketplaces directly, and `agy` installs from a local clone cached in `~/.cache/agentgear`. Codex's own OpenAI marketplaces stay in Codex.
- **Opt-in only**: installing a plugin in one agent never spreads it automatically until you run `plugin import`.
- **Safe removal**: removing a plugin from the list only uninstalls copies that agentgear installed.
- **Trust stays with you**: plugins requiring confirmation are reported for you to install directly — agentgear never passes `-y` to trust prompts.
- Large marketplaces on slow links can raise the 5-minute command timeout via `AGENTGEAR_PLUGIN_TIMEOUT_MS` (milliseconds).

</details>

<details>
<summary>CLI awareness — make local tools discoverable</summary>

<br>

A CLI on `PATH` is runnable, but agents don't know it exists until told. agentgear scans `~/.local/bin` and `~/bin`, merges optional descriptions from `~/.agents/clis.json`, and maintains a managed block inside each agent's instructions file:

```sh
agentgear cli list                                  # see what is advertised
agentgear cli add yt-dlp --desc "video downloader"  # add a description
agentgear cli remove some-tool                      # hide a tool
agentgear cli sync                                  # update all instructions files
```

Backup binaries (like `*.old`, `*.bak`) and broken symlinks are skipped automatically.

</details>

<details>
<summary>Global memory & rules — one <code>AGENTS.md</code> for every agent</summary>

<br>

Keep standing preferences, language rules, and workflow conventions in `~/.agents/AGENTS.md`. agentgear syncs it as a managed block into each agent's startup file (`~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, `~/.gemini/config/AGENTS.md`):

```sh
agentgear instructions sync     # update every agent's instructions file
agentgear instructions status   # check which agents are up to date
```

- **Agent-specific notes stay put**: anything outside the managed block in `CLAUDE.md` or `AGENTS.md` is untouched.
- **Scope boundary**: syncs the global rules and user memory in `~/.agents/AGENTS.md` only. Each agent's private auto-memory and per-project conversation memory (such as `~/.claude/projects/*/memory/`) are not touched.
- **Clean removal**: deleting `~/.agents/AGENTS.md` prunes the shared block everywhere on the next sync.

</details>

<details>
<summary>Second machine — git-backed sync with a secret gate</summary>

<br>

Because every source file lives inside `~/.agents/`, keeping multiple machines identical is just a git repository you own:

```sh
# machine 1
agentgear remote init git@github.com:you/my-agents.git
agentgear remote push

# machine 2
agentgear remote init git@github.com:you/my-agents.git
agentgear remote pull
agentgear init
```

- **Secret gate**: `remote push` refuses to publish if `~/.agents/mcp.json` contains `env` or `headers` values. Move secrets to `mcp.local.json` (git-ignored).
  This also covers the `http_headers` field used in Codex configurations.
- **Zero follow-up**: with auto-sync enabled, pulled changes reach every agent automatically.
- **Fast-forward only**: diverged histories stop cleanly instead of creating surprise merge commits.

</details>

---

## Safety

- **Never deletes what it didn't create** — only replaces its own symlinks and tracked `--copy` folders.
- **Never overwrites hand-edits or built-ins** — managed blocks are updated in place; user-owned MCP entries and agent built-ins are untouched.
- **Timestamped backups** — every modified file is backed up first (`<file>.asl-backup-<timestamp>`, last 3 kept).
- **Native plugin execution & consent** — never writes plugin internals, never answers trust prompts on your behalf.
- **No telemetry** — network access happens only for `doctor` HTTP probes, native plugin installs, `remote` git commands, and `npx` installation.

---

## Requirements, update & uninstall

- **Requirements**: Node 18+ (zero npm dependencies). Automatic sync supports macOS (`launchd`) and Linux (`systemd`); Windows works with manual sync commands (plugin sync is macOS/Linux only). Git is only needed for `remote`.
- **Update**:
  ```sh
  npm install -g @uginven/agentgear@latest
  agentgear sync   # refreshes the bundled /agentgear skill too
  ```
- **Uninstall**:
  ```sh
  agentgear mcp auto off
  npm uninstall -g @uginven/agentgear
  ```
  Your skills remain in `~/.agents/skills/`, existing links keep working, and synced configs stay intact.

---

## FAQ

<details>
<summary>Does it work with Cursor?</summary>

<br>

agentgear syncs coding agents rather than editors. If you run Claude Code, Codex, or Antigravity inside Cursor (or VS Code), it picks up your synced setup automatically; Cursor's own built-in assistant is not modified.

</details>

<details>
<summary>How do I add another agent?</summary>

<br>

Add an entry to `src/registry.js` with its skills directory, config paths, and any protected agent-owned entries. PRs are welcome.

</details>

## License

[MIT](LICENSE)
