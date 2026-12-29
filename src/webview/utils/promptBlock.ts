/**
 * Chat-side helpers for prompts that a `UserPromptSubmit` hook refused (for
 * example an organization security policy). Such a prompt is shown in the chat
 * with a "blocked" flag, but it was never sent to the model and is not part of
 * the transcript the CLI resumes.
 *
 * Pure functions (no DOM, no store) so they can be unit-tested.
 */

import type { BlockedPromptSuspect, PromptBlockedMessage, PromptBlockInfo } from '../../extension/types/webview-messages';

/** The part of a chat message these helpers look at. */
export interface BlockableChatMessage {
  role: 'user' | 'assistant';
  content: Array<{ type?: string; text?: string }>;
  blocked?: unknown;
}

/**
 * A refused prompt that the CLI submitted on its own (a background agent's
 * report, another session's message). The user did not type it, so it is not a
 * prompt to go back to, and it does not start a new turn.
 */
export function isAutomaticBlockedPrompt(message: { blocked?: unknown }): boolean {
  const blockInfo = message.blocked;
  return typeof blockInfo === 'object' && blockInfo !== null && (blockInfo as { automatic?: unknown }).automatic === true;
}

/**
 * A refused prompt that is not part of the conversation around its bubble: an
 * automatic one, or one of a session this tab no longer shows.
 */
export function isStandaloneBlockedPrompt(message: { blocked?: unknown }): boolean {
  return isAutomaticBlockedPrompt(message)
    || (message.blocked as { fromOtherSession?: unknown } | null | undefined)?.fromOtherSession === true;
}

/**
 * A bubble added for a refused prompt when the CLI did not say who submitted it.
 * A bubble that was in the chat already keeps its heading: the user typed it.
 */
export function isUnknownOriginBlockedPrompt(message: { id: string; blocked?: unknown }): boolean {
  return (message.blocked as { originKind?: unknown } | null | undefined)?.originKind === 'unknown'
    && /^(?:user|history)-blocked-/.test(message.id);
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
 * A standalone prompt (see `isStandaloneBlockedPrompt`) has no bubble here, so it matches none:
 * flagging the nearest prompt would blame something the user wrote.
 *
 * Returns -1 when the refused prompt has no bubble; the caller then adds one.
 */
export function findBlockedPromptTargetIndex(
  messages: readonly BlockableChatMessage[],
  promptText: string | undefined,
  isStandalone = false,
): number {
  if (isStandalone) {
    return -1;
  }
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

/** Hebrew name of what an automatic prompt was; undefined when unknown. */
export function blockedPromptOriginLabel(originKind: PromptBlockInfo['originKind']): string | undefined {
  switch (originKind) {
    case 'task-notification':
      return 'דוח של סוכן רקע';
    case 'agent-message':
      return 'הודעה מסשן אחר';
    default:
      return undefined;
  }
}

/** Refused text beyond about this size starts collapsed. */
const COLLAPSED_LINE_COUNT = 8;
const COLLAPSED_CHAR_COUNT = 700;

export function isLongBlockedText(text: string): boolean {
  return text.length > COLLAPSED_CHAR_COUNT || text.split('\n', COLLAPSED_LINE_COUNT + 1).length > COLLAPSED_LINE_COUNT;
}

/** The suspects that carry what the list needs; anything malformed is skipped. */
export function usableSuspects(suspects: unknown): BlockedPromptSuspect[] {
  if (!Array.isArray(suspects)) {
    return [];
  }
  return (suspects as Array<Partial<BlockedPromptSuspect> | null | undefined>).filter(
    (suspect): suspect is BlockedPromptSuspect =>
      typeof suspect?.match === 'string'
      && typeof suspect.label === 'string'
      && Number.isInteger(suspect.start)
      && Number.isInteger(suspect.end),
  );
}

/**
 * Cut the displayed text at the suspected fragments. The offsets refer to the
 * text the CLI refused; a bubble can show a slightly different one (trimmed, or
 * with images), and then nothing is marked rather than the wrong words.
 */
export function splitBySuspects(
  text: string,
  blockInfo: Pick<PromptBlockInfo, 'suspects' | 'textLength'>,
): Array<{ text: string; isSuspect: boolean }> {
  if (blockInfo.textLength !== text.length) {
    return [{ text, isSuspect: false }];
  }
  const segments: Array<{ text: string; isSuspect: boolean }> = [];
  let position = 0;
  const ordered = [...usableSuspects(blockInfo.suspects)].sort((first, second) => first.start - second.start);
  for (const { start, end } of ordered) {
    if (start < position || end <= start || end > text.length) {
      continue;
    }
    if (start > position) {
      segments.push({ text: text.slice(position, start), isSuspect: false });
    }
    segments.push({ text: text.slice(start, end), isSuspect: true });
    position = end;
  }
  if (position < text.length) {
    segments.push({ text: text.slice(position), isSuspect: false });
  }
  return segments;
}

/** What the developer console may show of a `promptBlocked` message: facts and counts, no text and no path. */
export function describePromptBlockedForLog(message: PromptBlockedMessage): Record<string, unknown> {
  return {
    type: message.type,
    automatic: message.automatic,
    originKind: message.originKind,
    fromOtherSession: message.fromOtherSession,
    textSource: message.textSource,
    textLength: message.textLength,
    suspectCount: Array.isArray(message.suspects) ? message.suspects.length : undefined,
    hasFile: !!message.filePath,
  };
}

export function fileNameFromPath(filePath: string): string {
  return filePath.split(/[\\/]/).pop() || filePath;
}

/** Only web links may be opened from a hook-supplied reason. */
export function isOpenableApprovalUrl(approvalUrl: string | undefined): approvalUrl is string {
  return !!approvalUrl && /^https?:\/\//i.test(approvalUrl);
}
