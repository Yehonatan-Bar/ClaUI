# Claude Model Controls (Model, Thinking Effort, Fast Mode)

Snapshot: 2026-12-22. Model lineup: the picker shows Default, Fable 5.2, Opus 5.6,
Opus 5.5, Sonnet 5.6, Sonnet 5.5 and Haiku 5.5 directly; its collapsible
"More models" row holds Mythos 5.2, Mythos 5.1 (limited availability), Mythos 5
(marked blocked), Fable 5.1, Fable 5, Opus 5, Opus 4.8/4.7/4.6, Sonnet 5/4.6/4.5
and Haiku 4.5.

This document covers the three Claude-side controls exposed in the AI chip's
model area:

1. **Model selection** (including Opus 5.6, Sonnet 5.6 and the More models section)
2. **Thinking effort level** (`--effort`)
3. **Fast mode** (`--settings` overlay)

All three are Claude-only: they are hidden in Codex tabs (`AIChip` gates them on
`!isCodexUi`, where `isCodexUi = provider === 'codex' || !providerCapabilities.supportsPermissionModeSelector`).
Codex has its own parallel controls (`CodexModelSelector`,
`CodexReasoningEffortSelector`, `CodexServiceTierSelector`).

Codex model options are loaded dynamically from `~/.codex/models_cache.json`.
When that cache is unavailable, the fallback list includes the current OpenAI
Codex lineup: GPT-6 Astra/Sol/Luna, GPT-5.6 Sol/Terra/Luna, GPT-5.5, GPT-5.4,
GPT-5.4 Mini, GPT-5.3-Codex-Spark, and older compatibility aliases. GPT-6 Sol and
Luna enter the CLI cache only from Codex CLI 0.156.1 on; with an older CLI they
are missing from the cache-driven dropdown (the cache always wins over the
fallback). Codex reasoning effort is
also model-dependent; ClaUi exposes `none`, `minimal`, `low`, `medium`, `high`,
`xhigh`, `max`, and `ultra`, and filters the selector to the selected model's
supported efforts when cache metadata is present.

A key behavioral distinction:

| Control | Applies | Mechanism |
|---------|---------|-----------|
| Model | Immediately (live switch of the running session) | `SessionTab.switchModel()` -> stop + restart/resume with `--model` |
| Effort | Next session start | persisted to config, read by `ClaudeProcessManager.start()` |
| Fast mode | Next session start | persisted to config, read by `ClaudeProcessManager.start()` |

---

## Shared architecture

All three controls follow the same dual-process contract:

```
Webview select  -->  store action (optimistic)  -->  postToExtension(request)
                                                          |
                                                          v
                                  MessageHandler case  -->  vscode config update
                                                          |
config change / 'ready'  -->  MessageHandler send method  -->  postMessage(setting)
                                                          |
                                                          v
                              useClaudeStream switch case  -->  store action  -->  UI reflects
```

The store is updated **optimistically** on selection (so the UI reflects the
choice instantly) and is **also** the sink for the authoritative setting message
that the extension echoes back on `ready` and on config change. This two-way
sync keeps the webview consistent across reloads and external `settings.json`
edits.

**Model is the exception: it is per-session, not global.** Unlike effort and fast
mode, the model selection is tracked per `SessionTab` and is deliberately **not**
re-broadcast on a `claudeMirror.model` config change, so choosing a model in one
session never changes another session's picker (in the same or another window).
See "Per-session scope" under Model selection below.

Relevant shared files:

- `src/extension/types/webview-messages.ts` — message contract (two unions:
  `WebviewToExtensionMessage`, `ExtensionToWebviewMessage`)
- `src/webview/state/store.ts` — Zustand store (`selected*` fields + `setSelected*` actions)
- `src/webview/hooks/useClaudeStream.ts` — dispatches incoming setting messages to the store
- `src/extension/webview/MessageHandler.ts` — request handlers, send methods, config watch
- `src/extension/process/ClaudeProcessManager.ts` — assembles CLI args and spawns the process
- `src/webview/components/StatusBar/AIChip.tsx` — hosts all selectors in the dropdown

---

## 1. Model selection

### User surface

The `Model` dropdown (`ModelSelector.tsx`) lives at the top of the AI chip
dropdown for Claude tabs. When connected, the currently active runtime model
label is shown next to the dropdown and as its tooltip (`Active: <label>`).

**Main list and "More models".** The menu lists the current models directly:
`Default`, Fable 5.2, Opus 5.6, Opus 5.5, Sonnet 5.6, Sonnet 5.5, Haiku 5.5
(`MAIN_CLAUDE_MODEL_OPTIONS`). Every other model (Mythos 5.2/5.1/5, Fable 5.1/5,
Opus 5/4.8/4.7/4.6, Sonnet 5/4.6/4.5, Haiku 4.5; `MORE_CLAUDE_MODEL_OPTIONS`) sits
under a collapsible `More models (13)` row below the main rows, indented. Clicking
the row toggles the section. When the selected model is one of the "more" models,
the menu opens with the section already expanded so the checked row is visible.
Which section a model belongs to is the `underMoreModels` flag on its
`CLAUDE_MODEL_OPTIONS` entry; both lists are derived from it. The
`claudeMirror.model` settings enum, the `/model` slash-command list and Remote
Control `list_models` are unaffected and still list every model.

**Custom listbox, not a native `<select>`.** A native select cannot nest a
collapsible group, so the picker is a button (`.model-picker-trigger`, reusing the
`.model-selector-select` box style) that opens a `role="listbox"` menu
(`.model-picker-menu`) of `<button role="option">` rows:

- The menu is `position: fixed`, placed from the trigger's rectangle in a
  `useLayoutEffect`, so the AI-chip popup never clips it. On open it goes below the
  trigger when the list fits there or below has more room, otherwise above it. The
  chosen top edge is kept while the menu stays open, so expanding `More models`
  grows the list downward; the menu is lifted only as far as needed to keep its
  bottom inside the window, and it scrolls when taller than the window.
- On open, focus moves to the selected row (scrolled into view). Arrow keys move
  between rows (wrapping), Home/End jump, Enter/Space pick, Escape closes and
  returns focus to the trigger (the key event is stopped so the AI chip stays
  open), Tab closes. ArrowDown/ArrowUp on the closed trigger open it.
- A click outside the menu (including the other AI-chip controls) closes only this
  menu, through its own `useOutsideClick('model-selector-menu', ...)` entry; the AI
  chip keeps its own entry and stays open. Leaving the webview (window blur) closes
  it too.
- Picking the already selected row only closes the menu; picking another one posts
  `setModel` as before.
- With bridge providers installed, the Claude rows get a `Claude` group label and
  the bridge options follow under `Bridge Providers`.

**Default-resolution hint.** Because the `Default` option passes no `--model`
flag and lets the CLI choose (see "CLI argument" below), `ModelSelector`
surfaces which model `Default` actually resolved to. This only applies when
`Default` is the active selection (`!selectedModel`) — with a specific model
chosen, the CLI-reported `model` merely echoes that explicit choice, so it would
not describe the default.

The hint resolves from two sources, in priority order:

1. **Live** (`liveDefaultLabel`): this session's own CLI-reported runtime model
   (`model` via `getClaudeModelLabel()`), available only once connected.
2. **Remembered** (`rememberedDefaultLabel`): the model the CLI resolved
   `Default` to **last time**, pushed from the extension's `globalState`
   (`lastResolvedDefaultModel` store field). Used as a fallback before the live
   value is known.

**Why a remembered fallback is needed.** The CLI's `system/init` event — the
only event that reports the resolved model — does **not** fire until the user
sends the **first message** of a session (verified in the process logs: a tab
can sit spawned-but-idle for minutes with no `init`). So on a freshly opened
`Default` tab the live model is unknown, and without the fallback the selector
could not show "the model that will run" before the first turn. Remembering the
last resolution lets it display the likely model immediately.

When `Default` is selected, `resolvedDefaultLabel = liveDefaultLabel ??
rememberedDefaultLabel` drives:

- **Tooltip** (`data-tooltip` on the trigger button, not shown while the menu is open):
  - live known: `Default: Claude CLI is running <label>`
  - remembered only: `Default: Claude CLI will run <label> (confirmed once the session starts)`
  - neither: `Default: Claude CLI picks the model (resolved once the session starts)`
- **Inline row label:** the `Default` row text, and the closed trigger when Default
  is selected, becomes `Default (<label>)` (e.g. `Default (Opus 5.6)`), so the
  resolved/likely model is visible without hovering.

**Persistence + push.** When a session spawned with no `--model` reaches its
`system/init` (so `event.model` *is* the default resolution), `MessageHandler`
guards on `!processManager.configuredModel` (and rejects `unknown` / `connected`
placeholders), persists `event.model` to `globalState` key
`claui.lastResolvedDefaultModel`, and pushes a `defaultModelHint` message. The
same value is re-sent to every webview from the `ready` handler
(`sendDefaultModelHint`), so new tabs get it before their first turn.

### Options

Defined once in `src/webview/utils/claudeModelDisplay.ts` (`CLAUDE_MODEL_OPTIONS`,
grouped by family, newest first) and mirrored in the same order in the
`claudeMirror.model` enum in `package.json`:

| Label | Model id (`--model` value) | Picker section |
|-------|----------------------------|----------------|
| Mythos 5.2 | `claude-mythos-5-2` | More models |
| Mythos 5.1 | `claude-mythos-5-1` | More models |
| Mythos 5 (Blocked) | `claude-mythos-5` | More models |
| Default | `""` (CLI default) | Main |
| Fable 5.2 | `claude-fable-5-2` | Main |
| Fable 5.1 | `claude-fable-5-1` | More models |
| Fable 5 | `claude-fable-5` | More models |
| Opus 5.6 | `claude-opus-5-6` | Main |
| Opus 5.5 | `claude-opus-5-5` | Main |
| Opus 5 | `claude-opus-5` | More models |
| Opus 4.8 | `claude-opus-4-8` | More models |
| Opus 4.7 | `claude-opus-4-7` | More models |
| Opus 4.6 | `claude-opus-4-6` | More models |
| Sonnet 5.6 | `claude-sonnet-5-6` | Main |
| Sonnet 5.5 | `claude-sonnet-5-5` | Main |
| Sonnet 5 | `claude-sonnet-5` | More models |
| Sonnet 4.6 | `claude-sonnet-4-6` | More models |
| Sonnet 4.5 | `claude-sonnet-4-5-20250929` | More models |
| Haiku 5.5 | `claude-haiku-5-5` | Main |
| Haiku 4.5 | `claude-haiku-4-5-20251001` | More models |

If `selectedModel` is a value not present in the list (e.g. a model id typed
directly into `settings.json`), `ModelSelector` appends a synthetic
`Custom (<label>)` row to the main list so the menu can display the current selection.

The Mythos group comes first in `CLAUDE_MODEL_OPTIONS`, so it heads the
`More models` section, newest first: Mythos 5.2 (`claude-mythos-5-2`), Mythos 5.1 (`claude-mythos-5-1`),
Mythos 5 (`claude-mythos-5`). Mythos models are **limited availability**: only
organizations Anthropic has verified (for example through its Cyber Verification
Program) can run them. For any other account the CLI ends the turn with "There's
an issue with the selected model (...). It may not exist or you may not have
access to it", so ClaUi lists them without checking access. On this workstation's
account (checked 2026-12-08 with `claude -p --model <id>` on CLI 2.1.322) Mythos
5.2 and 5.1 answer, and Mythos 5 returns that no-access error, which is why only
Mythos 5 carries the `(Blocked)` marker. All three have a 1M-token context window.
Each is priced exactly like the Fable model of the same version (Mythos 5.2 like
Fable 5.2, Mythos 5.1 like Fable 5.1, Mythos 5 like Fable 5), and each has its own
row in both price tables, so the longest-prefix resolver never prices
`claude-mythos-5-2` through the `claude-mythos-5` row. Mythos 5.2 supports fast
mode ($16/$80, like Fable 5.2) and defaults to effort `high`. Claude Code CLI
2.1.322 recognizes both new ids (own 1M window, list-price cost); the CLI changelog
does not list Mythos releases, so the earliest CLI version that knows them is not
documented. The Fable group follows after `Default`, newest first: Fable 5.2 (`claude-fable-5-2`,
main list), then Fable 5.1 (`claude-fable-5-1`) and Fable 5 (`claude-fable-5`) under
More models. All three are
general-availability models with a 1M-token context window, so their labels
carry no `(Blocked)` marker.

Fable 5.2 (`claude-fable-5-2`, released 2026-11-09) is Anthropic's most capable
widely released model, for demanding reasoning and long-horizon agentic work. It
has a 1M-token context window, a 128K max output, adaptive thinking that is always
on, and a default effort of `high`. It is 20% cheaper than Fable 5.1 — $8/$40 per
1M input/output, cache write $10, cache read $0.20 (2.5% of input) — so it gets its
own row in both price tables rather than falling back to the `claude-fable-5` row
through the longest-prefix match. The Claude Code CLI recognizes it from **2.1.321**
on, where it is also the CLI's default Fable model (the CLI's `fable` alias). An
older CLI still runs it (the API accepts the id) but logs `unrecognized_model`,
assumes a 200K window for its own auto-compaction, and reports its cost basis as
unknown; ClaUi's gauge and price tables do not depend on the CLI for this.

Fable 5.1 shares Fable 5's per-token input/output pricing ($10/$50 per 1M) but
reads cache at $0.25 per 1M instead of $1.00, so it gets its own row in both
price tables (`LOCAL_PRICES` in `DeveloperUsageReporter.ts` and `DEFAULT_PRICES`
in `server/src/usage/PriceDefaults.ts`) rather than inheriting Fable 5's row
through the prefix fallback.

Opus 5.6 (`claude-opus-5-6`, released 2026-12-21) is Anthropic's current Opus and
its recommended default for most workloads; from Claude Code CLI **2.1.354** on
(the first version that recognizes it) it is also the CLI's default Opus. It has a
1M-token context window, a 128K max output, thinking that cannot be turned off, and
a default effort of `medium`. It costs the same as Opus 5.5 ($4/$20 per 1M
input/output, cache write $5, cache read $0.20) and has its own row in both price
tables, so the longest-prefix resolver never prices it through the `claude-opus-5`
row. Fast mode runs on Opus 5.6 only on Google Cloud, not on the Claude API, so the
Speed control has no effect on it (use Opus 5.5 for fast output). On Enterprise
plans an admin must turn Opus 5.6 and Sonnet 5.6 on first. An older CLI still runs
it (the API accepts the id) but logs `unrecognized_model`, assumes a 200K window for
its own auto-compaction, and reports its cost basis as unknown; ClaUi's gauge and
price tables do not depend on the CLI for this. It heads the Opus group, directly
after Fable 5.

Opus 5.5 (`claude-opus-5-5`, released 2026-09-22) is the previous Opus, for
long-running agentic coding and knowledge work. It has a 1M-token context window, a 128K max output, and a
default effort of `medium`. It is priced ~20% below Opus 5 — $4/$20 per 1M
input/output, cache write $5, cache read $0.20 (5% of input, not the 10% the other
Opus rows use) — so it gets its own row in both price tables (`LOCAL_PRICES` in
`DeveloperUsageReporter.ts` and `DEFAULT_PRICES` in
`server/src/usage/PriceDefaults.ts`) rather than inheriting Opus 5's row through
the longest-prefix fallback. It is listed directly below Opus 5.6.

Opus 5 (`claude-opus-5`, released 2026-07-24) is the previous flagship everyday
model — near-Fable quality at Opus-tier pricing ($5/$25 per 1M input/output, the
same as Opus 4.8), with a 1M-token context window. It is listed directly below
Opus 5.5.

**Context windows are not uniform.** `getModelMaxContext()` in
`src/webview/utils/modelContextLimits.ts` returns `1_000_000` for the 1M-context
models — Fable 5.2, Fable 5.1, Fable 5, Mythos 5.2, Mythos 5.1, Mythos 5, Opus 5.6, Opus 5.5, Opus 5, Opus 4.6/4.7/4.8, Sonnet 5.6, Sonnet 5.5, Sonnet 5, Sonnet 4.6, and Haiku 5.5 — and
`200_000` for other Claude models (Sonnet 4.5, Haiku 4.5, and older Claude
models), so the context-usage gauge scales correctly. `inferClaudeModelLabel()`
also treats `fable` and `mythos` as known families. For Codex (`gpt-*`/`codex`)
models it takes an optional `codexModelOptions` argument and prefers each model's
dynamic active `context_window` from the CLI cache (see `CODEX_INTEGRATION_PROGRESS.md`).

Sonnet 5.6 (`claude-sonnet-5-6`, released 2026-12-21) is Anthropic's current Sonnet;
from Claude Code CLI **2.1.354** on (the first version that recognizes it) it is also
the CLI's default Sonnet. It has a 1M-token context window, a 128K max output,
thinking that cannot be turned off (the CLI reports an error when
`CLAUDE_CODE_EXTRA_BODY` disables it), and a default effort of `medium`. It costs the
same as Sonnet 5.5 and has its own row in both price tables. It heads the Sonnet
group and is also offered for background analysis (`claudeMirror.analysisModel`,
Vitals panel) and the prompt enhancer (`claudeMirror.promptEnhancer.model`).

Sonnet 5.5 (`claude-sonnet-5-5`, released 2026-09-28) is the previous Sonnet —
near-Opus quality, 30%+ faster output than Sonnet 5, with a 1M-token context window,
a 128K max output, and adaptive thinking on by default. It is listed between
Sonnet 5.6 and Sonnet 5. The CLI
recognizes it from **Claude Code CLI 2.1.284** on; an older CLI still runs it (the
API accepts the id) but logs `unrecognized_model`, assumes a 200K window for its
own auto-compaction, and reports its cost basis as unknown. ClaUi's gauge and
price tables do not depend on the CLI for this, so they stay correct either way.

Sonnet 5 (alias `claude-sonnet-5`, dated id `claude-sonnet-5-20260630`) is the
previous Sonnet, also with a 1M-token context window. Its dated id resolves to the
`Sonnet 5` label via the prefix match in `getClaudeModelLabel()`, and the exact
match keeps `claude-sonnet-5-6` and `claude-sonnet-5-5` from being shown as "Sonnet 5".

Sonnet 5.6, Sonnet 5.5 and Sonnet 5 share $2/$10 per 1M input/output and a $2.50
cache write (Sonnet 5's launch price became its standard price), but cache reads
differ: Sonnet 5.6 and 5.5 pay $0.10 (5% of input), Sonnet 5 pays $0.20. All three
have rows in `LOCAL_PRICES` and `DEFAULT_PRICES`; Sonnet 5.6 and 5.5 have their own
rows so their price never depends on the `claude-sonnet-5` prefix fallback.

Haiku 5.5 (`claude-haiku-5-5`, released 2026-10-07) is Anthropic's fastest and
cheapest current model, for high-volume, latency-sensitive work. It has a 1M-token
context window (Haiku 4.5 has 200K), a 128K max output, adaptive thinking on by
default, and a default effort of `medium`. Its newer tokenizer counts the same text
as about 30% more tokens than Haiku 4.5. It is listed directly above Haiku 4.5 and
is also offered for background analysis (`claudeMirror.analysisModel`, Vitals panel)
and the prompt enhancer (`claudeMirror.promptEnhancer.model`); Haiku 4.5 stays the
default there. The CLI recognizes it from **Claude Code CLI 2.1.293** on (where it is
also the CLI's default Haiku).

Haiku 5.5 is priced by prompt length per request: up to 100K prompt tokens (input +
cache write + cache read) it costs $0.10/$0.50 per 1M input/output, cache write
$0.125, cache read $0.01; a request over 100K pays 5x on every token type
($0.50/$2.50, $0.625, $0.05). Usage is recorded per turn, so `MessageHandler` keeps
the largest single-request prompt of the turn (`turnMaxRequestPromptTokens`, from
`message_start` and assistant-message usage, reset on every result) and
`DeveloperUsageReporter.recordTurn()` passes it to `pricedUsageModelKey()` in
`src/extension/usage/promptLengthPriceTiers.ts`. A turn over 100K is recorded under
the price key `claude-haiku-5-5-over-100k`; both price tables carry a row for each
tier. Because the prompt only grows within a turn, this is exact except for the turn
that crosses 100K, which is priced entirely at the higher rates. The session cost in
the status bar is not affected: it is the CLI's own `total_cost_usd`, computed from
the CLI's price table (the 2.1.293 release notes list both Haiku 5.5 tiers).

**Label matching is exact-first, then longest prefix.** `getClaudeModelLabel()`
first looks for an option whose id equals the model id, and only then falls back
to the LONGEST option id that is a prefix of it. Both steps matter for sibling
ids that differ by a trailing version segment: without the longest-prefix rule,
`claude-fable-5-1-<date>` would match the shorter `claude-fable-5` option and be
displayed as "Fable 5". The same longest-match rule is used by
`resolveLocalPrice()` in `DeveloperUsageReporter.ts` and `resolvePriceKey()` in
`server/src/usage/CostCalculator.ts`.

### Message flow

- Webview request: `setModel` (`{ type, model }`)
- Extension echo: `modelSetting` (`{ type, model }`)
- Store state: `selectedModel: string`
- Store action: `setSelectedModel`
- UI component: `ModelSelector`

### Per-session scope (no cross-session/cross-window leak)

The model selection is **per tab**, not a shared global value. Each `SessionTab`
tracks its own `selectedModel` (the `--model` selection: `''` = Default, or an
explicit id), distinct from `currentModel` (the CLI-reported runtime model). It is
seeded in the constructor from the global `claudeMirror.model` default (so a fresh
tab shows the last-used default) and thereafter updated **only** by that tab's
`switchModel()`.

Consequences of this design:

- **`sendModelSetting()` sends the tab's own model** (`WebviewBridge.getSelectedModel()`),
  not a re-read of the global setting. So on `ready`/webview re-init the picker
  always reflects this session's active model.
- **`claudeMirror.model` config changes are NOT broadcast to open sessions.** The
  `watchConfigChanges` watcher deliberately omits the `claudeMirror.model` branch,
  so writing the setting (from any session, in any window) never clobbers other
  sessions' pickers. The global setting only seeds the default for **new** tabs.
- **The `setModel` handler echoes the choice to its own webview only** (a direct
  `modelSetting` post), then live-switches this session. It still writes
  `claudeMirror.model` globally so future new tabs inherit the last pick, but that
  write no longer propagates to already-open sessions.

Codex tabs work the same way: `CodexMessageHandler.sendCodexModelSetting()` sends
`session.getCurrentModel()` (per-session) and the `claudeMirror.codex.model` watch
branch is likewise omitted.

**Across a window reload:** every persist of the open-tabs snapshot writes each
live tab's `getSelectedModel()` (including `''` for Default) into
`OpenTabSnapshotEntry.selectedModel`. On restore, `TabManager.applyEntryConfigToTab()`
calls `SessionTab.restoreSelectedModel()` for regular Claude tabs (bridge tabs use
`restoreBridgeSelection()`), before the resume or lazy/deep wake. Only an explicit
model id is restored (`restorableTabModel()` in `tabSpawnModel.ts`); a saved Default
or a legacy entry without the field keeps the constructor seed, because a restored
tab has no running session yet and a Default selection would spawn on the
configured default anyway, so showing that default keeps the picker equal to what runs.

### Live switching

`MessageHandler` handles `setModel` by (a) persisting `claudeMirror.model` and
(b) calling `this.webview.switchModel(model)` if available.

The CLI takes the model as a spawn argument, so a switch always starts a new
process. **A conversation the tab already carries must survive it.** "No message
was sent from this tab" does not mean there is none: a restored, resumed or forked
tab carries one from the start. `SessionTab.switchModel()` therefore asks the pure
helper `planModelSwitch()` (`src/extension/session/modelSwitchPlan.ts`):

| State of the tab | Plan |
|---|---|
| Provider boundary crossed (Claude <-> bridge, or another bridge backend) | `fresh` |
| New tab, no prompt sent yet | `fresh` |
| Restored / resumed tab, or any tab with a sent prompt | `resume` the conversation |
| Fork that got no prompt yet (it has no id of its own) | `fork` the same parent again |
| Asleep with the chat unloaded (deep hibernation, restored and not opened yet) | `on-wake`: nothing is spawned, the wake-up uses the picked model |
| Conversation exists but its id is unknown (first prompt still on its way, or the user stopped the session) | `unavailable`: no restart |

The facts come from `ClaudeProcessManager.conversationOrigin`: the session id and
fork flag the current process was started with, and `promptSent`, set when a user
message is written to its stdin (every send path goes through `send()`). A known
session id alone proves nothing, because bridge runtimes and the Happy CLI report
one at startup; a missing one proves nothing either, because the Claude CLI
reports it only with the first prompt. Tab auto-naming state is not used.

Around the restart:

- A spawn that is still in flight (`processManager.pendingStart`, seconds long
  right after a window reload) is awaited first. Only the latest pick is applied
  (`modelSwitchSeq`).
- `suppressNextExit` is set when a process is running, and `processBusy` is toggled.
- After a `resume` the id is seeded again (`seedSessionId`), so a second switch
  before the next prompt still finds the conversation.
- A killed CLI can take several seconds to exit. The `exit` event carries
  `superseded: true` when a newer process already replaced it, and the tab ignores
  it instead of treating it as a crash.
- `supersedeSleepLifecycle()` clears any armed hibernation / silent-resume /
  lazy-wake state (a tab can be asleep when the user picks a new model) so a later
  focus or message cannot double-spawn on the pre-switch model, and restores
  non-sleeping tab visuals.
- Smart Search tabs keep their system prompt and read-only tool list.
- `ClaudeProcessManager.start()` falls back to config for effort and fast mode (see
  below), so a switch also picks up the current effort / fast-mode configuration.

Tests: `npm run test:model-switch` (the plan, and the process manager against a
stub CLI).

### Model on resume and respawn

Model selection is **per-tab** (`selectedModel`) and the global
`claudeMirror.model` config is deliberately **not** broadcast to open sessions.
`ClaudeProcessManager.start()` falls back to that global setting whenever it gets
no model, and the global setting follows the last pick in **any** tab or window.
So every spawn carries the tab's own model, resolved by the pure helper
`resolveTabSpawnModel()` (`src/extension/session/tabSpawnModel.ts`, unit-tested in
`tests/unit/tabSpawnModel.test.ts`):

1. an explicit model passed by the caller, else
2. the tab's picker selection (`selectedModel`), else
3. on resume only, the CLI-reported runtime model (`currentModel`), so a Default
   tab wakes on the model its session was already running; a fresh start never
   uses it (it belongs to the previous session), else
4. `undefined`, which lets `ClaudeProcessManager.start()` apply the config default.

This invariant ("the model the picker shows is the model that runs") is applied in
two places, both placed **before** `bridgeModelSpawnOption()` so a bridge tab's
namespaced `bridge:*` value still wins:

- **`SessionTab.startSession()`** always passes the resolved model to
  `processManager.start()`. This covers every caller that passes no model:
  `wakeFromDeepHibernation()` (focus or placeholder click on a deep-hibernated
  tab), the boot lazy-wake of a restored tab, the eager restore of the active tab,
  move-session-to-worktree, the deferred first spawn, and clear/new session.
- **`SessionTab.resumeSpawnModelOption()`** (same helper, `isResume: true`) for the
  paths that call `processManager.start()` directly:

- `wakeFromHibernation()` — waking a light-hibernated tab
- `beginSilentResume()` — silent crash recovery
- `escalateToVisibleCrash()` — the "Restart?" prompt after a failed silent resume
- the `autoRestart` "Restart?" prompt after a non-zero exit
- the cancel auto-resume (exit after user cancel)
- the review-loop resume (reviving the session for the developer phase)
- `restartWithCurrentSession()` — MCP-config restart

### CLI argument

`ClaudeProcessManager.start()` resolves:

```ts
const rawModel = options?.model || config.get('model', '');
const selectedModel = rawModel && !rawModel.includes('(') ? rawModel : '';
if (selectedModel) args.push('--model', selectedModel);
```

The `!rawModel.includes('(')` guard skips display-only labels such as
`Codex (default)` that are not real model ids.

### Display label resolution

`claudeModelDisplay.ts` exposes:

- `getClaudeModelLabel(model)` — exact match against `CLAUDE_MODEL_OPTIONS`
  (also matches `value-<suffix>` prefixes), then falls back to
  `inferClaudeModelLabel()`, which parses ids like `claude-opus-4-7` into
  `Opus 4.7` generically (so future ids such as `claude-opus-4-8` render
  correctly even without a table entry). Pass-through values `connected` /
  `unknown` are returned verbatim.
- `getClaudeModelCompactLabel(model)` — the same label, stripped of any
  `claude-` prefix and `-YYYYMMDD` date suffix for compact chip rendering.

### Immediate-display behavior (selected vs. active model)

The AI chip shows the model the user **selected** as soon as they pick it,
rather than waiting for the CLI to report it on the next turn:

```ts
const displayModel = selectedModel || model; // selectedModel = user choice, model = CLI-reported
const modelDisplayName = getClaudeModelLabel(displayModel);
const shortModelName = getClaudeModelCompactLabel(displayModel);
```

`selectedModel` is the optimistic store value set on selection; `model` is the
runtime model reported by the CLI via `sessionStarted` / `messageStart`. Using
`selectedModel || model` makes the chip reflect a model change instantly.

---

## 2. Thinking effort levels

### User surface

The `Effort` dropdown (`ClaudeEffortSelector.tsx`) sits directly below the model
dropdown in the AI chip. Tooltip: "Claude thinking effort level (applies on next
session start)".

### Levels

`ClaudeEffortLevel = '' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'`.

| Label | `--effort` value | Notes |
|-------|------------------|-------|
| Default | `""` | model default (High on Fable 5.2, Mythos 5.2 and Sonnet 5.5, Medium on Opus 5.6, Opus 5.5, Sonnet 5.6 and Haiku 5.5); no flag passed |
| Low | `low` | efficient, minimal token usage |
| Medium | `medium` | balanced cost/quality |
| High | `high` | deeper reasoning, more tokens |
| Extra High | `xhigh` | recommended for coding tasks |
| Max | `max` | maximum capability, highest token usage |

### Setting

- `claudeMirror.effortLevel`
- Type: `string` (enum above)
- Default: `""`

### Message flow

- Webview request: `setClaudeEffort` (`{ type, effort }`)
- Extension echo: `claudeEffortSetting` (`{ type, effort }`)
- Store state: `selectedClaudeEffort: ClaudeEffortLevel`
- Store action: `setSelectedClaudeEffort`
- UI component: `ClaudeEffortSelector`

### Runtime

`ClaudeProcessManager.start()`:

```ts
const effortLevel = options?.effortLevel || config.get('effortLevel', '');
if (effortLevel) args.push('--effort', effortLevel);
```

The `--effort` flag exists on the installed Claude CLI (verified on v2.1.152+).
Effort is **not** passed as a per-call option by any current caller, so it is
always sourced from config and therefore applies on the next session start
(including the restart performed by a model switch).

### Per-message effort badge (chat display)

Each assistant message can render a small badge next to its header showing the
thinking effort that was actually used for that turn (e.g. `Opus 4.8` + `high`).
The badge label must reflect the real selected level, including `xhigh` / `max`,
rather than a hardcoded default.

`MessageHandler` tracks two fields for this:

| Field | Scope | Source |
|-------|-------|--------|
| `currentThinkingEffort` | per message (reset on every `messageStart`) | explicit per-message signal, else session effort |
| `sessionThinkingEffort` | per session (persists across messages) | CLI `system/init` `thinking_effort`, else configured `claudeMirror.effortLevel` |

Resolution logic:

- On `system/init`: if the event carries `thinking_effort`, both fields are set
  to it. Otherwise `sessionThinkingEffort` is reset to the configured
  `effortLevel` (or `null`), so a new session never inherits a stale level.
- On `assistantMessage`: if the message contains `thinking` blocks but no
  explicit per-message effort was captured, the badge is labeled with
  `sessionThinkingEffort || 'high'` (the `'high'` is a last-resort fallback only
  when nothing else is known).
- On `thinkingDetected` (live streaming): the demux reports a generic `'high'`
  when it sees thinking blocks without a level; `MessageHandler` overrides it
  with `sessionThinkingEffort` when available before posting
  `thinkingEffortUpdate`.

The effort string flows to the webview as `thinkingEffort` on `assistantMessage`
(persisted badge) and as `thinkingEffortUpdate` (live badge). The webview applies
it verbatim as a dynamic CSS class, so any level renders without code changes:

- Persisted badge: `MessageBubble.tsx` -> `thinking-effort-badge thinking-effort-<level>`
- Live badge: `MessageList.tsx` -> adds `thinking-effort-live`
- Styles: `.thinking-effort-{low,medium,high,xhigh,max}` in `global.css` with
  escalating intensity (green -> yellow -> orange -> deep orange -> red); unknown
  values fall back to the neutral `.thinking-effort-badge` base style.

High-intensity animation for `xhigh` / `max` — two phases:

- **Live (streaming):** while the model is actively thinking, the **live** badge
  animates dramatically — `xhigh` crackles like an electric spark
  (`thinking-effort-spark`: pulsing box-shadow + text-shadow glow) and `max`
  surges like an energy blast (`thinking-effort-blast`: flowing red/orange
  gradient + strong glow). Scoped to the compound selectors
  `.thinking-effort-xhigh.thinking-effort-live` / `.thinking-effort-max.thinking-effort-live`
  (highest specificity, so they win over the base glow below while live).
- **Settled (completed):** once the turn ends and `thinking-effort-live` is
  removed, the badge falls back to its base rule, which carries a **slow, gentle
  glow** (`thinking-effort-glow-xhigh` 3.2s x 17 / `thinking-effort-glow-max`
  2.8s x 20 — a soft box-shadow that rises and fades) for **under one minute**,
  and then stays a bold static badge. So the badge "starts hot, calms down, and
  comes to rest".

The settled glow follows the webview animation budget: it has a finite iteration
count, and the badge of a message older than one minute (`.message-settled`, set
by `MessageBubble.tsx`) is static from the first paint. The live animations run
only while the turn is streaming.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/WEBVIEW_ANIMATION_BUDGET.md`

All four animations are disabled under `@media (prefers-reduced-motion: reduce)`
(the bold color remains). Lower levels (`low`/`medium`/`high`) have no settled
glow and use only the generic `thinking-effort-pulse` opacity pulse while live.

### Note on `ultracode`

`ultracode` (Claude Code's xhigh + dynamic-workflow session mode) is a
session-only CLI mode and is intentionally **not** modeled as an effort level
here; only the persistent `--effort` levels above are surfaced.

---

## 3. Fast mode

### User surface

The `Speed` dropdown (`ClaudeFastModeSelector.tsx`) sits below the effort
dropdown in the AI chip. Options are `Default` and `Fast`. When `Fast` is
selected, a lightning indicator (the U+21AF glyph) appears in the AI chip beside
the model name (`.ai-chip-fast` in `global.css`). Tooltip: "Claude Fast mode
(~2.5x faster output on Fable 5.2, Mythos 5.2 and Opus 5.5, not Opus 5.6; costs more; applies on next session start)".

Fast mode roughly 2.5x's output tokens/sec. On the Claude API it only has an
effect on Fable 5.2, Mythos 5.2, Opus 5.5 and Opus 5 (Opus 5 in research preview,
with access from Anthropic); it is a no-op on other models. Opus 5.6 runs fast only
on Google Cloud, and Opus 4.8 lost fast mode on 2026-11-30. On supported models it
costs more: Fable 5.2 and Mythos 5.2 $16/$80 per 1M input/output, Opus 5.5 $8/$40,
Opus 5 $10/$50.
The selector is intentionally **not** gated by the selected model (to avoid the
control popping in and out of the UI); the CLI decides whether fast mode applies.

### Setting

- `claudeMirror.fastMode`
- Type: `boolean`
- Default: `false`

### Message flow

- Webview request: `setClaudeFastMode` (`{ type, fastMode }`)
- Extension echo: `claudeFastModeSetting` (`{ type, fastMode }`)
- Store state: `selectedClaudeFastMode: boolean`
- Store action: `setSelectedClaudeFastMode`
- UI component: `ClaudeFastModeSelector`

### Runtime — settings overlay file

There is **no** dedicated `--fast` / `--speed` CLI flag, so fast mode is applied
through a minimal settings overlay passed via `--settings`.

`ClaudeProcessManager.start()`:

```ts
const fastMode = options?.fastMode ?? config.get('fastMode', false);
if (fastMode) {
  const settingsPath = this.writeFastModeSettingsFile();
  if (settingsPath) args.push('--settings', `"${settingsPath}"`);
}
```

`writeFastModeSettingsFile()` writes a minimal overlay into the extension's
global storage directory and returns its absolute path:

```
<globalStorageUri>/claude-fast-mode-settings.json   ->   {"fastMode":true}
```

(The directory is created with `fs.mkdirSync(dir, { recursive: true })`; write
failures are logged and degrade gracefully to "no fast mode".)

### Why a quoted file path, not a JSON string

The CLI is spawned with `shell: true` (see `ClaudeProcessManager` — required on
Windows so the `.cmd` shim resolves). Passing `--settings '{"fastMode":true}'`
as an inline JSON string is **mangled** by `cmd.exe`: the double quotes are
stripped, yielding `{fastMode:true}`, which is invalid JSON and rejected by the
CLI. A **quoted absolute path** (`--settings "<path>"`) survives the shell
intact, including paths containing spaces. This was determined empirically by
testing against the real Windows `cmd.exe` runtime.

Because the overlay only sets the `fastMode` key, the CLI merges it into the
standard settings hierarchy rather than replacing user/project settings.

Note: `options.fastMode` uses `??` (not `||`) so an explicit `false` from a
caller can override a truthy config value; absent the option, config decides.

---

## Combined CLI argument assembly

Within `ClaudeProcessManager.start()`, the model-related flags are appended in
this order (after permission-mode and system-prompt handling):

```
... --model <id> --effort <level> --settings "<fast-mode-overlay-path>" [--resume <id> [--fork-session]] ...
```

Each is conditional: `--model` only when a real id resolves, `--effort` only for
a non-empty level, `--settings` only when fast mode is enabled.

---

## Settings reference

| Setting | Type | Default | Effect |
|---------|------|---------|--------|
| `claudeMirror.model` | string (enum) | `""` | Seeds the model for **new** tabs. Live model switching is per-session (each tab tracks its own selection); a change does not affect already-open sessions |
| `claudeMirror.effortLevel` | string (enum) | `""` | Thinking effort -> `--effort`; applies on next session start |
| `claudeMirror.fastMode` | boolean | `false` | Fast mode -> `--settings` overlay; Fable 5.2, Mythos 5.2 and Opus 5.5/5 only (not Opus 5.6); applies on next session start |

---

## Message contract reference

| Direction | Type | Payload | Purpose |
|-----------|------|---------|---------|
| Webview -> Ext | `setModel` | `model: string` | persist model + live switch |
| Ext -> Webview | `modelSetting` | `model: string` | echo **this session's** model on ready + on setModel (per-tab; not sent on config change) |
| Ext -> Webview | `defaultModelHint` | `model: string` | last model the CLI resolved `Default` to (for the pre-turn hint); `""` if none known |
| Webview -> Ext | `setClaudeEffort` | `effort: ClaudeEffortLevel` | persist effort |
| Ext -> Webview | `claudeEffortSetting` | `effort: ClaudeEffortLevel` | echo current effort |
| Webview -> Ext | `setClaudeFastMode` | `fastMode: boolean` | persist fast mode |
| Ext -> Webview | `claudeFastModeSetting` | `fastMode: boolean` | echo current fast mode |

The extension sends all three setting messages in the `ready` handler
(`sendModelSetting`, `sendClaudeEffortSetting`, `sendClaudeFastModeSetting`). It
re-sends **effort / fast mode** from its `onDidChangeConfiguration` watch when
`claudeMirror.effortLevel` / `claudeMirror.fastMode` change. **Model is
deliberately excluded from the config watch** (it is per-session); instead
`sendModelSetting` reads this tab's own `getSelectedModel()`, and the `setModel`
handler echoes the choice back to its own webview directly. The `ready` handler
additionally sends `defaultModelHint`
(`sendDefaultModelHint`, sourced from `globalState`); it is pushed again from the
`system/init` handler whenever a `Default` session resolves its model.

---

## Files

- `package.json` — `claudeMirror.model`, `claudeMirror.effortLevel`, `claudeMirror.fastMode`
- `src/extension/types/webview-messages.ts` — `ClaudeEffortLevel`,
  `SetModelRequest`/`ModelSettingMessage`, `DefaultModelHintMessage`,
  `SetClaudeEffortRequest`/`ClaudeEffortSettingMessage`,
  `SetClaudeFastModeRequest`/`ClaudeFastModeSettingMessage` (+ union entries)
- `src/extension/webview/MessageHandler.ts` — `setModel`/`setClaudeEffort`/`setClaudeFastMode`
  cases, `sendModelSetting`/`sendClaudeEffortSetting`/`sendClaudeFastModeSetting`, `ready` + config watch;
  `WebviewBridge.getSelectedModel()` (per-tab model source for `sendModelSetting`); `setModel`
  echoes to its own webview and the config watch omits `claudeMirror.model` (per-session, no leak);
  `sendDefaultModelHint` + `system/init` persistence of `claui.lastResolvedDefaultModel` to `globalState`;
  `currentThinkingEffort`/`sessionThinkingEffort` fields + badge-label resolution (init / assistantMessage / thinkingDetected handlers)
- `src/extension/process/ClaudeProcessManager.ts` — `ProcessStartOptions`
  (`model`, `effortLevel`, `fastMode`), `--model`/`--effort`/`--settings` assembly,
  `writeFastModeSettingsFile()`
- `src/extension/session/SessionTab.ts` — `switchModel()` live-switch logic;
  per-tab `selectedModel` field (seeded from config at construction) + `getSelectedModel()`;
  `startSession()` spawns on the tab's resolved model; `resumeSpawnModelOption()` (carries
  the tab's model onto direct resume/respawn paths); `restoreSelectedModel()` (reload restore);
  `supersedeSleepLifecycle()` (clears armed hibernation/silent-resume state on a deliberate restart)
- `src/extension/session/tabSpawnModel.ts` — pure `resolveTabSpawnModel()` (spawn model
  precedence) and `restorableTabModel()` (which saved selection a restored tab takes)
- `src/extension/session/TabManager.ts` — `buildSnapshot()` persists each live tab's
  `selectedModel`; `applyEntryConfigToTab()` restores it before resume/wake
- `src/extension/webview/CodexMessageHandler.ts` — Codex `setModel` case,
  `sendCodexModelSetting()` (sends per-session `session.getCurrentModel()`; config
  watch omits `claudeMirror.codex.model`)
- `src/extension/session/CodexSessionTab.ts` — `switchModel()` + `getCurrentModel()` (per-tab)
- `src/webview/state/store.ts` — `selectedModel`, `lastResolvedDefaultModel`,
  `selectedClaudeEffort`, `selectedClaudeFastMode`
  (+ `setSelectedModel`/`setLastResolvedDefaultModel`/other `setSelected*` actions)
- `src/webview/hooks/useClaudeStream.ts` — `modelSetting`/`defaultModelHint`/`claudeEffortSetting`/`claudeFastModeSetting` cases
- `src/webview/utils/claudeModelDisplay.ts` — `CLAUDE_MODEL_OPTIONS` (with the `underMoreModels` flag),
  `MAIN_CLAUDE_MODEL_OPTIONS` / `MORE_CLAUDE_MODEL_OPTIONS`, `getClaudeModelLabel`, `getClaudeModelCompactLabel`
- `src/webview/components/ModelSelector/ModelSelector.tsx` — custom listbox: main rows, collapsible
  More models section, fixed positioning, keyboard and outside-click handling
- `src/webview/components/ModelSelector/ClaudeEffortSelector.tsx`
- `src/webview/components/ModelSelector/ClaudeFastModeSelector.tsx`
- `src/webview/components/StatusBar/AIChip.tsx` — hosts the selectors + `↯` indicator + immediate model display
- `src/webview/components/ChatView/MessageBubble.tsx` — per-message effort badge
- `src/webview/components/ChatView/MessageList.tsx` — live (streaming) effort badge
- `src/webview/styles/global.css` — `.model-picker-*` menu styles; `.ai-chip-fast` indicator style;
  `.thinking-effort-{badge,low,medium,high,xhigh,max,live}` badge styles
- `tests/unit/claudeModels.test.ts` — labels, main / More models split, context windows,
  price rows (`npm run test:claude-models`)

---

## Known limitations / constraints

- **Effort and fast mode apply on the next session start**, not mid-session.
  This is deliberate: switching mid-session would force a cache miss and (for
  fast mode) extra cost. Only model switches are live.
- **Fast mode works only on Fable 5.2, Mythos 5.2 and Opus 5.5/5** (not Opus 5.6 on the Claude API); selecting it on any
  other model has no effect (and the UI does not block it).
- **Fast mode relies on `--settings` merge semantics.** If a future CLI version
  changes `--settings` to replace rather than merge, the overlay would need to
  include the full settings set.
- The fast-mode overlay file is shared across tabs (single path in global
  storage); it only ever contains `{"fastMode":true}`, so concurrent reads are safe.

## Impact on usage tracking

The two consumer usage features are largely insulated from these controls:

- The **usage-remaining widget** (`UsageWidget` / `UsageFetcher`) reads
  server-computed utilization from the Anthropic OAuth usage API, so model
  (incl. Opus 4.8), effort, and fast-mode cost are already baked into the
  percentages it shows — no client-side adjustment.
- The **Token Ratio dashboard** (`TokenUsageRatioTracker`) buckets per model
  category, so Opus 4.8 maps to `opus` automatically. Fable and Mythos models have no
  per-model quota bucket, so their tokens count only in the all-models buckets.
  The per-token-type weights are model-agnostic (cache read 0.1x), so for
  Fable and Mythos 5.2/5.1 (cache read 2.5% of input) they overstate cache reads; dollar
  costs elsewhere use the per-model price tables. Effort raises token volume
  but not the per-token-type weights. Fast mode's per-token price premium is not
  modeled in the weights; it surfaces as a lower `tokensPerPercent` (quota burns
  faster) via the server utilization signal.

> Detail: `Kingdom_of_Claudes_Beloved_MDs/ANALYTICS_DASHBOARD.md`
> (section "Interaction with Model, Effort, and Fast Mode")
