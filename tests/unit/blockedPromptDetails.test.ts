import { test, before, after } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  BlockedPromptDetailsService,
  type BlockedPromptTimings,
  type LiveBlockedPromptDetails,
} from '../../src/extension/blocked-prompt/blockedPromptDetails';
import { ConversationReader } from '../../src/extension/session/ConversationReader';
import {
  assistantRecord, automaticNotice, dequeue, enqueue, POLICY_REASON, SESSION_ID, taskReport, toolResult, typedNotice, userRecord,
} from '../fixtures/prompt-block/sessionRecords';

const FAKE_ID = '123456782';
const REPORT = taskReport(`לקוח ${FAKE_ID} טופל`);

let workDir: string;
let caseNumber = 0;

before(() => {
  workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'claui-blocked-details-'));
});
after(() => fs.rmSync(workDir, { recursive: true, force: true }));

function setUp(records: unknown[], options: { saveFile?: boolean; timings?: BlockedPromptTimings; noSessionFile?: boolean; onFindSessionFile?: () => void } = {}) {
  const caseDir = path.join(workDir, `case-${++caseNumber}`);
  const projectDir = path.join(caseDir, 'config', 'projects', 'demo');
  fs.mkdirSync(projectDir, { recursive: true });
  const sessionFile = path.join(projectDir, `${SESSION_ID}.jsonl`);
  const append = (added: unknown[]) => fs.appendFileSync(sessionFile, added.map((record) => `${JSON.stringify(record)}\n`).join(''));
  append(records);
  const logLines: string[] = [];
  const service = new BlockedPromptDetailsService(
    {
      globalStoragePath: path.join(caseDir, 'storage'),
      isFileSavingEnabled: () => options.saveFile ?? true,
      getWorkspacePath: () => 'C:\\work\\demo',
      findSessionFile: () => {
        options.onFindSessionFile?.();
        return options.noSessionFile ? null : sessionFile;
      },
      log: (line) => logLines.push(line),
    },
    options.timings ?? { budgetMs: 2000, retryDelayMs: 40 },
  );
  const describe = (uuid?: string, level: string | undefined = 'notice') =>
    new Promise<LiveBlockedPromptDetails>((resolve) =>
      service.describeLiveBlock({ reason: POLICY_REASON }, { uuid, level, sessionId: SESSION_ID }, resolve),
    );
  return { caseDir, sessionFile, append, service, describe, logLines };
}

const refusal = (text: string, uuid: string) => [enqueue(text, 1), dequeue(1.1), automaticNotice(2, uuid)];

test('an echoed prompt is described in the same tick, without the session file', () => {
  const { service } = setUp([], { onFindSessionFile: () => assert.fail('the session file must not be looked up') });
  const calls: LiveBlockedPromptDetails[] = [];
  service.describeLiveBlock({ reason: 'r', promptText: `my number ${FAKE_ID}` }, { level: 'warning', sessionId: SESSION_ID }, (details) => calls.push(details));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].automatic, false);
  assert.equal(calls[0].originKind, 'typed');
  assert.equal(calls[0].textSource, 'notice');
  assert.deepEqual(calls[0].suspects?.map(({ kind }) => kind), ['israeli-id']);
  assert.ok(calls[0].filePath && fs.existsSync(calls[0].filePath));
});

test('an automatic prompt is found by the notice uuid, with fragments and file', async () => {
  const { describe, logLines, caseDir } = setUp(refusal(REPORT, 'u1'));
  const details = await describe('u1');
  assert.equal(details.promptText, REPORT);
  assert.equal(details.originKind, 'task-notification');
  assert.equal(details.textSource, 'session-file');
  const [suspect] = details.suspects ?? [];
  assert.equal(suspect.match, FAKE_ID);
  const fileLines = fs.readFileSync(details.filePath ?? '', 'utf8').split('\n');
  const range = suspect.fileRange;
  assert.ok(range);
  assert.equal(fileLines[range.startLine - 1].slice(range.startColumn - 1, range.endColumn - 1), FAKE_ID);

  const log = logLines.join('\n');
  assert.match(log, /origin=task-notification length=\d+ hash=[0-9a-f]{8} file=yes suspects=\[israeli-id:1\]/);
  for (const secret of [FAKE_ID, 'טופל', caseDir, 'blocked_']) {
    assert.equal(log.includes(secret), false, 'no text, fragment or path in the log');
  }
});

test('the notice reaches the file only after the event: found on a later look', async () => {
  const { describe, append } = setUp([enqueue(REPORT, 1), dequeue(1.1)]);
  const pending = describe('late');
  setTimeout(() => append([automaticNotice(2, 'late')]), 60);
  assert.equal((await pending).promptText, REPORT);
});

test('only the uuid identifies a notice: otherwise the text is unavailable', async () => {
  // Everything else fits (same reason, one candidate, just now), but the uuid does not.
  const { describe } = setUp(refusal(REPORT, 'old'));
  const details = await describe('new');
  assert.equal(details.promptText, undefined);
  assert.equal(details.textSource, 'unavailable');
  assert.equal(details.automatic, true);
  assert.equal(details.filePath, undefined);
  // The notice is still missing while its queue records are already there.
  assert.equal((await setUp([enqueue(REPORT, 1), dequeue(1.1)]).describe('never-written')).textSource, 'unavailable');

  // Without a level (older CLI) nothing is looked up, with or without a uuid, and the origin is unknown.
  const olderCli = setUp(refusal(REPORT, 'u1'), { onFindSessionFile: () => assert.fail('nothing to look for') });
  const calls: LiveBlockedPromptDetails[] = [];
  for (const uuid of [undefined, 'u1']) {
    olderCli.service.describeLiveBlock({ reason: 'r' }, { uuid, sessionId: SESSION_ID }, (result) => calls.push(result));
  }
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(call.textSource, 'unavailable');
    assert.equal(call.automatic, false);
    assert.equal(call.originKind, 'unknown');
  }
});

test('two events in a row each get their own text', async () => {
  const second = taskReport('second report');
  const { describe } = setUp([...refusal(REPORT, 'u1'), enqueue(second, 30), dequeue(30.1), automaticNotice(31, 'u2')]);
  const [firstDetails, secondDetails] = await Promise.all([describe('u1'), describe('u2')]);
  assert.equal(firstDetails.promptText, REPORT);
  assert.equal(secondDetails.promptText, second);
});

test('over budget, or no session file: the bare notice, exactly once', async () => {
  const slow = setUp([], { timings: { budgetMs: 30, retryDelayMs: 100 } });
  let callCount = 0;
  await new Promise<void>((resolve) => {
    slow.service.describeLiveBlock({ reason: 'r' }, { uuid: 'u', level: 'notice', sessionId: SESSION_ID }, (details) => {
      callCount++;
      assert.equal(details.reason, 'r');
      assert.equal(details.textSource, 'unavailable');
      assert.equal(details.automatic, true);
      setTimeout(resolve, 150);
    });
  });
  assert.equal(callCount, 1);
  assert.equal((await setUp([], { noSessionFile: true }).describe('u')).textSource, 'unavailable');
});

test('an edited file keeps its link, but not the positions in it', async () => {
  const { describe } = setUp(refusal(REPORT, 'u1'));
  const first = await describe('u1');
  assert.ok(first.filePath && first.suspects?.[0].fileRange);
  fs.appendFileSync(first.filePath, 'x');
  const second = await describe('u1');
  assert.equal(second.filePath, first.filePath);
  assert.equal(second.suspects?.length, 1);
  assert.equal(second.suspects?.[0].fileRange, undefined);
});

test('with file saving off there is no file, everything else stays', async () => {
  const { describe, caseDir } = setUp(refusal(REPORT, 'u1'), { saveFile: false });
  const details = await describe('u1');
  assert.equal(details.promptText, REPORT);
  assert.equal(details.suspects?.length, 1);
  assert.equal(details.filePath, undefined);
  assert.equal(fs.existsSync(path.join(caseDir, 'storage')), false);
});

test('reopening the session shows the same text and the same file as live', async () => {
  const records = [userRecord('start', 0), assistantRecord('ok', 0.5), ...refusal(REPORT, 'u1'), typedNotice('typed one', 50)];
  const { describe, service, caseDir } = setUp(records);
  const live = await describe('u1');

  const readHistory = (includeBlockedPrompts: boolean) =>
    new ConversationReader().readSession(SESSION_ID, undefined, path.join(caseDir, 'config'), { includeBlockedPrompts });
  const messages = readHistory(true);
  service.enrichRestoredMessages(messages, SESSION_ID);
  const [automatic, typed] = messages.filter((message) => message.blocked);
  assert.deepEqual(automatic.content, [{ type: 'text', text: REPORT }]);
  assert.equal(automatic.source, 'auto-prompt');
  assert.equal(automatic.blocked?.automatic, true);
  assert.equal(automatic.blocked?.originKind, 'task-notification');
  assert.equal(automatic.blocked?.filePath, live.filePath);
  assert.deepEqual(automatic.blocked?.suspects, live.suspects);
  assert.equal(typed.source, 'input');
  assert.equal(typed.blocked?.originKind, 'typed');

  // A deleted file is written again.
  fs.rmSync(live.filePath ?? '');
  const reread = readHistory(true);
  service.enrichRestoredMessages(reread, SESSION_ID);
  assert.ok(fs.existsSync(reread.find((message) => message.blocked)?.blocked?.filePath ?? ''));

  // Readers that feed models get neither the text nor the bubble.
  const forModels = JSON.stringify(readHistory(false));
  assert.equal(forModels.includes(FAKE_ID), false);
  assert.equal(forModels.includes('blocked'), false);
});

test('a refusal whose text is ambiguous is restored without text, fragments or file', () => {
  const { service, caseDir } = setUp([enqueue('a', 1), enqueue('b', 2), toolResult(3), dequeue(8), automaticNotice(9)]);
  const messages = new ConversationReader().readSession(SESSION_ID, undefined, path.join(caseDir, 'config'), { includeBlockedPrompts: true });
  service.enrichRestoredMessages(messages, SESSION_ID);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].blocked?.textSource, 'unavailable');
  assert.equal(messages[0].blocked?.suspects, undefined);
  assert.equal(messages[0].blocked?.filePath, undefined);
});
