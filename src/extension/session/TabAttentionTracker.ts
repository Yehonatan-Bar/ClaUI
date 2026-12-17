import type { TabAttentionKind } from '../types/webview-messages';

/**
 * Per-tab "unread" state behind the dot shown next to a session's name (the
 * native tab icon in horizontal layout, the rail row in vertical layout).
 *
 * Fed with every extension -> chat UI message ("outbound") and every chat UI
 * -> extension action ("inbound") of every tab through the process-wide tab
 * tap. Pure: no vscode import; the host answers "can the user see this tab?"
 * and receives every change.
 *
 * Rules:
 *  - A finished turn (`turnComplete`) on a tab the user is not looking at
 *    becomes 'question' (red) when the session waits for the user's answer
 *    (an open AskUserQuestion / plan / permission approval, or a final reply
 *    that ends with a question mark), otherwise 'done' (blue).
 *  - An approval request (`planApprovalRequired`) on an unseen tab becomes
 *    'question' immediately, without waiting for the turn to end.
 *  - A prompt a hook refused (`promptBlocked`) on an unseen tab becomes
 *    'question' too: no turn follows, and the user has to act on it.
 *  - Viewing the tab (markSeen) or acting in it (sending, answering,
 *    stopping, clearing) removes the dot.
 *
 * `turnComplete` is the "finished work" signal on purpose: `processBusy:false`
 * also fires on model switches, MCP restarts and wake-ups, which are not work
 * the user needs to look at.
 */

export interface TabAttentionHost {
  /** True while the user can see the tab (its panel is visible). */
  isTabSeen(tabId: string): boolean;
  /** Called on every change of a tab's attention value. */
  onAttentionChanged(tabId: string, attention: TabAttentionKind | null): void;
}

interface TabAttentionRecord {
  attention: TabAttentionKind | null;
  /** A structured question/approval is open (cleared by an answer or a dismissal). */
  approvalPending: boolean;
  /** Last assistant text of the current turn (input to the question-mark check). */
  lastAssistantText: string;
}

/** Chat UI actions that mean the user is acting in the tab (so it has been seen),
 *  and that answer or abandon any open question. */
const USER_ACTION_TYPES = new Set([
  'planApprovalResponse',
  'sendMessage',
  'sendMessageWithImages',
  'cancelRequest',
  'stopSession',
  'clearSession',
  'startSession',
  'resumeSession',
  'forkSession',
]);

type AnyMessage = Record<string, unknown> & { type?: unknown };

/** Trailing characters ignored before looking for the final question mark:
 *  whitespace, Markdown emphasis/inline-code markers, closing brackets and quotes. */
const TRAILING_DECORATION = /[\s*_~`'"’”»)\]>]+$/u;
/** Latin/Hebrew '?', full-width '？', Arabic '؟'. */
const QUESTION_MARK = /[?？؟]$/u;

/** True when the reply ends by asking the user something ("...should I continue?"). */
export function textEndsWithQuestion(text: string): boolean {
  const trimmed = text.trimEnd();
  // A reply that ends inside/after a fenced code block ends with code, not a question.
  if (!trimmed || trimmed.endsWith('```')) {
    return false;
  }
  return QUESTION_MARK.test(trimmed.replace(TRAILING_DECORATION, ''));
}

/** Text of the last non-empty text block. Content may be a block array or,
 *  in some CLI variants, a plain string. */
function lastTextOf(content: unknown): string {
  if (typeof content === 'string') {
    return content.trim() ? content : '';
  }
  if (!Array.isArray(content)) {
    return '';
  }
  for (let i = content.length - 1; i >= 0; i--) {
    const block = content[i] as { type?: unknown; text?: unknown } | null;
    if (block?.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
      return block.text;
    }
  }
  return '';
}

export class TabAttentionTracker {
  private readonly records = new Map<string, TabAttentionRecord>();

  constructor(private readonly host: TabAttentionHost) {}

  /** Current attention of a tab (null = nothing unread). */
  get(tabId: string): TabAttentionKind | null {
    return this.records.get(tabId)?.attention ?? null;
  }

  /** The user is looking at the tab: drop its dot (an open question stays open). */
  markSeen(tabId: string): void {
    const rec = this.records.get(tabId);
    if (rec) {
      this.set(tabId, rec, null);
    }
  }

  /** Forget a closed tab. */
  remove(tabId: string): void {
    this.records.delete(tabId);
  }

  /** Extension -> chat UI message. */
  ingestOutbound(tabId: string, raw: unknown): void {
    const msg = (raw && typeof raw === 'object' ? raw : {}) as AnyMessage;
    switch (msg.type) {
      case 'assistantMessage': {
        const text = lastTextOf(msg.content);
        if (text) {
          this.record(tabId).lastAssistantText = text;
        }
        break;
      }
      case 'userMessage':
        // A new prompt starts a new turn; the previous reply no longer decides.
        this.record(tabId).lastAssistantText = '';
        break;
      case 'planApprovalRequired': {
        const rec = this.record(tabId);
        rec.approvalPending = true;
        if (!this.host.isTabSeen(tabId)) {
          this.set(tabId, rec, 'question');
        }
        break;
      }
      case 'planApprovalDismissed': {
        // The model moved on without an answer; the turn's end decides the dot.
        const rec = this.record(tabId);
        rec.approvalPending = false;
        if (rec.attention === 'question') {
          this.set(tabId, rec, null);
        }
        break;
      }
      case 'turnComplete': {
        const rec = this.record(tabId);
        const asksUser = rec.approvalPending || textEndsWithQuestion(rec.lastAssistantText);
        rec.lastAssistantText = '';
        this.set(tabId, rec, this.host.isTabSeen(tabId) ? null : asksUser ? 'question' : 'done');
        break;
      }
      case 'promptBlocked': {
        // A hook refused the prompt: nothing reached the model and no turn
        // will complete. The user has to act (rephrase it or ask for
        // approval), so an unseen tab turns red.
        const rec = this.record(tabId);
        rec.lastAssistantText = '';
        if (!this.host.isTabSeen(tabId)) {
          this.set(tabId, rec, 'question');
        }
        break;
      }
      case 'conversationReset': {
        const rec = this.record(tabId);
        rec.approvalPending = false;
        rec.lastAssistantText = '';
        this.set(tabId, rec, null);
        break;
      }
      case 'sessionEnded':
        // The CLI is gone, so nothing can answer the open approval any more.
        // An unseen dot stays until the user looks at the tab.
        if (this.records.has(tabId)) {
          this.record(tabId).approvalPending = false;
        }
        break;
      default:
        break;
    }
  }

  /** Chat UI -> extension action (the user, or a remote dispatch). */
  ingestInbound(tabId: string, raw: unknown): void {
    const msg = (raw && typeof raw === 'object' ? raw : {}) as AnyMessage;
    if (typeof msg.type !== 'string' || !USER_ACTION_TYPES.has(msg.type)) {
      return;
    }
    const rec = this.records.get(tabId);
    if (rec) {
      rec.approvalPending = false;
      this.set(tabId, rec, null);
    }
  }

  private record(tabId: string): TabAttentionRecord {
    let rec = this.records.get(tabId);
    if (!rec) {
      rec = { attention: null, approvalPending: false, lastAssistantText: '' };
      this.records.set(tabId, rec);
    }
    return rec;
  }

  private set(tabId: string, rec: TabAttentionRecord, attention: TabAttentionKind | null): void {
    if (rec.attention === attention) {
      return;
    }
    rec.attention = attention;
    this.host.onAttentionChanged(tabId, attention);
  }
}
