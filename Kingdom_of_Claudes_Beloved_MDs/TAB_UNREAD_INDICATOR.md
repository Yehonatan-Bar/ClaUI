# Tab Unread Dot

A small dot next to a session's name tells the user that a tab needs a look they have not given yet.

| Dot | Meaning |
|-----|---------|
| Red (`#F14C4C`) | The session waits for the user: an open AskUserQuestion, plan (ExitPlanMode) or permission approval, a turn whose final reply ends with a question mark, or a prompt that a hook blocked (no reply will come). |
| Blue (`#3794FF`) | The session finished a turn and the user has not opened the tab since. |

The dot appears only on tabs the user cannot see (panel not visible). Opening the tab, the tab becoming visible (also in an inactive split group), or acting in it (sending, answering, stopping, clearing) removes it. There is no setting; the dot is always on.

## Where it shows

- **Horizontal layout** (VS Code's native tab strip): a badge on the native tab icon. The tab-color circle gets a transparent notch in its top-right corner with the colored dot inside it, so the dot reads on light and dark themes and stays distinct even when the tab color is close to red or blue. The badge is kept on the hollow "sleeping" icon of a hibernated tab.
- **Vertical layout** (in-webview rail): a 7px dot before the tab name, plus hover text ("Waiting for your answer" / "Finished - not viewed yet"). A **collapsed** folder header shows the roll-up of its subtree (red if any tab is red, else blue if any is blue), because its rows are hidden.

## Data flow

```
tab.postMessage(msg)  --remoteControlTap.outbound-->  observer (TabManager)
webview action        --remoteControlTap.inbound--->  observer (TabManager)
        |
        v
TabAttentionTracker.ingestOutbound / ingestInbound   (pure state per tab id)
        |  onAttentionChanged(tabId, 'question' | 'done' | null)
        v
TabManager.handleTabAttentionChanged
   +-- tab.setAttentionBadge(kind)   -> native tab icon (horizontal)
   +-- broadcastTabsState()          -> tabList.tabs[i].attention -> rail (vertical)
```

## Rules (`TabAttentionTracker`)

| Message | Effect |
|---------|--------|
| out `assistantMessage` | Remembers the last non-empty text block of the current turn. |
| out `userMessage` | Forgets that text (a new turn starts). |
| out `planApprovalRequired` | Marks an open approval; an unseen tab turns red at once. |
| out `planApprovalDismissed` | Closes the approval; a red dot is dropped (the turn's end decides again). |
| out `turnComplete` | Seen tab: no dot. Unseen tab: red if an approval is open or the remembered text ends with `?` (also `？`, `؟`; trailing Markdown, quotes and brackets ignored; a reply ending in a code fence does not count), otherwise blue. |
| out `promptBlocked` | A `UserPromptSubmit` hook refused the prompt (see `BLOCKED_PROMPT_NOTICE.md`): forgets the remembered text; an unseen tab turns red at once. No `turnComplete` follows. |
| out `conversationReset` | Clears everything. |
| out `sessionEnded` | Closes the open approval; an unseen dot stays. |
| in `planApprovalResponse`, `sendMessage`, `sendMessageWithImages`, `cancelRequest`, `stopSession`, `clearSession`, `startSession`, `resumeSession`, `forkSession` | Closes the approval and clears the dot. |
| `markSeen(tabId)` (tab focused, or its panel became visible) | Clears the dot; an open approval stays open, so the next finished turn is red again. |

`turnComplete` is the "finished work" signal on purpose: `processBusy:false` also fires on model switches, MCP restarts and wake-ups, which are not work to look at. Claude (incl. Happy and bridge providers) and Codex tabs emit `turnComplete`; Multi-Participant tabs do not, and they have no visibility flag, so they never get a dot.

## Key files

- `src/extension/session/TabAttentionTracker.ts` - pure tracker (`TabAttentionTracker`, `textEndsWithQuestion`). No vscode import.
- `src/extension/session/tabIcon.ts` - `buildTabIconSvg()` (color circle, sleeping variant, notch + dot badge), `writeTabIconFile()` (one file per color x sleeping x dot variant, because VS Code caches a tab icon by URI: `<stem>-<color>[-sleeping][-question|-done].svg`, stem `tab-icon-<n>` or `codex-tab-icon-<n>`), `TAB_ATTENTION_COLORS`.
- `src/extension/remote-control/RemoteControlTap.ts` - `addObserver()` registers always-on observers next to the single Remote Control listener.
- `src/extension/session/TabManager.ts` - builds the tracker and its tap observer in the constructor (removed on deactivate via `context.subscriptions`); `isTabSeen()` (the tab's `isVisible`; unknown tabs count as seen), `handleTabAttentionChanged()`, `markSeen` in `handleTabFocused()` and in the tabs' `onVisible` callback, `remove` in `handleTabClosed()`, `attention` in `listTabs()`.
- `src/extension/session/SessionTab.ts`, `CodexSessionTab.ts` - `setAttentionBadge(kind | null)`; the view-state handler fires `SessionTabCallbacks.onVisible` whenever the panel is visible; all icon drawing goes through `renderTabIcon()` (color + sleeping + badge), so a folder recolor or sleep/wake keeps the dot.
- `src/extension/types/webview-messages.ts` - `TabAttentionKind`, `WebviewTabSummary.attention`.
- `src/webview/tabNav.ts` - `TAB_ATTENTION_LABELS`, `aggregateTabAttention()` (folder roll-up).
- `src/webview/App.tsx` - `VerticalTabRail` renders `.vertical-tab-attention-dot` in tab rows and collapsed folder headers.
- `src/webview/styles/global.css` - `.vertical-tab-attention-dot.question` / `.done`.

## Tests

`npm run test:tabs` (`tests/tabs/tabAttention.test.ts`): tracker rules (incl. a blocked prompt), the question-mark check, the folder roll-up, the icon SVG and the per-variant icon file names.

## Debugging "no dot"

Every change is logged in `Output -> ClaUi` as `[TabAttention] Tab <n> unread=done|question|none`. A finished turn shows as `Emitting turnComplete` (Claude tabs). Read the two together with the `ViewState changed` lines:
- `turnComplete` with no `[TabAttention]` line and the tab `visible=true` at that moment: correct, the user was looking at it.
- `[TabAttention] ... unread=done` present but nothing on screen: a rendering problem (rail or icon).
- No `[TabAttention]` lines at all in a window whose `[WhatsNew] version=` predates the feature: the window runs old code (reload it; every open VS Code window runs its own copy).

## Limits

- Not persisted: a window reload starts with no dots.
- "Seen" means the panel is visible; the window's OS focus is not considered.
- A text reply counts as a question only when its last character (after trailing markup) is a question mark; a question followed by more text ("...? Let me know.") is blue.

Related: `TAB_LAYOUT.md` (both layouts, rail), `TAB_GROUPS.md` (folders, icon recolor), `REMOTE_CONTROL_MCP.md` (the tab tap).
