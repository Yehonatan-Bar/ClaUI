/**
 * Decides whether a block, and details collected for it in the background,
 * belong to the conversation in the chat. A tab can replace its conversation
 * (resume, stop and start, clear) while a lookup runs, and the output of the old
 * CLI process can still arrive after that. The text of one session must never
 * appear in the chat of another.
 *
 * Pure module (no vscode / fs imports).
 */

/** What a lookup is bound to when it starts. */
export interface BlockedPromptTicket {
  readonly generation: number;
  /** Session the block happened in, when known. */
  readonly sessionId: string | undefined;
}

/**
 * 'publish': same conversation. 'basic': another session is in the chat, show
 * the notice without anything taken from the prompt. 'drop': the conversation
 * was replaced or reloaded, there is nothing to add to it.
 */
export type BlockedPromptVerdict = 'publish' | 'basic' | 'drop';

export class BlockedPromptPublishGate {
  private generation = 0;
  private latestSessionId: string | undefined;
  /** Between a replacement and the first event of the new process its session id is not reported yet. */
  private isNewSessionPending = false;
  /** The session the new process was asked to resume, when it was. */
  private expectedSessionId: string | null = null;
  /** Id left over from a process that ended by itself; it still looks current until the new one reports its own. */
  private staleSessionId: string | null = null;

  open(sessionId: string | undefined): BlockedPromptTicket {
    this.latestSessionId = sessionId;
    return { generation: this.generation, sessionId };
  }

  /**
   * The conversation in the chat is being replaced: nothing collected so far may
   * be shown. `nextSessionId` is the session that takes its place, when known.
   */
  invalidate(nextSessionId: string | null = null): void {
    this.generation++;
    this.isNewSessionPending = true;
    this.expectedSessionId = nextSessionId;
  }

  /**
   * A new CLI process is up. It continues the conversation only when it resumed
   * the same session (a model switch, a recovery after a crash); otherwise this
   * is a replacement, whoever started it.
   */
  processStarted(info: { resumeSessionId: string | null; fork: boolean }, currentSessionId: string | null): void {
    const resumedSessionId = info.fork ? null : info.resumeSessionId;
    if (!resumedSessionId || resumedSessionId !== this.latestSessionId) {
      this.invalidate();
    }
    this.isNewSessionPending = true;
    this.expectedSessionId = resumedSessionId;
    this.staleSessionId = currentSessionId;
  }

  /** Whether an event with this session id comes from the conversation in the chat. */
  belongsToChat(eventSessionId: string | undefined, currentSessionId: string | null): boolean {
    if (!eventSessionId) {
      return true;
    }
    const knownSessionId = this.knownSessionId(currentSessionId);
    if (knownSessionId) {
      this.isNewSessionPending = false;
      return eventSessionId === knownSessionId;
    }
    // Every process reports its id before it can report a block, so with a new
    // session pending the event is a late one of the previous process.
    return !this.isNewSessionPending || eventSessionId === this.expectedSessionId;
  }

  judge(ticket: BlockedPromptTicket, currentSessionId: string | null): BlockedPromptVerdict {
    const knownSessionId = this.knownSessionId(currentSessionId);
    if (knownSessionId && ticket.sessionId && ticket.sessionId !== knownSessionId) {
      return 'basic';
    }
    return ticket.generation === this.generation ? 'publish' : 'drop';
  }

  private knownSessionId(currentSessionId: string | null): string | null {
    return currentSessionId === this.staleSessionId ? null : currentSessionId;
  }
}
