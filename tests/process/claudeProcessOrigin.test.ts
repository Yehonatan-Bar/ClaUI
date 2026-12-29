/**
 * ClaudeProcessManager against a real child process (a stub CLI): what it
 * records about how a process was started, and how it treats a late exit and
 * late output.
 * SessionTab.switchModel() relies on both to keep the conversation.
 */
import { after, before, test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import type { ChildProcess } from 'node:child_process';
import Module from 'node:module';
import * as os from 'node:os';
import * as path from 'node:path';
import type { ClaudeProcessManager as ManagerType, ProcessExitInfo } from '../../src/extension/process/ClaudeProcessManager';

// Like the real CLI in pipe mode: stays silent until the first user message,
// then reports its session id with system/init. Exits when stdin closes, so no
// stub outlives the test even if taskkill fails on an overloaded machine.
const STUB_CLI = `
const lines = require('node:readline').createInterface({ input: process.stdin });
const resumeAt = process.argv.indexOf('--resume');
lines.on('line', (line) => {
  if (JSON.parse(line).type !== 'user') return;
  const id = resumeAt > 0 && !process.argv.includes('--fork-session') ? process.argv[resumeAt + 1] : 'new-session';
  console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: id }));
});
lines.on('close', () => setTimeout(() => process.exit(0), 300));
`;

type ModuleLoader = { _load: (request: string, ...rest: unknown[]) => unknown };
const loader = Module as unknown as ModuleLoader;
const originalLoad = loader._load;
const vscodeStub = {
  workspace: {
    workspaceFolders: undefined,
    getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }),
  },
};

let stubDir = '';
let Manager: typeof ManagerType;
const running: ManagerType[] = [];

before(() => {
  stubDir = fs.mkdtempSync(path.join(os.tmpdir(), 'claui-process-origin-test-'));
  fs.writeFileSync(path.join(stubDir, 'stub-cli.js'), STUB_CLI);
  loader._load = function (request: string, ...rest: unknown[]) {
    return request === 'vscode' ? vscodeStub : originalLoad.call(this, request, ...rest);
  };
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  Manager = require('../../src/extension/process/ClaudeProcessManager').ClaudeProcessManager;
});

after(() => {
  loader._load = originalLoad;
  running.forEach((manager) => manager.stop());
  fs.rmSync(stubDir, { recursive: true, force: true });
});

function createManager(): ManagerType {
  const context = { secrets: { get: async () => undefined }, globalStorageUri: { fsPath: stubDir } };
  const manager = new Manager(context as never);
  running.push(manager);
  return manager;
}

function startOptions(extra: Record<string, unknown> = {}) {
  // Not stubDir as cwd: a process that is still exiting would lock it on Windows.
  return { cliPathOverride: `node "${path.join(stubDir, 'stub-cli.js')}"`, cwd: os.tmpdir(), ...extra };
}

function nextExit(manager: ManagerType): Promise<ProcessExitInfo> {
  return new Promise((resolve) => manager.once('exit', resolve));
}

test('a resumed process carries a conversation before any prompt, and its id is not reported yet', { timeout: 30_000 }, async () => {
  const manager = createManager();
  assert.equal(manager.conversationOrigin, null);
  await manager.start(startOptions({ resume: 'old-session' }));
  assert.deepEqual(manager.conversationOrigin, { resumeSessionId: 'old-session', fork: false, promptSent: false });
  assert.equal(manager.currentSessionId, null);
});

test('the control handshake is not a prompt; a user message is, and it brings the session id', { timeout: 30_000 }, async () => {
  const manager = createManager();
  await manager.start(startOptions());
  assert.deepEqual(manager.conversationOrigin, { resumeSessionId: null, fork: false, promptSent: false });

  const reported = new Promise((resolve) => manager.once('event', resolve));
  manager.sendUserMessage('hello');
  assert.equal(manager.conversationOrigin?.promptSent, true);
  await reported;
  assert.equal(manager.currentSessionId, 'new-session');
});

test('a fork is recorded with its parent, and every start resets the record', { timeout: 30_000 }, async () => {
  const manager = createManager();
  await manager.start(startOptions({ resume: 'parent', fork: true }));
  assert.deepEqual(manager.conversationOrigin, { resumeSessionId: 'parent', fork: true, promptSent: false });
  await manager.start(startOptions());
  assert.deepEqual(manager.conversationOrigin, { resumeSessionId: null, fork: false, promptSent: false });
});

test('the exit of a replaced process is marked superseded; a final stop is not', { timeout: 30_000 }, async () => {
  const manager = createManager();
  await manager.start(startOptions({ resume: 'old-session' }));
  const replacedExit = nextExit(manager);
  await manager.start(startOptions({ resume: 'old-session' }));
  assert.equal((await replacedExit).superseded, true);

  const finalExit = nextExit(manager);
  manager.stop();
  assert.equal((await finalExit).superseded, false);
});

test('late output counts after a stop, and is dropped once a newer process was spawned', { timeout: 30_000 }, async () => {
  const manager = createManager();
  const reported: string[] = [];
  manager.on('event', (event: { subtype?: string }) => reported.push(String(event.subtype)));
  const currentChild = () => (manager as unknown as { process: ChildProcess }).process;
  // Delivered on the child's own stream, so the order does not depend on how fast the kill works.
  const deliver = (child: ChildProcess, text: string) => child.stdout!.emit('data', Buffer.from(text));
  const resultLine = (subtype: string) => `${JSON.stringify({ type: 'result', subtype })}\n`;

  await manager.start(startOptions());
  const firstChild = currentChild();
  const firstExit = nextExit(manager);
  manager.stop();
  deliver(firstChild, resultLine('after-stop'));
  await firstExit;
  deliver(firstChild, resultLine('after-exit'));
  assert.deepEqual(reported, ['after-stop', 'after-exit']);

  await manager.start(startOptions());
  const [newLineStart, newLineEnd] = [resultLine('current').slice(0, 10), resultLine('current').slice(10)];
  deliver(currentChild(), newLineStart);
  deliver(firstChild, resultLine('superseded')); // must not cut into the new process's half line either
  deliver(currentChild(), newLineEnd);
  assert.deepEqual(reported, ['after-stop', 'after-exit', 'current']);
});
