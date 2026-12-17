# Blocked Prompt Notice

A `UserPromptSubmit` hook can refuse a prompt before it reaches the model. The usual case is an organization security policy installed machine-wide through Claude Code managed settings (for example a DLP / AI-security scanner), but any hook of that type can do it. The CLI then ends the turn at once with no reply.

ClaUi shows such a prompt as **blocked** instead of going idle silently:

- the bubble of the refused prompt gets a red border and a "נחסמה" badge;
- under the text, a notice box says "ההודעה נחסמה ולא נשלחה למודל" and shows the hook's reason (policy name, what was blocked);
- when the reason contains a web link (the page for appealing the block), a "בקש אישור" button opens it in the browser.

The marking is shown live, and again whenever the session is reopened (the blocked prompt is restored from the session file, in its original place).

Applies to Claude tabs (everything that runs through `SessionTab`). Codex tabs are not covered.

## How the CLI reports a blocked prompt

Verified against Claude Code CLI 2.1.348, for both ways a hook can block (JSON `{"decision":"block","reason":...}` and exit code 2). Fixtures: `tests/fixtures/prompt-block/`.

| Where | Shape |
|-------|-------|
| stdout, first | `{"type":"system","subtype":"informational","level":"warning","content":"<notice>","prevent_continuation":true,"prompt_submit_outcome":{"kind":"blocked_by_hook","prompt_kept":false,"reason":"<reason>"}}` |
| stdout, then | `{"type":"result","subtype":"success","is_error":false,"num_turns":0,"result":"<notice>","prompt_ending":{"kind":"blocked_by_hook"}}` |
| Session file (JSONL) | `{"type":"system","subtype":"informational","level":"warning","preventContinuation":true,"content":"<notice>","promptSubmitEnding":{"ending":{"kind":"blocked_by_hook","reason":"<reason>"},"promptKept":false}}` |

`<notice>` is:

```
UserPromptSubmit operation blocked by hook:
<reason, may span several lines>

Original prompt: <the refused prompt>
```

With exit code 2 the reason inside the notice is prefixed by the hook command (`[<command>]: <reason>`); the structured `reason` field is clean in both variants.

The refused prompt is **not** written to the session file as a `user` entry. Its text survives only inside the notice, after `Original prompt: `.

## Data flow

```
Live
  CLI stdout  system/informational (blocked_by_hook)
     -> SessionTab.wireProcessEvents       parsePromptBlockedStreamEvent()
     -> MessageHandler.handlePromptBlocked  posts `promptBlocked`, sets promptBlockedClosing
  CLI stdout  result (num_turns 0)
     -> MessageHandler.handleResultEvent    finishBlockedPrompt(): busy off, no turn recorded
  webview  `promptBlocked`
     -> store.markPromptBlocked()           flags the matching bubble (or adds one)
     -> MessageBubble                       badge + notice box + "בקש אישור"

History (session reopened)
  ConversationReader.readSession(..., { includeBlockedPrompts: true })
     -> parsePromptBlockedTranscriptEntry() -> user message with `blocked: { reason, approvalUrl }`
     -> `conversationHistory` -> same bubble rendering
```

## Extension side

**`src/extension/process/promptBlock.ts`** - pure parser (no vscode / fs).

| Export | Purpose |
|--------|---------|
| `PromptBlockDetails { reason; approvalUrl?; promptText? }` | What is known about one blocked prompt |
| `parsePromptBlockedStreamEvent(event)` | Live `system` event. Blocked when `prompt_submit_outcome.kind === 'blocked_by_hook'` or `content` starts with the notice header |
| `parsePromptBlockedResultEvent(event)` | Live `result` event. Blocked when `prompt_ending.kind === 'blocked_by_hook'`, or `num_turns === 0` and `result` starts with the notice header |
| `parsePromptBlockedTranscriptEntry(entry)` | Session-file entry. Blocked when `promptSubmitEnding.ending.kind === 'blocked_by_hook'` or `content` starts with the notice header |
| `extractApprovalUrl(reason)` | First `http(s)` URL in the reason, trailing sentence punctuation removed |

The reason is taken from the structured field when present, otherwise from the notice. The `Original prompt: ` marker is searched only after the reason's position, because the reason is free text.

**`src/extension/session/SessionTab.ts`** - in `wireProcessEvents`, every `system` event goes through `parsePromptBlockedStreamEvent`; a match calls `messageHandler.handlePromptBlocked()`. `loadAndSendConversationHistory` reads with `includeBlockedPrompts: true`.

**`src/extension/webview/MessageHandler.ts`**

- `handlePromptBlocked(details)` - sets `promptBlockedClosing` and posts `promptBlocked`. Only the first line of the reason is logged; the prompt text is never logged.
- `handleResultEvent` - when `promptBlockedClosing` is set, or the result itself parses as blocked (covers a missing notice event), it calls `finishBlockedPrompt()` and returns: activity indicator cleared, `processBusy: false`, and **no** `turnComplete`, turn record, checkpoint or turn analysis (nothing ran).
- `promptBlockedClosing` resets on `messageStart` and on clear/restart.
- `describeUrlForLog()` - links opened through `openUrl` are logged without their query string and fragment (the appeal link carries the user, device and policy in its query).

**`src/extension/session/ConversationReader.ts`** - `readSession(sessionId, workspacePath?, claudeConfigDir?, options?)` with `ReadSessionOptions { includeBlockedPrompts?: boolean }`. When set, a blocked-prompt `system` entry becomes `{ id: 'history-blocked-N', role: 'user', content: [text], source: 'input', blocked: { reason, approvalUrl } }` at its position in the conversation. The default is **off**: every other reader of a session (handoff snapshots, summaries, Remote Control disk reads) gets the conversation the model actually saw, so refused text is never fed back to a model.

**Messages** (`src/extension/types/webview-messages.ts`)

| Type | Fields |
|------|--------|
| `PromptBlockedMessage` (`promptBlocked`, extension -> webview) | `reason`, `approvalUrl?`, `promptText?` |
| `PromptBlockInfo` | `reason`, `approvalUrl?` |
| `SerializedChatMessage.blocked?` | `PromptBlockInfo` on a restored blocked prompt |

## Webview side

**`src/webview/utils/promptBlock.ts`** - pure helpers.

| Export | Purpose |
|--------|---------|
| `findBlockedPromptTargetIndex(messages, promptText)` | 1. the most recent unflagged user message among the last 30 whose text equals the refused prompt; 2. otherwise the last message when it is an unflagged user message; otherwise `-1` |
| `toTranscriptMessageIndex(messages, chatIndex)` | Chat-list position -> session-file position (blocked bubbles are not in the session file) |
| `reasonWithoutApprovalUrl(reason, approvalUrl)` | Reason text without the raw link (the button replaces it) |
| `isOpenableApprovalUrl(url)` | Only `http` / `https` links get a button |

**`src/webview/state/store.ts`** - `ChatMessage.blocked?: PromptBlockInfo`; `markPromptBlocked({ reason, approvalUrl, promptText })` flags the target bubble, or appends a flagged `user-blocked-<ts>` bubble when the refused prompt has none.

**`src/webview/hooks/useClaudeStream.ts`** - `case 'promptBlocked'`; `blocked` is carried through both history hydrations (`conversationHistory`, `forkInit`).

**`src/webview/components/ChatView/MessageBubble.tsx`** - class `message-blocked`, badge `.prompt-blocked-badge`, notice `.prompt-blocked-notice` (title, reason with `dir="auto"`, button `.prompt-blocked-approval-btn` posting `{ type: 'openUrl', url }`). Styles in `src/webview/styles/global.css`.

**`src/webview/components/ChatView/MessageList.tsx`** - both fork paths (`handleFork`, the BTW fork) send `forkMessageIndex` through `toTranscriptMessageIndex`, so a fork below a blocked bubble cuts the session file at the right message.

The Edit button on a blocked bubble works as on any prompt: the text can be corrected and sent again.

## Other consumers of `promptBlocked`

| Consumer | Behavior |
|----------|----------|
| Tab unread dot (`TabAttentionTracker`) | An unseen tab turns red: the user has to act. See `TAB_UNREAD_INDICATOR.md` |
| Remote Control turn result (`TurnWaiter`) | `status: "error"`, `error: "Prompt blocked by a UserPromptSubmit hook: <first line of reason>"`, also though `processBusy:false` follows. See `REMOTE_CONTROL_MCP.md` |
| Remote Control transcript and events (`TabStateTracker`, `blockedPromptRedaction.ts`) | The entry is flagged `blocked: true` and its text is replaced by a placeholder; the event log stores `promptBlocked` without `promptText` and blocked history messages without their text. Remote callers are usually other models, and the hook's decision is that this text must not reach one |

## Tests

- `npm run test:prompt-block` - `tests/unit/promptBlock.test.ts` (parser, against the real CLI fixtures), `tests/unit/promptBlockChat.test.ts` (webview helpers), `tests/unit/ConversationReader.test.ts` (restore in order, opt-in only).
- `npm run test:tabs` - red dot on a blocked prompt.
- `npm run test:remote-control` - turn status, transcript flag, withheld text in event payloads.
- `npm run test:truncator` - fork cut points.

## Limits

- Codex tabs do not show the notice.
- ClaUi's own one-shot helper calls to the CLI (session naming, summaries and similar) can be refused by the same hook; they fail quietly, and the feature they serve simply produces nothing.
- The reason is shown as the hook wrote it (usually English). The real cause of an organization block is in the security team's console, not on this machine.
- The Remote Control event log still holds the `sendMessage` / `userMessage` events recorded before the hook answered; only the transcript and later events withhold the text.
- A link is recognized only as the first `http(s)` URL in the reason; trailing `.,;:!?` is treated as sentence punctuation.

Related: `STREAM_JSON_PROTOCOL.md` (event shapes), `TAB_UNREAD_INDICATOR.md`, `REMOTE_CONTROL_MCP.md`, `SLASH_COMMANDS.md` (the similar `/compact` closing-result handling).
