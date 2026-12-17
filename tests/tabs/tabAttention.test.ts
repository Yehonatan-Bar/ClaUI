import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { TabAttentionTracker, textEndsWithQuestion } from '../../src/extension/session/TabAttentionTracker';
import { aggregateTabAttention } from '../../src/webview/tabNav';
import { buildTabIconSvg, writeTabIconFile } from '../../src/extension/session/tabIcon';
import type { TabAttentionKind, WebviewTabSummary } from '../../src/extension/types/webview-messages';

/** Tracker with a controllable "seen" set and a log of change callbacks. */
function setup(seenTabs: string[] = []) {
  const seen = new Set(seenTabs);
  const changes: Array<[string, TabAttentionKind | null]> = [];
  const tracker = new TabAttentionTracker({
    isTabSeen: (tabId) => seen.has(tabId),
    onAttentionChanged: (tabId, attention) => changes.push([tabId, attention]),
  });
  return { tracker, seen, changes };
}

function assistantText(text: string) {
  return { type: 'assistantMessage', messageId: 'm1', content: [{ type: 'text', text }], model: 'x' };
}

const TURN_COMPLETE = { type: 'turnComplete', turn: { turnIndex: 0 } };

test('a finished turn on an unseen tab is marked done (blue)', () => {
  const { tracker, changes } = setup();
  tracker.ingestOutbound('t1', assistantText('All tests pass.'));
  tracker.ingestOutbound('t1', TURN_COMPLETE);
  assert.equal(tracker.get('t1'), 'done');
  assert.deepEqual(changes, [['t1', 'done']]);
});

test('a finished turn on the visible tab leaves no dot', () => {
  const { tracker, changes } = setup(['t1']);
  tracker.ingestOutbound('t1', assistantText('Done.'));
  tracker.ingestOutbound('t1', TURN_COMPLETE);
  assert.equal(tracker.get('t1'), null);
  assert.deepEqual(changes, []);
});

test('a reply ending with a question mark is marked question (red)', () => {
  const { tracker } = setup();
  tracker.ingestOutbound('t1', assistantText('I fixed the bug. Should I also deploy?'));
  tracker.ingestOutbound('t1', TURN_COMPLETE);
  assert.equal(tracker.get('t1'), 'question');
});

test('an approval request marks question immediately and survives the turn end', () => {
  const { tracker } = setup();
  tracker.ingestOutbound('t1', { type: 'planApprovalRequired', toolName: 'AskUserQuestion' });
  assert.equal(tracker.get('t1'), 'question');
  tracker.ingestOutbound('t1', assistantText('Here is my plan.'));
  tracker.ingestOutbound('t1', TURN_COMPLETE);
  assert.equal(tracker.get('t1'), 'question');
});

test('an approval request on the visible tab adds no dot, but red appears if the turn ends after the user left', () => {
  const { tracker, seen } = setup(['t1']);
  tracker.ingestOutbound('t1', { type: 'planApprovalRequired', toolName: 'ExitPlanMode' });
  assert.equal(tracker.get('t1'), null);
  seen.delete('t1');
  tracker.ingestOutbound('t1', TURN_COMPLETE);
  assert.equal(tracker.get('t1'), 'question');
});

test('a dismissed approval drops red; the turn end then decides', () => {
  const { tracker } = setup();
  tracker.ingestOutbound('t1', { type: 'planApprovalRequired', toolName: 'ExitPlanMode' });
  tracker.ingestOutbound('t1', { type: 'planApprovalDismissed' });
  assert.equal(tracker.get('t1'), null);
  tracker.ingestOutbound('t1', assistantText('Implemented.'));
  tracker.ingestOutbound('t1', TURN_COMPLETE);
  assert.equal(tracker.get('t1'), 'done');
});

test('a question overrides an earlier unread finished turn', () => {
  const { tracker } = setup();
  tracker.ingestOutbound('t1', TURN_COMPLETE);
  assert.equal(tracker.get('t1'), 'done');
  tracker.ingestOutbound('t1', { type: 'planApprovalRequired', toolName: 'AskUserQuestion' });
  assert.equal(tracker.get('t1'), 'question');
});

test('opening the tab clears the dot; an open question still makes the next turn red', () => {
  const { tracker, changes } = setup();
  tracker.ingestOutbound('t1', { type: 'planApprovalRequired', toolName: 'AskUserQuestion' });
  tracker.markSeen('t1');
  assert.equal(tracker.get('t1'), null);
  assert.deepEqual(changes, [['t1', 'question'], ['t1', null]]);
  tracker.ingestOutbound('t1', TURN_COMPLETE);
  assert.equal(tracker.get('t1'), 'question');
});

test('acting in the tab clears the dot and answers the open question', () => {
  const { tracker } = setup();
  tracker.ingestOutbound('t1', { type: 'planApprovalRequired', toolName: 'AskUserQuestion' });
  tracker.ingestInbound('t1', { type: 'planApprovalResponse', action: 'approve' });
  assert.equal(tracker.get('t1'), null);
  tracker.ingestOutbound('t1', assistantText('Continuing with option A.'));
  tracker.ingestOutbound('t1', TURN_COMPLETE);
  assert.equal(tracker.get('t1'), 'done');
});

test('non-action inbound messages do not clear the dot', () => {
  const { tracker } = setup();
  tracker.ingestOutbound('t1', TURN_COMPLETE);
  tracker.ingestInbound('t1', { type: 'ready' });
  tracker.ingestInbound('t1', { type: 'requestTabList' });
  assert.equal(tracker.get('t1'), 'done');
});

test('a prompt a hook blocked marks an unseen tab question (red), since no turn follows', () => {
  const { tracker, changes } = setup();
  tracker.ingestOutbound('t1', { type: 'userMessage', content: [{ type: 'text', text: 'refused' }] });
  tracker.ingestOutbound('t1', { type: 'promptBlocked', reason: 'Blocked by policy' });
  tracker.ingestOutbound('t1', { type: 'processBusy', busy: false });
  assert.equal(tracker.get('t1'), 'question');
  assert.deepEqual(changes, [['t1', 'question']]);

  // Sending another prompt is the user acting in the tab: the dot goes away.
  tracker.ingestInbound('t1', { type: 'sendMessage', text: 'rephrased' });
  assert.equal(tracker.get('t1'), null);
});

test('a prompt a hook blocked on the visible tab adds no dot', () => {
  const { tracker, changes } = setup(['t1']);
  tracker.ingestOutbound('t1', { type: 'promptBlocked', reason: 'Blocked by policy' });
  assert.equal(tracker.get('t1'), null);
  assert.deepEqual(changes, []);
});

test('busy toggles without a finished turn (model switch, restart, wake) add no dot', () => {
  const { tracker, changes } = setup();
  tracker.ingestOutbound('t1', { type: 'processBusy', busy: true });
  tracker.ingestOutbound('t1', { type: 'processBusy', busy: false });
  assert.equal(tracker.get('t1'), null);
  assert.deepEqual(changes, []);
});

test('the question-mark check only looks at the current turn', () => {
  const { tracker, seen } = setup(['t1']);
  tracker.ingestOutbound('t1', assistantText('Want me to continue?'));
  tracker.ingestOutbound('t1', TURN_COMPLETE);
  seen.delete('t1');
  tracker.ingestOutbound('t1', { type: 'userMessage', content: [{ type: 'text', text: 'yes' }] });
  tracker.ingestOutbound('t1', assistantText('Continued and finished.'));
  tracker.ingestOutbound('t1', TURN_COMPLETE);
  assert.equal(tracker.get('t1'), 'done');
});

test('the last text block of the turn decides, and string content is accepted', () => {
  const { tracker } = setup();
  tracker.ingestOutbound('t1', {
    type: 'assistantMessage',
    content: [{ type: 'text', text: 'Which file?' }, { type: 'tool_use', name: 'Read' }],
  });
  tracker.ingestOutbound('t1', { type: 'assistantMessage', content: 'Read it. All good.' });
  tracker.ingestOutbound('t1', TURN_COMPLETE);
  assert.equal(tracker.get('t1'), 'done');
});

test('clearing the conversation and closing the tab reset its state', () => {
  const { tracker } = setup();
  tracker.ingestOutbound('t1', TURN_COMPLETE);
  tracker.ingestOutbound('t1', { type: 'conversationReset' });
  assert.equal(tracker.get('t1'), null);
  tracker.ingestOutbound('t2', TURN_COMPLETE);
  tracker.remove('t2');
  assert.equal(tracker.get('t2'), null);
});

test('textEndsWithQuestion handles markup, quotes, Hebrew and code endings', () => {
  assert.equal(textEndsWithQuestion('Should I continue?'), true);
  assert.equal(textEndsWithQuestion('רוצה שאמשיך?'), true);
  assert.equal(textEndsWithQuestion('**Deploy now?**\n\n'), true);
  assert.equal(textEndsWithQuestion('Pick one (A or B?)'), true);
  assert.equal(textEndsWithQuestion('He asked "why?"'), true);
  assert.equal(textEndsWithQuestion('Done. Any questions? Let me know.'), false);
  assert.equal(textEndsWithQuestion('```js\nconst a = b ? c : d?\n```'), false);
  assert.equal(textEndsWithQuestion(''), false);
});

test('aggregateTabAttention: question wins, then done', () => {
  const tab = (id: string, attention?: TabAttentionKind | null): WebviewTabSummary => ({
    id,
    tabNumber: 1,
    displayName: id,
    provider: 'claude',
    sessionId: null,
    slotColor: '#4A9FD9',
    attention,
  });
  assert.equal(aggregateTabAttention([tab('a'), tab('b', 'done'), tab('c', 'question')]), 'question');
  assert.equal(aggregateTabAttention([tab('a', null), tab('b', 'done')]), 'done');
  assert.equal(aggregateTabAttention([tab('a'), tab('b', null)]), null);
});

test('tab icon: plain circle without a dot; notch + colored dot with one', () => {
  const plain = buildTabIconSvg({ color: '#4A9FD9', sleeping: false, attention: null });
  assert.ok(!plain.includes('mask'));
  const red = buildTabIconSvg({ color: '#4A9FD9', sleeping: false, attention: 'question' });
  assert.ok(red.includes('mask="url(#notch)"'));
  assert.ok(red.includes('#F14C4C'));
  const blueSleeping = buildTabIconSvg({ color: '#4A9FD9', sleeping: true, attention: 'done' });
  assert.ok(blueSleeping.includes('#3794FF'));
  assert.ok(blueSleeping.includes('fill-opacity="0.18"'));
});

test('tab icon files: every color/sleep/dot variant gets its own file name (VS Code caches by URI)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claui-tab-icon-'));
  try {
    const names = [
      writeTabIconFile(dir, 'tab-icon-3', { color: '#4A9FD9', sleeping: false, attention: null }),
      writeTabIconFile(dir, 'tab-icon-3', { color: '#E06C75', sleeping: false, attention: null }),
      writeTabIconFile(dir, 'tab-icon-3', { color: '#E06C75', sleeping: true, attention: null }),
      writeTabIconFile(dir, 'tab-icon-3', { color: '#E06C75', sleeping: false, attention: 'done' }),
      writeTabIconFile(dir, 'tab-icon-3', { color: '#E06C75', sleeping: true, attention: 'question' }),
    ].map((p) => path.basename(p));
    assert.equal(new Set(names).size, names.length);
    assert.equal(names[1], 'tab-icon-3-E06C75.svg');
    assert.equal(names[4], 'tab-icon-3-E06C75-sleeping-question.svg');
    assert.ok(fs.readFileSync(path.join(dir, names[3]), 'utf-8').includes('#3794FF'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
