# Blocked Prompt Notice

A `UserPromptSubmit` hook can refuse a prompt before it reaches the model. The usual case is an organization security policy installed machine-wide through Claude Code managed settings (for example a DLP / AI-security scanner), but any hook of that type can do it. The hook also sees prompts the user did not type: a background agent's report, a message from another session, a timer wake-up.

ClaUi shows such a prompt as **blocked** instead of going idle silently. The bubble has:

- a red border and a "נחסמה" badge; a prompt the user did not type is headed "Automatic" and carries a chip ("הודעה אוטומטית: דוח של סוכן רקע" / "הודעה מסשן אחר"); one whose origin an older CLI did not report is headed "Unknown origin", and a late refusal from the session the tab showed before carries the chip "מסשן קודם";
- the refused text, as plain text, collapsed to about 8 lines when long ("הצג הכל" / "צמצם"), with suspected fragments marked;
- a notice box: "ההודעה נחסמה ולא נשלחה למודל", the hook's reason, and a "בקש אישור" button when the reason contains a web link;
- a link to a text file with the full refused text, and "העתק נתיב";
- "קטעים חשודים (זיהוי מקומי)": fragments that look sensitive, each with the text around it. A click opens the file with that fragment selected.

The policy reports only its name, never what triggered it. The fragments are therefore a local guess and are labeled as one.

All of this is shown live, and again whenever the session is reopened. Applies to Claude tabs (everything that runs through `SessionTab`). Codex tabs are not covered.

## How the CLI reports a blocked prompt

Verified against Claude Code CLI 2.1.348 to 2.1.355, for both ways a hook can block (JSON `{"decision":"block","reason":...}` and exit code 2). Fixtures: `tests/fixtures/prompt-block/`.

| Where | Shape |
|-------|-------|
| stdout, first | `{"type":"system","subtype":"informational","level":"warning","content":"<notice>","uuid":"...","prevent_continuation":true,"prompt_submit_outcome":{"kind":"blocked_by_hook","prompt_kept":false,"reason":"<reason>"},"prompt_hook_notice":{"kind":"blocked","event":"UserPromptSubmit","reason_at":n,"reason_end":n,"prompt_at":n,"content_length":n}}` |
| stdout, then | `{"type":"result","subtype":"success","is_error":false,"num_turns":0,"result":"<notice>","prompt_ending":{"kind":"blocked_by_hook"}}` |
| Session file (JSONL) | `{"type":"system","subtype":"informational","level":"warning","uuid":"...","content":"<notice>","promptSubmitEnding":{"ending":{"kind":"blocked_by_hook","reason":"<reason>"},"promptKept":false},"promptHookNotice":{"kind":"blocked","event":"UserPromptSubmit","reasonAt":n,"reasonEnd":n,"promptAt":n,"contentLength":n}}` |

The stdout event and the session-file record of one block carry the same `uuid` and `level`; stdout uses snake_case field names, the file camelCase. The record is normally on disk already when the event arrives.

`<notice>` for a prompt the user typed (`level: "warning"`):

```
UserPromptSubmit operation blocked by hook:
<reason, may span several lines>

Original prompt: <the refused prompt>
```

For an automatic prompt the notice has `level: "notice"`, ends after the reason and has no `promptAt`: the prompt is not echoed. Its text exists only in the earlier `queue-operation` / `enqueue` record of the session file.

With exit code 2 the reason inside the notice is prefixed by the hook command (`[<command>]: <reason>`); the structured `reason` field is clean in both variants.

The refused prompt is **not** written to the session file as a `user` entry.

A prompt can also be refused in the middle of a running turn. Then there is no closing `num_turns: 0` result: the turn goes on and ends with its own result.

## Data flow

```
Live
  CLI stdout  system/informational (blocked_by_hook)
     -> SessionTab.wireProcessEvents        parsePromptBlockedStreamEvent()
     -> MessageHandler.handlePromptBlocked -> BlockedPromptPublisher.handleNotice()
     -> BlockedPromptPublishGate            does the event belong to the session in the chat?
     -> BlockedPromptDetailsService.describeLiveBlock()
          not automatic: details and `promptBlocked` in the same tick
          automatic:     SessionNoticeScanner looks up the event's uuid in the session file (budget 2 s)
                         -> BlockedPromptPublishGate   still the same conversation?
     -> one `promptBlocked` message
  CLI stdout  result
     -> BlockedPromptPublisher.handleResult()
                                            num_turns 0: busy off, no turn recorded
                                            num_turns > 0: an ordinary turn
  webview  `promptBlocked`
     -> store.markPromptBlocked()           flags the typed bubble, or adds one
     -> MessageBubble + BlockedPromptDetails

History (session reopened)
  ConversationReader.readSession(..., { includeBlockedPrompts: true })
     -> BlockedPromptRecoveryIndex -> user message with text and `blocked`
     -> BlockedPromptDetailsService.enrichRestoredMessages()   fragments + file
     -> `conversationHistory` -> same bubble rendering
```

## Detection: `src/extension/process/promptBlock.ts`

Pure parser (no vscode / fs).

| Export | Purpose |
|--------|---------|
| `PromptBlockDetails { reason; approvalUrl?; promptText? }` | What one notice says |
| `parsePromptBlockedStreamEvent(event)` | Live `system` event. Blocked when `prompt_submit_outcome.kind === 'blocked_by_hook'` or `content` starts with the notice header |
| `parsePromptBlockedResultEvent(event)` | Live `result` event. Blocked when `prompt_ending.kind === 'blocked_by_hook'`, or `num_turns === 0` and `result` starts with the notice header |
| `parsePromptBlockedTranscriptEntry(entry)` | Session-file entry. |
| (both notice parsers) | The echoed prompt is cut at `prompt_hook_notice.prompt_at` / `promptHookNotice.promptAt` when present, otherwise after the `Original prompt: ` marker |
| `readPromptBlockNoticeIdentity(event)` | `uuid`, `level`, session id |
| `classifyBlockedPromptOrigin({ level, promptEchoed, text })` | `automatic` + `originKind` (`typed`, `task-notification`, `agent-message`, `other-automatic`, `unknown`). Automatic only when the CLI reports `level: "notice"`; everything else is handled like a typed prompt. No level and no echo (older CLI): `unknown`. The text never decides it, because anyone can type a text that starts with `<task-notification` / `<agent-message`; the tag only names the kind of a prompt that is automatic already |
| `classifyBlockedPromptResult(event, awaitingClosingResult)` | `not-blocked`, `close` or `announce-and-close` (the notice event was missed) |
| `extractApprovalUrl(reason)` | First `http(s)` URL in the reason, trailing sentence punctuation removed |

## Details: `src/extension/blocked-prompt/`

No module here imports `vscode`.

### `blockedPromptRecovery.ts` - the text of a prompt that was not echoed

`BlockedPromptRecoveryIndex` is fed the records of one session file in order; `add(record)` returns the result when the record is a block notice. The live path and the restore use the same class, so a block shows the same text in both.

Rule for a notice N without an echoed prompt:

1. Q is the nearest `queue-operation` before N, with no assistant record and no user record with string content between them. Q must be a `dequeue`, or a `remove` with reason `dropped_by_hook`, not later than N.
2. The candidates are the `enqueue` records before Q of the same session, not later than N, that were not matched to an earlier notice and whose text did not reach the model (in a `user` record, a `remove` record or a `queued_command` attachment).
3. One candidate: that is the text. Several, and Q is a `dequeue` 0 to 1 second (exclusive) after the candidate queued right before it: that one.
4. Otherwise `textSource: 'unavailable'`. Nothing is guessed.

### `sessionNoticeScanner.ts` - reading a live session file

Streams the file in 1 MB chunks through the index; a second call reads only what was added. A 75 MB file takes about 0.3 s without holding the event loop.

### `blockedPromptDetails.ts` - `BlockedPromptDetailsService` (one per tab)

- `describeLiveBlock(promptBlock, notice, onReady)` calls `onReady` exactly once.
  - Not automatic (level `warning`, or no level): before the method returns. With an echoed prompt the fragments and the file are ready too (synchronous scan and write); without one the text is `unavailable` and nothing is looked up. A Remote Control caller waits only about 0.7 s after the turn ends, so a late message would let it report a refused prompt as completed.
  - Automatic, echoed: at once, from the event.
  - Automatic, not echoed: the notice with the event's `uuid` is looked up in the session file, up to 4 looks 250 ms apart. Nothing else identifies a block (all refusals by one policy have the same reason text), and a wrong text is worse than none.
  - Automatic with no `uuid`, not found, over the 2 s budget, or any error: the notice is shown without the text (`unavailable`). The text appears when the session is reopened.
  - Lookups run one after the other, so automatic bubbles keep their order. Expired files are pruned in the background after the hand-over.
- `enrichRestoredMessages(messages, sessionId)` adds fragments and file to restored blocks. Synchronous (2 s budget), so the history is posted before the user can do anything else.
- Log lines hold origin, length, hash8, counts per kind and error codes. Never the text, a fragment or the path.

### `blockedPromptPublisher.ts` - `BlockedPromptPublisher` (one per `MessageHandler`)

- `handleNotice(promptBlock, notice)` posts `promptBlocked` and starts waiting for the closing result.
- `handleResult(event)`: `not-blocked` (ordinary result), `close` (closes a refused prompt; announces it first when the notice event was missed), `ignore` (closes one of a session that left the chat).
- The wait for the closing result ends on any result, on `messageStart`, when the conversation is replaced and when a new CLI process starts, so an empty error result of the next session is not swallowed.
- The event's own session id names the file to search and the folder to save in; the tab's current session stands in only when the event has none. When that session is not the one in the chat, at detection or when a lookup ends, only the bare notice is posted (`fromOtherSession: true`: no text, fragments or file, nothing saved). It gets a bubble of its own and does not affect the prompt or the Remote Control wait of the session in the chat.

### `blockedPromptPublishGate.ts` - `BlockedPromptPublishGate`

Knows which session is in the chat, also between the start of a process and the first event that reports its id (an event of any other session is then a late one of the previous process). Every lookup is bound to a generation and to the block's session. Another session in the chat: `basic`; same or not yet known session but another generation: `drop`; otherwise `publish`. The generation changes on start, resume, fork, clear, history load and dispose, and whenever a CLI process starts that does not resume the same session. A restart of the same session (a model switch, crash recovery) keeps the lookup.

### `blockedPromptSuspects.ts` - `findBlockedPromptSuspects(text)`

| Confidence | Fragments |
|------------|-----------|
| high | Secrets found by `CompositeSecretScanner` (keys, tokens, credentials, private keys, passwords); a standalone 9-digit number with a valid Israeli ID check digit; a number with the prefix and length of a known card network (Visa, Mastercard, American Express, Diners, Discover, JCB) that passes Luhn |
| medium | E-mail address, internal IP / host name (same scanner), Israeli phone number |
| low | `http(s)` links (at most 3), instruction-like phrases in English and Hebrew |

Each suspect has `kind`, a Hebrew `label`, `start` / `end` (UTF-16 offsets) and `before` / `match` / `after` for display (80 characters each side, whitespace collapsed). Overlaps keep the more certain suspect, then the longer. Sorted by confidence, then position; at most 20. The first 200,000 characters are scanned, in overlapping windows with very long runs cut short, because some scanner patterns are quadratic.

### `blockedPromptFile.ts` - the saved text

- Path: `<globalStorage>/blocked-prompts/<session id>/blocked_<YYYY-MM-DD_HH-mm-ss>_<hash8>.txt`. Outside the workspace, so it cannot be committed or found by a model that searches the project.
- Content: an English header (time, session, workspace, origin, length, reason, position and kind of each suspect, never its text), a delimiter line, the refused text verbatim.
- The same text in the same session reuses its file, so live and restore share one.
- Writing is confined to the folder: the root (`blocked-prompts`) or a session folder that is a link or junction, or a folder whose real path is outside the root, is refused; only a regular file is reused; new files are created exclusively and nothing is overwritten. Any refusal means "no link". The root is checked before opening and pruning as well.
- A saved file that the user edited is still linked (it is found by the hash in its name). The positions in it are unknown then, so a click on a fragment opens it without a selection.
- Files are deleted 30 days after they were last shown: on every save and on extension activation.
- `resolveBlockedPromptFile(root, path)` guards opening: only a file with our name pattern whose real path is inside the folder.

## Wiring

**`SessionTab.ts`** creates the service, passes notices to `handlePromptBlocked()` and reads history with `includeBlockedPrompts: true`. The `[DIAG] result raw` log line omits the body of a blocked result, which repeats the prompt.

**`MessageHandler.ts`**

- `handlePromptBlocked()`, `handleResultEvent()` and the lifecycle hooks (`discardPendingBlockedPrompts`, `handleConversationProcessStarted`) delegate to `BlockedPromptPublisher`.
- `handleResultEvent`: the closing result of a blocked prompt clears the activity indicator and posts `processBusy: false`, and records **no** `turnComplete`, turn record, checkpoint or turn analysis.
- `openBlockedPromptFile` opens the file and selects the fragment; a missing file gives a Hebrew warning.
- `describeUrlForLog()`: links opened through `openUrl` are logged without query string and fragment (the appeal link carries the user, device and policy in its query).

**`ConversationReader.ts`** - `includeBlockedPrompts` is **off** by default: every other reader of a session (handoff snapshots, summaries, Remote Control disk reads) gets the conversation the model actually saw, so refused text is never fed back to a model.

**Messages** (`src/extension/types/webview-messages.ts`)

| Type | Fields |
|------|--------|
| `PromptBlockInfo` | `reason`, `approvalUrl?`, `automatic?`, `originKind?`, `fromOtherSession?`, `textSource?`, `textLength?`, `suspects?`, `filePath?` |
| `PromptBlockedMessage` (`promptBlocked`, extension -> webview) | the same, plus `promptText?`, `blockedAtMs?` |
| `SerializedChatMessage.blocked?` | `PromptBlockInfo` on a restored blocked prompt |
| `ForkFromMessageRequest`, `ForkInitMessage` | `promptWasBlocked?`: the forked message was refused, so its `promptText` is withheld from Remote Control |
| `OpenBlockedPromptFileRequest` (`openBlockedPromptFile`, webview -> extension) | `filePath`, `range?` |

**Setting:** `claudeMirror.blockedPrompt.saveTextFile` (default `true`). Off: no file and no link; the text and the fragments are still shown.

## Webview side

**`src/webview/utils/promptBlock.ts`** - pure helpers.

| Export | Purpose |
|--------|---------|
| `findBlockedPromptTargetIndex(messages, promptText, isStandalone)` | Standalone: always `-1`, it never flags an existing bubble. Typed: 1. the most recent unflagged user message among the last 30 with the same text; 2. otherwise the last message when it is an unflagged user message; otherwise `-1` |
| `isAutomaticBlockedPrompt(message)` | Blocked and submitted by the CLI |
| `isStandaloneBlockedPrompt(message)` | Automatic, or from another session: not part of the conversation around it |
| `isUnknownOriginBlockedPrompt(message)` | An added bubble whose origin the CLI did not report |
| `splitBySuspects(text, blockInfo)` | Text segments for marking; marks nothing when the shown text is not the refused one (`textLength`) |
| `toTranscriptMessageIndex(messages, chatIndex)` | Chat-list position -> session-file position (blocked bubbles are not in the session file) |
| `reasonWithoutApprovalUrl`, `isOpenableApprovalUrl` | Reason without the raw link; only `http` / `https` links get a button |

**`store.ts`** - `markPromptBlocked()` flags the target bubble or appends a flagged `user-blocked-...` one. A standalone bubble has `source: 'auto-prompt'`, which excludes it from Edit, Fork, prompt navigation and the `wait_for_idle` baseline. It is also left out of the up-arrow history (`InputArea.tsx`) and does not end a turn when a checkpoint is looked up.

**`components/ChatView/BlockedPromptDetails.tsx`** - `BlockedPromptText`, `BlockedPromptDetails`, `BlockedPromptOriginChip`; used by `MessageBubble.tsx`. The path is copied inside the webview, because `copyToClipboard` is logged and visible to Remote Control. Styles: `.prompt-blocked-*` in `global.css`, no animations.

**`MessageList.tsx`** - both fork paths send `forkMessageIndex` through `toTranscriptMessageIndex`, so a fork below a blocked bubble cuts the session file at the right message.

The Edit button on a typed blocked bubble works as on any prompt: the text can be corrected and sent again.

## Other consumers of `promptBlocked`

| Consumer | Behavior |
|----------|----------|
| Tab unread dot (`TabAttentionTracker`) | An unseen tab turns red. See `TAB_UNREAD_INDICATOR.md` |
| Remote Control turn result (`TurnWaiter`) | `status: "error"`, `error: "Prompt blocked by a UserPromptSubmit hook: <first line of reason>"`. A standalone one is ignored: the caller's own turn is still running. See `REMOTE_CONTROL_MCP.md` |
| Remote Control transcript (`TabStateTracker`) | The entry is flagged `blocked: true` with a placeholder text; a standalone block is an entry of its own (`source: 'auto-prompt'`) |
| Remote Control events recorded earlier (`createRefusedTextScrubber()`, `EventLog.rewriteRecent()`) | When a refusal with a known text arrives, that text is replaced by the placeholder in the tab's stored events, both directions, last 500 events and 10 minutes. A refusal from another session posts no text, so `BlockedPromptPublisher` hands it over privately first (`forgetRefusedText` -> `remoteControlTap.forgetRefusedText()`); it is neither posted nor recorded. A text under 16 characters is replaced only where it is the whole value |
| Remote Control events (`blockedPromptRedaction.ts`) | An allow-list: `reason`, `approvalUrl`, `automatic`, `fromOtherSession`, `originKind`, `textSource`, `textLength`, `suspectCount`, `hasFile`. Applies to `promptBlocked`, to blocked messages in any `messages[]` payload, to the `promptText` of `forkFromMessage` / `forkInit` when `promptWasBlocked` is set, and `openBlockedPromptFile` is stored without its path. Remote callers are usually other models, and the hook's decision is that this text must not reach one |

## Tests

- `npm run test:prompt-block` - parser (real CLI fixtures), recovery shapes, detectors, text file and path guard, post order and session binding (`blockedPromptPublisher.test.ts`), live and restore flow, webview helpers, `ConversationReader`. Synthetic session records: `tests/fixtures/prompt-block/sessionRecords.ts`.
- `npm run test:tabs` - red dot on a blocked prompt.
- `npm run test:remote-control` - turn status, transcript flag, allow-list in event payloads, scrubbing of recorded events.
- `npm run test:truncator` - fork cut points.

## Limits

- Codex tabs do not show the notice.
- The real cause of a block is only in the security team's console. A suspect can be innocent, and the real trigger can be missing from the list.
- The text of an automatic prompt is missing live when the event has no `uuid` or its record is late; reopening the session shows it.
- A notice without a `level` (older CLI) is handled like a typed prompt, also when the CLI submitted the prompt itself; without an echo its origin is shown as unknown.
- When several automatic prompts were pending and the queue records do not tell which one was refused, the bubble says that the text could not be recovered. The same holds for a forked session whose file lacks the queue records.
- ClaUi's own one-shot helper calls to the CLI (session naming, summaries and similar) can be refused by the same hook; they fail quietly, and the feature they serve simply produces nothing.
- The reason is shown as the hook wrote it (usually English).
- Between sending a prompt and its refusal, a Remote Control caller that reads events (or follows the event stream) can see the typed text; what was already delivered cannot be recalled. Afterwards it is scrubbed, except from events older than the look-back when the refusal came without a text, and when the CLI process was replaced before it reported the refusal (output of a replaced process is dropped, so there is no notice either).
- A link is recognized only as the first `http(s)` URL in the reason; trailing `.,;:!?` is treated as sentence punctuation.

Related: `STREAM_JSON_PROTOCOL.md` (event shapes), `TAB_UNREAD_INDICATOR.md`, `REMOTE_CONTROL_MCP.md`, `SLASH_COMMANDS.md` (the similar `/compact` closing-result handling).
