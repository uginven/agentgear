import { loadConfig } from './core.js';

/**
 * Bilingual messages: English (en) and Traditional Chinese / written standard (zh).
 * Every entry is a function `(vars) => string` for uniform interpolation.
 */

const M = {
  en: {
    noPreview: () => `This command does not support --dry-run. No changes made.`,
    sWrong: ({ n }) => `${n} wrong target`,
    dWrong: ({ id, name }) => `${id}: "${name}" points to another location (left untouched)`,
    dMissing: ({ id, name }) => `${id}: skill link "${name}" missing or blocked by a file`,
    dFixed: ({ id, name }) => `${id}: restored missing skill "${name}"`,
    dPruned: ({ id, name }) => `${id}: removed stale managed link "${name}"`,
    pLastFailed: () => 'Previous plugin sync failed. Run agentgear plugin sync to retry.',
    allNoMcp: () => `MCP: no source configured (skipped).`,
    stageFailed: () => `The command failed. See its diagnostic above or in the watcher log.`,
    allFailed: ({ names }) => `Sync failed for: ${names}`,
    rPrivateTracked: ({ names }) => `Refusing to publish protected files in the Git index or history: ${names}. Review the repository before retrying.`,
    rCommandFailed: ({ code }) => `Git command failed (exit ${code}). Check the branch, remote and access; retry after correcting the problem.`,
    watchPathsLabel: () => `Watch paths`,
    watchLast: () => `Last run`,
    watchSuccess: () => `Last successful sync`,
    watchUnknown: () => `No recorded run`,
    watchLegacy: () => `The installed job differs from the current settings. Run agentgear mcp auto on to refresh it.`,
    watchInactive: () => `The job is configured, but the service manager did not confirm it is active.`,
    watchPreview: ({ action }) => `Would ${action} automatic sync.`,
    watchFailed: () => `Watcher activation failed. Check your user service manager.`,
    // Local settings snapshots
    bUsage: () => 'Usage: agentgear backup [list] [--dry-run]',
    bRestoreUsage: () => 'Usage: agentgear restore <id from backup list> [--dry-run]',
    bUnsafe: () => 'Stopped at an unsafe path. Check for symlinks, special files or overlapping backup and source directories.',
    bInvalid: () => 'Snapshot missing or damaged. Check the ID with agentgear backup list.',
    bChanged: () => 'A file changed during recovery. Review the current files and preview the restore again.',
    bProfile: () => 'The snapshot belongs to a different home, skill store or agent profile. Select the original paths and retry.',
    bRollbackFailed: () => 'Recovery needs attention. Review the pre-restore snapshot shown above.',
    bError: ({ code }) => `Snapshot operation failed (${code}).`,
    bEmpty: () => 'No local snapshots yet.',
    bPreview: ({ n }) => `Would back up ${n} file(s).`,
    bSaved: ({ id, n, dir }) => `Saved ${n} file(s) in ${dir}\n${id}`,
    bPrivate: () => 'The local snapshot contains plain-text settings and may include credentials.',
    bPlan: ({ n }) => `Would restore ${n} file change(s).`,
    bUnchanged: () => 'All snapshot files already match.',
    bUndo: ({ id }) => `Pre-restore snapshot: ${id}`,
    bRestored: ({ id, n }) => `Restored ${n} file change(s) from ${id}.`,
    // init
    initTitle: () => 'agentgear · init',
    sourceOfTruth: () => 'Source of truth',
    cannotSymlink: () =>
      'This platform cannot create symlinks. Re-run with --copy to copy skills instead.',
    detected: () => 'Detected agents:',
    tagSource: () => '(source — read directly)',
    tagNotFound: () => '(not found)',
    foundStray: () => 'Found skills installed directly in agent dirs:',
    move: () => 'move',
    dedup: () => 'dedup',
    inSourceAlready: () => 'already in source',
    migratePrompt: () => 'Fold these into the source and replace with links?',
    yes: () => 'Yes',
    badAnswer: ({ flag, value }) => `${flag} takes yes or no, not "${value}".`,
    gInstalling: ({ version }) => `Installing agentgear ${version} globally, so automatic sync and the \`agentgear\` command keep working…`,
    gInstalled: ({ path }) => `✓ installed globally (${path})`,
    gFailed: ({ err }) =>
      `Couldn't install globally (${err}). Run \`npm install -g @uginven/agentgear\` yourself; until then automatic sync runs the copy in npx's cache, which npm may clear.`,
    no: () => 'No',
    confirmHint: () => '(←/→ choose, Enter to confirm, or press y / n)',
    pickHint: () => '(↑/↓ move, space toggles, a: all / none, Enter to confirm)',
    migrated: () => '✓ migrated into source',
    skippedMigration: () => 'skipped migration (these stay as separate copies)',
    noLinkable: () =>
      'No other agent to link skills into yet — only the source was found. The config is still saved, so sync and the other pillars work; run init again once another agent is installed.',
    linking: () => 'Linking:',
    done: ({ n, m }) => `Done. ${n} skill(s) shared across ${m} agent(s).`,
    configSaved: ({ path }) => `Config saved to ${path}`,
    nextStep: ({ src }) =>
      `Next: install new skills into ${src}, then run agentgear sync.`,
    // relink words
    wLinked: ({ n }) => `+${n} linked`,
    wRepointed: ({ n }) => `~${n} repointed`,
    wCopied: ({ n }) => `${n} copied`,
    wRefreshed: ({ n }) => `~${n} copies refreshed`,
    wPruned: ({ n }) => `-${n} pruned`,
    wKept: ({ n }) => `${n} kept (agent-owned)`,
    wLegacyPruned: ({ n, dir }) => `-${n} old links removed from ${dir}`,
    wUpToDate: () => 'up to date',
    bundledInstalled: () => '+ agentgear skill added to the source — every agent can use it (in Claude Code: /agentgear)',
    bundledUpdated: () => '~ agentgear skill updated to this version',
    // sync
    syncTitle: () => 'agentgear · sync',
    noConfig: () => 'No config found. Run `agentgear init` first.',
    sourceNotFound: ({ src }) => `Source not found: ${src}`,
    sourceLabel: () => 'Source',
    synced: ({ n, m }) => `Synced. ${n} skill(s) across ${m} agent(s).`,
    // status
    statusTitle: () => 'agentgear · status',
    srcMissing: () => '⚠ source directory does not exist yet',
    skillsCount: ({ n }) => `(${n} skills)`,
    sourceRead: () => 'source (read directly)',
    notInstalled: () => 'not installed',
    sLinked: ({ n }) => `${n} linked`,
    sMissing: ({ n }) => `${n} missing`,
    sDangling: ({ n }) => `${n} dangling`,
    sOwnCopy: ({ n }) => `${n} own-copy`,
    sCopied: ({ n }) => `${n} copied`,
    sStale: ({ n }) => `${n} outdated copy`,
    sOrphan: ({ n }) => `${n} left over`,
    // doctor
    doctorTitle: () => 'agentgear · doctor',
    dCanSymlink: () => 'platform can create symlinks',
    dCannotSymlink: () => 'platform cannot create symlinks — use --copy',
    dConfig: ({ path }) => `config present (${path})`,
    dNoConfig: () => 'no config yet — run `init`',
    dSourceOk: ({ src, n }) => `source exists: ${src} (${n} skills)`,
    dSourceMissing: ({ src }) => `source missing: ${src}`,
    dDangling: ({ id, name }) => `${id}: dangling link "${name}"`,
    dOrphan: ({ id, name }) =>
      `${id}: "${name}" is left over from a skill no longer in the source — run \`agentgear sync\` to remove it`,
    dStaleCopy: ({ id, name }) =>
      `${id}: copy of "${name}" is older than the source — run \`agentgear sync\` to refresh it`,
    dShadow: ({ id, name }) =>
      `${id}: real folder "${name}" shadows the shared skill (not linked)`,
    dProtected: ({ id, name }) => `${id}: protected "${name}" present and untouched`,
    dLegacyLinks: ({ id, n, dir }) =>
      `${id}: ${n} links still in the old location ${dir}, which the agent does not read — run \`agentgear sync\` to move them`,
    dMcpReachable: ({ name, status }) => `mcp "${name}": server responds (HTTP ${status})`,
    dMcpUnreachable: ({ name, err }) =>
      `mcp "${name}": unreachable (${err}) — agents will fail to connect; check the URL/auth`,
    dMcpStdio: ({ name }) => `mcp "${name}": stdio server — liveness not tested`,
    dAllGood: () => 'All good.',
    dIssues: ({ n }) => `${n} issue(s) found. Run agentgear sync to repair links.`,
    // mcp
    mSyncTitle: () => 'agentgear · mcp sync',
    mStatusTitle: () => 'agentgear · mcp status',
    mImportTitle: () => 'agentgear · mcp import',
    mNoSource: ({ path }) =>
      `No MCP source found at ${path}. Create it, or run \`agentgear mcp import\` to seed it from existing agents.`,
    mInvalidSource: ({ path }) => `${path} is not valid JSON or contains an invalid MCP definition. No changes made.`,
    mSrcMissing: () => '⚠ MCP source file does not exist yet (run `mcp import` to seed it)',
    mServersCount: ({ n }) => `(${n} servers)`,
    mDryRun: () => 'dry-run — no files will be written',
    mWouldDisable: ({ id }) => `Would disable MCP sync for "${id}".`,
    mWouldEnable: ({ id }) => `Would enable MCP sync for "${id}".`,
    mWouldChange: () => 'pending changes',
    mLayoutOnly: () => 'managed block layout only',
    mInlineMap: () => 'Cannot extend an inline mcp_servers map. Convert it to [mcp_servers.name] tables before syncing.',
    dOverride: ({ path }) => `Codex reads ${path} in place of AGENTS.md. Shared instructions and CLI entries may be hidden.`,
    badOption: () => 'Invalid or missing option value. Use --dry-run without a value to preview changes.',
    mInvalidServerMap: () => 'mcpServers must be a JSON object. Target skipped.',
    dSkillEntry: ({ name }) => `Skill "${name}" has a missing or unreadable SKILL.md.`,
    dSkillAttachment: ({ name, file }) => `Skill "${name}" is missing a local attachment: ${file}`,
    mWrote: ({ n }) => `+${n} written`,
    mPruned: ({ n }) => `-${n} pruned`,
    mSkipped: ({ n }) => `${n} skipped (agent-owned)`,
    mSkippedNames: ({ names }) => `skipped: ${names}`,
    mPresent: ({ n }) => `${n} present`,
    mMissing: ({ n }) => `${n} missing`,
    mExcluded: ({ n }) => `${n} excluded (official plugin/skip)`,
    mSynced: ({ n }) => `Synced ${n} MCP server(s) across all detected agents.`,
    mDryDone: () => 'Dry-run complete. Re-run without --dry-run to apply.',
    mConflict: ({ name, id }) => `conflict: "${name}" differs in ${id} (kept first seen)`,
    mConflictSource: ({ name, id }) => `conflict: "${name}" in ${id} differs from the source (source kept)`,
    mImportEmpty: () => 'no MCP servers found in any agent config',
    mImported: ({ n, kept, path }) =>
      `Imported ${n} new MCP server(s) into ${path}${kept ? ` (the ${kept} already there are unchanged)` : ''}.`,
    mImportNothingNew: () => 'nothing new — the source already has every server the agents have',
    mAgentDisabled: () => 'disabled (local)',
    mDisabled: ({ id }) => `"${id}" disabled for MCP sync on this machine.`,
    mEnabled: ({ id }) => `"${id}" re-enabled for MCP sync.`,
    mDisableHint: () => 'Run `agentgear mcp sync` to apply (prunes anything already written there).',
    mDisableUsage: () => 'Usage: agentgear mcp <disable|enable> <agent-id>',
    mUnknownAgent: ({ id, ids }) => `unknown agent id "${id}" — valid ids: ${ids}`,
    mUnreadable: () =>
      'config exists but is not valid JSON — skipped to avoid overwriting it (fix the file first)',
    mUsage: () =>
      'Usage: agentgear mcp <sync|status|import|auto|disable|enable> [--source <file>] [--dry-run]',
    // mcp auto
    autoOn: () => 'Automatic sync enabled (skills + MCP servers + CLI awareness + shared instructions + plugins).',
    autoOnHint: () =>
      'It re-syncs every agent whenever the skills source, a source file or your bin dir changes.',
    autoOff: () => 'Automatic sync disabled.',
    autoNotOn: () => 'Automatic sync was not enabled.',
    autoStatusOn: () => 'Automatic sync is ON.',
    autoStatusOff: () => 'Automatic sync is OFF. Enable with `agentgear mcp auto on`.',
    autoUnsupported: () =>
      'Automatic sync is not supported on this platform yet — run `agentgear mcp sync` and `cli sync` after changes.',
    autoInitPrompt: () =>
      'Turn on automatic sync? (skills, MCP, CLIs, instructions and plugins re-sync whenever a source changes)',
    autoInitEnabled: () => '✓ automatic sync enabled',
    autoInitSkipped: () => 'skipped (run `agentgear mcp auto on` later to enable)',
    // cli awareness
    cliSyncTitle: () => 'agentgear · cli sync',
    cliListTitle: () => 'agentgear · available CLIs',
    cliFound: ({ n }) => `${n} CLI(s) to advertise`,
    cliWrote: () => 'block written',
    cliSynced: ({ n }) => `Advertised ${n} CLI(s) to every agent's instructions file.`,
    cliSourceError: ({ path }) => `Cannot read valid CLI descriptions and ignore rules from ${path}, or scan the user bin directories.`,
    textWouldAdd: () => 'would add block',
    textWouldUpdate: () => 'would update block',
    textWouldRemove: () => 'would remove block',
    cliHeading: () => 'Available command-line tools',
    cliIntro: () =>
      'These CLIs are installed on this machine and can be run directly from the shell. Use them when relevant:',
    cliRunHelp: ({ name }) => `run \`${name} --help\` for usage`,
    cliNone: () => 'no CLIs found in your bin dirs (and none registered)',
    cliNoDesc: () => '(no description)',
    cliScanned: () => '[scanned]',
    cliRegistered: () => '[registered]',
    cliAdded: ({ name }) => `registered "${name}" (run \`cli sync\` to advertise it)`,
    cliAddNotFound: ({ name }) =>
      `note: "${name}" isn't in your scanned bin dirs yet — it'll be advertised once it's installed there.`,
    cliRemoved: ({ name }) => `removed "${name}" from the list`,
    cliAddUsage: () => 'Usage: agentgear cli add <name> [--desc "what it does"]',
    cliRemoveUsage: () => 'Usage: agentgear cli remove <name>',
    cliUsage: () => 'Usage: agentgear cli <list|sync|add|remove> [--desc "..."]',
    // instructions (shared instructions pillar)
    iSourceError: ({ path }) => `Cannot read valid shared instructions from ${path}.`,
    iSyncTitle: () => 'agentgear · instructions sync',
    iStatusTitle: () => 'agentgear · instructions status',
    iNoSource: ({ path }) =>
      `No shared instructions yet. Create ${path} with the instructions every agent should follow, then re-run — each agent keeps its own file; only that shared part is synced.`,
    iSourceGone: () => '(source deleted — pruning the shared block from every agent)',
    iSourceMissing: () => '⚠ source file does not exist yet',
    iSourceLines: ({ n }) => `(${n} lines)`,
    iWrote: () => 'shared block updated',
    iRemoved: () => 'shared block removed',
    iSynced: () => 'Shared instructions synced to every detected agent.',
    iPrunedAll: () => 'Shared block pruned from every agent (source is gone).',
    iUpToDate: () => 'up to date',
    iStale: () => 'out of date — run `agentgear instructions sync`',
    iNoBlock: () => 'no shared block yet',
    iUsage: () => 'Usage: agentgear instructions <sync|status>',
    // plugins
    pSyncTitle: () => 'agentgear · plugin sync',
    pStatusTitle: () => 'agentgear · plugin status',
    pImportTitle: () => 'agentgear · plugin import',
    pNoSource: ({ path }) =>
      `No shared plugin list yet (${path}). Run \`agentgear plugin import\` to share the plugins your agents already have, or \`agentgear plugin add <plugin@marketplace> --from <owner/repo>\`.`,
    pInvalidSource: ({ path }) => `Invalid plugin list in ${path}. Check the JSON and the plugins and marketplaces fields.`,
    pConflict: ({ other }) => `agy identifies plugins by name. Resolve the marketplace conflict with "${other}" before syncing.`,
    pVersionsUsage: () => 'Usage: agentgear plugin versions [plugin@marketplace] | plugin update <plugin@marketplace> [--dry-run]',
    pUpstream: () => 'Source',
    pVersionMissing: () => 'unversioned',
    pCurrent: () => 'matches source',
    pDiffers: () => 'content differs',
    pWouldUpdate: () => 'would update',
    pUpdated: () => 'updated and verified',
    pUnmanaged: () => 'managed by the user',
    pDisabled: () => 'disabled in this agent',
    pUpdateFailed: () => 'Unable to verify the updated copy',
    pUnknownInstall: () => 'cannot identify the installed plugin directory',
    pWrongSource: () => 'the configured marketplace differs from the shared source',
    pSourceMoved: () => 'the native marketplace snapshot differs from the selected source',
    pSourceNewer: () => 'the installed version is newer than the shared source',
    pNothingToUpdate: () => 'No managed installation to update.',
    pSourceMissing: () => '⚠ no shared plugin list yet',
    pCount: ({ n }) => `(${n} plugins)`,
    pAgentError: ({ err }) => `could not read its plugins: ${err}`,
    pNoMarketplace: ({ mp }) => `marketplace "${mp}" has no source in the plugin list`,
    pInstalled: ({ n }) => `+${n} installed`,
    pRemoved: ({ n }) => `-${n} removed`,
    pFailed: ({ n }) => `${n} failed`,
    pFailedLine: ({ id, err }) => `${id}: ${err}`,
    pSynced: ({ n }) => `Synced. ${n} shared plugin(s).`,
    pSyncedFailed: ({ n, m }) => `Not fully synced: ${m} failure(s) across ${n} shared plugin(s) — see above.`,
    pPresent: ({ n }) => `${n} shared installed`,
    pMissing: ({ n }) => `${n} missing`,
    pUnshared: ({ n }) => `${n} not shared`,
    pNoSourceFor: ({ id, agent }) => `${id} (${agent}): its marketplace source is unknown — add it with --from`,
    pImportNothing: () => 'nothing new — every plugin your agents have is already shared (or app-owned)',
    pImported: ({ n, path }) => `Added ${n} plugin(s) to ${path}.`,
    pImportNext: () => 'The other agents get them on the next `agentgear plugin sync` (automatic when auto-sync is on).',
    pInitChecking: () => 'Checking the plugins your agents have…',
    pNotOffered: ({ id }) => `${id}: not offered (no agent has it unshared) — left out`,
    pInitFound: ({ n }) => `Your agents have ${n} plugin(s) that are not shared yet:`,
    pInitPick: ({ n }) =>
      `Your agents have ${n} plugin(s) that are not shared yet. Tick the ones to share (each runs its own code there):`,
    pInitSkipped: () => 'skipped (run `agentgear plugin import` later to share them)',
    pAddUsage: () => 'Usage: agentgear plugin add <plugin@marketplace> [--from <owner/repo | git URL | path>]',
    pRemoveUsage: () => 'Usage: agentgear plugin remove <plugin@marketplace>',
    pNeedFrom: ({ mp }) => `marketplace "${mp}" is not in the list yet — say where it lives with --from <owner/repo | git URL | path>`,
    pNotListed: ({ id }) => `${id} is not in the shared list`,
    pAdded: ({ id }) => `${id} added to the shared list.`,
    pDropped: ({ id }) => `${id} removed from the shared list — sync uninstalls the copies agentgear installed (ones you installed yourself stay).`,
    pUsage: () =>
      'Usage: agentgear plugin <sync|status|import|add|remove|versions|update> [plugin@marketplace] [--from <source>] [--dry-run]',
    dPluginMissing: ({ id, plugin }) => `${id}: shared plugin "${plugin}" is not installed — run \`agentgear plugin sync\``,
    dPluginsOk: ({ id, n }) => `${id}: all ${n} shared plugin(s) installed`,
    dPluginUnshared: ({ id, n, names }) => `${id}: ${n} plugin(s) not shared (${names}) — \`agentgear plugin import\` shares them`,
    dPluginAgentError: ({ id, err }) => `${id}: could not read its plugins (${err})`,
    // remote (multi-machine)
    rInitTitle: () => 'agentgear · remote init',
    rPushTitle: () => 'agentgear · remote push',
    rPullTitle: () => 'agentgear · remote pull',
    rStatusTitle: () => 'agentgear · remote status',
    rRoot: () => 'Sync root',
    rSkills: () => 'Skills',
    rRemote: () => 'Remote',
    rBranch: () => 'Branch',
    rSync: () => 'Sync',
    rNoGit: () => 'git was not found on your PATH. `remote` needs it; every other command works without it.',
    rNoRoot: ({ path }) => `Nothing to sync yet — ${path} does not exist. Run \`agentgear init\` first.`,
    rNotRepo: () => 'Not a git repo yet. Run `agentgear remote init [url]` first.',
    rRepoCreated: () => 'git repo created',
    rRepoExists: () => 'already a git repo — left as is',
    rIgnoreWritten: () => '.gitignore written (secrets and backups excluded)',
    rIgnoreUpdated: () => '.gitignore already managed — rules refreshed',
    rRemoteSet: ({ url }) => `origin set to ${url}`,
    rSkillsOutside: ({ dir }) =>
      `⚠ your skills source (${dir}) is outside the sync root, so skills will NOT be synced. Move it back or sync that folder separately.`,
    rIgnoreFromRemote: () => 'remote already has a setup — its .gitignore arrives with the pull',
    rJoinNext: () => 'Next: `agentgear remote pull` to bring this machine in step, then `agentgear init`.',
    rInitDone: () => 'Ready to sync.',
    rInitNext: () =>
      'Next: `agentgear remote push` here. On the other machine run the same `remote init <url>`, then `remote pull` — it works whether or not ~/.agents already exists there.',
    rNothingToPush: () => 'Nothing changed since the last push.',
    rChangedFiles: ({ n }) => `${n} file(s) changed`,
    rDefaultMessage: ({ when }) => `agentgear: sync ${when}`,
    rCommitted: () => 'committed',
    rPushed: () => 'Pushed. The other machine gets it on its next `remote pull`.',
    rNoRemote: () => 'Committed locally, but no `origin` is set. Add one: `agentgear remote init <url>`.',
    rGitFailed: ({ err }) => `git failed: ${err}`,
    rSecretBlocked: ({ names }) =>
      `Refusing to publish: mcp.json carries env or header values for ${names}. A push would put those in your repo.`,
    rSecretFix: ({ path }) => `Move the secret values into ${path} (git-ignored) and keep the server definition in mcp.json.`,
    rSecretsOk: () => 'no secrets in the shareable mcp.json',
    rDirtyFirst: ({ n }) => `You have ${n} uncommitted change(s). Run \`agentgear remote push\` first, then pull.`,
    rPullFailed: ({ err }) => `Pull failed (fast-forward only): ${err}`,
    rAdopted: ({ branch }) => `Adopted ${branch} from origin — this machine is now in step.`,
    rAdoptFailed: ({ branch, err }) =>
      `Could not check out ${branch}: ${err}\n  Files already here would be overwritten. Move or delete them, then pull again.`,
    rAlreadyCurrent: () => 'Already up to date.',
    rPulled: ({ n }) => `Pulled — ${n} file(s) updated.`,
    rPullNext: () =>
      'With automatic sync on, the watcher pushes these to every agent within seconds. Otherwise run `agentgear sync`.',
    rIncluded: () => '(included)',
    rExcluded: () => '(OUTSIDE the sync root — not synced)',
    rNoRemoteSet: () => 'none set',
    rClean: () => 'clean',
    rDirty: ({ n }) => `${n} uncommitted change(s)`,
    rAheadBehind: ({ ahead, behind }) => `${ahead} ahead, ${behind} behind`,
    rUsage: () => 'Usage: agentgear remote <init [url]|push [message]|pull|status>',
  },

  zh: {
    noPreview: () => `此命令不支援 --dry-run，沒有套用變更。`,
    sWrong: ({ n }) => `${n} 個連結指向錯誤目標`,
    dWrong: ({ id, name }) => `${id}：「${name}」指向其他位置，已保留`,
    dMissing: ({ id, name }) => `${id}：缺少技能連結「${name}」，或同名檔案佔用了位置`,
    dFixed: ({ id, name }) => `${id}：已補回缺少的技能「${name}」`,
    dPruned: ({ id, name }) => `${id}：已移除失效的受管連結「${name}」`,
    pLastFailed: () => '上次外掛同步失敗，請執行 agentgear plugin sync 重試。',
    allNoMcp: () => `MCP 尚未設定來源，已略過。`,
    stageFailed: () => `執行失敗。請查看上方的診斷或監看程式日誌。`,
    allFailed: ({ names }) => `以下項目同步失敗：${names}`,
    rPrivateTracked: ({ names }) => `拒絕推送。Git 暫存區或歷史包含受保護的檔案：${names}。請先檢查倉庫。`,
    rCommandFailed: ({ code }) => `Git 命令失敗（退出碼 ${code}）。請檢查分支、遠端和存取權限後重試。`,
    watchPathsLabel: () => `監看路徑`,
    watchLast: () => `上次執行`,
    watchSuccess: () => `上次成功同步`,
    watchUnknown: () => `未有執行紀錄`,
    watchLegacy: () => `已安裝的監看設定與現時設定不同。請執行 agentgear mcp auto on 更新。`,
    watchInactive: () => `已有監看設定，但系統未確認服務正在監看。`,
    watchPreview: ({ action }) => `預計執行自動同步設定：${action}。`,
    watchFailed: () => `監看服務啟動失敗，請檢查使用者服務管理程式。`,
    bUsage: () => '用法：agentgear backup [list] [--dry-run]',
    bRestoreUsage: () => '用法：agentgear restore <backup list 中的快照 ID> [--dry-run]',
    bUnsafe: () => '遇到不安全的路徑，操作已停止。請檢查符號連結、特殊檔案，以及備份與來源目錄是否重疊。',
    bInvalid: () => '找不到快照或資料已損壞。請用 agentgear backup list 核對 ID。',
    bChanged: () => '還原期間有檔案發生變動。請檢查現有內容並重新預覽。',
    bProfile: () => '快照的家目錄、技能來源或代理設定檔路徑不同。請切換至原本的路徑再試。',
    bRollbackFailed: () => '回復操作需要處理。請檢查上方的還原前快照。',
    bError: ({ code }) => `快照操作失敗（${code}）。`,
    bEmpty: () => '目前沒有本機快照。',
    bPreview: ({ n }) => `預計備份 ${n} 個檔案。`,
    bSaved: ({ id, n, dir }) => `已備份 ${n} 個檔案至 ${dir}\n${id}`,
    bPrivate: () => '本機快照以明文儲存設定，當中可能包含憑證。',
    bPlan: ({ n }) => `預計還原 ${n} 項檔案變更。`,
    bUnchanged: () => '現有檔案與快照一致。',
    bUndo: ({ id }) => `還原前快照：${id}`,
    bRestored: ({ id, n }) => `已從 ${id} 還原 ${n} 項檔案變更。`,
    initTitle: () => 'agentgear · init',
    sourceOfTruth: () => '唯一來源',
    cannotSymlink: () => '此平台無法建立符號連結。請改用 --copy 以複製方式安裝技能。',
    detected: () => '偵測到的代理：',
    tagSource: () => '（來源 — 直接讀取）',
    tagNotFound: () => '（找不到）',
    foundStray: () => '發現直接安裝在代理目錄中的技能：',
    move: () => '移動',
    dedup: () => '去重',
    inSourceAlready: () => '已存在於來源',
    migratePrompt: () => '是否將這些技能併入唯一來源，並改以連結取代？',
    yes: () => '是',
    badAnswer: ({ flag, value }) => `${flag} 只接受 yes 或 no，不接受「${value}」。`,
    gInstalling: ({ version }) => `正在全域安裝 agentgear ${version}，讓自動同步和 \`agentgear\` 命令一直可用…`,
    gInstalled: ({ path }) => `✓ 已全域安裝（${path}）`,
    gFailed: ({ err }) =>
      `全域安裝失敗（${err}）。請自行執行 \`npm install -g @uginven/agentgear\`；在此之前，自動同步用的是 npx 快取裡的副本，npm 清快取後就會失效。`,
    no: () => '否',
    confirmHint: () => '（← → 選擇，Enter 確認；亦可直接按 y / n）',
    pickHint: () => '（↑ ↓ 移動，空白鍵勾選，a 全選／全不選，Enter 確認）',
    migrated: () => '✓ 已併入來源',
    skippedMigration: () => '已略過遷移（這些技能維持為獨立副本）',
    noLinkable: () => '除來源外未偵測到可連結的代理。設定仍會儲存，sync 與其他幾柱照常運作；安裝新的代理後再執行一次 init 即可。',
    linking: () => '建立連結：',
    done: ({ n, m }) => `完成。已將 ${n} 個技能共用至 ${m} 個代理。`,
    configSaved: ({ path }) => `設定已儲存至 ${path}`,
    nextStep: ({ src }) => `下一步：將新技能安裝到 ${src}，然後執行 agentgear sync。`,
    wLinked: ({ n }) => `+${n} 已連結`,
    wRepointed: ({ n }) => `~${n} 已重新指向`,
    wCopied: ({ n }) => `${n} 已複製`,
    wRefreshed: ({ n }) => `~${n} 個副本已更新`,
    wPruned: ({ n }) => `-${n} 已清除`,
    wKept: ({ n }) => `${n} 保留（代理自有）`,
    wLegacyPruned: ({ n, dir }) => `-${n} 條舊位置連結已移除（${dir}）`,
    wUpToDate: () => '已是最新',
    bundledInstalled: () => '+ 已將 agentgear 技能加入來源——每個代理都用得到（Claude Code 輸入 /agentgear）',
    bundledUpdated: () => '~ agentgear 技能已更新至此版本',
    syncTitle: () => 'agentgear · sync',
    noConfig: () => '找不到設定。請先執行 `agentgear init`。',
    sourceNotFound: ({ src }) => `找不到來源：${src}`,
    sourceLabel: () => '來源',
    synced: ({ n, m }) => `已同步。共 ${n} 個技能，涵蓋 ${m} 個代理。`,
    statusTitle: () => 'agentgear · status',
    srcMissing: () => '⚠ 來源目錄尚未存在',
    skillsCount: ({ n }) => `（${n} 個技能）`,
    sourceRead: () => '來源（直接讀取）',
    notInstalled: () => '未安裝',
    sLinked: ({ n }) => `${n} 個已連結`,
    sMissing: ({ n }) => `${n} 個缺失`,
    sDangling: ({ n }) => `${n} 個失效`,
    sOwnCopy: ({ n }) => `${n} 個自有副本`,
    sCopied: ({ n }) => `${n} 個已複製`,
    sStale: ({ n }) => `${n} 個副本過舊`,
    sOrphan: ({ n }) => `${n} 個殘留`,
    doctorTitle: () => 'agentgear · doctor',
    dCanSymlink: () => '此平台可建立符號連結',
    dCannotSymlink: () => '此平台無法建立符號連結 — 請使用 --copy',
    dConfig: ({ path }) => `設定存在（${path}）`,
    dNoConfig: () => '尚無設定 — 請執行 `init`',
    dSourceOk: ({ src, n }) => `來源存在：${src}（${n} 個技能）`,
    dSourceMissing: ({ src }) => `來源不存在：${src}`,
    dDangling: ({ id, name }) => `${id}：失效連結「${name}」`,
    dOrphan: ({ id, name }) => `${id}：「${name}」是已移出來源的技能留下的殘留 —— 執行 \`agentgear sync\` 即可清除`,
    dStaleCopy: ({ id, name }) => `${id}：「${name}」的副本比來源舊 —— 執行 \`agentgear sync\` 即可更新`,
    dShadow: ({ id, name }) => `${id}：真實資料夾「${name}」遮蔽了共用技能（未連結）`,
    dProtected: ({ id, name }) => `${id}：受保護的「${name}」存在且未被更動`,
    dLegacyLinks: ({ id, n, dir }) => `${id}：舊位置 ${dir} 仍有 ${n} 條連結，該代理並不讀取 —— 執行 \`agentgear sync\` 即可遷移`,
    dMcpReachable: ({ name, status }) => `mcp「${name}」：伺服器有回應（HTTP ${status}）`,
    dMcpUnreachable: ({ name, err }) =>
      `mcp「${name}」：無法連通（${err}）—— 各代理將連線失敗；請檢查網址／授權`,
    dMcpStdio: ({ name }) => `mcp「${name}」：stdio 伺服器 —— 未測試存活`,
    dAllGood: () => '一切正常。',
    dIssues: ({ n }) => `發現 ${n} 個問題。執行 agentgear sync 以修復連結。`,
    // mcp
    mSyncTitle: () => 'agentgear · mcp sync',
    mStatusTitle: () => 'agentgear · mcp status',
    mImportTitle: () => 'agentgear · mcp import',
    mNoSource: ({ path }) =>
      `找不到 MCP 來源 ${path}。請建立該檔，或執行 \`agentgear mcp import\` 由現有代理彙整。`,
    mInvalidSource: ({ path }) => `${path} 的 JSON 或 MCP 伺服器設定有誤，未作任何更改。`,
    mSrcMissing: () => '⚠ MCP 來源檔尚未存在（執行 `mcp import` 可彙整一份）',
    mServersCount: ({ n }) => `（${n} 個伺服器）`,
    mDryRun: () => '試行 — 不會寫入任何檔案',
    mWouldDisable: ({ id }) => `將停用「${id}」的 MCP 同步。`,
    mWouldEnable: ({ id }) => `將啟用「${id}」的 MCP 同步。`,
    mWouldChange: () => '待套用的變更',
    mLayoutOnly: () => '僅調整託管區塊的排列',
    mInlineMap: () => '無法擴充行內的 mcp_servers 設定。請先改用 [mcp_servers.name] 表格，再執行同步。',
    dOverride: ({ path }) => `Codex 會優先讀取 ${path}，略過 AGENTS.md，可能因此讀不到共用指示和 CLI 清單。`,
    badOption: () => '選項的值有誤或缺漏。預覽變更時請直接使用 --dry-run，無需填值。',
    mInvalidServerMap: () => 'mcpServers 必須是 JSON 物件。已略過此設定檔。',
    dSkillEntry: ({ name }) => `技能「${name}」缺少 SKILL.md 或無法讀取。`,
    dSkillAttachment: ({ name, file }) => `技能「${name}」缺少本機附檔「${file}」。`,
    mWrote: ({ n }) => `+${n} 已寫入`,
    mPruned: ({ n }) => `-${n} 已移除`,
    mSkipped: ({ n }) => `${n} 略過（代理自有）`,
    mSkippedNames: ({ names }) => `略過：${names}`,
    mPresent: ({ n }) => `${n} 個已註冊`,
    mMissing: ({ n }) => `${n} 個缺失`,
    mExcluded: ({ n }) => `${n} 個已排除（官方 plugin／skip）`,
    mSynced: ({ n }) => `已將 ${n} 個 MCP 伺服器同步至所有偵測到的代理。`,
    mDryDone: () => '試行完成。去除 --dry-run 再執行即可套用。',
    mConflict: ({ name, id }) => `衝突：「${name}」在 ${id} 的定義不同（保留先見到的）`,
    mConflictSource: ({ name, id }) => `衝突：「${name}」在 ${id} 的定義與來源不同（保留來源）`,
    mImportEmpty: () => '各代理設定中均未找到 MCP 伺服器',
    mImported: ({ n, kept, path }) => `已將 ${n} 個新 MCP 伺服器彙整至 ${path}${kept ? `（原有的 ${kept} 個保持不變）` : ''}。`,
    mImportNothingNew: () => '沒有新項目 —— 各代理現有的伺服器來源都已具備',
    mAgentDisabled: () => '已停用（本機）',
    mDisabled: ({ id }) => `已在本機停用「${id}」的 MCP 同步。`,
    mEnabled: ({ id }) => `已重新啟用「${id}」的 MCP 同步。`,
    mDisableHint: () => '執行 `agentgear mcp sync` 套用（會清除先前寫入該處的項目）。',
    mDisableUsage: () => '用法：agentgear mcp <disable|enable> <代理-id>',
    mUnknownAgent: ({ id, ids }) => `未知的代理 id「${id}」— 可用：${ids}`,
    mUnreadable: () => '設定檔存在但不是有效 JSON — 已略過以免覆寫（請先修復該檔）',
    mUsage: () =>
      '用法：agentgear mcp <sync|status|import|auto|disable|enable> [--source <檔案>] [--dry-run]',
    // mcp auto
    autoOn: () => '已啟用自動同步（技能 + MCP 伺服器 + CLI 告知 + 共用指示 + 外掛）。',
    autoOnHint: () => '每當技能來源、來源檔或你的 bin 目錄變更，便會自動重新同步所有代理。',
    autoOff: () => '已停用自動同步。',
    autoNotOn: () => '自動同步本來就未啟用。',
    autoStatusOn: () => '自動同步：已開啟。',
    autoStatusOff: () => '自動同步：已關閉。可用 `agentgear mcp auto on` 啟用。',
    autoUnsupported: () =>
      '此平台暫未支援自動同步 —— 變更後請執行 `agentgear mcp sync` 與 `cli sync`。',
    autoInitPrompt: () => '是否啟用自動同步（技能 + MCP + CLI 告知 + 共用指示 + 外掛，來源一變更便自動重新同步）？',
    autoInitEnabled: () => '✓ 已啟用自動同步',
    autoInitSkipped: () => '已略過（日後可執行 `agentgear mcp auto on` 啟用）',
    // cli awareness
    cliSyncTitle: () => 'agentgear · cli sync',
    cliListTitle: () => 'agentgear · 可用 CLI',
    cliFound: ({ n }) => `${n} 個 CLI 待告知`,
    cliWrote: () => '已寫入區塊',
    cliSynced: ({ n }) => `已把 ${n} 個 CLI 寫入每個代理的指示檔，令各代理都知道。`,
    cliSourceError: ({ path }) => `無法從 ${path} 讀取有效的 CLI 描述與忽略清單，或無法掃描使用者的 bin 目錄。`,
    textWouldAdd: () => '預計新增區塊',
    textWouldUpdate: () => '預計更新區塊',
    textWouldRemove: () => '預計移除區塊',
    cliHeading: () => '可用的命令列工具',
    cliIntro: () =>
      '以下 CLI 已安裝於本機，可直接在 shell 執行。需要時請善用：',
    cliRunHelp: ({ name }) => `執行 \`${name} --help\` 看用法`,
    cliNone: () => '你的 bin 目錄中找不到 CLI（也沒有手動登記）',
    cliNoDesc: () => '（無描述）',
    cliScanned: () => '〔掃描〕',
    cliRegistered: () => '〔登記〕',
    cliAdded: ({ name }) => `已登記「${name}」（執行 \`cli sync\` 即告知各代理）`,
    cliAddNotFound: ({ name }) =>
      `注意：「${name}」尚未在你的 bin 目錄中掃描到 —— 等它實際安裝於該處後才會告知各代理。`,
    cliRemoved: ({ name }) => `已從清單移除「${name}」`,
    cliAddUsage: () => '用法：agentgear cli add <名稱> [--desc "用途"]',
    cliRemoveUsage: () => '用法：agentgear cli remove <名稱>',
    cliUsage: () => '用法：agentgear cli <list|sync|add|remove> [--desc "..."]',
    // instructions (shared instructions)
    iSourceError: ({ path }) => `無法從 ${path} 讀取有效的共用指示。`,
    iSyncTitle: () => 'agentgear · instructions sync',
    iStatusTitle: () => 'agentgear · instructions status',
    iNoSource: ({ path }) =>
      `尚未有共用指示。建立 ${path}，寫入你想所有代理都遵守的指示後重跑——各代理仍保有自己的檔案；只有這份共用部分會被同步。`,
    iSourceGone: () => '（來源已刪除——將從每個代理移除共用區塊）',
    iSourceMissing: () => '⚠ 來源檔尚未存在',
    iSourceLines: ({ n }) => `（${n} 行）`,
    iWrote: () => '已更新共用區塊',
    iRemoved: () => '已移除共用區塊',
    iSynced: () => '已把共用指示同步至所有偵測到的代理。',
    iPrunedAll: () => '來源已刪，共用區塊已從每個代理移除。',
    iUpToDate: () => '已是最新',
    iStale: () => '過時——請執行 `agentgear instructions sync`',
    iNoBlock: () => '未有共用區塊',
    iUsage: () => '用法：agentgear instructions <sync|status>',
    pSyncTitle: () => 'agentgear · plugin sync',
    pStatusTitle: () => 'agentgear · plugin status',
    pImportTitle: () => 'agentgear · plugin import',
    pNoSource: ({ path }) =>
      `尚未有共用外掛清單（${path}）。執行 \`agentgear plugin import\` 共用各代理已安裝的外掛，或 \`agentgear plugin add <外掛@marketplace> --from <owner/repo>\`。`,
    pInvalidSource: ({ path }) => `${path} 的外掛清單有誤。請檢查 JSON 以及 plugins 和 marketplaces 欄位。`,
    pConflict: ({ other }) => `agy 按名稱識別外掛。請先解決與「${other}」的 marketplace 衝突，再執行同步。`,
    pVersionsUsage: () => '用法：agentgear plugin versions [外掛@marketplace] | plugin update <外掛@marketplace> [--dry-run]',
    pUpstream: () => '來源',
    pVersionMissing: () => '未標版本',
    pCurrent: () => '內容與來源一致',
    pDiffers: () => '內容有差異',
    pWouldUpdate: () => '將會更新',
    pUpdated: () => '已更新並核實',
    pUnmanaged: () => '由使用者管理',
    pDisabled: () => '此代理已停用',
    pUpdateFailed: () => '無法核實更新後的副本',
    pUnknownInstall: () => '無法確認已安裝外掛的目錄',
    pWrongSource: () => '此代理設定的 marketplace 與共用來源不同',
    pSourceMoved: () => '此代理的 marketplace 副本與選定來源不同',
    pSourceNewer: () => '已安裝版本高於共用來源',
    pNothingToUpdate: () => '沒有可更新的受管副本。',
    pSourceMissing: () => '⚠ 尚未有共用外掛清單',
    pCount: ({ n }) => `（${n} 個外掛）`,
    pAgentError: ({ err }) => `無法讀取其外掛：${err}`,
    pNoMarketplace: ({ mp }) => `清單中沒有 marketplace「${mp}」的來源`,
    pInstalled: ({ n }) => `+${n} 已安裝`,
    pRemoved: ({ n }) => `-${n} 已移除`,
    pFailed: ({ n }) => `${n} 個失敗`,
    pFailedLine: ({ id, err }) => `${id}：${err}`,
    pSynced: ({ n }) => `已同步。共 ${n} 個共用外掛。`,
    pSyncedFailed: ({ n, m }) => `未完全同步：${n} 個共用外掛中有 ${m} 項失敗，詳情見上面。`,
    pPresent: ({ n }) => `${n} 個共用外掛已安裝`,
    pMissing: ({ n }) => `${n} 個缺失`,
    pUnshared: ({ n }) => `${n} 個未共用`,
    pNoSourceFor: ({ id, agent }) => `${id}（${agent}）：不知道其 marketplace 來源 —— 請用 --from 加入`,
    pImportNothing: () => '沒有新項目 —— 各代理的外掛都已共用（或屬應用程式自有）',
    pImported: ({ n, path }) => `已把 ${n} 個外掛加入 ${path}。`,
    pImportNext: () => '其他代理會在下次 `agentgear plugin sync` 時安裝（開啟自動同步則會自動進行）。',
    pInitChecking: () => '正在檢查各代理已安裝的外掛…',
    pNotOffered: ({ id }) => `${id}：不在可共用清單內（沒有代理裝了而未共用）—— 已略過`,
    pInitFound: ({ n }) => `各代理有 ${n} 個外掛尚未共用：`,
    pInitPick: ({ n }) => `各代理有 ${n} 個外掛尚未共用。選擇要共用給其他代理的（外掛會在每個代理執行自己的程式碼）：`,
    pInitSkipped: () => '已略過（日後可執行 `agentgear plugin import` 共用）',
    pAddUsage: () => '用法：agentgear plugin add <外掛@marketplace> [--from <owner/repo | git 網址 | 路徑>]',
    pRemoveUsage: () => '用法：agentgear plugin remove <外掛@marketplace>',
    pNeedFrom: ({ mp }) => `清單中尚未有 marketplace「${mp}」—— 請用 --from <owner/repo | git 網址 | 路徑> 指明來源`,
    pNotListed: ({ id }) => `${id} 不在共用清單中`,
    pAdded: ({ id }) => `已把 ${id} 加入共用清單。`,
    pDropped: ({ id }) => `已把 ${id} 移出共用清單 —— sync 會解除安裝 agentgear 裝的副本（你自己裝的會保留）。`,
    pUsage: () =>
      '用法：agentgear plugin <sync|status|import|add|remove|versions|update> [外掛@marketplace] [--from <來源>] [--dry-run]',
    dPluginMissing: ({ id, plugin }) => `${id}：共用外掛「${plugin}」未安裝 —— 執行 \`agentgear plugin sync\``,
    dPluginsOk: ({ id, n }) => `${id}：${n} 個共用外掛全部已安裝`,
    dPluginUnshared: ({ id, n, names }) => `${id}：有 ${n} 個外掛未共用（${names}）—— \`agentgear plugin import\` 即可共用`,
    dPluginAgentError: ({ id, err }) => `${id}：無法讀取其外掛（${err}）`,
    // remote (second machine)
    rInitTitle: () => 'agentgear · remote init',
    rPushTitle: () => 'agentgear · remote push',
    rPullTitle: () => 'agentgear · remote pull',
    rStatusTitle: () => 'agentgear · remote status',
    rRoot: () => '同步根目錄',
    rSkills: () => '技能',
    rRemote: () => '遠端',
    rBranch: () => '分支',
    rSync: () => '同步狀態',
    rNoGit: () => 'PATH 上找不到 git。`remote` 需要它；其餘命令沒有它一樣可用。',
    rNoRoot: ({ path }) => `尚無可同步的內容——${path} 不存在。請先執行 \`agentgear init\`。`,
    rNotRepo: () => '尚未是 git 倉庫。請先執行 `agentgear remote init [網址]`。',
    rRepoCreated: () => '已建立 git 倉庫',
    rRepoExists: () => '已經是 git 倉庫——原樣保留',
    rIgnoreWritten: () => '已寫入 .gitignore（機密與備份已排除）',
    rIgnoreUpdated: () => '.gitignore 已受管理——規則已更新',
    rRemoteSet: ({ url }) => `origin 已設為 ${url}`,
    rSkillsOutside: ({ dir }) =>
      `⚠ 你的技能來源（${dir}）在同步根目錄之外，技能將不會被同步。請搬回來，或另行同步該資料夾。`,
    rIgnoreFromRemote: () => '遠端已有一套設定——它的 .gitignore 會隨拉取一併過來',
    rJoinNext: () => '下一步：執行 `agentgear remote pull` 令這部機同步，然後 `agentgear init`。',
    rInitDone: () => '可以開始同步了。',
    rInitNext: () =>
      '下一步：在這裡執行 `agentgear remote push`。在另一部機執行同樣的 `remote init <網址>`，然後 `remote pull`——不論那邊的 ~/.agents 是否已經存在都可以。',
    rNothingToPush: () => '自上次推送以來沒有變更。',
    rChangedFiles: ({ n }) => `${n} 個檔案有變更`,
    rDefaultMessage: ({ when }) => `agentgear: sync ${when}`,
    rCommitted: () => '已提交',
    rPushed: () => '已推送。另一部機下次執行 `remote pull` 就會取得。',
    rNoRemote: () => '已在本機提交，但未設定 `origin`。請執行：`agentgear remote init <網址>`。',
    rGitFailed: ({ err }) => `git 失敗：${err}`,
    rSecretBlocked: ({ names }) =>
      `拒絕發佈：mcp.json 內 ${names} 帶有 env 或 headers 值，推送會把它們放進你的倉庫。`,
    rSecretFix: ({ path }) => `請把機密值移到 ${path}（已被 git 忽略），伺服器定義本身留在 mcp.json。`,
    rSecretsOk: () => '可共享的 mcp.json 內沒有機密',
    rDirtyFirst: ({ n }) => `你有 ${n} 項未提交的變更。請先執行 \`agentgear remote push\`，再拉取。`,
    rPullFailed: ({ err }) => `拉取失敗（僅接受快進）：${err}`,
    rAdopted: ({ branch }) => `已從 origin 採用 ${branch}——這部機現在同步了。`,
    rAdoptFailed: ({ branch, err }) =>
      `無法檢出 ${branch}：${err}\n  這裡已有的檔案會被覆蓋。請先移走或刪除它們，再拉取一次。`,
    rAlreadyCurrent: () => '已是最新。',
    rPulled: ({ n }) => `已拉取——更新了 ${n} 個檔案。`,
    rPullNext: () =>
      '若已開啟自動同步，監看程式會在幾秒內把這些送到每個代理；否則請執行 `agentgear sync`。',
    rIncluded: () => '（包含在內）',
    rExcluded: () => '（在同步根目錄之外——不會同步）',
    rNoRemoteSet: () => '未設定',
    rClean: () => '乾淨',
    rDirty: ({ n }) => `${n} 項未提交變更`,
    rAheadBehind: ({ ahead, behind }) => `領先 ${ahead}，落後 ${behind}`,
    rUsage: () => '用法：agentgear remote <init [網址]|push [訊息]|pull|status>',
  },
};

const norm = (s) => {
  if (!s) return null;
  const l = String(s).toLowerCase();
  // Language prefix decides first — the region alone must not (en_HK is English).
  if (l.startsWith('zh')) return 'zh';
  if (l.startsWith('en')) return 'en';
  if (/hant|hans|chinese/.test(l)) return 'zh';
  if (/english/.test(l)) return 'en';
  return null;
};

/**
 * Language persisted in the tool config (set by `init`). Without this, the same
 * machine flip-flops language between invocation contexts — a launchd/systemd
 * watcher has no locale env while an interactive shell does — and every managed
 * block (AGENTS.md / CLAUDE.md) gets rewritten back and forth on each sync.
 */
let cfgLang;
function configLang() {
  if (cfgLang === undefined) cfgLang = norm((loadConfig() || {}).lang);
  return cfgLang;
}

/** Resolve language: --lang flag > AGENTGEAR_LANG (or legacy ASL_LANG) env > saved config > system locale > English. */
export function resolveLang(options = {}) {
  return (
    norm(options.lang) ||
    norm(process.env.AGENTGEAR_LANG) ||
    norm(process.env.ASL_LANG) ||
    configLang() ||
    norm(process.env.LC_ALL) ||
    norm(process.env.LC_MESSAGES) ||
    norm(process.env.LANG) ||
    'en'
  );
}

export function makeT(lang) {
  const dict = M[lang] || M.en;
  return (key, vars) => {
    const entry = dict[key] ?? M.en[key];
    if (entry == null) return key;
    return typeof entry === 'function' ? entry(vars || {}) : entry;
  };
}

export function helpText(lang) {
  if (lang === 'zh') {
    return `
agentgear — 技能只裝一次，跨所有 AI 代理共用

用法
  agentgear <命令> [選項]            （別名：asl）

命令
  init           偵測代理、選定來源、併入散落的技能、建立連結
  sync [--all]   同步技能連結；--all 依次同步技能、MCP、CLI、指示和外掛
  diff           預覽五項同步將會變更的內容
  backup [list]  建立或列出本機設定快照
  restore <id>   還原本機快照，可先加 --dry-run 預覽
  status         顯示來源及各代理的連結狀態
  doctor [--fix] 檢查技能與附件、MCP 和外掛；--fix 修復可安全判定的連結
  mcp <子命令>   跨代理同步 MCP 伺服器設定（sync / status / import / auto）
  cli <子命令>   讓各代理知道你已安裝的 CLI（list / sync / add / remove）
  instructions   共用指示：一份正本（~/.agents/AGENTS.md）同步至每個代理的指示檔（sync / status）
  plugin <子命令> 跨代理共用外掛：經各代理自己的外掛命令安裝（sync / status / import / add / remove）
  remote <子命令> 用你自己的 git 倉庫令第二部機保持一致（init / push / pull / status）
  help           顯示說明

remote 子命令
  remote init [網址]  把 ~/.agents 變成 git 倉庫、寫入 .gitignore、設定 origin
  remote push [訊息]  提交並推送（若 mcp.json 帶有 env 機密則拒絕）
  remote pull         快進拉取；監看程式隨即把變更送到每個代理
  remote status       同步根目錄、遠端、分支、領先／落後、機密檢查

PLUGIN 子命令
  plugin import        把各代理已安裝的外掛加入 ~/.agents/plugins.json
  plugin sync          在每個代理安裝清單上的外掛；移出清單的只移除 agentgear 裝過的
  plugin add <外掛@marketplace> --from <owner/repo>   直接加入清單
  plugin status        各代理已裝／缺少／未共用的外掛
  plugin versions [id] 比較已安裝與上游版本和內容
  plugin update <id>   手動更新受管理的外掛，可先加 --dry-run 預覽

MCP 子命令
  mcp sync       將 ~/.agents/mcp.json 寫入各代理設定（Codex 用 TOML、其餘 JSON）
  mcp status     顯示來源與各代理已註冊的 MCP 伺服器
  mcp import     由現有各代理設定彙整出 ~/.agents/mcp.json
  mcp auto       開啟／關閉自動同步（來源一變更便自動執行 sync）on / off / status

選項
  --source <路徑>   覆寫唯一來源（技能為目錄，MCP 為 mcp.json 檔）
  --copy            以複製取代符號連結（Windows 無連結權限時）
  --dry-run         預覽支援的同步、還原或維護操作
  --from <來源>     plugin add：marketplace 所在（owner/repo、git 網址或路徑）
  --lang <en|zh>    指定語言（亦可用環境變數 AGENTGEAR_LANG）
  -y, --yes         不詢問，init 的問題全部答「是」
  --plan            init：以 JSON 列出會問的問題，不寫入（供代理先問用戶）
  --no-global       init：經 npx 執行時，不要全域安裝 agentgear
  --migrate <yes|no> --share-plugins <all|none|id,id> --auto <yes|no>
                    init：逐題給出答案，不顯示選單
  -v, --version     顯示版本

範例
  npx @uginven/agentgear init
  agentgear sync
  agentgear mcp import
  agentgear mcp sync --dry-run

技能：唯一來源預設為 ~/.agents/skills（Codex 桌面應用程式直接讀取的工具管理標準倉）。
裝一次、執行 sync，Claude Code、Codex CLI 與 Antigravity 便會一併取用。
MCP：MCP 伺服器無法用符號連結共用（各代理設定格式不同），改以單一來源
~/.agents/mcp.json 自動寫入各代理。代理自有項目（Codex 的 .system/、node_repl 等）永不更動。
⚠ mcp.json 與各代理設定可能含 API 金鑰，切勿提交到版本庫。
`;
  }
  return `
agentgear — install a skill once, share it across every AI agent

USAGE
  agentgear <command> [options]      (alias: asl)

COMMANDS
  init            Detect agents, choose the source, migrate stray skills, link everything
  sync [--all]    Sync skill links. Use --all for skills, MCP, CLIs, instructions and plugins
  diff            Preview changes across all five sync stages
  backup [list]   Create or list private local settings snapshots
  restore <id>    Restore a local snapshot (supports --dry-run)
  status          Show the source and each agent's link state
  doctor [--fix]    Check links, skill attachments, MCP and plugins. --fix repairs safe link issues
  mcp <subcmd>    Sync MCP server config across agents (sync / status / import / auto)
  cli <subcmd>    Make every agent *aware* of your installed CLIs (list / sync / add / remove)
  instructions    Shared instructions: one canonical ~/.agents/AGENTS.md synced into every agent's file (sync / status)
  plugin <subcmd> Share plugins across agents, installed through each agent's own plugin command (sync / status / import / add / remove)
  remote <subcmd> Keep a second machine in step via your own git repo (init / push / pull / status)
  help            Show this help

REMOTE SUBCOMMANDS
  remote init [url]  Make ~/.agents a git repo, write .gitignore, set origin
  remote push [msg]  Commit and push (refuses if mcp.json carries env secrets)
  remote pull        Fast-forward pull; the watcher then updates every agent
  remote status      Sync root, remote, branch, ahead/behind, secret check

PLUGIN SUBCOMMANDS
  plugin import        Add the plugins your agents already have to ~/.agents/plugins.json
  plugin sync          Install every listed plugin in each agent; a plugin leaving the list is removed only where agentgear installed it
  plugin add <plugin@marketplace> --from <owner/repo>   Add one to the list directly
  plugin status        Shared installed / missing / not-shared plugins per agent
  plugin versions [id] Compare installed versions and contents with the configured source
  plugin update <id>   Update a managed plugin explicitly (supports --dry-run)

MCP SUBCOMMANDS
  mcp sync        Write ~/.agents/mcp.json into each agent's config (Codex TOML, others JSON)
  mcp status      Show the source and each agent's registered MCP servers
  mcp import      Seed ~/.agents/mcp.json from existing agent configs
  mcp auto        Turn automatic sync on/off (runs sync whenever the source changes) on/off/status

OPTIONS
  --source <path>  Override the source (a directory for skills, the mcp.json file for MCP)
  --copy           Copy skills instead of symlinking (Windows without symlink rights)
  --dry-run        Preview a supported sync, restore or maintenance operation
  --from <source>  plugin add: where the marketplace lives (owner/repo, git URL or path)
  --lang <en|zh>   Force language (or set the AGENTGEAR_LANG environment variable)
  -y, --yes        Don't prompt: answer yes to every init question
  --plan           init: list its questions as JSON, write nothing (for an agent to ask the user first)
  --no-global      init: when run through npx, don't install agentgear globally
  --migrate <yes|no> --share-plugins <all|none|id,id> --auto <yes|no>
                   init: answer each question without the menus
  -v, --version    Print the version

EXAMPLES
  npx @uginven/agentgear init
  agentgear sync
  agentgear mcp import
  agentgear mcp sync --dry-run

Skills: source of truth defaults to ~/.agents/skills (the tool-managed store the Codex
desktop app reads). Install a skill there once, run \`sync\`, and Claude Code, Codex CLI
and Antigravity all pick it up.
MCP: MCP servers can't be shared by symlink (each agent's config format differs), so a
single source ~/.agents/mcp.json is written into every agent instead. Agent-owned entries
(Codex's .system/, node_repl, etc.) are never touched.
⚠ mcp.json and agent configs may contain API keys — never commit them.
`;
}
