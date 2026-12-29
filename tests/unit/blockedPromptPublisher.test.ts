import { test, before, after } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BlockedPromptDetailsService } from '../../src/extension/blocked-prompt/blockedPromptDetails';
import { BlockedPromptPublisher } from '../../src/extension/blocked-prompt/blockedPromptPublisher';
import type { PromptBlockedMessage } from '../../src/extension/types/webview-messages';
import { automaticNotice, dequeue, enqueue, POLICY_REASON, SESSION_ID, taskReport } from '../fixtures/prompt-block/sessionRecords';

const OTHER_SESSION_ID = '99999999-2222-4333-8444-555555555555';
const TYPED_TEXT = 'my number is 123456782';
const REPORT = taskReport('refused report');
const typedBlock = { reason: POLICY_REASON, promptText: TYPED_TEXT };
const closingResult = (sessionId: string, promptText = TYPED_TEXT) => ({
  type: 'result', subtype: 'success', num_turns: 0, session_id: sessionId, prompt_ending: { kind: 'blocked_by_hook' },
  result: `UserPromptSubmit operation blocked by hook:\n${POLICY_REASON}\n\nOriginal prompt: ${promptText}`,
});
const errorResult = (sessionId: string) => ({ type: 'result', subtype: 'error_during_execution', num_turns: 0, session_id: sessionId });

let workDir: string;
let caseNumber = 0;
before(() => {
  workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'claui-blocked-publisher-'));
});
after(() => fs.rmSync(workDir, { recursive: true, force: true }));

/** The publisher with the real details service, wired as in MessageHandler and SessionTab. */
function setUp(currentSessionId: string | null = SESSION_ID) {
  const caseDir = path.join(workDir, `case-${++caseNumber}`);
  fs.mkdirSync(caseDir);
  const sessionFile = path.join(caseDir, 'session.jsonl');
  const append = (records: unknown[]) => fs.appendFileSync(sessionFile, records.map((record) => `${JSON.stringify(record)}\n`).join(''));
  append([enqueue(REPORT, 1), dequeue(1.1)]);
  const posts: PromptBlockedMessage[] = [];
  const lookedUpSessions: string[] = [];
  /** Each scrubbed text, with the number of notices posted before it. */
  const forgotten: Array<{ text: string; postsBefore: number }> = [];
  const tab = { currentSessionId };
  const publisher = new BlockedPromptPublisher({
    getCurrentSessionId: () => tab.currentSessionId,
    post: (message) => posts.push(message),
    forgetRefusedText: (text) => forgotten.push({ text, postsBefore: posts.length }),
    log: () => undefined,
  });
  publisher.setDetails(new BlockedPromptDetailsService(
    {
      globalStoragePath: caseDir,
      isFileSavingEnabled: () => true,
      getWorkspacePath: () => undefined,
      findSessionFile: (sessionId) => {
        lookedUpSessions.push(sessionId);
        return sessionFile;
      },
      log: () => undefined,
    },
    { budgetMs: 1000, retryDelayMs: 20 },
  ));
  const savedSessions = () => {
    const root = path.join(caseDir, 'blocked-prompts');
    return fs.existsSync(root) ? fs.readdirSync(root) : [];
  };
  return { publisher, posts, tab, append, lookedUpSessions, savedSessions, forgotten };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 200));

function assertBasic(message: PromptBlockedMessage): void {
  assert.equal(message.reason, POLICY_REASON);
  assert.equal(message.fromOtherSession, true);
  assert.equal(message.textSource, 'unavailable');
  for (const key of ['promptText', 'textLength', 'suspects', 'filePath'] as const) {
    assert.equal(message[key], undefined, key);
  }
}

test('a refused typed prompt is posted before the reporting call returns, with fragments and file', () => {
  const { publisher, posts, lookedUpSessions } = setUp();
  publisher.handleNotice(typedBlock, { uuid: 'u', level: 'warning', sessionId: SESSION_ID });
  // No await anywhere above: whatever is here was posted synchronously.
  assert.equal(posts.length, 1);
  assert.equal(posts[0].promptText, TYPED_TEXT);
  assert.equal(posts[0].suspects?.length, 1);
  assert.ok(posts[0].filePath && fs.existsSync(posts[0].filePath));
  assert.deepEqual(lookedUpSessions, []);
});

test('without an echo, only level "notice" may wait for the session file', async () => {
  for (const level of ['warning', undefined]) {
    const { publisher, posts, lookedUpSessions } = setUp();
    publisher.handleNotice({ reason: POLICY_REASON }, { uuid: 'u', level, sessionId: SESSION_ID });
    assert.equal(posts.length, 1, `level ${level}`);
    assert.equal(posts[0].automatic, false);
    assert.equal(posts[0].originKind, level ? 'typed' : 'unknown');
    await settle();
    assert.equal(posts.length, 1);
    assert.deepEqual(lookedUpSessions, []);
  }
  const { publisher, posts, append } = setUp();
  append([automaticNotice(2, 'u')]);
  publisher.handleNotice({ reason: POLICY_REASON }, { uuid: 'u', level: 'notice', sessionId: SESSION_ID });
  assert.equal(posts.length, 0);
  await settle();
  assert.equal(posts[0].promptText, REPORT);
});

test('the missed-notice fallback is posted synchronously too', () => {
  const { publisher, posts } = setUp();
  assert.equal(publisher.handleResult(closingResult(SESSION_ID)), 'close');
  assert.equal(posts.length, 1);
  assert.equal(posts[0].promptText, TYPED_TEXT);
});

test('a late block of the previous session: the bare notice only, nothing searched or saved', async () => {
  const { publisher, posts, lookedUpSessions, savedSessions } = setUp(OTHER_SESSION_ID);
  publisher.handleNotice(typedBlock, { uuid: 'u1', level: 'warning', sessionId: SESSION_ID });
  publisher.handleNotice({ reason: POLICY_REASON }, { uuid: 'u2', level: 'notice', sessionId: SESSION_ID });
  await settle();
  assert.equal(posts.length, 2);
  posts.forEach(assertBasic);
  assert.deepEqual(lookedUpSessions, []);
  assert.deepEqual(savedSessions(), []);

  // Its closing result neither repeats the notice nor closes anything in this chat.
  assert.equal(publisher.handleResult(closingResult(SESSION_ID)), 'ignore');
  assert.equal(posts.length, 2);
  assert.equal(publisher.handleResult(errorResult(OTHER_SESSION_ID)), 'not-blocked');
});

test('a late block while the next process has not reported its session id yet', () => {
  const cases: Array<[string, { resumeSessionId: string | null; fork: boolean }, string | null]> = [
    ['fresh session', { resumeSessionId: null, fork: false }, null],
    ['another session resumed', { resumeSessionId: OTHER_SESSION_ID, fork: false }, null],
    ['fork of the same session', { resumeSessionId: SESSION_ID, fork: true }, null],
    ['the crashed process left its id behind', { resumeSessionId: null, fork: false }, SESSION_ID],
  ];
  for (const [name, started, reportedSessionId] of cases) {
    const { publisher, posts, tab } = setUp();
    tab.currentSessionId = reportedSessionId;
    publisher.processStarted(started);
    publisher.handleNotice(typedBlock, { uuid: 'u', level: 'warning', sessionId: SESSION_ID });
    assert.equal(posts.length, 1, name);
    assertBasic(posts[0]);

    // The new session's own refusal is shown in full.
    const ownSessionId = started.fork || !started.resumeSessionId ? 'new-session' : started.resumeSessionId;
    tab.currentSessionId = ownSessionId;
    publisher.handleNotice(typedBlock, { uuid: 'u', level: 'warning', sessionId: ownSessionId });
    assert.equal(posts[1].promptText, TYPED_TEXT, name);
    assert.equal(path.basename(path.dirname(posts[1].filePath ?? '')), ownSessionId, name);
  }
});

test('the session changes during a lookup: no text, no file', async () => {
  const replacements: Array<[string, (context: ReturnType<typeof setUp>) => void, 'basic' | 'nothing']> = [
    ['another session is in the chat', ({ publisher, tab }) => {
      publisher.processStarted({ resumeSessionId: OTHER_SESSION_ID, fork: false });
      tab.currentSessionId = OTHER_SESSION_ID;
    }, 'basic'],
    ['only the session id changed', ({ tab }) => { tab.currentSessionId = OTHER_SESSION_ID; }, 'basic'],
    ['cleared, next id not known yet', ({ publisher, tab }) => {
      publisher.conversationReplaced();
      tab.currentSessionId = null;
    }, 'nothing'],
    ['the same session was reloaded', ({ publisher }) => publisher.conversationReplaced(), 'nothing'],
  ];
  for (const [name, replace, expected] of replacements) {
    const context = setUp();
    context.publisher.handleNotice({ reason: POLICY_REASON }, { uuid: 'late', level: 'notice', sessionId: SESSION_ID });
    await new Promise((resolve) => setTimeout(resolve, 5));
    replace(context);
    context.append([automaticNotice(2, 'late')]);
    await settle();
    assert.equal(context.posts.length, expected === 'basic' ? 1 : 0, name);
    context.posts.forEach(assertBasic);
    assert.deepEqual(context.savedSessions(), [], name);
  }
});

test('the same conversation goes on during a lookup: the text is shown and saved under its session', async () => {
  const continuations: Array<(context: ReturnType<typeof setUp>) => void> = [
    ({ publisher }) => publisher.processStarted({ resumeSessionId: SESSION_ID, fork: false }), // a model switch
    ({ tab }) => { tab.currentSessionId = null; }, // stopped, the chat is still on screen
  ];
  for (const proceed of continuations) {
    const context = setUp();
    context.publisher.handleNotice({ reason: POLICY_REASON }, { uuid: 'late', level: 'notice', sessionId: SESSION_ID });
    proceed(context);
    context.append([automaticNotice(2, 'late')]);
    await settle();
    assert.equal(context.posts[0]?.promptText, REPORT);
    assert.deepEqual(context.savedSessions(), [SESSION_ID]);
  }
});

test('a session resumed after its process crashed is still the tab\'s own', () => {
  // The id of the crashed process is still reported; the history is loaded after the new process is up.
  const { publisher, posts } = setUp();
  publisher.conversationReplaced();
  publisher.processStarted({ resumeSessionId: SESSION_ID, fork: false });
  publisher.conversationReplaced(SESSION_ID);
  publisher.handleNotice(typedBlock, { uuid: 'u', level: 'warning', sessionId: SESSION_ID });
  assert.equal(posts[0].fromOtherSession, undefined);
  assert.equal(posts[0].promptText, TYPED_TEXT);
  assert.equal(publisher.handleResult(closingResult(SESSION_ID)), 'close');
});

test('a refusal from another session hands over its text for the scrub, before the notice without it', () => {
  const viaNotice = setUp();
  viaNotice.publisher.handleNotice(typedBlock, { uuid: 'u', level: 'warning', sessionId: OTHER_SESSION_ID });
  assert.equal(viaNotice.publisher.handleResult(closingResult(OTHER_SESSION_ID)), 'ignore');
  const viaResult = setUp();
  assert.equal(viaResult.publisher.handleResult(closingResult(OTHER_SESSION_ID)), 'ignore');
  for (const { posts, forgotten } of [viaNotice, viaResult]) {
    assert.deepEqual(forgotten, [{ text: TYPED_TEXT, postsBefore: 0 }]);
    assert.equal(posts.length, 1);
    assertBasic(posts[0]);
    assert.equal(JSON.stringify(posts).includes(TYPED_TEXT), false);
  }

  // Nothing to scrub with, and a refusal of this chat is scrubbed by its own message.
  const other = setUp();
  other.publisher.handleNotice({ reason: POLICY_REASON }, { uuid: 'u', level: 'warning', sessionId: OTHER_SESSION_ID });
  other.publisher.handleNotice(typedBlock, { uuid: 'v', level: 'warning', sessionId: SESSION_ID });
  assert.deepEqual(other.forgotten, []);
});

test('an event without a session id uses the tab\'s session', () => {
  const { publisher, posts } = setUp();
  publisher.handleNotice(typedBlock, { level: 'warning' });
  assert.equal(path.basename(path.dirname(posts[0].filePath ?? '')), SESSION_ID);
});

test('an empty error result is swallowed only as the closure of a refusal of the same process', () => {
  const refuse = () => {
    const context = setUp();
    context.publisher.handleNotice(typedBlock, { uuid: 'u', level: 'warning', sessionId: SESSION_ID });
    return context;
  };
  assert.equal(refuse().publisher.handleResult(closingResult(SESSION_ID)), 'close');

  const nextProcess = refuse();
  nextProcess.tab.currentSessionId = null;
  nextProcess.publisher.processStarted({ resumeSessionId: OTHER_SESSION_ID, fork: false });
  nextProcess.tab.currentSessionId = OTHER_SESSION_ID;
  assert.equal(nextProcess.publisher.handleResult(errorResult(OTHER_SESSION_ID)), 'not-blocked');

  const sameSessionRestarted = refuse();
  sameSessionRestarted.publisher.processStarted({ resumeSessionId: SESSION_ID, fork: false });
  assert.equal(sameSessionRestarted.publisher.handleResult(errorResult(SESSION_ID)), 'not-blocked');

  const cleared = refuse();
  cleared.publisher.conversationReplaced();
  assert.equal(cleared.publisher.handleResult(errorResult(SESSION_ID)), 'not-blocked');

  const answered = refuse();
  answered.publisher.turnStarted();
  assert.equal(answered.publisher.handleResult(errorResult(SESSION_ID)), 'not-blocked');
});
