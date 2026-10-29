/**
 * Pure helpers for "Remote Control (Phone & Web)": turning on Claude Code's
 * Remote Control for a ClaUi chat tab's own CLI session, so the same
 * conversation continues in the Claude mobile app or at claude.ai/code.
 *
 * No `vscode` import here so everything is unit-testable under node --test.
 * Not to be confused with src/extension/remote-control/ (the MCP server that
 * lets local scripts drive ClaUi).
 */

/** Only links on this host are ever shown, opened or copied. */
const ALLOWED_URL_HOST = 'claude.ai';

/** Session titles longer than this are cut (the claude.ai session list truncates anyway). */
const MAX_SESSION_TITLE_LENGTH = 80;

/** Default tab titles ("ClaUi 3") say nothing about the chat; the CLI then titles the session from the conversation. */
const DEFAULT_TAB_TITLE_PATTERN = /^ClaUi \d+$/;

/**
 * Return the normalized https://claude.ai/code... URL, or null when
 * `candidate` is not a well-formed link on the allowed host and path.
 */
export function validateRemoteSessionUrl(candidate: unknown): string | null {
  if (typeof candidate !== 'string') {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(candidate.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.hostname !== ALLOWED_URL_HOST) {
    return null;
  }
  if (parsed.username || parsed.password || parsed.port) {
    return null;
  }
  // Path boundary: "/code" or "/code/..." only (not "/codexyz").
  if (parsed.pathname !== '/code' && !parsed.pathname.startsWith('/code/')) {
    return null;
  }
  return parsed.toString();
}

export interface RemoteControlLink {
  /** Link to this session at claude.ai/code (validated). */
  sessionUrl: string;
  /** Remote session id, passed back as reattach_session_id after a CLI respawn. */
  bridgeSessionId: string;
}

/**
 * Read the success payload of a `remote_control` control request:
 * `{ session_url, connect_url, environment_id, bridge_epoch, bridge_session_id }`.
 * Returns null when the link or id is missing or not a claude.ai/code link.
 */
export function parseRemoteControlResponse(response: unknown): RemoteControlLink | null {
  if (!response || typeof response !== 'object') {
    return null;
  }
  const payload = response as Record<string, unknown>;
  const sessionUrl = validateRemoteSessionUrl(payload.session_url);
  const bridgeSessionId = typeof payload.bridge_session_id === 'string' ? payload.bridge_session_id.trim() : '';
  if (!sessionUrl || !bridgeSessionId) {
    return null;
  }
  return { sessionUrl, bridgeSessionId };
}

/**
 * Title for the remote session: the tab's name when the user (or auto-naming)
 * gave it one, else undefined so the CLI titles it from the conversation.
 */
export function remoteSessionTitle(tabTitle: string | undefined): string | undefined {
  const title = (tabTitle ?? '').replace(/\s+/g, ' ').trim();
  if (!title || DEFAULT_TAB_TITLE_PATTERN.test(title)) {
    return undefined;
  }
  return title.slice(0, MAX_SESSION_TITLE_LENGTH);
}

/** Keep only timestamps inside the window (used to bound automatic recoveries). */
export function pruneOldTimestamps(timestamps: number[], now: number, windowMs: number): number[] {
  return timestamps.filter((timestamp) => now - timestamp < windowMs);
}
