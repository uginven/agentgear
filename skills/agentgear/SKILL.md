---
name: agentgear
description: One shared setup for Claude Code, Codex and Antigravity — skills, plugins, MCP servers, CLI awareness and shared instructions installed once, synced to every agent from a single source of truth. Use when the user wants a skill/plugin/MCP server/CLI available in every agent, complains that a skill, plugin or MCP server shows up in one agent but not another, wants to fix duplicated per-agent installs or broken skill symlinks, or asks to set up shared agent configuration. Triggers on phrases like "install this for all my agents", "share skills between Codex and Claude", "why doesn't Codex see my MCP server", "my skills aren't showing up in <agent>".
---

# agentgear

A CLI tool that keeps **one source of truth** for what every AI agent needs —
skills, plugins, MCP servers, knowledge of installed CLIs, and shared instructions —
and syncs it into each agent (Claude Code, Codex and Antigravity), so everything is
installed once and shared.

## When to use

- The user runs more than one agent and is tired of setting up the same thing in each.
- A skill or MCP server shows up in one agent but not another.
- There are dangling/broken skill symlinks, or duplicate copies per agent.
- The user wants new installs to propagate automatically (file-watcher auto-sync).

## How it works

- **Skills**: one source dir (default `~/.agents/skills/`), per-skill symlinks into
  each agent's skills dir. Agent-owned entries (e.g. Codex `.system/`) are never touched.
- **MCP servers**: one neutral source `~/.agents/mcp.json`, written into each agent's
  own config format (Codex TOML, Claude Code JSON — both surfaces when
  `$CLAUDE_CONFIG_DIR` is set). User-added entries are never overwritten.
- **Plugins**: one list `~/.agents/plugins.json`, installed through each agent's own
  plugin command (Claude's format works in Codex and agy). A plugin installed in one
  agent is shared only after `agentgear plugin import`; removal only undoes agentgear's
  own installs; trust prompts are never answered for the user.
- **CLI awareness**: scans `~/.local/bin` + `~/bin`, writes the list as a managed block
  into each agent's instructions file (`CLAUDE.md` / `AGENTS.md`).
- **Global memory & shared instructions**: keeps the rules and preferences in `~/.agents/AGENTS.md`
  in sync with each agent's `CLAUDE.md` / `AGENTS.md`, preserving agent-specific notes outside the
  managed block (without touching private auto-memory).
- **Auto-sync**: `agentgear mcp auto on` installs an OS watcher (launchd/systemd) that
  re-runs every sync the moment a source changes.

## Commands

```bash
npx @uginven/agentgear init      # detect agents, choose source, migrate strays, link everything
npx @uginven/agentgear init --plan  # what init would ask, as JSON (see below)
agentgear sync          # re-link skills (manual fallback; the watcher does this for you)
agentgear sync --all    # run all five sync stages (skills, MCP, CLIs, instructions, plugins)
agentgear diff          # preview pending changes across all five stages
agentgear status        # show each agent's link state
agentgear doctor        # diagnose dangling links, attachments, MCP reachability, missing plugins
agentgear doctor --fix  # fill missing links and prune stale managed links (supports --dry-run)
agentgear mcp sync      # push ~/.agents/mcp.json into each agent's config
agentgear mcp import    # add servers the agents already have to the source
agentgear plugin import # share the plugins the agents already have
agentgear plugin sync   # install the shared plugin list in every agent
agentgear mcp auto on   # turn on the file-watcher (zero manual steps from then on)
agentgear instructions sync # sync shared rules/memory into each agent's instructions file
agentgear cli sync      # advertise installed CLIs in every agent's instructions file
agentgear backup        # create a private local snapshot (restore with `agentgear restore <id>`)
```

## Running init for the user

The user's choices in `init` are arrow-key menus, which only show in a terminal. Your
shell may lack a terminal. In that case, ask the user directly.

1. Run `npx @uginven/agentgear init --plan`. It prints JSON and writes nothing; `questions`
   lists what init would ask (empty means there is nothing to decide).
2. Ask the user each question with your own ask-the-user tool, so they choose with
   buttons; if none is listed in your tools this turn, ask in chat. Show the `items`
   with the question:
   - `migrate`: yes / no.
   - `share-plugins`: let them pick any of the `items` (a multi-select). Each plugin runs
     its own code in every agent, so say so.
   - `auto`: yes / no.

   | Agent | Tool | Notes |
   | --- | --- | --- |
   | Claude Code | `AskUserQuestion` | up to 4 questions; `multiSelect: true` for the plugins |
   | Codex | `request_user_input` | 1–3 questions, one choice each (plus a free-text answer); usually only in Plan mode |
   | Antigravity (agy) | `ask_question` | `is_multi_select: true` for the plugins |

   With one choice per question (Codex), offer "share all" and "share none" for the
   plugins and let the user type the ids they want in the free-text answer.
3. Run init with exactly their answers, one flag per question in the plan:
   `npx @uginven/agentgear init --migrate <yes|no> --share-plugins <all|none|id,id> --auto <yes|no>`.
   Run through npx, init also installs `@uginven/agentgear` globally (`installsGlobally: true` in the
   plan), so the watcher never depends on npm's cache; tell the user. `--no-global` skips it.

Never pass `-y` instead: it answers yes to everything the user has not seen. Later, the
same way: list with `agentgear plugin import --dry-run`, ask, then run
`agentgear plugin import <id> <id>` for the ones they picked.

Full docs: https://github.com/uginven/agentgear
