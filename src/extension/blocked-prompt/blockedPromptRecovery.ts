import {
  classifyBlockedPromptOrigin,
  parsePromptBlockedTranscriptEntry,
  readPromptBlockNoticeIdentity,
  type BlockedPromptOriginKind,
} from '../process/promptBlock';

/**
 * Recovers the text of a prompt that a `UserPromptSubmit` hook refused.
 *
 * For a prompt the user typed, the CLI echoes the text inside its block notice.
 * For a prompt the CLI submitted on its own (a background agent's report,
 * another session's message, a timer) the notice omits the text, which then
 * exists only in an earlier `queue-operation` / `enqueue` record of the session
 * file. Several items can be pending at once, so the refused one is identified
 * by elimination, and when more than one candidate is left nothing is returned:
 * showing the wrong text would be worse than showing none.
 *
 * Used by both the live path and the history restore, so a block shows the same
 * text in both. Pure module (no vscode / fs imports).
 */

/** Where the refused text came from. */
export type BlockedPromptTextSource = 'notice' | 'session-file' | 'unavailable';

export interface BlockedPromptRecovery {
  text?: string;
  textSource: BlockedPromptTextSource;
  automatic: boolean;
  originKind: BlockedPromptOriginKind;
}

/** An idle tab dequeues a new item right after it was queued; used as a tie-breaker. */
const IMMEDIATE_DEQUEUE_MS = 1000;

interface EnqueueRecord {
  kind: 'enqueue';
  content?: string;
  sessionId?: string;
  timestampMs: number;
  /** An earlier refusal was already matched to this item. */
  claimed: boolean;
}

interface DequeueRecord {
  kind: 'dequeue' | 'remove' | 'other';
  sessionId?: string;
  timestampMs: number;
  droppedByHook: boolean;
}

type QueueOperationRecord = EnqueueRecord | DequeueRecord;

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function readTimestampMs(record: Record<string, unknown>): number {
  return typeof record.timestamp === 'string' ? Date.parse(record.timestamp) : NaN;
}

/** The text of a message content value: the string itself, or each text block. */
function collectTexts(content: unknown): string[] {
  if (typeof content === 'string') {
    return [content];
  }
  if (!Array.isArray(content)) {
    return [];
  }
  return content
    .map((block) => asRecord(block))
    .filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text as string);
}

/**
 * Walks the records of one session file in order and keeps only what the
 * recovery rule needs (queue operations and the texts that reached the model),
 * so a file of tens of MB can be streamed through it.
 */
export class BlockedPromptRecoveryIndex {
  private readonly enqueues: EnqueueRecord[] = [];
  /** Texts already delivered to the model; an item with one of them was not refused. */
  private readonly consumedTexts = new Set<string>();
  /** The nearest queue operation with no assistant record or typed user prompt after it. */
  private latestOperation: QueueOperationRecord | null = null;
  /** The queue operation just before `latestOperation`. */
  private previousOperation: QueueOperationRecord | null = null;
  /** The last queue operation of the file so far, whatever came after it. */
  private lastSeenOperation: QueueOperationRecord | null = null;

  /** Feed the next record. Returns the recovery result when it is a block notice. */
  add(record: unknown): BlockedPromptRecovery | undefined {
    const entry = asRecord(record);
    switch (entry.type) {
      case 'queue-operation':
        this.addQueueOperation(entry);
        return undefined;
      case 'assistant':
        this.latestOperation = null;
        return undefined;
      case 'user': {
        const content = asRecord(entry.message).content;
        collectTexts(content).forEach((text) => this.consumedTexts.add(text));
        // Tool results (array content) belong to the running turn and do not
        // separate a mid-turn refusal from its queue operation.
        if (typeof content === 'string') {
          this.latestOperation = null;
        }
        return undefined;
      }
      case 'attachment': {
        const attachment = asRecord(entry.attachment);
        if (attachment.type === 'queued_command') {
          collectTexts(attachment.prompt).forEach((text) => this.consumedTexts.add(text));
        }
        return undefined;
      }
      case 'system':
        return this.addPossibleNotice(entry);
      default:
        return undefined;
    }
  }

  private addQueueOperation(entry: Record<string, unknown>): void {
    const sessionId = typeof entry.sessionId === 'string' ? entry.sessionId : undefined;
    const content = typeof entry.content === 'string' ? entry.content : undefined;
    const timestampMs = readTimestampMs(entry);

    let operation: QueueOperationRecord;
    if (entry.operation === 'enqueue') {
      operation = { kind: 'enqueue', content, sessionId, timestampMs, claimed: false };
      this.enqueues.push(operation);
    } else {
      const droppedByHook = entry.operation === 'remove' && entry.reason === 'dropped_by_hook';
      operation = {
        kind: entry.operation === 'dequeue' ? 'dequeue' : entry.operation === 'remove' ? 'remove' : 'other',
        sessionId,
        timestampMs,
        droppedByHook,
      };
      // An item removed for another reason was delivered some other way. The
      // remove record of a refusal itself must not rule its own item out.
      if (operation.kind === 'remove' && content !== undefined && !droppedByHook) {
        this.consumedTexts.add(content);
      }
    }
    this.previousOperation = this.lastSeenOperation;
    this.lastSeenOperation = operation;
    this.latestOperation = operation;
  }

  private addPossibleNotice(entry: Record<string, unknown>): BlockedPromptRecovery | undefined {
    const promptBlock = parsePromptBlockedTranscriptEntry(entry);
    if (!promptBlock) {
      return undefined;
    }
    const { level } = readPromptBlockNoticeIdentity(entry);

    if (promptBlock.promptText !== undefined) {
      this.claimEchoedPrompt(promptBlock.promptText);
      return {
        text: promptBlock.promptText,
        textSource: 'notice',
        ...classifyBlockedPromptOrigin({ level, promptEchoed: true, text: promptBlock.promptText }),
      };
    }

    const enqueue = this.findRefusedEnqueue(readTimestampMs(entry));
    if (enqueue) {
      enqueue.claimed = true;
    }
    return this.buildSearchResult(enqueue, level);
  }

  /** A typed prompt goes through the same queue; its item must not stay a candidate for a later refusal. */
  private claimEchoedPrompt(promptText: string): void {
    for (let index = this.enqueues.length - 1; index >= 0; index--) {
      const enqueue = this.enqueues[index];
      if (!enqueue.claimed && enqueue.content === promptText) {
        enqueue.claimed = true;
        return;
      }
    }
  }

  private findRefusedEnqueue(noticeTimestampMs: number): EnqueueRecord | undefined {
    const operation = this.latestOperation;
    // Comparisons with a missing timestamp (NaN) are false, so it never matches.
    if (!operation || operation.kind === 'enqueue' || !(operation.timestampMs <= noticeTimestampMs)) {
      return undefined;
    }
    if (operation.kind !== 'dequeue' && !operation.droppedByHook) {
      return undefined;
    }

    const isCandidate = (enqueue: EnqueueRecord): boolean =>
      !enqueue.claimed
      && enqueue.content !== undefined
      && enqueue.sessionId === operation.sessionId
      && enqueue.timestampMs <= noticeTimestampMs
      && !this.consumedTexts.has(enqueue.content);

    const candidates = this.enqueues.filter(isCandidate);
    if (candidates.length === 1) {
      return candidates[0];
    }

    const previous = this.previousOperation;
    if (operation.kind !== 'dequeue' || previous?.kind !== 'enqueue' || !isCandidate(previous)) {
      return undefined;
    }
    // A negative gap means the clock moved back: the times prove nothing then.
    const queuedForMs = operation.timestampMs - previous.timestampMs;
    return queuedForMs >= 0 && queuedForMs < IMMEDIATE_DEQUEUE_MS ? previous : undefined;
  }

  private buildSearchResult(enqueue: EnqueueRecord | undefined, level: string | undefined): BlockedPromptRecovery {
    const text = enqueue?.content;
    return {
      ...(text !== undefined ? { text } : {}),
      textSource: text !== undefined ? 'session-file' : 'unavailable',
      ...classifyBlockedPromptOrigin({ level, promptEchoed: false, text }),
    };
  }
}

/** Recover the refusal announced by the notice at `noticeIndex` of a session file's records. */
export function recoverBlockedPrompt(records: readonly unknown[], noticeIndex: number): BlockedPromptRecovery | undefined {
  const index = new BlockedPromptRecoveryIndex();
  let recovery: BlockedPromptRecovery | undefined;
  for (let position = 0; position <= noticeIndex && position < records.length; position++) {
    recovery = index.add(records[position]);
  }
  return recovery;
}
