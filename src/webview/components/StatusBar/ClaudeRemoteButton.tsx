import React, { useCallback, useRef, useState } from 'react';
import { useAppStore } from '../../state/store';
import { postToExtension } from '../../hooks/useClaudeStream';
import { useOutsideClick } from '../../hooks/useOutsideClick';
import type { ClaudeRemoteStateMessage } from '../../../extension/types/webview-messages';
import limeIconUrl from '../../assets/lime-icon.png';

/**
 * Remote Control (Phone & Web) status-bar button (lime icon) for THIS chat tab.
 *
 * Off: one click shares this chat's session with claude.ai/code and the Claude
 * app (the extension asks for a one-time confirmation). Any other state: the
 * click opens a popover with the session link, status and Turn off / Retry.
 * Hidden in tabs that cannot use it (Codex, bridge models, Happy).
 */

type RemoteStatus = ClaudeRemoteStateMessage['status'];

interface RemoteView {
  tooltip: string;
  title: string;
  detail: string;
  /** Dot color class; null = no dot (off). */
  dot: 'live' | 'busy' | 'paused' | 'error' | null;
}

const OFF_TOOLTIP =
  'Remote Control: continue THIS chat from your phone or claude.ai/code.\n' +
  'The same conversation syncs with the Claude app (Code tab); code keeps running on this computer.\n' +
  'Needs a claude.ai login (Pro, Max, Team or Enterprise).';

function describeState(status: RemoteStatus, error: string | null): RemoteView {
  switch (status) {
    case 'connecting':
      return { tooltip: 'Remote Control: connecting...', title: 'Connecting...', detail: 'Sharing this chat with claude.ai/code.', dot: 'busy' };
    case 'connected':
      return {
        tooltip: 'Remote Control is on: this chat continues on your phone - click for the link',
        title: 'This chat is on your phone',
        detail: 'Open the Claude app (Code tab) or claude.ai/code and pick this session, or use the link. Messages from there show up here too.',
        dot: 'live',
      };
    case 'reconnecting':
      return {
        tooltip: 'Remote Control: reconnecting the same session...',
        title: 'Reconnecting...',
        detail: 'The chat restarted or the connection dropped. Rejoining the same remote session.',
        dot: 'busy',
      };
    case 'offline':
      return {
        tooltip: 'Remote Control is paused: the chat process is not running',
        title: 'Paused',
        detail: error ?? 'The chat process is not running. Remote Control reconnects to the same session when the chat starts again.',
        dot: 'paused',
      };
    case 'disconnecting':
      return { tooltip: 'Remote Control: turning off...', title: 'Turning off...', detail: '', dot: 'busy' };
    case 'error':
      return {
        tooltip: 'Remote Control: not connected - click for details',
        title: 'Remote Control is not connected',
        detail: error ?? 'Something went wrong.',
        dot: 'error',
      };
    case 'off':
    default:
      return { tooltip: OFF_TOOLTIP, title: 'Remote Control', detail: '', dot: null };
  }
}

export const ClaudeRemoteButton: React.FC = () => {
  const remote = useAppStore((s) => s.claudeRemoteState);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);

  const closePopover = useCallback(() => setPopoverOpen(false), []);
  useOutsideClick('claude-remote', wrapperRef, popoverOpen, closePopover);

  if (!remote?.supported) {
    return null;
  }

  const status = remote.status;
  const view = describeState(status, remote.error);
  const sessionUrl = remote.sessionUrl;

  const handleButtonClick = () => {
    if (status === 'off') {
      postToExtension({ type: 'claudeRemoteEnable' });
      return;
    }
    setPopoverOpen((prev) => !prev);
  };

  const send = (type: 'claudeRemoteEnable' | 'claudeRemoteDisable' | 'claudeRemoteOpenLink' | 'claudeRemoteCopyLink', close: boolean) => {
    postToExtension({ type });
    if (close) setPopoverOpen(false);
  };

  const canTurnOff = status === 'connecting' || status === 'connected' || status === 'reconnecting' || status === 'offline';

  return (
    <div className="claude-remote-wrapper" ref={wrapperRef}>
      <button
        className={`claude-remote-btn claude-remote-btn--${status}`}
        onClick={handleButtonClick}
        data-tooltip={view.tooltip}
        aria-label={status === 'off' ? 'Turn on Remote Control for this chat' : `Remote Control: ${view.title}`}
        aria-expanded={status === 'off' ? undefined : popoverOpen}
      >
        <img className="claude-remote-icon" src={limeIconUrl} width={16} height={16} alt="" aria-hidden="true" draggable={false} />
        {view.dot && <span className={`claude-remote-dot claude-remote-dot--${view.dot}`} aria-hidden="true" />}
      </button>

      {popoverOpen && status !== 'off' && (
        <div className="claude-remote-popover" role="dialog" aria-label="Remote Control">
          <div className="claude-remote-popover-title">{view.title}</div>
          {view.detail && <div className="claude-remote-popover-detail">{view.detail}</div>}

          {sessionUrl && (
            <div className="claude-remote-popover-link" title={sessionUrl}>{sessionUrl}</div>
          )}

          <div className="claude-remote-popover-actions">
            {sessionUrl && (
              <button className="claude-remote-action claude-remote-action--primary" onClick={() => send('claudeRemoteOpenLink', true)}>
                Open in browser
              </button>
            )}
            {sessionUrl && (
              <button className="claude-remote-action" onClick={() => send('claudeRemoteCopyLink', false)}>
                Copy link
              </button>
            )}
            {(status === 'offline' || status === 'error') && (
              <button className="claude-remote-action claude-remote-action--primary" onClick={() => send('claudeRemoteEnable', true)}>
                {status === 'offline' ? 'Reconnect' : 'Retry'}
              </button>
            )}
            {canTurnOff && (
              <button className="claude-remote-action claude-remote-action--danger" onClick={() => send('claudeRemoteDisable', true)}>
                Turn off
              </button>
            )}
            {status === 'error' && (
              <button className="claude-remote-action" onClick={() => send('claudeRemoteDisable', true)}>
                Dismiss
              </button>
            )}
          </div>

          <div className="claude-remote-popover-note">
            Same conversation as this tab. Code runs on this computer; keep VS Code open.
          </div>
        </div>
      )}
    </div>
  );
};
