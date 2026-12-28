# Webview Animation Budget

## What it is

A rule for every animation in the ClaUi webview:

1. **A decorative animation runs for less than one minute and then stops.** Decorative means it is not bound to an activity that is still in progress: a glow on a finished badge, a glowing word, a pulsing status dot, a looping illustration.
2. **Only an indicator of an activity that ends by itself may repeat forever**: busy text, a streaming cursor, a spinner, the live effort badge.
3. **A message older than one minute is drawn with static decorations from its first paint.**

## Why it exists

All ClaUi webviews of all VS Code windows opened in one VS Code session share **one renderer process and one UI thread** (VS Code gives one webview origin to each extension and view type). A window that is covered by other windows still counts as visible (VS Code runs with `CalculateNativeWinOcclusion` disabled), so the chat on screen in every non-minimized window keeps animating.

An animation that changes `box-shadow`, `background-position`, `filter` or `opacity` on an ordinary element cannot run on the compositor. It costs a style recalculation and a repaint on every frame, for every animated element, with no JavaScript involved. On a per-message element this scales with the length of the chat. Measured on the production bundle in headless Chrome, idle chat:

| Never-ending animation | Elements | UI thread busy |
|---|---|---|
| Glow of a finished `xhigh` badge | 100 / 300 / 700 | 26% / 54-60% / 99% |
| Glow of a finished `max` badge | 100 | 22% |
| "ultrathink" word (3 animations per word) | 100 | 92% |
| Pulsing dot of a sub-agent card | 100 | 33% |

With the budget in force, a 600-message chat that carries all three decorations on every message idles at 0.2% with 0 style recalculations per second.

The sub-agent card is the reason the rule says "ends by itself" and not "has a running state": `AgentSpawnBlock` shows `running` until it gets a tool result, and the result arrives in a later message that is not paired back to the card, so the card keeps the `running` class for good.

## How it is implemented

### 1. Finite iteration counts (CSS)

Every decorative animation states its iteration count in the `animation` shorthand as a number, chosen so that `delay + duration x count` stays under 57 seconds (3 seconds are kept for delays the declaration does not show, such as an inline `animationDelay`). When the animation ends, the element shows its normal, non-animated style.

```css
.thinking-effort-xhigh { animation: thinking-effort-glow-xhigh 3.2s ease-in-out 17; } /* 54.4s */
.ultrathink-glow       { animation: utGlowShift 3s linear 19; }                        /* 57s   */
.agent-status-dot.running { animation: agentPulse 1.5s ease-in-out 37; }               /* 55.5s */
```

Decorative animations and where they live:

| Animation | File |
|---|---|
| Finished effort badge glow (`thinking-effort-glow-xhigh`, `-max`) | `src/webview/styles/global.css` |
| "ultrathink" word (`utGlowShift`, `utSparkle1`-`6`) | `global.css` |
| Sub-agent card status dot (`agentPulse`) | `global.css` |
| Skill pills (`skill-pill-pulse`, `skill-dot-glow`) | `global.css` |
| SkillDocs threshold pulse (`skillgen-pulse`) | `global.css` |
| Weather widget pulse (`weatherPulse`, three rates) | `global.css` |
| Retro theme scanline flicker (`retroFlicker`) | `global.css` |
| Summary Mode scenes (`smGlowPulse`, `smStationPulse`, `smFlagWave`, `smRocketFlame`, `smStarTwinkle`, `smLeafSway`, `smBirdFly`) | `global.css` |
| Visual Progress characters (`vpm-*` in the embedded `<style>` blocks) | `src/webview/components/ChatView/VisualProgress/characters/*.tsx` |
| Workstream Map: ripple rings, station glow | `src/webview/components/WorkstreamMap/CurrentStateLayer.tsx`, `StationNode.tsx` |
| Workstream Map: blocker rings, attention dot (framer-motion, finite `repeat`) | `CurrentStateLayer.tsx`, `WorkstreamLine.tsx` |
| Workstream Map: particle flow (SVG `<animateMotion>` / `<animate>` with `repeatDur="52s"`) | `WorkstreamLine.tsx` |

A CSS animation starts again when its element is created again or when its `animation-name` changes, so a weather pulse plays again after the mood changes and a skill pill pulses when it appears.

### 2. Settled messages (`.message-settled`)

Finite counts alone would let a long chat start one animation per old message every time it is opened, reloaded or woken, and hold the UI thread for the following minute. `MessageBubble.tsx` therefore adds the class `message-settled` to the bubble when the message is older than the budget:

```ts
// src/webview/utils/animationBudget.ts
export const DECORATIVE_ANIMATION_BUDGET_MS = 60_000;
export function isPastAnimationBudget(timestampMs, nowMs = Date.now()): boolean
```

```css
.message-settled .thinking-effort-badge,
.message-settled .ultrathink-glow,
.message-settled .ultrathink-glow::before,
.message-settled .ultrathink-glow::after,
.message-settled .agent-status-dot.running { animation: none; }
```

A missing, invalid or future timestamp counts as fresh; the finite counts still stop the animation. History loaded from disk carries the original timestamps (`ConversationReader`), so a reloaded chat is settled as a whole.

### 3. Activity indicators that stay `infinite`

Busy text (`textFade`, `zenBreath`), thinking dots (`dotBounce`), streaming cursor (`blink`, `mp-cursor-blink`), live effort badge (`thinking-effort-pulse`, `-spark`, `-blast`), vertical tab busy pulse (`vtab-pulse`, `vtab-pulse-swatch`), compaction / review loop / bug report / enhancement / skill generation spinners, visual progress streaming dots (`vpm-dot-pulse`), multi-participant activity (`mp-spin`, `mp-pulse`, `mp-dot-bounce`, `mp-approval-pulse`), remote session busy dot (`claudeRemotePulse`), team member working (`teamPulse`), and the Workstream Map loading spinner (framer-motion). The full list, with the activity that ends each one, is `ACTIVITY_BOUND_KEYFRAMES` in the test below.

## Enforcement

`tests/unit/animationBudget.test.ts` (`npm run test:animation-budget`) reads every `.css`, `.ts` and `.tsx` file under `src/webview` as text and fails when:

- an `animation` shorthand uses `infinite` with a keyframe name that is not in `ACTIVITY_BOUND_KEYFRAMES`;
- a finite animation declares more than 57 seconds (`delay + duration x count`; a delay written as a template expression counts as 2 seconds);
- the iteration count is set outside the shorthand (`animation-iteration-count`);
- framer-motion `repeat: Infinity` appears outside the allowed loading spinner;
- an SVG animation with `repeatCount="indefinite"` has no `repeatDur`;
- a name in `ACTIVITY_BOUND_KEYFRAMES` is no longer used.

Adding an animation: give a decorative one a finite count; add an activity indicator to `ACTIVITY_BOUND_KEYFRAMES` with the activity that stops it.

## Measuring

The production bundle can be measured outside VS Code. Load `dist/webview.js` in headless Chrome from a page that provides `<div id="root">` and a stub `acquireVsCodeApi`, post `{ type: 'sessionStarted', ... }` and then `{ type: 'conversationHistory', messages: SerializedChatMessage[] }` with `window.postMessage`, and read over the DevTools protocol:

- `document.getAnimations()` for the running animations and their names,
- `Performance.getMetrics` (`TaskDuration`, `RecalcStyleDuration`, `RecalcStyleCount`) for the UI thread load.

An idle chat should show 0 running animations and about 0 style recalculations per second.

## Limitations

- The rule covers CSS, framer-motion and SVG animations. The Adventure Widget (`claudeMirror.adventureWidget`, off by default) draws on a canvas from a JavaScript timer and keeps moving while it is enabled. See `ADVENTURE_WIDGET.md`.
- An activity indicator runs as long as its activity does. A single indicator is cheap; the budget targets animations that multiply with the chat.
- A sub-agent card still shows the label "spawning..." after its agent has finished, because the result is not paired back to the card. Only its animation is bounded.

## Related

- `ULTRATHINK_BUTTON.md` (glowing word), `CLAUDE_MODEL_CONTROLS.md` (effort badge), `SKILL_VISUAL_INDICATOR.md` (skill pills), `SUMMARY_MODE.md`, `VISUAL_PROGRESS_MODE.md`, `WORKSTREAM_MAP.md`, `SESSION_VITALS.md` (weather widget)
- `TAB_HIBERNATION.md`: hibernation stops CLI processes and unloads off-screen webviews; it does not touch the chat that is on screen, which is where the animation budget applies.
