import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { BlockedPromptDetailsService } from '../../src/extension/blocked-prompt/blockedPromptDetails';
import { parsePromptBlockedStreamEvent, readPromptBlockNoticeIdentity } from '../../src/extension/process/promptBlock';
import { BLOCKED_PROMPT_PLACEHOLDER, createRefusedTextScrubber, withholdBlockedPromptText } from '../../src/extension/remote-control/core/blockedPromptRedaction';
import { BlockedPromptPublisher } from '../../src/extension/blocked-prompt/blockedPromptPublisher';
import { remoteControlTap } from '../../src/extension/remote-control/RemoteControlTap';
import { EventLog } from '../../src/extension/remote-control/core/EventLog';
import { TabStateTracker } from '../../src/extension/remote-control/core/TabStateTracker';
import { armTurnWaiter } from '../../src/extension/remote-control/core/TurnWaiter';
import { compactPayload } from '../../src/extension/remote-control/core/payloadCompactor';
import { formatBlocksAsText, extractText } from '../../src/extension/remote-control/core/contentFormat';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// EventLog
// ---------------------------------------------------------------------------

test('event log: seq, query, tail, live-only types not stored', () => {
  const log = new EventLog(5);
  const live: string[] = [];
  log.subscribe((e) => live.push(e.type));
  log.record({ tabId: 't1', direction: 'out', type: 'processBusy', data: { busy: true } });
  log.record({ tabId: 't1', direction: 'out', type: 'streamingText', data: { text: 'he' } });
  log.record({ tabId: 't2', direction: 'in', type: 'sendMessage', data: { text: 'x' } });
  assert.equal(log.lastSeq, 3);
  assert.deepEqual(live, ['processBusy', 'streamingText', 'sendMessage']);
  assert.deepEqual(log.query(0).map((e) => e.type), ['processBusy', 'sendMessage']);
  assert.deepEqual(log.query(0, { tabId: 't2' }).map((e) => e.seq), [3]);
  assert.deepEqual(log.query(0, { direction: 'out' }).map((e) => e.seq), [1]);
  for (let i = 0; i < 10; i++) log.record({ tabId: null, direction: 'system', type: 'x', data: i });
  assert.equal(log.query(0, {}, 100).length, 5, 'ring capacity');
  assert.deepEqual(log.tail({}, 2).map((e) => e.data), [8, 9]);
});

test('event log: long-poll resolves on the first matching stored event', async () => {
  const log = new EventLog();
  const since = log.lastSeq;
  const pending = log.waitForEvents(since, { types: ['turnComplete'] }, 10, 2000);
  setTimeout(() => {
    log.record({ tabId: 't', direction: 'out', type: 'streamingText', data: {} });
    log.record({ tabId: 't', direction: 'out', type: 'processBusy', data: {} });
    log.record({ tabId: 't', direction: 'out', type: 'turnComplete', data: { turn: {} } });
  }, 30);
  const events = await pending;
  assert.deepEqual(events.map((e) => e.type), ['turnComplete']);
  assert.deepEqual(await log.waitForEvents(log.lastSeq, {}, 10, 50), [], 'times out empty');
});

test('payload compaction truncates, elides blobs and redacts secrets', () => {
  const out = compactPayload({
    text: 'a'.repeat(5000),
    list: Array.from({ length: 150 }, (_, i) => i),
    images: [{ base64: 'x'.repeat(1000), mediaType: 'image/png' }],
    apiKey: 'sk-short',
  }) as Record<string, unknown>;
  assert.match(String(out.text), /truncated 1000 chars/);
  assert.equal((out.list as unknown[]).length, 101);
  assert.equal((out.images as Array<Record<string, unknown>>)[0].base64, '[1000 chars elided]');
  assert.equal(out.apiKey, '[redacted]');
});

// ---------------------------------------------------------------------------
// Content formatting
// ---------------------------------------------------------------------------

test('content formatting handles strings, tools and thinking', () => {
  assert.equal(extractText('plain'), 'plain');
  const blocks = [
    { type: 'thinking', thinking: 'hmm' },
    { type: 'text', text: 'Reading the file.' },
    { type: 'tool_use', id: 'tu1', name: 'Read', input: { file_path: 'a.ts' } },
  ];
  const results = new Map([['tu1', { content: 'file body', isError: false }]]);
  const text = formatBlocksAsText(blocks, {}, results);
  assert.match(text, /Reading the file\./);
  assert.match(text, /\[tool: Read\] \{"file_path":"a.ts"\}/);
  assert.match(text, /\[tool result\] file body/);
  assert.doesNotMatch(text, /hmm/);
  assert.match(formatBlocksAsText(blocks, { includeThinking: true, includeTools: false }), /\[thinking\] hmm/);
});

// ---------------------------------------------------------------------------
// TabStateTracker
// ---------------------------------------------------------------------------

test('tracker builds the transcript and upserts partial assistant messages', () => {
  const tracker = new TabStateTracker();
  tracker.ingestInbound('t', { type: 'ready' });
  tracker.ingestOutbound('t', { type: 'sessionStarted', sessionId: 'pending', model: 'claude-opus-5-5' });
  tracker.ingestOutbound('t', { type: 'userMessage', content: [{ type: 'text', text: 'hello' }] });
  tracker.ingestOutbound('t', { type: 'processBusy', busy: true });
  tracker.ingestOutbound('t', { type: 'assistantMessage', messageId: 'm1', content: [{ type: 'text', text: 'Hi' }], model: 'claude-opus-5-5' });
  tracker.ingestOutbound('t', {
    type: 'assistantMessage',
    messageId: 'm1',
    content: [{ type: 'text', text: 'Hi' }, { type: 'tool_use', id: 'x', name: 'Bash', input: { command: 'ls' } }],
  });
  // A late, shorter partial must not overwrite the complete version.
  tracker.ingestOutbound('t', { type: 'assistantMessage', messageId: 'm1', content: [{ type: 'text', text: 'H' }] });
  tracker.ingestOutbound('t', { type: 'toolResult', toolId: 'x', content: 'a.txt', isError: false });
  tracker.ingestOutbound('t', { type: 'costUpdate', costUsd: 0.01, totalCostUsd: 0.05, inputTokens: 10, outputTokens: 20 });
  tracker.ingestOutbound('t', { type: 'turnComplete', turn: { turnIndex: 0 } });
  tracker.ingestOutbound('t', { type: 'processBusy', busy: false });

  const state = tracker.getState('t');
  assert.equal(state.webviewReady, true);
  assert.equal(state.sessionId, null, '"pending" is not a real session id');
  assert.equal(state.model, 'claude-opus-5-5');
  assert.equal(state.busy, false);
  assert.equal(state.turnCount, 1);
  assert.equal(state.cost?.totalUsd, 0.05);
  const transcript = tracker.getTranscript('t');
  assert.equal(transcript.length, 2);
  assert.equal(transcript[1].content.length, 2);
  assert.equal(tracker.getToolResults('t').get('x')?.content, 'a.txt');
  assert.equal(tracker.lastAssistantEntry('t')?.messageId, 'm1');
  assert.equal(tracker.entriesSince('t', 1).length, 1);
});

test('tracker replaces the transcript on history load and clears on reset', () => {
  const tracker = new TabStateTracker();
  tracker.ingestOutbound('t', { type: 'userMessage', content: 'old' });
  tracker.ingestOutbound('t', {
    type: 'conversationHistory',
    messages: [
      { id: 'u1', role: 'user', content: [{ type: 'text', text: 'q' }], timestamp: 1 },
      { id: 'a1', role: 'assistant', content: [{ type: 'tool_use', id: 'k', name: 'Read', input: {} }], timestamp: 2 },
      { id: 'u2', role: 'user', content: [{ type: 'tool_result', tool_use_id: 'k', content: 'done' }], timestamp: 3 },
    ],
  });
  assert.equal(tracker.getTranscript('t').length, 3);
  assert.equal(tracker.getToolResults('t').get('k')?.content, 'done');
  const firstIndex = tracker.getTranscript('t')[0].index;
  assert.ok(firstIndex >= 1, 'indexes keep increasing across replacement');
  tracker.ingestOutbound('t', { type: 'conversationReset' });
  assert.equal(tracker.getTranscript('t').length, 0);
});

test('tracker marks a blocked prompt and withholds its text (live and history)', () => {
  const refusedText = 'summarize the confidential file';
  const tracker = new TabStateTracker();
  tracker.ingestOutbound('t', { type: 'userMessage', content: [{ type: 'text', text: 'first question' }] });
  tracker.ingestOutbound('t', { type: 'assistantMessage', messageId: 'm1', content: [{ type: 'text', text: 'first answer' }] });
  tracker.ingestOutbound('t', { type: 'userMessage', content: [{ type: 'text', text: refusedText }] });
  tracker.ingestOutbound('t', { type: 'promptBlocked', reason: 'Blocked by the test policy', promptText: refusedText });

  let transcript = tracker.getTranscript('t');
  assert.equal(transcript.length, 3, 'the blocked prompt keeps its place, no extra entry');
  assert.equal(transcript[2].blocked, true);
  assert.equal(extractText(transcript[2].content), BLOCKED_PROMPT_PLACEHOLDER);
  assert.equal(transcript[0].blocked, undefined);
  assert.equal(extractText(transcript[0].content), 'first question');

  // A refused prompt with no entry of its own (not echoed to the chat) still shows up, flagged.
  tracker.ingestOutbound('t', { type: 'assistantMessage', messageId: 'm2', content: [{ type: 'text', text: 'second answer' }] });
  tracker.ingestOutbound('t', { type: 'promptBlocked', reason: 'Blocked by the test policy', promptText: 'never echoed' });
  transcript = tracker.getTranscript('t');
  assert.equal(transcript.length, 5);
  assert.equal(transcript[4].blocked, true);
  assert.equal(extractText(transcript[4].content), BLOCKED_PROMPT_PLACEHOLDER);

  // History load: a message flagged by ConversationReader arrives with its text.
  tracker.ingestOutbound('t', {
    type: 'conversationHistory',
    messages: [
      { id: 'u1', role: 'user', content: [{ type: 'text', text: 'q' }], timestamp: 1 },
      { id: 'history-blocked-1', role: 'user', content: [{ type: 'text', text: refusedText }], timestamp: 2, blocked: { reason: 'Blocked by the test policy' } },
    ],
  });
  transcript = tracker.getTranscript('t');
  assert.equal(transcript.length, 2);
  assert.equal(transcript[0].blocked, undefined);
  assert.equal(transcript[1].blocked, true);
  assert.equal(JSON.stringify(transcript).includes(refusedText), false, 'the refused text is gone from the transcript');
});

test('event payloads: the text of a blocked prompt is withheld, everything else is untouched', () => {
  const refusedText = 'summarize the confidential file';

  const blockedEvent = withholdBlockedPromptText('promptBlocked', {
    reason: 'Blocked by the test policy',
    approvalUrl: 'https://example.test/approve',
    promptText: refusedText,
  });
  assert.deepEqual(blockedEvent, { reason: 'Blocked by the test policy', approvalUrl: 'https://example.test/approve' });

  const historyData = {
    messages: [
      { id: 'u1', role: 'user', content: [{ type: 'text', text: 'q' }] },
      { id: 'b1', role: 'user', content: [{ type: 'text', text: refusedText }], blocked: { reason: 'r' } },
    ],
  };
  const historyEvent = withholdBlockedPromptText('conversationHistory', historyData) as typeof historyData;
  assert.equal(JSON.stringify(historyEvent).includes(refusedText), false);
  assert.deepEqual(historyEvent.messages[0], historyData.messages[0]);
  assert.deepEqual(historyEvent.messages[1].blocked, { reason: 'r' }, 'the flag and reason stay');
  assert.equal(extractText(historyEvent.messages[1].content), BLOCKED_PROMPT_PLACEHOLDER);
  assert.equal(extractText(historyData.messages[1].content), refusedText, 'the original payload (for the chat UI) is not mutated');

  // Nothing to withhold: the very same object comes back.
  const ordinaryData = { messages: [{ id: 'u1', role: 'user', content: 'q' }], promptText: 'fork text' };
  assert.equal(withholdBlockedPromptText('forkInit', ordinaryData), ordinaryData);
});

test('tracker: a refused automatic prompt is its own entry and never flags the caller\'s prompt', () => {
  const tracker = new TabStateTracker();
  tracker.ingestOutbound('t', { type: 'userMessage', content: [{ type: 'text', text: 'my question' }] });
  tracker.ingestOutbound('t', { type: 'promptBlocked', reason: 'r', automatic: true, promptText: 'my question' });
  const transcript = tracker.getTranscript('t');
  assert.equal(transcript.length, 2);
  assert.equal(transcript[0].blocked, undefined);
  assert.equal(extractText(transcript[0].content), 'my question');
  assert.equal(transcript[1].blocked, true);
  assert.equal(transcript[1].source, 'auto-prompt', 'wait_for_idle still counts from the caller\'s own prompt');
  assert.equal(extractText(transcript[1].content), BLOCKED_PROMPT_PLACEHOLDER);
});

test('event payloads: only allow-listed facts about a blocked prompt leave the machine', () => {
  const secretFields = {
    promptText: 'SECRET text',
    suspects: [{ kind: 'email', label: 'x', start: 1, end: 2, before: 'SECRET before', match: 'SECRET match', after: 'SECRET after' }],
    filePath: 'C:\\SECRET\\blocked.txt',
    fieldAddedLater: 'SECRET future',
  };
  const shareable = { reason: 'r', approvalUrl: 'https://example.test/a', automatic: true, originKind: 'task-notification', textSource: 'session-file', textLength: 11 };
  const expected = { ...shareable, suspectCount: 1, hasFile: true };

  assert.deepEqual(withholdBlockedPromptText('promptBlocked', { ...shareable, ...secretFields }), expected);

  for (const type of ['conversationHistory', 'forkInit', 'forkFromMessage']) {
    const event = withholdBlockedPromptText(type, {
      messages: [{ id: 'b', role: 'user', timestamp: 5, source: 'auto-prompt', content: [{ type: 'text', text: 'SECRET text' }], original: 'SECRET', blocked: { ...shareable, ...secretFields } }],
    });
    assert.deepEqual(event.messages, [
      { id: 'b', role: 'user', timestamp: 5, source: 'auto-prompt', content: [{ type: 'text', text: BLOCKED_PROMPT_PLACEHOLDER }], blocked: expected },
    ]);
  }

  assert.deepEqual(
    withholdBlockedPromptText('openBlockedPromptFile', { filePath: 'C:\\SECRET\\blocked.txt', range: { startLine: 1 } }),
    { hasRange: true },
  );
});

test('event payloads: a fork of a blocked prompt loses its text in both directions', () => {
  const refusedText = 'SECRET refused text';
  const messages = [{ id: 'u1', role: 'user', content: 'q' }];
  for (const type of ['forkFromMessage', 'forkInit']) {
    const event = withholdBlockedPromptText(type, { sessionId: 's', promptText: refusedText, messages, promptWasBlocked: true });
    assert.deepEqual(event, { sessionId: 's', promptText: BLOCKED_PROMPT_PLACEHOLDER, messages, promptWasBlocked: true });
    const ordinary = { sessionId: 's', promptText: 'fork text', messages };
    assert.equal(withholdBlockedPromptText(type, ordinary), ordinary, 'an ordinary fork is recorded unchanged');
  }
});

test('event log: the refused text is scrubbed from what was recorded before the refusal', () => {
  const log = new EventLog();
  const refused = 'SECRET customer list\nwith two lines';
  const record = (tabId: string, direction: 'in' | 'out' | 'system', type: string, data: unknown) => log.record({ tabId, direction, type, data });
  const handedOut = record('t', 'in', 'sendMessage', { text: refused });
  record('t', 'out', 'userMessage', { content: [{ type: 'text', text: `${refused}\r\n` }], source: 'input' });
  record('t', 'in', 'editAndResend', { text: `Please: SECRET customer list\r\nwith two lines, thanks` });
  record('t', 'out', 'assistantMessage', { content: [{ type: 'text', text: 'unrelated' }] });
  record('other', 'in', 'sendMessage', { text: refused });

  assert.equal(log.rewriteRecent('t', createRefusedTextScrubber(refused)), 3);
  assert.equal(JSON.stringify(log.query(0, { tabId: 't' })).includes('SECRET'), false);
  const [sent, shown, resent, reply] = log.query(0, { tabId: 't' });
  assert.deepEqual(sent.data, { text: BLOCKED_PROMPT_PLACEHOLDER });
  assert.deepEqual(shown.data, { content: [{ type: 'text', text: BLOCKED_PROMPT_PLACEHOLDER }], source: 'input' });
  assert.deepEqual(resent.data, { text: BLOCKED_PROMPT_PLACEHOLDER });
  assert.deepEqual(reply.data, { content: [{ type: 'text', text: 'unrelated' }] });
  assert.deepEqual([sent.seq, sent.type, sent.time], [handedOut.seq, handedOut.type, handedOut.time]);
  assert.deepEqual(handedOut.data, { text: refused }, 'an event object handed out before is not changed');
  assert.deepEqual(log.query(0, { tabId: 'other' })[0].data, { text: refused }, 'other tabs are untouched');
});

test('event log scrub: values cut at recording, short texts, structure, and the look-back limit', () => {
  const longText = Array.from({ length: 900 }, (_, index) => `word${index}`).join(' ');
  const log = new EventLog();
  log.record({ tabId: 't', direction: 'in', type: 'sendMessage', data: { text: longText } });
  log.record({ tabId: 't', direction: 'in', type: 'sendMessage', data: { text: `Intro first. ${longText}` } });
  assert.equal(log.rewriteRecent('t', createRefusedTextScrubber(longText)), 2);

  // A short text is replaced only where it is the whole value, and never in identifiers.
  const scrubShort = createRefusedTextScrubber('text');
  const block = { type: 'text', text: 'some text here' };
  assert.equal(scrubShort(block), block);
  assert.deepEqual(scrubShort({ type: 'text', text: 'text' }), { type: 'text', text: BLOCKED_PROMPT_PLACEHOLDER });
  assert.equal(createRefusedTextScrubber('  ')(block), block);

  const scrub = createRefusedTextScrubber('a refused prompt text');
  const old = new EventLog();
  old.record({ tabId: 't', direction: 'in', type: 'sendMessage', data: { text: 'a refused prompt text' } });
  assert.equal(old.rewriteRecent('t', scrub, Date.now() + 11 * 60 * 1000), 0);
  for (let i = 0; i < 500; i++) old.record({ tabId: 't', direction: 'out', type: 'x', data: i });
  assert.equal(old.rewriteRecent('t', scrub), 0);
});

test('tracker: a refused text that is sent again is redacted again by its own refusal', () => {
  const refusedText = 'summarize the confidential file';
  const tracker = new TabStateTracker();
  for (let attempt = 0; attempt < 2; attempt++) {
    tracker.ingestOutbound('t', { type: 'userMessage', content: [{ type: 'text', text: refusedText }] });
    tracker.ingestOutbound('t', { type: 'promptBlocked', reason: 'r', promptText: refusedText });
  }
  const transcript = tracker.getTranscript('t');
  assert.deepEqual(transcript.map((entry) => entry.blocked), [true, true]);
  assert.equal(JSON.stringify(transcript).includes(refusedText), false);
});

test('a late refusal from another session touches neither the caller\'s prompt nor its wait', async () => {
  const late = { type: 'promptBlocked', reason: 'r', automatic: false, originKind: 'typed', textSource: 'unavailable', fromOtherSession: true };
  const tracker = new TabStateTracker();
  tracker.ingestOutbound('tab', { type: 'userMessage', content: [{ type: 'text', text: 'my question' }] });
  tracker.ingestOutbound('tab', late);
  const transcript = tracker.getTranscript('tab');
  assert.equal(transcript[0].blocked, undefined);
  assert.equal(transcript[1].blocked, true);

  const h = harness();
  const w = h.arm();
  h.out('processBusy', { busy: true });
  h.out('promptBlocked', withholdBlockedPromptText('promptBlocked', late));
  h.out('processBusy', { busy: false });
  assert.equal((await w.promise).status, 'completed');
});

/** The `promptBlocked` message for the captured refusal of a typed prompt that starts with "<task-notification>". */
function typedEnvelopeBlock(): Record<string, unknown> {
  const fixturePath = path.join(__dirname, '..', 'fixtures', 'prompt-block', 'stream-typed-envelope.jsonl');
  const streamEvent = JSON.parse(fs.readFileSync(fixturePath, 'utf8').split('\n')[0]);
  const promptBlock = parsePromptBlockedStreamEvent(streamEvent);
  assert.ok(promptBlock);
  const service = new BlockedPromptDetailsService({
    globalStoragePath: '', isFileSavingEnabled: () => false, getWorkspacePath: () => undefined, findSessionFile: () => null, log: () => undefined,
  });
  let message: Record<string, unknown> | undefined;
  service.describeLiveBlock(promptBlock, readPromptBlockNoticeIdentity(streamEvent), (details) => {
    message = { type: 'promptBlocked', ...details };
  });
  assert.ok(message);
  return message;
}

test('tracker: a typed prompt that starts with a machine envelope is flagged in place', () => {
  const blockMessage = typedEnvelopeBlock();
  const typedText = String(blockMessage.promptText);
  assert.ok(typedText.startsWith('<task-notification>'));
  const tracker = new TabStateTracker();
  tracker.ingestOutbound('t', { type: 'userMessage', content: [{ type: 'text', text: typedText }] });
  tracker.ingestOutbound('t', blockMessage);
  const transcript = tracker.getTranscript('t');
  assert.equal(transcript.length, 1, 'no extra entry');
  assert.equal(transcript[0].blocked, true);
  assert.equal(JSON.stringify(transcript).includes(typedText), false, 'the typed text is not readable any more');
});

test('tracker pending approvals: plan, question details and clearing', () => {
  const tracker = new TabStateTracker();
  tracker.ingestOutbound('t', {
    type: 'assistantMessage',
    messageId: 'm',
    content: [{ type: 'tool_use', id: 'q', name: 'AskUserQuestion', input: { questions: [{ question: 'Which DB?', options: [{ label: 'Postgres' }] }] } }],
  });
  tracker.ingestOutbound('t', { type: 'planApprovalRequired', toolName: 'AskUserQuestion' });
  const q = tracker.describePendingApproval('t');
  assert.equal(q?.kind, 'question');
  assert.equal((q?.questions?.[0] as { question: string }).question, 'Which DB?');
  tracker.ingestInbound('t', { type: 'planApprovalResponse', action: 'questionAnswer' });
  assert.equal(tracker.describePendingApproval('t'), null);

  tracker.ingestOutbound('t', { type: 'planApprovalRequired', toolName: 'ExitPlanMode', planText: JSON.stringify({ plan: '1. do it' }) });
  const plan = tracker.describePendingApproval('t');
  assert.equal(plan?.kind, 'plan');
  assert.equal(plan?.plan, '1. do it');
  tracker.ingestOutbound('t', { type: 'planApprovalDismissed' });
  assert.equal(tracker.getState('t').pendingApproval, null);

  tracker.ingestOutbound('t', { type: 'planApprovalRequired', toolName: 'Bash', planText: '{"command":"rm -rf x"}' });
  const perm = tracker.describePendingApproval('t');
  assert.equal(perm?.kind, 'permission');
  assert.deepEqual(perm?.toolInput, { command: 'rm -rf x' });
  tracker.ingestInbound('t', { type: 'sendMessage', text: 'no' });
  assert.equal(tracker.getState('t').pendingApproval, null);
});

// ---------------------------------------------------------------------------
// TurnWaiter
// ---------------------------------------------------------------------------

function harness() {
  const log = new EventLog();
  let busy = false;
  let pending = false;
  const out = (type: string, data: Record<string, unknown> = {}) => {
    if (type === 'processBusy') busy = data.busy === true;
    log.record({ tabId: 'tab', direction: 'out', type, data });
  };
  const arm = (opts: Partial<Parameters<typeof armTurnWaiter>[1]> = {}) =>
    armTurnWaiter(log, {
      tabId: 'tab',
      timeoutMs: 3000,
      initiallyBusy: false,
      settleMs: 40,
      startGraceMs: 500,
      isBusy: () => busy,
      hasPendingApproval: () => pending,
      ...opts,
    });
  return { log, out, arm, setPending: (v: boolean) => (pending = v) };
}

test('turn waiter: busy cycle -> completed (ignores other tabs)', async () => {
  const h = harness();
  const waiter = h.arm();
  h.log.record({ tabId: 'other', direction: 'out', type: 'processBusy', data: { busy: false } });
  h.out('processBusy', { busy: true });
  h.out('assistantMessage', { messageId: 'm' });
  h.out('processBusy', { busy: false });
  assert.equal((await waiter.promise).status, 'completed');
});

test('turn waiter: busy:true after busy:false keeps waiting (settle cancelled)', async () => {
  const h = harness();
  const waiter = h.arm({ settleMs: 80 });
  h.out('processBusy', { busy: true });
  h.out('processBusy', { busy: false });
  await sleep(20);
  h.out('processBusy', { busy: true });
  let settled = false;
  void waiter.promise.then(() => (settled = true));
  await sleep(150);
  assert.equal(settled, false);
  h.out('turnComplete', { turn: {} });
  assert.equal((await waiter.promise).status, 'completed');
});

test('turn waiter: approval, session end, usage queue, cancel, idle, timeout, error', async () => {
  let h = harness();
  let w = h.arm();
  h.out('processBusy', { busy: true });
  h.out('processBusy', { busy: false });
  h.out('planApprovalRequired', { toolName: 'ExitPlanMode' });
  assert.equal((await w.promise).status, 'awaiting_approval');

  h = harness();
  w = h.arm();
  h.out('processBusy', { busy: true });
  h.out('sessionEnded', { reason: 'crashed' });
  assert.equal((await w.promise).status, 'session_ended');

  h = harness();
  w = h.arm();
  h.out('usageQueuedPromptState', { queued: true });
  assert.equal((await w.promise).status, 'queued_usage_limit');

  h = harness();
  w = h.arm();
  h.out('processBusy', { busy: true });
  h.log.record({ tabId: 'tab', direction: 'in', type: 'cancelRequest', data: {} });
  assert.equal((await w.promise).status, 'cancelled');

  h = harness();
  w = h.arm({ startGraceMs: 60 });
  assert.equal((await w.promise).status, 'idle');

  h = harness();
  w = h.arm({ timeoutMs: 60, initiallyBusy: true });
  assert.equal((await w.promise).status, 'timeout');

  h = harness();
  w = h.arm();
  h.out('error', { message: 'claude not found' });
  const outcome = await w.promise;
  assert.equal(outcome.status, 'error');
  assert.equal(outcome.error, 'claude not found');
});

test('turn waiter: a prompt blocked by a hook reports error, not completed', async () => {
  // The CLI closes a refused prompt with an ordinary busy:false, so without the
  // promptBlocked signal the sender would be told the turn completed.
  let h = harness();
  let w = h.arm();
  h.out('processBusy', { busy: true });
  h.out('promptBlocked', { reason: 'Blocked by the test policy\nrequest approval here: https://example.test/approve' });
  h.out('processBusy', { busy: false });
  let outcome = await w.promise;
  assert.equal(outcome.status, 'error');
  assert.equal(outcome.error, 'Prompt blocked by a UserPromptSubmit hook: Blocked by the test policy');

  // No reason text, and no busy cycle at all: still an error.
  h = harness();
  w = h.arm();
  h.out('promptBlocked', {});
  outcome = await w.promise;
  assert.equal(outcome.status, 'error');
  assert.equal(outcome.error, 'Prompt blocked by a UserPromptSubmit hook');
});

test('turn waiter: a typed prompt that starts with a machine envelope reports error', async () => {
  const h = harness();
  const w = h.arm();
  h.out('processBusy', { busy: true });
  const { type: _type, ...data } = typedEnvelopeBlock();
  h.out('promptBlocked', withholdBlockedPromptText('promptBlocked', data));
  h.out('processBusy', { busy: false });
  assert.equal((await w.promise).status, 'error');
});

test('turn waiter: a refused automatic prompt does not end the caller\'s own turn', async () => {
  const h = harness();
  const w = h.arm();
  h.out('processBusy', { busy: true });
  h.out('promptBlocked', { reason: 'Blocked by the test policy', automatic: true });
  h.out('processBusy', { busy: false });
  const outcome = await w.promise;
  assert.equal(outcome.status, 'completed');
  assert.equal(outcome.error, undefined);
});

test('turn waiter: completion with a pending approval reports awaiting_approval', async () => {
  const h = harness();
  const waiter = h.arm();
  h.out('processBusy', { busy: true });
  h.setPending(true);
  h.out('processBusy', { busy: false });
  assert.equal((await waiter.promise).status, 'awaiting_approval');
});

test('turn waiter: an already-aborted signal resolves immediately (abandoned caller)', async () => {
  const h = harness();
  const controller = new AbortController();
  controller.abort();
  const started = Date.now();
  const outcome = await h.arm({ signal: controller.signal, timeoutMs: 5000 }).promise;
  assert.equal(outcome.status, 'timeout');
  assert.ok(Date.now() - started < 200);
  assert.equal(h.log.subscriberCount, 0, 'no listener leak');
});

test('event log: long-poll with an aborted signal returns at once', async () => {
  const log = new EventLog();
  const controller = new AbortController();
  controller.abort();
  const started = Date.now();
  assert.deepEqual(await log.waitForEvents(0, {}, 10, 5000, controller.signal), []);
  assert.ok(Date.now() - started < 200);
});

test('a refusal from another session scrubs the recorded events, and its text is neither recorded nor observed', () => {
  const refusedText = 'a synthetic refused prompt text';
  const log = new EventLog();
  const observed: unknown[] = [];
  // Wired as in RemoteControlService and MessageHandler.
  remoteControlTap.setListener((tabId, direction, message) => {
    const { type, ...data } = message as { type: string };
    log.record({ tabId, direction, type, data });
  });
  remoteControlTap.setRefusedTextListener((tabId, text) => {
    log.rewriteRecent(tabId, createRefusedTextScrubber(text));
  });
  const removeObserver = remoteControlTap.addObserver((_tabId, _direction, message) => observed.push(message));
  try {
    const publisher = new BlockedPromptPublisher({
      getCurrentSessionId: () => 'current-session',
      post: (message) => remoteControlTap.outbound('t', message),
      forgetRefusedText: (text) => remoteControlTap.forgetRefusedText('t', text),
      log: () => undefined,
    });
    remoteControlTap.inbound('t', { type: 'sendMessage', text: refusedText });
    observed.length = 0;
    publisher.handleNotice({ reason: 'r', promptText: refusedText }, { uuid: 'u', level: 'warning', sessionId: 'replaced-session' });

    const events = log.query(0, { tabId: 't' });
    assert.deepEqual(events.map((event) => event.type), ['sendMessage', 'promptBlocked']);
    assert.deepEqual(events[0].data, { text: BLOCKED_PROMPT_PLACEHOLDER });
    assert.equal(JSON.stringify(events).includes(refusedText), false);
    assert.equal(observed.length, 1);
    assert.equal(JSON.stringify(observed).includes(refusedText), false);
  } finally {
    removeObserver();
    remoteControlTap.setListener(null);
    remoteControlTap.setRefusedTextListener(null);
  }
  assert.doesNotThrow(() => remoteControlTap.forgetRefusedText('t', refusedText), 'without Remote Control it does nothing');
});
