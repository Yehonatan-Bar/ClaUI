import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { recoverBlockedPrompt } from '../../src/extension/blocked-prompt/blockedPromptRecovery';
import {
  absorbedMidTurn, assistantRecord, automaticNotice, dequeue, droppedByHook, enqueue, queuedCommand,
  taskReport, toolResult, typedNotice, userRecord,
} from '../fixtures/prompt-block/sessionRecords';

const recoverLast = (records: unknown[]) => recoverBlockedPrompt(records, records.length - 1);

test('a typed prompt is read from the notice, by position and by marker', () => {
  for (const withPosition of [true, false]) {
    assert.deepEqual(recoverLast([typedNotice('line one\n\nOriginal prompt: nested', 1, withPosition)]), {
      text: 'line one\n\nOriginal prompt: nested', textSource: 'notice', automatic: false, originKind: 'typed',
    });
  }
});

test('idle tab: the report that was queued and dequeued just before the notice', () => {
  const report = taskReport('all done');
  assert.deepEqual(
    recoverLast([userRecord('start', 0), assistantRecord('started', 1), enqueue(report, 60), dequeue(60.01), automaticNotice(61)]),
    { text: report, textSource: 'session-file', automatic: true, originKind: 'task-notification' },
  );
});

test('origin kinds: message from another session, and other automatic prompts', () => {
  const kindOf = (text: string) => recoverLast([enqueue(text, 1), dequeue(1.01), automaticNotice(2)])?.originKind;
  assert.equal(kindOf('<agent-message from="tab-2">hello</agent-message>'), 'agent-message');
  assert.equal(kindOf('scheduled wake-up'), 'other-automatic');
});

test('mid-turn: the item can have been queued long before the hook dropped it', () => {
  const report = taskReport('late report');
  const recovery = recoverLast([
    userRecord('start', 0), enqueue(report, 5), assistantRecord('working', 400), toolResult(1500), droppedByHook(1501), automaticNotice(1501.1),
  ]);
  assert.equal(recovery?.text, report);
  assert.equal(recovery?.textSource, 'session-file');
});

test('items that reached the model another way are ruled out', () => {
  const refused = taskReport('refused');
  const records = [
    enqueue('typed while busy', 1), enqueue(taskReport('absorbed'), 2), enqueue(taskReport('attached'), 3), enqueue(refused, 4),
    absorbedMidTurn(taskReport('absorbed'), 5), queuedCommand(taskReport('attached'), 6), userRecord('typed while busy', 7),
    toolResult(8), droppedByHook(9), automaticNotice(9.1),
  ];
  assert.equal(recoverLast(records)?.text, refused);
});

test('two pending items: an immediate dequeue belongs to the item queued right before it', () => {
  const pending = enqueue(taskReport('still pending'), 1);
  const refused = taskReport('refused');
  assert.equal(recoverLast([pending, enqueue(refused, 50), dequeue(50.2), automaticNotice(51)])?.text, refused);

  // One second or more apart: it could be either item, so neither is shown.
  const ambiguous = recoverLast([pending, enqueue(refused, 50), dequeue(51), automaticNotice(52)]);
  assert.deepEqual(ambiguous, { textSource: 'unavailable', automatic: true, originKind: 'other-automatic' });

  // The clock moved back between the two records: the gap proves nothing.
  const clockMovedBack = recoverLast([pending, enqueue(refused, 50), dequeue(49.8), automaticNotice(51)]);
  assert.equal(clockMovedBack?.textSource, 'unavailable');
});

test('provenance follows the level of the record, not the text', () => {
  const report = taskReport('typed by hand');
  assert.deepEqual(recoverLast([typedNotice(report, 1)]), {
    text: report, textSource: 'notice', automatic: false, originKind: 'typed',
  });
  const { level: _level, ...noticeWithoutLevel } = automaticNotice(2);
  assert.deepEqual(recoverLast([enqueue(report, 1), dequeue(1.1), noticeWithoutLevel]), {
    text: report, textSource: 'session-file', automatic: false, originKind: 'unknown',
  });
});

test('two pending items dropped mid-turn are ambiguous', () => {
  const recovery = recoverLast([enqueue('a', 1), enqueue('b', 2), toolResult(3), droppedByHook(4), automaticNotice(5)]);
  assert.equal(recovery?.textSource, 'unavailable');
  assert.equal(recovery?.text, undefined);
});

test('nothing is guessed without a queue operation that explains the notice', () => {
  const report = taskReport('x');
  const unavailable = (records: unknown[]) => assert.equal(recoverLast(records)?.textSource, 'unavailable');
  unavailable([automaticNotice(1)]);
  unavailable([enqueue(report, 1), automaticNotice(2)]); // only queued
  unavailable([enqueue(report, 1), dequeue(2), assistantRecord('reply', 3), automaticNotice(4)]); // a turn in between
  unavailable([enqueue(report, 1), dequeue(2), userRecord('other', 3), automaticNotice(4)]);
  unavailable([enqueue(report, 1), dequeue(9), automaticNotice(4)]); // operation is later than the notice
  unavailable([enqueue(report, 1, 'another-session'), dequeue(1.1), automaticNotice(2)]);
});

test('a later refusal never gets the text of an earlier one', () => {
  const first = taskReport('first');
  const second = taskReport('second');
  const records = [enqueue(first, 1), dequeue(1.1), automaticNotice(2), enqueue(second, 30), dequeue(32), automaticNotice(33)];
  assert.equal(recoverBlockedPrompt(records, 2)?.text, first);
  assert.equal(recoverBlockedPrompt(records, 5)?.text, second);
});

test('a refused typed prompt does not stay a candidate for a later automatic refusal', () => {
  const report = taskReport('refused later');
  const records = [enqueue('typed', 1), dequeue(1.1), typedNotice('typed', 2), enqueue(report, 30), toolResult(40), droppedByHook(41), automaticNotice(42)];
  assert.equal(recoverLast(records)?.text, report);
});
