/**
 * Chat-side helpers for prompts that a `UserPromptSubmit` hook refused (for
 * example an organization security policy). Such a prompt is shown in the chat
 * with a "blocked" flag, but it was never sent to the model and is not part of
 * the transcript the CLI resumes.
 *
 * Pure functions (no DOM, no store) so they can be unit-tested.
 */

/** The part of a chat message these helpers look at. */
export interface BlockableChatMessage {
  role: 'user' | 'assistant';
  content: Array<{ type?: string; text?: string }>;
  blocked?: unknown;
}

/** How far back to look for the bubble of a prompt the CLI just refused. */
const BLOCKED_PROMPT_SEARCH_WINDOW = 30;

function normalizePromptText(text: string): string {
  return text.replace(/\r\n/g, '\n').trim();
}

function messageText(message: BlockableChatMessage): string {
  const blocks = Array.isArray(message.content) ? message.content : [];
  return blocks
    .filter((block) => block.type === 'text')
    .map((block) => block.text || '')
    .join('');
}

/**
 * Find the chat bubble of the prompt the CLI just reported as blocked.
 *
 * 1. A recent, not-yet-flagged user message with the same text. A queued
 *    prompt can be refused after other bubbles were appended, so this does not
 *    require the bubble to be last.
 * 2. Otherwise the last message, when it is a user prompt still waiting for a
 *    reply (the displayed text can differ from what the CLI received).
 *
 * Returns -1 when the refused prompt has no bubble; the caller then adds one.
 */
export function findBlockedPromptTargetIndex(
  messages: readonly BlockableChatMessage[],
  promptText: string | undefined,
): number {
  const normalizedPromptText = promptText === undefined ? '' : normalizePromptText(promptText);

  if (normalizedPromptText) {
    const oldestIndexToCheck = Math.max(0, messages.length - BLOCKED_PROMPT_SEARCH_WINDOW);
    for (let index = messages.length - 1; index >= oldestIndexToCheck; index--) {
      const candidate = messages[index];
      if (candidate.role !== 'user' || candidate.blocked) {
        continue;
      }
      if (normalizePromptText(messageText(candidate)) === normalizedPromptText) {
        return index;
      }
    }
  }

  const lastIndex = messages.length - 1;
  const lastMessage = messages[lastIndex];
  if (lastMessage && lastMessage.role === 'user' && !lastMessage.blocked) {
    return lastIndex;
  }

  return -1;
}

/**
 * Convert a position in the chat list to the position the session transcript
 * uses. Blocked prompts are shown in the chat but are missing from the
 * transcript, so every one before the position shifts it down by one. Used
 * when forking, where the extension cuts the transcript at this index.
 */
export function toTranscriptMessageIndex(
  messages: readonly BlockableChatMessage[],
  chatMessageIndex: number,
): number {
  let blockedBefore = 0;
  const end = Math.min(chatMessageIndex, messages.length);
  for (let index = 0; index < end; index++) {
    if (messages[index].blocked) {
      blockedBefore++;
    }
  }
  return chatMessageIndex - blockedBefore;
}

/**
 * The hook's reason without the appeal link, which the bubble offers as a
 * button instead of a long raw URL.
 */
export function reasonWithoutApprovalUrl(reason: string, approvalUrl: string | undefined): string {
  if (!approvalUrl) {
    return reason.trim();
  }
  return reason.split(approvalUrl).join('').trim();
}

/** Only web links may be opened from a hook-supplied reason. */
export function isOpenableApprovalUrl(approvalUrl: string | undefined): approvalUrl is string {
  return !!approvalUrl && /^https?:\/\//i.test(approvalUrl);
}
