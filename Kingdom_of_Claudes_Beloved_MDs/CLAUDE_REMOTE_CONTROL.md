# Remote Control (Phone & Web)

A lime button in the ClaUi status bar that shares **the current chat tab's own Claude Code session** with claude.ai/code and the Claude mobile app (Code tab). The same conversation continues there: messages typed on the phone run in this tab's CLI process on this computer, and show up in the ClaUi chat. Code execution and file access stay local; the CLI makes outbound HTTPS requests only.

This is the same mechanism the official Claude Code VS Code extension uses for `/remote-control`: a `remote_control` control request on the CLI's stream-json stdin. ClaUi does **not** run `claude remote-control` (server mode). Server mode can only create new sessions.

Not to be confused with **Remote Control (MCP)** (`src/extension/remote-control/`, `REMOTE_CONTROL_MCP.md`), which lets local scripts and MCP clients drive ClaUi. Internal names use `claudeRemote` to keep the two apart.

## CLI protocol (verified against Claude Code 2.1.285)

| Direction | Message |
|-----------|---------|
| stdin | `{"type":"control_request","request_id":X,"request":{"subtype":"remote_control","enabled":true,"name":"<title>","keep_session_on_exit":true,"reattach_session_id":"cse_..."}}` |
| stdout | `{"type":"control_response","response":{"subtype":"success","request_id":X,"response":{"session_url":"https://claude.ai/code/session_...","connect_url":...,"environment_id":...,"bridge_epoch":1,"bridge_session_id":"cse_..."}}}` |
| stdout | `{"type":"control_response","response":{"subtype":"error","request_id":X,"error":"..."}}` on failure (e.g. not signed in to claude.ai) |
| stdout | `{"type":"system","subtype":"bridge_state","state":"ready"\|"connected"\|"disconnected"\|"failed","detail"?:...}` |
| stdin | `{"type":"control_request",...,"request":{"subtype":"remote_control","enabled":false}}` turns it off |

- `reattach_session_id`: after a hard kill and `--resume <same conversation>`, enabling with the previous `bridge_session_id` returns the **same** remote session. This works right after the initialize handshake, before any user message.
- `keep_session_on_exit: true`: the remote session is not archived when the process exits. ClaUi respawns the CLI often, so the phone keeps one session.
- Phone messages arrive on stdout as ordinary `user` events. MessageHandler renders user envelopes that arrive while the tab is idle.

## Key files

| File | Role |
|------|------|
| `src/extension/process/ClaudeProcessManager.ts` | Control-request plumbing (see below) |
| `src/extension/claude-remote/tabRemoteControl.ts` | Pure per-tab state machine (ports-injected, unit-tested) |
| `src/extension/claude-remote/claudeRemoteLogic.ts` | Pure helpers: link validation, response parsing, session title, timestamp pruning |
| `src/extension/claude-remote/claudeRemoteCommands.ts` | One-time consent modal, open/copy link, palette commands on the active tab |
| `src/extension/session/SessionTab.ts` | Owns a `TabRemoteControl` (see below) |
| `src/extension/webview/MessageHandler.ts` | `WebviewBridge` Remote Control methods + routing of `claudeRemote*` messages |
| `src/extension/webview/CodexMessageHandler.ts` | Replies `supported: false` (button hidden in Codex tabs) |
| `src/webview/components/StatusBar/ClaudeRemoteButton.tsx` | Lime button (`src/webview/assets/lime-icon.png`) + popover (in `status-bar-right`, left of Help) |
| `tests/unit/claudeRemoteLogic.test.ts`, `tests/unit/tabRemoteControl.test.ts` | `npm run test:claude-remote` |

`ClaudeProcessManager.ts` adds:
- A process `generation` counter.
- `'spawned' {generation, resumeSessionId, fork}` and `'ended' {generation, sessionId, reason: 'stopped'|'exited'}` events. `ended` fires exactly once per process, before the legacy `'exit'` listeners.
- `sendControlRequest()`: a pending map keyed by `request_id`, rejection when the process ends or restarts, and a lazy initialize handshake (supervised mode skips it at spawn).
  - It has a 60 s timeout. A timeout rejects with `code: 'CONTROL_REQUEST_TIMEOUT'`; the outcome is unknown, so the controller treats it as "maybe on" and switches Remote Control off to be sure.
- `pendingStart`: the start() still on its way to spawning. Other callers wait for it instead of spawning a duplicate CLI.

`SessionTab.ts` owns a `TabRemoteControl`, wires the `spawned`/`ended`/`bridge_state` events, and adds `ensureRunningForRemoteControl()`. It also keeps a shared tab out of hibernation.

## State machine (`TabRemoteControl`)

The user's intent (`desired`) is kept separate from what the running CLI has (`connectedGeneration`). A single serialized reconcile chain sends enable/disable requests to bring them together, so double clicks, toggles and respawns never race on the wire.

| Status | Meaning |
|--------|---------|
| `off` | Not shared |
| `connecting` | First enable in flight |
| `connected` | Live; link shown |
| `reconnecting` | CLI respawned (reattaching) or the link dropped (`bridge_state: disconnected`) |
| `offline` | Still wanted, but no CLI process is running |
| `disconnecting` | Turn-off sent, waiting for the CLI |
| `error` | `error` text; Retry / Dismiss |

### Remote session binding

`binding = { bridgeSessionId, sessionUrl, conversationId, accountKey }`.

On every `spawned` event (whether sharing is on or not), the binding is kept only when all of these hold:
- the process resumes the same conversation id (unknown counts as same),
- it is not a fork,
- it runs on the same account (`CLAUDE_CONFIG_DIR`).

Otherwise the binding is dropped, and the next enable creates a new remote session. This covers `/clear` / `restartFresh`, a new session, fork, and an account switch. Turning off keeps the binding, so turning on again reattaches the same phone session.

### Events

- **enable()**:
  1. Unsupported tab: error with the reason.
  2. One-time consent (`claui.claudeRemote.consentAccepted` in globalState).
  3. `desired = true`.
  4. No process running: `ensureRunningForRemoteControl()`, whose spawn triggers the reconcile. Otherwise reconcile now.
- **connect**: `{enabled:true, keep_session_on_exit:true, name?: tab title, reattach_session_id?: binding id}`. The title is skipped for default `ClaUi N` titles; the CLI then derives one.
  - Success: store the validated link, status `connected`.
  - Error: `desired = false`, status error. A failed **reattach** never silently creates a second session: the binding is dropped and Retry starts a fresh one.
  - A reply without a valid `https://claude.ai/code` link is turned straight back off and reported.
- **disable()**: `desired = false`. Shows `disconnecting` until the CLI acknowledges `{enabled:false}` (or the process is gone).
- **spawned**: update the binding. If desired, go to `reconnecting`/`connecting` and reconcile. If the tab became unsupported (switched to a bridge model), turn off.
- **ended**:
  - Record the conversation id into the binding.
  - If desired, go to `offline`.
  - `reason: 'exited'` (crash, or cancel) schedules an automatic restart after 3 s. It is skipped when ClaUi respawns first (cancel auto-resume) and bounded to 3 per 10 minutes, because the phone cannot wake ClaUi.
  - `reason: 'stopped'` (Stop, hibernate, deliberate restarts) does not restart. Restart flows spawn on their own.
- **bridge_state**:
  - `connected` sets status `connected`.
  - `disconnected` (while connected) sets `reconnecting`; the CLI retries itself.
  - `failed` sets error and `desired = false`, with no automatic retry. This covers another device taking over, an archived session, and policy changes.

### `ensureRunningForRemoteControl()` (SessionTab)

Resumes the tab's own conversation, never an unrelated one. It picks the first case that applies:
1. Deferred first spawn: `ensureStarted()`.
2. Light hibernation: `wakeFromHibernation('remote-control')`.
3. A known session id (pending resume, current, or last known): `supersedeSleepLifecycle` + `processManager.start({resume, skipReplay: true, model, cwd, account...})`, then a `sessionStarted` message (no `isResume`) so a tab whose crash posted `sessionEnded` gets its input back.
4. Otherwise: error "Send a message in this chat first".

Before any of these, it waits for a start that is already in flight (`processManager.pendingStart`). Silent resume, lazy wake or cancel auto-resume may already be spawning the CLI.

## Webview messages

| Direction | Type | Handled by |
|-----------|------|-----------|
| WV -> Ext | `claudeRemoteEnable` / `claudeRemoteDisable` | `SessionTab.enableRemoteControl()` / `disableRemoteControl()` |
| WV -> Ext | `claudeRemoteCopyLink` / `claudeRemoteOpenLink` | Validated link -> clipboard / browser |
| WV -> Ext | `claudeRemoteRequestState` | Sent on every webview mount; tab replies with its snapshot |
| Ext -> WV | `claudeRemoteState` | `{ supported, status, sessionUrl, error }`, posted by the tab itself (per tab, not broadcast) |

## Commands

| Command | Palette |
|---------|---------|
| `claudeMirror.claudeRemote.toggle` | ClaUi: Remote Control (Phone & Web): Turn On/Off for This Chat |
| `claudeMirror.claudeRemote.copyLink` | ...: Copy Session Link |
| `claudeMirror.claudeRemote.openLink` | ...: Open Session in Browser |

All three act on the active tab. No settings.

## UI

- Icon: `src/webview/assets/lime-icon.png`, a transparent 64px PNG cut out of `images/Lime.jpeg` (that JPEG has a baked-in checkerboard, so it is not used directly and is excluded from the VSIX). Webpack's `asset/inline` rule embeds it in `webview.js` as a `data:` URI, which the webview CSP `img-src` allows. Muted (partly grayscale) when off; full color on hover and while on.
- The button is hidden when `supported` is false: Codex tabs, bridge models, Happy, and Smart Search tabs.
- Off: a click turns it on. The VS Code consent modal appears the first time only.
- Any other state: a click opens a popover with the status text and the session link. Actions depend on the state: Open in browser / Copy link, Reconnect (offline), Retry / Dismiss (error), Turn off.
- Dot on the icon: green = connected, pulsing amber = connecting / reconnecting / disconnecting, amber = paused (offline), red = error.
- There is no QR code, as in the official VS Code extension. The session appears in the Claude app's Code tab list, titled with the tab name.
- Help panel entries: `statusbar-remote-control-phone`, `commands-claude-remote`.

## Security

- MCP Remote Control policy (`accessPolicy.ts`): `claudeRemoteEnable`, `claudeRemoteDisable`, `claudeRemoteCopyLink` and `claudeRemoteOpenLink` are **blocked**. `claudeRemoteRequestState` is a query. Every `claudeMirror.claudeRemote.*` command is blocked. An MCP caller can never share a chat to claude.ai, read its link, or turn the user's sharing off.
- Only validated `https://claude.ai/code` links are stored, shown, opened or copied. The webview never sends a URL.
- The consent modal explains that the conversation syncs through Anthropic's servers while sharing is on.

## Requirements and limitations

- Needs a claude.ai subscription login (Pro, Max, Team or Enterprise). On Team/Enterprise an Owner must enable Remote Control.
- If ClaUi's stored API key (`setApiKey`), an `ANTHROPIC_API_KEY`, Bedrock/Vertex/Foundry, or a non-Anthropic base URL is in effect, the CLI refuses. Its error text is shown in the popover.
- VS Code must stay open. A shared tab is never auto-hibernated.
- After a window reload, sharing is off again. The remote session stays in the claude.ai list, but turning it on again creates a new one, because the binding is in memory only.
- Not verified live:
  - a phone message sent while a local turn is still running (MessageHandler suppresses unfamiliar user envelopes mid-turn; the reply still renders),
  - remote history after edit-and-resend truncation.
