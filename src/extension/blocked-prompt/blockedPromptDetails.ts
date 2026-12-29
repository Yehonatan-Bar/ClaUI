import {
  classifyBlockedPromptOrigin,
  type PromptBlockDetails,
  type PromptBlockNoticeIdentity,
} from '../process/promptBlock';
import type { PromptBlockInfo, SerializedChatMessage } from '../types/webview-messages';
import {
  getBlockedPromptsRoot,
  hashBlockedPromptText,
  pruneBlockedPromptFiles,
  saveBlockedPromptFile,
  toFileRanges,
} from './blockedPromptFile';
import type { BlockedPromptRecovery } from './blockedPromptRecovery';
import { findBlockedPromptSuspects } from './blockedPromptSuspects';
import { SessionNoticeScanner } from './sessionNoticeScanner';

/**
 * Builds what the chat shows about a refused prompt: its text, the fragments
 * that look sensitive and a link to a saved copy. One instance per tab.
 *
 * Log lines carry kinds, counts, lengths and a hash only, never the text, a
 * fragment or the file path. No `vscode` import, so it can be unit-tested.
 */

export interface BlockedPromptDetailsHost {
  globalStoragePath: string;
  isFileSavingEnabled(): boolean;
  getWorkspacePath(): string | undefined;
  /** Path of a session's JSONL file, or null when it is not found. */
  findSessionFile(sessionId: string): string | null;
  log(message: string): void;
}

export interface BlockedPromptTimings {
  /** Total time a live notice may wait for its details. */
  budgetMs: number;
  /** Pause before looking at the session file again. */
  retryDelayMs: number;
}

/** Details of one live block, ready for the `promptBlocked` message. */
export interface LiveBlockedPromptDetails extends PromptBlockInfo {
  promptText?: string;
  blockedAtMs: number;
}

const DEFAULT_TIMINGS: BlockedPromptTimings = { budgetMs: 2000, retryDelayMs: 250 };
/** Looks at the session file before giving up. The notice is normally there at the first one. */
const MAX_FILE_LOOKS = 4;

export class BlockedPromptDetailsService {
  /** Live blocks are looked up one after the other, so their bubbles keep their order. */
  private lookupQueue: Promise<void> = Promise.resolve();

  constructor(
    private readonly host: BlockedPromptDetailsHost,
    private readonly timings: BlockedPromptTimings = DEFAULT_TIMINGS,
  ) {}

  /**
   * Describe a block the CLI just reported. `onReady` is called exactly once,
   * and before this method returns unless the prompt was automatic. Only an
   * automatic prompt that was not echoed is looked up in the session file, by
   * the uuid of its notice. In every other case without a text it is
   * "unavailable" for now and appears when the session is reopened.
   *
   * `isStillWanted` is asked again after a lookup: when the chat moved on, the
   * found text is neither scanned nor saved.
   */
  describeLiveBlock(
    promptBlock: PromptBlockDetails,
    notice: PromptBlockNoticeIdentity,
    onReady: (details: LiveBlockedPromptDetails) => void,
    isStillWanted: () => boolean = () => true,
  ): void {
    const receivedAtMs = Date.now();
    const { promptText } = promptBlock;
    if (promptText !== undefined) {
      const recovery: BlockedPromptRecovery = {
        text: promptText,
        textSource: 'notice',
        ...classifyBlockedPromptOrigin({ level: notice.level, promptEchoed: true, text: promptText }),
      };
      onReady(this.buildLiveDetails(promptBlock, recovery, notice.sessionId, receivedAtMs));
      this.pruneExpiredFiles();
      return;
    }

    const unavailable: BlockedPromptRecovery = {
      textSource: 'unavailable',
      ...classifyBlockedPromptOrigin({ level: notice.level, promptEchoed: false }),
    };
    const { uuid, sessionId } = notice;
    if (!unavailable.automatic || !uuid || !sessionId) {
      onReady(this.buildLiveDetails(promptBlock, unavailable, sessionId, receivedAtMs));
      return;
    }

    let isDone = false;
    const finish = (recovery: BlockedPromptRecovery, blockedAtMs: number): void => {
      if (isDone) {
        return;
      }
      isDone = true;
      clearTimeout(budgetTimer);
      onReady(this.buildLiveDetails(promptBlock, isStillWanted() ? recovery : unavailable, sessionId, blockedAtMs));
      this.pruneExpiredFiles();
    };
    const budgetTimer = setTimeout(() => {
      this.host.log('Blocked prompt: searching the session file took too long, showing the notice without the text');
      finish(unavailable, receivedAtMs);
    }, this.timings.budgetMs);

    this.lookupQueue = this.lookupQueue.then(async () => {
      try {
        const found = await this.findNoticeByUuid(sessionId, uuid, receivedAtMs, () => isDone || !isStillWanted());
        finish(found?.recovery ?? unavailable, found?.blockedAtMs ?? receivedAtMs);
      } catch (error) {
        this.host.log(`Blocked prompt: reading the session file failed (${describeErrorCode(error)})`);
        finish(unavailable, receivedAtMs);
      }
    });
  }

  /**
   * Add fragments and the file link to the blocked messages of a restored
   * conversation. Synchronous, so the history still reaches the chat before
   * anything the user does next; stops adding once the time budget is used up.
   */
  enrichRestoredMessages(messages: SerializedChatMessage[], sessionId: string): void {
    const deadlineMs = Date.now() + this.timings.budgetMs;
    for (const message of messages) {
      if (!message.blocked || message.blocked.textSource === 'unavailable') {
        continue;
      }
      if (Date.now() > deadlineMs) {
        this.host.log('Blocked prompt: time budget used up, the remaining restored blocks show their text only');
        break;
      }
      const text = message.content.map((block) => (block.type === 'text' ? block.text ?? '' : '')).join('');
      Object.assign(
        message.blocked,
        this.describeText(text, {
          sessionId,
          reason: message.blocked.reason,
          originKind: message.blocked.originKind ?? 'unknown',
          blockedAtMs: message.timestamp,
        }),
      );
    }
    this.pruneExpiredFiles();
  }

  /** Runs in the background, after the notice was handed over. */
  private pruneExpiredFiles(): void {
    if (this.host.isFileSavingEnabled()) {
      void pruneBlockedPromptFiles(getBlockedPromptsRoot(this.host.globalStoragePath));
    }
  }

  private buildLiveDetails(
    promptBlock: PromptBlockDetails,
    recovery: BlockedPromptRecovery,
    sessionId: string | undefined,
    blockedAtMs: number,
  ): LiveBlockedPromptDetails {
    const { text, textSource, automatic, originKind } = recovery;
    return {
      reason: promptBlock.reason,
      approvalUrl: promptBlock.approvalUrl,
      promptText: text,
      automatic,
      originKind,
      textSource,
      blockedAtMs,
      ...(text !== undefined
        ? this.describeText(text, { sessionId, reason: promptBlock.reason, originKind, blockedAtMs })
        : {}),
    };
  }

  /** Fragments and saved file of a refused text. A failure in either leaves that part out. */
  private describeText(
    text: string,
    block: {
      sessionId: string | undefined;
      reason: string;
      originKind: NonNullable<PromptBlockInfo['originKind']>;
      blockedAtMs: number;
    },
  ): Pick<PromptBlockInfo, 'textLength' | 'suspects' | 'filePath'> {
    const info: Pick<PromptBlockInfo, 'textLength' | 'suspects' | 'filePath'> = { textLength: text.length };
    try {
      info.suspects = findBlockedPromptSuspects(text);
    } catch (error) {
      this.host.log(`Blocked prompt: looking for suspected fragments failed (${describeErrorCode(error)})`);
    }

    if (this.host.isFileSavingEnabled()) {
      const savedFile = saveBlockedPromptFile({
        rootDir: getBlockedPromptsRoot(this.host.globalStoragePath),
        sessionId: block.sessionId,
        workspacePath: this.host.getWorkspacePath(),
        text,
        reason: block.reason,
        originKind: block.originKind,
        blockedAtMs: block.blockedAtMs,
        suspects: info.suspects ?? [],
      });
      if (savedFile) {
        info.filePath = savedFile.filePath;
        // An edited file has other positions; the link then opens it without a selection.
        if (info.suspects && savedFile.headerLineCount !== undefined) {
          const fileRanges = toFileRanges(text, info.suspects, savedFile.headerLineCount);
          info.suspects = info.suspects.map((suspect, index) => ({ ...suspect, fileRange: fileRanges[index] }));
        }
      }
    }

    const kindCounts = new Map<string, number>();
    info.suspects?.forEach(({ kind }) => kindCounts.set(kind, (kindCounts.get(kind) ?? 0) + 1));
    this.host.log(
      `Blocked prompt details: origin=${block.originKind} length=${text.length} hash=${hashBlockedPromptText(text)} `
      + `file=${info.filePath ? 'yes' : 'no'} suspects=[${[...kindCounts].map(([kind, count]) => `${kind}:${count}`).join(', ')}]`,
    );
    return info;
  }

  /**
   * The stream event and the record in the session file carry the same uuid.
   * Nothing else identifies a block: every refusal by one policy has the same
   * reason text, and showing another block's text is worse than showing none.
   */
  private async findNoticeByUuid(
    sessionId: string,
    uuid: string,
    receivedAtMs: number,
    isCancelled: () => boolean,
  ): Promise<{ recovery: BlockedPromptRecovery; blockedAtMs: number } | undefined> {
    const sessionFilePath = this.host.findSessionFile(sessionId);
    if (!sessionFilePath) {
      return undefined;
    }
    const scanner = new SessionNoticeScanner(sessionFilePath);
    for (let look = 1; look <= MAX_FILE_LOOKS && !isCancelled(); look++) {
      if (look > 1) {
        await new Promise((resolve) => setTimeout(resolve, this.timings.retryDelayMs));
      }
      await scanner.readNewRecords(isCancelled);
      const match = scanner.notices.find((candidate) => candidate.uuid === uuid);
      if (match) {
        return {
          recovery: match.recovery,
          blockedAtMs: Number.isNaN(match.timestampMs) ? receivedAtMs : match.timestampMs,
        };
      }
    }
    return undefined;
  }
}

/** Error name or code only: messages of file system errors contain the path. */
function describeErrorCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : error instanceof Error ? error.name : 'unknown error';
}
