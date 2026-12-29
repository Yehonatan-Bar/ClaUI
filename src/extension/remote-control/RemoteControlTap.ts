/**
 * Process-wide observation point for chat-tab traffic. Every tab class reports:
 *  - outbound: each extension -> webview message (what the chat UI renders),
 *  - inbound:  each webview -> extension action (user clicks/typing, or a
 *              remote dispatch re-entering the same handler).
 *
 * Two kinds of consumers:
 *  - the single Remote Control listener (`setListener`), installed only while
 *    remote control runs,
 *  - always-on observers (`addObserver`), e.g. the tab unread-dot tracker.
 *
 * Tabs pay only a couple of null/size checks when nobody listens. No vscode import.
 */

export type TapDirection = 'in' | 'out';
export type TapListener = (tabId: string, direction: TapDirection, message: unknown) => void;
export type RefusedTextListener = (tabId: string, refusedText: string) => void;

class RemoteControlTap {
  private listener: TapListener | null = null;
  private refusedTextListener: RefusedTextListener | null = null;
  private readonly observers = new Set<TapListener>();

  setListener(listener: TapListener | null): void {
    this.listener = listener;
  }

  get active(): boolean {
    return this.listener !== null;
  }

  /** Register an always-on observer. Returns the function that removes it. */
  addObserver(observer: TapListener): () => void {
    this.observers.add(observer);
    return () => {
      this.observers.delete(observer);
    };
  }

  outbound(tabId: string, message: unknown): void {
    this.emit(tabId, 'out', message);
  }

  inbound(tabId: string, message: unknown): void {
    this.emit(tabId, 'in', message);
  }

  setRefusedTextListener(listener: RefusedTextListener | null): void {
    this.refusedTextListener = listener;
  }

  /**
   * A policy refused this text and the chat message about it does not carry it.
   * Private to Remote Control: not a message, so it reaches no observer and is
   * never recorded.
   */
  forgetRefusedText(tabId: string, refusedText: string): void {
    try {
      this.refusedTextListener?.(tabId, refusedText);
    } catch {
      // Must never break the chat UI.
    }
  }

  private emit(tabId: string, direction: TapDirection, message: unknown): void {
    const listener = this.listener;
    if (listener) {
      try {
        listener(tabId, direction, message);
      } catch {
        // Observation must never break the chat UI.
      }
    }
    if (this.observers.size === 0) {
      return;
    }
    for (const observer of this.observers) {
      try {
        observer(tabId, direction, message);
      } catch {
        // Observation must never break the chat UI.
      }
    }
  }
}

export const remoteControlTap = new RemoteControlTap();
