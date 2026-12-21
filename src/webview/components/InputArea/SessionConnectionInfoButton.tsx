import React, { useCallback, useEffect, useRef, useState } from 'react';
import { postToExtension } from '../../hooks/useClaudeStream';
import { useOutsideClick } from '../../hooks/useOutsideClick';
import type { SessionConnectionInfo } from '../../../remote-control-shared/sessionConnectionGuide';

/** How long to wait for the extension's reply before showing an error (e.g. tab kinds that do not answer). */
const REPLY_TIMEOUT_MS = 5000;

/**
 * "!" button above the prompt enhancer: opens a card with everything another
 * agent needs to connect to THIS tab through ClaUi Remote Control (window, tab,
 * session id, MCP / CLI commands) and a Copy button for the full guide.
 * The details are fetched from the extension every time the card opens, so
 * they always match the tab's current name and session.
 */
export const SessionConnectionInfoButton: React.FC = () => {
  const [isOpen, setIsOpen] = useState(false);
  const [info, setInfo] = useState<SessionConnectionInfo | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const replyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const closeCard = useCallback(() => setIsOpen(false), []);
  useOutsideClick('session-connection-info', containerRef, isOpen, closeCard);

  // Listen for the extension's reply for the whole mount: registering only after
  // the card opens could miss a reply that arrives before the effect runs.
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; info?: SessionConnectionInfo | null; error?: string } | undefined;
      if (!data || data.type !== 'sessionConnectionInfo') {
        return;
      }
      if (replyTimerRef.current) {
        clearTimeout(replyTimerRef.current);
        replyTimerRef.current = null;
      }
      setIsLoading(false);
      setInfo(data.info ?? null);
      setErrorText(data.info ? null : (data.error || 'Connection details are not available.'));
    };
    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      if (replyTimerRef.current) {
        clearTimeout(replyTimerRef.current);
        replyTimerRef.current = null;
      }
    };
  }, []);

  // Escape closes the open card.
  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen]);

  const handleToggle = useCallback(() => {
    if (isOpen) {
      setIsOpen(false);
      return;
    }
    if (replyTimerRef.current) {
      clearTimeout(replyTimerRef.current);
    }
    setIsOpen(true);
    setIsLoading(true);
    setErrorText(null);
    setCopied(false);
    // Fresh request on every open: tab name and session id can change between opens.
    postToExtension({ type: 'getSessionConnectionInfo' });
    replyTimerRef.current = setTimeout(() => {
      replyTimerRef.current = null;
      setIsLoading(false);
      setErrorText('No answer from the extension. Connection details are available in Claude and Codex chat tabs.');
    }, REPLY_TIMEOUT_MS);
  }, [isOpen]);

  const handleCopy = useCallback(async () => {
    if (!info) {
      return;
    }
    try {
      await navigator.clipboard.writeText(info.guide);
    } catch {
      // Clipboard API may be unavailable in the webview: fall back to a hidden textarea.
      const textarea = document.createElement('textarea');
      textarea.value = info.guide;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, [info]);

  return (
    <div className="session-connection-info" ref={containerRef}>
      <button
        className={`session-connection-info-button${isOpen ? ' active' : ''}`}
        onClick={handleToggle}
        data-tooltip="Connection details: let another agent connect to this session"
        aria-expanded={isOpen}
        aria-label="Session connection details"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="10" />
          <line x1="12" y1="7" x2="12" y2="13" />
          <line x1="12" y1="17" x2="12.01" y2="17" />
        </svg>
      </button>
      {isOpen && (
        <div className="session-connection-card" dir="ltr">
          <div className="session-connection-card-header">
            <span className="session-connection-card-title">Connect another agent to this session</span>
            <button
              className={`session-connection-copy${copied ? ' copied' : ''}`}
              onClick={handleCopy}
              disabled={!info}
              data-tooltip="Copy the full connection guide"
            >
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          {isLoading && <div className="session-connection-card-note">Loading...</div>}
          {!isLoading && errorText && <div className="session-connection-card-error">{errorText}</div>}
          {!isLoading && info && (
            <>
              {info.mode === 'off' && (
                <div className="session-connection-card-error">
                  Remote Control is off in this window (claudeMirror.remoteControl.mode). Set it to "auto" so agents can connect.
                </div>
              )}
              <dl className="session-connection-facts">
                <dt>Window</dt>
                <dd>{info.workspaceFolders[0] || info.workspaceName}</dd>
                <dt>Tab</dt>
                <dd><span dir="auto">{info.tabName}</span> ({info.tabId})</dd>
                <dt>Session</dt>
                <dd>{info.sessionId ?? 'not started yet'}</dd>
                <dt>Model</dt>
                <dd>{info.provider} / {info.model || 'default'}</dd>
              </dl>
              <pre className="session-connection-guide">{info.guide}</pre>
            </>
          )}
        </div>
      )}
    </div>
  );
};
