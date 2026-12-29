import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { ChildProcess, spawn } from 'child_process';
import { EventEmitter } from 'events';
import type { CliOutputEvent, CliInputMessage, PermissionResult, RemoteControlControlRequest } from '../types/stream-json';

/** Payload emitted on 'permissionRequest' when the CLI blocks on an always-"ask"
 *  tool (AskUserQuestion / ExitPlanMode). The host must eventually call
 *  respondPermission(requestId, ...) or the CLI stays blocked. */
export interface PermissionRequestPayload {
  requestId: string;
  toolName: string;
  input: Record<string, unknown>;
  toolUseId?: string;
}
import { McpSecretsService } from '../mcp/McpSecretsService';
import { buildClaudeCliEnv, getStoredApiKey } from './envUtils';
import { killProcessTree } from './killTree';

export interface ProcessStartOptions {
  resume?: string;
  fork?: boolean;
  cwd?: string;
  model?: string;
  effortLevel?: string;
  fastMode?: boolean;
  cliPathOverride?: string;
  permissionMode?: 'full-access' | 'supervised';
  /** When true, omit --replay-user-messages so a resumed session does not
   *  re-emit old messages to the webview (used by edit-and-resend). */
  skipReplay?: boolean;
  /** Smart Search: appended to the agent's system prompt via --append-system-prompt. */
  appendSystemPrompt?: string;
  /** Smart Search: comma-separated list passed via --allowedTools.
   *  When set, takes precedence over the supervised-mode default list and
   *  forces the supervised branch (no bypassPermissions). */
  allowedTools?: string[];
  /** Claude account profile config root. When set, passed as CLAUDE_CONFIG_DIR. */
  claudeConfigDir?: string;
  /** Non-secret profile id used only for diagnostics/persistence. */
  claudeAccountProfileId?: string;
}

export interface ProcessExitInfo {
  code: number | null;
  signal: NodeJS.Signals | null;
  /** True when a newer process already replaced this one (or is being spawned):
   *  the exit then says nothing about the tab's live session. A killed CLI can
   *  take several seconds to exit, so this is common after a quick restart. */
  superseded: boolean;
}

/** How the current (or last) CLI process was started, and whether it got a prompt.
 *  Together they tell whether the process carries a conversation worth keeping. */
export interface ConversationOrigin {
  /** Session passed with --resume (null for a fresh conversation). */
  resumeSessionId: string | null;
  /** True when started with --fork-session. */
  fork: boolean;
  /** True once a user message was written to this process. */
  promptSent: boolean;
}

/** Payload of 'spawned': a new CLI process is up and the control handshake was written. */
export interface ProcessSpawnedInfo {
  generation: number;
  /** Session passed with --resume (null for a fresh conversation). */
  resumeSessionId: string | null;
  /** True when spawned with --fork-session (a new conversation id). */
  fork: boolean;
}

/** Payload of 'ended': the current CLI process is gone (exited, or killed by stop()). */
export interface ProcessEndedInfo {
  generation: number;
  /** Conversation id the process had, captured before it was cleared. */
  sessionId: string | null;
  /** 'stopped': ClaUi killed it via stop(); 'exited': it exited or crashed (or was cancelled). */
  reason: 'stopped' | 'exited';
}

/** `code` of the error sendControlRequest() rejects with when the CLI did not answer in time. */
export const CONTROL_REQUEST_TIMEOUT = 'CONTROL_REQUEST_TIMEOUT';

interface PendingControlRequest {
  generation: number;
  resolve: (response: Record<string, unknown> | undefined) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

/**
 * Spawns and manages the Claude CLI process using stream-json protocol.
 *
 * Events emitted:
 *  - 'event'  (CliOutputEvent)  - Parsed JSON event from stdout
 *  - 'raw'    (string)          - Non-JSON stdout line
 *  - 'stderr' (string)          - Stderr output
 *  - 'exit'   (ProcessExitInfo) - Process exited (also fired for stale, already replaced processes)
 *  - 'error'  (Error)           - Spawn or runtime error
 *  - 'spawned' (ProcessSpawnedInfo) - A new process is up (fired once per start())
 *  - 'ended'  (ProcessEndedInfo) - The CURRENT process is gone (exactly once per spawned process)
 */
export class ClaudeProcessManager extends EventEmitter {
  private process: ChildProcess | null = null;
  private sessionId: string | null = null;
  private stdoutBuffer = '';
  /** Incremented on every spawn; identifies the process that requests and events belong to. */
  private generation = 0;
  /** Last generation 'ended' was emitted for (guards against double emission). */
  private endedGeneration = 0;
  /** Whether the initialize handshake was written to the current process. */
  private handshakeSent = false;
  private controlRequestSeq = 0;
  private readonly pendingControlRequests = new Map<string, PendingControlRequest>();
  private log: (msg: string) => void = () => {};
  private _cancelledByUser = false;
  private origin: ConversationOrigin | null = null;
  private startModel = '';
  private startCwd = '';
  /** True when this session was spawned with --permission-prompt-tool stdio, so
   *  AskUserQuestion/ExitPlanMode round-trip through the can_use_tool control
   *  protocol. Consumers (MessageHandler) gate the legacy stream-detection path
   *  on this so the two never fight over the approval bar. */
  private controlProtocolEnabled = false;

  get configuredModel(): string {
    return this.startModel;
  }

  /** Whether the can_use_tool control protocol is active for the running session. */
  get controlProtocolActive(): boolean {
    return this.controlProtocolEnabled;
  }

  /** Optional Particle Accelerator env builder; set by SessionTab when feature is enabled */
  particleAcceleratorEnvBuilder: ((baseEnv: NodeJS.ProcessEnv) => Record<string, string | undefined>) | null = null;

  /** Optional Super Particle Accelerator env builder; set by SessionTab */
  superParticleAcceleratorEnvBuilder: ((baseEnv: NodeJS.ProcessEnv) => Record<string, string | undefined>) | null = null;

  /** Optional Workspace Access Guard env builder; set by SessionTab */
  workspaceAccessGuardEnvBuilder: (() => Record<string, string>) | null = null;

  /** Whether secret protection DLP scanning is active; set by SessionTab */
  secretProtectionEnabled = false;

  constructor(private readonly context: vscode.ExtensionContext) {
    super();
  }

  /** Attach a logger function for diagnostics */
  setLogger(logger: (msg: string) => void): void {
    this.log = logger;
  }

  /**
   * Write a minimal settings overlay file enabling fast mode, returning its
   * absolute path (or null on failure). Passed to the CLI via `--settings`.
   */
  private writeFastModeSettingsFile(): string | null {
    try {
      const dir = this.context.globalStorageUri.fsPath;
      fs.mkdirSync(dir, { recursive: true });
      const settingsPath = path.join(dir, 'claude-fast-mode-settings.json');
      fs.writeFileSync(settingsPath, JSON.stringify({ fastMode: true }), 'utf8');
      return settingsPath;
    } catch (err) {
      this.log(`Failed to write fast mode settings file: ${err instanceof Error ? err.message : err}`);
      return null;
    }
  }

  /** The start() still on its way to spawning (it awaits secrets first); null when none. */
  private inFlightStart: Promise<void> | null = null;

  /** Resolves when an in-flight start() finishes; null when none is in flight.
   *  Lets a second caller wait instead of spawning a duplicate CLI. */
  get pendingStart(): Promise<void> | null {
    return this.inFlightStart;
  }

  async start(options?: ProcessStartOptions): Promise<void> {
    const startPromise = this.spawnProcess(options);
    this.inFlightStart = startPromise;
    try {
      await startPromise;
    } finally {
      if (this.inFlightStart === startPromise) {
        this.inFlightStart = null;
      }
    }
  }

  private async spawnProcess(options?: ProcessStartOptions): Promise<void> {
    if (this.process) {
      this.log('Stopping existing process before restart');
      this.stop();
    }

    this.origin = {
      resumeSessionId: options?.resume ?? null,
      fork: !!options?.resume && !!options.fork,
      promptSent: false,
    };

    const config = vscode.workspace.getConfiguration('claudeMirror');
    const cliPath = options?.cliPathOverride || config.get<string>('cliPath', 'claude');

    const permissionMode = options?.permissionMode ||
      config.get<string>('permissionMode', 'full-access');

    const args = [
      '-p',
      '--verbose',
      '--output-format', 'stream-json',
      '--input-format', 'stream-json',
      '--include-partial-messages',
    ];

    // Skip replay when forking (webview handles history via forkInit) or
    // when resuming for edit-and-resend (webview already has truncated history).
    if (!options?.skipReplay && !options?.fork) {
      args.push('--replay-user-messages');
    }

    // Reset before each (re)start; only the full-access branch re-enables it.
    this.controlProtocolEnabled = false;
    this.handshakeSent = false;

    // Smart Search: explicit allowedTools list overrides permission-mode handling.
    // Forces the supervised branch (no bypassPermissions) so the agent stays read-only.
    if (options?.allowedTools && options.allowedTools.length > 0) {
      args.push('--allowedTools', options.allowedTools.join(','));
    } else if (permissionMode === 'full-access') {
      // Full Access: bypass all permission checks so tools run without approval.
      args.push('--permission-mode', 'bypassPermissions');
      // ...but AskUserQuestion/ExitPlanMode always return "ask" from checkPermissions,
      // so under plain bypassPermissions they collapse into an "Answer questions?"
      // error and the model proceeds without a real answer. Routing permission asks
      // through stdio makes the CLI emit a can_use_tool control_request and block
      // until we respond, turning those tools into a true synchronous pause. Every
      // other tool is still auto-bypassed by the CLI and never reaches our handler.
      args.push('--permission-prompt-tool', 'stdio');
      this.controlProtocolEnabled = true;
    } else if (permissionMode === 'supervised') {
      // Supervised: restrict to read-only tools via --allowedTools
      args.push(
        '--allowedTools',
        'Read,Grep,Glob,LS,Task,WebFetch,WebSearch,TodoRead,TodoWrite,AskUserQuestion,ExitPlanMode'
      );
    }

    // Smart Search: append the search-agent system prompt.
    if (options?.appendSystemPrompt) {
      args.push('--append-system-prompt', options.appendSystemPrompt);
    }

    // Add model flag if specified (from config or explicit option)
    // Guard: skip display-only labels like "Codex (default)" that aren't real model IDs
    const rawModel = options?.model ||
      vscode.workspace.getConfiguration('claudeMirror').get<string>('model', '');
    const selectedModel = rawModel && !rawModel.includes('(') ? rawModel : '';
    if (selectedModel) {
      args.push('--model', selectedModel);
    }

    const effortLevel = options?.effortLevel ||
      vscode.workspace.getConfiguration('claudeMirror').get<string>('effortLevel', '');
    if (effortLevel) {
      args.push('--effort', effortLevel);
    }

    // Fast mode: applied via a --settings overlay file (no dedicated CLI flag
    // exists). The path is quoted because the CLI is spawned through a shell;
    // a JSON-string value would be mangled by cmd.exe, but a quoted path is not.
    const fastMode = options?.fastMode ??
      vscode.workspace.getConfiguration('claudeMirror').get<boolean>('fastMode', false);
    if (fastMode) {
      const settingsPath = this.writeFastModeSettingsFile();
      if (settingsPath) {
        args.push('--settings', `"${settingsPath}"`);
      }
    }

    if (options?.resume) {
      args.push('--resume', options.resume);
      if (options.fork) {
        args.push('--fork-session');
      }
    }

    const cwd =
      options?.cwd ||
      vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ||
      undefined;

    this._cancelledByUser = false;
    this.startModel = selectedModel;
    this.startCwd = cwd || '';

    this.log(`Spawning: ${cliPath} ${args.join(' ')}`);
    this.log(`CWD: ${cwd || '(none)'}`);

    // Build sanitized env; inject user's API key from SecretStorage if configured
    const apiKey = await getStoredApiKey(this.context.secrets);
    const mcpSecretEnv = await new McpSecretsService(this.context.secrets).getInjectedEnv();
    let env = { ...buildClaudeCliEnv(apiKey), ...mcpSecretEnv };
    this.log(`Env: hasAnthropicKey=${!!apiKey} mcpSecretVars=${Object.keys(mcpSecretEnv).length}`);

    if (options?.claudeConfigDir) {
      env.CLAUDE_CONFIG_DIR = options.claudeConfigDir;
      this.log(
        `Claude account profile env: profileId=${options.claudeAccountProfileId ?? '(unknown)'} ` +
          `CLAUDE_CONFIG_DIR=${this.compactConfigDirForLog(options.claudeConfigDir)}`,
      );
    }

    // Inject Particle Accelerator environment if available
    if (this.particleAcceleratorEnvBuilder) {
      try {
        env = { ...env, ...this.particleAcceleratorEnvBuilder(env) };
        this.log('Particle Accelerator env injected');
      } catch (err) {
        this.log(`Particle Accelerator env injection failed: ${err instanceof Error ? err.message : err}`);
      }
    }

    // Inject Workspace Access Guard environment (runs before SPA)
    if (this.workspaceAccessGuardEnvBuilder) {
      try {
        env = { ...env, ...this.workspaceAccessGuardEnvBuilder() };
        this.log('Workspace Access Guard env injected');
      } catch (err) {
        this.log(`Workspace Access Guard env injection failed: ${err instanceof Error ? err.message : err}`);
      }
    }

    // Inject Super Particle Accelerator environment if available
    if (this.superParticleAcceleratorEnvBuilder) {
      try {
        env = { ...env, ...this.superParticleAcceleratorEnvBuilder(env) };
        this.log('Super Particle Accelerator env injected');
      } catch (err) {
        this.log(`Super Particle Accelerator env injection failed: ${err instanceof Error ? err.message : err}`);
      }
    }

    // Signal secret protection to the CLI process and hooks
    if (this.secretProtectionEnabled) {
      env.CLAUI_SECRET_PROTECTION = '1';
    }

    const child = spawn(cliPath, args, {
      cwd,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: true,
    });
    this.process = child;
    const generation = ++this.generation;
    // Requests addressed to an older process can never be answered now.
    this.rejectPendingControlRequests((pending) => pending.generation !== generation, 'The Claude process was restarted.');

    this.log(`Process spawned, PID: ${child.pid ?? 'unknown'}`);
    this.stdoutBuffer = '';

    child.stdout!.on('data', (chunk: Buffer) => {
      // A killed CLI can still deliver output after a newer one was spawned. It
      // would mix into the shared stdoutBuffer and pass for output of the new
      // process. Compared by generation and not by `this.process`: after a plain
      // stop or exit nothing replaced the process, and its last output (the
      // final `result` can follow the exit event) still counts.
      if (generation !== this.generation) return;
      this.handleStdoutChunk(chunk);
    });

    child.stderr!.on('data', (chunk: Buffer) => {
      this.emit('stderr', chunk.toString('utf-8'));
    });

    // Guard against stale exit/error handlers: only null this.process if the
    // exiting process is still the current one.  During edit-and-resend the old
    // process is stop()'d and a new one start()'d; the old exit fires
    // asynchronously and must NOT overwrite the new process reference.
    child.on('exit', (code, signal) => {
      const isCurrent = this.process === child;
      const exitInfo: ProcessExitInfo = {
        code,
        signal,
        superseded: !isCurrent && (this.process !== null || this.inFlightStart !== null),
      };
      // 'ended' goes first so its listeners see the old process gone before any
      // 'exit' listener (crash recovery, cancel auto-resume) spawns a new one.
      if (isCurrent) {
        this.markEnded(generation, 'exited');
      }
      this.emit('exit', exitInfo);
      if (this.process === child) {
        this.process = null;
      }
    });

    child.on('error', (err) => {
      if (this.process === child) {
        this.markEnded(generation, 'exited');
      }
      this.emit('error', err);
      if (this.process === child) {
        this.process = null;
      }
    });

    // Activate the control protocol: the CLI will only emit can_use_tool requests
    // after this handshake. Sent as the first stdin line so it is processed before
    // the caller's first user message (the CLI reads stdin FIFO).
    if (this.controlProtocolEnabled) {
      this.sendInitialize();
    }

    const spawnedInfo: ProcessSpawnedInfo = {
      generation,
      resumeSessionId: options?.resume ?? null,
      fork: !!options?.fork,
    };
    this.emit('spawned', spawnedInfo);
  }

  /** Emit 'ended' once for `generation` and fail its pending control requests. */
  private markEnded(generation: number, reason: 'stopped' | 'exited'): void {
    if (generation <= this.endedGeneration) {
      return;
    }
    this.endedGeneration = generation;
    this.rejectPendingControlRequests((pending) => pending.generation === generation, 'The Claude process ended.');
    const endedInfo: ProcessEndedInfo = { generation, sessionId: this.sessionId, reason };
    this.emit('ended', endedInfo);
  }

  /** Generation of the running process, or null when none is running. */
  get currentGeneration(): number | null {
    return this.process ? this.generation : null;
  }

  /**
   * Send a control_request and resolve with the CLI's `response` payload
   * (rejects with the CLI's error text, on timeout, or when the process ends).
   * `generation` pins the request to one process: a restarted process rejects it.
   */
  sendControlRequest(
    request: RemoteControlControlRequest['request'],
    options: { generation?: number; timeoutMs?: number } = {},
  ): Promise<Record<string, unknown> | undefined> {
    if (!this.process) {
      return Promise.reject(new Error('The Claude process is not running.'));
    }
    if (options.generation !== undefined && options.generation !== this.generation) {
      return Promise.reject(new Error('The Claude process was restarted.'));
    }
    // The initialize handshake is only sent at spawn in full-access mode.
    if (!this.handshakeSent) {
      this.sendInitialize();
    }
    const timeoutMs = options.timeoutMs ?? 60_000;
    const requestId = `claui-ctl-${this.generation}-${++this.controlRequestSeq}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingControlRequests.delete(requestId);
        // Outcome unknown: the CLI may still apply the request later.
        const timeoutError = new Error(`No reply from the Claude CLI after ${Math.round(timeoutMs / 1000)}s.`) as Error & { code?: string };
        timeoutError.code = CONTROL_REQUEST_TIMEOUT;
        reject(timeoutError);
      }, timeoutMs);
      this.pendingControlRequests.set(requestId, { generation: this.generation, resolve, reject, timer });
      try {
        this.send({ type: 'control_request', request_id: requestId, request });
        this.log(`Control protocol: sent ${request.subtype} requestId=${requestId}`);
      } catch (err) {
        clearTimeout(timer);
        this.pendingControlRequests.delete(requestId);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  /** Match a control_response to a pending request. Returns false when it was not ours to wait for. */
  private resolveControlResponse(parsed: Record<string, unknown>): boolean {
    const response = (parsed.response ?? {}) as { subtype?: string; request_id?: string; response?: unknown; error?: unknown };
    const requestId = typeof response.request_id === 'string' ? response.request_id : '';
    const pending = this.pendingControlRequests.get(requestId);
    if (!pending) {
      return false;
    }
    this.pendingControlRequests.delete(requestId);
    clearTimeout(pending.timer);
    if (response.subtype === 'error') {
      const errorText = typeof response.error === 'string' && response.error ? response.error : 'Control request failed.';
      this.log(`Control protocol: requestId=${requestId} failed: ${errorText.slice(0, 200)}`);
      pending.reject(new Error(errorText));
    } else {
      this.log(`Control protocol: requestId=${requestId} succeeded`);
      pending.resolve(
        response.response && typeof response.response === 'object' ? (response.response as Record<string, unknown>) : undefined,
      );
    }
    return true;
  }

  private rejectPendingControlRequests(shouldReject: (pending: PendingControlRequest) => boolean, message: string): void {
    for (const [requestId, pending] of this.pendingControlRequests) {
      if (shouldReject(pending)) {
        this.pendingControlRequests.delete(requestId);
        clearTimeout(pending.timer);
        pending.reject(new Error(message));
      }
    }
  }

  /** Parse stdout as newline-delimited JSON */
  private handleStdoutChunk(chunk: Buffer): void {
    this.stdoutBuffer += chunk.toString('utf-8');
    const lines = this.stdoutBuffer.split('\n');
    // Keep the last incomplete line in the buffer
    this.stdoutBuffer = lines.pop() || '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) {
        continue;
      }
      try {
        const parsed = JSON.parse(trimmed) as Record<string, unknown>;
        // Control protocol round-trips (can_use_tool requests, handshake replies)
        // are handled here and must NOT flow into the demux/store pipeline.
        if (parsed.type === 'control_request') {
          this.handleIncomingControlRequest(parsed);
          continue;
        }
        if (parsed.type === 'control_response') {
          if (!this.resolveControlResponse(parsed)) {
            this.log(`control_response (reply to host): ${trimmed.slice(0, 160)}`);
          }
          continue;
        }
        const event = parsed as unknown as CliOutputEvent;
        if (event.type === 'system' && event.subtype === 'init') {
          this.sessionId = event.session_id;
        }
        this.emit('event', event);
      } catch {
        // Happy CLI emits session ID as a raw "[DEV] Session: <id>" line
        // instead of a JSON system/init event. Capture it and synthesize
        // a system/init event so the entire downstream pipeline works.
        if (!this.sessionId) {
          const happySessionMatch = trimmed.match(/^\[DEV\] Session:\s*(\S+)/);
          if (happySessionMatch) {
            this.sessionId = happySessionMatch[1];
            this.log(`Happy session ID captured from raw line: ${this.sessionId}`);
            const syntheticInit: CliOutputEvent = {
              type: 'system',
              subtype: 'init',
              session_id: this.sessionId,
              model: this.startModel || 'unknown',
              tools: [],
              cwd: this.startCwd,
              mcp_servers: [],
            };
            this.emit('event', syntheticInit);
          }
        }
        // Non-JSON line (e.g. progress indicators) - emit as raw
        this.emit('raw', trimmed);
      }
    }
  }

  /** Send a message to the CLI process via stdin */
  send(message: CliInputMessage): void {
    if (!this.process?.stdin?.writable) {
      this.log(`stdin not writable: process=${!!this.process} stdin=${!!this.process?.stdin} writable=${this.process?.stdin?.writable}`);
      throw new Error('Process is not running or stdin is not writable');
    }
    const json = JSON.stringify(message);
    this.log(`stdin write (${json.length} bytes): type=${message.type}`);
    this.process.stdin.write(json + '\n');
    if (message.type === 'user' && this.origin) {
      this.origin.promptSent = true;
    }
  }

  /** Send a user text message */
  sendUserMessage(text: string): void {
    this.log(`sendUserMessage: ${text.length} chars`);
    this.send({ type: 'user', message: { role: 'user', content: text } });
  }

  /** Activate the control protocol. Without this handshake the CLI never emits
   *  can_use_tool requests, so AskUserQuestion/ExitPlanMode would silently fail. */
  private sendInitialize(): void {
    try {
      this.send({
        type: 'control_request',
        request_id: `claui-init-${Date.now()}`,
        request: { subtype: 'initialize', hooks: {} },
      });
      this.handshakeSent = true;
      this.log('Control protocol: sent initialize handshake');
    } catch (err) {
      this.log(`Control protocol: initialize handshake failed: ${err instanceof Error ? err.message : err}`);
    }
  }

  /** Route an incoming control_request from the CLI. The only subtype produced
   *  under our flags is can_use_tool (for AskUserQuestion/ExitPlanMode). */
  private handleIncomingControlRequest(req: Record<string, unknown>): void {
    const request = (req.request ?? {}) as Record<string, unknown>;
    const subtype = request.subtype as string | undefined;
    const requestId = req.request_id as string | undefined;

    if (subtype === 'can_use_tool' && requestId) {
      const toolName = (request.tool_name as string) ?? '';
      const input = (request.input as Record<string, unknown>) ?? {};
      const toolUseId = request.tool_use_id as string | undefined;
      this.log(`Control protocol: can_use_tool tool=${toolName} requestId=${requestId}`);
      if (toolName === 'AskUserQuestion' || toolName === 'ExitPlanMode') {
        // Defer to the UI; the CLI stays blocked until respondPermission() is called.
        const payload: PermissionRequestPayload = { requestId, toolName, input, toolUseId };
        this.emit('permissionRequest', payload);
      } else {
        // Under bypassPermissions only always-"ask" tools reach us; allow anything else.
        this.respondPermission(requestId, { behavior: 'allow', updatedInput: input });
      }
      return;
    }

    // Unknown subtype: reply so the CLI is never left blocked waiting on us.
    this.log(`Control protocol: unhandled control_request subtype=${subtype}`);
    if (requestId) {
      this.respondPermission(requestId, {
        behavior: 'deny',
        message: `Unsupported control request: ${subtype}`,
      });
    }
  }

  /** Resolve a pending can_use_tool request. Allow injects updatedInput (for
   *  AskUserQuestion this carries the user's answers); deny carries a message. */
  respondPermission(requestId: string, result: PermissionResult): void {
    this.send({
      type: 'control_response',
      response: { subtype: 'success', request_id: requestId, response: result },
    });
    this.log(`Control protocol: respondPermission requestId=${requestId} behavior=${result.behavior}`);
  }

  /** Request in-place context compaction by posting the `/compact` slash
   *  command as a user message. The CLI has no `compact` control_request
   *  subtype (it answers "Unsupported control request subtype: compact");
   *  `/compact` is a local command that headless (-p stream-json) mode runs
   *  when it arrives as text. Sent mid-turn, the CLI queues it and compacts
   *  right after the current turn. On success it emits
   *  system/compact_boundary (trigger "manual"), the summary and a
   *  "<local-command-stdout>" user envelope, then a result with num_turns 0. */
  sendCompact(instructions?: string): void {
    const trimmedInstructions = instructions?.trim();
    const commandText = trimmedInstructions ? `/compact ${trimmedInstructions}` : '/compact';
    this.log(`sendCompact: posting "${commandText.slice(0, 80)}"`);
    this.send({ type: 'user', message: { role: 'user', content: commandText } });
  }

  /** Kill the entire process tree via the shared killTree utility. */
  private killTree(): void {
    if (!this.process) {
      return;
    }
    this.log(`Killing process tree for PID ${this.process.pid ?? 'unknown'}`);
    killProcessTree(this.process);
  }

  /** Cancel the current request by killing the process.
   *  The polite control_request cancel is unreliable (CLI acknowledges but
   *  continues generating), so we kill the process instead. The SessionTab
   *  exit handler detects `cancelledByUser` and auto-resumes the session,
   *  letting the user continue chatting. */
  sendCancel(): void {
    this._cancelledByUser = true;

    if (!this.process) {
      return;
    }

    // Close stdin + kill the entire process tree to guarantee it stops
    try { this.process.stdin?.end(); } catch { /* already closed */ }
    this.killTree();
  }

  /** Close stdin without killing the process (e.g. signal fork phase 1 to finish). */
  endStdin(): void {
    try { this.process?.stdin?.end(); } catch { /* already closed */ }
  }

  /** Gracefully stop the process */
  stop(): void {
    if (this.process) {
      this.markEnded(this.generation, 'stopped');
      try { this.process.stdin?.end(); } catch { /* already closed */ }
      this.killTree();
      this.process = null;
      this.sessionId = null;
    }
  }

  get isRunning(): boolean {
    return this.process !== null;
  }

  get currentSessionId(): string | null {
    return this.sessionId;
  }

  /** How the current (or last) process was started; null before the first start(). */
  get conversationOrigin(): Readonly<ConversationOrigin> | null {
    return this.origin;
  }

  /** PID of the spawned shell wrapper for the CLI, or undefined when not running.
   *  Used by the memory dashboard to enumerate active CLI process trees. */
  get pid(): number | undefined {
    return this.process?.pid;
  }

  /** Seed the session id for a resumed session before the CLI emits system/init.
   *  In pipe mode the CLI emits init only after the first stdin message, so any
   *  feature that needs the session id between resume and first turn (e.g.
   *  edit-and-resend on a freshly restored tab) would otherwise see null. */
  seedSessionId(id: string): void {
    if (!this.sessionId) {
      this.sessionId = id;
      this.log(`Seeded session id from caller: ${id}`);
    }
  }

  /** Whether the last exit was triggered by a user cancel */
  get cancelledByUser(): boolean {
    return this._cancelledByUser;
  }

  private compactConfigDirForLog(configDir: string): string {
    const profilesRoot = path.join(this.context.globalStorageUri.fsPath, 'claude-profiles');
    const relative = path.relative(profilesRoot, configDir);
    if (relative && !relative.startsWith('..') && !path.isAbsolute(relative)) {
      return `<globalStorage>/claude-profiles/${relative.replace(/\\/g, '/')}`;
    }
    return configDir;
  }
}
