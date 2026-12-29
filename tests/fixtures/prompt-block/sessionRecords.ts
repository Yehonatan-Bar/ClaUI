/**
 * Builders for synthetic session-file records around a prompt that a hook
 * refused. The shapes follow Claude Code CLI 2.1.355; every text is invented.
 */

export const SESSION_ID = '11111111-2222-4333-8444-555555555555';
export const POLICY_REASON =
  'This Prompt was blocked by the "Example Policy" policy.\nRequest approval here: https://policy.example.test/requestApproval?id=abc123';

const BASE_TIME_MS = Date.parse('2026-11-02T09:00:00.000Z');

/** ISO time `seconds` after the start of the synthetic session. */
export const at = (seconds: number): string => new Date(BASE_TIME_MS + seconds * 1000).toISOString();

export const taskReport = (body: string): string =>
  `<task-notification>\n<task-id>task-1</task-id>\n<result>${body}</result>\n</task-notification>`;

type SessionRecord = Record<string, unknown>;

export const enqueue = (content: string, seconds: number, sessionId = SESSION_ID): SessionRecord => ({
  type: 'queue-operation', operation: 'enqueue', timestamp: at(seconds), sessionId, content,
});

export const dequeue = (seconds: number, sessionId = SESSION_ID): SessionRecord => ({
  type: 'queue-operation', operation: 'dequeue', timestamp: at(seconds), sessionId,
});

export const droppedByHook = (seconds: number): SessionRecord => ({
  type: 'queue-operation', operation: 'remove', reason: 'dropped_by_hook', timestamp: at(seconds), sessionId: SESSION_ID,
});

export const absorbedMidTurn = (content: string, seconds: number): SessionRecord => ({
  type: 'queue-operation', operation: 'remove', reason: 'absorbed_mid_turn', timestamp: at(seconds), sessionId: SESSION_ID, content,
});

export const queuedCommand = (prompt: string, seconds: number): SessionRecord => ({
  type: 'attachment', timestamp: at(seconds), attachment: { type: 'queued_command', prompt },
});

export const userRecord = (text: string, seconds: number): SessionRecord => ({
  type: 'user', timestamp: at(seconds), message: { role: 'user', content: text },
});

export const toolResult = (seconds: number): SessionRecord => ({
  type: 'user', timestamp: at(seconds),
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tool-1', content: 'done' }] },
});

export const assistantRecord = (text: string, seconds: number): SessionRecord => ({
  type: 'assistant', timestamp: at(seconds),
  message: { id: `msg-${seconds}`, role: 'assistant', model: 'claude-test', content: [{ type: 'text', text }] },
});

/** The notice of a prompt the CLI submitted on its own: the prompt is not echoed. */
export const automaticNotice = (seconds: number, uuid = `notice-${seconds}`): SessionRecord => ({
  type: 'system', subtype: 'informational', level: 'notice', uuid, timestamp: at(seconds), sessionId: SESSION_ID,
  content: `UserPromptSubmit operation blocked by hook:\n${POLICY_REASON}`,
  promptSubmitEnding: { ending: { kind: 'blocked_by_hook', reason: POLICY_REASON }, promptKept: false },
  promptHookNotice: { kind: 'blocked', event: 'UserPromptSubmit', reasonAt: 44, contentLength: 44 + POLICY_REASON.length },
});

/** The notice of a prompt the user typed: the prompt is echoed after a marker. */
export const typedNotice = (prompt: string, seconds: number, withPosition = true): SessionRecord => {
  const beforePrompt = `UserPromptSubmit operation blocked by hook:\n${POLICY_REASON}\n\nOriginal prompt: `;
  return {
    type: 'system', subtype: 'informational', level: 'warning', uuid: `notice-${seconds}`, timestamp: at(seconds), sessionId: SESSION_ID,
    content: beforePrompt + prompt,
    promptSubmitEnding: { ending: { kind: 'blocked_by_hook', reason: POLICY_REASON }, promptKept: false },
    ...(withPosition
      ? { promptHookNotice: { kind: 'blocked', event: 'UserPromptSubmit', reasonAt: 44, promptAt: beforePrompt.length, contentLength: beforePrompt.length + prompt.length } }
      : {}),
  };
};
