import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import {
  classifyBlockedPromptOrigin,
  classifyBlockedPromptResult,
  extractApprovalUrl,
  parsePromptBlockedResultEvent,
  parsePromptBlockedStreamEvent,
  parsePromptBlockedTranscriptEntry,
  readPromptBlockNoticeIdentity,
} from '../../src/extension/process/promptBlock';

// Fixtures are real CLI output (Claude Code 2.1.348) captured with a local test
// hook that blocks every prompt: once through a JSON `decision: "block"` reply
// and once through exit code 2.
const FIXTURES_DIR = path.join(__dirname, '..', 'fixtures', 'prompt-block');
const REFUSED_PROMPT = 'hello repro, please answer with one word';

function readJsonLines(fileName: string): Array<Record<string, unknown>> {
  return fs
    .readFileSync(path.join(FIXTURES_DIR, fileName), 'utf-8')
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

// The reason an organization policy hook typically returns: several lines and an appeal link.
const POLICY_REASON = [
  'This Prompt was blocked by the "Example Policy - Do not change !" policy.',
  'Blocked: Blocked by Example Scanner',
  'If you believe this action is essential for your work, request approval here: https://policy.example.test/p/requestApproval?id=abc123&t=prompt',
].join('\n');
const POLICY_APPROVAL_URL = 'https://policy.example.test/p/requestApproval?id=abc123&t=prompt';

test('stream notice of a JSON-decision block yields reason and refused prompt', () => {
  const [noticeEvent] = readJsonLines('stream-json-decision.jsonl');
  const details = parsePromptBlockedStreamEvent(noticeEvent);

  assert.deepEqual(details, {
    reason: 'REPRO-B: blocked by local test hook (json decision)',
    promptText: REFUSED_PROMPT,
  });
});

test('stream notice of an exit-code-2 block prefers the structured reason over the echoed command', () => {
  const [noticeEvent] = readJsonLines('stream-exit2.jsonl');
  const details = parsePromptBlockedStreamEvent(noticeEvent);

  assert.ok(details);
  assert.equal(details.reason, 'REPRO-A: blocked by local test hook (exit code 2)');
  assert.equal(details.promptText, REFUSED_PROMPT);
});

test('the result that closes a blocked prompt is recognised and carries the same notice', () => {
  for (const fixtureName of ['stream-json-decision.jsonl', 'stream-exit2.jsonl']) {
    const [, resultEvent] = readJsonLines(fixtureName);
    const details = parsePromptBlockedResultEvent(resultEvent);

    assert.ok(details, `expected ${fixtureName} result to be a blocked prompt`);
    assert.equal(details.promptText, REFUSED_PROMPT);
    assert.match(details.reason, /blocked by local test hook/);
  }
});

test('a blocked result is recognised from its text alone when prompt_ending is missing', () => {
  const [, resultEvent] = readJsonLines('stream-json-decision.jsonl');
  const olderCliResult = { ...resultEvent };
  delete olderCliResult.prompt_ending;

  assert.ok(parsePromptBlockedResultEvent(olderCliResult));
});

test('transcript entries of both block styles yield reason and refused prompt', () => {
  const [jsonDecisionEntry] = readJsonLines('transcript-json-decision.jsonl');
  assert.deepEqual(parsePromptBlockedTranscriptEntry(jsonDecisionEntry), {
    reason: 'REPRO-B: blocked by local test hook (json decision)',
    promptText: REFUSED_PROMPT,
  });

  const [exitCodeEntry] = readJsonLines('transcript-exit2.jsonl');
  const exitCodeDetails = parsePromptBlockedTranscriptEntry(exitCodeEntry);
  assert.ok(exitCodeDetails);
  assert.equal(exitCodeDetails.reason, 'REPRO-A: blocked by local test hook (exit code 2)');
  assert.equal(exitCodeDetails.promptText, REFUSED_PROMPT);
});

test('a multi-line policy reason keeps its text and exposes the appeal link', () => {
  const refusedPrompt = 'please check this file\nC:\\temp\\mail.msg';
  const entry = {
    type: 'system',
    subtype: 'informational',
    level: 'warning',
    preventContinuation: true,
    content: `UserPromptSubmit operation blocked by hook:\n${POLICY_REASON}\n\nOriginal prompt: ${refusedPrompt}`,
    promptSubmitEnding: { ending: { kind: 'blocked_by_hook', reason: POLICY_REASON }, promptKept: false },
  };

  assert.deepEqual(parsePromptBlockedTranscriptEntry(entry), {
    reason: POLICY_REASON,
    approvalUrl: POLICY_APPROVAL_URL,
    promptText: refusedPrompt,
  });
});

test('a refused prompt that itself contains the "Original prompt: " marker is kept whole', () => {
  const refusedPrompt = 'explain this log line\nOriginal prompt: something else';
  const event = {
    type: 'system',
    subtype: 'informational',
    content: `UserPromptSubmit operation blocked by hook:\n${POLICY_REASON}\n\nOriginal prompt: ${refusedPrompt}`,
    prompt_submit_outcome: { kind: 'blocked_by_hook', prompt_kept: false, reason: POLICY_REASON },
  };

  assert.equal(parsePromptBlockedStreamEvent(event)?.promptText, refusedPrompt);
});

test('a block is still reported when only the structured outcome is present', () => {
  const event = {
    type: 'system',
    subtype: 'informational',
    prompt_submit_outcome: { kind: 'blocked_by_hook', reason: 'Denied by policy' },
  };

  assert.deepEqual(parsePromptBlockedStreamEvent(event), { reason: 'Denied by policy' });
});

test('a block is still reported from the notice text when no structured outcome is present', () => {
  const entry = {
    type: 'system',
    subtype: 'informational',
    content: 'UserPromptSubmit operation blocked by hook:\nDenied by policy\n\nOriginal prompt: hi',
  };

  assert.deepEqual(parsePromptBlockedTranscriptEntry(entry), { reason: 'Denied by policy', promptText: 'hi' });
});

test('a hook that gives no reason still produces a block with an empty reason', () => {
  const event = {
    type: 'system',
    subtype: 'informational',
    content: 'UserPromptSubmit operation blocked by hook:\n\n\nOriginal prompt: hi',
    prompt_submit_outcome: { kind: 'blocked_by_hook', prompt_kept: false },
  };

  assert.deepEqual(parsePromptBlockedStreamEvent(event), { reason: '', promptText: 'hi' });
});

test('ordinary events are not mistaken for a blocked prompt', () => {
  const ordinaryStreamEvents: unknown[] = [
    { type: 'system', subtype: 'init', session_id: 's1' },
    { type: 'system', subtype: 'hook_response', hook_event: 'UserPromptSubmit', outcome: 'success' },
    { type: 'system', subtype: 'informational', content: 'Some other notice', level: 'info' },
    { type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'auto' } },
    { type: 'assistant', message: { content: [{ type: 'text', text: 'UserPromptSubmit operation blocked by hook:' }] } },
    null,
    'UserPromptSubmit operation blocked by hook:',
    [],
  ];
  for (const event of ordinaryStreamEvents) {
    assert.equal(parsePromptBlockedStreamEvent(event), null);
    assert.equal(parsePromptBlockedTranscriptEntry(event), null);
  }

  const ordinaryResults: unknown[] = [
    { type: 'result', subtype: 'success', num_turns: 3, result: 'All done.' },
    // A real answer may quote the notice; only an empty turn makes it a block.
    { type: 'result', subtype: 'success', num_turns: 1, result: 'UserPromptSubmit operation blocked by hook:\nis what you saw' },
    { type: 'result', subtype: 'success', num_turns: 0, result: '' },
    { type: 'result', subtype: 'error_during_execution', num_turns: 0 },
    { type: 'system', subtype: 'informational', content: 'UserPromptSubmit operation blocked by hook:\nx' },
  ];
  for (const event of ordinaryResults) {
    assert.equal(parsePromptBlockedResultEvent(event), null);
  }
});

test('extractApprovalUrl takes the first web link and drops trailing punctuation', () => {
  assert.equal(extractApprovalUrl('Ask here: https://policy.example.test/a?b=1.'), 'https://policy.example.test/a?b=1');
  assert.equal(extractApprovalUrl('See (http://intranet.test/appeal), thanks'), 'http://intranet.test/appeal');
  assert.equal(extractApprovalUrl('first https://one.test/x then https://two.test/y'), 'https://one.test/x');
  assert.equal(extractApprovalUrl('No link here'), undefined);
  assert.equal(extractApprovalUrl('Not a web link: file:///C:/secret.txt or javascript:alert(1)'), undefined);
});

test('the CLI-reported prompt position wins over the marker, and keeps the prompt out of the reason', () => {
  const beforePrompt = 'UserPromptSubmit operation blocked by hook:\nDenied\nOriginal prompt: decoy\n\nOriginal prompt: ';
  const entry = {
    type: 'system',
    subtype: 'informational',
    content: `${beforePrompt}real prompt`,
    promptHookNotice: { kind: 'blocked', event: 'UserPromptSubmit', promptAt: beforePrompt.length },
  };
  const details = parsePromptBlockedTranscriptEntry(entry);
  assert.equal(details?.promptText, 'real prompt');
  assert.equal(details?.reason.includes('real prompt'), false);
});

test('origin comes from the level the CLI reports; the envelope only names the kind of an automatic prompt', () => {
  const typed = { automatic: false, originKind: 'typed' };
  for (const text of ['hello', '<task-notification>x', '<agent-message from="a">x', undefined]) {
    assert.deepEqual(classifyBlockedPromptOrigin({ level: 'warning', promptEchoed: true, text }), typed);
    assert.deepEqual(classifyBlockedPromptOrigin({ level: 'warning', promptEchoed: false, text }), typed);
    assert.deepEqual(classifyBlockedPromptOrigin({ promptEchoed: true, text }), typed, 'older CLI without a level');
    assert.deepEqual(classifyBlockedPromptOrigin({ promptEchoed: false, text }), { automatic: false, originKind: 'unknown' });
  }
  const kindAtNotice = (text?: string) => classifyBlockedPromptOrigin({ level: 'notice', promptEchoed: false, text });
  assert.deepEqual(kindAtNotice('<task-notification>x'), { automatic: true, originKind: 'task-notification' });
  assert.deepEqual(kindAtNotice('<agent-message from="a">x'), { automatic: true, originKind: 'agent-message' });
  assert.deepEqual(kindAtNotice('wake-up'), { automatic: true, originKind: 'other-automatic' });
  assert.deepEqual(kindAtNotice(), { automatic: true, originKind: 'other-automatic' });
});

// Captured from CLI 2.1.355 (paths and ids replaced): a typed prompt that starts with a machine envelope.
test('real stream event and session record: same uuid, level and prompt, snake_case and camelCase', () => {
  const [streamEvent] = readJsonLines('stream-typed-envelope.jsonl');
  const record = readJsonLines('transcript-typed-envelope.jsonl').find((entry) => entry.type === 'system');
  const expected = {
    reason: 'Probe policy refused this prompt (synthetic test)',
    promptText: '<task-notification> synthetic probe prompt typed by the user',
  };
  assert.deepEqual(parsePromptBlockedStreamEvent(streamEvent), expected);
  assert.deepEqual(parsePromptBlockedTranscriptEntry(record), expected);
  const identity = readPromptBlockNoticeIdentity(streamEvent);
  assert.deepEqual(identity, readPromptBlockNoticeIdentity(record));
  assert.equal(identity.level, 'warning');
  assert.ok(identity.uuid && identity.sessionId);
});

test('the stream event\'s prompt_at is used, not only the marker', () => {
  const beforePrompt = 'UserPromptSubmit operation blocked by hook:\nDenied\nOriginal prompt: decoy\n\nOriginal prompt: ';
  const details = parsePromptBlockedStreamEvent({
    type: 'system',
    subtype: 'informational',
    content: `${beforePrompt}real prompt`,
    prompt_hook_notice: { kind: 'blocked', event: 'UserPromptSubmit', prompt_at: beforePrompt.length },
  });
  assert.equal(details?.promptText, 'real prompt');
});

test('a result with turns is a real turn, also right after a mid-turn block', () => {
  const [, closingResult] = readJsonLines('stream-json-decision.jsonl');
  const realResult = { type: 'result', subtype: 'success', num_turns: 4, result: 'done' };

  assert.equal(classifyBlockedPromptResult(realResult, true).action, 'not-blocked');
  assert.equal(classifyBlockedPromptResult(realResult, false).action, 'not-blocked');
  assert.equal(classifyBlockedPromptResult(closingResult, true).action, 'close');
  const missedNotice = classifyBlockedPromptResult(closingResult, false);
  assert.equal(missedNotice.action, 'announce-and-close');
  assert.equal(missedNotice.promptBlock?.promptText, REFUSED_PROMPT);
  // An older CLI may leave num_turns out; the open notice still decides.
  assert.equal(classifyBlockedPromptResult({ type: 'result', subtype: 'success', result: '' }, true).action, 'close');
});
