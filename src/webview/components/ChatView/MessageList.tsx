import React, { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { useAppStore } from '../../state/store';
import { postToExtension } from '../../hooks/useClaudeStream';
import { MessageBubble } from './MessageBubble';
import { CompactDivider } from './CompactDivider';
import { StreamingText } from './StreamingText';
import { ToolUseBlock } from './ToolUseBlock';
import { BtwContextMenu } from './BtwContextMenu';
import { BtwPopup } from './BtwPopup';
import { formatMessageTimestamp } from '../../utils/messageTimestamp';
import { isStandaloneBlockedPrompt, toTranscriptMessageIndex } from '../../utils/promptBlock';

/**
 * If the right-clicked element is (inside) a clickable link, return its target
 * (a web URL or a file path). Covers markdown anchors (a.md-link, target in
 * data-href), URL spans (.url-link, data-url), and file-path links
 * (.file-path-link, data-path). All fall back to the element's text content —
 * the React-rendered variants in code blocks / tool results carry no dataset.
 * Returns null for non-link targets (plain text, etc.).
 */
function extractLinkUrl(target: HTMLElement): string | null {
  const linkEl = target.closest('a.md-link, .url-link, .file-path-link, a[href]') as HTMLElement | null;
  if (!linkEl) return null;
  if (linkEl.tagName === 'A') {
    const anchor = linkEl as HTMLAnchorElement;
    const href = anchor.dataset.href || anchor.getAttribute('href') || anchor.textContent || '';
    return href.trim() || null;
  }
  const value = (linkEl.dataset.url || linkEl.dataset.path || linkEl.textContent || '').trim();
  return value || null;
}

/**
 * Scrollable list of chat messages with auto-scroll behavior.
 * Displays completed messages and current streaming content.
 */
interface MessageListProps {
  onScrollFractionChange?: (fraction: number) => void;
}

export const MessageList: React.FC<MessageListProps> = ({ onScrollFractionChange }) => {
  // Field-level selectors instead of a bare useAppStore() destructure: the
  // bare form subscribes to the WHOLE store, re-rendering every message on
  // any unrelated state change (tab list broadcasts, busy flips of other
  // tabs, widgets). Store actions have stable identities, so their
  // subscriptions never fire.
  const messages = useAppStore((s) => s.messages);
  const compactBoundaries = useAppStore((s) => s.compactBoundaries);
  const streamingMessageId = useAppStore((s) => s.streamingMessageId);
  const streamingBlocks = useAppStore((s) => s.streamingBlocks);
  const isBusy = useAppStore((s) => s.isBusy);
  const truncateFromMessage = useAppStore((s) => s.truncateFromMessage);
  const addUserMessage = useAppStore((s) => s.addUserMessage);
  const markSessionPromptSent = useAppStore((s) => s.markSessionPromptSent);
  const currentThinkingEffort = useAppStore((s) => s.currentThinkingEffort);
  const btwPopup = useAppStore((s) => s.btwPopup);
  const setBtwPopup = useAppStore((s) => s.setBtwPopup);
  const clearBtwSession = useAppStore((s) => s.clearBtwSession);
  const initBtwSession = useAppStore((s) => s.initBtwSession);
  const addBtwUserMessage = useAppStore((s) => s.addBtwUserMessage);
  const bottomRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const userScrolledUp = useRef(false);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; messageId: string | null; hasSelection: boolean; linkUrl: string | null } | null>(null);

  // Auto-scroll to bottom on new content, unless user has scrolled up
  useEffect(() => {
    if (!userScrolledUp.current) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, streamingBlocks]);

  const handleScroll = () => {
    const container = containerRef.current;
    if (!container) return;

    const distanceFromBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight;
    // Consider "scrolled up" if more than 100px from bottom
    const scrolledUp = distanceFromBottom > 100;
    userScrolledUp.current = scrolledUp;
    setShowScrollToBottom(scrolledUp);

    // Report scroll fraction for Session Vitals timeline position marker
    if (onScrollFractionChange && container.scrollHeight > container.clientHeight) {
      const fraction = container.scrollTop / (container.scrollHeight - container.clientHeight);
      onScrollFractionChange(Math.max(0, Math.min(1, fraction)));
    }
  };

  /** Edit a previously sent user message: truncate all messages from that point
   *  onward, add the edited message to the store, and send the updated text to
   *  the extension to start a new session. */
  const handleEditAndResend = useCallback((messageId: string, newText: string) => {
    truncateFromMessage(messageId);
    // Add the edited user message immediately so it's visible in the UI.
    // The CLI may or may not echo it back via a userMessage event; adding it
    // here ensures the user always sees what they sent.
    addUserMessage(newText);
    markSessionPromptSent();
    postToExtension({ type: 'editAndResend', text: newText });
  }, [truncateFromMessage, addUserMessage, markSessionPromptSent]);

  /** Fork conversation from a specific user message: opens a new tab
   *  with history up to (but not including) that message, and its text
   *  pre-filled in the input area. */
  const handleFork = useCallback((messageId: string, messageText: string) => {
    const state = useAppStore.getState();
    const sessionId = state.sessionId;
    if (!sessionId) return;

    const messageIndex = state.messages.findIndex((m) => m.id === messageId);
    if (messageIndex < 0) return;

    // Send conversation history up to (but not including) the fork message
    const messagesBeforeFork = state.messages.slice(0, messageIndex);

    postToExtension({
      type: 'forkFromMessage',
      sessionId,
      // The extension cuts the session transcript at this index. Prompts a hook
      // blocked are shown in the chat but are not in the transcript.
      forkMessageIndex: toTranscriptMessageIndex(state.messages, messageIndex),
      promptText: messageText,
      messages: messagesBeforeFork,
      ...(state.messages[messageIndex].blocked ? { promptWasBlocked: true } : {}),
    });
  }, []);

  /** Right-click handler: show the BTW context menu at click coordinates */
  const handleContextMenu = useCallback((e: React.MouseEvent) => {
    const state = useAppStore.getState();
    if (state.messages.length === 0) return; // no context to BTW about

    e.preventDefault();
    const targetEl = e.target as HTMLElement;
    const messageEl = targetEl.closest('[data-message-id]');
    const messageId = messageEl?.getAttribute('data-message-id') ?? null;
    const selection = window.getSelection();
    const hasSelection = !!selection && selection.toString().trim().length > 0;
    const linkUrl = extractLinkUrl(targetEl);
    setContextMenu({ x: e.clientX, y: e.clientY, messageId, hasSelection, linkUrl });
  }, []);

  /** Context menu "Copy link" click: copy the right-clicked link's URL */
  const handleCopyLink = useCallback(() => {
    if (!contextMenu?.linkUrl) return;
    postToExtension({ type: 'copyToClipboard', text: contextMenu.linkUrl });
    setContextMenu(null);
  }, [contextMenu]);

  /** Context menu "btw" click: open the popup */
  const handleBtwClick = useCallback(() => {
    if (!contextMenu) return;
    setBtwPopup({ contextMessageId: contextMenu.messageId, mode: 'compose' });
    setContextMenu(null);
  }, [contextMenu, setBtwPopup]);

  /** BTW start background session: fork from current session and send first message */
  const handleStartBtwSession = useCallback((btwText: string) => {
    // Optimistic: initialize btw session and show user message immediately
    initBtwSession();
    addBtwUserMessage([{ type: 'text', text: btwText }]);
    postToExtension({ type: 'startBtwSession', promptText: btwText });
    // Switch popup to chat mode - the overlay reads from btwSession state
    setBtwPopup({
      contextMessageId: useAppStore.getState().btwPopup?.contextMessageId ?? null,
      mode: 'chat',
    });
  }, [setBtwPopup, initBtwSession, addBtwUserMessage]);

  /** BTW close: dispose the background session and clear btw state */
  const handleBtwClose = useCallback(() => {
    postToExtension({ type: 'closeBtwSession' });
    clearBtwSession();
  }, [clearBtwSession]);

  /** BTW submit: reuse fork infrastructure to open a new tab with context */
  const handleBtwSubmit = useCallback((btwText: string) => {
    const state = useAppStore.getState();
    const sessionId = state.sessionId;
    if (!sessionId) return;

    const allMessages = state.messages;
    const popup = state.btwPopup;
    let messagesForContext: typeof allMessages;
    let forkIndex: number;

    if (popup?.contextMessageId) {
      const idx = allMessages.findIndex((m) => m.id === popup.contextMessageId);
      messagesForContext = idx >= 0 ? allMessages.slice(0, idx + 1) : [...allMessages];
      forkIndex = idx >= 0 ? idx + 1 : allMessages.length;
    } else {
      messagesForContext = [...allMessages];
      forkIndex = allMessages.length;
    }

    postToExtension({
      type: 'forkFromMessage',
      sessionId,
      // Same transcript-index conversion as handleFork (blocked prompts are not in the transcript).
      forkMessageIndex: toTranscriptMessageIndex(allMessages, forkIndex),
      promptText: btwText,
      messages: messagesForContext,
    });
    setBtwPopup(null);
  }, [setBtwPopup]);

  /** Find the checkpoint associated with a user message by checking all
   *  assistant messages between it and the next user message. */
  const findCheckpointForUserMessage = useCallback((messageId: string) => {
    const state = useAppStore.getState();
    const msgs = state.messages;
    const myIdx = msgs.findIndex(m => m.id === messageId);
    if (myIdx < 0) return null;
    // A refused automatic prompt can appear in the middle of a turn; it does not end it.
    const nextUserIdx = msgs.findIndex((m, i) => i > myIdx && m.role === 'user' && !isStandaloneBlockedPrompt(m));
    const endIdx = nextUserIdx >= 0 ? nextUserIdx : msgs.length;
    for (let i = myIdx + 1; i < endIdx; i++) {
      if (msgs[i].role === 'assistant') {
        const cp = state.checkpointState?.checkpoints.find(c => c.messageId === msgs[i].id);
        if (cp) return cp;
      }
    }
    return null;
  }, []);

  /** Checkpoint revert: revert file changes from a specific user prompt onward */
  const handleCheckpointRevert = useCallback((messageId: string) => {
    const cp = findCheckpointForUserMessage(messageId);
    if (!cp) return;
    postToExtension({ type: 'checkpointRevert', turnIndex: cp.turnIndex });
  }, [findCheckpointForUserMessage]);

  /** Checkpoint redo: re-apply previously reverted file changes */
  const handleCheckpointRedo = useCallback((messageId: string) => {
    const cp = findCheckpointForUserMessage(messageId);
    if (!cp) return;
    postToExtension({ type: 'checkpointRedo', turnIndex: cp.turnIndex });
  }, [findCheckpointForUserMessage]);

  const scrollToBottom = useCallback(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    userScrolledUp.current = false;
    setShowScrollToBottom(false);
  }, []);

  return (
    <div
      className="message-list"
      ref={containerRef}
      onScroll={handleScroll}
      onContextMenu={handleContextMenu}
    >
      {messages.map((msg) => (
        <Fragment key={msg.id}>
          <MessageBubble
            message={msg}
            isBusy={isBusy}
            onEditAndResend={handleEditAndResend}
            onFork={handleFork}
            onCheckpointRevert={handleCheckpointRevert}
            onCheckpointRedo={handleCheckpointRedo}
          />
          {compactBoundaries
            .filter((b) => b.afterMessageId === msg.id)
            .map((b) => (
              <CompactDivider key={b.id} boundary={b} />
            ))}
        </Fragment>
      ))}

      {/* Boundaries anchored to the current end (e.g. compacting an empty chat)
          or whose spinner is still pending without a surviving anchor message. */}
      {compactBoundaries
        .filter((b) => b.afterMessageId === null)
        .map((b) => (
          <CompactDivider key={b.id} boundary={b} />
        ))}

      {/* Show streaming content for the in-progress message */}
      {streamingMessageId && streamingBlocks.length > 0 && (
        <div className="message message-assistant">
          <div className="message-role">
            <span className="message-role-name">Assistant</span>
            <span className="message-timestamp">
              {formatMessageTimestamp(new Date())}
            </span>
            {currentThinkingEffort && (
              <span className={`thinking-effort-badge thinking-effort-${currentThinkingEffort} thinking-effort-live`}>
                {currentThinkingEffort}
              </span>
            )}
          </div>
          {streamingBlocks.map((block) =>
            block.type === 'text' ? (
              <StreamingText key={block.blockIndex} text={block.text} />
            ) : (
              <ToolUseBlock
                key={block.blockIndex}
                toolName={block.toolName || 'tool'}
                partialInput={block.partialJson}
                isStreaming
              />
            )
          )}
        </div>
      )}

      <div ref={bottomRef} />

      {showScrollToBottom && (
        <button
          className="scroll-to-bottom-btn"
          onClick={scrollToBottom}
          data-tooltip="Scroll to bottom"
          aria-label="Scroll to bottom"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
            <path d="M8 11.5L2.5 6l1-1L8 9.5 12.5 5l1 1z" />
          </svg>
        </button>
      )}

      {contextMenu && (
        <BtwContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          hasSelection={contextMenu.hasSelection}
          linkUrl={contextMenu.linkUrl}
          onCopyLink={handleCopyLink}
          onBtwClick={handleBtwClick}
          onClose={() => setContextMenu(null)}
        />
      )}

      {btwPopup && (
        <BtwPopup
          contextMessageId={btwPopup.contextMessageId}
          mode={btwPopup.mode}
          onSubmitNewTab={handleBtwSubmit}
          onStartBtwSession={handleStartBtwSession}
          onClose={handleBtwClose}
        />
      )}
    </div>
  );
};
