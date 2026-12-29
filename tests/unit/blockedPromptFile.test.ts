import { test, before, after } from 'node:test';
import * as assert from 'node:assert/strict';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  BLOCKED_PROMPT_FILE_RETENTION_MS,
  getBlockedPromptsRoot,
  pruneBlockedPromptFiles,
  resolveBlockedPromptFile,
  saveBlockedPromptFile,
  toFileRanges,
  type BlockedPromptFileInput,
} from '../../src/extension/blocked-prompt/blockedPromptFile';
import { findBlockedPromptSuspects } from '../../src/extension/blocked-prompt/blockedPromptSuspects';

const FAKE_ID = '123456782';
const REFUSED_TEXT = `שורה ראשונה\r\nשורה שנייה\nמספר ${FAKE_ID} כאן\nאחרונה dana@company.test`;

let storageDir: string;
let rootDir: string;

before(() => {
  storageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'claui-blocked-file-'));
  rootDir = getBlockedPromptsRoot(storageDir);
});

after(() => fs.rmSync(storageDir, { recursive: true, force: true }));

const save = (overrides: Partial<BlockedPromptFileInput> = {}) => {
  const text = overrides.text ?? REFUSED_TEXT;
  return saveBlockedPromptFile({
    rootDir,
    sessionId: 'session-1',
    workspacePath: 'C:\\work\\demo',
    text,
    reason: 'Blocked by "Example Policy".\n----- refused text (verbatim) -----\nAsk for approval.',
    originKind: 'task-notification',
    blockedAtMs: new Date(2026, 10, 2, 9, 5, 7).getTime(),
    suspects: findBlockedPromptSuspects(text),
    ...overrides,
  });
};

/** The text an editor selects for a 1-based range with an exclusive end. */
const selectInFile = (filePath: string, line: number, startColumn: number, endColumn: number) =>
  fs.readFileSync(filePath, 'utf8').split(/\r\n|\r|\n/)[line - 1].slice(startColumn - 1, endColumn - 1);

test('file name, header and verbatim text', () => {
  const saved = save();
  assert.ok(saved);
  const hash8 = crypto.createHash('sha256').update(REFUSED_TEXT).digest('hex').slice(0, 8);
  assert.equal(saved.filePath, path.join(rootDir, 'session-1', `blocked_2026-11-02_09-05-07_${hash8}.txt`));

  const content = fs.readFileSync(saved.filePath, 'utf8');
  assert.ok(content.endsWith(`\n${REFUSED_TEXT}`));
  const header = content.slice(0, content.length - REFUSED_TEXT.length);
  for (const expected of ['refused by a UserPromptSubmit hook', 'was not sent to the model', '2026-11-02 09:05:07', 'session-1', 'C:\\work\\demo', 'background task report', `${REFUSED_TEXT.length} characters`, 'Example Policy']) {
    assert.ok(header.includes(expected), expected);
  }
  assert.equal(header.includes(FAKE_ID), false, 'no fragment text in the header');
  assert.equal(header.includes('dana'), false);
});

test('header positions and click ranges point at the fragments in the file itself', () => {
  const saved = save();
  assert.ok(saved);
  const suspects = findBlockedPromptSuspects(REFUSED_TEXT);
  const listed = [...fs.readFileSync(saved.filePath, 'utf8').matchAll(/^ {2}line (\d+), col (\d+)-(\d+): (.+)$/gm)];
  assert.equal(listed.length, 2);
  listed.forEach(([, line, firstColumn, lastColumn], index) => {
    assert.equal(selectInFile(saved.filePath, Number(line), Number(firstColumn), Number(lastColumn) + 1), suspects[index].match);
  });
  toFileRanges(REFUSED_TEXT, suspects, saved.headerLineCount).forEach((range, index) => {
    assert.equal(selectInFile(saved.filePath, range.startLine, range.startColumn, range.endColumn), suspects[index].match);
  });
});

test('a fragment over several lines, and no fragments at all', () => {
  assert.deepEqual(toFileRanges('ab\ncd\nef', [{ start: 1, end: 7 }], 10), [{ startLine: 11, startColumn: 2, endLine: 13, endColumn: 2 }]);
  const saved = save({ text: 'nothing special', sessionId: 'session-none' });
  assert.ok(saved && fs.readFileSync(saved.filePath, 'utf8').includes('(none found)'));
});

test('the same text in the same session reuses its file and renews its retention', () => {
  const first = save({ sessionId: 'session-reuse' });
  assert.ok(first);
  const oldTime = new Date(Date.now() - 29 * 24 * 3600 * 1000);
  fs.utimesSync(first.filePath, oldTime, oldTime);
  const second = save({ sessionId: 'session-reuse', blockedAtMs: Date.now(), suspects: [] });
  assert.deepEqual(second, first, 'same file, and the header length of the file that exists');
  assert.equal(fs.readdirSync(path.dirname(first.filePath)).length, 1);
  assert.ok(Date.now() - fs.statSync(first.filePath).mtimeMs < 60_000);
  assert.notEqual(save({ sessionId: 'session-other' })?.filePath, first.filePath);
});

test('an unusable session id cannot leave the folder', () => {
  for (const sessionId of [undefined, '', '..', '../../evil', 'a/b']) {
    const saved = save({ sessionId });
    assert.ok(saved);
    assert.equal(path.dirname(saved.filePath), path.join(rootDir, 'unknown-session'));
  }
});

test('a storage failure means no file, not an exception', () => {
  const fileInTheWay = path.join(storageDir, 'not-a-folder');
  fs.writeFileSync(fileInTheWay, 'x');
  assert.equal(save({ rootDir: fileInTheWay }), undefined);
});

test('pruning removes expired files and empty folders only', async () => {
  const pruneRoot = path.join(storageDir, 'prune');
  const expired = save({ rootDir: pruneRoot, sessionId: 'old' });
  const kept = save({ rootDir: pruneRoot, sessionId: 'mixed' });
  const expiredInMixed = save({ rootDir: pruneRoot, sessionId: 'mixed', text: 'another text' });
  assert.ok(expired && kept && expiredInMixed);
  const oldTime = new Date(Date.now() - BLOCKED_PROMPT_FILE_RETENTION_MS - 60_000);
  [expired, expiredInMixed].forEach(({ filePath }) => fs.utimesSync(filePath, oldTime, oldTime));

  assert.equal(await pruneBlockedPromptFiles(pruneRoot), 2);
  assert.deepEqual(fs.readdirSync(pruneRoot), ['mixed']);
  assert.deepEqual(fs.readdirSync(path.join(pruneRoot, 'mixed')), [path.basename(kept.filePath)]);
  assert.equal(await pruneBlockedPromptFiles(path.join(storageDir, 'does-not-exist')), 0);
});

test('only existing files of ours inside the folder can be opened', () => {
  const saved = save({ sessionId: 'session-open' });
  assert.ok(saved);
  assert.equal(resolveBlockedPromptFile(rootDir, saved.filePath), fs.realpathSync(saved.filePath));

  const name = path.basename(saved.filePath);
  const outsideFile = path.join(storageDir, name);
  fs.copyFileSync(saved.filePath, outsideFile);
  const siblingDir = `${rootDir}-evil`;
  fs.mkdirSync(siblingDir);
  fs.copyFileSync(saved.filePath, path.join(siblingDir, name));
  const foreignFile = path.join(path.dirname(saved.filePath), 'notes.txt');
  fs.writeFileSync(foreignFile, 'x');
  for (const refused of [
    outsideFile, path.join(siblingDir, name), `${rootDir}${path.sep}..${path.sep}${name}`, foreignFile, rootDir,
    `blocked-prompts/${name}`, '', undefined, 42, { path: saved.filePath },
  ]) {
    assert.equal(resolveBlockedPromptFile(rootDir, refused), null, String(refused));
  }

  fs.rmSync(saved.filePath);
  assert.equal(resolveBlockedPromptFile(rootDir, saved.filePath), 'missing');
});

test('a link inside the folder that leads outside is refused', (context) => {
  const outsideDir = path.join(storageDir, 'outside');
  fs.mkdirSync(outsideDir);
  const name = 'blocked_2026-11-02_09-05-07_0123abcd.txt';
  fs.writeFileSync(path.join(outsideDir, name), 'x');
  fs.mkdirSync(rootDir, { recursive: true });
  try {
    fs.symlinkSync(outsideDir, path.join(rootDir, 'linked'), 'junction');
  } catch {
    context.skip('links cannot be created here');
    return;
  }
  assert.equal(resolveBlockedPromptFile(rootDir, path.join(rootDir, 'linked', name)), null);
});

/** Create a link, or skip the test when this machine does not allow it. */
const linkOrSkip = (context: { skip(message: string): void }, target: string, linkPath: string, type: 'junction' | 'file'): boolean => {
  try {
    fs.symlinkSync(target, linkPath, type);
    return true;
  } catch {
    context.skip('links cannot be created here');
    return false;
  }
};

test('a session folder that is a link is never written to, read or touched', (context) => {
  const linkedRoot = path.join(storageDir, 'linked-root');
  const elsewhere = path.join(storageDir, 'elsewhere');
  const inRoot = save({ rootDir: linkedRoot, sessionId: 'real-session' });
  assert.ok(inRoot);
  // The folder behind the link already holds this very text: it must not be reused either.
  fs.mkdirSync(elsewhere);
  const planted = path.join(elsewhere, path.basename(inRoot.filePath));
  fs.copyFileSync(inRoot.filePath, planted);
  const oldTime = new Date('2026-01-01T00:00:00Z');
  fs.utimesSync(planted, oldTime, oldTime);

  if (!linkOrSkip(context, elsewhere, path.join(linkedRoot, 'evil-session'), 'junction')) return;
  assert.equal(save({ rootDir: linkedRoot, sessionId: 'evil-session' }), undefined);
  assert.equal(save({ rootDir: linkedRoot, sessionId: 'evil-session', text: 'other text' }), undefined);
  assert.deepEqual(fs.readdirSync(elsewhere), [path.basename(planted)]);
  assert.equal(fs.statSync(planted).mtimeMs, oldTime.getTime());

  // A link to another session's folder inside the root is refused as well.
  if (!linkOrSkip(context, path.dirname(inRoot.filePath), path.join(linkedRoot, 'inner-link'), 'junction')) return;
  assert.equal(save({ rootDir: linkedRoot, sessionId: 'inner-link' }), undefined);
});

test('a target file that is a link is neither followed nor overwritten', (context) => {
  const saved = save({ sessionId: 'session-link-file' });
  assert.ok(saved);
  const outsideFile = path.join(storageDir, 'outside-target.txt');
  fs.renameSync(saved.filePath, outsideFile);
  const contentBefore = fs.readFileSync(outsideFile, 'utf8');
  try {
    fs.symlinkSync(outsideFile, saved.filePath, 'file');
  } catch {
    // Windows allows file links only with a privilege; a junction needs none and is a link all the same.
    if (!linkOrSkip(context, path.dirname(saved.filePath), saved.filePath, 'junction')) return;
  }
  assert.equal(save({ sessionId: 'session-link-file' }), undefined);
  assert.equal(fs.readFileSync(outsideFile, 'utf8'), contentBefore);
});

test('an edited file is linked again and never overwritten; an unchanged one is preferred', () => {
  const saved = save({ sessionId: 'session-edited' });
  assert.ok(saved);
  fs.writeFileSync(saved.filePath, 'changed by the user');
  assert.deepEqual(save({ sessionId: 'session-edited' }), { filePath: saved.filePath, headerLineCount: undefined });
  assert.equal(fs.readFileSync(saved.filePath, 'utf8'), 'changed by the user');

  const pristine = save({ sessionId: 'session-pristine', blockedAtMs: new Date(2026, 10, 3).getTime() });
  assert.ok(pristine);
  fs.copyFileSync(pristine.filePath, path.join(path.dirname(saved.filePath), path.basename(pristine.filePath)));
  const preferred = save({ sessionId: 'session-edited' });
  assert.equal(path.basename(preferred?.filePath ?? ''), path.basename(pristine.filePath));
  assert.equal(preferred?.headerLineCount, pristine.headerLineCount);
});

test('a folder with the name of the file means no file', () => {
  const saved = save({ sessionId: 'session-taken' });
  assert.ok(saved);
  fs.rmSync(saved.filePath);
  fs.mkdirSync(saved.filePath);
  assert.equal(save({ sessionId: 'session-taken' }), undefined);
});

test('a root folder that is a link is refused for writing, opening and pruning', async (context) => {
  const realRoot = path.join(storageDir, 'root-behind-link');
  const saved = save({ rootDir: realRoot, sessionId: 'session-1' });
  assert.ok(saved);
  const linkedRoot = path.join(storageDir, 'root-link');
  if (!linkOrSkip(context, realRoot, linkedRoot, 'junction')) return;
  const oldTime = new Date('2026-01-01T00:00:00Z');
  fs.utimesSync(saved.filePath, oldTime, oldTime);

  assert.equal(save({ rootDir: linkedRoot, sessionId: 'session-1' }), undefined);
  assert.equal(save({ rootDir: linkedRoot, sessionId: 'session-2' }), undefined);
  assert.deepEqual(fs.readdirSync(realRoot), ['session-1']);
  assert.equal(resolveBlockedPromptFile(linkedRoot, path.join(linkedRoot, 'session-1', path.basename(saved.filePath))), null);
  assert.equal(await pruneBlockedPromptFiles(linkedRoot), 0);
  assert.equal(fs.statSync(saved.filePath).mtimeMs, oldTime.getTime());
});

test('the header says so when the origin is unknown', () => {
  const saved = save({ sessionId: 'session-unknown', originKind: 'unknown' });
  const content = fs.readFileSync(saved?.filePath ?? '', 'utf8');
  assert.match(content, /^Origin: unknown/m);
  assert.equal(content.includes('typed by the user'), false);
});
