<div align="center">

# agentgear

**給你所有 coding agent 的同一套裝備。**<br>
從 `~/.agents` 自動同步 skill、plugin、MCP server 和本機 CLI 到 **Claude Code**、**Codex** 和 **Antigravity**，無須逐個 agent 安裝、更新與同步。<br>
同時同步各家全域記憶與規則（`CLAUDE.md`／`AGENTS.md`），偏好與工作規範修改一次即全部同步，無須逐一向各 agent 重新說明。

[English](README.md) · **繁體中文** · [简体中文](README.zh-Hans.md)

<p>
  <a href="https://www.npmjs.com/package/@uginven/agentgear"><img alt="npm" src="https://img.shields.io/npm/v/@uginven/agentgear?style=flat-square&color=E8553A&label=npm"></a>
  <a href="https://github.com/uginven/agentgear/actions/workflows/test.yml"><img alt="Tests" src="https://img.shields.io/github/actions/workflow/status/uginven/agentgear/test.yml?branch=main&style=flat-square&label=%E6%B8%AC%E8%A9%A6"></a>
  <img alt="Node 18+" src="https://img.shields.io/badge/node-%3E%3D18-339933?style=flat-square">
  <img alt="零依賴" src="https://img.shields.io/badge/%E4%BE%9D%E8%B3%B4-0-2EA44F?style=flat-square">
  <a href="#授權"><img alt="MIT 授權" src="https://img.shields.io/badge/%E6%8E%88%E6%AC%8A-MIT-blue?style=flat-square"></a>
</p>

<p>
  <a href="#快速開始">快速開始</a> ·
  <a href="#運作方式">運作方式</a> ·
  <a href="#支援的-agent">支援的 agent</a> ·
  <a href="#命令">命令</a> ·
  <a href="#安全">安全</a> ·
  <a href="#常見問題">常見問題</a>
</p>

<br>

<img src=".github/assets/demo.gif" alt="agentgear init -y 與 agentgear sync --all：把 skill、MCP、CLI、全域記憶與規則、plugin 同步到 Claude Code、Codex 和 Antigravity" width="820">

<p><sub><code>agentgear init -y</code> 完成初始設定，再以 <code>agentgear sync --all</code> 同步 skill、MCP、CLI、全域記憶／規則與 plugin。</sub></p>

</div>

---

## 快速開始

### 在終端裡安裝（推薦）

```sh
npx @uginven/agentgear init
```

- 會先把 `@uginven/agentgear` 全域安裝好，之後直接用 `agentgear` 命令，自動同步也不會因 npm 清快取而失效（加 `--no-global` 可略過）。
- 自動找出已安裝的 agent、建立 skill 連結，動手改動現有檔案或共用 plugin 前都會先問你。
- 開啟自動同步後，任何改動幾秒內就會同步到所有 agent。

### 或讓 agent 幫你裝

直接把這句貼給 **Claude Code**、**Codex** 或 **Antigravity**：

```text
幫我設定 agentgear（https://github.com/uginven/agentgear）：先執行 `npx @uginven/agentgear init --plan`，逐一問我裡面的問題，再按我的答案執行 `npx @uginven/agentgear init`。
```

agent 會用自己的原生按鈕一題題問你（`AskUserQuestion`、`request_user_input` 或 `ask_question`），問完照你的選擇執行。

裝好後，每個 agent 都會有 `/agentgear` skill，平時直接說話就能管理：

> *「把這個 MCP server 加給我所有的 agent。」*<br>
> *「我在 Claude Code 裝了個 plugin，幫我同步到 Codex 和 Antigravity。」*<br>
> *「把這條規矩記到全域記憶，讓所有 agent 都照做。」*<br>
> *「為甚麼 Codex 看不到我剛裝的 skill？」*

---

## 運作方式

同時用 Claude Code、Codex 和 Antigravity，每改一樣東西都要做三遍：三個 skill 資料夾、兩種 MCP 設定格式、三套 plugin 命令、三份全域規則與偏好（`CLAUDE.md`／`AGENTS.md`），一星期就對不上。

**agentgear** 只在 `~/.agents/` 保留唯一來源，再透過輕量的系統檔案監看（macOS 用 `launchd`、Linux 用 `systemd`）讓所有 agent 自動保持一致：

```text
~/.agents/                        (唯一來源)
├── skills/       ── symlink ──▶  Claude Code · Codex · Antigravity
├── mcp.json      ── 格式轉換 ──▶  JSON (.claude.json, mcp_config.json) · TOML (config.toml)
├── plugins.json  ── 原生命令 ──▶  claude plugin · codex plugin · agy plugin
├── clis.json     ── 管理區塊 ──▶  CLAUDE.md · AGENTS.md（自動掃描 ~/.local/bin、~/bin）
└── AGENTS.md     ── 管理區塊 ──▶  CLAUDE.md · AGENTS.md（全域記憶與共用規則）
```

| 同步項目 | agentgear 怎麼做 | 解決甚麼問題 |
| --- | --- | --- |
| **Skill** | 從 `~/.agents/skills/` 逐個建 symlink | 改一次處處生效，絕不碰 `.system/` 等 agent 自有資料夾 |
| **MCP server** | 將 `~/.agents/mcp.json`（＋本機 `mcp.local.json`）轉成 JSON 與 TOML | API key 留在本機；各家已有官方 plugin 覆蓋的 server 自動略過 |
| **Plugin** | 依 `~/.agents/plugins.json` 呼叫各家原生 plugin CLI | 絕不直接寫 agent 外掛檔案，絕不代答信任確認 |
| **CLI 告知** | 掃描 `~/.local/bin` 與 `~/bin`，寫入各指示檔的受管理區塊 | 讓 agent 真正知道本機裝了哪些工具，不用每次提醒 |
| **全域記憶與規則** | 把 `~/.agents/AGENTS.md` 同步進各家 `CLAUDE.md`／`AGENTS.md` | 偏好和長期規則寫一次就全體生效；保留各 agent 自己的筆記，不碰私有對話自動記憶 |

> [!NOTE]
> **這不是一個 skill 合集。** agentgear 不會替你裝任何第三方 skill，只附帶一個教 agent 怎麼用它的 `/agentgear` skill。零 npm 依賴、零遙測，只需 Node 18+。

---

## `init` 會問你甚麼

改動 `~/.agents` 以外的任何檔案之前，`init` 最多問你三件事：

1. **搬移散落 skill** — 要不要把原本直接裝在某個 agent 目錄裡的 skill 搬進 `~/.agents/skills/` 並改成連結？
2. **共用 plugin** — 勾選要把哪些已裝的 plugin 共用給其他 agent（plugin 會在每個 agent 裡執行程式，沒經你同意不會自動擴散）。
3. **開啟自動同步** — 要不要裝上系統檔案監看，以後改動自動同步？

在終端裡用方向鍵回答（<kbd>←</kbd> <kbd>→</kbd> 選是／否；plugin 用 <kbd>↑</kbd> <kbd>↓</kbd> ＋ <kbd>空白鍵</kbd> ＋ <kbd>Enter</kbd> 勾選）：

```text
  各代理有 2 個外掛尚未共用。選擇要共用給其他代理的（外掛會在每個代理執行自己的程式碼）：
  （↑ ↓ 移動，空白鍵勾選，a 全選／全不選，Enter 確認）
  ❯ ◉ code-review@my-team (claude-code)
    ◉ release-notes@my-team (claude-code)
```

加 `-y` 會把三題都答「是」；跑 `init --plan` 會以 JSON 印出同樣的問題而不寫入任何檔案（供 agent 透過 `--migrate`、`--share-plugins`、`--auto` 代為設定）。

---

## 支援的 agent

| Agent | Skill | MCP server | 全域記憶／指示檔 | Plugin |
| --- | --- | --- | --- | --- |
| **Claude Code**（桌面版與 CLI） | `~/.claude/skills/` | `~/.claude.json` | `~/.claude/CLAUDE.md` | `claude plugin` |
| **Codex**（ChatGPT 應用程式與 CLI） | 讀 `~/.agents/skills/`；CLI 用 `~/.codex/skills/` | `~/.codex/config.toml` | `~/.codex/AGENTS.md` | `codex plugin` |
| **Antigravity**（應用程式與 `agy` CLI） | `~/.gemini/config/skills/` | `~/.gemini/config/mcp_config.json` | `~/.gemini/config/AGENTS.md` | `agy plugin` |

- 有設定 `$CLAUDE_CONFIG_DIR` 時會同時寫入該路徑與 `~/.claude/`，讓不讀 shell 環境變數的桌面版與 CLI 保持一致。
- `$CODEX_HOME` 在 skill、MCP、指示檔、plugin 與監看程式中皆一併生效。

---

## 日常使用

| 想做甚麼 | 怎麼做 |
| --- | --- |
| 加 skill | 放進 `~/.agents/skills/`，或跑 `npx skills add <repo> -g` |
| 加 MCP server | 編輯 `~/.agents/mcp.json`（機密放 `mcp.local.json`），或跑 `agentgear mcp import` |
| 共用剛裝的 plugin | `agentgear plugin import` |
| 改全域記憶／規則 | 編輯 `~/.agents/AGENTS.md` |
| 同步到第二部電腦 | `agentgear remote init <倉庫>`，再跑 `agentgear remote pull` |
| 檢查哪裡出問題 | `agentgear doctor` |

開了自動同步，檔案一改就會自動送到各 agent（開新對話即可看到）。沒開自動同步的話，手動跑 `agentgear sync`、`agentgear mcp sync` 或 `agentgear plugin sync`。

## 維護與還原

| 命令 | 用途 |
|---|---|
| `agentgear diff` | 預覽五項同步的變更。MCP 只顯示伺服器名稱。 |
| `agentgear sync --all` | 依次同步技能、MCP、CLI、指示及外掛。其中一項失敗，其餘項目仍會執行，整體命令會回傳失敗。 |
| `agentgear doctor [--fix]` | 檢查連結、技能入口及其引用的本機附件。加上 `--fix` 可補回完整技能的缺失連結及清理失效的受管連結。自訂連結與同名資料夾會保留，可加 `--dry-run` 預覽。 |
| `agentgear mcp auto status` | 查看監看路徑、服務狀態、上次成功時間及失敗項目。升級已有的 watcher 後，執行一次 `agentgear mcp auto on` 即可開始記錄。 |
| `agentgear plugin versions [id]` | 比較本機安裝內容及上游版本。 |
| `agentgear plugin update <id> --dry-run` | 預覽已啟用的受管外掛更新。移除旗標後套用並核對內容，ID 格式為 `名稱@marketplace`。 |
| `agentgear backup` / `agentgear backup list` | 建立本機快照或列出快照 ID。 |
| `agentgear restore <id> --dry-run` | 預覽將還原的檔案。移除旗標後會先建立回復快照，再套用變更。 |

快照包括技能檔案、共用設定、技能 lockfile、agentgear 設定、各代理的 MCP 設定及指示檔，可能含有**明文憑證**。預設儲存在 `~/.local/state/agentgear/backups`，亦支援 `XDG_STATE_HOME`。還原會核對原有設定路徑及檔案的 SHA-256，並保留無關檔案。外掛安裝目錄及系統監看服務另行管理。已啟用的 watcher 會按原有設定回應來源變更。

## 命令

| 命令 | 說明 |
| --- | --- |
| `agentgear init` | 偵測 agent、搬移散落 skill、建連結、設定自動同步 |
| `agentgear sync` | 重新連結 skill 並清除失效殘留 |
| `agentgear status` | 查看來源與各 agent 的連結狀態 |
| `agentgear doctor` | 檢查斷鏈、被蓋住的 skill、MCP 連通性與缺少的 plugin |
| `agentgear mcp sync \| import \| status` | 同步或匯入 MCP server |
| `agentgear mcp disable \| enable <agent>` | 在本機停用或重新啟用某個 agent 的 MCP 同步 |
| `agentgear mcp auto on \| off \| status` | 開關或查看系統自動同步 |
| `agentgear plugin import \| sync \| add \| remove \| status` | 透過各家原生 CLI 共用 plugin |
| `agentgear cli list \| sync \| add \| remove` | 將本機 CLI 寫入各 agent 指示檔 |
| `agentgear instructions sync \| status` | 同步 `~/.agents/AGENTS.md` 全域記憶與共用規則 |
| `agentgear remote init \| push \| pull \| status` | 用自己的 git 倉庫在多部電腦間同步 `~/.agents` |

<details>
<summary>全部選項</summary>

| 選項 | 意思 |
| --- | --- |
| `--source <路徑>` | 改用別的來源（skill 為資料夾，MCP 為檔案） |
| `--copy` | 改用複製取代連結（Windows 無連結權限時用）；副本會隨來源更新 |
| `--dry-run` | 只預覽支援的同步、還原或維護操作會改甚麼，不實際寫入 |
| `--lang <en\|zh>` | 輸出語言（或 `AGENTGEAR_LANG`），`init` 會記住 |
| `-y`, `--yes` | `init` 的問題全部答「是」 |
| `--plan` | `init`：以 JSON 印出會問的問題，不寫入任何檔案 |
| `--no-global` | `init`：經 `npx` 執行時不全域安裝 agentgear |
| `--migrate <yes\|no>` `--share-plugins <all\|none\|id,id>` `--auto <yes\|no>` | `init`：直接傳入答案，不出互動選單 |
| `--from <owner/repo>` | `plugin add`：指定 marketplace 來源（GitHub 簡寫、git 網址或本機路徑） |
| `--desc "<文字>"` | `cli add`：為 CLI 加上一行說明 |

</details>

---

## 功能細節

<details>
<summary>Skill — 符號連結、Windows junction 與 <code>--copy</code></summary>

<br>

在各 agent 之間複製 skill 很快就會對不上。agentgear 從 `~/.agents/skills/`（Codex 應用程式原生讀取的位置）逐個建 symlink；Windows 上會用免管理員權限的 NTFS junction，真的建不了還有 `--copy` 追蹤模式，來源一改就會自動刷新副本。

- agent 自有資料夾（例如 Codex 的 `.system/`）絕不會被動到。
- `init` 會問要不要把直接裝在 agent 目錄裡的 skill 搬進來源——只搬移，不刪除。
- 內建的 `/agentgear` skill 會在 `init` 與 `sync` 時複製進來源；升級時自動更新，直到你手動改過或刪掉為止。

</details>

<details>
<summary>MCP server — JSON／TOML 轉換、機密分離與官方 plugin 避讓</summary>

<br>

各家 agent 的 MCP 設定檔路徑和格式都不同，只要在 `~/.agents/mcp.json` 寫一份中立設定：

```json
{
  "mcpServers": {
    "filesystem": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "/path/to/dir"] },
    "context7": { "type": "http", "url": "https://mcp.context7.com/mcp" }
  }
}
```

```sh
agentgear mcp import          # 把各 agent 已有的 server 收進來
agentgear mcp sync --dry-run  # 先看會寫到哪裡
agentgear mcp sync            # 寫成各家自己的 JSON / TOML 格式
```

- **不覆寫自有與內建設定**：Codex 內建項目（`node_repl`、`computer-use`、`cua_repl`、`openaiDeveloperDocs`）及你手動寫的不同設定絕不會被覆寫或刪除。
- **不撞官方 plugin**：某個 agent 已經有官方 plugin 提供同一服務（如 Codex 的 `notion`）時，只對那個 agent 略過。
- **連通性檢查**：`agentgear doctor` 會先測試來源裡的 HTTP MCP server，提早發現失效網址。

> [!WARNING]
> 若要用 git 跨機同步，切勿把 API key 或 token 寫在 `~/.agents/mcp.json`。請把機密放在 `~/.agents/mcp.local.json`（自動加入 `.gitignore` 並受自動同步監看），同步時會逐個 server 合併，且永不印出 `env` 值。

</details>

<details>
<summary>Plugin — 原生命令安裝、手動確認共用與信任把關</summary>

<br>

plugin 把 skill、MCP server、hook 和命令打包在一起。agentgear 從不直接寫入各 agent 的 plugin 檔案，只維護 `~/.agents/plugins.json` 並呼叫各家自己的 CLI：

```sh
agentgear plugin import                 # 共用各 agent 已經裝好的 plugin
agentgear plugin import <id> <id>       # 只共用指定這幾個
agentgear plugin add <plugin@marketplace> --from <owner/repo>
agentgear plugin sync                   # 在每個 agent 安裝清單上的 plugin
agentgear plugin status                 # 查看各 agent 已裝／缺少／未共用狀態
```

- Claude 格式的 plugin 三家都能用：Codex 直接加入 Claude 格式 marketplace，`agy` 則從 `~/.cache/agentgear` 的本機 clone 安裝。Codex 自家的 OpenAI marketplace 只留在 Codex。
- **絕不擅自擴散**：你在單一 agent 裝的 plugin，未執行 `plugin import` 前不會同步到其他家。
- **安全移除**：從清單刪掉時，只會卸載由 agentgear 安裝的副本。
- **信任權歸你**：需要確認才能安裝的 plugin 會直接報給你，由你親自在該 agent 裡確認——絕不自動傳 `-y`。
- 網路較慢或大型 marketplace 可透過 `AGENTGEAR_PLUGIN_TIMEOUT_MS`（毫秒）調高預設 5 分鐘上限。

</details>

<details>
<summary>CLI 告知 — 讓 agent 知道本機有哪些命令列工具</summary>

<br>

在 `PATH` 上的 CLI 雖然跑得到，但沒寫進指示檔，agent 就不知道它存在。agentgear 會掃描 `~/.local/bin` 與 `~/bin`，搭配 `~/.agents/clis.json` 的說明，寫成受管理區塊放進各 agent 的指示檔：

```sh
agentgear cli list                                  # 查看會列出哪些工具
agentgear cli add yt-dlp --desc "影片下載器"          # 加上一行說明
agentgear cli remove some-tool                      # 隱藏某個工具
agentgear cli sync                                  # 更新各指示檔
```

備份檔（如 `*.old`、`*.bak`）與斷掉的連結會自動略過。

</details>

<details>
<summary>全域記憶與規則 — 一份 <code>AGENTS.md</code> 管全部 agent</summary>

<br>

把偏好、語言習慣、工作流程和長期規則寫在 `~/.agents/AGENTS.md`，agentgear 會以受管理區塊同步進各家啟動時讀取的檔案（`~/.claude/CLAUDE.md`、`~/.codex/AGENTS.md`、`~/.gemini/config/AGENTS.md`）：

```sh
agentgear instructions sync     # 更新每個 agent 的指示檔
agentgear instructions status   # 檢查哪些 agent 已是最新
```

- **保留個別筆記**：區塊外寫給單一 agent 的內容原封不動。
- **同步範圍**：只同步你寫在 `~/.agents/AGENTS.md` 裡的長期規則與全域記憶，不會碰各家私有的自動記憶或專案對話記憶（例如 Claude Code 的 `~/.claude/projects/*/memory/`）。
- **乾淨移除**：刪掉 `~/.agents/AGENTS.md` 後，下次同步會自動清走各處的共用區塊。

</details>

<details>
<summary>第二部電腦 — 帶機密閘門的 git 同步</summary>

<br>

所有來源檔都在 `~/.agents/` 裡，只要用你自己的 git 倉庫就能在多部電腦間保持一致：

```sh
# 第一部電腦
agentgear remote init git@github.com:you/my-agents.git
agentgear remote push

# 第二部電腦
agentgear remote init git@github.com:you/my-agents.git
agentgear remote pull
agentgear init
```

- **機密閘門**：只要 `~/.agents/mcp.json` 還留有 `env` 或 `headers` 值，`remote push` 就會拒絕推送，提醒你移入 `mcp.local.json`。
  Codex 設定使用的 `http_headers` 欄位亦會接受同一項檢查。
- **拉完即同步**：開著自動同步的話，拉下來的新檔案會自動套用到每個 agent。
- **只接受快轉**：兩邊分岔時會乾脆停住，不製造意外的 merge commit。

</details>

---

## 安全

- **不是它建的不刪** — 只替換自己的 symlink 與追蹤中的 `--copy` 副本。
- **不覆寫手寫與內建設定** — 管理區塊原地更新，用戶自有 MCP 與 agent 內建項目一概不動。
- **改前必備份** — 每次寫入前都先留時間戳備份（`<檔案>.asl-backup-<時間>`，保留最近 3 份）。
- **外掛走原生命令、不代簽信任** — 不碰 agent 外掛內部檔，也不幫你按確認。
- **零遙測** — 只有 `doctor` 探測 HTTP MCP、原生 plugin 下載、`remote` 跑 git 以及 `npx` 安裝時才會連網。

---

## 系統需求、更新與解除安裝

- **系統需求**：Node 18+（零 npm 依賴）。自動同步支援 macOS（`launchd`）與 Linux（`systemd`）；Windows 可手動執行同步命令（plugin 共用目前僅支援 macOS／Linux）。只有 `remote` 需要 git。
- **更新**：
  ```sh
  npm install -g @uginven/agentgear@latest
  agentgear sync   # 一併更新附帶的 /agentgear skill
  ```
- **解除安裝**：
  ```sh
  agentgear mcp auto off
  npm uninstall -g @uginven/agentgear
  ```
  你的 skill 會完整留在 `~/.agents/skills/`，現有連結與已同步設定都照常保留。

---

## 常見問題

<details>
<summary>支援 Cursor 嗎？</summary>

<br>

agentgear 同步的是 agent 本身，不是編輯器。如果在 Cursor（或 VS Code）裡使用 Claude Code、Codex 或 Antigravity，它們都會直接跟著同步好的設定走；Cursor 自帶的助手不會被更動。

</details>

<details>
<summary>怎麼加入其他 agent？</summary>

<br>

在 `src/registry.js` 新增一項，填上它的 skill 目錄、設定檔路徑與需保護的內建項目即可。歡迎發 PR。

</details>

## 授權

[MIT](LICENSE)
