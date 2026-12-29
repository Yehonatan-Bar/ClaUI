import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import type { BlockedPromptFileRange, BlockedPromptSuspect } from '../types/webview-messages';
import type { BlockedPromptOriginKind } from '../process/promptBlock';
import { describeSuspectKind } from './blockedPromptSuspects';

/**
 * Saves the text of a refused prompt to a file the user can open.
 *
 * The files live in the extension's global storage, never in the workspace, so
 * they cannot be committed to git or picked up by a model that searches the
 * project. Layout: <storage>/blocked-prompts/<session id>/blocked_<time>_<hash8>.txt
 *
 * Nothing here may break the block notice: every failure means "no file".
 * No `vscode` import, so it can be unit-tested.
 */

export const BLOCKED_PROMPTS_DIR_NAME = 'blocked-prompts';
/** Files older than this are deleted. Showing a block again renews its file. */
export const BLOCKED_PROMPT_FILE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

const UNKNOWN_SESSION_DIR_NAME = 'unknown-session';
/** The refused text starts on the line after this one. No header line can equal it. */
const TEXT_DELIMITER_LINE = '----- refused text (verbatim) -----';
const FILE_NAME_PATTERN = /^blocked_[\d_-]+_[0-9a-f]{8}\.txt$/;

const ORIGIN_DESCRIPTIONS: Record<BlockedPromptOriginKind, string> = {
  typed: 'typed by the user',
  'task-notification': 'automatic (background task report)',
  'agent-message': 'automatic (message from another session)',
  'other-automatic': 'automatic',
  unknown: 'unknown (this Claude Code version did not report who submitted the prompt)',
};

export interface BlockedPromptFileInput {
  /** `<globalStorage>/blocked-prompts` */
  rootDir: string;
  sessionId?: string;
  workspacePath?: string;
  text: string;
  reason: string;
  originKind: BlockedPromptOriginKind;
  blockedAtMs: number;
  suspects: readonly BlockedPromptSuspect[];
}

export interface SavedBlockedPromptFile {
  filePath: string;
  /**
   * Lines before the refused text; add it to a line of the text to get the file
   * line. Undefined when the file was edited, so positions in it are not known.
   */
  headerLineCount: number | undefined;
}

export function getBlockedPromptsRoot(globalStoragePath: string): string {
  return path.join(globalStoragePath, BLOCKED_PROMPTS_DIR_NAME);
}

/** First 8 hex digits of the text's SHA-256: identifies a text in file names and logs. */
export function hashBlockedPromptText(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 8);
}

function sessionDirName(sessionId: string | undefined): string {
  return sessionId && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(sessionId) ? sessionId : UNKNOWN_SESSION_DIR_NAME;
}

function formatLocalTime(epochMs: number, timeSeparator: string): string {
  const date = new Date(epochMs);
  const pad = (value: number): string => String(value).padStart(2, '0');
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return `${day}${timeSeparator === ':' ? ' ' : '_'}${[date.getHours(), date.getMinutes(), date.getSeconds()].map(pad).join(timeSeparator)}`;
}

/** Offsets at which the lines of a text start, with the line breaks an editor recognizes. */
function computeLineStarts(text: string): number[] {
  const lineStarts = [0];
  for (const lineBreak of text.matchAll(/\r\n|\r|\n/g)) {
    lineStarts.push((lineBreak.index ?? 0) + lineBreak[0].length);
  }
  return lineStarts;
}

function locateOffset(lineStarts: readonly number[], offset: number): { line: number; column: number } {
  let low = 0;
  let high = lineStarts.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (lineStarts[middle] <= offset) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return { line: low + 1, column: offset - lineStarts[low] + 1 };
}

/**
 * Turn offsets in the refused text into editor positions in the file. Lines and
 * columns are used rather than offsets because the editor normalizes line
 * endings, which would shift every offset of a text with CRLF breaks.
 */
export function toFileRanges(
  text: string,
  fragments: ReadonlyArray<{ start: number; end: number }>,
  headerLineCount: number,
): BlockedPromptFileRange[] {
  const lineStarts = computeLineStarts(text);
  return fragments.map((fragment) => {
    const start = locateOffset(lineStarts, fragment.start);
    const end = locateOffset(lineStarts, fragment.end);
    return {
      startLine: start.line + headerLineCount,
      startColumn: start.column,
      endLine: end.line + headerLineCount,
      endColumn: end.column,
    };
  });
}

function toSingleLine(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function buildHeaderLines(input: BlockedPromptFileInput): string[] {
  const reasonLines = input.reason.split(/\r\n|\r|\n/).map((line) => `  ${line}`.trimEnd());
  const lines = [
    'This prompt was refused by a UserPromptSubmit hook and was not sent to the model.',
    `Blocked at: ${formatLocalTime(input.blockedAtMs, ':')}`,
    `Session: ${toSingleLine(input.sessionId ?? '') || 'unknown'}`,
    `Workspace: ${toSingleLine(input.workspacePath ?? '') || 'none'}`,
    `Origin: ${ORIGIN_DESCRIPTIONS[input.originKind]}`,
    `Length: ${input.text.length} characters`,
    'Reason given by the hook:',
    ...reasonLines,
    'Locally suspected fragments (a local guess; the policy does not report what triggered the block):',
  ];
  if (input.suspects.length === 0) {
    lines.push('  (none found)');
  } else {
    // One line per suspect plus the delimiter: the final count is known up front,
    // so the positions written here are positions in this very file.
    const headerLineCount = lines.length + input.suspects.length + 1;
    toFileRanges(input.text, input.suspects, headerLineCount).forEach((range, index) => {
      const lastColumn = Math.max(1, range.endColumn - 1);
      const position =
        range.startLine === range.endLine
          ? `line ${range.startLine}, col ${range.startColumn}-${lastColumn}`
          : `line ${range.startLine}, col ${range.startColumn} to line ${range.endLine}, col ${lastColumn}`;
      lines.push(`  ${position}: ${describeSuspectKind(input.suspects[index].kind)}`);
    });
  }
  lines.push(TEXT_DELIMITER_LINE);
  return lines;
}

/** Header length of an existing file, or undefined when it does not hold exactly this text. */
function readHeaderLineCount(filePath: string, text: string): number | undefined {
  const fileContent = fs.readFileSync(filePath, 'utf8');
  const delimiterWithBreaks = `\n${TEXT_DELIMITER_LINE}\n`;
  const delimiterIndex = fileContent.indexOf(delimiterWithBreaks);
  if (delimiterIndex < 0) {
    return undefined;
  }
  const textStart = delimiterIndex + delimiterWithBreaks.length;
  // Compare as stored: a lone surrogate becomes U+FFFD when written as UTF-8.
  if (fileContent.slice(textStart) !== Buffer.from(text, 'utf8').toString('utf8')) {
    return undefined;
  }
  return fileContent.slice(0, textStart).split('\n').length - 1;
}

function isInside(parentPath: string, childPath: string): boolean {
  const relativePath = path.relative(parentPath, childPath);
  return relativePath !== '' && !relativePath.startsWith('..') && !path.isAbsolute(relativePath);
}

/** lstat does not follow links: a link or junction to a folder is not a directory here. */
function isRealFolder(folderPath: string): boolean {
  return fs.lstatSync(folderPath).isDirectory();
}

/**
 * Create or accept the folder of one session. Refused text must not be written
 * anywhere else, so a link (or junction) in place of the folder or of the root,
 * or a folder whose real path is outside the root, is refused.
 */
function prepareSessionDir(rootDir: string, sessionId: string | undefined): string | undefined {
  fs.mkdirSync(rootDir, { recursive: true });
  if (!isRealFolder(rootDir)) {
    return undefined;
  }
  const sessionDir = path.join(rootDir, sessionDirName(sessionId));
  try {
    fs.mkdirSync(sessionDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
      throw error;
    }
  }
  return isRealFolder(sessionDir) && isInside(fs.realpathSync(rootDir), fs.realpathSync(sessionDir)) ? sessionDir : undefined;
}

/**
 * The file saved for this text earlier, found by the hash in its name. The user
 * may have edited it (auto-save, a stray key): it is still the file to link to,
 * and it is never overwritten. An unchanged one is preferred. Links are never
 * read or touched.
 */
function findReusableFile(sessionDir: string, fileNameEnding: string, text: string): SavedBlockedPromptFile | undefined {
  let found: SavedBlockedPromptFile | undefined;
  for (const name of fs.readdirSync(sessionDir)) {
    const filePath = path.join(sessionDir, name);
    if (!name.endsWith(fileNameEnding) || !FILE_NAME_PATTERN.test(name) || !fs.lstatSync(filePath).isFile()) {
      continue;
    }
    const headerLineCount = readHeaderLineCount(filePath, text);
    if (!found || headerLineCount !== undefined) {
      found = { filePath, headerLineCount };
    }
    if (headerLineCount !== undefined) {
      break;
    }
  }
  if (found) {
    // The chat links to it again, so its retention period starts over.
    const now = new Date();
    fs.utimesSync(found.filePath, now, now);
  }
  return found;
}

/** Write a file that must not exist yet; false when the name is taken (also by a link). */
function writeNewFile(filePath: string, content: string): boolean {
  let fileDescriptor: number;
  try {
    fileDescriptor = fs.openSync(filePath, 'wx');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      return false;
    }
    throw error;
  }
  try {
    fs.writeFileSync(fileDescriptor, content, 'utf8');
  } catch (error) {
    // Half a file would block its name for the next attempt.
    fs.closeSync(fileDescriptor);
    fs.rmSync(filePath, { force: true });
    throw error;
  }
  fs.closeSync(fileDescriptor);
  return true;
}

/**
 * Write the refused text to its file, or reuse the file that already holds it:
 * a block seen live and the same block restored later share one file. A link in
 * the way means "no file".
 */
export function saveBlockedPromptFile(input: BlockedPromptFileInput): SavedBlockedPromptFile | undefined {
  try {
    const sessionDir = prepareSessionDir(input.rootDir, input.sessionId);
    if (!sessionDir) {
      return undefined;
    }
    const fileNameEnding = `_${hashBlockedPromptText(input.text)}.txt`;
    const existingFile = findReusableFile(sessionDir, fileNameEnding, input.text);
    if (existingFile) {
      return existingFile;
    }
    const filePath = path.join(sessionDir, `blocked_${formatLocalTime(input.blockedAtMs, '-')}${fileNameEnding}`);
    const headerLines = buildHeaderLines(input);
    if (writeNewFile(filePath, `${headerLines.join('\n')}\n${input.text}`)) {
      return { filePath, headerLineCount: headerLines.length };
    }
    // Another window may have written the same block just now.
    return findReusableFile(sessionDir, fileNameEnding, input.text);
  } catch {
    return undefined;
  }
}

/** Delete expired files and the session folders they leave empty. Never throws. */
export async function pruneBlockedPromptFiles(
  rootDir: string,
  now: number = Date.now(),
  maxAgeMs: number = BLOCKED_PROMPT_FILE_RETENTION_MS,
): Promise<number> {
  let removedCount = 0;
  let sessionDirs: fs.Dirent[];
  try {
    if (!isRealFolder(rootDir)) {
      return 0;
    }
    sessionDirs = await fs.promises.readdir(rootDir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const sessionDir of sessionDirs) {
    if (!sessionDir.isDirectory()) continue;
    const sessionDirPath = path.join(rootDir, sessionDir.name);
    let removedHere = 0;
    try {
      for (const fileName of await fs.promises.readdir(sessionDirPath)) {
        if (!FILE_NAME_PATTERN.test(fileName)) continue;
        const filePath = path.join(sessionDirPath, fileName);
        try {
          if (now - (await fs.promises.lstat(filePath)).mtimeMs > maxAgeMs) {
            await fs.promises.rm(filePath, { force: true });
            removedHere++;
          }
        } catch {
          // In use or already gone: try again next time.
        }
      }
      if ((await fs.promises.readdir(sessionDirPath)).length === 0) {
        await fs.promises.rmdir(sessionDirPath);
      }
    } catch {
      // Folder in use, already gone, or filled again meanwhile.
    }
    removedCount += removedHere;
  }
  return removedCount;
}

/**
 * Resolve a path the webview asked to open. Returns it only when it really is a
 * file name of ours inside the blocked-prompts folder (symbolic links
 * followed), 'missing' when it would be allowed but does not exist, and null
 * for anything else.
 */
export function resolveBlockedPromptFile(rootDir: string, requestedPath: unknown): string | 'missing' | null {
  if (typeof requestedPath !== 'string' || !path.isAbsolute(requestedPath)) {
    return null;
  }
  const resolvedPath = path.resolve(requestedPath);
  if (!isInside(path.resolve(rootDir), resolvedPath) || !FILE_NAME_PATTERN.test(path.basename(resolvedPath))) {
    return null;
  }
  try {
    if (!isRealFolder(rootDir)) {
      return null;
    }
    const realPath = fs.realpathSync(resolvedPath);
    return isInside(fs.realpathSync(rootDir), realPath) && fs.statSync(realPath).isFile() ? realPath : null;
  } catch {
    return 'missing';
  }
}
