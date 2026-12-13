<div align="center">

# agentgear

**给你所有编程 Agent 的同一套装备。**<br>
从 `~/.agents` 自动同步 Skill、插件、MCP 服务器和本机 CLI 到 **Claude Code**、**Codex** 和 **Antigravity**，无需逐个 Agent 安装、更新与同步。<br>
同时同步各家全局记忆与规则（`CLAUDE.md`／`AGENTS.md`），偏好与工作规范修改一次即全部同步，无需逐一向各 Agent 重新说明。

[English](README.md) · [繁體中文](README.zh-Hant.md) · **简体中文**

<p>
  <a href="https://www.npmjs.com/package/@uginven/agentgear"><img alt="npm" src="https://img.shields.io/npm/v/@uginven/agentgear?style=flat-square&color=E8553A&label=npm"></a>
  <a href="https://github.com/uginven/agentgear/actions/workflows/test.yml"><img alt="Tests" src="https://img.shields.io/github/actions/workflow/status/uginven/agentgear/test.yml?branch=main&style=flat-square&label=%E6%B5%8B%E8%AF%95"></a>
  <img alt="Node 18+" src="https://img.shields.io/badge/node-%3E%3D18-339933?style=flat-square">
  <img alt="零依赖" src="https://img.shields.io/badge/%E4%BE%9D%E8%B5%96-0-2EA44F?style=flat-square">
  <a href="#授权"><img alt="MIT 协议" src="https://img.shields.io/badge/%E6%8E%88%E6%9D%83-MIT-blue?style=flat-square"></a>
</p>

<p>
  <a href="#快速开始">快速开始</a> ·
  <a href="#工作方式">工作方式</a> ·
  <a href="#支持的-agent">支持的 Agent</a> ·
  <a href="#命令">命令</a> ·
  <a href="#安全">安全</a> ·
  <a href="#常见问题">常见问题</a>
</p>

<br>

<img src=".github/assets/demo.gif" alt="agentgear init -y 与 agentgear sync --all：把 Skill、MCP、CLI、全局记忆与规则、插件同步到 Claude Code、Codex 和 Antigravity" width="820">

<p><sub><code>agentgear init -y</code> 完成初始配置，再以 <code>agentgear sync --all</code> 同步 Skill、MCP、CLI、全局记忆／规则与插件。</sub></p>

</div>

---

## 快速开始

### 在终端里安装（推荐）

```sh
npx @uginven/agentgear init
```

- 会先把 `@uginven/agentgear` 全局安装好，之后直接用 `agentgear` 命令，自动同步也不会因为 npm 清缓存而失效（加 `--no-global` 可跳过）。
- 自动找出已安装的 Agent、建立 Skill 软链接，改动现有文件或共用插件前都会先问你。
- 开启自动同步后，任何改动几秒内就会同步到所有 Agent。

### 或让 Agent 帮你装

直接把这句贴给 **Claude Code**、**Codex** 或 **Antigravity**：

```text
帮我设置 agentgear（https://github.com/uginven/agentgear）：先执行 `npx @uginven/agentgear init --plan`，逐一问我里面的问题，再按我的答案执行 `npx @uginven/agentgear init`。
```

Agent 会用自己的原生按钮一题题问你（`AskUserQuestion`、`request_user_input` 或 `ask_question`），问完照你的选择执行。

装好后，每个 Agent 都会有 `/agentgear` Skill，平时直接说话就能管理：

> *“把这个 MCP 服务器加给我所有的 Agent。”*<br>
> *“我在 Claude Code 里装了个插件，帮我同步到 Codex 和 Antigravity。”*<br>
> *“把这条规矩记到全局记忆，让所有 Agent 都照做。”*<br>
> *“为什么 Codex 看不到我刚装的 Skill？”*

---

## 工作方式

同时用 Claude Code、Codex 和 Antigravity，每改一样东西都得做三遍：三个 Skill 文件夹、两种 MCP 配置格式、三套插件命令、三份全局规则与偏好（`CLAUDE.md`／`AGENTS.md`），用不了一星期就对不上。

**agentgear** 只在 `~/.agents/` 保留唯一来源，再通过轻量的系统文件监听（macOS 用 `launchd`、Linux 用 `systemd`）让所有 Agent 自动保持一致：

```text
~/.agents/                        (唯一来源)
├── skills/       ── 软链接   ──▶  Claude Code · Codex · Antigravity
├── mcp.json      ── 格式转换 ──▶  JSON (.claude.json, mcp_config.json) · TOML (config.toml)
├── plugins.json  ── 原生命令 ──▶  claude plugin · codex plugin · agy plugin
├── clis.json     ── 管理区块 ──▶  CLAUDE.md · AGENTS.md（自动扫描 ~/.local/bin、~/bin）
└── AGENTS.md     ── 管理区块 ──▶  CLAUDE.md · AGENTS.md（全局记忆与共用规则）
```

| 同步项目 | agentgear 怎么做 | 解决什么问题 |
| --- | --- | --- |
| **Skill** | 从 `~/.agents/skills/` 逐个建软链接 | 改一次处处生效，绝不碰 `.system/` 等 Agent 自有文件夹 |
| **MCP 服务器** | 将 `~/.agents/mcp.json`（＋本机 `mcp.local.json`）转成 JSON 与 TOML | API Key 留在本机；各家已有官方插件覆盖的服务器自动跳过 |
| **插件** | 依 `~/.agents/plugins.json` 调用各家原生插件 CLI | 绝不直接写 Agent 插件文件，绝不代答信任确认 |
| **CLI 告知** | 扫描 `~/.local/bin` 与 `~/bin`，写入各指示文件的受管理区块 | 让 Agent 真正知道本机装了哪些工具，不用每次提醒 |
| **全局记忆与规则** | 把 `~/.agents/AGENTS.md` 同步进各家 `CLAUDE.md`／`AGENTS.md` | 偏好和长期规则写一次就全部生效；保留各 Agent 自己的笔记，不碰私有对话自动记忆 |

> [!NOTE]
> **这不是一个 Skill 合集。** agentgear 不会替你装任何第三方 Skill，只附带一个教 Agent 怎么用它的 `/agentgear` Skill。零 npm 依赖、零遥测，只需 Node 18+。

---

## `init` 会问你什么

改动 `~/.agents` 以外的任何文件之前，`init` 最多问你三件事：

1. **迁移散落 Skill** — 要不要把原本直接装在某个 Agent 目录里的 Skill 搬进 `~/.agents/skills/` 并改成软链接？
2. **共用插件** — 勾选要把哪些已装的插件共用给其他 Agent（插件会在每个 Agent 里执行代码，没经你同意不会自动扩散）。
3. **开启自动同步** — 要不要装上系统文件监听，以后改动自动同步？

在终端里用方向键回答（<kbd>←</kbd> <kbd>→</kbd> 选是／否；插件用 <kbd>↑</kbd> <kbd>↓</kbd> ＋ <kbd>空格</kbd> ＋ <kbd>Enter</kbd> 勾选）：

```text
  各代理有 2 個外掛尚未共用。選擇要共用給其他代理的（外掛會在每個代理執行自己的程式碼）：
  （↑ ↓ 移動，空白鍵勾選，a 全選／全不選，Enter 確認）
  ❯ ◉ code-review@my-team (claude-code)
    ◉ release-notes@my-team (claude-code)
```

<sub>命令行的中文输出目前只有繁体。</sub>

加 `-y` 会把三题都答“是”；跑 `init --plan` 会以 JSON 打印同样的问题而不写入任何文件（供 Agent 通过 `--migrate`、`--share-plugins`、`--auto` 代为配置）。

---

## 支持的 Agent

| Agent | Skill | MCP 服务器 | 全局记忆／指示文件 | 插件 |
| --- | --- | --- | --- | --- |
| **Claude Code**（桌面版与 CLI） | `~/.claude/skills/` | `~/.claude.json` | `~/.claude/CLAUDE.md` | `claude plugin` |
| **Codex**（ChatGPT 应用与 CLI） | 读 `~/.agents/skills/`；CLI 用 `~/.codex/skills/` | `~/.codex/config.toml` | `~/.codex/AGENTS.md` | `codex plugin` |
| **Antigravity**（应用与 `agy` CLI） | `~/.gemini/config/skills/` | `~/.gemini/config/mcp_config.json` | `~/.gemini/config/AGENTS.md` | `agy plugin` |

- 设置了 `$CLAUDE_CONFIG_DIR` 时会同时写入该路径与 `~/.claude/`，让不读 shell 环境变量的桌面版与 CLI 保持一致。
- `$CODEX_HOME` 在 Skill、MCP、指示文件、插件与监听程序中均同步生效。

---

## 日常使用

| 想做什么 | 怎么做 |
| --- | --- |
| 加 Skill | 放进 `~/.agents/skills/`，或跑 `npx skills add <repo> -g` |
| 加 MCP 服务器 | 编辑 `~/.agents/mcp.json`（机密放 `mcp.local.json`），或跑 `agentgear mcp import` |
| 共用刚装的插件 | `agentgear plugin import` |
| 改全局记忆／规则 | 编辑 `~/.agents/AGENTS.md` |
| 同步到第二台电脑 | `agentgear remote init <仓库>`，再跑 `agentgear remote pull` |
| 检查哪里出问题 | `agentgear doctor` |

开了自动同步，文件一改就会自动送到各 Agent（开新会话即可看到）。没开自动同步的话，手动跑 `agentgear sync`、`agentgear mcp sync` 或 `agentgear plugin sync`。

## 维护与还原

| 命令 | 用途 |
| --- | --- |
| `agentgear diff` | 预览五项同步的变更。MCP 只显示服务器名称。 |
| `agentgear sync --all` | 依次同步 Skill、MCP、CLI、指示与插件。其中一项失败，其余项目仍会执行，整体命令返回非零状态。 |
| `agentgear doctor [--fix]` | 检查链接、Skill 入口及其引用的本机附件。加上 `--fix` 可补回完整 Skill 的缺失链接并清理失效的受管链接。自定义链接与同名文件夹会保留，可加 `--dry-run` 预览。 |
| `agentgear mcp auto status` | 查看监听路径、服务状态、上次成功时间与失败项目。升级已有 watcher 后，执行一次 `agentgear mcp auto on` 即可开始记录。 |
| `agentgear plugin versions [id]` | 比较本机安装内容与上游版本。 |
| `agentgear plugin update <id> --dry-run` | 预览已启用的受管插件更新。移除参数后应用并核对内容，ID 格式为 `名称@marketplace`。 |
| `agentgear backup` / `agentgear backup list` | 创建本机快照或列出快照 ID。 |
| `agentgear restore <id> --dry-run` | 预览将还原的文件。移除参数后会先创建恢复快照，再应用变更。 |

快照包含 Skill 文件、共用配置、Skill lockfile、agentgear 配置、各 Agent 的 MCP 配置与指示文件，可能含有**明文凭据**。默认保存在 `~/.local/state/agentgear/backups`，也支持 `XDG_STATE_HOME`。还原会核对原有路径与文件 SHA-256，并保留无关文件。插件安装目录与系统监听服务另行管理。已启用的 watcher 会按原有配置响应来源变更。

## 命令

| 命令 | 说明 |
| --- | --- |
| `agentgear init` | 检测 Agent、迁移散落 Skill、建链接、配置自动同步 |
| `agentgear sync` | 重新链接 Skill 并清理失效残留 |
| `agentgear status` | 查看来源与各 Agent 的链接状态 |
| `agentgear doctor` | 检查失效链接、被覆盖的 Skill、MCP 连通性与缺失的插件 |
| `agentgear mcp sync \| import \| status` | 同步或导入 MCP 服务器 |
| `agentgear mcp disable \| enable <agent>` | 在本机停用或重新启用某个 Agent 的 MCP 同步 |
| `agentgear mcp auto on \| off \| status` | 开关或查看系统自动同步 |
| `agentgear plugin import \| sync \| add \| remove \| status` | 通过各家原生 CLI 共用插件 |
| `agentgear cli list \| sync \| add \| remove` | 将本机 CLI 写入各 Agent 指示文件 |
| `agentgear instructions sync \| status` | 同步 `~/.agents/AGENTS.md` 全局记忆与共用规则 |
| `agentgear remote init \| push \| pull \| status` | 用自己的 git 仓库在多台电脑间同步 `~/.agents` |

<details>
<summary>全部参数</summary>

| 参数 | 意思 |
| --- | --- |
| `--source <路径>` | 改用别的来源（Skill 为文件夹，MCP 为文件） |
| `--copy` | 改用复制取代链接（Windows 无链接权限时用）；副本会随来源更新 |
| `--dry-run` | 只预览支持的同步、还原或维护操作会改什么，不实际写入 |
| `--lang <en\|zh>` | 输出语言（或 `AGENTGEAR_LANG`），`init` 会记住 |
| `-y`, `--yes` | `init` 的问题全部答“是” |
| `--plan` | `init`：以 JSON 打印会问的问题，不写入任何文件 |
| `--no-global` | `init`：经 `npx` 执行时不全局安装 agentgear |
| `--migrate <yes\|no>` `--share-plugins <all\|none\|id,id>` `--auto <yes\|no>` | `init`：直接传入答案，不出交互菜单 |
| `--from <owner/repo>` | `plugin add`：指定 marketplace 来源（GitHub 简写、git 地址或本机路径） |
| `--desc "<文字>"` | `cli add`：为 CLI 加上一行说明 |

</details>

---

## 功能细节

<details>
<summary>Skill — 软链接、Windows junction 与 <code>--copy</code></summary>

<br>

在各 Agent 之间复制 Skill 很快就会对不上。agentgear 从 `~/.agents/skills/`（Codex 应用原生读取的位置）逐个建软链接；Windows 上会用免管理员权限的 NTFS junction，实在建不了还有 `--copy` 追踪模式，来源一改就会自动刷新副本。

- Agent 自有文件夹（比如 Codex 的 `.system/`）绝不会被改动。
- `init` 会问要不要把直接装在 Agent 目录里的 Skill 搬进来源——只移动，不删除。
- 内置的 `/agentgear` Skill 会在 `init` 与 `sync` 时复制进来源；升级时自动更新，直到你手动改过或删掉为止。

</details>

<details>
<summary>MCP 服务器 — JSON／TOML 转换、机密分离与官方插件避让</summary>

<br>

各家 Agent 的 MCP 配置文件路径和格式都不同，只要在 `~/.agents/mcp.json` 写一份中立配置：

```json
{
  "mcpServers": {
    "filesystem": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "/path/to/dir"] },
    "context7": { "type": "http", "url": "https://mcp.context7.com/mcp" }
  }
}
```

```sh
agentgear mcp import          # 把各 Agent 已有的服务器收进来
agentgear mcp sync --dry-run  # 先看会写到哪里
agentgear mcp sync            # 写成各家自己的 JSON / TOML 格式
```

- **不覆盖自有与内置配置**：Codex 内置项（`node_repl`、`computer-use`、`cua_repl`、`openaiDeveloperDocs`）及你手写的不同配置绝不会被覆盖或删除。
- **不撞官方插件**：某个 Agent 已经有官方插件提供同一服务（如 Codex 的 `notion`）时，只对那个 Agent 跳过。
- **连通性检查**：`agentgear doctor` 会先测试来源里的 HTTP MCP 服务器，提早发现失效地址。

> [!WARNING]
> 如果要用 git 跨机同步，切勿把 API Key 或 Token 写在 `~/.agents/mcp.json`。请把机密放在 `~/.agents/mcp.local.json`（自动加入 `.gitignore` 并受自动同步监听），同步时会逐个服务器合并，且永不打印 `env` 值。

</details>

<details>
<summary>插件 — 原生命令安装、手动确认共用与信任把关</summary>

<br>

插件把 Skill、MCP 服务器、hook 和命令打包在一起。agentgear 从不直接写入各 Agent 的插件文件，只维护 `~/.agents/plugins.json` 并调用各家自己的 CLI：

```sh
agentgear plugin import                 # 共用各 Agent 已经装好的插件
agentgear plugin import <id> <id>       # 只共用指定这几个
agentgear plugin add <插件@marketplace> --from <owner/repo>
agentgear plugin sync                   # 在每个 Agent 安装清单上的插件
agentgear plugin status                 # 查看各 Agent 已装／缺失／未共用状态
```

- Claude 格式的插件三家都能用：Codex 直接加入 Claude 格式 marketplace，`agy` 则从 `~/.cache/agentgear` 的本地 clone 安装。Codex 自家的 OpenAI marketplace 只留在 Codex。
- **绝不擅自扩散**：你在单一 Agent 装的插件，未执行 `plugin import` 前不会同步到其他家。
- **安全移除**：从清单删掉时，只会卸载由 agentgear 安装的副本。
- **信任权归你**：需要确认才能安装的插件会直接报给你，由你亲自在对应 Agent 里确认——绝不自动传 `-y`。
- 网络较慢或大型 marketplace 可通过 `AGENTGEAR_PLUGIN_TIMEOUT_MS`（毫秒）调高默认 5 分钟上限。

</details>

<details>
<summary>CLI 告知 — 让 Agent 知道本机有哪些命令行工具</summary>

<br>

在 `PATH` 上的 CLI 虽然跑得了，但没写进指示文件，Agent 就不知道它存在。agentgear 会扫描 `~/.local/bin` 与 `~/bin`，搭配 `~/.agents/clis.json` 的说明，写成受管理区块放进各 Agent 的指示文件：

```sh
agentgear cli list                                  # 查看会列出哪些工具
agentgear cli add yt-dlp --desc "视频下载器"          # 加上一行说明
agentgear cli remove some-tool                      # 隐藏某个工具
agentgear cli sync                                  # 更新各指示文件
```

备份文件（如 `*.old`、`*.bak`）与失效链接会自动跳过。

</details>

<details>
<summary>全局记忆与规则 — 一份 <code>AGENTS.md</code> 管全部 Agent</summary>

<br>

把偏好、语言习惯、工作流程和长期规则写在 `~/.agents/AGENTS.md`，agentgear 会以受管理区块同步进各家启动时读取的文件（`~/.claude/CLAUDE.md`、`~/.codex/AGENTS.md`、`~/.gemini/config/AGENTS.md`）：

```sh
agentgear instructions sync     # 更新每个 Agent 的指示文件
agentgear instructions status   # 检查哪些 Agent 已是最新
```

- **保留各自笔记**：区块外写给单个 Agent 的内容原样保留。
- **同步范围**：只同步你写在 `~/.agents/AGENTS.md` 里的长期规则与全局记忆，不会碰各家私有的自动记忆或项目对话记忆（例如 Claude Code 的 `~/.claude/projects/*/memory/`）。
- **干净移除**：删掉 `~/.agents/AGENTS.md` 后，下次同步会自动清走各处的共用区块。

</details>

<details>
<summary>第二台电脑 — 带机密闸门的 git 同步</summary>

<br>

所有来源文件都在 `~/.agents/` 里，只要用你自己的 git 仓库就能在多台电脑间保持一致：

```sh
# 第一台电脑
agentgear remote init git@github.com:you/my-agents.git
agentgear remote push

# 第二台电脑
agentgear remote init git@github.com:you/my-agents.git
agentgear remote pull
agentgear init
```

- **机密闸门**：只要 `~/.agents/mcp.json` 还留有 `env` 或 `headers` 值，`remote push` 就会拒绝推送，提醒你移入 `mcp.local.json`。
  Codex 配置中的 `http_headers` 字段也会接受同一项检查。
- **拉完即同步**：开着自动同步的话，拉下来的新文件会自动套用到每个 Agent。
- **只接受快进**：两边分叉时会干脆停住，不制造意外的 merge commit。

</details>

---

## 安全

- **不是它建的不删** — 只替换自己的软链接与追踪中的 `--copy` 副本。
- **不覆盖手写与内置配置** — 管理区块原地更新，用户自有 MCP 与 Agent 内置项一概不动。
- **改前必备份** — 每次写入前都先留时间戳备份（`<文件>.asl-backup-<时间>`，保留最近 3 份）。
- **插件走原生命令、不代签信任** — 不碰 Agent 插件内部文件，也不帮你按确认。
- **零遥测** — 只有 `doctor` 探测 HTTP MCP、原生插件下载、`remote` 跑 git 以及 `npx` 安装时才会联网。

---

## 系统要求、更新与卸载

- **系统要求**：Node 18+（零 npm 依赖）。自动同步支持 macOS（`launchd`）与 Linux（`systemd`）；Windows 可手动执行同步命令（插件共用目前仅支持 macOS／Linux）。只有 `remote` 需要 git。
- **更新**：
  ```sh
  npm install -g @uginven/agentgear@latest
  agentgear sync   # 一并更新附带的 /agentgear Skill
  ```
- **卸载**：
  ```sh
  agentgear mcp auto off
  npm uninstall -g @uginven/agentgear
  ```
  你的 Skill 会完整留在 `~/.agents/skills/`，现有链接与已同步配置都照常保留。

---

## 常见问题

<details>
<summary>支持 Cursor 吗？</summary>

<br>

agentgear 同步的是 Agent 本身，不是编辑器。如果在 Cursor（或 VS Code）里使用 Claude Code、Codex 或 Antigravity，它们都会直接跟着同步好的配置走；Cursor 自带的助手不会被改动。

</details>

<details>
<summary>怎么加入其他 Agent？</summary>

<br>

在 `src/registry.js` 新增一项，填上它的 Skill 目录、配置文件路径与需保护的内置项即可。欢迎提 PR。

</details>

## 授权

[MIT](LICENSE)
