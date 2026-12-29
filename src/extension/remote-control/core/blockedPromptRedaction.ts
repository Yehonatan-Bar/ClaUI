import type { ContentBlockLike } from './contentFormat';

/**
 * Keeps the text of prompts that a `UserPromptSubmit` hook refused (for
 * example an organization security policy) away from Remote Control callers.
 *
 * The chat UI shows a blocked prompt back to the person who typed it. Remote
 * callers are usually other models, and the hook's decision was that this text
 * must not reach a model, so they get a placeholder and a `blocked` flag
 * instead of the text.
 *
 * Everything about a blocked prompt passes through an allow-list: a field added
 * to the chat messages later (the text, suspected fragments with the text
 * around them, the path of the saved copy) stays local unless it is listed here.
 *
 * Pure module (no vscode imports).
 */

/** Stands in for the text of a blocked prompt in transcripts and events. */
export const BLOCKED_PROMPT_PLACEHOLDER =
  '[Prompt blocked by a UserPromptSubmit hook: not sent to the model, text withheld]';

export function blockedPromptContent(): ContentBlockLike[] {
  return [{ type: 'text', text: BLOCKED_PROMPT_PLACEHOLDER }];
}

/** A serialized chat message that carries the `blocked` flag. */
export function isBlockedChatMessage(message: unknown): boolean {
  return (
    typeof message === 'object'
    && message !== null
    && (message as { role?: unknown }).role === 'user'
    && !!(message as { blocked?: unknown }).blocked
  );
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

/** What a remote caller may know about a blocked prompt: why, what kind, and counts. */
export function shareableBlockInfo(blockInfo: unknown): Record<string, unknown> {
  const source = asRecord(blockInfo);
  const shared: Record<string, unknown> = {};
  for (const key of ['reason', 'approvalUrl', 'originKind', 'textSource'] as const) {
    if (typeof source[key] === 'string') {
      shared[key] = source[key];
    }
  }
  for (const key of ['automatic', 'fromOtherSession'] as const) {
    if (typeof source[key] === 'boolean') {
      shared[key] = source[key];
    }
  }
  if (typeof source.textLength === 'number') {
    shared.textLength = source.textLength;
  }
  if (Array.isArray(source.suspects)) {
    shared.suspectCount = source.suspects.length;
  }
  if (typeof source.filePath === 'string') {
    shared.hasFile = true;
  }
  return shared;
}

/** A blocked chat message with only its place in the conversation and the shareable block info. */
function shareableBlockedMessage(message: unknown): Record<string, unknown> {
  const source = asRecord(message);
  const shared: Record<string, unknown> = { role: 'user', content: blockedPromptContent() };
  for (const key of ['id', 'timestamp', 'source'] as const) {
    if (typeof source[key] === 'string' || typeof source[key] === 'number') {
      shared[key] = source[key];
    }
  }
  shared.blocked = shareableBlockInfo(source.blocked);
  return shared;
}

/**
 * Event payload as it may be stored in the event log: a `promptBlocked` event
 * and the blocked messages inside any `messages` list (history load, fork) are
 * reduced to the allow-list, a fork of a blocked prompt loses the prompt text it
 * carries to the new tab, and the request to open a saved copy loses its path. Returns the same object when there is nothing to withhold.
 */
export function withholdBlockedPromptText(
  type: string,
  data: Record<string, unknown>,
): Record<string, unknown> {
  let sanitizedData = data;

  if (type === 'promptBlocked') {
    sanitizedData = shareableBlockInfo(data);
  } else if (type === 'openBlockedPromptFile') {
    return { hasRange: !!data.range };
  } else if ((type === 'forkFromMessage' || type === 'forkInit') && data.promptWasBlocked === true) {
    sanitizedData = { ...data, promptText: BLOCKED_PROMPT_PLACEHOLDER };
  }

  const messages = sanitizedData.messages;
  if (Array.isArray(messages) && messages.some(isBlockedChatMessage)) {
    sanitizedData = {
      ...sanitizedData,
      messages: messages.map((message) =>
        isBlockedChatMessage(message) ? shareableBlockedMessage(message) : message,
      ),
    };
  }

  return sanitizedData;
}

/** Shorter refused texts ("yes", a number) are only matched as a whole value, not inside other texts. */
const MIN_CONTAINED_TEXT_CHARS = 16;
/** Values that identify or classify; never prompt text. */
const STRUCTURAL_KEYS = new Set(['type', 'id', 'role', 'source', 'sessionId', 'tabId', 'messageId']);
/** What `truncateString()` leaves at the end of a long value. */
const TRUNCATION_MARKER = /\.\.\. \[truncated \d+ chars\]$/;

const normalizeText = (text: string): string => text.replace(/\s+/g, ' ').trim();

/**
 * Build a function that replaces every string in an already recorded event
 * payload that carries the refused text with the placeholder. It returns the
 * same object when there is nothing to replace, and never changes its input.
 */
export function createRefusedTextScrubber(refusedText: string): (data: unknown) => unknown {
  const refused = normalizeText(refusedText);
  const refusedStart = refused.slice(0, MIN_CONTAINED_TEXT_CHARS);

  const carriesRefusedText = (value: string): boolean => {
    if (refused.length < MIN_CONTAINED_TEXT_CHARS) {
      return refused !== '' && normalizeText(value) === refused;
    }
    const stored = normalizeText(value.replace(TRUNCATION_MARKER, ''));
    if (stored.includes(refused)) {
      return true;
    }
    // A long value was cut when it was recorded: it can end inside the refused text.
    if (!TRUNCATION_MARKER.test(value)) {
      return false;
    }
    for (let start = stored.indexOf(refusedStart); start >= 0; start = stored.indexOf(refusedStart, start + 1)) {
      if (refused.startsWith(stored.slice(start))) {
        return true;
      }
    }
    return false;
  };

  const scrub = (node: unknown): unknown => {
    if (typeof node === 'string') {
      return carriesRefusedText(node) ? BLOCKED_PROMPT_PLACEHOLDER : node;
    }
    if (Array.isArray(node)) {
      const items = node.map(scrub);
      return items.some((item, index) => item !== node[index]) ? items : node;
    }
    if (typeof node !== 'object' || node === null) {
      return node;
    }
    let copy: Record<string, unknown> | undefined;
    for (const [key, value] of Object.entries(node)) {
      const scrubbed = STRUCTURAL_KEYS.has(key) ? value : scrub(value);
      if (scrubbed !== value) {
        copy ??= { ...node };
        copy[key] = scrubbed;
      }
    }
    return copy ?? node;
  };
  return scrub;
}
