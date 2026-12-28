/**
 * Decides how a tab's Claude CLI is restarted when the user picks another model.
 *
 * The CLI takes the model as a spawn argument, so a switch always means a new
 * process. What must not change is the conversation: if the tab has one, the new
 * process has to resume it. "No message was sent from this tab" does not mean
 * there is no conversation: a restored, resumed or forked tab carries one from
 * the start, and starting it fresh leaves the old chat on screen while Claude
 * remembers nothing of it.
 *
 * Pure (no vscode import) so it can be unit-tested.
 */

import type { ConversationOrigin } from '../process/ClaudeProcessManager';

export interface ModelSwitchState {
  /** Claude <-> bridge provider, or one bridge backend to another. */
  providerBoundaryCrossed: boolean;
  /** The tab sleeps with nothing on screen to update (deep hibernation, or a
   *  restored tab that was not opened yet) and resumes when it is opened. */
  asleep: boolean;
  /** Conversation a sleeping or crashed tab is waiting to resume. */
  pendingResumeSessionId: string | null;
  /** Conversation id reported by the CLI or seeded by a resume; null = unknown. */
  currentSessionId: string | null;
  /** How the current (or last) CLI process was started; null = never started. */
  origin: Readonly<ConversationOrigin> | null;
  /** Whether that process is still running. */
  isRunning: boolean;
}

export type ModelSwitchPlan =
  /** Start an empty conversation. */
  | { kind: 'fresh' }
  /** Continue this conversation. */
  | { kind: 'resume'; sessionId: string }
  /** Branch off this conversation again (the first fork was never used). */
  | { kind: 'fork'; sessionId: string }
  /** Spawn nothing: the wake-up resumes on the tab's selected model. */
  | { kind: 'on-wake' }
  /** A conversation exists but its id is unknown; restarting would lose it. */
  | { kind: 'unavailable' };

export function planModelSwitch(state: ModelSwitchState): ModelSwitchPlan {
  const { origin, currentSessionId, pendingResumeSessionId } = state;

  // Another backend cannot resume this backend's session id.
  if (state.providerBoundaryCrossed) {
    return { kind: 'fresh' };
  }

  if (pendingResumeSessionId) {
    return state.asleep ? { kind: 'on-wake' } : { kind: 'resume', sessionId: pendingResumeSessionId };
  }

  if (!origin) {
    // Never started. A known id can only come from a restore that seeded it.
    return currentSessionId ? { kind: 'resume', sessionId: currentSessionId } : { kind: 'fresh' };
  }

  if (!origin.promptSent) {
    if (!origin.resumeSessionId) {
      // Nothing was said yet. An id may still be known: bridge runtimes and the
      // Happy CLI report one at startup, before any conversation exists.
      return { kind: 'fresh' };
    }
    if (origin.fork) {
      // The fork gets its own id with the first prompt, so there is none to
      // resume yet. Fork the same parent again.
      return { kind: 'fork', sessionId: origin.resumeSessionId };
    }
  }

  if (currentSessionId) {
    return { kind: 'resume', sessionId: currentSessionId };
  }

  // The CLI reports the id only with the first prompt; until then a resumed
  // process is known by the id it was started with.
  if (state.isRunning && origin.resumeSessionId && !origin.fork) {
    return { kind: 'resume', sessionId: origin.resumeSessionId };
  }

  return { kind: 'unavailable' };
}
