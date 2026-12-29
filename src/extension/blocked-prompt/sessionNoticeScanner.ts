import * as fs from 'fs';
import { readPromptBlockNoticeIdentity } from '../process/promptBlock';
import { BlockedPromptRecoveryIndex, type BlockedPromptRecovery } from './blockedPromptRecovery';

/**
 * Reads a session file for the live path. The file can be tens of MB and is
 * still being written, so it is streamed line by line through the recovery
 * index, and a second read continues where the first one stopped.
 */

/** A block notice found in the session file, with the text recovered for it. */
export interface SessionFileNotice {
  uuid?: string;
  timestampMs: number;
  recovery: BlockedPromptRecovery;
}

const READ_CHUNK_BYTES = 1024 * 1024;
const LINE_FEED = 0x0a;

export class SessionNoticeScanner {
  readonly notices: SessionFileNotice[] = [];
  private readonly index = new BlockedPromptRecoveryIndex();
  /** Everything before this offset was read as complete lines. */
  private consumedBytes = 0;

  constructor(private readonly sessionFilePath: string) {}

  /** Read what was added since the last call. Stops early when `isCancelled` turns true. */
  async readNewRecords(isCancelled: () => boolean): Promise<void> {
    const file = await fs.promises.open(this.sessionFilePath, 'r');
    try {
      let pendingChunks: Buffer[] = [];
      let readPosition = this.consumedBytes;
      while (!isCancelled()) {
        const chunk = Buffer.allocUnsafe(READ_CHUNK_BYTES);
        const { bytesRead } = await file.read(chunk, 0, READ_CHUNK_BYTES, readPosition);
        if (bytesRead === 0) {
          break;
        }
        readPosition += bytesRead;

        // Lines are cut on bytes, so a multi-byte character is never split.
        let lineStart = 0;
        let lineEnd = chunk.subarray(0, bytesRead).indexOf(LINE_FEED);
        while (lineEnd >= 0) {
          pendingChunks.push(chunk.subarray(lineStart, lineEnd));
          const lineBytes = pendingChunks.length === 1 ? pendingChunks[0] : Buffer.concat(pendingChunks);
          pendingChunks = [];
          this.consumedBytes += lineBytes.length + 1;
          this.addLine(lineBytes.toString('utf8'));
          lineStart = lineEnd + 1;
          lineEnd = chunk.subarray(0, bytesRead).indexOf(LINE_FEED, lineStart);
        }
        // An unfinished last line is not consumed; the next call reads it again.
        if (lineStart < bytesRead) {
          pendingChunks.push(chunk.subarray(lineStart, bytesRead));
        }
      }
    } finally {
      await file.close();
    }
  }

  private addLine(line: string): void {
    let record: unknown;
    try {
      record = JSON.parse(line);
    } catch {
      return;
    }
    const recovery = this.index.add(record);
    if (!recovery) {
      return;
    }
    const timestamp = (record as { timestamp?: unknown }).timestamp;
    this.notices.push({
      uuid: readPromptBlockNoticeIdentity(record).uuid,
      timestampMs: typeof timestamp === 'string' ? Date.parse(timestamp) : NaN,
      recovery,
    });
  }
}
