import {
  classifyBlockedPromptOrigin,
  classifyBlockedPromptResult,
  readPromptBlockNoticeIdentity,
  type PromptBlockDetails,
  type PromptBlockNoticeIdentity,
} from '../process/promptBlock';
import type { PromptBlockedMessage } from '../types/webview-messages';
import type { BlockedPromptDetailsService } from './blockedPromptDetails';
import { BlockedPromptPublishGate } from './blockedPromptPublishGate';

/**
 * Turns the CLI's block events of one tab into `promptBlocked` messages, and
 * tells which `result` event only closes a refused prompt.
 *
 * A refused prompt that was typed is posted before the reporting call returns:
 * Remote Control waits only a moment after the turn ends, and a late message
 * would let it report a refused prompt as completed.
 *
 * No `vscode` import, so the order and the session rules can be unit-tested.
 */

export interface BlockedPromptPublisherHost {
  getCurrentSessionId(): string | null;
  post(message: PromptBlockedMessage): void;
  /** Removes a refused text that is not posted from what Remote Control recorded. */
  forgetRefusedText(text: string): void;
  log(message: string): void;
}

/**
 * 'not-blocked': an ordinary result. 'close': closes a refused prompt of this
 * chat. 'ignore': closes one of a session that is no longer in the chat.
 */
export type BlockedPromptResultHandling = 'not-blocked' | 'close' | 'ignore';

export class BlockedPromptPublisher {
  private readonly gate = new BlockedPromptPublishGate();
  private details: BlockedPromptDetailsService | null = null;
  /** True between a block notice and the empty `result` that closes it. */
  private isAwaitingClosingResult = false;
  /** Same, for a notice that came from a session no longer in the chat. */
  private isAwaitingForeignClosingResult = false;

  constructor(private readonly host: BlockedPromptPublisherHost) {}

  setDetails(service: BlockedPromptDetailsService): void {
    this.details = service;
  }

  /** The CLI reported a refused prompt. */
  handleNotice(promptBlock: PromptBlockDetails, notice: PromptBlockNoticeIdentity): void {
    if (this.gate.belongsToChat(notice.sessionId, this.host.getCurrentSessionId())) {
      this.isAwaitingClosingResult = true;
      this.announce(promptBlock, notice);
    } else {
      this.isAwaitingForeignClosingResult = true;
      this.announceForeign(promptBlock, notice);
    }
  }

  /**
   * The closing result repeats the notice, so it is also the fallback when the
   * notice event itself was missed.
   */
  handleResult(event: unknown): BlockedPromptResultHandling {
    const { sessionId } = readPromptBlockNoticeIdentity(event);
    if (!this.gate.belongsToChat(sessionId, this.host.getCurrentSessionId())) {
      const { promptBlock } = classifyBlockedPromptResult(event, false);
      if (!promptBlock) {
        return 'not-blocked';
      }
      if (!this.isAwaitingForeignClosingResult) {
        this.announceForeign(promptBlock, { sessionId });
      }
      this.isAwaitingForeignClosingResult = false;
      return 'ignore';
    }

    const { action, promptBlock } = classifyBlockedPromptResult(event, this.isAwaitingClosingResult);
    this.isAwaitingClosingResult = false;
    if (action === 'announce-and-close' && promptBlock) {
      this.announce(promptBlock, { sessionId });
    }
    return action === 'not-blocked' ? 'not-blocked' : 'close';
  }

  /** A real assistant message arrived: a closing result that is still missing will not come. */
  turnStarted(): void {
    this.isAwaitingClosingResult = false;
  }

  /** The conversation in the chat is being replaced, or `nextSessionId` was loaded into it. */
  conversationReplaced(nextSessionId?: string): void {
    this.gate.invalidate(nextSessionId);
    this.isAwaitingClosingResult = false;
  }

  /** A new CLI process is up. The closing result of the previous one belongs to nobody now. */
  processStarted(info: { resumeSessionId: string | null; fork: boolean }): void {
    this.gate.processStarted(info, this.host.getCurrentSessionId());
    this.isAwaitingClosingResult = false;
  }

  private announce(promptBlock: PromptBlockDetails, notice: PromptBlockNoticeIdentity): void {
    this.logBlock(promptBlock, false);
    if (!this.details) {
      this.host.post({ type: 'promptBlocked', ...promptBlock });
      return;
    }
    // The block's own session names the file to search and the folder to save
    // in; the tab's current session only stands in when the event has none.
    const sessionId = notice.sessionId ?? this.host.getCurrentSessionId() ?? undefined;
    const ticket = this.gate.open(sessionId);
    const judge = () => this.gate.judge(ticket, this.host.getCurrentSessionId());
    this.details.describeLiveBlock(
      promptBlock,
      { ...notice, sessionId },
      (details) => {
        const verdict = judge();
        if (verdict === 'publish') {
          this.host.post({ type: 'promptBlocked', ...details });
        } else if (verdict === 'basic') {
          this.announceForeign(promptBlock, notice);
        }
      },
      () => judge() === 'publish',
    );
  }

  /** The bare notice: no text, fragments or file, and a bubble of its own. */
  private announceForeign(promptBlock: PromptBlockDetails, notice: PromptBlockNoticeIdentity): void {
    this.logBlock(promptBlock, true);
    if (promptBlock.promptText !== undefined) {
      // The notice below carries no text, so the scrub it normally triggers needs its own path.
      this.host.forgetRefusedText(promptBlock.promptText);
    }
    this.host.post({
      type: 'promptBlocked',
      reason: promptBlock.reason,
      approvalUrl: promptBlock.approvalUrl,
      ...classifyBlockedPromptOrigin({ level: notice.level, promptEchoed: promptBlock.promptText !== undefined }),
      textSource: 'unavailable',
      fromOtherSession: true,
    });
  }

  private logBlock(promptBlock: PromptBlockDetails, isForeign: boolean): void {
    // The prompt text stays out of the log: a policy refused it for a reason.
    const reasonFirstLine = promptBlock.reason.split('\n', 1)[0].slice(0, 160);
    this.host.log(
      `Prompt blocked by a UserPromptSubmit hook: reason="${reasonFirstLine}" `
      + `approvalUrl=${promptBlock.approvalUrl ? 'yes' : 'no'} promptEchoed=${promptBlock.promptText !== undefined}`
      + `${isForeign ? ' (from a session that is no longer in this tab)' : ''}`,
    );
  }
}
