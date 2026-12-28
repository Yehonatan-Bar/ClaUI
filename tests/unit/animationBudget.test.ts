import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  DECORATIVE_ANIMATION_BUDGET_MS,
  isPastAnimationBudget,
} from '../../src/webview/utils/animationBudget';

/**
 * Animation budget of the webview (src/webview/styles/global.css, "Animation budget").
 *
 * All ClaUi webviews of all VS Code windows share one renderer UI thread, so a
 * never-ending animation on a repeated element (a badge on every message, a word,
 * a status dot) keeps that thread busy for good. Two rules follow:
 *
 *   1. `infinite` is allowed only on an indicator of an activity that ends by
 *      itself (busy, streaming, a spinner). Those are listed below with the
 *      activity that stops them.
 *   2. Every other repeating animation finishes in under one minute.
 *
 * This test reads the webview sources as text, so it also covers inline styles
 * and the <style> blocks embedded in .tsx files.
 */

const WEBVIEW_ROOT = path.resolve(__dirname, '../../src/webview');
const BUDGET_SECONDS = DECORATIVE_ANIMATION_BUDGET_MS / 1000;

/**
 * Longest total (delay + duration x count) a decorative animation may declare.
 * The 3 seconds below the budget are reserved for delays the declaration does
 * not show, such as an inline `animationDelay` on the same element.
 */
const MAX_DECLARED_SECONDS = BUDGET_SECONDS - 3;

/** Assumed upper bound of a delay written as a template expression (`${i * 0.8}s`). */
const DYNAMIC_DELAY_ALLOWANCE_SECONDS = 2;

/** Keyframe names that may repeat forever, each with the activity that ends it. */
const ACTIVITY_BOUND_KEYFRAMES: Record<string, string> = {
  'vtab-pulse': 'vertical tab rail: the tab is busy',
  'vtab-pulse-swatch': 'vertical tab rail: a tab of the group is busy',
  zenBreath: 'busy indicator text in the zen themes: Claude is working',
  textFade: 'busy indicator text, and the translate button while translating',
  blink: 'streaming cursor: text is streaming',
  dotBounce: 'thinking dots: Claude is working',
  'compact-spin': 'context compaction in progress',
  'review-loop-spin': 'review loop running',
  autoEnhanceBorder: 'automatic prompt enhancement in progress',
  enhancePulse: 'prompt enhancement in progress',
  enhanceSpin: 'prompt enhancement in progress',
  'skillgen-progress-shimmer': 'skill generation running',
  'bugreport-spin': 'bug report: collecting or sending',
  'bugreport-pulse': 'bug report: the assistant is answering',
  'thinking-effort-pulse': 'live effort badge: the turn is streaming',
  'thinking-effort-spark': 'live xhigh effort badge: the turn is streaming',
  'thinking-effort-blast': 'live max effort badge: the turn is streaming',
  'vpm-dot-pulse': 'visual progress card: the tool call is streaming',
  'mp-cursor-blink': 'multi-participant chat: a participant is streaming',
  'mp-spin': 'multi-participant chat: a participant is working',
  'mp-pulse': 'multi-participant chat: a participant is working',
  'mp-dot-bounce': 'multi-participant chat: a participant is typing',
  'mp-approval-pulse': 'multi-participant chat: waiting for an approval',
  claudeRemotePulse: 'remote session is busy',
  teamPulse: 'team topology: the member is working',
};

/**
 * Files allowed to use framer-motion `repeat: Infinity`, with the number of uses
 * and the activity that ends them.
 */
const ACTIVITY_BOUND_FRAMER_REPEATS: Record<string, { count: number; activity: string }> = {
  'components/WorkstreamMap/WorkstreamMapView.tsx': { count: 1, activity: 'loading spinner while the map loads' },
};

const TIMING_KEYWORDS = new Set([
  'ease', 'ease-in', 'ease-out', 'ease-in-out', 'linear', 'step-start', 'step-end',
  'normal', 'reverse', 'alternate', 'alternate-reverse',
  'none', 'forwards', 'backwards', 'both', 'running', 'paused', 'infinite',
]);

interface AnimationDeclaration {
  location: string;
  raw: string;
  name: string | null;
  durationSeconds: number;
  delaySeconds: number;
  hasDynamicDelay: boolean;
  iterationCount: number;
  isInfinite: boolean;
}

function listSourceFiles(directory: string): string[] {
  const found: string[] = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      found.push(...listSourceFiles(fullPath));
    } else if (/\.(css|ts|tsx)$/.test(entry.name)) {
      found.push(fullPath);
    }
  }
  return found;
}

/** Blank out comments but keep every line break, so line numbers stay correct. */
function stripComments(text: string): string {
  const keepLineBreaks = (comment: string) => comment.replace(/[^\n]/g, ' ');
  return text
    .replace(/\/\*[\s\S]*?\*\//g, keepLineBreaks)
    .replace(/(^|[^:'"`])\/\/[^\n]*/g, (match, prefix: string) => prefix + keepLineBreaks(match.slice(prefix.length)));
}

function toSeconds(amount: string, unit: string): number {
  return unit === 'ms' ? Number(amount) / 1000 : Number(amount);
}

/** Parse one animation of an `animation:` shorthand value. */
function parseSingleAnimation(value: string, location: string): AnimationDeclaration {
  const declaration: AnimationDeclaration = {
    location, raw: value.trim(), name: null,
    durationSeconds: 0, delaySeconds: 0, hasDynamicDelay: false,
    iterationCount: 1, isInfinite: false,
  };
  let timesSeen = 0;
  for (const token of value.trim().split(/\s+/).filter(Boolean)) {
    const time = /^(\d*\.?\d+)(ms|s)$/.exec(token);
    if (time) {
      if (timesSeen === 0) declaration.durationSeconds = toSeconds(time[1], time[2]);
      else declaration.delaySeconds = toSeconds(time[1], time[2]);
      timesSeen++;
    } else if (/^DYNAMIC(ms|s)$/.test(token)) {
      // A template expression used as a time: the first is the duration, the second the delay.
      if (timesSeen > 0) declaration.hasDynamicDelay = true;
      timesSeen++;
    } else if (token === 'infinite') {
      declaration.isInfinite = true;
    } else if (/^\d*\.?\d+$/.test(token)) {
      declaration.iterationCount = Number(token);
    } else if (!TIMING_KEYWORDS.has(token) && !token.endsWith('()') && declaration.name === null) {
      declaration.name = token;
    }
  }
  return declaration;
}

/** Every `animation:` shorthand found in the webview sources. */
function collectAnimationDeclarations(): AnimationDeclaration[] {
  const declarations: AnimationDeclaration[] = [];
  for (const filePath of listSourceFiles(WEBVIEW_ROOT)) {
    const text = stripComments(fs.readFileSync(filePath, 'utf8'));
    const relativePath = path.relative(WEBVIEW_ROOT, filePath).replace(/\\/g, '/');
    const shorthand = /\banimation\s*:\s*([^;{}\n]+)/g;
    let match: RegExpExecArray | null;
    while ((match = shorthand.exec(text)) !== null) {
      const lineNumber = text.slice(0, match.index).split('\n').length;
      const location = `${relativePath}:${lineNumber}`;
      // A template expression becomes one token; function arguments are dropped
      // so `steps(2, end)` does not look like two animations.
      const normalized = match[1].replace(/\$\{[^}]*\}/g, 'DYNAMIC').replace(/\([^)]*\)/g, '()');
      // An inline style holds the value in a string literal, possibly next to
      // other code (`busy ? 'pulse 2s infinite' : undefined`).
      const literals = [...normalized.matchAll(/['"`]([^'"`]+)['"`]/g)].map((literal) => literal[1]);
      for (const value of literals.length > 0 ? literals : [normalized]) {
        for (const single of value.split(',')) {
          if (single.trim()) declarations.push(parseSingleAnimation(single, location));
        }
      }
    }
  }
  return declarations;
}

const declarations = collectAnimationDeclarations();

test('animation budget: the scan finds the webview animations', () => {
  // Guards the scan itself: if the sources move, the rules below must not pass on nothing.
  assert.ok(declarations.length > 100, `only ${declarations.length} animation declarations found`);
  assert.ok(declarations.some((declaration) => declaration.name === 'utGlowShift'));
  assert.ok(declarations.some((declaration) => declaration.name === 'thinking-effort-glow-xhigh'));
});

test('animation budget: only activity indicators repeat forever', () => {
  const offenders = declarations
    .filter((declaration) => declaration.isInfinite)
    .filter((declaration) => !declaration.name || !(declaration.name in ACTIVITY_BOUND_KEYFRAMES))
    .map((declaration) => `${declaration.location}  ${declaration.raw}`);
  assert.deepEqual(
    offenders, [],
    'These animations never stop. Give a decorative animation a finite iteration count ' +
    '(duration x count under one minute); add an indicator of an activity that ends by ' +
    'itself to ACTIVITY_BOUND_KEYFRAMES in this test.',
  );
});

test('animation budget: every allowed infinite animation is still in use', () => {
  const infiniteNames = new Set(declarations.filter((declaration) => declaration.isInfinite).map((declaration) => declaration.name));
  const unused = Object.keys(ACTIVITY_BOUND_KEYFRAMES).filter((name) => !infiniteNames.has(name));
  assert.deepEqual(unused, [], 'Remove these names from ACTIVITY_BOUND_KEYFRAMES: no infinite animation uses them.');
});

test('animation budget: finite animations finish in under one minute', () => {
  const offenders: string[] = [];
  for (const declaration of declarations.filter((candidate) => !candidate.isInfinite)) {
    const delaySeconds = declaration.delaySeconds + (declaration.hasDynamicDelay ? DYNAMIC_DELAY_ALLOWANCE_SECONDS : 0);
    const totalSeconds = delaySeconds + declaration.durationSeconds * declaration.iterationCount;
    if (totalSeconds > MAX_DECLARED_SECONDS) {
      offenders.push(`${declaration.location}  ${declaration.raw}  (runs ${totalSeconds.toFixed(1)}s, limit ${MAX_DECLARED_SECONDS}s)`);
    }
  }
  assert.deepEqual(offenders, [], 'These animations run longer than the animation budget.');
});

test('animation budget: the iteration count is always part of the shorthand', () => {
  // A separate animation-iteration-count would hide `infinite` from the rules above.
  const offenders: string[] = [];
  for (const filePath of listSourceFiles(WEBVIEW_ROOT)) {
    const text = stripComments(fs.readFileSync(filePath, 'utf8'));
    if (/animation-iteration-count\s*:|animationIterationCount\s*:/.test(text)) {
      offenders.push(path.relative(WEBVIEW_ROOT, filePath).replace(/\\/g, '/'));
    }
  }
  assert.deepEqual(offenders, [], 'Set the iteration count inside the `animation` shorthand.');
});

test('animation budget: framer-motion and SVG animations are bounded too', () => {
  const framerOffenders: string[] = [];
  const svgOffenders: string[] = [];
  for (const filePath of listSourceFiles(WEBVIEW_ROOT)) {
    const text = stripComments(fs.readFileSync(filePath, 'utf8'));
    const relativePath = path.relative(WEBVIEW_ROOT, filePath).replace(/\\/g, '/');

    const framerRepeats = (text.match(/\brepeat\s*:\s*Infinity\b/g) || []).length;
    const allowedRepeats = ACTIVITY_BOUND_FRAMER_REPEATS[relativePath]?.count ?? 0;
    if (framerRepeats !== allowedRepeats) {
      framerOffenders.push(`${relativePath}: ${framerRepeats} x "repeat: Infinity", ${allowedRepeats} allowed`);
    }

    // An SVG <animate>/<animateMotion> that repeats indefinitely must carry a
    // repeatDur that ends it.
    const indefinite = /repeatCount\s*=\s*["']indefinite["']/g;
    let match: RegExpExecArray | null;
    while ((match = indefinite.exec(text)) !== null) {
      const tagText = text.slice(text.lastIndexOf('<', match.index), text.indexOf('>', match.index));
      const repeatDur = /repeatDur\s*=\s*["'](\d*\.?\d+)s["']/.exec(tagText);
      if (!repeatDur || Number(repeatDur[1]) > MAX_DECLARED_SECONDS - 4) {
        const lineNumber = text.slice(0, match.index).split('\n').length;
        svgOffenders.push(`${relativePath}:${lineNumber}`);
      }
    }
  }
  assert.deepEqual(framerOffenders, [], 'Use a finite `repeat` (plays = repeat + 1) so the animation ends within a minute.');
  assert.deepEqual(svgOffenders, [], 'Add repeatDur="<seconds>s" (begin + repeatDur under one minute) to these SVG animations.');
});

test('isPastAnimationBudget: old messages are settled, fresh ones are not', () => {
  const now = 1_800_000_000_000;
  assert.equal(isPastAnimationBudget(now - DECORATIVE_ANIMATION_BUDGET_MS - 1, now), true);
  assert.equal(isPastAnimationBudget(now - 24 * 3600 * 1000, now), true);
  assert.equal(isPastAnimationBudget(now - DECORATIVE_ANIMATION_BUDGET_MS, now), false);
  assert.equal(isPastAnimationBudget(now - 5_000, now), false);
  assert.equal(isPastAnimationBudget(now, now), false);
});

test('isPastAnimationBudget: a missing, invalid or future timestamp counts as fresh', () => {
  const now = 1_800_000_000_000;
  assert.equal(isPastAnimationBudget(undefined, now), false);
  assert.equal(isPastAnimationBudget(null, now), false);
  assert.equal(isPastAnimationBudget(Number.NaN, now), false);
  assert.equal(isPastAnimationBudget(Number.POSITIVE_INFINITY, now), false);
  // A clock that runs ahead (history written on another machine) must not hide the cap.
  assert.equal(isPastAnimationBudget(now + 3_600_000, now), false);
});
