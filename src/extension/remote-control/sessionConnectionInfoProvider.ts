/**
 * Process-wide hook between chat tabs and RemoteControlService for the session
 * connection card (the "!" button above the prompt enhancer).
 *
 * Tabs answer the webview's `getSessionConnectionInfo` request through
 * `sessionConnectionInfoMessage(tabId)`; RemoteControlService installs the
 * builder at construction and removes it on dispose. Like remoteControlTap,
 * this keeps the tab classes free of a direct service dependency. No vscode import.
 */

import type { SessionConnectionInfo } from '../../remote-control-shared/sessionConnectionGuide';
import type { SessionConnectionInfoMessage } from '../types/webview-messages';

export type SessionConnectionInfoBuilder = (tabId: string) => SessionConnectionInfo | null;

let currentBuilder: SessionConnectionInfoBuilder | null = null;

/** Install (or with null, remove) the builder. Called by RemoteControlService. */
export function setSessionConnectionInfoBuilder(builder: SessionConnectionInfoBuilder | null): void {
  currentBuilder = builder;
}

/** The reply a tab posts to its webview. Never throws: failures become an `error` text. */
export function sessionConnectionInfoMessage(tabId: string): SessionConnectionInfoMessage {
  if (!currentBuilder) {
    return { type: 'sessionConnectionInfo', info: null, error: 'Remote Control is not available in this window.' };
  }
  try {
    const info = currentBuilder(tabId);
    return info
      ? { type: 'sessionConnectionInfo', info }
      : { type: 'sessionConnectionInfo', info: null, error: 'This tab is not known to Remote Control.' };
  } catch (err) {
    return {
      type: 'sessionConnectionInfo',
      info: null,
      error: `Could not build the connection details: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
