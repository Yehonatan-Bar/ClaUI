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

/**
 * Event payload as it may be stored in the event log: the refused text of a
 * `promptBlocked` event is dropped, and blocked messages inside any `messages`
 * list (history load, fork) keep their flag but lose their text. Returns the
 * same object when there is nothing to withhold.
 */
export function withholdBlockedPromptText(
  type: string,
  data: Record<string, unknown>,
): Record<string, unknown> {
  let sanitizedData = data;

  if (type === 'promptBlocked' && 'promptText' in sanitizedData) {
    const { promptText: _withheldPromptText, ...dataWithoutPromptText } = sanitizedData;
    sanitizedData = dataWithoutPromptText;
  }

  const messages = sanitizedData.messages;
  if (Array.isArray(messages) && messages.some(isBlockedChatMessage)) {
    sanitizedData = {
      ...sanitizedData,
      messages: messages.map((message) =>
        isBlockedChatMessage(message)
          ? { ...(message as Record<string, unknown>), content: blockedPromptContent() }
          : message,
      ),
    };
  }

  return sanitizedData;
}
