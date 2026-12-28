/**
 * Animation budget of the webview: a decorative animation (one that is not bound
 * to an activity still in progress) runs for less than this window and stops.
 *
 * The CSS side of the rule lives in `styles/global.css` ("Animation budget"):
 * every decorative animation has a finite iteration count that keeps it under
 * the window. This module covers the part CSS cannot know: how old a message is.
 */
export const DECORATIVE_ANIMATION_BUDGET_MS = 60_000;

/**
 * True when a message is older than the animation budget, so its decorations
 * (effort badge glow, "ultrathink" glow, sub-agent status dot) must be static
 * from the first paint. Without this, opening or reloading a long chat would
 * start one animation per old message at the same moment.
 *
 * A missing or invalid timestamp counts as fresh: the finite iteration counts
 * in the CSS still stop the animation within the budget.
 */
export function isPastAnimationBudget(
  timestampMs: number | undefined | null,
  nowMs: number = Date.now(),
): boolean {
  if (typeof timestampMs !== 'number' || !Number.isFinite(timestampMs)) {
    return false;
  }
  return nowMs - timestampMs > DECORATIVE_ANIMATION_BUDGET_MS;
}
