# Git Push Button

One-click git add/commit/push from the status bar UI, driven by VS Code configuration.

## What It Does

A "Git" control in the status bar executes `scripts/git-push.ps1` which:
1. Stages all changes (`git add -A`) and commits them with the session tab name as the commit message, if there are any
2. Pushes the current branch with `--follow-tags`, also when nothing was committed, so commits and release tags made elsewhere (`vsce publish patch`, an earlier failed push) reach the remote too

## Key Files

| File | Role |
|------|------|
| `src/webview/components/StatusBar/StatusBar.tsx` | Git button group rendering and collapsed-mode placement |
| `src/webview/components/InputArea/InputArea.tsx` | Git push toast notification, config panel rendering, settings request on mount |
| `src/webview/components/InputArea/GitPushPanel.tsx` | Configuration panel component |
| `src/extension/webview/MessageHandler.ts` | `handleGitPush()` executes the script, `sendGitPushSettings()` syncs config |
| `src/extension/session/SessionTab.ts` | Wires `setSessionNameGetter` so MessageHandler can access the tab name |
| `src/webview/state/store.ts` | `gitPushSettings`, `gitPushResult`, `gitPushConfigPanelOpen`, `gitPushRunning` |
| `src/extension/types/webview-messages.ts` | `GitPushRequest`, `GitPushConfigRequest`, `GetGitPushSettingsRequest`, `GitPushResultMessage`, `GitPushSettingsMessage` |
| `scripts/git-push.ps1` | PowerShell script that performs the actual git operations |
| `package.json` | `claudeMirror.gitPush.*` settings schema |

## Configuration

| Setting | Default | Description |
|---------|---------|-------------|
| `claudeMirror.gitPush.enabled` | `false` | Whether the feature is ready to use |
| `claudeMirror.gitPush.scriptPath` | `"scripts/git-push.ps1"` | Script path relative to workspace root |
| `claudeMirror.gitPush.commitMessageTemplate` | `"{sessionName}"` | Commit message template; `{sessionName}` is replaced with the tab name |

## UI Components

### Git Button
- Location: Bottom status bar
- Expanded mode: visible inline as a joined `Git` + `*` control group
- Collapsed mode: moved into the `Tools` dropdown group
- Minimal mode: moved into the single `Menu` dropdown
- When configured (`enabled=true`): clicking executes the push script
- When not configured: clicking opens the config panel
- Shows "..." while the push is running
- In provider modes that do not support Git Push, the Git button stays visible but is disabled with a tooltip explanation

### Gear Toggle
- Small `*` button joined to the right of the Git button in the status bar
- Always available - opens/closes the config panel regardless of config state
- In provider modes that do not support Git Push, the gear toggle stays visible but is disabled

### Config Panel
- Shows above the input area when open
- Displays status indicator (green dot = configured, orange = not configured)
- When configured: shows current script path and commit message template
- Text input for asking Claude to set up or modify the configuration
- "Ask Claude" button sends the instruction as a message to the active Claude session

### Toast Notification
- Appears above the input area after a push completes
- Green for success, red for error (shows error message)
- Auto-dismisses after 5 seconds
- Dismiss button for manual close

## Data Flow

### Push Execution
```
Click "Git" button
  -> postToExtension({ type: 'gitPush' })
  -> MessageHandler.handleGitPush()
  -> Reads claudeMirror.gitPush.* config
  -> Resolves script path relative to workspace root
  -> child_process.execFile('powershell', ['-File', script, '-Message', commitMsg])
  -> On completion: postMessage({ type: 'gitPushResult', success, output })
  -> Store updates -> Toast renders (auto-dismiss 5s)
```

### Configuration Request
```
Type instruction in panel -> click "Ask Claude"
  -> postToExtension({ type: 'gitPushConfig', instruction })
  -> MessageHandler sends prefixed prompt to Claude CLI
  -> Claude modifies VS Code settings
  -> onDidChangeConfiguration fires
  -> sendGitPushSettings() updates webview
```

### Settings Sync
- On webview ready: `getGitPushSettings` request -> `sendGitPushSettings()` response
- On config change: `watchConfigChanges` detects `claudeMirror.gitPush` change -> auto-sends to webview

## Script Details

`scripts/git-push.ps1` accepts a `-Message` parameter:
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/git-push.ps1 -Message "commit message"
```

The script runs from the workspace (`scripts/**` is excluded from the `.vsix` by `.vscodeignore`), so edits take effect on the next click without a deploy. It is a script of this repository, not part of the extension: other workspaces provide their own script at `claudeMirror.gitPush.scriptPath`.

- **Commit step:** only when `git status --porcelain` shows changes; otherwise prints `Nothing to commit - working tree clean.` and continues.
- **Push step (always):** `git push --follow-tags` to the branch's push target. A branch without an upstream is published with `--set-upstream origin <branch>`; a detached HEAD fails with a clear message. `--follow-tags` sends only annotated tags that point into the pushed history.
- **Result line:** `All changes committed and pushed`, `Pushed commits that were not on the remote yet`, or `Nothing to push - the remote already has everything`, followed by git's own output (its `To <url>` line shows where the push went).
- **Errors:** written to stderr as `git-push failed: <reason>` (exit 1). `Invoke-GitCaptured` turns each git stderr line into plain text, so Windows PowerShell's `NativeCommandError` / `At line:...` decoration never reaches the toast.
- **Limits:** pushes only the current branch (not `main` when working on another branch); a 120-second timeout in the extension prevents hanging. The extension shows stdout + stderr in the toast.
- **Tests:** `npm run test:git-push-script` (`tests/scripts/gitPushScript.test.ts`) runs the real script with Windows PowerShell against a sandbox remote: commit + push, clean tree with a version commit + tag, nothing to push, new branch, rejected push.

## Git Environment Repair

The script inherits the extension host's environment. When VS Code is launched from the Codex desktop app, that environment holds `GIT_CONFIG_COUNT` but not its empty `GIT_CONFIG_VALUE_<i>` entries, and git then refuses every command:

```
error: missing config value GIT_CONFIG_VALUE_0
fatal: unable to parse command-line config
git-push failed: git status failed (exit 128). Is this a git repository with git on PATH?
```

`repairGitConfigEnv()` (`src/extension/process/gitConfigEnv.ts`) runs at the start of `activate()` and restores the missing values as empty, so the button, the DLP diff scan, and Claude / Codex sessions all get a working git. When it changes something, the ClaUi log shows a `[GitEnv] Restored missing ...` line. Detail: `API_KEY_MANAGEMENT.md` (section "Git Config Env Repair").
