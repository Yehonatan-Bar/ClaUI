/**
 * Per-tab Remote Control: keeps one ClaUi chat tab's CLI session shared with
 * claude.ai/code and the Claude app, across every CLI respawn ClaUi does
 * (cancel, model switch, MCP restart, hibernation wake, crash recovery).
 *
 * Pure (no `vscode` import); SessionTab implements the ports.
 *
 * How it works:
 * - The user's intent (`desired`) is separate from what the current CLI
 *   process has (`connectedGeneration`). A single serialized reconcile loop
 *   sends `remote_control` enable/disable requests to bring them together, so
 *   double clicks, respawns and on/off toggles never race on the wire.
 * - The remote session (`binding`) belongs to one conversation and account.
 *   A respawn that resumes the same conversation reattaches to it
 *   (reattach_session_id); /clear, fork or an account switch start a new one.
 * - When the CLI process dies unexpectedly while sharing is on, the tab is
 *   restarted automatically (bounded), because the phone cannot wake ClaUi.
 */
import type { ClaudeRemoteStateMessage } from '../types/webview-messages';
import { parseRemoteControlResponse, pruneOldTimestamps } from './claudeRemoteLogic';

/** Wait before restarting a CLI that died while Remote Control was on. */
export const RECOVERY_DELAY_MS = 3_000;
/** At most this many automatic restarts per RECOVERY_WINDOW_MS. */
export const MAX_RECOVERIES = 3;
export const RECOVERY_WINDOW_MS = 10 * 60_000;

export type TabRemoteStatus = ClaudeRemoteStateMessage['status'];

export interface RemoteControlRequest {
  enabled: boolean;
  name?: string;
  reattach_session_id?: string;
  keep_session_on_exit?: boolean;
}

export interface TabRemoteControlPorts {
  /** Null when this tab can use Remote Control; otherwise the reason shown to the user. */
  unsupportedReason(): string | null;
  /** Start or resume the tab's CLI process. Resolves once spawned (handleProcessStarted fires during it). */
  ensureProcessRunning(): Promise<void>;
  /** Conversation id of the running CLI process, when known. */
  conversationId(): string | null;
  /** Identity of the Claude account the CLI runs under (config dir, or 'default'). */
  accountKey(): string;
  /** Title for the remote session, or undefined to let the CLI derive it. */
  sessionTitle(): string | undefined;
  /** Send a remote_control control request to process `generation`. */
  sendRemoteControl(generation: number, request: RemoteControlRequest): Promise<Record<string, unknown> | undefined>;
  /** One-time consent; resolves false when the user declines. */
  confirmFirstUse(): Promise<boolean>;
  setTimer(ms: number, callback: () => void): () => void;
  now(): number;
  publish(state: ClaudeRemoteStateMessage): void;
  log(message: string): void;
}

interface RemoteBinding {
  bridgeSessionId: string;
  sessionUrl: string;
  /** Conversation the remote session mirrors; null until the CLI reports it. */
  conversationId: string | null;
  accountKey: string;
}

export class TabRemoteControl {
  private desired = false;
  private status: TabRemoteStatus = 'off';
  private error: string | null = null;
  private binding: RemoteBinding | null = null;
  /** Generation of the running CLI process (null = none running). */
  private processGeneration: number | null = null;
  /** Process generation on which Remote Control is currently enabled. */
  private connectedGeneration: number | null = null;
  private operationInFlight = false;
  /** Error to show once a forced turn-off completes. */
  private errorAfterDisconnect: string | null = null;
  private reconcileChain: Promise<void> = Promise.resolve();
  private recoveryTimes: number[] = [];
  private cancelRecoveryTimer: (() => void) | null = null;
  private disposed = false;

  constructor(private readonly ports: TabRemoteControlPorts) {}

  // --- Queries ---

  getSnapshot(): ClaudeRemoteStateMessage {
    const showsLink = this.desired && (this.status === 'connected' || this.status === 'reconnecting' || this.status === 'offline');
    return {
      type: 'claudeRemoteState',
      supported: this.ports.unsupportedReason() === null,
      status: this.status,
      sessionUrl: showsLink ? this.binding?.sessionUrl ?? null : null,
      error: this.error,
    };
  }

  /** Link of the shared session while sharing is on (validated when stored). */
  getSessionUrl(): string | null {
    return this.desired ? this.binding?.sessionUrl ?? null : null;
  }

  /** True while the user wants this tab shared: the tab must not hibernate. */
  isActive(): boolean {
    return this.desired;
  }

  // --- User actions ---

  async enable(): Promise<void> {
    if (this.disposed) {
      return;
    }
    const unsupported = this.ports.unsupportedReason();
    if (unsupported) {
      this.setStatus('error', unsupported);
      return;
    }
    // Already on and healthy: nothing to do (offline/error fall through as Reconnect/Retry).
    if (this.desired && (this.status === 'connecting' || this.status === 'connected' || this.status === 'reconnecting')) {
      return;
    }
    if (!this.desired && !(await this.ports.confirmFirstUse())) {
      this.ports.log('Remote Control: user declined the first-use confirmation');
      return;
    }
    if (this.disposed) {
      return;
    }

    this.desired = true;
    this.recoveryTimes = [];
    this.cancelRecovery();
    this.setStatus(this.binding ? 'reconnecting' : 'connecting', null);

    if (this.processGeneration === null) {
      // The spawn reports itself through handleProcessStarted, which reconciles.
      try {
        await this.ports.ensureProcessRunning();
      } catch (err) {
        if (this.desired) {
          this.desired = false;
          this.setStatus('error', describeError(err));
        }
        return;
      }
      if (this.desired && this.processGeneration === null) {
        this.desired = false;
        this.setStatus('error', 'The chat process did not start. Send a message, then try again.');
      }
      return;
    }
    this.scheduleReconcile();
  }

  disable(): void {
    if (this.disposed) {
      return;
    }
    this.desired = false;
    this.cancelRecovery();
    const stillShared =
      this.processGeneration !== null && (this.connectedGeneration === this.processGeneration || this.operationInFlight);
    this.setStatus(stillShared ? 'disconnecting' : 'off', null);
    if (stillShared) {
      this.scheduleReconcile();
    }
  }

  dispose(): void {
    this.disposed = true;
    this.cancelRecovery();
  }

  // --- CLI process events (from ClaudeProcessManager via SessionTab) ---

  handleProcessStarted(info: { generation: number; resumeSessionId: string | null; fork: boolean }): void {
    if (this.disposed) {
      return;
    }
    this.processGeneration = info.generation;
    this.connectedGeneration = null;
    this.cancelRecovery();

    // The remote session only follows the SAME conversation on the SAME account.
    if (this.binding) {
      const sameConversation =
        !info.fork &&
        info.resumeSessionId !== null &&
        (this.binding.conversationId === null || this.binding.conversationId === info.resumeSessionId);
      const sameAccount = this.binding.accountKey === this.ports.accountKey();
      if (!sameConversation || !sameAccount) {
        this.ports.log(
          `Remote Control: new conversation or account (resume=${info.resumeSessionId ?? 'none'} fork=${info.fork} ` +
            `sameAccount=${sameAccount}); the next connect creates a new remote session`,
        );
        this.binding = null;
      }
    }

    if (!this.desired) {
      // Still publish: a provider switch can change whether the button is shown.
      this.ports.publish(this.getSnapshot());
      return;
    }
    const unsupported = this.ports.unsupportedReason();
    if (unsupported) {
      // e.g. the tab switched to a bridge provider: that CLI has no Remote Control.
      this.desired = false;
      this.binding = null;
      this.setStatus('off', null);
      return;
    }
    this.setStatus(this.binding ? 'reconnecting' : 'connecting', null);
    this.scheduleReconcile();
  }

  handleProcessEnded(info: { generation: number; sessionId: string | null; reason: 'stopped' | 'exited' }): void {
    if (this.disposed || info.generation !== this.processGeneration) {
      return;
    }
    if (this.binding && this.binding.conversationId === null && info.sessionId) {
      this.binding.conversationId = info.sessionId;
    }
    this.processGeneration = null;
    this.connectedGeneration = null;

    if (!this.desired) {
      if (this.status === 'disconnecting') {
        this.finishDisconnect();
      }
      return;
    }
    this.setStatus('offline', null);
    if (info.reason === 'exited') {
      this.scheduleRecovery();
    }
  }

  /** system/bridge_state from the CLI: ready | connected | disconnected | failed. */
  handleBridgeState(state: string, detail?: string): void {
    if (this.disposed || !this.desired || this.processGeneration === null) {
      return;
    }
    if (state === 'connected') {
      if (this.connectedGeneration === this.processGeneration) {
        this.setStatus('connected', null);
      }
    } else if (state === 'failed') {
      // Terminal for this connection (e.g. another device took over, session
      // archived, policy). No automatic retry: the user decides via Retry.
      this.desired = false;
      this.connectedGeneration = null;
      this.cancelRecovery();
      this.setStatus('error', detail ? `Remote Control disconnected: ${detail}` : 'Remote Control disconnected.');
    } else if (state === 'disconnected' && this.status === 'connected') {
      // The CLI reconnects on its own after network drops.
      this.setStatus('reconnecting', null);
    }
  }

  // --- Reconcile loop ---

  private scheduleReconcile(): void {
    this.reconcileChain = this.reconcileChain
      .then(() => this.reconcile())
      .catch((err) => this.ports.log(`Remote Control: reconcile failed: ${describeError(err)}`));
  }

  private async reconcile(): Promise<void> {
    if (this.disposed) {
      return;
    }
    const generation = this.processGeneration;
    if (generation === null) {
      if (!this.desired && this.status === 'disconnecting') {
        this.finishDisconnect();
      }
      return;
    }
    if (this.desired && this.connectedGeneration !== generation) {
      await this.connect(generation);
    } else if (!this.desired && this.connectedGeneration === generation) {
      await this.disconnect(generation);
    } else if (this.desired && this.status !== 'connected') {
      // Turned off and on again before the disable went out: still enabled.
      this.setStatus('connected', null);
    } else if (!this.desired && this.status === 'disconnecting') {
      this.finishDisconnect();
    }
  }

  /** Settle a turn-off: 'off', or 'error' when the turn-off was forced by a problem. */
  private finishDisconnect(): void {
    const reason = this.errorAfterDisconnect;
    this.errorAfterDisconnect = null;
    this.setStatus(reason ? 'error' : 'off', reason);
  }

  private async connect(generation: number): Promise<void> {
    const reattachId = this.binding?.bridgeSessionId;
    const title = this.ports.sessionTitle();
    const request: RemoteControlRequest = {
      enabled: true,
      keep_session_on_exit: true,
      ...(title ? { name: title } : {}),
      ...(reattachId ? { reattach_session_id: reattachId } : {}),
    };
    this.ports.log(`Remote Control: enabling on process #${generation} (reattach=${reattachId ? 'yes' : 'no'})`);

    let response: Record<string, unknown> | undefined;
    this.operationInFlight = true;
    try {
      response = await this.ports.sendRemoteControl(generation, request);
    } catch (err) {
      this.operationInFlight = false;
      if (generation !== this.processGeneration) {
        return; // Process replaced: the new one reconciles.
      }
      this.ports.log(`Remote Control: enable failed: ${describeError(err)}`);
      if (isUnknownOutcome(err)) {
        // No answer in time: the CLI may still turn it on. Assume it is on and
        // switch it off, so the UI never says "off" while the chat is shared.
        this.connectedGeneration = generation;
        this.errorAfterDisconnect = this.desired ? `Remote Control did not answer. ${describeError(err)}` : null;
        this.desired = false;
        this.setStatus('disconnecting', null);
        this.scheduleReconcile();
        return;
      }
      if (!this.desired) {
        if (this.status === 'disconnecting') {
          this.finishDisconnect();
        }
        return;
      }
      this.desired = false;
      if (reattachId) {
        // Do not silently create a second remote session; Retry starts a new one.
        this.binding = null;
        this.setStatus('error', `Could not reconnect to the shared session: ${describeError(err)} Retry starts a new remote session.`);
      } else {
        this.setStatus('error', describeError(err));
      }
      return;
    }
    this.operationInFlight = false;
    if (generation !== this.processGeneration) {
      return;
    }
    // Enabled on this process from here on, even if the reply is unusable.
    this.connectedGeneration = generation;

    const link = parseRemoteControlResponse(response);
    if (!link) {
      this.ports.log('Remote Control: enable reply had no valid claude.ai/code link');
      if (this.desired) {
        // Never share without a link the user can see: turn it back off.
        this.desired = false;
        this.errorAfterDisconnect = 'Remote Control returned no valid session link.';
        this.setStatus('disconnecting', null);
      }
      this.scheduleReconcile();
      return;
    }
    const previous = this.binding;
    this.binding = {
      bridgeSessionId: link.bridgeSessionId,
      sessionUrl: link.sessionUrl,
      conversationId:
        this.ports.conversationId() ??
        (previous?.bridgeSessionId === link.bridgeSessionId ? previous.conversationId : null),
      accountKey: this.ports.accountKey(),
    };
    this.ports.log(
      `Remote Control: enabled (${previous?.bridgeSessionId === link.bridgeSessionId ? 'same' : 'new'} remote session)`,
    );
    if (this.desired) {
      this.setStatus('connected', null);
    } else {
      // Turned off while connecting: the reconcile queued by disable() switches it off.
      this.scheduleReconcile();
    }
  }

  private async disconnect(generation: number): Promise<void> {
    this.ports.log(`Remote Control: disabling on process #${generation}`);
    this.operationInFlight = true;
    try {
      await this.ports.sendRemoteControl(generation, { enabled: false });
      this.operationInFlight = false;
      if (generation !== this.processGeneration) {
        return;
      }
      this.connectedGeneration = null;
      if (!this.desired) {
        this.finishDisconnect();
      } else {
        // Turned back on meanwhile.
        this.scheduleReconcile();
      }
    } catch (err) {
      this.operationInFlight = false;
      if (generation !== this.processGeneration) {
        return; // The process is gone, so Remote Control is too.
      }
      this.ports.log(`Remote Control: disable failed: ${describeError(err)}`);
      if (!this.desired) {
        this.setStatus('error', `Could not turn off Remote Control: ${describeError(err)}`);
      }
    }
  }

  // --- Recovery after an unexpected CLI exit ---

  private scheduleRecovery(): void {
    const now = this.ports.now();
    this.recoveryTimes = pruneOldTimestamps(this.recoveryTimes, now, RECOVERY_WINDOW_MS);
    if (this.recoveryTimes.length >= MAX_RECOVERIES) {
      this.ports.log('Remote Control: too many CLI exits; not restarting automatically');
      this.setStatus('offline', 'The chat process keeps stopping. Click Reconnect to try again.');
      return;
    }
    this.cancelRecovery();
    this.cancelRecoveryTimer = this.ports.setTimer(RECOVERY_DELAY_MS, () => {
      this.cancelRecoveryTimer = null;
      if (this.disposed || !this.desired || this.processGeneration !== null) {
        return; // Turned off, or ClaUi already respawned the CLI itself (e.g. after cancel).
      }
      this.recoveryTimes.push(this.ports.now());
      this.ports.log('Remote Control: restarting the stopped chat process');
      this.ports.ensureProcessRunning().catch((err) => {
        if (this.desired && this.processGeneration === null) {
          this.setStatus('offline', `Could not restart the chat: ${describeError(err)}`);
        }
      });
    });
  }

  private cancelRecovery(): void {
    if (this.cancelRecoveryTimer) {
      this.cancelRecoveryTimer();
      this.cancelRecoveryTimer = null;
    }
  }

  private setStatus(status: TabRemoteStatus, error: string | null): void {
    this.status = status;
    this.error = error;
    this.ports.publish(this.getSnapshot());
  }
}

/** Matches ClaudeProcessManager's CONTROL_REQUEST_TIMEOUT (kept as a literal: this module is vscode-free). */
function isUnknownOutcome(err: unknown): boolean {
  return !!err && typeof err === 'object' && (err as { code?: unknown }).code === 'CONTROL_REQUEST_TIMEOUT';
}

function describeError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return message.trim() || 'Unknown error.';
}
