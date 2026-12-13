#!/bin/sh
# Set up the isolated fake HOME used by demo.tape, then record the GIF.
# Usage: cd .github/assets && sh record-demo.sh
set -e

FAKE=/tmp/agentgear-vhs-home
REPO=$(cd "$(dirname "$0")/../.." && pwd)
NODE=$(command -v node)

rm -rf "$FAKE"
mkdir -p "$FAKE/bin" "$FAKE/.tools" "$FAKE/.fakebin" \
  "$FAKE/.agents/skills/frontend-design" \
  "$FAKE/.agents/skills/web-search" \
  "$FAKE/.claude/skills/pdf-tools" \
  "$FAKE/.codex/skills" \
  "$FAKE/.gemini/config"

for s in frontend-design web-search; do
  printf '# skill\n' > "$FAKE/.agents/skills/$s/SKILL.md"
done
# a skill installed straight into one agent: init offers to fold it into the source
printf '# skill\n' > "$FAKE/.claude/skills/pdf-tools/SKILL.md"

# Claude Code's MCP config lives in ~/.claude.json (a FILE — the skills pillar keys
# off the ~/.claude/ dir instead). Without it the demo would show Claude Code as
# "not installed" for MCP.
printf '{}\n' > "$FAKE/.claude.json"

# MCP pillar: the neutral source synced into every agent's own format.
cat > "$FAKE/.agents/mcp.json" <<'JSON'
{
  "mcpServers": {
    "filesystem": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "/path/to/dir"] },
    "context7": { "type": "http", "url": "https://mcp.context7.com/mcp" }
  }
}
JSON

# Shared instructions / global memory pillar: synced into every agent's CLAUDE.md / AGENTS.md.
cat > "$FAKE/.agents/AGENTS.md" <<'MD'
# Shared rules
- Keep answers concise and direct.
MD

# CLI-awareness pillar: a couple of user-installed CLIs to advertise, one described.
for t in yt-dlp rg; do
  printf '#!/bin/sh\n' > "$FAKE/bin/$t"
  chmod +x "$FAKE/bin/$t"
done
cat > "$FAKE/.agents/clis.json" <<'JSON'
{ "describe": { "yt-dlp": "video downloader" } }
JSON

# Plugin pillar: fake claude / codex / agy (the same fake the test suite uses, taken
# from test/regressions.test.mjs), a Claude-format marketplace on disk, and two of
# its plugins installed in Claude Code only — so init offers to share them.
MKT="$FAKE/mkt"
for p in code-review release-notes; do
  mkdir -p "$MKT/plugins/$p/.claude-plugin"
  printf '{ "name": "%s" }\n' "$p" > "$MKT/plugins/$p/.claude-plugin/plugin.json"
done
mkdir -p "$MKT/.claude-plugin"
cat > "$MKT/.claude-plugin/marketplace.json" <<'JSON'
{ "name": "my-team", "plugins": [
  { "name": "code-review", "source": "./plugins/code-review" },
  { "name": "release-notes", "source": "./plugins/release-notes" } ] }
JSON
"$NODE" -e '
const fs = require("fs"), path = require("path");
const src = fs.readFileSync(process.argv[1], "utf8");
const fake = eval("`" + src.match(/const FAKE_CLI = `([\s\S]*?)`;/)[1] + "`");
for (const n of ["claude", "codex", "agy"])
  fs.writeFileSync(path.join(process.argv[2], n), "#!" + process.execPath + "\n" + fake, { mode: 0o755 });
' "$REPO/test/regressions.test.mjs" "$FAKE/.fakebin"
mkdir -p "$FAKE/.fakestate"
printf '{ "marketplaces": { "my-team": "%s" }, "installed": ["code-review@my-team", "release-notes@my-team"], "log": [] }\n' \
  "$MKT" > "$FAKE/.fakestate/claude.json"

# `agentgear` wrapper so the demo types the real command name. Kept OUT of the
# scanned bin dirs (~/bin, ~/.local/bin) so the tool doesn't advertise itself.
printf '#!/bin/sh\nexec "%s" "%s/bin/cli.js" "$@"\n' "$NODE" "$REPO" > "$FAKE/.tools/agentgear"
chmod +x "$FAKE/.tools/agentgear"

vhs demo.tape
