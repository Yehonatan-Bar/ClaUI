import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import {
  describePromptBlockedForLog,
  fileNameFromPath,
  findBlockedPromptTargetIndex,
  isAutomaticBlockedPrompt,
  isStandaloneBlockedPrompt,
  isUnknownOriginBlockedPrompt,
  isLongBlockedText,
  splitBySuspects,
  usableSuspects,
  isOpenableApprovalUrl,
  reasonWithoutApprovalUrl,
  toTranscriptMessageIndex,
  type BlockableChatMessage,
} from '../../src/webview/utils/promptBlock';

const userMessage = (text: string, blocked = false): BlockableChatMessage => ({
  role: 'user',
  content: [{ type: 'text', text }],
  ...(blocked ? { blocked: { reason: 'policy' } } : {}),
});

const assistantMessage = (text: string): BlockableChatMessage => ({
  role: 'assistant',
  content: [{ type: 'text', text }],
});

test('the bubble of the refused prompt is found by its text', () => {
  const messages = [userMessage('first'), assistantMessage('answer'), userMessage('blocked one')];

  assert.equal(findBlockedPromptTargetIndex(messages, 'blocked one'), 2);
});

test('text comparison ignores surrounding whitespace and Windows line endings', () => {
  const messages = [userMessage('line one\r\nline two\n')];

  assert.equal(findBlockedPromptTargetIndex(messages, '  line one\nline two'), 0);
});

test('a queued prompt is found even when later bubbles were appended after it', () => {
  // "queued" was sent while the first turn was still running, then refused when
  // the CLI reached it: the assistant's answer already sits after its bubble.
  const messages = [userMessage('first'), userMessage('queued'), assistantMessage('answer to first')];

  assert.equal(findBlockedPromptTargetIndex(messages, 'queued'), 1);
});

test('an already flagged bubble is skipped so a resend flags the new one', () => {
  const messages = [userMessage('same text', true), userMessage('same text')];

  assert.equal(findBlockedPromptTargetIndex(messages, 'same text'), 1);
});

test('without a text match the last unanswered user prompt is used', () => {
  // The CLI can receive a different text than the bubble shows (translation, attachments).
  const messages = [userMessage('first'), assistantMessage('answer'), userMessage('shown text')];

  assert.equal(findBlockedPromptTargetIndex(messages, 'text the CLI received'), 2);
  assert.equal(findBlockedPromptTargetIndex(messages, undefined), 2);
});

test('no bubble is chosen when the refused prompt was never displayed', () => {
  const answeredConversation = [userMessage('first'), assistantMessage('answer')];
  assert.equal(findBlockedPromptTargetIndex(answeredConversation, 'never shown'), -1);

  const resendOfFlaggedPrompt = [userMessage('same text', true)];
  assert.equal(findBlockedPromptTargetIndex(resendOfFlaggedPrompt, 'same text'), -1);

  assert.equal(findBlockedPromptTargetIndex([], 'anything'), -1);
});

test('a text match outside the recent window is ignored', () => {
  const messages: BlockableChatMessage[] = [userMessage('old prompt')];
  for (let turn = 0; turn < 20; turn++) {
    messages.push(userMessage(`question ${turn}`), assistantMessage(`answer ${turn}`));
  }

  assert.equal(findBlockedPromptTargetIndex(messages, 'old prompt'), -1);
});

test('the fork index skips blocked prompts, which are missing from the transcript', () => {
  const messages = [
    userMessage('first'),          // transcript 0
    assistantMessage('answer'),    // transcript 1
    userMessage('refused', true),  // not in the transcript
    userMessage('second'),         // transcript 2
    assistantMessage('answer 2'),  // transcript 3
    userMessage('refused 2', true),
    userMessage('third'),          // transcript 4
  ];

  assert.equal(toTranscriptMessageIndex(messages, 0), 0);
  assert.equal(toTranscriptMessageIndex(messages, 1), 1);
  // Forking from a blocked prompt keeps everything the transcript has before it.
  assert.equal(toTranscriptMessageIndex(messages, 2), 2);
  assert.equal(toTranscriptMessageIndex(messages, 3), 2);
  assert.equal(toTranscriptMessageIndex(messages, 4), 3);
  assert.equal(toTranscriptMessageIndex(messages, 6), 4);
});

test('the fork index is unchanged when nothing was blocked', () => {
  const messages = [userMessage('first'), assistantMessage('answer'), userMessage('second')];

  assert.equal(toTranscriptMessageIndex(messages, 2), 2);
});

test('the displayed reason drops the appeal link, which becomes a button', () => {
  const approvalUrl = 'https://policy.example.test/requestApproval?id=abc123';
  const reason = `Blocked by "Example Policy".\nRequest approval here: ${approvalUrl}`;

  assert.equal(reasonWithoutApprovalUrl(reason, approvalUrl), 'Blocked by "Example Policy".\nRequest approval here:');
  assert.equal(reasonWithoutApprovalUrl('  Blocked.  ', undefined), 'Blocked.');
});

test('only web links may be opened from a hook-supplied reason', () => {
  assert.equal(isOpenableApprovalUrl('https://policy.example.test/a'), true);
  assert.equal(isOpenableApprovalUrl('HTTP://intranet.test/a'), true);
  assert.equal(isOpenableApprovalUrl('javascript:alert(1)'), false);
  assert.equal(isOpenableApprovalUrl('file:///C:/secret.txt'), false);
  assert.equal(isOpenableApprovalUrl('command:workbench.action.reloadWindow'), false);
  assert.equal(isOpenableApprovalUrl(undefined), false);
});

test('the console line of a blocked prompt holds facts and counts only', () => {
  const logged = describePromptBlockedForLog({
    type: 'promptBlocked', reason: 'SECRET reason', approvalUrl: 'https://SECRET.test', promptText: 'SECRET text', automatic: true,
    originKind: 'task-notification', textSource: 'session-file', textLength: 11, filePath: 'C:\\SECRET.txt',
    suspects: [{ kind: 'email', label: 'x', confidence: 'medium', start: 0, end: 6, before: 'SECRET', match: 'SECRET', after: 'SECRET' }],
  });
  assert.equal(JSON.stringify(logged).includes('SECRET'), false);
  assert.deepEqual(logged, {
    type: 'promptBlocked', automatic: true, originKind: 'task-notification', fromOtherSession: undefined, textSource: 'session-file', textLength: 11, suspectCount: 1, hasFile: true,
  });
});

test('standalone and unknown-origin bubbles', () => {
  assert.equal(isStandaloneBlockedPrompt({ blocked: { reason: 'r', automatic: true } }), true);
  assert.equal(isStandaloneBlockedPrompt({ blocked: { reason: 'r', fromOtherSession: true } }), true);
  assert.equal(isStandaloneBlockedPrompt({ blocked: { reason: 'r', automatic: false } }), false);
  assert.equal(isStandaloneBlockedPrompt({}), false);

  const blocked = { reason: 'r', originKind: 'unknown' };
  assert.equal(isUnknownOriginBlockedPrompt({ id: 'user-blocked-1-2', blocked }), true);
  assert.equal(isUnknownOriginBlockedPrompt({ id: 'history-blocked-3', blocked }), true);
  assert.equal(isUnknownOriginBlockedPrompt({ id: 'user-17', blocked }), false, 'a bubble the user typed keeps its heading');
  assert.equal(isUnknownOriginBlockedPrompt({ id: 'user-blocked-1-2', blocked: { reason: 'r', originKind: 'typed' } }), false);
});

test('an automatic prompt never flags an existing bubble', () => {
  const messages = [userMessage('answered'), assistantMessage('answer'), userMessage('still waiting')];

  assert.equal(findBlockedPromptTargetIndex(messages, 'still waiting', true), -1);
  assert.equal(findBlockedPromptTargetIndex(messages, undefined, true), -1);
  assert.equal(findBlockedPromptTargetIndex(messages, 'still waiting', false), 2);
});

test('automatic blocked bubbles are recognised, everything else is not', () => {
  assert.equal(isAutomaticBlockedPrompt({ blocked: { reason: 'r', automatic: true } }), true);
  for (const blocked of [undefined, null, true, {}, { automatic: false }, { automatic: 'yes' }]) {
    assert.equal(isAutomaticBlockedPrompt({ blocked }), false);
  }
});

const suspectAt = (start: number, end: number) => ({
  kind: 'email' as const, label: 'x', confidence: 'medium' as const, start, end, before: '', match: 'm', after: '',
});

test('the refused text is cut at the suspected fragments', () => {
  assert.deepEqual(splitBySuspects('0123456789', { textLength: 10, suspects: [suspectAt(8, 10), suspectAt(2, 4), suspectAt(3, 5), suspectAt(9, 99)] }), [
    { text: '01', isSuspect: false }, { text: '23', isSuspect: true }, { text: '4567', isSuspect: false }, { text: '89', isSuspect: true },
  ]);
  // The bubble shows a different text than the CLI refused: mark nothing.
  assert.deepEqual(splitBySuspects('0123', { textLength: 10, suspects: [suspectAt(1, 2)] }), [{ text: '0123', isSuspect: false }]);
  assert.deepEqual(splitBySuspects('ab', { textLength: 2 }), [{ text: 'ab', isSuspect: false }]);
});

test('malformed suspects are skipped', () => {
  assert.deepEqual(usableSuspects('nope'), []);
  assert.deepEqual(usableSuspects([null, {}, { match: 'm', label: 'l' }]), []);
  assert.equal(usableSuspects([suspectAt(0, 1)]).length, 1);
});

test('long text detection and file names', () => {
  assert.equal(isLongBlockedText('a\n'.repeat(7)), false);
  assert.equal(isLongBlockedText('a\n'.repeat(9)), true);
  assert.equal(isLongBlockedText('a'.repeat(1000)), true);
  assert.equal(fileNameFromPath('C:\\a\\b.txt'), 'b.txt');
  assert.equal(fileNameFromPath('/a/b.txt'), 'b.txt');
});
