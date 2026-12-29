/**
 * Detection of user prompts that a `UserPromptSubmit` hook refused before they
 * reached the model (for example an organization security policy).
 *
 * The CLI reports a blocked prompt in three places, all carrying the same text:
 *  - stdout (stream-json): a `system` / `informational` event with
 *    `prompt_submit_outcome.kind === 'blocked_by_hook'`
 *  - stdout (stream-json): the closing `result` event (`num_turns: 0`,
 *    `prompt_ending.kind === 'blocked_by_hook'`)
 *  - the session transcript (JSONL): a `system` / `informational` entry with
 *    `promptSubmitEnding.ending.kind === 'blocked_by_hook'`
 *
 * The refused prompt is NOT written as a `user` transcript entry. A prompt the
 * user typed is echoed inside the notice itself, after an "Original prompt: "
 * marker. A prompt the CLI submitted on its own (a background agent's report,
 * another session's message, a timer) is not echoed; its text is recovered from
 * the session file by `blocked-prompt/blockedPromptRecovery.ts`.
 *
 * Pure module (no vscode / fs imports) so it can be unit-tested.
 */

/** What is known about one blocked prompt. */
export interface PromptBlockDetails {
  /** Reason text supplied by the hook (policy name, what was blocked, how to appeal). Empty when the hook gave none. */
  reason: string;
  /** First http(s) link in the reason: the page for appealing the block, when the hook offers one. */
  approvalUrl?: string;
  /** The prompt text the hook refused, when the CLI echoed it back. */
  promptText?: string;
}

const BLOCKED_BY_HOOK_KIND = 'blocked_by_hook';
const BLOCK_NOTICE_HEADER = 'UserPromptSubmit operation blocked by hook:';
const ORIGINAL_PROMPT_MARKER = 'Original prompt: ';

/** Characters that commonly follow a URL in prose but are not part of it. */
const TRAILING_URL_PUNCTUATION = /[.,;:!?]+$/;

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function startsWithBlockNoticeHeader(text: string | undefined): boolean {
  return !!text && text.trimStart().startsWith(BLOCK_NOTICE_HEADER);
}

/** First http(s) URL in the hook's reason text, without trailing sentence punctuation. */
export function extractApprovalUrl(reason: string): string | undefined {
  const urlMatch = /https?:\/\/[^\s<>"'`)\]]+/i.exec(reason);
  if (!urlMatch) {
    return undefined;
  }
  const url = urlMatch[0].replace(TRAILING_URL_PUNCTUATION, '');
  return url.length > 'https://'.length ? url : undefined;
}

/**
 * Split the CLI's block notice into the hook's reason and the refused prompt.
 *
 * Notice layout (the reason may span several lines):
 *   UserPromptSubmit operation blocked by hook:\n<reason>\n\nOriginal prompt: <prompt>
 * A hook that blocks with exit code 2 gets its command echoed before the
 * reason ("[<command>]: <reason>"), so the structured reason is preferred
 * whenever the CLI provides one.
 */
function buildDetails(
  fullNoticeText: string | undefined,
  structuredReason: string | undefined,
  echoedPromptIndex?: number,
): PromptBlockDetails {
  // The CLI may say exactly where the echoed prompt starts; that beats looking
  // for the marker, and keeps the prompt out of a reason read from the notice.
  const hasEchoIndex =
    fullNoticeText !== undefined && echoedPromptIndex !== undefined && echoedPromptIndex <= fullNoticeText.length;
  const noticeText = hasEchoIndex ? fullNoticeText.slice(0, echoedPromptIndex) : fullNoticeText;
  let reasonFromNotice = '';
  let promptText: string | undefined;

  if (noticeText && startsWithBlockNoticeHeader(noticeText)) {
    const trimmedNotice = noticeText.trimStart();
    const noticeBody = trimmedNotice.slice(BLOCK_NOTICE_HEADER.length);

    // The reason is free text and could itself contain the marker, so start
    // looking for the marker only after the reason when its position is known.
    let markerSearchStart = 0;
    if (structuredReason) {
      const structuredReasonIndex = noticeBody.indexOf(structuredReason);
      if (structuredReasonIndex >= 0) {
        markerSearchStart = structuredReasonIndex + structuredReason.length;
      }
    }

    const markerWithLineBreak = `\n${ORIGINAL_PROMPT_MARKER}`;
    const markerIndex = noticeBody.indexOf(markerWithLineBreak, markerSearchStart);
    if (markerIndex >= 0) {
      reasonFromNotice = noticeBody.slice(0, markerIndex).trim();
      promptText = noticeBody.slice(markerIndex + markerWithLineBreak.length);
    } else {
      reasonFromNotice = noticeBody.trim();
    }
  }

  if (hasEchoIndex) {
    promptText = fullNoticeText.slice(echoedPromptIndex);
  }

  const reason = (structuredReason ?? '').trim() || reasonFromNotice;
  const details: PromptBlockDetails = { reason };
  const approvalUrl = extractApprovalUrl(reason);
  if (approvalUrl) {
    details.approvalUrl = approvalUrl;
  }
  if (promptText !== undefined) {
    details.promptText = promptText;
  }
  return details;
}

/**
 * Live stdout event: `{"type":"system","subtype":"informational",...}` that
 * announces a blocked prompt. Returns null for every other event.
 */
export function parsePromptBlockedStreamEvent(event: unknown): PromptBlockDetails | null {
  const record = asRecord(event);
  if (!record || record.type !== 'system') {
    return null;
  }
  const outcome = asRecord(record.prompt_submit_outcome);
  const noticeText = asString(record.content);
  const isBlocked = outcome?.kind === BLOCKED_BY_HOOK_KIND || startsWithBlockNoticeHeader(noticeText);
  if (!isBlocked) {
    return null;
  }
  return buildDetails(noticeText, asString(outcome?.reason), readEchoedPromptIndex(record));
}

/**
 * Live stdout event: the `result` that closes a blocked prompt. It carries no
 * model turn (`num_turns: 0`) and repeats the notice in `result`. Returns null
 * for the result of a real turn.
 */
export function parsePromptBlockedResultEvent(event: unknown): PromptBlockDetails | null {
  const record = asRecord(event);
  if (!record || record.type !== 'result') {
    return null;
  }
  const promptEnding = asRecord(record.prompt_ending);
  const noticeText = asString(record.result);
  const isBlocked =
    promptEnding?.kind === BLOCKED_BY_HOOK_KIND
    || (record.num_turns === 0 && startsWithBlockNoticeHeader(noticeText));
  if (!isBlocked) {
    return null;
  }
  return buildDetails(noticeText, undefined);
}

/**
 * Session transcript (JSONL) entry that records a blocked prompt. Returns null
 * for every other entry.
 */
export function parsePromptBlockedTranscriptEntry(entry: unknown): PromptBlockDetails | null {
  const record = asRecord(entry);
  if (!record || record.type !== 'system') {
    return null;
  }
  const submitEnding = asRecord(asRecord(record.promptSubmitEnding)?.ending);
  const noticeText = asString(record.content);
  const isBlocked = submitEnding?.kind === BLOCKED_BY_HOOK_KIND || startsWithBlockNoticeHeader(noticeText);
  if (!isBlocked) {
    return null;
  }
  return buildDetails(noticeText, asString(submitEnding?.reason), readEchoedPromptIndex(record));
}

/**
 * Position of the echoed prompt inside the notice text, when the CLI reports
 * one: `prompt_hook_notice.prompt_at` on stdout, `promptHookNotice.promptAt` in
 * the session file.
 */
function readEchoedPromptIndex(record: Record<string, unknown>): number | undefined {
  const promptAt = asRecord(record.prompt_hook_notice)?.prompt_at ?? asRecord(record.promptHookNotice)?.promptAt;
  return typeof promptAt === 'number' && Number.isInteger(promptAt) && promptAt > 0 ? promptAt : undefined;
}

/** Fields of a block notice that identify it, the same on stdout and in the session file. */
export interface PromptBlockNoticeIdentity {
  uuid?: string;
  /** 'warning' for a prompt the user typed, 'notice' for one the CLI submitted on its own. */
  level?: string;
  sessionId?: string;
}

export function readPromptBlockNoticeIdentity(event: unknown): PromptBlockNoticeIdentity {
  const record = asRecord(event) ?? {};
  return {
    uuid: asString(record.uuid),
    level: asString(record.level),
    sessionId: asString(record.session_id) ?? asString(record.sessionId),
  };
}

/** Who submitted a refused prompt. */
export type BlockedPromptOriginKind = 'typed' | 'task-notification' | 'agent-message' | 'other-automatic' | 'unknown';

const AGENT_MESSAGE_TAG = /^\s*<agent-message[\s>]/;
const TASK_NOTIFICATION_TAG = /^\s*<task-notification[\s>]/;

/**
 * Tell a prompt the user typed from one the CLI submitted on its own. Only the
 * CLI's own word counts: level "notice" means automatic. The text never decides
 * it, because anyone can type a text that starts with a machine envelope; the
 * envelope only names the kind of a prompt already known to be automatic. A
 * notice without a level (older CLI) is handled like a typed prompt; when it
 * does not echo the prompt either, its origin is reported as unknown.
 */
export function classifyBlockedPromptOrigin(input: {
  level?: string;
  promptEchoed: boolean;
  text?: string;
}): { automatic: boolean; originKind: BlockedPromptOriginKind } {
  if (input.level !== 'notice') {
    return { automatic: false, originKind: input.level || input.promptEchoed ? 'typed' : 'unknown' };
  }
  const text = input.text ?? '';
  if (TASK_NOTIFICATION_TAG.test(text)) {
    return { automatic: true, originKind: 'task-notification' };
  }
  return { automatic: true, originKind: AGENT_MESSAGE_TAG.test(text) ? 'agent-message' : 'other-automatic' };
}

/** What a `result` event means for a blocked prompt. */
export type BlockedPromptResultAction =
  /** An ordinary turn's result: handle it normally. */
  | 'not-blocked'
  /** Closes a blocked prompt whose notice was already shown. */
  | 'close'
  /** Closes a blocked prompt whose notice event was missed: show it now. */
  | 'announce-and-close';

/**
 * A prompt can be refused in the middle of a running turn. That turn goes on,
 * and its own result (`num_turns` above 0) must be recorded as a real turn even
 * though a block notice was seen just before it.
 */
export function classifyBlockedPromptResult(
  event: unknown,
  awaitingClosingResult: boolean,
): { action: BlockedPromptResultAction; promptBlock: PromptBlockDetails | null } {
  const turnCount = asRecord(event)?.num_turns;
  if (typeof turnCount === 'number' && turnCount > 0) {
    return { action: 'not-blocked', promptBlock: null };
  }
  const promptBlock = parsePromptBlockedResultEvent(event);
  if (awaitingClosingResult) {
    return { action: 'close', promptBlock };
  }
  return { action: promptBlock ? 'announce-and-close' : 'not-blocked', promptBlock };
}
