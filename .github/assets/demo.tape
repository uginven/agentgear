# agentgear README demo — recorded with vhs (https://github.com/charmbracelet/vhs)
# Re-record: `cd .github/assets && sh record-demo.sh` (sets up the fake home, then runs vhs).
# Everything runs inside /tmp/agentgear-vhs-home — the real machine is never touched.
# claude / codex / agy are the test suite's fakes, so no real agent is called either.
#
# AGENTGEAR_NO_ACTIVATE=1 is load-bearing: launchd/systemd register per USER, not
# per $HOME, so activating the watcher from this fake home would REPLACE the real
# machine's watcher job. The unit file is still written, so `init` honestly reports
# "automatic sync enabled" — nothing is faked, it just isn't activated here.
#
# Keep Type strings pure ASCII. A non-ASCII char (an em dash, an arrow) makes vhs
# mis-order the typed line in the recording.
#
# Size and pacing are deliberate: original 1040px width and Dracula style at half
# the original height (520 -> 260, rendered at 820x205 in the README) and ~8.5s.

Output demo.gif

Set Shell "zsh"
Set FontSize 14
Set Width 1040
Set Height 260
Set Padding 10
Set Theme "Dracula"
Set TypingSpeed 15ms

Env HOME "/tmp/agentgear-vhs-home"
Env AGENTGEAR_NO_ACTIVATE "1"
Env AGENTGEAR_LANG "en"
Env CLAUDE_CONFIG_DIR ""
Env CODEX_HOME ""
Env XDG_CONFIG_HOME "/tmp/agentgear-vhs-home/.config"
Env XDG_CACHE_HOME "/tmp/agentgear-vhs-home/.cache"
Env AGENTGEAR_PLUGIN_BIN_DIRS "/tmp/agentgear-vhs-home/.fakebin"
Env FAKE_STATE "/tmp/agentgear-vhs-home/.fakestate"
Env PATH "/tmp/agentgear-vhs-home/.tools:/tmp/agentgear-vhs-home/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"

Hide
Type "PROMPT='%F{blue}>%f ' clear" Enter
Sleep 300ms
Show

Sleep 300ms
Type "agentgear init -y" Sleep 200ms Enter
Sleep 3.5s

Type "agentgear sync --all" Sleep 200ms Enter
Sleep 4.2s
