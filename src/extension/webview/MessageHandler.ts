import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import type { ClaudeProcessManager } from '../process/ClaudeProcessManager';
import type { ControlProtocol } from '../process/ControlProtocol';
import type { StreamDemux } from '../process/StreamDemux';
import type { SessionNamer } from '../session/SessionNamer';
import type { ActivitySummarizer, ActivitySummary } from '../session/ActivitySummarizer';
import type { AdventureInterpreter } from '../session/AdventureInterpreter';
import type { TurnAnalyzer } from '../session/TurnAnalyzer';
import type { MessageTranslator } from '../session/MessageTranslator';
import type { PromptEnhancer } from '../session/PromptEnhancer';
import type { PromptTranslator } from '../session/PromptTranslator';
import type { PromptHistoryStore } from '../session/PromptHistoryStore';
import type { ProjectAnalyticsStore } from '../session/ProjectAnalyticsStore';
import { findSessionJsonlPath } from '../session/sessionPathResolver';
import type { AchievementService } from '../achievements/AchievementService';
import type { SkillGenService } from '../skillgen/SkillGenService';
import { getStoredApiKey, setStoredApiKey, maskApiKey } from '../process/envUtils';
import { readCodexModelOptions } from '../process/codexModelCache';
import {
  BridgeProviderService,
  isBridgeCliCommand,
  isBridgeInstallValue,
  isBridgeModelValue,
} from '../bridge/BridgeProviderService';
import type { TokenUsageRatioTracker } from '../session/TokenUsageRatioTracker';
import type { DeveloperUsageReporter } from '../usage/DeveloperUsageReporter';
import type { CheckpointManager } from '../session/CheckpointManager';
import { parseUsageLimitError } from '../process/usageLimitParser';
import type { PromptBlockDetails, PromptBlockNoticeIdentity } from '../process/promptBlock';
import type { BlockedPromptDetailsService } from '../blocked-prompt/blockedPromptDetails';
import { BlockedPromptPublisher } from '../blocked-prompt/blockedPromptPublisher';
import { getBlockedPromptsRoot, resolveBlockedPromptFile } from '../blocked-prompt/blockedPromptFile';
import { AuthManager } from '../auth/AuthManager';
import type { ClaudeAccountProfile } from '../auth/ClaudeAccountProfileStore';
import { BugReportService } from '../feedback/BugReportService';
import { McpCliService } from '../mcp/McpCliService';
import { McpConfigService } from '../mcp/McpConfigService';
import { McpRegistryService } from '../mcp/McpRegistryService';
import { McpSecretsService } from '../mcp/McpSecretsService';
import { McpTemplateCatalog } from '../mcp/McpTemplateCatalog';
import { openHtmlPreviewPanel } from './HtmlPreviewPanel';
import { processFileDropRequest } from './droppedFiles';
import type {
  AdventureBeatMessage,
  ExtensionToWebviewMessage,
  DlpMessageMetadata,
  BlockedPromptFileRange,
  McpConfigPaths,
  McpMutationRecord,
  McpServerInfo,
  ProviderCapabilities,
  ProviderId,
  TurnSemantics,
  TypingTheme,
  MessageColorScheme,
  TurnCategory,
  TurnRecord,
  WebviewImageData,
  WebviewToExtensionMessage,
} from '../types/webview-messages';
import type {
  SystemInitEvent,
  AssistantMessage,
  UserMessage,
  ResultSuccess,
  ResultError,
  ContentBlock,
  PermissionResult,
} from '../types/stream-json';
import type { PermissionRequestPayload } from '../process/ClaudeProcessManager';
import { remoteControlTap } from '../remote-control/RemoteControlTap';
import type { DlpDecision } from '../../shared/secret-protection/types';

/**
 * Minimal interface that MessageHandler needs to communicate with a webview.
 * Decouples MessageHandler from the concrete WebviewProvider class,
 * allowing each SessionTab to provide its own panel-based bridge.
 */
export interface WebviewBridge {
  postMessage(msg: ExtensionToWebviewMessage): void;
  onMessage(callback: (msg: WebviewToExtensionMessage) => void): void;
  /** Signal that a deliberate stop+restart is in progress (e.g. edit-and-resend).
   *  The exit handler should suppress the sessionEnded message for this cycle. */
  setSuppressNextExit?(suppress: boolean): void;
  /** Switch the running session to a different model (stop + resume with new --model flag) */
  switchModel?(model: string): Promise<void>;
  /** The model selected in THIS tab's picker ('' = CLI Default). Per-tab, so the
   *  model setting echoed to the webview reflects this session's own choice
   *  rather than a global value shared across every session and window. */
  getSelectedModel?(): string;
  /** Restart the CLI process while preserving the live conversation (stop + --resume).
   *  Used by the MCP panel so config changes load without losing the chat. */
  restartWithCurrentSession?(): Promise<void>;
  /** Replace the conversation with a fresh CLI session (no --resume) on this tab's
   *  own model, cwd, account and bridge backend. Used by /clear and the plan
   *  approval "clear context" option. Rejects when the spawn fails. */
  restartFresh?(): Promise<void>;
  /** Save project analytics immediately (called before session clear/reset to avoid data loss) */
  saveProjectAnalyticsNow?(): void;
  /** Optional per-tab CLI override (e.g. Happy provider uses `happy` instead of `claude`) */
  getCliPathOverride?(): string | null;
  /** Update per-tab CLI override (used when switching between Claude and Happy within the same tab) */
  setCliPathOverride?(pathOrNull: string | null): void;
  /** Provider currently routed by this tab */
  getProvider?(): ProviderId;
  getClaudeAccountProfile?(): ClaudeAccountProfile | null;
  getClaudeConfigDir?(): string | null;
  /** Remote Control (Phone & Web): share this tab's session with claude.ai/code and the Claude app. */
  enableRemoteControl?(): void;
  disableRemoteControl?(): void;
  copyRemoteControlLink?(): Promise<void>;
  openRemoteControlLink?(): Promise<void>;
  /** Post this tab's current Remote Control state to its webview. */
  sendRemoteControlState?(): void;
  /** Start a btw background session (fork from current, send first message) */
  startBtwSession?(promptText: string): void;
  /** Send a follow-up message in the active btw session */
  sendBtwMessage?(text: string): void;
  /** Close the active btw session */
  closeBtwSession?(): void;
  /** Start the automatic Claude<->Codex review loop on this tab. */
  startReviewLoop?(): void;
  /** Stop an in-flight review loop. */
  stopReviewLoop?(): void;
  /** Notify the tab the user took a manual action (stops any running review loop). */
  notifyUserActivity?(): void;
  /** Enable/disable auto-review for the current session only (per-tab, in-memory). */
  setReviewLoopSessionEnabled?(enabled: boolean): void;
  /** Start a fresh, merge-focused assistant seeded with the conflict file list */
  startMergeAssistant?(opts: { targetCwd: string; conflictFiles: string[]; sourceBranch: string; targetBranch: string }): void;
  /** Send a follow-up message in the active merge assistant */
  sendMergeAssistantMessage?(text: string): void;
  /** Close/kill the active merge assistant (kill-before-teardown) */
  closeMergeAssistant?(): void;
  /** Trigger end-of-session summarization on demand (e.g. from the stop button).
   *  The handler captures the current sessionId synchronously so this can be called
   *  immediately before processManager.stop() resets it. Fire-and-forget. */
  requestEndOfSessionSummary?(reason: 'completed' | 'crashed' | 'stopped'): void;
  /** Silent crash resume: true iff this tab is armed for a transparent CLI respawn
   *  on the next user send/focus. */
  isSilentResumeArmed?(): boolean;
  /** Silent crash resume: queue text for delivery once the resumed CLI is ready
   *  and trigger the respawn (idempotent). Returns the deferred-message id so
   *  callers can correlate `messageDeferred` -> delivered/failed. */
  enqueueSilentResume?(text: string): { id: string };
  /** Deferred first spawn: true iff this tab was opened without spawning its CLI
   *  yet. The first user send must await ensureStarted() before delivering text,
   *  so a missing provider never blocks opening the panel or errors before the
   *  first prompt. */
  isStartDeferred?(): boolean;
  /** Perform the deferred first spawn now (idempotent + concurrency-safe). */
  ensureStarted?(): Promise<void>;
}

/**
 * Bridges communication between the webview UI and the Claude process.
 * Translates webview postMessages into CLI commands and
 * StreamDemux events into webview messages.
 */
/** Tool names that require user approval when the CLI pauses after calling them */
const APPROVAL_TOOLS = ['ExitPlanMode', 'AskUserQuestion'];
/** If ExitPlanMode approve does not auto-resume quickly, send a proceed nudge */
/** Max times Bug 10 can re-open an ExitPlanMode approval cycle before permanently suppressing.
 *  Without this limit, the model can loop: work -> ExitPlanMode -> approve -> work -> ExitPlanMode... */
const MAX_EXITPLANMODE_REOPENS = 2;
const EXIT_PLANMODE_APPROVE_RESUME_FALLBACK_DELAY_MS = 5000;
const EXIT_PLANMODE_APPROVE_MAX_WAIT_MS = 30000;

function isApprovalToolName(name: string): boolean {
  const normalized = name.trim().toLowerCase();
  return APPROVAL_TOOLS.some((tool) => {
    const t = tool.toLowerCase();
    return normalized === t || normalized.endsWith(`.${t}`);
  });
}

function isEnterPlanModeTool(name: string): boolean {
  const normalized = name.trim().toLowerCase();
  return normalized === 'enterplanmode' || normalized.endsWith('.enterplanmode');
}

/** Tool name sets for turn categorization (Session Vitals) */
const CODE_WRITE_TOOLS = ['Write', 'Edit', 'NotebookEdit', 'MultiEdit'];
const RESEARCH_TOOLS = ['Read', 'Grep', 'Glob', 'WebSearch', 'WebFetch'];
const COMMAND_TOOLS = ['Bash', 'Terminal'];
const AGENT_TOOLS = ['Agent', 'Task', 'dispatch_agent'];

const CLAUDE_PROVIDER_CAPABILITIES: ProviderCapabilities = {
  supportsPlanApproval: true,
  supportsCompact: true,
  supportsFork: true,
  supportsImages: true,
  supportsGitPush: true,
  supportsTranslation: true,
  supportsPromptEnhancer: true,
  supportsCodexConsult: true,
  supportsPermissionModeSelector: true,
  supportsLiveTextStreaming: true,
  supportsConversationDiskReplay: true,
  supportsCostUsd: true,
};

function categorizeTurn(toolNames: string[], isError: boolean): TurnCategory {
  if (isError) return 'error';
  if (toolNames.length === 0) return 'discussion';
  const baseNames = toolNames.map(n => n.includes('__') ? n.split('__').pop()! : n);
  if (baseNames.some(n => n === 'Skill')) return 'skill';
  if (baseNames.some(n => AGENT_TOOLS.includes(n))) return 'research';
  if (baseNames.some(n => CODE_WRITE_TOOLS.includes(n))) return 'code-write';
  if (baseNames.some(n => COMMAND_TOOLS.includes(n))) return 'command';
  if (baseNames.some(n => RESEARCH_TOOLS.includes(n))) return 'research';
  return 'success';
}

/**
 * Extract plain text from a CLI content field.
 * The CLI's `content` may be a plain string OR a ContentBlock[] array (CLI data format gotcha).
 */
function extractTextFromContent(content: string | ContentBlock[] | unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .filter((b: any) => b.type === 'text' && typeof b.text === 'string')
      .map((b: any) => b.text)
      .join('\n');
  }
  return String(content ?? '');
}

export class MessageHandler {
  private log: (msg: string) => void = () => {};
  private firstMessageSent = false;
  private sessionNamer: SessionNamer | null = null;
  private titleCallback: ((title: string) => void) | null = null;
  private firstPromptCallback: ((prompt: string) => void) | null = null;

  /** Tool names seen in the current assistant message (cleared on messageStart) */
  private currentMessageToolNames: string[] = [];
  /** Adventure semantic metadata collected during the current assistant message */
  private currentAdventureArtifacts = new Set<string>();
  private currentAdventureIndicators = new Set<string>();
  private currentAdventureCommandTags = new Set<string>();
  /** Set when the CLI pauses waiting for plan/question approval */
  private pendingApprovalTool: string | null = null;
  /** Set after user responds to approval - suppresses stale re-notifications from late events */
  private approvalResponseProcessed = false;
  /** Control-protocol can_use_tool request the CLI is currently blocked on
   *  (AskUserQuestion/ExitPlanMode). While set, the CLI will not advance until we
   *  call processManager.respondPermission(); every user action that resolves the
   *  approval bar must route through here instead of injecting a user message. */
  private pendingPermissionRequest: PermissionRequestPayload | null = null;
  /** Last known input_tokens from AssistantMessage (always present, unlike ResultSuccess.usage) */
  private lastAssistantInputTokens = 0;
  /** Largest single-request prompt (input + cache write + cache read) in the current
   *  turn; decides prompt-length price tiers (Haiku 5.5 over 100K). Reset per result. */
  private turnMaxRequestPromptTokens = 0;
  /** Timestamp of last automatic usage data refresh (to throttle API calls) */
  private lastUsageAutoFetchMs = 0;
  /** Model ID from the most recent messageStart (e.g. "claude-sonnet-4-20250514") */
  private currentTurnModel = '';
  /** Tracks whether EnterPlanMode was called in this session */
  private planModeActive = false;
  /** Tracks whether an ExitPlanMode approval cycle completed in this session.
   *  Set true when the user responds to ExitPlanMode (any action: approve/reject/feedback).
   *  Reset to false when EnterPlanMode is detected (new plan cycle starts).
   *  Used to suppress stale re-triggers from late assistantMessage events or replayed sessions. */
  private exitPlanModeProcessed = false;
  /** True once non-plan tool activity is seen after ExitPlanMode was approved. */
  private postExitPlanNonPlanActivityObserved = false;
  /** How many times Bug 10 re-open logic fired in the current macro-session.
   *  After MAX_EXITPLANMODE_REOPENS, further re-opens are suppressed. Reset on
   *  EnterPlanMode or session restart. */
  private exitPlanModeReopenCount = 0;
  /** Monotonic ID for approval-bar cycles (ExitPlanMode / AskUserQuestion) */
  private nextApprovalCycleId = 1;
  /** Cycle ID for the currently visible/preserved approval bar */
  private pendingApprovalCycleId: number | null = null;
  /** True if a post-approval assistant turn started (auto-resume observed) */
  private pendingApprovalCycleResumeObserved = false;
  /** True if the Claude turn completed after the approval bar appeared */
  private pendingApprovalCycleResultObserved = false;
  /** Delayed fallback: nudge Claude to proceed if ExitPlanMode approve did not auto-resume */
  private exitPlanApproveResumeFallbackTimer: ReturnType<typeof setTimeout> | null = null;
  /** Set when a manual compaction or a clear-context plan approval is requested. On next
   *  messageStart, resets exitPlanModeProcessed so the model can call ExitPlanMode again
   *  after compaction re-activates plan mode. */
  private compactPending = false;
  /** True between a manual compact_boundary and the result that closes the CLI's
   *  `/compact` command. User-role envelopes in that window (the summary and the
   *  "<local-command-stdout>Compacted" line) are compaction output, not input. */
  private manualCompactClosing = false;
  /** Context size after the last manual compaction (compact_boundary post_tokens). */
  private manualCompactPostTokens: number | null = null;
  /** Shows prompts a UserPromptSubmit hook refused, and recognizes the empty
   *  `result` that closes one: that result is not a conversation turn. */
  private readonly blockedPrompts = new BlockedPromptPublisher({
    getCurrentSessionId: () => this.processManager.currentSessionId,
    post: (message) => this.webview.postMessage(message),
    forgetRefusedText: (text) => remoteControlTap.forgetRefusedText(this.tabId, text),
    log: (message) => this.log(message),
  });
  /** Folder the refused-text files live under (extension global storage). */
  private blockedPromptStoragePath: string | null = null;
  private exitPlanApproveResumeFallbackCycleId: number | null = null;
  /** True while the CLI is between messageStart and result (assistant turn in progress) */
  private inAssistantTurn = false;
  /** Guard: the last CLI result event handled. The same event object is delivered twice
   *  (the direct wireProcessEvents path AND the demux 'result' listener), so a repeat
   *  of this reference is skipped. */
  private lastHandledResultEvent: ResultSuccess | ResultError | null = null;
  /** Thinking effort level detected from system init or content blocks (reset per message) */
  private currentThinkingEffort: string | null = null;
  /** Session-level effort (from CLI init or user config); persists across messages so
   *  the per-message badge reflects the actual effort instead of a hardcoded default */
  private sessionThinkingEffort: string | null = null;
  /** Separate timer for post-approve nudge, decoupled from approval cycle state so it
   *  won't be cancelled by result-handler cleanup or markApprovalCycleResumeObserved. */
  private postApproveNudgeTimer: ReturnType<typeof setTimeout> | null = null;
  /** True while an ExitPlanMode approval bar is shown in the webview.
   *  Unlike pendingApprovalTool (cleared by messageStart), this flag persists until:
   *  (a) user responds via button click or typed text, or
   *  (b) a non-plan tool starts (auto-dismiss).
   *  Used to set exitPlanModeProcessed even when pendingApprovalTool was already cleared. */
  private exitPlanModeBarActive = false;

  /** Activity summarizer: periodically summarizes tool activity via Haiku */
  private activitySummarizer: ActivitySummarizer | null = null;
  /** Visual Progress Mode: generates animated cards for tool events */
  private vpmProcessor: import('../session/VisualProgressProcessor').VisualProgressProcessor | null = null;
  private activitySummaryCallback: ((summary: ActivitySummary) => void) | null = null;
  /** Maps blockIndex -> toolName for tool_use blocks in the current message */
  private toolBlockNames: Map<number, string> = new Map();
  /** Maps blockIndex -> toolId for tool_use blocks in the current message */
  private toolBlockIds: Map<number, string> = new Map();
  /** Maps toolUseId -> { filePath, oldContent } for Write tools; flushed before each assistantMessage */
  private pendingWriteOldContent: Map<string, { filePath: string; oldContent: string }> = new Map();
  /** Maps blockIndex -> accumulated input_json_delta chunks (for enrichment context) */
  private toolBlockContexts: Map<number, string> = new Map();
  /** True once at least one tool blockStop was seen in the current message */
  private sawToolBlockStopThisMessage = false;
  /** Guard against duplicate fallback extraction from repeated assistant snapshots */
  private fallbackToolUseRecordedForMessage = false;
  /** Getter for the session/tab name, injected by SessionTab */
  private getSessionName: (() => string) | null = null;
  /** Message translator for Hebrew translation feature */
  private messageTranslator: MessageTranslator | null = null;
  /** Adventure interpreter for dungeon crawler beat generation */
  private adventureInterpreter: AdventureInterpreter | null = null;
  /** Turn analyzer for semantic analysis (dashboard insights) */
  private turnAnalyzer: TurnAnalyzer | null = null;
  /** Prompt enhancer for AI-powered prompt improvement */
  private promptEnhancer: PromptEnhancer | null = null;
  /** Prompt translator for translating prompts to English */
  private promptTranslator: PromptTranslator | null = null;
  /** Babel Fish: unified bi-directional translation toggle */
  private babelFishEnabled = false;
  /** Babel Fish: track message IDs already sent for translation (dedup partial snapshots) */
  private babelFishTranslatedIds = new Set<string>();
  /** Skill generation service (global, shared across tabs) */
  private skillGenService: SkillGenService | null = null;
  /** Skill usage tracker (global, shared across tabs) */
  private skillUsageTracker: import('../skillgen/SkillUsageTracker').SkillUsageTracker | null = null;
  /** Global token-usage ratio tracker (shared across all tabs) */
  private tokenRatioTracker: TokenUsageRatioTracker | null = null;
  /** Global developer usage reporter (admin usage dashboard; shared across all tabs) */
  private developerUsageReporter: DeveloperUsageReporter | null = null;
  /** Per-session checkpoint manager for revert/redo of file changes */
  private checkpointManager: CheckpointManager | null = null;

  /** Bash command strings seen in the current assistant message */
  private currentBashCommands: string[] = [];
  /** Last user message text (for TurnAnalyzer context) */
  private lastUserMessageText = '';
  /** Ring buffer of last 5 user message texts (for bug-repeat detection) */
  private recentUserMessages: string[] = [];
  /** Dedup: last userMessage text posted to webview, with timestamp.
   *  Prevents duplicate display from key-repeat, CLI echo, or any other source. */
  private lastPostedUserMsg: { text: string; time: number } | null = null;
  /** One-time handoff context staged by provider switch. Appended only to the first user turn. */
  private pendingHandoffPrompt: string | null = null;

  /** Usage-limit deferred-send mode (Claude-only) */
  private usageLimitActive = false;
  private usageLimitResetAtMs: number | null = null;
  private usageLimitResetDisplay = '';
  private usageLimitRawMessage = '';
  private queuedUsagePrompt: { text: string; images?: WebviewImageData[] } | null = null;
  private queuedUsageScheduledSendAtMs: number | null = null;
  private queuedUsageTimer: ReturnType<typeof setTimeout> | null = null;
  /** True when the current queued prompt was armed by Auto-Continue (not a manual queue). */
  private queuedUsageAutoArmed = false;

  /** User-scheduled message (independent from usage-limit queue) */
  private scheduledPrompt: { text: string; images?: WebviewImageData[] } | null = null;
  private scheduledPromptAtMs: number | null = null;
  private scheduledPromptTimer: ReturnType<typeof setTimeout> | null = null;

  /** Turn counter for Session Vitals (reset on session clear) */
  private turnIndex = 0;
  /** Monotonic beat counter for Adventure widget (must be unique per beat, not per turn). */
  private adventureBeatIndex = 0;
  /** Last assistant message ID for TurnRecord association */
  private lastMessageId = '';

  /** Codex consultation: timestamp when the request was sent (for latency tracking) */
  private _codexConsultStartedAt: number | null = null;
  /** Codex consultation: timeout timer to cancel hung MCP calls */
  private _codexConsultTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
  /** Codex consultation timeout in ms (default: 120 seconds) */
  private static readonly CODEX_CONSULT_TIMEOUT_MS = 120_000;

  /** Extension-side TurnRecord accumulator for project analytics persistence */
  private turnRecords: TurnRecord[] = [];
  /** Project analytics store (injected, may be null if not wired) */
  private projectAnalyticsStore: ProjectAnalyticsStore | null = null;
  /** Workspace-scoped state for project-level persistence */
  private workspaceState: vscode.Memento | null = null;
  /** Global state for user-level persistence (e.g. onboarding flags) */
  private globalState: vscode.Memento | null = null;
  private secrets: vscode.SecretStorage | null = null;
  private authManager: AuthManager | null = null;
  private bugReportService: BugReportService | null = null;
  private logDir = '';
  private extensionVersion = '0.0.0';
  private currentRuntimeMcpServers: McpServerInfo[] = [];
  private pendingMcpMutations: McpMutationRecord[] = [];
  private mcpConfigPaths: McpConfigPaths | null = null;
  private mcpLastError: string | null = null;
  private readonly mcpCliService: McpCliService;
  private readonly mcpConfigService: McpConfigService;
  private readonly mcpRegistryService: McpRegistryService;
  private readonly mcpTemplateCatalog = new McpTemplateCatalog();
  private mcpSecretsService: McpSecretsService | null = null;

  /** Chat search service for cross-session content search */
  private chatSearchService: import('../session/ChatSearchService').ChatSearchService | null = null;

  /** Memory sampler for the dashboard memory tab (shared instance, set after construction) */
  private memorySampler: import('../process/ProcessMemorySampler').ProcessMemorySampler | null = null;
  /** Workstream map manager (shared instance, set after construction) */
  private workstreamManager: import('../workstream/WorkstreamManager').WorkstreamManager | null = null;
  /** Particle Accelerator service (shared instance, set after construction) */
  private particleAcceleratorService: import('../particle-accelerator/ParticleAcceleratorService').ParticleAcceleratorService | null = null;
  /** Session store for accessing session metadata (needed by workstream classification) */
  private sessionStore: import('../session/SessionStore').SessionStore | null = null;
  /** Returns session IDs for all currently open tabs (injected by TabManager via SessionTab) */
  private openTabSessionIdsGetter: (() => string[]) | null = null;
  /** Active interval timer for streaming memory snapshots; null when streaming is off. */
  private memoryStreamTimer: ReturnType<typeof setInterval> | null = null;
  /** True while a memory sample is in-flight (avoid overlapping queries). */
  private memorySampleInFlight = false;

  constructor(
    private readonly tabId: string,
    private readonly webview: WebviewBridge,
    private readonly processManager: ClaudeProcessManager,
    private readonly control: ControlProtocol,
    private readonly demux: StreamDemux,
    private readonly promptHistoryStore: PromptHistoryStore,
    private readonly achievementService: AchievementService,
    skillGenServiceParam?: SkillGenService
  ) {
    this.mcpCliService = new McpCliService(() => this.getClaudeCliPath(), (msg) => this.log(`[MCP CLI] ${msg}`));
    this.mcpConfigService = new McpConfigService(this.mcpCliService, (msg) => this.log(`[MCP Config] ${msg}`));
    this.mcpRegistryService = new McpRegistryService((msg) => this.log(`[MCP Registry] ${msg}`));
    if (skillGenServiceParam) {
      this.skillGenService = skillGenServiceParam;
    }
  }

  setLogger(logger: (msg: string) => void): void {
    this.log = logger;
  }

  /** Stage one-time handoff context to be injected into the next user turn. */
  setPendingHandoffPrompt(prompt: string): void {
    const trimmed = prompt.trim();
    this.pendingHandoffPrompt = trimmed || null;
    this.log(`[Handoff] staged deferred context: chars=${trimmed.length}`);
  }

  /** Clear staged one-time handoff context (called on fresh/restarted sessions). */
  clearPendingHandoffPrompt(): void {
    this.pendingHandoffPrompt = null;
  }

  /**
   * Reset deferred/session-bound UI state when the host starts/stops/restarts a
   * session outside the normal webview command flow.
   */
  resetTransientStateForHostLifecycle(
    reason: string,
    options?: { notifyWebview?: boolean; clearHandoff?: boolean },
  ): void {
    const notifyWebview = options?.notifyWebview ?? true;
    const clearHandoff = options?.clearHandoff ?? true;
    this.log(`[Lifecycle] Resetting deferred state (${reason})`);
    this.clearUsageLimitState(`host lifecycle: ${reason}`, {
      notifyWebview,
      clearQueuedPrompt: true,
    });
    this.clearScheduledPromptState(notifyWebview);
    this.exitPlanModeBarActive = false;
    this.cancelExitPlanApproveResumeFallback();
    this.cancelPostApproveNudge();
    this.clearApprovalTracking();
    this.clearCodexConsultTimeout();
    this._codexConsultStartedAt = null;
    if (clearHandoff) {
      this.clearPendingHandoffPrompt();
    }
  }

  dispose(): void {
    this.discardPendingBlockedPrompts();
    this.resetTransientStateForHostLifecycle('handler dispose', {
      notifyWebview: false,
    });
    this.stopMemoryStream();
  }

  setBlockedPromptDetails(service: BlockedPromptDetailsService, globalStoragePath: string): void {
    this.blockedPrompts.setDetails(service);
    this.blockedPromptStoragePath = globalStoragePath;
  }

  /** The conversation is about to be replaced, or `loadedSessionId` was just loaded:
   *  drop block notices still being prepared. */
  discardPendingBlockedPrompts(loadedSessionId?: string): void {
    this.blockedPrompts.conversationReplaced(loadedSessionId);
  }

  /** A CLI process is up: pending block notices survive only when it continues the same session,
   *  and the closing result of the previous process is not waited for any more. */
  handleConversationProcessStarted(info: { resumeSessionId: string | null; fork: boolean }): void {
    this.blockedPrompts.processStarted(info);
  }

  /** Attach a SessionNamer for auto-generating tab titles */
  setSessionNamer(namer: SessionNamer): void {
    this.sessionNamer = namer;
  }

  /** Register a callback invoked when a session name is generated */
  onSessionNameGenerated(callback: (title: string) => void): void {
    this.titleCallback = callback;
  }

  /** Register a callback invoked when the first user prompt is captured */
  onFirstPromptCaptured(callback: (prompt: string) => void): void {
    this.firstPromptCallback = callback;
  }

  /** Attach an ActivitySummarizer for periodic tool activity summaries */
  setActivitySummarizer(summarizer: ActivitySummarizer): void {
    this.activitySummarizer = summarizer;
  }

  /** Attach a VisualProgressProcessor for VPM card generation */
  setVpmProcessor(processor: import('../session/VisualProgressProcessor').VisualProgressProcessor): void {
    this.vpmProcessor = processor;
    processor.setLogger(this.log);
    processor.setPostMessage((msg) => this.webview.postMessage(msg as any));
  }

  /** Register a callback invoked when an activity summary is generated */
  onActivitySummaryGenerated(callback: (summary: ActivitySummary) => void): void {
    this.activitySummaryCallback = callback;
  }

  /** Inject a getter for the current session/tab name (used for git push commit messages) */
  setSessionNameGetter(getter: () => string): void {
    this.getSessionName = getter;
  }

  /** Attach a MessageTranslator for Hebrew translation feature */
  setMessageTranslator(translator: MessageTranslator): void {
    this.messageTranslator = translator;
  }

  /** Attach an AdventureInterpreter for dungeon crawler beat generation */
  setAdventureInterpreter(interpreter: AdventureInterpreter): void {
    this.adventureInterpreter = interpreter;
  }

  /** Attach a PromptEnhancer for AI-powered prompt improvement */
  setPromptEnhancer(enhancer: PromptEnhancer): void {
    this.promptEnhancer = enhancer;
  }

  /** Attach a PromptTranslator for translating prompts to English */
  setPromptTranslator(translator: PromptTranslator): void {
    this.promptTranslator = translator;
  }

  /** Attach the global SkillGenService */
  setSkillGenService(service: SkillGenService): void {
    this.skillGenService = service;
  }

  /** Attach the global SkillUsageTracker */
  setSkillUsageTracker(tracker: import('../skillgen/SkillUsageTracker').SkillUsageTracker): void {
    this.skillUsageTracker = tracker;
  }

  /** Attach a TurnAnalyzer for semantic analysis (dashboard insights) */
  setTurnAnalyzer(analyzer: TurnAnalyzer): void {
    this.turnAnalyzer = analyzer;
    analyzer.onAnalysisComplete((messageId: string, semantics: TurnSemantics) => {
      this.webview.postMessage({ type: 'turnSemantics', messageId, semantics });
    });
  }

  /** Attach a ProjectAnalyticsStore for persisting session summaries */
  setProjectAnalyticsStore(store: ProjectAnalyticsStore): void {
    this.projectAnalyticsStore = store;
  }

  /** Attach workspaceState for project-level persistence (e.g. ultrathink lock) */
  setWorkspaceState(ws: vscode.Memento): void {
    this.workspaceState = ws;
  }

  /** Attach globalState for user-level persistence (e.g. onboarding flags) */
  setGlobalState(gs: vscode.Memento): void {
    this.globalState = gs;
  }

  /** Attach the global TokenUsageRatioTracker */
  setTokenRatioTracker(tracker: TokenUsageRatioTracker): void {
    this.tokenRatioTracker = tracker;
  }

  /** Attach the global DeveloperUsageReporter (admin usage dashboard) */
  setDeveloperUsageReporter(reporter: DeveloperUsageReporter): void {
    this.developerUsageReporter = reporter;
  }

  setCheckpointManager(manager: CheckpointManager): void {
    this.checkpointManager = manager;
  }

  /** Set the log directory path for bug reports */
  setLogDir(dir: string): void {
    this.logDir = dir;
  }

  /** Set the extension version for bug reports */
  setExtensionVersion(version: string): void {
    this.extensionVersion = version;
  }

  /** Provide SecretStorage for API key management */
  setSecrets(secrets: vscode.SecretStorage): void {
    this.secrets = secrets;
    this.mcpSecretsService = new McpSecretsService(secrets);
  }

  /** Provide Claude auth manager for login/logout/status actions */
  setAuthManager(manager: AuthManager): void {
    this.authManager = manager;
  }

  refreshClaudeAuthStatus(): void {
    void this.sendClaudeAuthStatus();
  }

  /** Provide the shared memory sampler (used by the dashboard memory tab). */
  setMemorySampler(sampler: import('../process/ProcessMemorySampler').ProcessMemorySampler): void {
    this.memorySampler = sampler;
  }

  /** Provide the shared WorkstreamManager (used by the workstream map feature). */
  setWorkstreamManager(manager: import('../workstream/WorkstreamManager').WorkstreamManager): void {
    this.workstreamManager = manager;
  }

  /** Shared worktree controller (set after construction by TabManager). */
  private worktreeController: import('../worktree/WorktreeController').WorktreeController | null = null;

  setWorktreeController(controller: import('../worktree/WorktreeController').WorktreeController): void {
    this.worktreeController = controller;
  }

  /** Build + post the joined worktree/sessions list to this tab's webview. */
  private async handleGetWorktreeList(): Promise<void> {
    if (!this.worktreeController) { return; }
    try {
      const list = await this.worktreeController.buildList();
      this.webview.postMessage(list);
    } catch (e) {
      this.log(`[Worktree] list failed: ${e instanceof Error ? e.message : String(e)}`);
      this.webview.postMessage({ type: 'worktreeList', worktrees: [], isGitRepo: false });
    }
  }

  private async handleCreateWorktree(msg: {
    name: string;
    baseBranch?: string;
    startSession: boolean;
  }): Promise<void> {
    if (!this.worktreeController) { return; }
    const result = await this.worktreeController.create({
      name: msg.name,
      baseBranch: msg.baseBranch,
      startSession: msg.startSession,
    });
    this.webview.postMessage(result);
    await this.handleGetWorktreeList();
  }

  private async handleCreateWorktreeSession(worktreePath: string): Promise<void> {
    if (!this.worktreeController) { return; }
    await this.worktreeController.createSession(worktreePath);
    await this.handleGetWorktreeList();
  }

  private async handleRemoveWorktree(worktreePath: string, force: boolean): Promise<void> {
    if (!this.worktreeController) { return; }
    const result = await this.worktreeController.remove(worktreePath, force);
    this.webview.postMessage(result);
    await this.handleGetWorktreeList();
  }

  private async handleListBranches(): Promise<void> {
    if (!this.worktreeController) { return; }
    this.webview.postMessage(await this.worktreeController.listBranches());
  }

  private async handleGetMergePreview(sourcePath: string, targetBranch?: string): Promise<void> {
    if (!this.worktreeController) { return; }
    this.webview.postMessage(await this.worktreeController.previewMerge(sourcePath, targetBranch));
  }

  private async handleCommitWorktree(worktreePath: string, message: string, targetBranch?: string): Promise<void> {
    if (!this.worktreeController) { return; }
    const result = await this.worktreeController.commitSource(worktreePath, message);
    this.webview.postMessage(result);
    await this.handleGetWorktreeList();
    // Committing changed the source branch; refresh the wizard's preview.
    if (result.success) {
      this.webview.postMessage(await this.worktreeController.previewMerge(worktreePath, targetBranch));
    }
  }

  private async handlePerformMerge(req: {
    sourcePath: string;
    targetBranch: string;
    strategy: 'merge' | 'squash' | 'ff';
    commitMessage?: string;
    allowMainSwitch: boolean;
    removeAfter: boolean;
    pushAfter: boolean;
  }): Promise<void> {
    if (!this.worktreeController) { return; }
    const result = await this.worktreeController.performMerge(req);
    this.webview.postMessage(result);
    await this.handleGetWorktreeList();
  }

  private async handleAbortMerge(targetPath: string, squash: boolean): Promise<void> {
    if (!this.worktreeController) { return; }
    const result = await this.worktreeController.abortMerge(targetPath, squash);
    this.webview.postMessage(result);
    await this.handleGetWorktreeList();
  }

  private async handleCompleteMerge(
    targetPath: string,
    opts: { squash: boolean; message?: string; preSha?: string },
  ): Promise<void> {
    if (!this.worktreeController) { return; }
    const result = await this.worktreeController.completeMerge(targetPath, opts);
    this.webview.postMessage(result);
    await this.handleGetWorktreeList();
  }

  private async handleUndoMerge(
    targetPath: string,
    opts: { mode: 'revert' | 'discard'; strategy: 'merge' | 'squash' | 'ff'; newSha: string; preSha?: string },
  ): Promise<void> {
    if (!this.worktreeController) { return; }
    const result = await this.worktreeController.undoMerge(targetPath, opts);
    this.webview.postMessage(result);
    await this.handleGetWorktreeList();
  }

  private async handleOpenConflictFiles(targetPath: string, files: string[]): Promise<void> {
    if (!this.worktreeController) { return; }
    await this.worktreeController.openConflictFiles(targetPath, files);
  }

  private async handleRefreshMergeConflicts(targetPath: string): Promise<void> {
    if (!this.worktreeController) { return; }
    const conflictFiles = await this.worktreeController.refreshConflicts(targetPath);
    this.webview.postMessage({ type: 'mergeConflictsRefreshed', targetPath, conflictFiles });
  }

  setParticleAcceleratorService(service: import('../particle-accelerator/ParticleAcceleratorService').ParticleAcceleratorService): void {
    this.particleAcceleratorService = service;
  }

  /** Secret Protection service (shared instance, set after construction) */
  private secretProtectionService: import('../secret-protection/SecretProtectionService').SecretProtectionService | null = null;

  setSecretProtectionService(service: import('../secret-protection/SecretProtectionService').SecretProtectionService): void {
    this.secretProtectionService = service;
  }

  /** Super Particle Accelerator service (shared instance, set after construction) */
  private superParticleAcceleratorService: import('../super-particle-accelerator/SuperParticleAcceleratorService').SuperParticleAcceleratorService | null = null;

  setSuperParticleAcceleratorService(service: import('../super-particle-accelerator/SuperParticleAcceleratorService').SuperParticleAcceleratorService): void {
    this.superParticleAcceleratorService = service;
  }

  /** Workspace Access Guard service (shared instance, set after construction) */
  private workspaceAccessGuardService: import('../workspace-access-guard/WorkspaceAccessGuardService').WorkspaceAccessGuardService | null = null;

  setWorkspaceAccessGuardService(service: import('../workspace-access-guard/WorkspaceAccessGuardService').WorkspaceAccessGuardService): void {
    this.workspaceAccessGuardService = service;
  }

  /** Provide the SessionStore for accessing session metadata. */
  setSessionStore(store: import('../session/SessionStore').SessionStore): void {
    this.sessionStore = store;
  }

  /** Provide a getter for open tab session IDs (used to scope workstream classification). */
  setOpenTabSessionIdsGetter(getter: () => string[]): void {
    this.openTabSessionIdsGetter = getter;
  }

  /** Read the API key from SecretStorage (returns undefined if no key set) */
  private async getApiKey(): Promise<string | undefined> {
    if (!this.secrets) return undefined;
    return getStoredApiKey(this.secrets);
  }

  /** Send current API key status to the webview */
  private async sendApiKeySetting(): Promise<void> {
    if (!this.secrets) {
      this.webview.postMessage({ type: 'apiKeySetting', hasKey: false, maskedKey: '' });
      return;
    }
    const key = await this.secrets.get('claudeMirror.anthropicApiKey');
    this.webview.postMessage({
      type: 'apiKeySetting',
      hasKey: !!key,
      maskedKey: maskApiKey(key ?? undefined),
    });
  }

  private getClaudeCliPath(): string {
    const configured = vscode.workspace.getConfiguration('claudeMirror').get<string>('cliPath', 'claude');
    return (configured || 'claude').trim() || 'claude';
  }

  private getWorkstreamProjectId(): string {
    const wsFolder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    return wsFolder ?? 'default';
  }

  private async promptForExternalWorkFolderPath(requestedPath?: string): Promise<string | undefined> {
    const initial = requestedPath?.trim();
    if (initial) {
      return this.normalizeUserEnteredPath(initial);
    }

    const workspacePath = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    const value = await vscode.window.showInputBox({
      prompt: 'Enter a folder path to import as an external workstream',
      placeHolder: workspacePath ? path.join(workspacePath, 'docs') : 'C:\\path\\to\\external-work-folder',
      ignoreFocusOut: true,
      validateInput: (input) => {
        const normalized = this.normalizeUserEnteredPath(input);
        if (!normalized) { return 'Folder path is required'; }
        if (!fs.existsSync(normalized)) { return 'Folder does not exist'; }
        try {
          if (!fs.statSync(normalized).isDirectory()) { return 'Path must be a folder'; }
        } catch (err) {
          return err instanceof Error ? err.message : String(err);
        }
        return undefined;
      },
    });

    return value ? this.normalizeUserEnteredPath(value) : undefined;
  }

  private normalizeUserEnteredPath(value: string): string {
    let normalized = value.trim();
    if ((normalized.startsWith('"') && normalized.endsWith('"')) || (normalized.startsWith("'") && normalized.endsWith("'"))) {
      normalized = normalized.slice(1, -1);
    }
    if (normalized === '~') {
      normalized = process.env.USERPROFILE || process.env.HOME || normalized;
    } else if (normalized.startsWith('~/') || normalized.startsWith('~\\')) {
      const home = process.env.USERPROFILE || process.env.HOME;
      if (home) {
        normalized = path.join(home, normalized.slice(2));
      }
    }
    return path.resolve(normalized);
  }

  private async handleWorkstreamExternalFolderImport(requestedPath?: string): Promise<void> {
    this.log(`[WorkstreamMap] External folder import requested path="${requestedPath ?? ''}" workstreamManager=${!!this.workstreamManager}`);
    if (!this.workstreamManager) {
      this.webview.postMessage({ type: 'workstreamMapError', message: 'Workstream manager not available. Try reloading VS Code.' });
      return;
    }

    const folderPath = await this.promptForExternalWorkFolderPath(requestedPath);
    if (!folderPath) {
      this.log('[WorkstreamMap] External folder import canceled');
      return;
    }

    const projectId = this.getWorkstreamProjectId();
    this.webview.postMessage({ type: 'workstreamMapClassifying', progress: 0, phase: 'Starting external folder import...' });
    this.workstreamManager.onProgress((progress, phase) => {
      this.webview.postMessage({ type: 'workstreamMapClassifying', progress, phase });
    });

    const state = await this.workstreamManager.ingestExternalFolder(projectId, folderPath);
    this.webview.postMessage({ type: 'workstreamMapData', data: state });
    if (this.workstreamManager.getPortfolioManager()) {
      const portfolioState = await this.workstreamManager.getPortfolioManager()!.getPortfolioState();
      const currentWorkspacePath = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
      this.webview.postMessage({ type: 'workstreamPortfolioData', data: portfolioState, currentWorkspacePath });
    }
    void vscode.window.showInformationMessage(`Imported external work folder: ${path.basename(folderPath)}`);
  }

  private quoteTerminalArg(value: string): string {
    if (!value || !/[\s"]/u.test(value)) {
      return value;
    }
    return `"${value.replace(/"/g, '\\"')}"`;
  }

  private getActiveProvider(): ProviderId {
    return this.webview.getProvider?.() ?? 'claude';
  }

  private getCliPathOverride(): string | undefined {
    return this.webview.getCliPathOverride?.() ?? undefined;
  }

  /** Force a bridge tab's `bridge:*` model onto a webview-driven (re)start or
   *  resume that would otherwise pass no model. The bridge runtime needs an
   *  explicit backend whenever its per-session store has no entry yet (e.g. a
   *  session spawned but never messaged), otherwise cli.ts exits with
   *  "no backend selected". Returns {} for non-bridge tabs, so Claude/Happy
   *  behaviour is unchanged. */
  private bridgeSpawnModelOption(): { model?: string } {
    const selected = this.webview.getSelectedModel?.() ?? '';
    if (isBridgeCliCommand(this.getCliPathOverride()) && isBridgeModelValue(selected)) {
      return { model: selected };
    }
    return {};
  }

  private getWorkspacePath(): string | undefined {
    return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  }

  private sendMcpCatalog(): void {
    this.webview.postMessage({
      type: 'mcpCatalog',
      templates: this.mcpTemplateCatalog.listTemplates(),
    });
  }

  private async refreshMcpInventory(runtimeServers = this.currentRuntimeMcpServers): Promise<void> {
    const workspacePath = this.getWorkspacePath();
    try {
      const configSnapshot = await this.mcpConfigService.readSnapshot(workspacePath);
      this.mcpConfigPaths = configSnapshot.configPaths;
      this.mcpLastError = configSnapshot.lastError ?? null;

      const inventory = this.mcpRegistryService.mergeInventory(
        runtimeServers,
        configSnapshot.servers,
        this.pendingMcpMutations,
        { hasRuntimeSession: this.processManager.isRunning && !!this.processManager.currentSessionId }
      );
      this.pendingMcpMutations = this.mcpRegistryService.pruneSatisfiedMutations(
        inventory.servers,
        this.pendingMcpMutations
      );

      this.webview.postMessage({
        type: 'mcpInventory',
        servers: inventory.servers,
        pendingRestartCount: inventory.pendingRestartCount,
        configPaths: configSnapshot.configPaths,
        lastError: configSnapshot.lastError,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.mcpLastError = message;
      this.webview.postMessage({
        type: 'mcpInventory',
        servers: runtimeServers,
        pendingRestartCount: 0,
        configPaths: this.mcpConfigPaths ?? this.mcpConfigService.getConfigPaths(workspacePath),
        lastError: message,
      });
      this.webview.postMessage({
        type: 'mcpOperationResult',
        success: false,
        operation: 'refresh',
        error: message,
      });
    }
  }

  private isClaudeMcpManageable(): boolean {
    return this.getActiveProvider() === 'claude';
  }

  private postMcpOperationResult(result: {
    success: boolean;
    operation: string;
    name?: string;
    error?: string;
    restartNeeded?: boolean;
    nextAction?: 'restart-session' | 'reconnect' | 'sign-in' | 'approve-project' | 'open-config' | 'none';
  }): void {
    this.webview.postMessage({
      type: 'mcpOperationResult',
      success: result.success,
      operation: result.operation,
      name: result.name,
      error: result.error,
      restartNeeded: result.restartNeeded,
      nextAction: result.nextAction,
    });
  }

  private async previewMcpAddServer(
    name: string,
    config: import('../types/webview-messages').McpServerConfig,
    scope: import('../types/webview-messages').McpScope
  ): Promise<void> {
    if (!this.isClaudeMcpManageable()) {
      throw new Error('MCP preview is available only in Claude tabs.');
    }
    const preview = this.mcpConfigService.buildAddServerPreview(name, this.withoutSecrets(config), scope, this.getWorkspacePath());
    this.webview.postMessage({ type: 'mcpDiffPreview', preview });
  }

  private withoutSecrets(config: import('../types/webview-messages').McpServerConfig): import('../types/webview-messages').McpServerConfig {
    const { secretValues: _secretValues, ...rest } = config;
    return rest;
  }

  private recordMcpMutation(name: string, scope: import('../types/webview-messages').McpScope, kind: McpMutationRecord['kind'], restartRequired: boolean): void {
    this.pendingMcpMutations = this.pendingMcpMutations.filter(
      (mutation) => !(mutation.name === name && mutation.scope === scope)
    );
    this.pendingMcpMutations.push({
      name,
      scope,
      kind,
      timestamp: Date.now(),
      restartRequired,
    });
  }

  private async handleMcpAddServer(
    name: string,
    config: import('../types/webview-messages').McpServerConfig,
    scope: import('../types/webview-messages').McpScope
  ): Promise<void> {
    if (!this.isClaudeMcpManageable()) {
      this.postMcpOperationResult({
        success: false,
        operation: 'add',
        name,
        error: 'MCP mutations are disabled outside Claude tabs.',
      });
      return;
    }

    await this.mcpCliService.addServer(name, this.withoutSecrets(config), scope);
    await this.mcpSecretsService?.storeSecretValues(name, scope, config.secretValues ?? {});
    this.recordMcpMutation(name, scope, 'added', true);
    await this.refreshMcpInventory();
    this.postMcpOperationResult({
      success: true,
      operation: 'add',
      name,
      restartNeeded: true,
      nextAction: 'restart-session',
    });
  }

  private async handleMcpRemoveServer(
    name: string,
    scope: import('../types/webview-messages').McpScope
  ): Promise<void> {
    if (!this.isClaudeMcpManageable()) {
      this.postMcpOperationResult({
        success: false,
        operation: 'remove',
        name,
        error: 'MCP mutations are disabled outside Claude tabs.',
      });
      return;
    }

    await this.mcpCliService.removeServer(name, scope);
    await this.mcpSecretsService?.deleteServerSecrets(name, scope);
    this.recordMcpMutation(name, scope, 'removed', true);
    await this.refreshMcpInventory();
    this.postMcpOperationResult({
      success: true,
      operation: 'remove',
      name,
      restartNeeded: true,
      nextAction: 'restart-session',
    });
  }

  private async handleMcpImportDesktop(): Promise<void> {
    if (!this.isClaudeMcpManageable()) {
      this.postMcpOperationResult({
        success: false,
        operation: 'importDesktop',
        error: 'MCP mutations are disabled outside Claude tabs.',
      });
      return;
    }

    const workspacePath = this.getWorkspacePath();
    const beforeSnapshot = await this.mcpConfigService.readSnapshot(workspacePath);
    await this.mcpCliService.importFromDesktop();
    const afterSnapshot = await this.mcpConfigService.readSnapshot(workspacePath);
    const beforeKeys = new Set(beforeSnapshot.servers.map((server) => `${server.name}::${server.scope}`));
    const importedServers = afterSnapshot.servers.filter(
      (server) => !beforeKeys.has(`${server.name}::${server.scope}`)
    );

    for (const server of importedServers) {
      this.recordMcpMutation(server.name, server.scope, 'imported', true);
    }

    await this.refreshMcpInventory();
    this.postMcpOperationResult({
      success: true,
      operation: 'importDesktop',
      restartNeeded: importedServers.length > 0,
      nextAction: importedServers.length > 0 ? 'restart-session' : 'none',
    });
  }

  private async handleMcpResetProjectChoices(): Promise<void> {
    if (!this.isClaudeMcpManageable()) {
      this.postMcpOperationResult({
        success: false,
        operation: 'resetProjectChoices',
        error: 'MCP mutations are disabled outside Claude tabs.',
      });
      return;
    }

    await this.mcpCliService.resetProjectChoices();
    await this.refreshMcpInventory();
    this.postMcpOperationResult({
      success: true,
      operation: 'resetProjectChoices',
      nextAction: 'none',
    });
  }

  private async handleMcpRestartSession(): Promise<void> {
    if (!this.isClaudeMcpManageable()) {
      this.postMcpOperationResult({
        success: false,
        operation: 'restartSession',
        error: 'Session restart is only available in Claude tabs.',
      });
      return;
    }

    if (!this.webview.restartWithCurrentSession) {
      this.postMcpOperationResult({
        success: false,
        operation: 'restartSession',
        error: 'This tab does not support in-place session restart.',
      });
      return;
    }

    // Delegate to SessionTab so the restart preserves the conversation:
    // stop + --resume with skipReplay (no duplicated history), session id
    // re-seeded, busy state cleared once the new process is up. Throws when
    // no session id is known yet; the dispatcher posts the failure result.
    await this.webview.restartWithCurrentSession();

    this.pendingMcpMutations = [];
    this.currentRuntimeMcpServers = [];
    await this.refreshMcpInventory();
    this.postMcpOperationResult({
      success: true,
      operation: 'restartSession',
      nextAction: 'none',
    });
  }

  private async openMcpConfig(scope?: McpServerInfo['scope']): Promise<void> {
    const targetPath = this.mcpConfigService.getConfigPathForScope(scope ?? 'project', this.getWorkspacePath());
    if (!targetPath) {
      void vscode.window.showInformationMessage('No MCP config file is available for that scope yet.');
      return;
    }
    if (!fs.existsSync(targetPath)) {
      void vscode.window.showInformationMessage(`MCP config file does not exist yet: ${targetPath}`);
      return;
    }

    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(targetPath));
    await vscode.window.showTextDocument(doc, { preview: false });
  }

  private openMcpLogs(): void {
    void vscode.commands.executeCommand('claudeMirror.openLogDirectory');
  }

  /**
   * Sync the tab's CLI path override with the currently configured provider setting.
   * This allows Claude <-> Happy switching within the same SessionTab when the user
   * changes the provider dropdown and then starts a new session.
   * Only relevant when the process is NOT running (about to start a new session).
   */
  private syncProviderOverrideForNewSession(): void {
    // Bridge tabs manage their own cliPathOverride (and report provider
    // 'claude'); the Claude/Happy provider dropdown must never overwrite it, or
    // a clear/restart would silently drop the bridge and start real Claude.
    if (isBridgeCliCommand(this.getCliPathOverride())) {
      return;
    }
    const configuredProvider = vscode.workspace
      .getConfiguration('claudeMirror')
      .get<ProviderId>('provider', 'claude');
    const currentProvider = this.getActiveProvider();

    if (configuredProvider === currentProvider) {
      return;
    }

    // Claude <-> Happy can be handled within the same SessionTab
    if (configuredProvider === 'remote') {
      const happyCliPath = vscode.workspace
        .getConfiguration('claudeMirror')
        .get<string>('happy.cliPath', 'happy');
      this.webview.setCliPathOverride?.(happyCliPath);
      this.log(`Provider override synced to Happy: ${happyCliPath}`);
    } else if (configuredProvider === 'claude' && currentProvider === 'remote') {
      this.webview.setCliPathOverride?.(null);
      this.log('Provider override cleared (switched back to Claude)');
    }
    // Note: switching to/from 'codex' requires a different tab type (CodexSessionTab),
    // so we don't handle it here - the user must open a new Codex tab.
  }

  private async sendClaudeAuthStatus(): Promise<void> {
    const fallback = { loggedIn: false, email: '', subscriptionType: '' };
    if (!this.authManager) {
      this.webview.postMessage({ type: 'claudeAuthStatus', ...fallback });
      return;
    }

    try {
      const status = await this.authManager.getAuthStatus(
        this.getClaudeCliPath(),
        this.webview.getClaudeAccountProfile?.() ?? null,
      );
      this.webview.postMessage({ type: 'claudeAuthStatus', ...status });
    } catch (err) {
      this.log(`Failed to get Claude auth status: ${err}`);
      this.webview.postMessage({ type: 'claudeAuthStatus', ...fallback });
    }
  }

  /** Update API key for all scheduler-based spawners (TurnAnalyzer, ActivitySummarizer) */
  private async refreshSchedulerApiKeys(): Promise<void> {
    const key = await this.getApiKey();
    this.turnAnalyzer?.setApiKey(key);
    this.activitySummarizer?.setApiKey(key);
  }

  /** Get accumulated TurnRecords for building a session summary */
  getTurnRecords(): TurnRecord[] {
    return this.turnRecords;
  }

  /**
   * Return accumulated TurnRecords and clear the internal buffer.
   * Used by SessionTab before clearing/restarting so analytics are captured.
   */
  flushTurnRecords(): TurnRecord[] {
    const records = this.turnRecords;
    this.turnRecords = [];
    return records;
  }

  /**
   * Post a userMessage to the webview, deduplicating CLI echoes against the
   * last optimistic send.
   *
   * Optimistic sends (isOptimistic=true) always go through and record the text.
   * CLI echoes (isOptimistic=false) are suppressed if they match the last
   * optimistic text, regardless of how much time has passed.  This fixes the
   * intermittent duplicate-prompt bug where the CLI echo arrives long after
   * the 2-second dedup window that was previously used.
   */
  private postCheckpointState(): void {
    if (!this.checkpointManager) return;
    const state = this.checkpointManager.getState();
    this.webview.postMessage({
      type: 'checkpointState',
      state,
    });
  }

  /**
   * Revert is destructive: it overwrites files on disk with their earlier
   * content and deletes files the assistant created during the reverted turns.
   * Require an explicit modal confirmation (an "are you sure?" step) before
   * performing the revert, and summarize the blast radius so the user knows
   * exactly what will be undone.
   */
  private async confirmAndRevertCheckpoint(turnIndex: number): Promise<void> {
    if (!this.checkpointManager) return;

    // Summarize how many files/turns will be affected for the confirmation copy.
    const affectedCheckpoints = this.checkpointManager
      .getState()
      .checkpoints.filter((cp) => cp.turnIndex >= turnIndex);
    const affectedFilePaths = new Set<string>();
    for (const checkpoint of affectedCheckpoints) {
      for (const filePath of checkpoint.filePaths) {
        affectedFilePaths.add(filePath);
      }
    }
    const fileCount = affectedFilePaths.size;
    const turnCount = affectedCheckpoints.length;
    const fileLabel = fileCount === 1 ? '1 file' : `${fileCount} files`;
    const turnLabel = turnCount === 1 ? '1 turn' : `${turnCount} turns`;

    const confirmation = await vscode.window.showWarningMessage(
      'Revert file changes from this prompt onwards?',
      {
        modal: true,
        detail:
          `${fileLabel} across ${turnLabel} will be restored to their earlier content on disk. ` +
          'Files the assistant created will be deleted. You can re-apply the changes with Redo unless you keep working after reverting.',
      },
      'Revert',
    );

    if (confirmation !== 'Revert') {
      this.log(`[CHECKPOINT] Revert cancelled by user (turnIndex=${turnIndex})`);
      return;
    }

    const cpRevertResult = this.checkpointManager.revert(turnIndex);
    this.webview.postMessage({
      type: 'checkpointResult',
      success: cpRevertResult.success,
      action: 'revert',
      targetTurnIndex: turnIndex,
      error: cpRevertResult.error,
      conflicts: cpRevertResult.conflicts.length > 0 ? cpRevertResult.conflicts : undefined,
    });
    this.postCheckpointState();
  }

  private resetCheckpointState(reason: string): void {
    if (!this.checkpointManager) return;
    this.log(`[CHECKPOINT] Resetting checkpoint state: ${reason}`);
    this.checkpointManager.reset();
    this.postCheckpointState();
  }

  private postUserMessage(
    content: ContentBlock[],
    isOptimistic = false,
    source: 'input' | 'auto-prompt' = 'input',
    dlpMetadata?: DlpMessageMetadata,
  ): void {
    const text = content
      .filter((b) => b.type === 'text')
      .map((b) => (b as any).text || '')
      .join('');
    if (!isOptimistic && this.lastPostedUserMsg && this.lastPostedUserMsg.text === text) {
      this.log(`Suppressed CLI echo duplicate: "${text.slice(0, 60)}..."`);
      return;
    }
    if (isOptimistic) {
      this.lastPostedUserMsg = { text, time: Date.now() };
    }
    this.webview.postMessage({ type: 'userMessage', content, source, ...dlpMetadata });
  }

  /**
   * Post CLI-injected synthetic content (skill body, sub-agent dispatch
   * context, system reminders) to the webview. The CLI emits these as
   * `type: "user"` envelopes with isMeta=true; they are NOT user input
   * and must not be rendered as "YOU".
   */
  private postSyntheticToolContent(content: ContentBlock[], sourceToolUseID?: string): void {
    this.webview.postMessage({
      type: 'syntheticToolContent',
      content,
      sourceToolUseID,
    });
  }

  /**
   * Resolve a DLP decision into the text to send, or null to block.
   * `require_approval` is fail-closed; approval flow handled via ExceptionStore on the broker.
   */
  private dlpMetadataFromDecision(decision: DlpDecision): DlpMessageMetadata {
    return {
      secretsDetected: decision.findings.length > 0,
      redactionApplied: decision.action === 'redact'
        || decision.action === 'summarize_locally'
        || decision.audit.redactionCount > 0,
    };
  }

  private resolveDlpDecision(decision: DlpDecision, composedText: string): string | null {
    switch (decision.action) {
      case 'block':
      case 'require_approval':
        this.log(`[SecretProtection] Prompt ${decision.action}: ${decision.reason}`);
        this.webview.postMessage({
          type: 'error',
          message: `Secret protection blocked this prompt: ${decision.reason}`,
        });
        return null;
      case 'redact':
        return decision.redactedContent ?? composedText;
      case 'summarize_locally':
        if (decision.safeSummary) { return decision.safeSummary; }
        this.log(`[SecretProtection] Prompt blocked (summarize_locally, no safe summary): ${decision.reason}`);
        this.webview.postMessage({
          type: 'error',
          message: `Secret protection blocked this prompt: ${decision.reason}`,
        });
        return null;
      case 'warn':
        this.log(`[SecretProtection] Prompt warning: ${decision.reason}`);
        return composedText;
      default:
        return composedText;
    }
  }

  private describeImageCaptures(images: WebviewImageData[], promptText: string): string {
    const mediaTypes = [...new Set(images.map((img) => img.mediaType))].join(',') || 'unknown';
    const totalBase64Bytes = images.reduce((sum, img) => sum + img.base64.length, 0);
    return [
      `image_count=${images.length}`,
      `media_types=${mediaTypes}`,
      `base64_chars=${totalBase64Bytes}`,
      `prompt_bytes=${Buffer.byteLength(promptText, 'utf8')}`,
    ].join('; ');
  }

  private async resolveBrowserCaptureDecision(
    images: WebviewImageData[],
    composedText: string,
  ): Promise<boolean> {
    if (images.length === 0) return true;
    const service = this.secretProtectionService;
    if (!service?.isEnabled()) {
      return true;
    }
    const broker = service.getBroker();
    if (!broker) return true;

    const decision = await broker.scanBrowserCapture(
      this.describeImageCaptures(images, composedText),
    );
    switch (decision.action) {
      case 'require_approval': {
        this.log(`[SecretProtection] Browser capture requires approval: ${decision.reason}`);
        const choice = await vscode.window.showWarningMessage(
          `Secret Protection: Image capture requires approval before sending to the model.`,
          { modal: true, detail: decision.approvalRequest?.description ?? decision.reason },
          'Send Anyway',
          'Remove Image',
        );
        if (choice === 'Send Anyway') {
          this.log(`[SecretProtection] User approved browser capture`);
          return true;
        }
        this.log(`[SecretProtection] User declined browser capture`);
        return false;
      }
      case 'block':
        this.log(`[SecretProtection] Browser capture ${decision.action}: ${decision.reason}`);
        this.webview.postMessage({
          type: 'error',
          message: `Secret protection blocked this image capture: ${decision.reason}`,
        });
        return false;
      case 'summarize_locally':
        if (!decision.safeSummary) {
          this.log(`[SecretProtection] Browser capture blocked (summarize_locally, no safe summary): ${decision.reason}`);
          this.webview.postMessage({
            type: 'error',
            message: `Secret protection blocked this image capture: ${decision.reason}`,
          });
          return false;
        }
        return true;
      case 'warn':
        this.log(`[SecretProtection] Browser capture warning: ${decision.reason}`);
        return true;
      default:
        return true;
    }
  }

  /**
   * Shared DLP-aware dispatch for deferred send paths (usage-limit queue, scheduled messages).
   * Scans the final payload (text + handoff), handles all DLP actions, and only commits side
   * effects (achievement, history, UI) after DLP approves.
   */
  /** First user send on a deferred-start tab: perform the real CLI spawn now,
   *  then dispatch the message through the normal DLP + send path. Any missing-
   *  CLI/Happy-fallback UX surfaces via the tab's exit/error handlers - i.e. only
   *  after this first prompt, never before. Concurrent first sends share a single
   *  spawn (see SessionTab.ensureStarted) and dispatch in arrival order. */
  private async startDeferredThenDispatch(text: string, images: WebviewImageData[]): Promise<void> {
    try {
      await this.webview.ensureStarted?.();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.log(`[DeferredStart] spawn failed: ${message}`);
      this.webview.postMessage({ type: 'error', message: `Failed to start session: ${message}` });
      this.webview.postMessage({ type: 'processBusy', busy: false });
      return;
    }
    await this.dlpScanAndDispatch(
      text,
      images,
      () => {},
      (message) => {
        this.log(`[DeferredStart] dispatch failed: ${message}`);
        this.webview.postMessage({ type: 'error', message: `Failed to send message: ${message}` });
      },
    );
  }

  private async dlpScanAndDispatch(
    text: string,
    images: WebviewImageData[],
    onSuccess: () => void,
    onError: (message: string) => void,
  ): Promise<void> {
    try {
      const hasImages = images.length > 0;
      const composedText = this.peekDeferredHandoffContext(text, { imageCount: images.length });

      if (!(await this.resolveBrowserCaptureDecision(images, composedText))) {
        onSuccess();
        return;
      }

      // DLP scan if enabled and scanPrompts setting is on
      let textToSend = composedText;
      let dlpRedacted = false;
      let dlpMetadata: DlpMessageMetadata | undefined;
      if (this.secretProtectionService?.isEnabled() && this.secretProtectionService.getSettings().scanPrompts) {
        const broker = this.secretProtectionService.getBroker();
        if (broker) {
          const decision = await broker.scanPromptSubmission(composedText);
          dlpMetadata = this.dlpMetadataFromDecision(decision);
          const resolved = this.resolveDlpDecision(decision, composedText);
          if (!resolved) {
            onSuccess();
            return;
          }
          textToSend = resolved;
          dlpRedacted = textToSend !== composedText;
        }
      }

      this.pendingHandoffPrompt = null;
      if (text.trim()) {
        this.achievementService.onUserPrompt(this.tabId, text);
      }
      const content: ContentBlock[] = [];
      if (text) { content.push({ type: 'text', text }); }
      for (const img of images) {
        content.push({
          type: 'image',
          source: { type: 'base64', media_type: img.mediaType, data: img.base64 },
        } as ContentBlock);
      }
      this.postUserMessage(content, true, 'input', dlpMetadata);
      if (hasImages) {
        this.control.sendWithImages(textToSend, images);
      } else {
        this.control.sendText(textToSend);
      }
      this.webview.postMessage({ type: 'processBusy', busy: true });
      this.triggerSessionNaming(text);
      if (text.trim() && !dlpRedacted) {
        void this.promptHistoryStore.addPrompt(text);
      }
      onSuccess();
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    }
  }

  /**
   * Build the composed payload text (user text + any staged handoff context) WITHOUT consuming
   * the handoff. Used by DLP scanning so the scan runs on the final text that will reach the model,
   * while preserving the handoff for retry if DLP blocks.
   */
  private peekDeferredHandoffContext(userText: string, opts?: { imageCount?: number }): string {
    const staged = this.pendingHandoffPrompt;
    if (!staged) {
      return userText;
    }
    const trimmedUser = userText.trim();
    const userPayload =
      trimmedUser ||
      ((opts?.imageCount ?? 0) > 0
        ? '[User attached image(s) without additional text.]'
        : '[User sent an empty message.]');
    return [
      'Context migrated from a previous provider session. Treat it as prior conversation history for this chat.',
      staged,
      'New user message:',
      userPayload,
    ].join('\n\n');
  }

  /**
   * Inject staged handoff context into the first outgoing user turn after provider switch.
   * The webview still shows only the user's raw text; this affects only the payload sent to CLI.
   */
  private consumeDeferredHandoffContext(userText: string, opts?: { imageCount?: number }): string {
    const staged = this.pendingHandoffPrompt;
    if (!staged) {
      return userText;
    }

    this.pendingHandoffPrompt = null;
    const trimmedUser = userText.trim();
    const userPayload =
      trimmedUser ||
      ((opts?.imageCount ?? 0) > 0
        ? '[User attached image(s) without additional text.]'
        : '[User sent an empty message.]');

    this.log(
      `[Handoff] injecting deferred context into first user turn: contextChars=${staged.length} userChars=${trimmedUser.length} images=${opts?.imageCount ?? 0}`,
    );

    return [
      'Context migrated from a previous provider session. Treat it as prior conversation history for this chat.',
      staged,
      'New user message:',
      userPayload,
    ].join('\n\n');
  }

  private isUsageDeferredSendBlocked(): boolean {
    return this.inAssistantTurn || !!this.pendingApprovalTool || this.exitPlanModeBarActive;
  }

  private formatUsageScheduledTime(ms: number): string {
    return new Intl.DateTimeFormat(undefined, {
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(ms));
  }

  private postUsageLimitState(): void {
    this.webview.postMessage({
      type: 'usageLimitDetected',
      active: this.usageLimitActive,
      resetAtMs: this.usageLimitResetAtMs ?? undefined,
      resetDisplay: this.usageLimitResetDisplay,
      rawMessage: this.usageLimitRawMessage,
    });
  }

  private postUsageQueuedPromptState(summary?: string): void {
    this.webview.postMessage({
      type: 'usageQueuedPromptState',
      queued: !!this.queuedUsagePrompt,
      scheduledSendAtMs: this.queuedUsageScheduledSendAtMs ?? undefined,
      summary,
    });
  }

  private clearQueuedUsageTimer(): void {
    if (this.queuedUsageTimer) {
      clearTimeout(this.queuedUsageTimer);
      this.queuedUsageTimer = null;
    }
  }

  private clearQueuedUsagePromptState(notifyWebview: boolean): void {
    this.clearQueuedUsageTimer();
    this.queuedUsagePrompt = null;
    this.queuedUsageScheduledSendAtMs = null;
    this.queuedUsageAutoArmed = false;
    if (notifyWebview) {
      this.postUsageQueuedPromptState();
    }
  }

  private clearUsageLimitState(reason: string, options?: { notifyWebview?: boolean; clearQueuedPrompt?: boolean }): void {
    const notifyWebview = options?.notifyWebview ?? true;
    const clearQueuedPrompt = options?.clearQueuedPrompt ?? true;
    this.log(`[UsageLimitQueue] Clearing usage-limit state (${reason})`);
    this.usageLimitActive = false;
    this.usageLimitResetAtMs = null;
    this.usageLimitResetDisplay = '';
    this.usageLimitRawMessage = '';
    if (clearQueuedPrompt) {
      this.clearQueuedUsagePromptState(false);
    }
    if (notifyWebview) {
      this.postUsageLimitState();
      if (clearQueuedPrompt) {
        this.postUsageQueuedPromptState();
      }
    }
  }

  private scheduleQueuedUsageDispatch(delayMs?: number): void {
    if (!this.queuedUsagePrompt || this.queuedUsageScheduledSendAtMs == null) {
      return;
    }
    this.clearQueuedUsageTimer();
    const computedDelay = delayMs != null
      ? Math.max(0, delayMs)
      : Math.max(0, this.queuedUsageScheduledSendAtMs - Date.now());
    this.queuedUsageTimer = setTimeout(() => {
      this.queuedUsageTimer = null;
      this.tryDispatchQueuedUsagePrompt();
    }, computedDelay);
  }

  private tryDispatchQueuedUsagePrompt(): void {
    if (!this.queuedUsagePrompt || this.queuedUsageScheduledSendAtMs == null) {
      return;
    }
    if (this.getActiveProvider() !== 'claude') {
      this.log('[UsageLimitQueue] Skipping queued dispatch: provider is not Claude');
      this.clearUsageLimitState('provider is not Claude during queued dispatch', { notifyWebview: true, clearQueuedPrompt: true });
      return;
    }
    if (!this.processManager.isRunning) {
      this.log('[UsageLimitQueue] Process not running at fire time; clearing queued prompt');
      this.clearUsageLimitState('process not running at queued dispatch time', {
        notifyWebview: true,
        clearQueuedPrompt: true,
      });
      return;
    }
    if (this.isUsageDeferredSendBlocked()) {
      this.log('[UsageLimitQueue] Process busy at fire time; retrying queued dispatch in 15s');
      this.scheduleQueuedUsageDispatch(15_000);
      return;
    }

    const queued = this.queuedUsagePrompt;
    const queuedImages = queued.images ?? [];
    const queuedText = queued.text;

    void this.dlpScanAndDispatch(
      queuedText, queuedImages,
      () => this.clearQueuedUsagePromptState(true),
      (message) => {
        this.log(`[UsageLimitQueue] Queued prompt dispatch failed: ${message}`);
        this.webview.postMessage({ type: 'error', message: `Failed to auto-send queued prompt: ${message}` });
        this.scheduleQueuedUsageDispatch(15_000);
      },
    );
  }

  private queuePromptUntilUsageReset(text: string, images?: WebviewImageData[]): void {
    if (this.getActiveProvider() !== 'claude') {
      this.log('[UsageLimitQueue] Ignoring queue request on non-Claude provider');
      return;
    }
    if (!this.usageLimitActive || this.usageLimitResetAtMs == null) {
      this.webview.postMessage({
        type: 'error',
        message: 'Usage-limit queue is not active. Send normally.',
      });
      return;
    }
    const normalizedImages = (images && images.length > 0) ? images : undefined;
    const hasPayload = text.trim().length > 0 || !!normalizedImages;
    if (!hasPayload) {
      return;
    }

    const wasQueued = !!this.queuedUsagePrompt;
    this.queuedUsagePrompt = { text, images: normalizedImages };
    this.queuedUsageScheduledSendAtMs = this.usageLimitResetAtMs + 60_000;
    this.queuedUsageAutoArmed = false;
    this.scheduleQueuedUsageDispatch();

    const scheduledLabel = this.formatUsageScheduledTime(this.queuedUsageScheduledSendAtMs);
    const summary = wasQueued
      ? `Queued prompt updated. The latest prompt will be sent at ${scheduledLabel}.`
      : `Prompt queued for ${scheduledLabel}.`;
    this.postUsageQueuedPromptState(summary);
    this.log(`[UsageLimitQueue] Prompt queued for ${scheduledLabel} (updated=${wasQueued})`);
  }

  private handleUsageLimitDetected(rawError: string): void {
    if (this.getActiveProvider() !== 'claude') {
      return;
    }
    const parsed = parseUsageLimitError(rawError);
    if (!parsed) {
      return;
    }
    this.usageLimitActive = true;
    this.usageLimitResetAtMs = parsed.resetAtMs;
    this.usageLimitResetDisplay = parsed.resetDisplay;
    this.usageLimitRawMessage = rawError;
    this.postUsageLimitState();
    this.log(
      `[UsageLimitQueue] Usage limit detected; resetAt=${new Date(parsed.resetAtMs).toISOString()} ` +
      `display="${parsed.resetDisplay}"`
    );
    this.maybeAutoQueueContinuePrompt();
  }

  /** When the Auto-Continue toggle is enabled, automatically queue the continuation
   *  prompt (default "המשך") to be sent one minute after the usage/session limit
   *  resets — no user typing required. Reuses the deferred-send scheduler/retry path. */
  private maybeAutoQueueContinuePrompt(): void {
    if (!this.usageLimitActive || this.usageLimitResetAtMs == null) {
      return;
    }
    if (this.getActiveProvider() !== 'claude') {
      return;
    }
    if (!this.isAutoContinueOnLimitEnabled()) {
      return;
    }
    const continueText = this.getAutoContinuePrompt();
    if (!continueText) {
      return;
    }
    this.queuedUsagePrompt = { text: continueText };
    this.queuedUsageScheduledSendAtMs = this.usageLimitResetAtMs + 60_000;
    this.queuedUsageAutoArmed = true;
    this.scheduleQueuedUsageDispatch();

    const scheduledLabel = this.formatUsageScheduledTime(this.queuedUsageScheduledSendAtMs);
    this.postUsageQueuedPromptState(
      `Auto-continue armed: "${continueText}" will be sent at ${scheduledLabel}.`
    );
    this.log(`[UsageLimitQueue] Auto-continue armed; "${continueText}" scheduled for ${scheduledLabel}`);
  }

  private isAutoContinueOnLimitEnabled(): boolean {
    return vscode.workspace
      .getConfiguration('claudeMirror.autoContinueOnLimit')
      .get<boolean>('enabled', false);
  }

  private getAutoContinuePrompt(): string {
    const raw = vscode.workspace
      .getConfiguration('claudeMirror.autoContinueOnLimit')
      .get<string>('prompt', 'המשך');
    const trimmed = (raw ?? '').trim();
    return trimmed || 'המשך';
  }

  // ---------- Scheduled Message Methods ----------

  private postScheduledMessageState(summary?: string): void {
    this.webview.postMessage({
      type: 'scheduledMessageState',
      scheduled: !!this.scheduledPrompt,
      text: this.scheduledPrompt?.text?.slice(0, 80),
      scheduledAtMs: this.scheduledPromptAtMs ?? undefined,
      summary,
    } as any);
  }

  private clearScheduledPromptTimer(): void {
    if (this.scheduledPromptTimer) {
      clearTimeout(this.scheduledPromptTimer);
      this.scheduledPromptTimer = null;
    }
  }

  private clearScheduledPromptState(notifyWebview: boolean): void {
    this.clearScheduledPromptTimer();
    this.scheduledPrompt = null;
    this.scheduledPromptAtMs = null;
    if (notifyWebview) {
      this.postScheduledMessageState();
    }
  }

  private schedulePromptDispatch(delayMs?: number): void {
    if (!this.scheduledPrompt || this.scheduledPromptAtMs == null) {
      return;
    }
    this.clearScheduledPromptTimer();
    const computedDelay = delayMs != null
      ? Math.max(0, delayMs)
      : Math.max(0, this.scheduledPromptAtMs - Date.now());
    this.scheduledPromptTimer = setTimeout(() => {
      this.scheduledPromptTimer = null;
      this.tryDispatchScheduledPrompt();
    }, computedDelay);
  }

  private tryDispatchScheduledPrompt(): void {
    if (!this.scheduledPrompt || this.scheduledPromptAtMs == null) {
      return;
    }
    if (!this.processManager.isRunning) {
      this.log('[ScheduledMessage] Process not running at fire time; clearing scheduled prompt');
      this.clearScheduledPromptState(true);
      this.webview.postMessage({
        type: 'error',
        message: 'Scheduled message cancelled: session is not running.',
      } as any);
      return;
    }
    if (this.isUsageDeferredSendBlocked()) {
      this.log('[ScheduledMessage] Process busy at fire time; retrying in 15s');
      this.schedulePromptDispatch(15_000);
      return;
    }

    const queued = this.scheduledPrompt;
    const queuedImages = queued.images ?? [];
    const queuedText = queued.text;

    void this.dlpScanAndDispatch(
      queuedText, queuedImages,
      () => this.clearScheduledPromptState(true),
      (message) => {
        this.log(`[ScheduledMessage] Scheduled prompt dispatch failed: ${message}`);
        this.webview.postMessage({ type: 'error', message: `Failed to send scheduled message: ${message}` } as any);
        this.schedulePromptDispatch(15_000);
      },
    );
  }

  private scheduleMessage(text: string, scheduledAtMs: number, images?: WebviewImageData[]): void {
    const normalizedImages = (images && images.length > 0) ? images : undefined;
    const hasPayload = text.trim().length > 0 || !!normalizedImages;
    if (!hasPayload) {
      return;
    }

    const wasScheduled = !!this.scheduledPrompt;
    this.scheduledPrompt = { text, images: normalizedImages };
    this.scheduledPromptAtMs = scheduledAtMs;
    this.schedulePromptDispatch();

    const scheduledLabel = this.formatUsageScheduledTime(scheduledAtMs);
    const summary = wasScheduled
      ? `Scheduled message updated. Will send at ${scheduledLabel}.`
      : `Message scheduled for ${scheduledLabel}.`;
    this.postScheduledMessageState(summary);
    this.log(`[ScheduledMessage] Prompt scheduled for ${scheduledLabel} (updated=${wasScheduled})`);
  }

  /** Wire up all event listeners */
  initialize(): void {
    this.bindWebviewMessages();
    this.bindDemuxEvents();
    this.watchConfigChanges();
    this.wireActivitySummarizer();
  }

  /** Handle messages coming FROM the webview */
  private bindWebviewMessages(): void {
    this.webview.onMessage((msg: WebviewToExtensionMessage) => {
      this.log(`Webview -> Extension: ${msg.type}`);

      switch (msg.type) {
        case 'sendMessage':
          this.webview.notifyUserActivity?.();
          if (this.resolvePermissionFromText(msg.text)) { break; }
          // Deferred first spawn: this tab opened without spawning its CLI so a
          // missing provider never blocked the panel. Spawn now, then dispatch.
          if (this.webview.isStartDeferred?.()) {
            void this.startDeferredThenDispatch(msg.text, []);
            break;
          }
          if (this.usageLimitActive && this.getActiveProvider() === 'claude') {
            this.queuePromptUntilUsageReset(msg.text);
            break;
          }
          // Silent crash resume: if the tab is armed (CLI crashed but UX was
          // suppressed), defer the message and trigger a transparent respawn.
          if (this.webview.isSilentResumeArmed?.()) {
            const { id: deferredId } = this.webview.enqueueSilentResume!(msg.text);
            this.log(`[SilentResume] sendMessage queued; deferredId=${deferredId}`);
            this.achievementService.onUserPrompt(this.tabId, msg.text);
            this.postUserMessage([{ type: 'text', text: msg.text } as ContentBlock], true);
            this.webview.postMessage({ type: 'messageDeferred', id: deferredId, text: msg.text });
            this.webview.postMessage({ type: 'processBusy', busy: true });
            this.triggerSessionNaming(msg.text);
            void this.promptHistoryStore.addPrompt(msg.text);
            break;
          }
          this.log(`Sending user message: "${msg.text.slice(0, 80)}..."`);
          this.logApprovalState('sendMessage-entry');
          // If there was a pending ExitPlanMode approval, mark it as processed so
          // subsequent ExitPlanMode calls from the model are suppressed. Without this,
          // typing text (instead of clicking an approve button) leaves
          // exitPlanModeProcessed=false, causing the approval bar to re-appear when
          // the model spuriously calls ExitPlanMode in its response to the user text.
          // Bug 16 fix: also check exitPlanModeBarActive as a fallback. By the time the
          // user types text, messageStart may have already cleared pendingApprovalTool,
          // but exitPlanModeBarActive persists until explicit user action.
          if (this.pendingApprovalTool) {
            const pendingNorm = this.pendingApprovalTool.trim().toLowerCase();
            if (pendingNorm === 'exitplanmode' || pendingNorm.endsWith('.exitplanmode')) {
              this.markExitPlanModeProcessed('user sent text while ExitPlanMode approval bar was active');
            }
          } else if (this.exitPlanModeBarActive) {
            this.markExitPlanModeProcessed('user sent text while ExitPlanMode bar active (pendingApprovalTool already cleared)');
          }
          this.exitPlanModeBarActive = false;
          this.cancelExitPlanApproveResumeFallback();
          this.cancelPostApproveNudge();
          this.clearApprovalTracking();
          this.clearCodexConsultTimeout();
          this._codexConsultStartedAt = null;
          // DLP: scan the FINAL composed payload (including handoff context) before sending.
          // Uses peek so handoff is preserved on block; consumed only after DLP approves.
          if (this.secretProtectionService?.isEnabled() && this.secretProtectionService.getSettings().scanPrompts) {
            const broker = this.secretProtectionService.getBroker();
            if (broker) {
              const composedText = this.peekDeferredHandoffContext(msg.text);
              void broker.scanPromptSubmission(composedText).then((decision) => {
                const resolved = this.resolveDlpDecision(decision, composedText);
                if (!resolved) { return; }
                this.pendingHandoffPrompt = null;
                this.achievementService.onUserPrompt(this.tabId, msg.text);
                this.postUserMessage(
                  [{ type: 'text', text: msg.text } as ContentBlock],
                  true,
                  'input',
                  this.dlpMetadataFromDecision(decision),
                );
                this.control.sendText(resolved);
                this.webview.postMessage({ type: 'processBusy', busy: true });
                this.triggerSessionNaming(msg.text);
                if (decision.action !== 'redact' && decision.action !== 'summarize_locally') {
                  void this.promptHistoryStore.addPrompt(msg.text);
                }
              });
              break;
            }
          }
          this.achievementService.onUserPrompt(this.tabId, msg.text);
          // Optimistic: show user message in UI immediately (before CLI echoes it back)
          this.postUserMessage([{ type: 'text', text: msg.text } as ContentBlock], true);
          this.control.sendText(this.consumeDeferredHandoffContext(msg.text));
          this.webview.postMessage({ type: 'processBusy', busy: true });
          this.triggerSessionNaming(msg.text);
          // Persist prompt to project and global history
          void this.promptHistoryStore.addPrompt(msg.text);
          break;

        case 'sendMessageWithImages': {
          this.webview.notifyUserActivity?.();
          if (this.resolvePermissionFromText(msg.text)) { break; }
          // Deferred first spawn: spawn the CLI on this first send, then dispatch.
          if (this.webview.isStartDeferred?.()) {
            void this.startDeferredThenDispatch(msg.text, msg.images);
            break;
          }
          if (this.usageLimitActive && this.getActiveProvider() === 'claude') {
            this.queuePromptUntilUsageReset(msg.text, msg.images);
            break;
          }
          this.log(`Sending message with ${msg.images.length} images`);
          // Same ExitPlanMode guard as sendMessage (user may paste images while bar is active)
          // Bug 16 fix: also check exitPlanModeBarActive fallback (see sendMessage comment).
          if (this.pendingApprovalTool) {
            const pendingNorm2 = this.pendingApprovalTool.trim().toLowerCase();
            if (pendingNorm2 === 'exitplanmode' || pendingNorm2.endsWith('.exitplanmode')) {
              this.markExitPlanModeProcessed('user sent images while ExitPlanMode approval bar was active');
            }
          } else if (this.exitPlanModeBarActive) {
            this.markExitPlanModeProcessed('user sent images while ExitPlanMode bar active (pendingApprovalTool already cleared)');
          }
          this.exitPlanModeBarActive = false;
          this.cancelExitPlanApproveResumeFallback();
          this.cancelPostApproveNudge();
          this.clearApprovalTracking();
          void this.dlpScanAndDispatch(
            msg.text,
            msg.images,
            () => undefined,
            (message) => this.webview.postMessage({
              type: 'error',
              message: `Failed to send message with images: ${message}`,
            }),
          );
          break;
        }

        case 'cancelRequest':
          this.log('Cancel requested - killing process');
          // Immediate UI feedback so the user sees the cancel take effect
          this.webview.postMessage({ type: 'processBusy', busy: false });
          this.exitPlanModeBarActive = false;
          this.clearApprovalTracking();
          this.clearCodexConsultTimeout();
          this._codexConsultStartedAt = null;
          this.achievementService.onCancel(this.tabId);
          try {
            this.control.cancel();
          } catch (err) {
            this.log(`Cancel error (non-fatal): ${err}`);
          }
          break;

        case 'queuePromptUntilUsageReset':
          this.queuePromptUntilUsageReset(msg.text, msg.images);
          break;

        case 'scheduleMessage':
          this.scheduleMessage((msg as any).text, (msg as any).scheduledAtMs, (msg as any).images);
          break;

        case 'cancelScheduledMessage':
          this.log('[ScheduledMessage] User cancelled scheduled message');
          this.clearScheduledPromptState(true);
          break;

        // DEBUG: Simulate usage limit for testing. Remove before release.
        case 'simulateUsageLimit' as any:
          this.log('DEBUG: Simulating usage limit detection');
          this.handleUsageLimitDetected('Usage limit reached. Your limit will reset in 2 minutes.');
          break;

        case 'compact':
          this.requestCompact(msg.instructions);
          break;

        case 'startSession':
          this.clearUsageLimitState('startSession', { notifyWebview: true, clearQueuedPrompt: true });
          this.clearScheduledPromptState(true);
          this.firstMessageSent = false;
          this.clearPendingHandoffPrompt();
          this.activitySummarizer?.reset();
          this.adventureInterpreter?.reset();
          // If already running, just sync the webview state
          if (this.processManager.isRunning) {
            this.log('startSession - process already running, syncing state');
            this.webview.postMessage({
              type: 'sessionStarted',
              sessionId: this.processManager.currentSessionId || 'active',
              model: 'connected',
              provider: this.getActiveProvider(),
            });
            break;
          }
          this.discardPendingBlockedPrompts();
          // Sync CLI override with provider dropdown before starting
          this.syncProviderOverrideForNewSession();
          this.processManager
            .start({
              cwd: msg.workspacePath,
              cliPathOverride: this.getCliPathOverride(),
              // A bridge tab needs its bridge:* model on a fresh start.
              ...this.bridgeSpawnModelOption(),
            })
            .then(() => {
              this.achievementService.onSessionStart(this.tabId);
              this.log('Process started from webview button');
              this.webview.postMessage({
                type: 'sessionStarted',
                sessionId: this.processManager.currentSessionId || 'pending',
                model: this.processManager.configuredModel,
                provider: this.getActiveProvider(),
              });
            })
            .catch((err) => {
              this.webview.postMessage({
                type: 'error',
                message: `Failed to start session: ${err.message}`,
              });
            });
          break;

        case 'stopSession':
          this.clearUsageLimitState('stopSession', { notifyWebview: true, clearQueuedPrompt: true });
          this.clearScheduledPromptState(true);
          this.clearPendingHandoffPrompt();
          // Trigger summarizer BEFORE stop() — processManager.stop() resets currentSessionId,
          // so the exit handler that follows would skip summarization. Fire-and-forget.
          this.webview.requestEndOfSessionSummary?.('stopped');
          this.processManager.stop();
          this.achievementService.onSessionEnd(this.tabId);
          this.webview.postMessage({
            type: 'sessionEnded',
            reason: 'stopped',
          });
          break;

        case 'resumeSession':
          this.discardPendingBlockedPrompts();
          this.clearUsageLimitState('resumeSession', { notifyWebview: true, clearQueuedPrompt: true });
          this.clearScheduledPromptState(true);
          this.firstMessageSent = false;
          this.clearPendingHandoffPrompt();
          this.achievementService.onSessionEnd(this.tabId);
          this.processManager
            .start({
              resume: msg.sessionId,
              cliPathOverride: this.getCliPathOverride(),
              // Keep a bridge tab on its backend when resuming an empty session.
              ...this.bridgeSpawnModelOption(),
            })
            .then(() => {
              this.achievementService.onSessionStart(this.tabId);
            })
            .catch((err) => {
              this.webview.postMessage({
                type: 'error',
                message: `Failed to resume session: ${err.message}`,
              });
            });
          break;

        case 'forkSession':
          this.discardPendingBlockedPrompts();
          this.clearUsageLimitState('forkSession', { notifyWebview: true, clearQueuedPrompt: true });
          this.clearScheduledPromptState(true);
          this.firstMessageSent = false;
          this.clearPendingHandoffPrompt();
          this.achievementService.onSessionEnd(this.tabId);
          this.processManager
            .start({
              resume: msg.sessionId,
              fork: true,
              cliPathOverride: this.getCliPathOverride(),
              // Keep a forked bridge tab on its backend if the store is empty.
              ...this.bridgeSpawnModelOption(),
            })
            .then(() => {
              this.achievementService.onSessionStart(this.tabId);
            })
            .catch((err) => {
              this.webview.postMessage({
                type: 'error',
                message: `Failed to fork session: ${err.message}`,
              });
            });
          break;

        case 'pickFiles':
          this.handlePickFiles();
          break;

        case 'resolveDroppedFiles':
        case 'saveDroppedFiles':
        case 'osFileDragStarted':
        case 'resolveOsDroppedFiles':
          void processFileDropRequest(msg, {
            post: (reply) => this.webview.postMessage(reply),
            log: (line) => this.log(line),
            warn: (text) => { void vscode.window.showWarningMessage(text); },
          });
          break;

        case 'fileSearch':
          this.handleFileSearch(msg.query, msg.requestId);
          break;

        case 'clearSession':
          this.clearAndRestartSession(msg.workspacePath);
          break;

        case 'setModel':
          // Bridge "Install CLI…" picker entries launch the guided install flow
          // instead of a model switch; snap the picker back to the tab's model.
          if (isBridgeInstallValue(msg.model)) {
            const kind = msg.model.endsWith('antigravity') ? 'antigravity' : 'grok';
            this.log(`Bridge CLI install flow requested: ${kind}`);
            void BridgeProviderService.get()?.startCliInstall(kind);
            this.webview.postMessage({
              type: 'modelSetting',
              model: this.webview.getSelectedModel?.() ?? '',
            });
            break;
          }
          this.log(`Setting model to: "${msg.model}"`);
          // Persist as the default for NEW tabs only. This is a global setting,
          // but its change is intentionally NOT broadcast to other open sessions
          // (see watchConfigChanges) so a model pick stays local to this session.
          // Bridge models are deliberately NOT persisted: a new Claude tab must
          // never inherit `bridge:*` and hand it to the real claude CLI.
          if (!isBridgeModelValue(msg.model)) {
            vscode.workspace.getConfiguration('claudeMirror').update('model', msg.model, true);
          }
          // Confirm the choice to THIS webview only (authoritative echo). Other
          // sessions/windows are not notified, so their pickers are unaffected.
          this.webview.postMessage({ type: 'modelSetting', model: msg.model });
          // Live-switch: restart current session with new model (preserves conversation)
          if (this.webview.switchModel) {
            this.webview.switchModel(msg.model).catch((err: unknown) => {
              const message = err instanceof Error ? err.message : String(err);
              this.log(`Model switch failed (setting saved for next session): ${message}`);
            });
          }
          break;

        case 'setClaudeEffort':
          this.log(`Setting Claude effort level to: "${msg.effort}"`);
          vscode.workspace.getConfiguration('claudeMirror').update('effortLevel', msg.effort, true);
          break;

        case 'setClaudeFastMode':
          this.log(`Setting Claude fast mode to: ${msg.fastMode}`);
          vscode.workspace.getConfiguration('claudeMirror').update('fastMode', msg.fastMode, true);
          break;

        case 'setProvider':
          this.log(`Setting provider to: "${msg.provider}"`);
          if (msg.provider !== 'claude') {
            this.clearUsageLimitState('provider switched away from Claude', { notifyWebview: true, clearQueuedPrompt: true });
            this.clearScheduledPromptState(true);
          }
          void vscode.workspace.getConfiguration('claudeMirror').update('provider', msg.provider, true)
            .then(() => {
              const saved = vscode.workspace.getConfiguration('claudeMirror').get<ProviderId>('provider', 'claude');
              this.log(`Provider setting saved: "${saved}" (requested "${msg.provider}")`);
              this.webview.postMessage({ type: 'providerSetting', provider: saved });
            }, (err: unknown) => {
              const message = err instanceof Error ? err.message : String(err);
              this.log(`Failed to save provider setting "${msg.provider}": ${message}`);
              this.webview.postMessage({ type: 'error', message: `Failed to save provider setting: ${message}` });
            });
          break;

        case 'openMultiParticipant':
          this.log('Open Multi-Participant session requested from webview');
          void vscode.commands.executeCommand('claudeMirror.createMultiParticipantSession').then(
            () => undefined,
            (err: unknown) => {
              const message = err instanceof Error ? err.message : String(err);
              this.log(`Failed to open Multi-Participant session: ${message}`);
              this.webview.postMessage({ type: 'error', message: `Failed to open Multi-Participant session: ${message}` });
            }
          );
          break;

        case 'openSmartSearch':
          this.log(`Open Smart Search requested: provider=${msg.provider} model=${msg.model}`);
          void vscode.commands.executeCommand('claudeMirror.smartSearch.open', {
            provider: msg.provider,
            model: msg.model,
          }).then(
            () => undefined,
            (err: unknown) => {
              const message = err instanceof Error ? err.message : String(err);
              this.log(`Failed to open Smart Search tab: ${message}`);
              this.webview.postMessage({ type: 'error', message: `Failed to open Smart Search: ${message}` });
            }
          );
          break;

        case 'openSessionFromSearch':
          this.log(`Open session from search: id=${msg.sessionId} provider=${msg.provider}`);
          void vscode.commands.executeCommand(
            'claudeMirror.resumeSession',
            msg.sessionId,
            msg.provider,
          ).then(
            () => undefined,
            (err: unknown) => {
              const message = err instanceof Error ? err.message : String(err);
              this.log(`Failed to open session ${msg.sessionId}: ${message}`);
              this.webview.postMessage({ type: 'error', message: `Failed to open session: ${message}` });
            }
          );
          break;

        case 'openProviderTab':
          this.log(`Open provider tab requested: "${msg.provider}"`);
          void vscode.commands.executeCommand('claudeMirror.startSession', { provider: msg.provider }).then(
            () => {
              this.log(`Requested new provider tab via command: provider="${msg.provider}"`);

              // Keep the shortcut's historical default-provider persistence,
              // but never let a dirty User Settings editor block the new tab.
              const config = vscode.workspace.getConfiguration('claudeMirror');
              const current = config.get<ProviderId>('provider', 'claude');
              if (current === msg.provider) {
                this.webview.postMessage({ type: 'providerSetting', provider: current });
                return;
              }
              void config.update('provider', msg.provider, true).then(
                () => {
                  const saved = vscode.workspace.getConfiguration('claudeMirror').get<ProviderId>('provider', 'claude');
                  this.log(`Provider default saved after opening tab: "${saved}" (requested "${msg.provider}")`);
                  this.webview.postMessage({ type: 'providerSetting', provider: saved });
                },
                (err: unknown) => {
                  const message = err instanceof Error ? err.message : String(err);
                  this.log(`Provider tab opened, but default setting was not saved: ${message}`);
                },
              );
            },
            (err: unknown) => {
              const message = err instanceof Error ? err.message : String(err);
              this.log(`Failed to open provider tab "${msg.provider}": ${message}`);
              this.webview.postMessage({ type: 'error', message: `Failed to open ${msg.provider} tab: ${message}` });
            },
          );
          break;

        case 'compactSession':
          this.log('Compact session requested');
          void vscode.commands.executeCommand('claudeMirror.compactSession', {
            sourceTabId: this.tabId,
          }).then(
            () => undefined,
            (err: unknown) => {
              const message = err instanceof Error ? err.message : String(err);
              this.log(`Failed compactSession: ${message}`);
              this.webview.postMessage({ type: 'compactSessionResult', success: false, error: message });
            },
          );
          break;

        case 'switchProviderWithContext':
          this.log(`Switch provider with context requested: "${msg.targetProvider}"`);
          void vscode.commands.executeCommand('claudeMirror.switchProviderWithContext', {
            sourceTabId: this.tabId,
            targetProvider: msg.targetProvider,
            keepSourceOpen: msg.keepSourceOpen ?? true,
          }).then(
            () => undefined,
            (err: unknown) => {
              const message = err instanceof Error ? err.message : String(err);
              this.log(`Failed switchProviderWithContext: ${message}`);
              this.webview.postMessage({ type: 'error', message: `Provider handoff failed: ${message}` });
            },
          );
          break;

        case 'mcpRefresh':
          void this.refreshMcpInventory();
          break;

        case 'mcpOpenConfig':
          void this.openMcpConfig(msg.scope);
          break;

        case 'mcpOpenLogs':
          this.openMcpLogs();
          break;

        case 'mcpPreviewAddServer':
          void this.previewMcpAddServer(msg.name, msg.config, msg.scope).catch((error: unknown) => {
            const message = error instanceof Error ? error.message : String(error);
            this.postMcpOperationResult({
              success: false,
              operation: 'previewAdd',
              name: msg.name,
              error: message,
            });
          });
          break;

        case 'mcpAddServer':
          void this.handleMcpAddServer(msg.name, msg.config, msg.scope).catch((error: unknown) => {
            const message = error instanceof Error ? error.message : String(error);
            this.postMcpOperationResult({
              success: false,
              operation: 'add',
              name: msg.name,
              error: message,
            });
          });
          break;

        case 'mcpRemoveServer':
          void this.handleMcpRemoveServer(msg.name, msg.scope).catch((error: unknown) => {
            const message = error instanceof Error ? error.message : String(error);
            this.postMcpOperationResult({
              success: false,
              operation: 'remove',
              name: msg.name,
              error: message,
            });
          });
          break;

        case 'mcpImportDesktop':
          void this.handleMcpImportDesktop().catch((error: unknown) => {
            const message = error instanceof Error ? error.message : String(error);
            this.postMcpOperationResult({
              success: false,
              operation: 'importDesktop',
              error: message,
            });
          });
          break;

        case 'mcpResetProjectChoices':
          void this.handleMcpResetProjectChoices().catch((error: unknown) => {
            const message = error instanceof Error ? error.message : String(error);
            this.postMcpOperationResult({
              success: false,
              operation: 'resetProjectChoices',
              error: message,
            });
          });
          break;

        case 'mcpRestartSession':
          void this.handleMcpRestartSession().catch((error: unknown) => {
            const message = error instanceof Error ? error.message : String(error);
            this.postMcpOperationResult({
              success: false,
              operation: 'restartSession',
              error: message,
            });
          });
          break;

        case 'setTypingTheme':
          this.log(`Setting typing theme to: "${msg.theme}"`);
          vscode.workspace.getConfiguration('claudeMirror').update('typingTheme', msg.theme, true);
          break;

        case 'setMessageColorScheme':
          this.log(`Setting message color scheme to: "${msg.scheme}"`);
          vscode.workspace.getConfiguration('claudeMirror').update('messageColorScheme', msg.scheme, true);
          break;


        case 'setPermissionMode':
          this.log(`Setting permission mode to: "${msg.mode}"`);
          vscode.workspace.getConfiguration('claudeMirror').update('permissionMode', msg.mode, true);
          break;

        case 'setUltrathinkMode':
          this.log(`Setting ultrathink mode to: ${msg.mode}`);
          if (this.workspaceState) {
            void this.workspaceState.update('claui.ultrathinkMode', msg.mode);
          }
          break;

        case 'setGoalState':
          this.log(`Setting goal state: active=${msg.active} (tab-scoped, no cross-tab persistence)`);
          break;

        case 'setVitalsEnabled':
          this.log(`Setting session vitals to: ${msg.enabled}`);
          vscode.workspace.getConfiguration('claudeMirror').update('sessionVitals', msg.enabled, true);
          break;

        case 'setTabLayout':
          this.log(`Setting tab layout to: "${msg.layout}" (this window only)`);
          void vscode.commands.executeCommand('claudeMirror.tabs.setLayout', msg.layout);
          break;

        case 'setVerticalTabRailWidth':
          void vscode.commands.executeCommand('claudeMirror.tabs.setRailWidth', msg.width);
          break;

        case 'focusTab':
          void vscode.commands.executeCommand('claudeMirror.tabs.focus', msg.tabId);
          break;

        case 'closeTab':
          void vscode.commands.executeCommand('claudeMirror.tabs.close', msg.tabId);
          break;

        case 'reorderTabs':
          void vscode.commands.executeCommand('claudeMirror.tabs.reorder', msg.tabIds);
          break;

        case 'moveTabInNavigation':
          void vscode.commands.executeCommand(
            'claudeMirror.tabs.moveInNavigation', msg.tabId, msg.targetGroupId, msg.targetIndex);
          break;

        // What's New banner: routed to the global WhatsNewService via internal commands
        case 'whatsNewDismiss':
          void vscode.commands.executeCommand('claudeMirror.whatsNew.dismiss');
          break;

        case 'whatsNewOpenChangelog':
          void vscode.commands.executeCommand('claudeMirror.openChangelog');
          break;

        case 'whatsNewRequestState':
          void vscode.commands.executeCommand('claudeMirror.whatsNew.resync', this.tabId);
          break;

        // Remote Control (Phone & Web): shares THIS tab's session (SessionTab owns the state)
        case 'claudeRemoteEnable':
          this.log('[ClaudeRemote] Enable requested');
          this.webview.enableRemoteControl?.();
          break;

        case 'claudeRemoteDisable':
          this.log('[ClaudeRemote] Disable requested');
          this.webview.disableRemoteControl?.();
          break;

        case 'claudeRemoteCopyLink':
          void this.webview.copyRemoteControlLink?.();
          break;

        case 'claudeRemoteOpenLink':
          void this.webview.openRemoteControlLink?.();
          break;

        case 'claudeRemoteRequestState':
          this.webview.sendRemoteControlState?.();
          break;

        case 'setGroupCollapsed':
          void vscode.commands.executeCommand(
            'claudeMirror.groups.setCollapsed', msg.groupId, msg.collapsed);
          break;

        case 'createTabGroup':
          void vscode.commands.executeCommand('claudeMirror.groups.create');
          break;

        case 'closeTabGroup':
          void vscode.commands.executeCommand('claudeMirror.groups.closeEmpty', msg.groupId);
          break;

        case 'focusDocument':
          void vscode.commands.executeCommand('claudeMirror.docs.focus', msg.docId);
          break;

        case 'closeDocument':
          void vscode.commands.executeCommand('claudeMirror.docs.close', msg.docId);
          break;

        case 'requestTabList':
          void vscode.commands.executeCommand('claudeMirror.tabs.refreshList');
          break;

        case 'setDetailedDiffViewEnabled':
          this.log(`Setting detailed diff view to: ${msg.enabled}`);
          vscode.workspace.getConfiguration('claudeMirror').update('detailedDiffView', msg.enabled, true);
          break;

        case 'setSummaryModeEnabled':
          this.log(`Setting summary mode to: ${msg.enabled}`);
          vscode.workspace.getConfiguration('claudeMirror').update('summaryMode', msg.enabled, true);
          break;

        case 'setVpmEnabled':
          this.log(`Setting Visual Progress Mode to: ${msg.enabled}`);
          vscode.workspace.getConfiguration('claudeMirror').update('visualProgressMode', msg.enabled, true);
          break;

        case 'setAdventureWidgetEnabled':
          this.log(`Setting adventure widget to: ${msg.enabled}`);
          vscode.workspace.getConfiguration('claudeMirror').update('adventureWidget', msg.enabled, true);
          break;

        case 'setWeatherWidgetEnabled':
          this.log(`Setting weather widget to: ${msg.enabled}`);
          vscode.workspace.getConfiguration('claudeMirror').update('weatherWidget', msg.enabled, true);
          break;

        case 'setActivitySummaryEnabled':
          this.log(`Setting activity summary to: ${msg.enabled}`);
          vscode.workspace.getConfiguration('claudeMirror').update('activitySummary', msg.enabled, true);
          break;

        case 'adventureDebugLog': {
          let payloadText = '';
          if (msg.payload) {
            try {
              payloadText = ` ${JSON.stringify(msg.payload)}`;
            } catch {
              payloadText = ' [payload-unserializable]';
            }
          }
          this.log(`[AdventureDebug][${msg.source}] ${msg.event}${payloadText}`);
          break;
        }

        case 'uiDebugLog': {
          let payloadText = '';
          if (msg.payload) {
            try {
              payloadText = ` ${JSON.stringify(msg.payload)}`;
            } catch {
              payloadText = ' [payload-unserializable]';
            }
          }
          this.log(`[UiDebug][${msg.source}] ${msg.event}${payloadText}`);
          break;
        }

        case 'openSettings':
          this.log(`Opening VS Code Settings with query: ${(msg as any).query}`);
          vscode.commands.executeCommand('workbench.action.openSettings', (msg as any).query || 'claudeMirror');
          break;

        case 'getCouncilSettings':
          this.sendCouncilSettings();
          break;

        case 'setCouncilSettings': {
          const s = msg.settings || ({} as typeof msg.settings);
          this.log('Saving council settings from the Council panel');
          const cfg = vscode.workspace.getConfiguration('claudeMirror');
          const timeout = Number(s.timeoutMs);
          Promise.all([
            cfg.update('bridge.council.enabled', s.enabled !== false, true),
            cfg.update('bridge.council.members', Array.isArray(s.members) ? s.members : [], true),
            cfg.update('bridge.council.chair', typeof s.chair === 'string' ? s.chair : '', true),
            cfg.update('bridge.council.timeoutMs', Number.isFinite(timeout) && timeout > 0 ? Math.round(timeout) : 240000, true),
            cfg.update('bridge.openaiProviders', Array.isArray(s.providers) ? s.providers : [], true),
          ]).then(
            () => {
              // BridgeProviderService re-syncs ~/.claui/bridge.json on the config
              // change; refresh the picker + echo the saved state back to the panel.
              this.sendBridgeModelOptions();
              this.sendCouncilSettings();
            },
            (e) => this.log(`Failed to save council settings: ${e instanceof Error ? e.message : String(e)}`),
          );
          break;
        }

        case 'setTurnAnalysisEnabled':
          this.log(`Setting turn analysis to: ${msg.enabled}`);
          vscode.workspace.getConfiguration('claudeMirror').update('turnAnalysis.enabled', msg.enabled, true);
          break;

        case 'setAnalysisModel':
          this.log(`Setting analysis model to: ${msg.model}`);
          vscode.workspace.getConfiguration('claudeMirror').update('analysisModel', msg.model, true);
          break;

        case 'enhancePrompt': {
          this.log(`Enhance prompt request (${msg.text.length} chars)`);
          if (!this.promptEnhancer) {
            this.webview.postMessage({
              type: 'enhancePromptResult',
              enhancedText: null,
              success: false,
              error: 'Prompt enhancer not available',
            });
            break;
          }
          this.getApiKey().then((apiKey) => this.promptEnhancer!
            .enhance(msg.text, msg.model, apiKey))
            .then((enhanced) => {
              this.log(`Prompt enhancement result: success=${!!enhanced}, length=${enhanced?.length ?? 0}`);
              this.webview.postMessage({
                type: 'enhancePromptResult',
                enhancedText: enhanced,
                success: !!enhanced,
                error: enhanced ? undefined : 'Enhancement failed',
              });
            })
            .catch((err) => {
              this.log(`Prompt enhancement error: ${err}`);
              this.webview.postMessage({
                type: 'enhancePromptResult',
                enhancedText: null,
                success: false,
                error: `Enhancement error: ${err.message}`,
              });
            });
          break;
        }

        case 'setAutoEnhance':
          this.log(`Setting auto-enhance to: ${msg.enabled}`);
          vscode.workspace.getConfiguration('claudeMirror').update('promptEnhancer.autoEnhance', msg.enabled, true);
          break;

        case 'setEnhancerModel':
          this.log(`Setting enhancer model to: ${msg.model}`);
          vscode.workspace.getConfiguration('claudeMirror').update('promptEnhancer.model', msg.model, true);
          break;

        // --- Prompt Translation ---
        case 'translatePrompt': {
          this.log(`Translate prompt request (${msg.text.length} chars)`);
          if (!this.promptTranslator) {
            this.webview.postMessage({
              type: 'translatePromptResult',
              translatedText: null,
              success: false,
              error: 'Prompt translator not available',
            });
            break;
          }
          this.getApiKey().then((apiKey) => this.promptTranslator!.translate(msg.text, apiKey))
            .then((translated) => {
              this.log(`Prompt translation result: success=${!!translated}, length=${translated?.length ?? 0}`);
              this.webview.postMessage({
                type: 'translatePromptResult',
                translatedText: translated,
                success: !!translated,
                error: translated ? undefined : 'Translation failed',
              });
            })
            .catch((err) => {
              this.log(`Prompt translation error: ${err}`);
              this.webview.postMessage({
                type: 'translatePromptResult',
                translatedText: null,
                success: false,
                error: `Translation error: ${err.message}`,
              });
            });
          break;
        }

        case 'setPromptTranslationEnabled':
          this.log(`Setting prompt translation to: ${msg.enabled}`);
          vscode.workspace.getConfiguration('claudeMirror').update('promptTranslator.enabled', msg.enabled, true);
          break;

        case 'setAutoTranslate':
          this.log(`Setting auto-translate to: ${msg.enabled}`);
          vscode.workspace.getConfiguration('claudeMirror').update('promptTranslator.autoTranslate', msg.enabled, true);
          break;

        case 'setBabelFishEnabled': {
          const enabled = msg.enabled;
          this.babelFishEnabled = enabled;
          this.log(`[BabelFish] Setting enabled to: ${enabled}`);
          const bfConfig = vscode.workspace.getConfiguration('claudeMirror');
          // Chain config updates sequentially to avoid race condition:
          // concurrent writes to settings.json can clobber each other's changes.
          bfConfig.update('babelFish.enabled', enabled, true)
            .then(() => bfConfig.update('promptTranslator.enabled', enabled, true))
            .then(() => bfConfig.update('promptTranslator.autoTranslate', enabled, true))
            .then(
              () => this.log(`[BabelFish] Config saved: enabled=${enabled}`),
              (err: unknown) => this.log(`[BabelFish] Error saving config: ${err}`),
            );
          // Send explicit values to webview immediately (don't wait for config writes)
          const bfLanguage = bfConfig.get<string>('translationLanguage', 'Hebrew');
          this.webview.postMessage({ type: 'babelFishSettings', enabled, language: bfLanguage });
          this.webview.postMessage({ type: 'promptTranslatorSettings', translateEnabled: enabled, autoTranslate: enabled });
          break;
        }

        // --- Skill Generation ---
        case 'setSkillGenEnabled':
          this.log(`[SkillGen:Msg][INFO] setSkillGenEnabled | enabled=${msg.enabled}`);
          vscode.workspace.getConfiguration('claudeMirror').update('skillGen.enabled', msg.enabled, true);
          break;

        case 'setSkillGenThreshold': {
          const newThreshold = Math.max(5, Math.min(100, Math.round(msg.threshold)));
          this.log(`[SkillGen:Msg][INFO] setSkillGenThreshold | threshold=${newThreshold}`);
          vscode.workspace.getConfiguration('claudeMirror').update('skillGen.threshold', newThreshold, true);
          break;
        }

        case 'skillGenTrigger':
          this.log(`[SkillGen:Msg][INFO] skillGenTrigger received | serviceAvailable=${!!this.skillGenService}`);
          if (this.skillGenService) {
            void this.skillGenService.scanDocuments().then(() => {
              this.log('[SkillGen:Msg][INFO] Scan complete, routing to triggerPipeline');
              void this.skillGenService!.triggerPipeline();
            });
          } else {
            this.log('[SkillGen:Msg][WARNING] skillGenTrigger rejected: SkillGenService not available');
          }
          break;

        case 'skillGenCancel':
          this.log(`[SkillGen:Msg][INFO] skillGenCancel received | serviceAvailable=${!!this.skillGenService}`);
          this.skillGenService?.cancelPipeline();
          break;

        case 'getSkillGenStatus':
          if (this.skillGenService) {
            const status = this.skillGenService.getStatus();
            this.log(`[SkillGen:Msg][DEBUG] getSkillGenStatus | pending=${status.pendingDocs} runStatus=${status.runStatus}`);
            this.webview.postMessage(status);
          }
          break;

        case 'skillGenUiLog': {
          const dataStr = msg.data ? ' | ' + Object.entries(msg.data).map(([k, v]) => `${k}=${v}`).join(' ') : '';
          this.log(`[SkillGen:UI][${msg.level}] ${msg.event}${dataStr}`);
          break;
        }

        case 'skillUsageReport':
          this.log(`[SkillUsage][INFO] Skill invoked | skill=${msg.skillName}`);
          if (this.skillUsageTracker) {
            this.skillUsageTracker.recordUsage(msg.skillName);
          }
          break;

        case 'openSkillGenGuide': {
          const guidePath = path.join(__dirname, '..', 'sr-ptd-skill', 'assets', 'skills-pipeline-guide.html');
          this.log(`[SkillGen:UI][INFO] openSkillGenGuide | path=${guidePath}`);
          void vscode.env.openExternal(vscode.Uri.file(guidePath));
          break;
        }

        case 'skillGenOnboardingDecision': {
          this.log(`[SkillGen:Onboard][INFO] onboardingDecision | accepted=${msg.accepted}`);
          void this.globalState?.update('claui.skillGenOnboardingSeen', true);
          const onboardCfg = vscode.workspace.getConfiguration('claudeMirror');
          if (msg.accepted) {
            // User opted in -> enable the full SkillDocs feature explicitly. The
            // extension's config-change listener picks this up and installs the
            // sr-ptd-skill + injects the CLAUDE.md instructions immediately.
            void onboardCfg.update('skillGen.enabled', true, true);
            void onboardCfg.update('srPtdAutoInject', true, true);
          } else {
            void onboardCfg.update('skillGen.enabled', false, true);
          }
          // Re-send settings so the webview hides the onboarding FAB
          this.sendSkillGenSettings();
          break;
        }

        case 'showHistory':
          this.log('Webview requested history view');
          vscode.commands.executeCommand('claudeMirror.showHistory');
          break;

        case 'openPlanDocs':
          this.log('Webview requested plan docs viewer');
          vscode.commands.executeCommand('claudeMirror.openPlanDocs');
          break;

        case 'openFeedback':
          this.log('Webview requested feedback dialog (legacy)');
          vscode.commands.executeCommand('claudeMirror.sendFeedback');
          break;

        case 'feedbackAction': {
          const action = msg.action;
          this.log(`Webview feedback action: ${action}`);
          if (action === 'bug') {
            void (async () => {
              try {
                await vscode.commands.executeCommand('vscode.openIssueReporter', {
                  extensionId: 'JhonBar.claude-code-mirror',
                });
              } catch {
                try {
                  await vscode.commands.executeCommand('workbench.action.openIssueReporter');
                } catch {
                  await vscode.env.openExternal(vscode.Uri.parse('https://github.com/Yehonatan-Bar/ClaUI/issues'));
                }
              }
            })();
          } else if (action === 'feature') {
            const url = 'https://github.com/Yehonatan-Bar/ClaUI/issues/new'
              + '?labels=enhancement'
              + '&title=Feature%20request%3A%20'
              + '&body=' + encodeURIComponent(
                ['## What would you like to see?', '', '', '## Why is it useful?', '', '', '## Additional context / screenshots', ''].join('\n')
              );
            void vscode.env.openExternal(vscode.Uri.parse(url));
          } else if (action === 'email') {
            const mailSubject = encodeURIComponent('ClaUi Feedback');
            const mailBody = encodeURIComponent(
              ['Hi,', '', 'Feedback for ClaUi:', '', '', `Extension version: ${this.extensionVersion}`, `VS Code version: ${vscode.version}`, '', '(Optional) Steps to reproduce / context:', ''].join('\n')
            );
            void vscode.env.openExternal(vscode.Uri.parse(`mailto:yonzbar@gmail.com?subject=${mailSubject}&body=${mailBody}`));
          } else if (action === 'fullBugReport') {
            this.webview.postMessage({ type: 'bugReportOpen' });
          }
          break;
        }

        // ----- Bug Report -----
        case 'bugReportInit': {
          this.log('[BugReport] Init requested');
          void (async () => {
            const apiKey = await this.getApiKey();
            this.bugReportService = new BugReportService(
              this.webview,
              this.log,
              this.extensionVersion,
              this.logDir,
              apiKey,
            );
            if (this.secretProtectionService) {
              this.bugReportService.setSecretProtectionService(this.secretProtectionService);
            }
            this.bugReportService.startAutoCollection(msg.context);
          })();
          break;
        }
        case 'bugReportChat':
          if (this.bugReportService) {
            this.bugReportService.handleChatMessage(msg.message);
          }
          break;
        case 'bugReportApproveScript':
          if (this.bugReportService) {
            this.bugReportService.executeScript(msg.command, msg.index);
          }
          break;
        case 'bugReportSubmit':
          if (this.bugReportService) {
            this.bugReportService.submit(msg.mode, msg.description);
          }
          break;
        case 'bugReportGetPreview':
          if (this.bugReportService) {
            const files = this.bugReportService.getPreview();
            this.webview.postMessage({ type: 'bugReportPreview', files });
          }
          break;
        case 'bugReportClose':
          this.log('[BugReport] Close requested');
          if (this.bugReportService) {
            this.bugReportService.dispose();
            this.bugReportService = null;
          }
          break;

        // ----- Agent Teams -----
        case 'teamPanelOpen':
          this.log('[Teams] Panel open requested');
          break;
        case 'teamSendMessage': {
          this.log(`[Teams] Send message to ${msg.agentName}`);
          const teamActions = (this.webview as import('../session/SessionTab').SessionTab).getTeamActions?.();
          if (teamActions) {
            teamActions.sendMessage(msg.agentName, msg.content);
          }
          break;
        }
        case 'teamCreateTask': {
          this.log(`[Teams] Create task: ${msg.subject}`);
          const teamActions2 = (this.webview as import('../session/SessionTab').SessionTab).getTeamActions?.();
          if (teamActions2) {
            teamActions2.createTask({ subject: msg.subject, description: msg.description, status: 'pending' });
          }
          break;
        }
        case 'teamUpdateTask': {
          this.log(`[Teams] Update task #${msg.taskId}`);
          const teamActions3 = (this.webview as import('../session/SessionTab').SessionTab).getTeamActions?.();
          if (teamActions3) {
            teamActions3.updateTask(msg.taskId, msg.updates);
          }
          break;
        }
        case 'teamShutdownAgent': {
          this.log(`[Teams] Shutdown agent: ${msg.agentName}`);
          const teamActions4 = (this.webview as import('../session/SessionTab').SessionTab).getTeamActions?.();
          if (teamActions4) {
            teamActions4.shutdownAgent(msg.agentName);
          }
          break;
        }

        // ----- Workstream Map -----
        case 'workstreamMapOpen':
          this.log('[WorkstreamMap] Map opened');
          if (this.workstreamManager) {
            const wsProjectId = this.getWorkstreamProjectId();
            void this.workstreamManager.markMapOpened(wsProjectId);
          }
          break;

        case 'workstreamMapRequestData': {
          this.log(`[WorkstreamMap] Data requested (workstreamManager=${!!this.workstreamManager})`);
          if (!this.workstreamManager) {
            this.log('[WorkstreamMap] workstreamManager is null - no data to send');
            break;
          }
          const wsProjectId2 = this.getWorkstreamProjectId();
          const mapData = this.workstreamManager.getProjectMapState(wsProjectId2);
          if (mapData) {
            this.webview.postMessage({ type: 'workstreamMapData', data: mapData });
            const pm = this.workstreamManager.getPortfolioManager();
            if (pm) {
              this.log(`[WorkstreamPortfolio] Backfill publish for projectId="${wsProjectId2}", projectLabel="${mapData.projectLabel}"`);
              void pm.publishProjectSummary(wsProjectId2, mapData).then(() => {
                this.log(`[WorkstreamPortfolio] Backfill publish succeeded`);
              }).catch(err => {
                this.log(`[WorkstreamPortfolio] Backfill publish failed: ${err}`);
              });
            } else {
              this.log(`[WorkstreamPortfolio] No portfolio manager available for backfill`);
            }
          }
          void this.workstreamManager.buildResumeState(wsProjectId2).then(resumeState => {
            if (resumeState) {
              this.webview.postMessage({ type: 'workstreamMapResumeState', resumeState });
            }
          });
          break;
        }

        case 'workstreamMapReclassify': {
          this.log(`[WorkstreamMap] Reclassify requested (force=${msg.force ?? false}) workstreamManager=${!!this.workstreamManager} analyticsStore=${!!this.projectAnalyticsStore}`);
          if (!this.workstreamManager) {
            this.log('[WorkstreamMap] ERROR: workstreamManager is null - cannot classify');
            this.webview.postMessage({ type: 'workstreamMapError', message: 'Workstream manager not available. Try reloading VS Code.' });
            break;
          }
          if (!this.projectAnalyticsStore) {
            this.log('[WorkstreamMap] ERROR: projectAnalyticsStore is null');
            this.webview.postMessage({ type: 'workstreamMapError', message: 'Analytics store not available.' });
            break;
          }
          const wsProjectId3 = this.getWorkstreamProjectId();
          const allSummaries = this.projectAnalyticsStore.getSummaries();

          // Scope: only sessions with open tabs OR with last activity within 4 days
          const openTabIds = new Set(this.openTabSessionIdsGetter?.() ?? []);
          const fourDaysAgo = Date.now() - 4 * 24 * 60 * 60 * 1000;
          const summaries = allSummaries.filter(s => {
            if (openTabIds.has(s.sessionId)) return true;
            const lastActivity = s.endedAt ?? s.startedAt;
            if (lastActivity && new Date(lastActivity).getTime() > fourDaysAgo) return true;
            return false;
          });
          this.log(`[WorkstreamMap] Scoped ${allSummaries.length} total summaries -> ${summaries.length} (openTabs=${openTabIds.size}, recentCutoff=4d)`);

          const metadataMap = new Map<string, import('../session/SessionStore').SessionMetadata>();
          if (this.sessionStore) {
            for (const s of this.sessionStore.getSessions()) {
              metadataMap.set(s.sessionId, s);
            }
          }
          this.webview.postMessage({ type: 'workstreamMapClassifying', progress: 0, phase: 'Starting classification...' });
          this.workstreamManager.onProgress((progress, phase) => {
            this.webview.postMessage({ type: 'workstreamMapClassifying', progress, phase });
          });
          void this.workstreamManager.classifyProject(wsProjectId3, summaries, metadataMap, { force: msg.force }, allSummaries)
            .then(state => {
              this.log(`[WorkstreamMap] Classification complete: ${state.workstreams.length} workstreams, ${state.stations.length} stations`);
              this.webview.postMessage({ type: 'workstreamMapData', data: state });
            })
            .catch(err => {
              this.log(`[WorkstreamMap] Classification failed: ${err instanceof Error ? err.message : String(err)}`);
              this.webview.postMessage({ type: 'workstreamMapError', message: err instanceof Error ? err.message : String(err) });
            });
          break;
        }

        case 'workstreamMapApplyEdit': {
          this.log(`[WorkstreamMap] Apply edit: ${msg.edit.type}`);
          if (!this.workstreamManager) { break; }
          const wsProjectId4 = this.getWorkstreamProjectId();
          void this.workstreamManager.applyUserEdit(wsProjectId4, msg.edit).then(state => {
            if (state) {
              this.webview.postMessage({ type: 'workstreamMapData', data: state });
            }
          });
          break;
        }

        case 'workstreamMapNaturalLanguageEdit': {
          this.log(`[WorkstreamMap] NL edit: "${msg.text.slice(0, 60)}..."`);
          if (!this.workstreamManager) { break; }
          const wsProjectId5 = this.getWorkstreamProjectId();
          void this.workstreamManager.applyNaturalLanguageEdit(msg.text, msg.context, wsProjectId5).then(result => {
            if (result) {
              this.webview.postMessage({ type: 'workstreamMapData', data: result.state });
            }
          }).catch(err => {
            this.log(`[WorkstreamMap] NL edit failed: ${err instanceof Error ? err.message : String(err)}`);
            this.webview.postMessage({ type: 'workstreamMapError', message: err instanceof Error ? err.message : String(err) });
          });
          break;
        }

        case 'workstreamMapOpenSession':
          this.log(`[WorkstreamMap] Open session: ${msg.sessionId}`);
          void vscode.commands.executeCommand('claudeMirror.resumeSession', msg.sessionId);
          break;

        case 'workstreamMapDismissResumeView':
          this.log('[WorkstreamMap] Resume view dismissed');
          break;

        case 'workstreamMapSaveSnapshot': {
          this.log('[WorkstreamMap] Save snapshot requested');
          if (!this.workstreamManager) { break; }
          const wsProjectId6 = this.getWorkstreamProjectId();
          void this.workstreamManager.markMapOpened(wsProjectId6);
          break;
        }

        case 'workstreamMapImportExternalFolder': {
          void this.handleWorkstreamExternalFolderImport(msg.folderPath).catch(err => {
            const message = err instanceof Error ? err.message : String(err);
            this.log(`[WorkstreamMap] External folder import failed: ${message}`);
            this.webview.postMessage({ type: 'workstreamMapError', message });
          });
          break;
        }

        // ----- Workstream Portfolio -----
        case 'workstreamPortfolioRequestData': {
          this.log('[WorkstreamPortfolio] Data requested');
          const pm = this.workstreamManager?.getPortfolioManager();
          if (!pm) {
            this.log('[WorkstreamPortfolio] Portfolio manager not available');
            break;
          }
          void pm.getPortfolioState().then(portfolioState => {
            const currentWorkspacePath = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
            this.log(`[WorkstreamPortfolio] Sending ${portfolioState.projects.length} projects. Names: [${portfolioState.projects.map(p => p.projectName).join(', ')}]. currentWorkspacePath="${currentWorkspacePath}"`);
            this.webview.postMessage({ type: 'workstreamPortfolioData', data: portfolioState, currentWorkspacePath });
          }).catch(err => {
            this.log(`[WorkstreamPortfolio] Failed to get portfolio: ${err instanceof Error ? err.message : String(err)}`);
          });
          break;
        }

        case 'workstreamPortfolioOpenProject': {
          const projectPath = (msg as { type: string; projectPath: string }).projectPath;
          this.log(`[WorkstreamPortfolio] Open project: ${projectPath}`);
          const currentWorkspace = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
          if (currentWorkspace && projectPath.replace(/\\/g, '/').toLowerCase() === currentWorkspace.replace(/\\/g, '/').toLowerCase()) {
            this.webview.postMessage({ type: 'workstreamPortfolioNavigateToProject' });
          } else {
            void vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(projectPath), false);
          }
          break;
        }

        case 'planApprovalResponse':
          this.log(`Plan approval response: action=${msg.action} toolName=${msg.toolName || '(none)'} pendingTool=${this.pendingApprovalTool || '(none)'}`);
          this.logApprovalState('planApprovalResponse-entry');
          if (msg.action === 'approveClearBypass' && this.approvePlanInFreshSession(msg.plan)) { break; }
          if (this.resolvePermissionFromApproval(msg)) { break; }
          {
          const sendApprovalText = (text: string, context: string): boolean => {
            try {
              this.control.sendText(text);
              this.log(`[EPM_APPROVE] Sent text (${context}): "${text.slice(0, 120)}"`);
              return true;
            } catch (err) {
              const errorText = err instanceof Error ? err.message : String(err);
              this.log(`[EPM_APPROVE] Failed to send text (${context}): ${errorText}`);
              this.webview.postMessage({
                type: 'error',
                message: `Plan approval action failed (${context}): ${errorText}`,
              });
              return false;
            }
          };
          // Use msg.toolName from webview as primary source - it's reliable because
          // the webview stores it when the approval bar is shown. Fall back to
          // this.pendingApprovalTool which may have been cleared by a `result` event
          // that races between showing the approval bar and the user clicking Approve.
          const effectiveToolName = msg.toolName || this.pendingApprovalTool || '';
          const norm = effectiveToolName.trim().toLowerCase();
          const isExitPlanMode = norm === 'exitplanmode' || norm.endsWith('.exitplanmode');
          const isApproveAction = msg.action === 'approve' || msg.action === 'approveClearBypass' || msg.action === 'approveManual';
          const approvalCycleId = this.pendingApprovalCycleId;
          let scheduleExitPlanApproveFallback = false;

          if (isExitPlanMode) {
            // Plan mode cycle complete
            this.markExitPlanModeProcessed(`planApprovalResponse:${msg.action}`);
            this.exitPlanModeBarActive = false;
          }

          // ExitPlanMode: DO NOT send approve/reject text to the CLI.
          // The CLI already auto-approves ExitPlanMode (via bypassPermissions or
          // allowedTools). Sending "Yes, proceed" creates a spurious conversation
          // turn that causes the model to call ExitPlanMode again (infinite loop).
          // Exception 1: approve actions schedule a delayed fallback nudge if no
          // post-approval activity is observed within a short timeout.
          // Exception 2: feedback IS sent to the CLI - it provides real user
          // content that directs the model to revise the plan (not a loop risk).
          if (isExitPlanMode) {
            if (msg.action === 'feedback' && msg.feedback?.trim()) {
              // Feedback provides real user content that should reach Claude so
              // it can revise the plan. Unlike approve (which would loop),
              // feedback directs the model to change course. Reset
              // exitPlanModeProcessed so a new ExitPlanMode notification can
              // appear after the model revises the plan.
              this.resetExitPlanModeProcessed('ExitPlanMode feedback requested plan revision');
              this.log(`ExitPlanMode feedback - sending user feedback to CLI`);
              // Optimistic: show user message in UI immediately
              this.postUserMessage([{ type: 'text', text: msg.feedback.trim() } as ContentBlock], true);
              sendApprovalText(msg.feedback.trim(), 'ExitPlanMode feedback');
            } else {
              this.log(`ExitPlanMode ${msg.action} - closing bar without sending user message (CLI auto-approves)`);
              if (msg.action === 'approveClearBypass') {
                // Reached only when no plan text was available (approvePlanInFreshSession
                // returned false): approve in place, the context is kept.
                this.compactPending = true;
              } else if (msg.action === 'approveManual') {
                this.log('Plan approval: switching to supervised mode');
                vscode.workspace.getConfiguration('claudeMirror').update('permissionMode', 'supervised', true);
                this.webview.postMessage({ type: 'permissionModeSetting', mode: 'supervised' });
              }
              // Don't send text - just close the bar
              if (isApproveAction) {
                scheduleExitPlanApproveFallback = true;
              } else {
                this.cancelExitPlanApproveResumeFallback();
                this.cancelPostApproveNudge();
              }
            }
          } else if (msg.action === 'approve') {
            sendApprovalText('Continue with the implementation.', 'approve');
          } else if (msg.action === 'approveClearBypass') {
            // Reached only when no plan text was available (approvePlanInFreshSession
            // returned false): approve in place, the context is kept.
            this.compactPending = true;
            sendApprovalText('Continue with the implementation.', 'approveClearBypass');
          } else if (msg.action === 'approveManual') {
            this.log('Plan approval: switching to supervised mode for manual edit approval');
            vscode.workspace.getConfiguration('claudeMirror').update('permissionMode', 'supervised', true);
            this.webview.postMessage({ type: 'permissionModeSetting', mode: 'supervised' });
            sendApprovalText('Continue with the implementation.', 'approveManual');
          } else if (msg.action === 'reject') {
            sendApprovalText('No, I reject this plan. Please revise it.', 'reject');
          } else if (msg.action === 'feedback') {
            sendApprovalText(msg.feedback || 'Please revise the plan.', 'feedback');
          } else if (msg.action === 'questionAnswer') {
            // User selected option(s) from an AskUserQuestion prompt. With several
            // questions, pair each question with its answer so the model does not
            // guess which answer belongs to which question.
            const answer = (msg.questionAnswers && msg.questionAnswers.length > 1)
              ? msg.questionAnswers
                  .map(a => `${a.question}\n${a.answers.join(', ')}`)
                  .join('\n\n')
              : (msg.questionAnswers?.[0]?.answers.join(', ') || msg.selectedOptions?.join(', ') || msg.feedback || '');
            this.log(`Question answer: "${answer.slice(0, 200)}"`);
            sendApprovalText(answer, 'questionAnswer');
          }
          this.clearApprovalTracking({
            preserveApprovalCycle: isExitPlanMode && scheduleExitPlanApproveFallback,
          });
          // Suppress stale re-notifications from late assistantMessage events
          // that may arrive after the user has already responded.
          this.approvalResponseProcessed = true;
          if (isExitPlanMode && scheduleExitPlanApproveFallback) {
            this.log(`[EPM_APPROVE] Scheduling ExitPlan fallback: action=${msg.action} cycle=${approvalCycleId ?? 'null'}`);
            this.scheduleExitPlanApproveResumeFallback(approvalCycleId);
          }
          // For ExitPlanMode approve: DON'T send processBusy:true. The CLI already
          // auto-approved and may have already finished executing (sent result
          // with processBusy:false). Sending processBusy:true here would create
          // a stuck "Thinking..." indicator with no matching processBusy:false.
          // The delayed fallback above sends processBusy:true only if it
          // actually sends a proceed nudge to the CLI.
          // For ExitPlanMode feedback: DO send processBusy:true - we just sent
          // user text to the CLI and the model will respond.
          // For all other approvals: text was sent to the CLI, so we are busy.
          const isExitPlanFeedback = isExitPlanMode && msg.action === 'feedback';
          if (!isExitPlanMode || isExitPlanFeedback) {
            this.webview.postMessage({ type: 'processBusy', busy: true });
          }
          }
          break;

        case 'forkFromMessage':
          this.log(`Fork from message: sessionId=${msg.sessionId}, index=${msg.forkMessageIndex}, historyLen=${msg.messages?.length ?? 0}`);
          vscode.commands.executeCommand(
            'claudeMirror.forkFromMessage',
            msg.sessionId,
            msg.forkMessageIndex,
            msg.promptText,
            msg.messages || [],
            msg.promptWasBlocked === true
          );
          break;

        case 'startBtwSession':
          this.log(`Starting btw session with prompt: ${msg.promptText.slice(0, 60)}...`);
          this.webview.startBtwSession?.(msg.promptText);
          break;

        case 'sendBtwMessage':
          this.log(`Sending btw message: ${msg.text.slice(0, 60)}...`);
          this.webview.sendBtwMessage?.(msg.text);
          break;

        case 'closeBtwSession':
          this.log('Closing btw session.');
          this.webview.closeBtwSession?.();
          break;

        case 'reviewLoopStart':
          this.log('Review loop start requested.');
          this.webview.startReviewLoop?.();
          break;

        case 'reviewLoopStop':
          this.log('Review loop stop requested.');
          this.webview.stopReviewLoop?.();
          break;

        case 'setReviewLoopSessionEnabled':
          this.log(`Review loop session-enabled set: ${msg.enabled}`);
          this.webview.setReviewLoopSessionEnabled?.(msg.enabled);
          break;

        case 'startMergeAssistant':
          this.log(`Starting merge assistant for ${msg.targetPath} (${msg.conflictFiles.length} files).`);
          this.webview.startMergeAssistant?.({
            targetCwd: msg.targetPath,
            conflictFiles: msg.conflictFiles,
            sourceBranch: msg.sourceBranch,
            targetBranch: msg.targetBranch,
          });
          break;

        case 'sendMergeAssistantMessage':
          this.log(`Sending merge-assistant message: ${msg.text.slice(0, 60)}...`);
          this.webview.sendMergeAssistantMessage?.(msg.text);
          break;

        case 'stopMergeAssistant':
          this.log('Stopping merge assistant.');
          this.webview.closeMergeAssistant?.();
          break;

        case 'refreshMergeConflicts':
          void this.handleRefreshMergeConflicts(msg.targetPath);
          break;

        case 'chatSearchProject':
          this.handleChatSearchProject(msg.query, msg.requestId);
          break;

        case 'chatSearchResumeSession':
          this.handleChatSearchResumeSession(msg.sessionId);
          break;

        case 'checkpointRevert': {
          // Revert is destructive (overwrites/deletes files on disk), so route
          // through an explicit modal confirmation before touching anything.
          void this.confirmAndRevertCheckpoint(msg.turnIndex);
          break;
        }

        case 'checkpointRedo': {
          if (!this.checkpointManager) break;
          const cpRedoResult = this.checkpointManager.redo(msg.turnIndex);
          this.webview.postMessage({
            type: 'checkpointResult',
            success: cpRedoResult.success,
            action: 'redo',
            targetTurnIndex: msg.turnIndex,
            error: cpRedoResult.error,
            conflicts: cpRedoResult.conflicts.length > 0 ? cpRedoResult.conflicts : undefined,
          });
          this.postCheckpointState();
          break;
        }

        case 'editAndResend':
          this.webview.notifyUserActivity?.();
          this.log(`Edit-and-resend: resuming session with edited prompt`);
          this.clearUsageLimitState('editAndResend', { notifyWebview: true, clearQueuedPrompt: true });
          this.clearScheduledPromptState(true);
          // Save analytics for the current session BEFORE clearing records
          this.webview.saveProjectAnalyticsNow?.();
          this.clearApprovalTracking();
          this.planModeActive = false;
          this.exitPlanModeBarActive = false;
          this.exitPlanModeReopenCount = 0;
          this.resetExitPlanModeProcessed('edit-and-resend restart');
          this.activitySummarizer?.reset();
          this.turnRecords = [];
          this.resetCheckpointState('editAndResend');
          this.achievementService.abandonSession(this.tabId);
          this.webview.postMessage({ type: 'processBusy', busy: true });
          {
            const editedText = msg.text;
            // Capture the session ID BEFORE stopping so we can resume it.
            // This lets Claude keep the full conversation context instead of
            // starting from scratch (which made Claude lose all prior context).
            const sessionToResume = this.processManager.currentSessionId;
            this.log(`Edit-and-resend: will resume session ${sessionToResume || '(none)'}`);
            // Refuse to silently start a fresh session: that drops all prior
            // context. The caller can still send a new message via the input
            // area (which spawns a fresh session intentionally).
            if (!sessionToResume) {
              this.log('Edit-and-resend aborted: no session id known yet');
              this.webview.postMessage({ type: 'processBusy', busy: false });
              this.webview.postMessage({
                type: 'error',
                message: 'Cannot edit message: the session has not been initialised yet. Send a new message first, then try editing again.',
              });
              break;
            }
            // Tell the exit handler not to send sessionEnded - we're restarting intentionally
            this.webview.setSuppressNextExit?.(true);
            this.processManager.stop();
            this.processManager
              .start({
                resume: sessionToResume,
                skipReplay: true,
                cliPathOverride: this.getCliPathOverride(),
                // Keep a bridge tab on its backend across edit-and-resend.
                ...this.bridgeSpawnModelOption(),
              })
              .then(async () => {
                this.achievementService.onSessionStart(this.tabId);
                this.log('Session resumed for edit-and-resend');
                this.webview.postMessage({
                  type: 'sessionStarted',
                  sessionId: this.processManager.currentSessionId || 'pending',
                  model: this.processManager.configuredModel,
                  provider: this.getActiveProvider(),
                });
                // DLP scan the edited text before sending - same gate as normal prompt flow
                let textToSend = editedText;
                if (this.secretProtectionService?.isEnabled() && this.secretProtectionService.getSettings().scanPrompts) {
                  const broker = this.secretProtectionService.getBroker();
                  if (broker) {
                    const resolved = this.resolveDlpDecision(
                      await broker.scanPromptSubmission(editedText),
                      editedText,
                    );
                    if (!resolved) {
                      this.webview.postMessage({ type: 'processBusy', busy: false });
                      return;
                    }
                    textToSend = resolved;
                  }
                }
                this.log(`Edit-and-resend: sending edited prompt`);
                this.control.sendText(textToSend);
                if (textToSend === editedText) {
                  void this.promptHistoryStore.addPrompt(editedText);
                }
              })
              .catch((err) => {
                this.webview.postMessage({ type: 'processBusy', busy: false });
                this.webview.postMessage({
                  type: 'error',
                  message: `Failed to resume session for edit: ${err.message}`,
                });
              });
          }
          break;

        case 'requestSessionRecapSnapshot':
          this.log('Manual session recap snapshot requested');
          this.achievementService.sendSessionRecapSnapshot(this.tabId);
          break;

        case 'getPromptHistory':
          this.log(`Fetching prompt history: scope=${msg.scope}`);
          {
            const prompts = msg.scope === 'project'
              ? this.promptHistoryStore.getProjectHistory()
              : this.promptHistoryStore.getGlobalHistory();
            this.webview.postMessage({
              type: 'promptHistoryResponse',
              scope: msg.scope,
              prompts,
            });
          }
          break;

        case 'openFile':
          this.log(`Opening file in editor: "${msg.filePath}"`);
          void this.handleOpenFile(msg.filePath);
          break;

        case 'openBlockedPromptFile':
          void this.handleOpenBlockedPromptFile(msg.filePath, msg.range);
          break;

        case 'openUrl':
          this.log(`Opening URL in browser: "${this.describeUrlForLog(msg.url)}"`);
          this.handleOpenUrl(msg.url);
          break;

        case 'openTerminal':
          this.log(`Opening terminal with command: "${msg.command || ''}"`);
          {
            const terminal = vscode.window.createTerminal({ name: 'Claude Code Setup' });
            terminal.show();
            if (msg.command) {
              terminal.sendText(msg.command, false);
            }
          }
          break;

        case 'claudeAuthLogin': {
          const cliPath = this.getClaudeCliPath();
          const profile = this.webview.getClaudeAccountProfile?.() ?? null;
          const env = profile?.configDir ? { CLAUDE_CONFIG_DIR: profile.configDir } : undefined;
          this.log(`Opening Claude login terminal (cliPath="${cliPath}", profileId=${profile?.id ?? 'default'})`);
          const terminal = vscode.window.createTerminal({ name: 'Claude Login', env });
          terminal.show();
          terminal.sendText(`${this.quoteTerminalArg(cliPath)} auth login`, true);
          break;
        }

        case 'claudeAuthLogout': {
          const cliPath = this.getClaudeCliPath();
          const profile = this.webview.getClaudeAccountProfile?.() ?? null;
          this.log(`Running Claude logout (cliPath="${cliPath}", profileId=${profile?.id ?? 'default'})`);
          void (async () => {
            const ok = this.authManager ? await this.authManager.logout(cliPath, profile) : false;
            if (!ok) {
              this.webview.postMessage({
                type: 'error',
                message: 'Claude logout failed. Check that the Claude CLI is installed and the path is correct.',
              });
            }
            await this.sendClaudeAuthStatus();
          })();
          break;
        }

        case 'claudeAuthStatus':
          this.log('Refreshing Claude auth status');
          void this.sendClaudeAuthStatus();
          break;

        case 'copyToClipboard':
          this.log(`Copying to clipboard: "${(msg.text || '').slice(0, 50)}"`);
          vscode.env.clipboard.writeText(msg.text || '').then(
            () => this.log('Copied to clipboard'),
            (err) => this.log(`Clipboard write failed: ${err}`)
          );
          break;

        case 'openHtmlPreview':
          this.log(`Opening HTML preview (${((msg as any).html || '').length} chars)`);
          openHtmlPreviewPanel((msg as any).html || '');
          break;

        case 'gitPush':
          this.handleGitPush();
          break;

        case 'gitPushConfig':
          this.log(`Git push config request: "${msg.instruction.slice(0, 80)}..."`);
          {
            const configPrompt = `Please help me configure git push for this VS Code extension project. The settings are VS Code settings under "claudeMirror.gitPush.*": enabled (boolean), scriptPath (string, relative to workspace), commitMessageTemplate (string, supports {sessionName} placeholder). ${msg.instruction}`;
            this.control.sendText(configPrompt);
            this.webview.postMessage({ type: 'processBusy', busy: true });
          }
          break;

        case 'getGitPushSettings':
          this.sendGitPushSettings();
          break;

        case 'getWorktreeList':
          void this.handleGetWorktreeList();
          break;

        case 'createWorktree':
          void this.handleCreateWorktree(msg);
          break;

        case 'createWorktreeSession':
          void this.handleCreateWorktreeSession(msg.worktreePath);
          break;

        case 'removeWorktree':
          void this.handleRemoveWorktree(msg.worktreePath, !!msg.force);
          break;

        case 'openWorktreeFolder':
          void this.worktreeController?.openFolder(msg.worktreePath);
          break;

        case 'focusWorktreeSession':
          this.worktreeController?.focusSession(msg.tabId);
          break;

        case 'listBranches':
          void this.handleListBranches();
          break;

        case 'getMergePreview':
          void this.handleGetMergePreview(msg.sourcePath, msg.targetBranch);
          break;

        case 'commitWorktree':
          void this.handleCommitWorktree(msg.worktreePath, msg.message, msg.targetBranch);
          break;

        case 'performMerge':
          void this.handlePerformMerge(msg);
          break;

        case 'abortMerge':
          void this.handleAbortMerge(msg.targetPath, msg.squash);
          break;

        case 'completeMerge':
          void this.handleCompleteMerge(msg.targetPath, {
            squash: msg.squash,
            message: msg.message,
            preSha: msg.preSha,
          });
          break;

        case 'undoMerge':
          void this.handleUndoMerge(msg.targetPath, {
            mode: msg.mode,
            strategy: msg.strategy,
            newSha: msg.newSha,
            preSha: msg.preSha,
          });
          break;

        case 'openConflictFiles':
          void this.handleOpenConflictFiles(msg.targetPath, msg.files);
          break;

        case 'setCustomSnippet':
          vscode.workspace.getConfiguration('claudeMirror').update('customSnippet.text', msg.text, true);
          this.webview.postMessage({ type: 'customSnippetSettings', text: msg.text });
          break;

        case 'getCustomSnippet':
          this.sendCustomSnippetSettings();
          break;

        case 'setAchievementsEnabled':
          vscode.workspace.getConfiguration('claudeMirror').update('achievements.enabled', msg.enabled, true);
          break;

        case 'getAchievementsSnapshot':
          this.webview.postMessage(this.achievementService.buildSettingsMessage());
          this.webview.postMessage(this.achievementService.buildSnapshotMessage(this.tabId));
          break;

        case 'setGitHubSyncEnabled':
          vscode.workspace.getConfiguration('claudeMirror').update('achievements.githubSync', msg.enabled, true);
          break;

        case 'githubSync': {
          const syncService = this.achievementService.getSyncService();
          if (!syncService) break;
          if (msg.action === 'connect') {
            void syncService.connect().then((result) => {
              if (result.success) {
                this.sendGitHubSyncStatus();
              } else {
                this.webview.postMessage({
                  type: 'friendActionResult',
                  action: 'add',
                  username: '',
                  success: false,
                  error: result.error || 'Connection failed',
                });
              }
              this.sendGitHubSyncStatus();
            });
          } else if (msg.action === 'publish') {
            const profile = this.achievementService.getCurrentProfile();
            if (profile) {
              void syncService.publish(profile).then(() => {
                this.sendGitHubSyncStatus();
              });
            }
          } else if (msg.action === 'disconnect') {
            void syncService.disconnect().then(() => {
              this.sendGitHubSyncStatus();
            });
          }
          break;
        }

        case 'addFriend': {
          const syncSvc = this.achievementService.getSyncService();
          if (!syncSvc) break;
          void syncSvc.addFriend(msg.username).then((result) => {
            this.webview.postMessage({
              type: 'friendActionResult',
              action: 'add',
              username: msg.username,
              success: result.success,
              error: result.error,
              profile: result.profile ? {
                username: result.profile.username,
                displayName: result.profile.displayName,
                avatarUrl: result.profile.avatarUrl,
                totalXp: result.profile.totalXp,
                level: result.profile.level,
                unlockedIds: result.profile.unlockedIds,
                stats: result.profile.stats,
                lastUpdated: result.profile.lastUpdated,
              } : undefined,
            });
            this.sendCommunityData();
          });
          break;
        }

        case 'removeFriend': {
          const syncSvc2 = this.achievementService.getSyncService();
          if (!syncSvc2) break;
          void syncSvc2.removeFriend(msg.username).then(() => {
            this.webview.postMessage({
              type: 'friendActionResult',
              action: 'remove',
              username: msg.username,
              success: true,
            });
            this.sendCommunityData();
          });
          break;
        }

        case 'refreshFriends': {
          const syncSvc3 = this.achievementService.getSyncService();
          if (!syncSvc3) break;
          void syncSvc3.refreshFriends().then(() => {
            this.sendCommunityData();
          });
          break;
        }

        case 'getCommunityData':
          this.sendGitHubSyncStatus();
          this.sendCommunityData();
          break;

        case 'copyShareCard': {
          const syncSvc4 = this.achievementService.getSyncService();
          if (!syncSvc4) break;
          let text = '';
          if (msg.format === 'shields-badge') {
            text = syncSvc4.generateShieldsBadges();
          } else {
            const profile = this.achievementService.getCurrentProfile();
            if (profile) {
              text = syncSvc4.generateProfileCard(profile);
            }
          }
          if (text) {
            void vscode.env.clipboard.writeText(text).then(() => {
              this.webview.postMessage({ type: 'shareCardCopied', success: true, format: msg.format });
            });
          } else {
            this.webview.postMessage({ type: 'shareCardCopied', success: false, format: msg.format });
          }
          break;
        }

        case 'getProjectAnalytics':
          if (this.projectAnalyticsStore) {
            void this.projectAnalyticsStore
              .getSummariesAfterPendingWrites()
              .then((sessions) => {
                this.log(`Sending project analytics: ${sessions.length} sessions`);
                this.webview.postMessage({ type: 'projectAnalyticsData', sessions });
              })
              .catch((err) => {
                this.log(`Failed to load project analytics: ${err instanceof Error ? err.message : String(err)}`);
                this.webview.postMessage({ type: 'projectAnalyticsData', sessions: [] });
              });
          }
          break;

        case 'setTranslationLanguage': {
          const lang = msg.language;
          this.log(`Setting translation language: ${lang}`);
          vscode.workspace.getConfiguration('claudeMirror').update('translationLanguage', lang, true);
          break;
        }

        case 'translateMessage': {
          const config = vscode.workspace.getConfiguration('claudeMirror');
          const targetLang = msg.language?.trim() || config.get<string>('translationLanguage', 'Hebrew');
          this.log(`Translate request: messageId=${msg.messageId}, textLength=${msg.textContent.length}, language=${targetLang}`);
          if (!this.messageTranslator) {
            this.webview.postMessage({
              type: 'translationResult',
              messageId: msg.messageId,
              translatedText: null,
              success: false,
              error: 'Translator not available',
            });
            break;
          }
          this.getApiKey().then((apiKey) => this.messageTranslator!
            .translate(msg.textContent, targetLang, apiKey))
            .then((translatedText) => {
              this.webview.postMessage({
                type: 'translationResult',
                messageId: msg.messageId,
                translatedText,
                success: !!translatedText,
                error: translatedText ? undefined : 'Translation failed',
              });
            })
            .catch((err) => {
              this.log(`Translation error: ${err}`);
              this.webview.postMessage({
                type: 'translationResult',
                messageId: msg.messageId,
                translatedText: null,
                success: false,
                error: `Translation error: ${err.message}`,
              });
            });
          break;
        }

        case 'codexConsult': {
          const question = msg.question.trim();
          this.log(`[CODEX_CONSULT] Received consultation request (${question.length} chars): "${question.slice(0, 100)}..."`);
          if (!question) {
            this.log('[CODEX_CONSULT] Empty question, ignoring');
            break;
          }
          const processRunning = this.processManager.isRunning;
          const sessionId = this.processManager.currentSessionId;
          this.log(`[CODEX_CONSULT] Process state: running=${processRunning}, sessionId=${sessionId}`);
          if (!processRunning) {
            this.log('[CODEX_CONSULT] ERROR: Process not running, cannot send consultation');
            this.webview.postMessage({ type: 'error', message: 'Cannot consult Codex: no active session' });
            break;
          }
          const codexPrompt = [
            '[Codex Consultation Request]',
            'The user wants to consult with the Codex GPT expert about the following question.',
            '',
            'INSTRUCTIONS:',
            '1. Formulate a SHORT and CONCISE consultation prompt:',
            '   - Keep the total prompt under 200 words',
            '   - Include only the essential context needed to answer the question',
            '   - Do NOT dump full code snippets, file contents, or architecture descriptions',
            '   - One clear question, minimal background - the expert is smart, give just enough context',
            '   - NEVER send multiple parallel codex calls - one call at a time',
            '2. Call the mcp__codex__codex tool with this focused prompt.',
            '   CRITICAL: You MUST pass these parameters to prevent the Codex session from hanging:',
            '   - "approval-policy": "never"  (there is no interactive user to approve shell commands)',
            '   - "sandbox": "read-only"  (consultation is read-only analysis, not implementation)',
            '3. Present the Codex response clearly to the user',
            '4. Then analyze the response and continue with implementation based on the advice',
            '',
            'IMPORTANT: Long prompts cause Codex to take 5-10+ minutes and risk timeout.',
            'A focused 100-word prompt gets the same quality answer as a 500-word one.',
            '',
            "USER'S QUESTION:",
            question,
          ].join('\n');
          this.log(`[CODEX_CONSULT] Built prompt (${codexPrompt.length} chars), sending to CLI...`);
          this._codexConsultStartedAt = Date.now();
          this.clearCodexConsultTimeout();
          this.clearApprovalTracking();
          try {
            this.control.sendText(codexPrompt);
            this.log('[CODEX_CONSULT] Prompt sent to CLI successfully');
          } catch (err) {
            this.log(`[CODEX_CONSULT] ERROR sending to CLI: ${err instanceof Error ? err.message : String(err)}`);
            this.webview.postMessage({ type: 'error', message: `Codex consultation failed: ${err instanceof Error ? err.message : String(err)}` });
            break;
          }
          this.webview.postMessage({ type: 'processBusy', busy: true });
          // Start a timeout to cancel the consultation if it hangs (e.g., approval deadlock)
          this._codexConsultTimeoutTimer = setTimeout(() => {
            if (this._codexConsultStartedAt) {
              const elapsed = Date.now() - this._codexConsultStartedAt;
              this.log(`[CODEX_CONSULT] TIMEOUT after ${elapsed}ms - cancelling hung consultation`);
              this._codexConsultStartedAt = null;
              this._codexConsultTimeoutTimer = null;
              try {
                this.control.cancel();
              } catch (cancelErr) {
                this.log(`[CODEX_CONSULT] Error cancelling request: ${cancelErr instanceof Error ? cancelErr.message : String(cancelErr)}`);
              }
              this.webview.postMessage({
                type: 'error',
                message: 'Codex consultation timed out after 2 minutes. The Codex MCP session may have hung (e.g., waiting for shell command approval). The request has been cancelled.',
              });
            }
          }, MessageHandler.CODEX_CONSULT_TIMEOUT_MS);
          this.log(`[CODEX_CONSULT] Timeout set for ${MessageHandler.CODEX_CONSULT_TIMEOUT_MS}ms`);
          break;
        }

        case 'setApiKey': {
          if (!this.secrets) {
            this.log('setApiKey: no secrets available');
            break;
          }
          void setStoredApiKey(this.secrets, msg.apiKey).then(async () => {
            this.log(`API key ${msg.apiKey.trim() ? 'saved' : 'cleared'}`);
            void this.sendApiKeySetting();
            // Push fresh key to all scheduler-based spawners across this tab
            await this.refreshSchedulerApiKeys();
          });
          break;
        }

        case 'requestUsage': {
          this.log('Fetching Claude usage data');
          void this.fetchAndSendUsage();
          break;
        }

        case 'requestMemoryStream': {
          this.handleMemoryStreamRequest(msg.enabled, msg.intervalMs);
          break;
        }

        case 'setUsageWidgetEnabled': {
          this.log(`Setting usage widget enabled: ${msg.enabled}`);
          vscode.workspace.getConfiguration('claudeMirror').update('usageWidget', msg.enabled, true);
          break;
        }

        case 'setReviewLoopAutoStart': {
          this.log(`Setting review loop autoStart: ${msg.enabled}`);
          // Echo only AFTER the async update resolves, so the read does not race
          // ahead of the write and send back the stale value.
          void vscode.workspace
            .getConfiguration('claudeMirror')
            .update('reviewLoop.autoStart', msg.enabled, true)
            .then(() => this.sendReviewLoopAutoStartSetting());
          break;
        }

        case 'setAutoContinueOnLimit': {
          this.log(`Setting auto-continue-on-limit: ${msg.enabled}`);
          // Echo only AFTER the async update resolves (same race guard as autoStart).
          void vscode.workspace
            .getConfiguration('claudeMirror')
            .update('autoContinueOnLimit.enabled', msg.enabled, true)
            .then(() => {
              this.sendAutoContinueOnLimitSetting();
              // If a limit is already active, (re)arm or disarm the auto-continue
              // queue immediately so toggling takes effect without a new detection.
              if (msg.enabled) {
                this.maybeAutoQueueContinuePrompt();
              } else if (this.queuedUsagePrompt && this.queuedUsageAutoArmed) {
                // Only cancel an auto-armed queue; never a prompt the user queued manually.
                this.clearQueuedUsagePromptState(true);
              }
            });
          break;
        }

        case 'setReviewLoopMaxRounds': {
          // The manifest's minimum/maximum are advisory for the Settings UI only;
          // a programmatic update() is NOT clamped, so clamp here as well.
          const clamped = this.clampReviewLoopRounds(msg.value);
          this.log(`Setting review loop maxRounds: ${clamped}`);
          // Echo only AFTER the async update resolves (same race guard as autoStart).
          void vscode.workspace
            .getConfiguration('claudeMirror')
            .update('reviewLoop.maxRounds', clamped, true)
            .then(() => this.sendReviewLoopMaxRoundsSetting());
          break;
        }

        case 'setRestoreSessionsEnabled': {
          this.log(`Setting restoreSessionsOnStartup: ${msg.enabled}`);
          void vscode.workspace
            .getConfiguration('claudeMirror')
            .update('restoreSessionsOnStartup', msg.enabled, vscode.ConfigurationTarget.Global);
          break;
        }

        case 'getTokenRatioData': {
          this.log('Sending token ratio data to webview');
          this.sendTokenRatioData();
          break;
        }

        case 'clearTokenRatioData': {
          this.log('Clearing all token ratio data');
          this.tokenRatioTracker?.clearAll();
          this.sendTokenRatioData();
          break;
        }

        case 'forceResampleTokenRatio': {
          this.log('Force resampling token ratio data');
          void this.sampleTokenUsageRatio();
          break;
        }

        case 'particleAcceleratorGetStatus': {
          void this.handleParticleAcceleratorGetStatus();
          break;
        }
        case 'particleAcceleratorSetEnabled': {
          void this.handleParticleAcceleratorSetEnabled(msg.enabled);
          break;
        }
        case 'particleAcceleratorInstallHooks': {
          void this.handleParticleAcceleratorInstallHooks(msg.provider);
          break;
        }
        case 'particleAcceleratorUninstallHooks': {
          void this.handleParticleAcceleratorUninstallHooks(msg.provider);
          break;
        }
        case 'particleAcceleratorClearData': {
          void this.handleParticleAcceleratorClearData(msg.scope);
          break;
        }
        case 'secretProtectionGetStatus': {
          void this.sendSecretProtectionStatus();
          break;
        }
        case 'secretProtectionSetSetting': {
          void this.handleSecretProtectionSetSetting(msg.key, msg.value);
          break;
        }
        case 'secretProtectionGetAuditEvents': {
          void this.handleSecretProtectionGetAuditEvents(msg.filter, msg.limit);
          break;
        }
        case 'secretProtectionGetComplianceReport': {
          void this.handleSecretProtectionGetComplianceReport(msg.filter);
          break;
        }

        case 'superParticleAcceleratorGetStatus': {
          void this.sendSuperParticleAcceleratorStatus();
          break;
        }
        case 'superParticleAcceleratorSetEnabled': {
          const newEnabled = (msg as { enabled: boolean }).enabled;
          void vscode.workspace.getConfiguration('claudeMirror.superParticleAccelerator')
            .update('enabled', newEnabled, vscode.ConfigurationTarget.Workspace)
            .then(async () => {
              if (this.superParticleAcceleratorService) {
                await this.superParticleAcceleratorService.setEnabled(newEnabled);
              }
              void this.sendSuperParticleAcceleratorStatus();
            });
          break;
        }
        case 'superParticleAcceleratorSetMode': {
          void vscode.workspace.getConfiguration('claudeMirror.superParticleAccelerator')
            .update('mode', (msg as { mode: string }).mode, vscode.ConfigurationTarget.Workspace)
            .then(async () => {
              // Rewrite the runtime file so already-running agent processes
              // pick up the new mode, then report the resulting state back
              if (this.superParticleAcceleratorService) {
                await this.superParticleAcceleratorService.reconcile();
              }
              void this.sendSuperParticleAcceleratorStatus();
            });
          break;
        }
        case 'superParticleAcceleratorGetAuditEvents': {
          void this.handleSuperParticleAcceleratorGetAuditEvents((msg as { limit?: number }).limit);
          break;
        }
        case 'superParticleAcceleratorCreateException': {
          const createMsg = msg as { exception: Record<string, unknown> };
          if (this.superParticleAcceleratorService && createMsg.exception) {
            this.superParticleAcceleratorService.createException(createMsg.exception as any);
          }
          break;
        }
        case 'superParticleAcceleratorDeleteException': {
          this.superParticleAcceleratorService?.deleteException((msg as { exceptionId: string }).exceptionId);
          break;
        }

        // Workspace Access Guard
        case 'workspaceAccessGuardGetStatus': {
          void this.sendWorkspaceAccessGuardStatus();
          break;
        }
        case 'workspaceAccessGuardSetEnabled': {
          const wagEnabled = (msg as { enabled: boolean }).enabled;
          void vscode.workspace.getConfiguration('claudeMirror.workspaceAccessGuard')
            .update('enabled', wagEnabled, vscode.ConfigurationTarget.Workspace)
            .then(async () => {
              if (this.workspaceAccessGuardService) {
                await this.workspaceAccessGuardService.setEnabled(wagEnabled);
              }
              void this.sendWorkspaceAccessGuardStatus();
            });
          break;
        }
        case 'workspaceAccessGuardSetMode': {
          void vscode.workspace.getConfiguration('claudeMirror.workspaceAccessGuard')
            .update('mode', (msg as { mode: string }).mode, vscode.ConfigurationTarget.Workspace)
            .then(() => this.sendWorkspaceAccessGuardStatus());
          break;
        }
        case 'workspaceAccessGuardGetAllowedRoots': {
          void this.sendWorkspaceAccessGuardAllowedRoots();
          break;
        }
        case 'workspaceAccessGuardPickAllowedRoots': {
          if (this.workspaceAccessGuardService) {
            void vscode.window.showOpenDialog({
              canSelectFolders: true,
              canSelectFiles: false,
              canSelectMany: true,
              openLabel: 'Add allowed folders',
            }).then(uris => {
              if (!uris || uris.length === 0 || !this.workspaceAccessGuardService) return;
              this.workspaceAccessGuardService.addAllowedRoots(uris.map(uri => uri.fsPath));
              void this.sendWorkspaceAccessGuardAllowedRoots();
            });
          }
          break;
        }
        case 'workspaceAccessGuardAddAllowedRoots': {
          const addMsg = msg as { roots: string[] };
          if (this.workspaceAccessGuardService && addMsg.roots) {
            this.workspaceAccessGuardService.addAllowedRoots(addMsg.roots);
            void this.sendWorkspaceAccessGuardAllowedRoots();
          }
          break;
        }
        case 'workspaceAccessGuardRemoveAllowedRoot': {
          const removeMsg = msg as { root: string };
          if (this.workspaceAccessGuardService && removeMsg.root) {
            this.workspaceAccessGuardService.removeAllowedRoot(removeMsg.root);
            void this.sendWorkspaceAccessGuardAllowedRoots();
          }
          break;
        }
        case 'workspaceAccessGuardAddCurrentWorkspace': {
          if (this.workspaceAccessGuardService) {
            this.workspaceAccessGuardService.addCurrentWorkspace();
            void this.sendWorkspaceAccessGuardAllowedRoots();
          }
          break;
        }
        case 'workspaceAccessGuardGetOrgPolicyStatus': {
          void this.sendWorkspaceAccessGuardOrgPolicyStatus();
          break;
        }
        case 'workspaceAccessGuardGetAuditEvents': {
          void this.handleWorkspaceAccessGuardGetAuditEvents((msg as { limit?: number }).limit);
          break;
        }
        case 'workspaceAccessGuardTestPath': {
          const testPathMsg = msg as { value: string };
          if (this.workspaceAccessGuardService && testPathMsg.value) {
            const result = this.workspaceAccessGuardService.testPath(testPathMsg.value);
            this.webview.postMessage({ type: 'workspaceAccessGuardTestResult', result });
          }
          break;
        }
        case 'workspaceAccessGuardTestCommand': {
          const testCmdMsg = msg as { command: string; cwd?: string };
          if (this.workspaceAccessGuardService && testCmdMsg.command) {
            const result = this.workspaceAccessGuardService.testCommand(testCmdMsg.command, testCmdMsg.cwd);
            this.webview.postMessage({ type: 'workspaceAccessGuardTestResult', result });
          }
          break;
        }

        case 'ready':
          this.log('Webview ready');
          // Send real SPA state immediately so the header badge reflects the
          // truth from first paint (previously it stayed on the store default
          // "Off" until the panel was opened)
          void this.sendSuperParticleAcceleratorStatus();
          // Send text display settings
          this.sendTextSettings();
          // Send typing theme setting
          this.sendTypingThemeSetting();
          // Send message color scheme setting
          this.sendMessageColorSchemeSetting();
          // Send model setting
          this.sendModelSetting();
          // Send Codex model options (Smart Search offers Codex models here too)
          this.sendCodexModelOptions();
          // Send the last-resolved Default model so the selector can show the
          // likely model on hover before this session's first turn reports it
          this.sendDefaultModelHint();
          // Send Bridge Provider models (Grok / Antigravity / OpenAI-compatible)
          this.sendBridgeModelOptions();
          // Send Claude effort level setting
          this.sendClaudeEffortSetting();
          // Send Claude fast mode setting
          this.sendClaudeFastModeSetting();
          // Send default provider setting for new sessions
          this.sendProviderSetting();
          // Send current tab/provider capability flags for UI gating
          this.sendProviderCapabilities();
          // Send permission mode setting
          this.sendPermissionModeSetting();
          // Send git push settings
          this.sendGitPushSettings();
          // Send custom snippet text
          this.sendCustomSnippetSettings();
          // Send ultrathink mode (project-level)
          this.sendUltrathinkModeSetting();
          // Goal state is tab-scoped (lives in webview Zustand store only)
          // Send session vitals setting
          this.sendVitalsSetting();
          // Send tab layout setting (mirrors claudeMirror.tabs.layout)
          this.sendTabLayoutSetting();
          // Send summary mode setting
          this.sendSummaryModeSetting();
          // Send Visual Progress Mode setting
          this.sendVpmSetting();
          // Send detailed diff view setting
          this.sendDetailedDiffViewSetting();
          // Send activity summary setting
          this.sendActivitySummarySetting();
          // Send adventure widget setting
          this.sendAdventureWidgetSetting();
          // Send weather widget setting
          this.sendWeatherWidgetSetting();
          // Send usage widget setting and auto-fetch initial usage data
          this.sendUsageWidgetSetting();
          this.sendReviewLoopAutoStartSetting();
          this.sendAutoContinueOnLimitSetting();
          this.sendReviewLoopMaxRoundsSetting();
          void this.fetchAndSendUsage();
          // Send restore-sessions-on-startup setting
          this.sendRestoreSessionsSetting();
          // Send usage-limit deferred queue state
          this.postUsageLimitState();
          this.postUsageQueuedPromptState();
          // Send scheduled message state
          this.postScheduledMessageState();
          // Send translation language setting
          this.sendTranslationLanguageSetting();
          // Send turn analysis settings
          this.sendTurnAnalysisSettings();
          // Send prompt enhancer settings
          this.sendPromptEnhancerSettings();
          // Send prompt translator settings
          this.sendPromptTranslatorSettings();
          // Send Babel Fish settings
          this.sendBabelFishSettings();
          // Send skill generation settings and status
          this.sendSkillGenSettings();
          this.sendSkillGenStatus();
          // Send achievement settings/snapshot
          this.webview.postMessage(this.achievementService.buildSettingsMessage());
          this.webview.postMessage(this.achievementService.buildSnapshotMessage(this.tabId));
          // Send API key status
          void this.sendApiKeySetting();
          // Send Claude auth status
          void this.sendClaudeAuthStatus();
          // Send MCP template catalog for guided add flows
          this.sendMcpCatalog();
          // Send MCP inventory snapshot (config truth even before a session starts)
          void this.refreshMcpInventory();
          // Refresh API key for scheduler-based spawners
          void this.refreshSchedulerApiKeys();
          // Send GitHub sync status
          this.sendGitHubSyncStatus();
          // Send Secret Protection status/audit summary
          void this.sendSecretProtectionStatus();
          // If process is already running, tell the webview
          if (this.processManager.isRunning && this.processManager.currentSessionId) {
            this.log('Sending existing session info to webview');
            this.webview.postMessage({
              type: 'sessionStarted',
              sessionId: this.processManager.currentSessionId,
              model: 'unknown',
              provider: this.getActiveProvider(),
            });
          }
          break;
      }
    });
  }

  /** Open a file picker dialog and send selected paths back to the webview */
  private async handlePickFiles(): Promise<void> {
    const uris = await vscode.window.showOpenDialog({
      canSelectMany: true,
      canSelectFiles: true,
      canSelectFolders: true,
      openLabel: 'Select',
    });

    if (uris && uris.length > 0) {
      const paths = uris.map((uri) => uri.fsPath);
      this.log(`File picker: ${paths.length} paths selected`);
      this.webview.postMessage({
        type: 'filePathsPicked',
        paths,
      });
    }
  }

  /** Search workspace files matching a query and send results to webview */
  private async handleFileSearch(query: string, requestId: number): Promise<void> {
    try {
      // Build case-insensitive glob: each letter becomes [aA] character class
      const ciQuery = query.replace(/[a-zA-Z]/g, c => `[${c.toLowerCase()}${c.toUpperCase()}]`);
      const glob = query ? `**/*${ciQuery}*` : '**/*';
      const excludePattern = '{**/node_modules/**,**/.git/**,**/dist/**,**/.vscode/**}';
      const uris = await vscode.workspace.findFiles(glob, excludePattern, 50);

      const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || '';
      const pathMod = require('path');

      const results = uris.map(uri => ({
        relativePath: pathMod.relative(workspaceRoot, uri.fsPath).replace(/\\/g, '/'),
        fileName: pathMod.basename(uri.fsPath),
      }));

      const queryLower = query.toLowerCase();
      results.sort((a: { relativePath: string; fileName: string }, b: { relativePath: string; fileName: string }) => {
        const aMatch = a.fileName.toLowerCase().includes(queryLower);
        const bMatch = b.fileName.toLowerCase().includes(queryLower);
        if (aMatch && !bMatch) return -1;
        if (!aMatch && bMatch) return 1;
        return a.relativePath.localeCompare(b.relativePath);
      });

      this.webview.postMessage({
        type: 'fileSearchResults',
        results: results.slice(0, 50),
        requestId,
      });
    } catch (err) {
      this.log(`File search error: ${err}`);
      this.webview.postMessage({
        type: 'fileSearchResults',
        results: [],
        requestId,
      });
    }
  }

  private async handleChatSearchProject(query: string, requestId: number): Promise<void> {
    // Lazy-init the search service
    if (!this.chatSearchService) {
      const { ChatSearchService } = require('../session/ChatSearchService');
      this.chatSearchService = new ChatSearchService(this.log);
    }

    const result = await this.chatSearchService!.searchProject(query, requestId);
    if (result) {
      this.webview.postMessage({
        type: 'chatSearchProjectResults',
        requestId,
        results: result.results,
        totalMatches: result.totalMatches,
      });
    }
    // null result means cancelled - don't send anything
  }

  private handleChatSearchResumeSession(sessionId: string): void {
    this.log(`[ChatSearch] Resuming session: ${sessionId}`);
    // Use the VS Code command to resume in a new tab
    vscode.commands.executeCommand('claudeMirror.resumeSession', sessionId);
  }

  private parseOpenFileTarget(rawPath: string): { filePath: string; line?: number; col?: number } | null {
    let value = rawPath.trim();
    if (!value) return null;

    if (/^file:\/\//i.test(value)) {
      try {
        value = vscode.Uri.parse(value).fsPath;
      } catch {
        // Keep original value if URI parsing fails.
      }
    }

    if (/%[0-9A-Fa-f]{2}/.test(value)) {
      try {
        value = decodeURIComponent(value);
      } catch {
        // Keep original value if decoding fails.
      }
    }

    const stripPairs: Array<[string, string]> = [
      ['`', '`'],
      ['"', '"'],
      ["'", "'"],
      ['<', '>'],
      ['(', ')'],
      ['[', ']'],
    ];
    let changed = true;
    while (changed) {
      changed = false;
      const trimmed = value.trim();
      for (const [left, right] of stripPairs) {
        if (trimmed.startsWith(left) && trimmed.endsWith(right) && trimmed.length >= left.length + right.length) {
          value = trimmed.slice(left.length, trimmed.length - right.length);
          changed = true;
          break;
        }
      }
    }

    // Common punctuation before inline links: "here: file.ts#L10".
    value = value.trim().replace(/^[,:;]+(?=[A-Za-z0-9_./\\-])/, '');
    // Trim sentence punctuation that may cling to the file token.
    value = value.replace(/[.,;!?]+$/, '').trim();
    if (!value) return null;

    let line: number | undefined;
    let col: number | undefined;

    // GitHub-style anchors: file.ts#L103 or file.ts#L103C7 (optional range suffix is ignored).
    const hashLineMatch = value.match(/#L(\d+)(?:C(\d+))?(?:-L\d+(?:C\d+)?)?$/i);
    if (hashLineMatch) {
      line = parseInt(hashLineMatch[1], 10);
      col = hashLineMatch[2] ? parseInt(hashLineMatch[2], 10) : undefined;
      value = value.slice(0, hashLineMatch.index).trim();
    }

    // Classic file.ts:103[:7]
    const lineColMatch = value.match(/:(\d+)(?::(\d+))?$/);
    if (lineColMatch) {
      line = parseInt(lineColMatch[1], 10);
      col = lineColMatch[2] ? parseInt(lineColMatch[2], 10) : col;
      value = value.slice(0, lineColMatch.index).trim();
    }

    value = value.replace(/^:+/, '').trim();
    if (!value) return null;

    return { filePath: value, line, col };
  }

  private async resolveOpenFilePath(filePath: string): Promise<string> {
    const isAbsolute = /^[A-Za-z]:[\\/]/.test(filePath) || filePath.startsWith('/');
    if (isAbsolute && fs.existsSync(filePath)) {
      return filePath;
    }

    const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!workspaceRoot) {
      return filePath;
    }

    const directCandidates = [path.resolve(workspaceRoot, filePath)];
    if (/\.(xcodeproj|xcworkspace)$/i.test(workspaceRoot)) {
      directCandidates.push(path.resolve(workspaceRoot, '..', filePath));
    }
    for (const candidate of directCandidates) {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }

    // Fallback: resolve by basename/suffix when model output omits directories.
    const basename = path.basename(filePath);
    const normalizedSuffix = filePath.replace(/\\/g, '/').toLowerCase();
    const searchBases = new Set<string>([workspaceRoot]);
    if (/\.(xcodeproj|xcworkspace)$/i.test(workspaceRoot)) {
      searchBases.add(path.resolve(workspaceRoot, '..'));
    }

    for (const base of Array.from(searchBases)) {
      try {
        const found = await vscode.workspace.findFiles(
          new vscode.RelativePattern(base, `**/${basename}`),
          '**/{.git,node_modules,dist,build,DerivedData}/**',
          25
        );
        if (found.length > 0) {
          const suffixMatch = found.find((uri) =>
            uri.fsPath.replace(/\\/g, '/').toLowerCase().endsWith(normalizedSuffix)
          );
          return (suffixMatch ?? found[0]).fsPath;
        }
      } catch (err) {
        this.log(`File lookup fallback failed under "${base}": ${err}`);
      }
    }

    return directCandidates[0];
  }

  /** Open a file in the VS Code editor, supporting :line[:col] and #Lline[Ccol] references. */
  private async handleOpenFile(rawPath: string): Promise<void> {
    const parsed = this.parseOpenFileTarget(rawPath);
    if (!parsed) {
      this.log(`Failed to parse file open target: "${rawPath}"`);
      return;
    }

    const resolvedPath = await this.resolveOpenFilePath(parsed.filePath);
    const uri = vscode.Uri.file(resolvedPath);
    const showOptions: vscode.TextDocumentShowOptions = {};
    if (parsed.line !== undefined) {
      const line = Math.max(1, parsed.line);
      const col = Math.max(1, parsed.col ?? 1);
      const pos = new vscode.Position(line - 1, col - 1);
      showOptions.selection = new vscode.Range(pos, pos);
    }

    try {
      const doc = await vscode.workspace.openTextDocument(uri);
      await vscode.window.showTextDocument(doc, showOptions);
      this.log(`Opened file: ${resolvedPath}${parsed.line ? `:${parsed.line}` : ''}`);
    } catch {
      await vscode.commands.executeCommand('vscode.open', uri);
      this.log(`Opened file (non-text fallback): ${resolvedPath}`);
    }
  }

  /** Open a URL in the user's default external browser */
  private handleOpenUrl(url: string): void {
    // Basic validation: only allow http/https URLs
    if (!url.startsWith('http://') && !url.startsWith('https://')) {
      this.log(`Rejected non-HTTP URL: "${this.describeUrlForLog(url)}"`);
      return;
    }
    vscode.env.openExternal(vscode.Uri.parse(url)).then(
      (success) => this.log(`Opened URL: ${this.describeUrlForLog(url)} (success=${success})`),
      (err) => this.log(`Failed to open URL: ${err}`)
    );
  }

  /**
   * A URL as it may appear in the log: without its query string and fragment,
   * which can carry tokens and personal identifiers (for example the appeal
   * link of a blocked prompt names the user, the device and the policy).
   */
  private describeUrlForLog(url: string): string {
    const queryOrFragmentIndex = url.search(/[?#]/);
    return queryOrFragmentIndex >= 0 ? `${url.slice(0, queryOrFragmentIndex)} (query omitted)` : url;
  }

  /** Read text display settings from VS Code config and send to webview */
  private sendTextSettings(): void {
    const config = vscode.workspace.getConfiguration('claudeMirror');
    const fontSize = config.get<number>('chatFontSize', 14);
    const fontFamily = config.get<string>('chatFontFamily', '');
    this.log(`Sending text settings: fontSize=${fontSize}, fontFamily="${fontFamily}"`);
    this.webview.postMessage({
      type: 'textSettings',
      fontSize,
      fontFamily,
    });
  }

  /** Read typing theme setting from VS Code config and send to webview */
  private sendTypingThemeSetting(): void {
    const config = vscode.workspace.getConfiguration('claudeMirror');
    const theme = config.get<TypingTheme>('typingTheme', 'zen');
    this.log(`Sending typing theme setting: "${theme}"`);
    this.webview.postMessage({
      type: 'typingThemeSetting',
      theme,
    });
  }

  /** Read message color scheme setting from VS Code config and send to webview */
  private sendMessageColorSchemeSetting(): void {
    const config = vscode.workspace.getConfiguration('claudeMirror');
    const scheme = config.get<MessageColorScheme>('messageColorScheme', 'default');
    this.log(`Sending message color scheme setting: "${scheme}"`);
    this.webview.postMessage({
      type: 'messageColorSchemeSetting',
      scheme,
    });
  }

  /** Send THIS tab's own selected model to its webview. The value is per-tab
   *  (see WebviewBridge.getSelectedModel) so the picker always shows the model
   *  active in this session, not a global setting shared across sessions. Falls
   *  back to the configured default only if the host does not expose a per-tab
   *  selection. */
  private sendModelSetting(): void {
    const model = this.webview.getSelectedModel
      ? this.webview.getSelectedModel()
      : vscode.workspace.getConfiguration('claudeMirror').get<string>('model', '');
    this.log(`Sending model setting: "${model}"`);
    this.webview.postMessage({
      type: 'modelSetting',
      model,
    });
  }

  /**
   * Claude tabs still offer Codex models in the Smart Search menu, so they need
   * the same cache-derived list the Codex tabs use.
   */
  private sendCodexModelOptions(): void {
    this.webview.postMessage({
      type: 'codexModelOptions',
      options: readCodexModelOptions((message) => this.log(message)),
    });
  }

  /** Push Bridge Provider model options (Grok / Antigravity / OpenAI-compatible)
   *  so the Model selector can offer them alongside the Claude models. */
  private sendBridgeModelOptions(): void {
    const options = BridgeProviderService.get()?.modelOptions() ?? [];
    this.webview.postMessage({
      type: 'bridgeModelOptions',
      options,
    });
  }

  /** Push the current model-council configuration + per-engine availability to
   *  the Council settings panel (on open and after a save). */
  private sendCouncilSettings(): void {
    const cfg = vscode.workspace.getConfiguration('claudeMirror');
    const detected =
      BridgeProviderService.get()?.detectedEngines() ?? { claude: false, codex: false, grok: false, node: false };
    this.webview.postMessage({
      type: 'councilSettings',
      settings: {
        enabled: cfg.get<boolean>('bridge.council.enabled', true),
        members: cfg.get<string[]>('bridge.council.members', []),
        chair: cfg.get<string>('bridge.council.chair', ''),
        timeoutMs: cfg.get<number>('bridge.council.timeoutMs', 240000),
        providers: cfg.get<import('../types/webview-messages').CouncilOpenAiProvider[]>('bridge.openaiProviders', []),
      },
      detected,
    });
  }

  /** Push the model the CLI last resolved "Default" to (persisted in globalState)
   *  so the Model selector can show the likely model BEFORE this session's own
   *  system/init reports it (init only fires after the first message is sent). */
  private sendDefaultModelHint(): void {
    const model = this.globalState?.get<string>('claui.lastResolvedDefaultModel', '') ?? '';
    this.log(`Sending default model hint: "${model}"`);
    this.webview.postMessage({
      type: 'defaultModelHint',
      model,
    });
  }

  private sendClaudeEffortSetting(): void {
    const config = vscode.workspace.getConfiguration('claudeMirror');
    const effort = config.get<string>('effortLevel', '') as import('../types/webview-messages').ClaudeEffortLevel;
    this.log(`Sending Claude effort setting: "${effort}"`);
    this.webview.postMessage({
      type: 'claudeEffortSetting',
      effort,
    });
  }

  private sendClaudeFastModeSetting(): void {
    const config = vscode.workspace.getConfiguration('claudeMirror');
    const fastMode = config.get<boolean>('fastMode', false);
    this.log(`Sending Claude fast mode setting: ${fastMode}`);
    this.webview.postMessage({
      type: 'claudeFastModeSetting',
      fastMode,
    });
  }

  /** Read default provider setting from VS Code config and send to webview */
  private sendProviderSetting(): void {
    const config = vscode.workspace.getConfiguration('claudeMirror');
    const provider = config.get<ProviderId>('provider', 'claude');
    this.log(`Sending provider setting: "${provider}"`);
    this.webview.postMessage({
      type: 'providerSetting',
      provider,
    });
  }

  /** Send per-provider feature support flags so the webview can hide unsupported UI */
  private sendProviderCapabilities(): void {
    this.webview.postMessage({
      type: 'providerCapabilities',
      capabilities: CLAUDE_PROVIDER_CAPABILITIES,
    });
  }

  /** Read permission mode setting from VS Code config and send to webview */
  private sendPermissionModeSetting(): void {
    const config = vscode.workspace.getConfiguration('claudeMirror');
    const mode = config.get<string>('permissionMode', 'full-access');
    this.log(`Sending permission mode setting: "${mode}"`);
    this.webview.postMessage({
      type: 'permissionModeSetting',
      mode: mode as 'full-access' | 'supervised',
    });
  }

  /** Read git push settings from VS Code config and send to webview */
  private sendGitPushSettings(): void {
    const config = vscode.workspace.getConfiguration('claudeMirror');
    const enabled = config.get<boolean>('gitPush.enabled', true);
    const scriptPath = config.get<string>('gitPush.scriptPath', 'scripts/git-push.ps1');
    const commitMessageTemplate = config.get<string>('gitPush.commitMessageTemplate', '{sessionName}');
    this.log(`Sending git push settings: enabled=${enabled}, script="${scriptPath}"`);
    this.webview.postMessage({
      type: 'gitPushSettings',
      enabled,
      scriptPath,
      commitMessageTemplate,
    });
  }

  /** Read the custom snippet text from VS Code config and send to webview */
  private sendCustomSnippetSettings(): void {
    const config = vscode.workspace.getConfiguration('claudeMirror');
    const text = config.get<string>('customSnippet.text', '');
    this.log(`Sending custom snippet settings: length=${text.length}`);
    this.webview.postMessage({
      type: 'customSnippetSettings',
      text,
    });
  }

  /** Read ultrathink mode from workspaceState and send to webview */
  private sendUltrathinkModeSetting(): void {
    // Backward compat: migrate old boolean key to new mode string
    const oldLocked = this.workspaceState?.get<boolean>('claui.ultrathinkLocked');
    if (oldLocked !== undefined) {
      const migrated = oldLocked ? 'locked' : 'off';
      void this.workspaceState?.update('claui.ultrathinkMode', migrated);
      void this.workspaceState?.update('claui.ultrathinkLocked', undefined);
      this.log(`Migrated ultrathink locked=${oldLocked} -> mode=${migrated}`);
    }
    const raw = this.workspaceState?.get<string>('claui.ultrathinkMode', 'off') ?? 'off';
    const mode = (raw === 'single' || raw === 'locked') ? raw : 'off' as const;
    this.log(`Sending ultrathink mode setting: mode=${mode}`);
    this.webview.postMessage({ type: 'ultrathinkModeSetting', mode });
  }

  // Goal state is tab-scoped: each webview Zustand store holds its own goalActive/goalObjective.
  // No cross-tab persistence via workspaceState.

  /** Read session vitals setting from VS Code config and send to webview */
  private sendVitalsSetting(): void {
    const config = vscode.workspace.getConfiguration('claudeMirror');
    const enabled = config.get<boolean>('sessionVitals', false);
    this.log(`Sending vitals setting: enabled=${enabled}`);
    this.webview.postMessage({
      type: 'vitalsSetting',
      enabled,
    });
  }

  /** Read tab-layout setting from VS Code config and send to webview */
  private sendTabLayoutSetting(): void {
    const layout = vscode.workspace
      .getConfiguration('claudeMirror.tabs')
      .get<'horizontal' | 'vertical'>('layout', 'horizontal');
    this.log(`Sending tab layout setting: layout="${layout}"`);
    this.webview.postMessage({ type: 'tabLayoutSetting', layout });
  }

  /** Read summary mode setting from VS Code config and send to webview */
  private sendSummaryModeSetting(): void {
    const config = vscode.workspace.getConfiguration('claudeMirror');
    const enabled = config.get<boolean>('summaryMode', false);
    this.log(`Sending summaryMode setting: enabled=${enabled}`);
    this.webview.postMessage({ type: 'summaryModeSetting', enabled });
  }

  /** Read Visual Progress Mode setting from VS Code config and send to webview */
  private sendVpmSetting(): void {
    const config = vscode.workspace.getConfiguration('claudeMirror');
    const enabled = config.get<boolean>('visualProgressMode', false);
    this.log(`Sending VPM setting: enabled=${enabled}`);
    this.webview.postMessage({ type: 'vpmSetting', enabled });
  }

  /** Read detailed diff view setting from VS Code config and send to webview */
  private sendDetailedDiffViewSetting(): void {
    const config = vscode.workspace.getConfiguration('claudeMirror');
    const enabled = config.get<boolean>('detailedDiffView', false);
    this.log(`Sending detailedDiffView setting: enabled=${enabled}`);
    this.webview.postMessage({
      type: 'detailedDiffViewSetting',
      enabled,
    });
  }

  /** Read activity summary setting from VS Code config and send to webview */
  private sendActivitySummarySetting(): void {
    const config = vscode.workspace.getConfiguration('claudeMirror');
    const enabled = config.get<boolean>('activitySummary', true);
    this.log(`Sending activity summary setting: enabled=${enabled}`);
    this.webview.postMessage({
      type: 'activitySummarySetting',
      enabled,
    });
  }

  /** Read adventure widget setting from VS Code config and send to webview */
  private sendAdventureWidgetSetting(): void {
    const config = vscode.workspace.getConfiguration('claudeMirror');
    const enabled = config.get<boolean>('adventureWidget', false);
    this.log(`Sending adventure widget setting: enabled=${enabled}`);
    this.webview.postMessage({
      type: 'adventureWidgetSetting',
      enabled,
    });
  }

  /** Read weather widget setting from VS Code config and send to webview */
  private sendWeatherWidgetSetting(): void {
    const config = vscode.workspace.getConfiguration('claudeMirror');
    const enabled = config.get<boolean>('weatherWidget', false);
    this.log(`Sending weather widget setting: enabled=${enabled}`);
    this.webview.postMessage({
      type: 'weatherWidgetSetting',
      enabled,
    });
  }

  /** Read usage widget setting from VS Code config and send to webview */
  private sendUsageWidgetSetting(): void {
    const config = vscode.workspace.getConfiguration('claudeMirror');
    const enabled = config.get<boolean>('usageWidget', false);
    this.log(`Sending usage widget setting: enabled=${enabled}`);
    this.webview.postMessage({ type: 'usageWidgetSetting', enabled });
  }

  /** Read review-loop autoStart setting from VS Code config and send to webview */
  private sendReviewLoopAutoStartSetting(): void {
    const enabled = vscode.workspace.getConfiguration('claudeMirror.reviewLoop').get<boolean>('autoStart', false);
    this.webview.postMessage({ type: 'reviewLoopAutoStartSetting', enabled });
  }

  /** Read auto-continue-on-limit setting from VS Code config and send to webview */
  private sendAutoContinueOnLimitSetting(): void {
    this.webview.postMessage({
      type: 'autoContinueOnLimitSetting',
      enabled: this.isAutoContinueOnLimitEnabled(),
    });
  }

  /** Clamp a max-rounds value to the supported 1-20 integer range. */
  private clampReviewLoopRounds(value: number): number {
    const raw = Number(value);
    if (!Number.isFinite(raw)) {
      return 5;
    }
    return Math.max(1, Math.min(20, Math.round(raw)));
  }

  /** Read review-loop maxRounds setting from VS Code config and send to webview */
  private sendReviewLoopMaxRoundsSetting(): void {
    const raw = vscode.workspace.getConfiguration('claudeMirror.reviewLoop').get<number>('maxRounds', 5);
    this.webview.postMessage({ type: 'reviewLoopMaxRoundsSetting', value: this.clampReviewLoopRounds(raw) });
  }

  /** Read restoreSessionsOnStartup setting from VS Code config and send to webview */
  private sendRestoreSessionsSetting(): void {
    const config = vscode.workspace.getConfiguration('claudeMirror');
    const enabled = config.get<boolean>('restoreSessionsOnStartup', true);
    this.webview.postMessage({ type: 'restoreSessionsSetting', enabled });
  }

  /** Start or stop the per-tab memory streaming interval.
   *  Called by the dashboard memory tab on mount/unmount. */
  private handleMemoryStreamRequest(enabled: boolean, intervalMs?: number): void {
    if (!enabled) {
      this.stopMemoryStream();
      return;
    }
    if (!this.memorySampler) {
      this.webview.postMessage({
        type: 'memoryStreamError',
        error: 'Memory sampler is not available in this build.',
      });
      return;
    }
    const clamped = Math.min(10000, Math.max(1000, intervalMs ?? 2500));
    this.startMemoryStream(clamped);
  }

  private startMemoryStream(intervalMs: number): void {
    this.stopMemoryStream();
    // Send one immediate sample so the chart is not blank for `intervalMs`.
    void this.runMemorySample();
    this.memoryStreamTimer = setInterval(() => { void this.runMemorySample(); }, intervalMs);
    this.log(`[Memory] streaming started (interval=${intervalMs}ms)`);
  }

  private stopMemoryStream(): void {
    if (this.memoryStreamTimer !== null) {
      clearInterval(this.memoryStreamTimer);
      this.memoryStreamTimer = null;
      this.log('[Memory] streaming stopped');
    }
  }

  private async runMemorySample(): Promise<void> {
    if (!this.memorySampler || this.memorySampleInFlight) return;
    this.memorySampleInFlight = true;
    try {
      const snap = await this.memorySampler.sample();
      this.webview.postMessage({
        type: 'memorySnapshot',
        timestamp: snap.timestamp,
        systemTotalBytes: snap.systemTotalBytes,
        systemFreeBytes: snap.systemFreeBytes,
        extensionHost: snap.extensionHost,
        vscodeProcesses: snap.vscodeProcesses,
        cliProcesses: snap.cliProcesses,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.log(`[Memory] sample failed: ${message}`);
      this.webview.postMessage({ type: 'memoryStreamError', error: message });
    } finally {
      this.memorySampleInFlight = false;
    }
  }

  /** Fetch Claude usage data from CLI and send to the webview */
  private async fetchAndSendUsage(): Promise<void> {
    const { UsageFetcher } = await import('../process/UsageFetcher');
    const cliPath = vscode.workspace.getConfiguration('claudeMirror').get<string>('cliPath', 'claude');
    const apiKey = await this.getApiKey();
    const fetcher = new UsageFetcher(cliPath, apiKey, this.webview.getClaudeConfigDir?.() ?? undefined);
    const result = await fetcher.fetch();
    this.log(`Usage fetch result: ${result.stats.length} stats, error=${result.error ?? 'none'}`);
    // Diagnostic: log raw API response once to see which period buckets Anthropic returns.
    // Remove after investigation is complete.
    if (result.rawDiagnostic) {
      this.log(`[USAGE_RAW_API] Full response:\n${result.rawDiagnostic}`);
    }
    this.webview.postMessage({
      type: 'usageData',
      stats: result.stats,
      fetchedAt: result.fetchedAt,
      error: result.error,
    });
  }

  /** Fetch usage data and create token-ratio samples */
  private async sampleTokenUsageRatio(): Promise<void> {
    if (!this.tokenRatioTracker) return;
    try {
      const { UsageFetcher } = await import('../process/UsageFetcher');
      const cliPath = vscode.workspace.getConfiguration('claudeMirror').get<string>('cliPath', 'claude');
      const apiKey = await this.getApiKey();
      const fetcher = new UsageFetcher(cliPath, apiKey, this.webview.getClaudeConfigDir?.() ?? undefined);
      const result = await fetcher.fetch();
      if (result.stats.length > 0) {
        this.tokenRatioTracker.createSamples(result.stats);
        this.sendTokenRatioData();
        this.log(`Token ratio: sampled ${result.stats.length} buckets`);
      }
    } catch (err) {
      this.log(`Token ratio sample failed: ${err}`);
    }
  }

  /** Send current token ratio data to the webview */
  private sendTokenRatioData(): void {
    if (!this.tokenRatioTracker) return;
    const history = this.tokenRatioTracker.getHistory();
    const summaries = this.tokenRatioTracker.computeSummaries();
    this.webview.postMessage({
      type: 'tokenRatioData',
      samples: history.samples,
      summaries,
      globalTurnCount: history.globalTurnCount,
      cumulativeTokens: history.cumulativeTokens,
      cumulativeWeightedTokens: history.cumulativeWeightedTokens,
    });
  }

  /** Read turn analysis settings from VS Code config and send to webview */
  private sendTurnAnalysisSettings(): void {
    const config = vscode.workspace.getConfiguration('claudeMirror');
    const enabled = config.get<boolean>('turnAnalysis.enabled', true);
    const analysisModel = config.get<string>('analysisModel', 'claude-haiku-4-5-20251001');
    this.log(`Sending turn analysis settings: enabled=${enabled}, model=${analysisModel}`);
    this.webview.postMessage({
      type: 'turnAnalysisSettings',
      enabled,
      analysisModel,
    });
  }

  /** Read prompt enhancer settings from VS Code config and send to webview */
  private sendPromptEnhancerSettings(): void {
    const config = vscode.workspace.getConfiguration('claudeMirror');
    const autoEnhance = config.get<boolean>('promptEnhancer.autoEnhance', false);
    const enhancerModel = config.get<string>('promptEnhancer.model', 'claude-sonnet-4-6');
    this.log(`Sending prompt enhancer settings: auto=${autoEnhance}, model=${enhancerModel}`);
    this.webview.postMessage({
      type: 'promptEnhancerSettings',
      autoEnhance,
      enhancerModel,
    });
  }

  /** Read prompt translator settings from VS Code config and send to webview.
   *  Always respects babelFish.enabled as the master switch — if BabelFish is off,
   *  prompt translation is forced off regardless of the individual promptTranslator config. */
  private sendPromptTranslatorSettings(): void {
    const config = vscode.workspace.getConfiguration('claudeMirror');
    const babelFishEnabled = config.get<boolean>('babelFish.enabled', false);
    // BabelFish is the master switch: promptTranslator is only active when BabelFish is on
    const translateEnabled = babelFishEnabled && config.get<boolean>('promptTranslator.enabled', false);
    const autoTranslate = babelFishEnabled && config.get<boolean>('promptTranslator.autoTranslate', false);
    this.log(`Sending prompt translator settings: enabled=${translateEnabled}, auto=${autoTranslate} (babelFish=${babelFishEnabled})`);
    this.webview.postMessage({
      type: 'promptTranslatorSettings',
      translateEnabled,
      autoTranslate,
    });
  }

  /** Read Babel Fish settings from VS Code config and send to webview.
   *  Also syncs promptTranslator state to ensure consistency. */
  private sendBabelFishSettings(): void {
    const config = vscode.workspace.getConfiguration('claudeMirror');
    const enabled = config.get<boolean>('babelFish.enabled', false);
    const language = config.get<string>('translationLanguage', 'Hebrew');
    this.babelFishEnabled = enabled;
    this.log(`[BabelFish] Sending settings: enabled=${enabled}, language=${language}`);
    this.webview.postMessage({
      type: 'babelFishSettings',
      enabled,
      language,
    });
    // When Babel Fish is off, ensure prompt translator is also off in the webview
    if (!enabled) {
      this.webview.postMessage({
        type: 'promptTranslatorSettings',
        translateEnabled: false,
        autoTranslate: false,
      });
    }
  }

  /** Read skill generation settings and send to webview */
  private sendSkillGenSettings(): void {
    const config = vscode.workspace.getConfiguration('claudeMirror');
    const onboardingSeen = this.globalState?.get<boolean>('claui.skillGenOnboardingSeen', false) ?? false;
    this.webview.postMessage({
      type: 'skillGenSettings',
      enabled: config.get<boolean>('skillGen.enabled', false),
      threshold: config.get<number>('skillGen.threshold', 30),
      docsDirectory: config.get<string>('skillGen.docsDirectory', ''),
      autoRun: config.get<boolean>('skillGen.autoRun', false),
      onboardingSeen,
    });
  }

  /** Send current skill generation status to webview */
  private sendSkillGenStatus(): void {
    if (this.skillGenService) {
      this.webview.postMessage(this.skillGenService.getStatus());
    }
  }

  /** Send current GitHub sync status to webview */
  private sendGitHubSyncStatus(): void {
    const syncService = this.achievementService.getSyncService();
    if (!syncService) {
      this.webview.postMessage({
        type: 'githubSyncStatus',
        connected: false,
        username: '',
        gistId: '',
        gistUrl: '',
        lastSyncedAt: '',
        syncEnabled: false,
      });
      return;
    }
    const status = syncService.getStatus();
    this.webview.postMessage({ type: 'githubSyncStatus', ...status });
  }

  /** Send community friends data to webview */
  private sendCommunityData(): void {
    const syncService = this.achievementService.getSyncService();
    if (!syncService) {
      this.webview.postMessage({ type: 'communityData', friends: [] });
      return;
    }
    void syncService.getCommunityFriends().then((friends) => {
      this.webview.postMessage({
        type: 'communityData',
        friends: friends.map((f) => ({
          username: f.username,
          displayName: f.displayName,
          avatarUrl: f.avatarUrl,
          totalXp: f.totalXp,
          level: f.level,
          unlockedIds: f.unlockedIds,
          stats: f.stats,
          lastUpdated: f.lastUpdated,
        })),
      });
    });
  }

  /** Read translation language setting from VS Code config and send to webview */
  private sendTranslationLanguageSetting(): void {
    const config = vscode.workspace.getConfiguration('claudeMirror');
    const language = config.get<string>('translationLanguage', 'Hebrew');
    this.log(`Sending translation language setting: language=${language}`);
    this.webview.postMessage({
      type: 'translationLanguageSetting',
      language,
    });
  }

  /** Execute the git push script with DLP pre-scan */
  private async handleGitPush(): Promise<void> {
    const config = vscode.workspace.getConfiguration('claudeMirror');
    const enabled = config.get<boolean>('gitPush.enabled', true);

    if (!enabled) {
      this.webview.postMessage({
        type: 'gitPushResult',
        success: false,
        output: 'Git push is not configured. Please set it up first.',
      });
      return;
    }

    const scriptPath = config.get<string>('gitPush.scriptPath', 'scripts/git-push.ps1');
    const template = config.get<string>('gitPush.commitMessageTemplate', '{sessionName}');

    const sessionName = this.getSessionName?.() || 'Claude session';
    const commitMessage = template.replace('{sessionName}', sessionName);

    const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!workspaceRoot) {
      this.webview.postMessage({
        type: 'gitPushResult',
        success: false,
        output: 'No workspace folder open.',
      });
      return;
    }

    // DLP: scan tracked changes + untracked sensitive files before pushing
    if (this.secretProtectionService?.isEnabled() && this.secretProtectionService.getSettings().scanGitPublication) {
      const broker = this.secretProtectionService.getBroker();
      if (broker) {
        try {
          const cp = require('child_process');
          const execGit = (cmd: string): Promise<string> => new Promise((resolve, reject) => {
            cp.exec(cmd, { cwd: workspaceRoot, maxBuffer: 1024 * 1024 }, (err: Error | null, stdout: string) => {
              if (err) reject(err); else resolve(stdout);
            });
          });

          const [diff, statusOutput] = await Promise.all([
            execGit('git diff HEAD'),
            execGit('git status --porcelain -uall'),
          ]);

          // Build synthetic diff for untracked files (lines starting with "??")
          // Includes file content as added lines so content scanners can detect secrets
          const untrackedLines = statusOutput.split('\n').filter(l => l.startsWith('?? '));
          let untrackedDiff = '';
          const fsModule = require('fs') as typeof import('fs');
          const pathModule = require('path') as typeof import('path');
          for (const line of untrackedLines) {
            const filePath = line.slice(3).trim().replace(/^"(.*)"$/, '$1');
            untrackedDiff += `diff --git a/${filePath} b/${filePath}\nnew file mode 100644\n--- /dev/null\n+++ b/${filePath}\n`;
            try {
              const absPath = pathModule.join(workspaceRoot, filePath);
              const stat = fsModule.statSync(absPath);
              if (stat.isFile() && stat.size < 256 * 1024) {
                const fileContent = fsModule.readFileSync(absPath, 'utf8');
                const contentLines = fileContent.split('\n').slice(0, 200);
                untrackedDiff += `@@ -0,0 +1,${contentLines.length} @@\n` + contentLines.map((l: string) => '+' + l).join('\n') + '\n';
              }
            } catch {
              // Can't read file content -- path-only detection still works
            }
          }

          const fullDiff = diff + (untrackedDiff ? '\n' + untrackedDiff : '');
          if (fullDiff.trim()) {
            const decision = await broker.scanGitPublication(fullDiff, commitMessage);
            if (decision.action === 'block' || decision.action === 'require_approval') {
              this.log(`[SecretProtection] Git push blocked: ${decision.reason}`);
              this.webview.postMessage({
                type: 'gitPushResult',
                success: false,
                output: `Secret protection blocked this push: ${decision.reason}`,
              });
              return;
            }
          }
        } catch (dlpErr) {
          this.log(`[SecretProtection] Git diff scan error (fail-closed): ${dlpErr}`);
          this.webview.postMessage({
            type: 'gitPushResult',
            success: false,
            output: 'Secret protection scan failed (fail-closed). Please try again.',
          });
          return;
        }
      }
    }

    const fullScriptPath = path.resolve(workspaceRoot, scriptPath);
    this.log(`Git push: running "${fullScriptPath}" with message "${commitMessage}"`);

    const cp = require('child_process');
    cp.execFile(
      'powershell',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', fullScriptPath, '-Message', commitMessage],
      { cwd: workspaceRoot, timeout: 120000 },
      (error: Error | null, stdout: string, stderr: string) => {
        // The push script writes real failures to stderr, but its step markers
        // and git's own output go to stdout. Surface BOTH so the user sees the
        // actual reason (e.g. "git push failed: ...") instead of a bare
        // "Command failed: powershell ...". A too-short timeout previously
        // killed slow pushes mid-authentication, so it is bumped to 120s.
        const combined = [stdout, stderr]
          .map((s) => (s || '').trim())
          .filter(Boolean)
          .join('\n\n');
        if (error) {
          this.log(`Git push failed: ${error.message}\n${combined}`);
          this.webview.postMessage({
            type: 'gitPushResult',
            success: false,
            output: combined || error.message,
          });
        } else {
          this.log('Git push succeeded');
          this.webview.postMessage({
            type: 'gitPushResult',
            success: true,
            output: stdout,
          });
        }
      }
    );
  }

  /** Watch for settings changes and forward to webview */
  private watchConfigChanges(): void {
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('claudeMirror.chatFontSize') ||
          e.affectsConfiguration('claudeMirror.chatFontFamily')) {
        this.sendTextSettings();
      }
      // NOTE: claudeMirror.model changes are intentionally NOT forwarded here.
      // The model is per-session (each tab tracks its own selection), so a change
      // in one session must not clobber other open sessions' pickers. The global
      // setting only seeds the default for NEW tabs; the originating tab confirms
      // its own choice directly in the setModel handler.
      if (e.affectsConfiguration('claudeMirror.effortLevel')) {
        this.sendClaudeEffortSetting();
      }
      if (e.affectsConfiguration('claudeMirror.fastMode')) {
        this.sendClaudeFastModeSetting();
      }
      if (e.affectsConfiguration('claudeMirror.provider')) {
        this.log('Configuration changed: claudeMirror.provider');
        this.sendProviderSetting();
      }
      if (e.affectsConfiguration('claudeMirror.typingTheme')) {
        this.sendTypingThemeSetting();
      }
      if (e.affectsConfiguration('claudeMirror.messageColorScheme')) {
        this.sendMessageColorSchemeSetting();
      }
      if (e.affectsConfiguration('claudeMirror.permissionMode')) {
        this.sendPermissionModeSetting();
      }
      if (e.affectsConfiguration('claudeMirror.bridge')) {
        // Refresh the model picker live when bridge providers/models change,
        // so users don't need a window reload to see new bridge entries.
        this.sendBridgeModelOptions();
      }
      if (e.affectsConfiguration('claudeMirror.gitPush')) {
        this.sendGitPushSettings();
      }
      if (e.affectsConfiguration('claudeMirror.customSnippet')) {
        this.sendCustomSnippetSettings();
      }
      if (e.affectsConfiguration('claudeMirror.sessionVitals')) {
        this.sendVitalsSetting();
      }
      if (e.affectsConfiguration('claudeMirror.tabs.layout')) {
        this.sendTabLayoutSetting();
      }
      if (e.affectsConfiguration('claudeMirror.summaryMode')) {
        this.sendSummaryModeSetting();
      }
      if (e.affectsConfiguration('claudeMirror.visualProgressMode')) {
        this.sendVpmSetting();
      }
      if (e.affectsConfiguration('claudeMirror.detailedDiffView')) {
        this.sendDetailedDiffViewSetting();
      }
      if (e.affectsConfiguration('claudeMirror.adventureWidget')) {
        this.sendAdventureWidgetSetting();
      }
      if (e.affectsConfiguration('claudeMirror.weatherWidget')) {
        this.sendWeatherWidgetSetting();
      }
      if (e.affectsConfiguration('claudeMirror.activitySummary')) {
        this.sendActivitySummarySetting();
      }
      if (e.affectsConfiguration('claudeMirror.usageWidget')) {
        this.sendUsageWidgetSetting();
      }
      if (e.affectsConfiguration('claudeMirror.reviewLoop.autoStart')) {
        this.sendReviewLoopAutoStartSetting();
      }
      if (e.affectsConfiguration('claudeMirror.reviewLoop.maxRounds')) {
        this.sendReviewLoopMaxRoundsSetting();
      }
      if (e.affectsConfiguration('claudeMirror.restoreSessionsOnStartup')) {
        this.sendRestoreSessionsSetting();
      }
      if (e.affectsConfiguration('claudeMirror.translationLanguage')) {
        this.sendTranslationLanguageSetting();
      }
      if (e.affectsConfiguration('claudeMirror.turnAnalysis.enabled') ||
          e.affectsConfiguration('claudeMirror.analysisModel')) {
        this.sendTurnAnalysisSettings();
      }
      if (e.affectsConfiguration('claudeMirror.promptEnhancer')) {
        this.sendPromptEnhancerSettings();
      }
      if (e.affectsConfiguration('claudeMirror.promptTranslator')) {
        this.sendPromptTranslatorSettings();
      }
      if (e.affectsConfiguration('claudeMirror.babelFish')) {
        const bfCfg = vscode.workspace.getConfiguration('claudeMirror');
        const bfEnabled = bfCfg.get<boolean>('babelFish.enabled', false);
        this.babelFishEnabled = bfEnabled;
        // When Babel Fish is disabled via VS Code Settings, also disable promptTranslator
        // settings — chain sequentially to avoid concurrent write race in settings.json
        if (!bfEnabled) {
          bfCfg.update('promptTranslator.enabled', false, true)
            .then(() => bfCfg.update('promptTranslator.autoTranslate', false, true))
            .then(undefined, (err: unknown) => this.log(`[BabelFish] Error syncing promptTranslator config: ${err}`));
        }
        const bfLang = bfCfg.get<string>('translationLanguage', 'Hebrew');
        this.webview.postMessage({ type: 'babelFishSettings', enabled: bfEnabled, language: bfLang });
        // Send synced prompt translator state
        this.webview.postMessage({
          type: 'promptTranslatorSettings',
          translateEnabled: bfEnabled ? bfCfg.get<boolean>('promptTranslator.enabled', false) : false,
          autoTranslate: bfEnabled ? bfCfg.get<boolean>('promptTranslator.autoTranslate', false) : false,
        });
      }
      if (e.affectsConfiguration('claudeMirror.skillGen')) {
        this.sendSkillGenSettings();
      }
      if (
        e.affectsConfiguration('claudeMirror.achievements.enabled') ||
        e.affectsConfiguration('claudeMirror.achievements.sound') ||
        e.affectsConfiguration('claudeMirror.achievements.aiInsight')
      ) {
        this.achievementService.onConfigChanged();
      }
      if (e.affectsConfiguration('claudeMirror.achievements.githubSync')) {
        this.sendGitHubSyncStatus();
      }
    });
  }

  /** Forward StreamDemux events TO the webview */
  private bindDemuxEvents(): void {
    this.demux.on(
      'init',
      (event: SystemInitEvent) => {
        this.log(`system/init received: session=${event.session_id}, model=${event.model}`);
        // Capture thinking effort from system init if available, otherwise fall
        // back to the configured effort level so the per-message badge reflects
        // the actual effort instead of a hardcoded default.
        if (event.thinking_effort) {
          this.currentThinkingEffort = event.thinking_effort;
          this.sessionThinkingEffort = event.thinking_effort;
          this.log(`system/init thinking_effort=${event.thinking_effort}`);
        } else {
          const configuredEffort = vscode.workspace
            .getConfiguration('claudeMirror')
            .get<string>('effortLevel', '');
          // Reset to the configured value (or null) so a new session never inherits
          // a stale effort level from a previous session.
          this.sessionThinkingEffort = configuredEffort || null;
          this.log(`system/init no thinking_effort; configured effortLevel=${configuredEffort || '(none)'}`);
        }
        // Update webview with real session info from CLI init event
        this.webview.postMessage({
          type: 'sessionStarted',
          sessionId: event.session_id,
          model: event.model,
          provider: this.getActiveProvider(),
        });
        // Remember what the CLI resolved "Default" to (this session was spawned
        // with no --model flag, so event.model IS the default resolution). Persist
        // it globally and push it so future fresh sessions can show the likely
        // model on hover before their own init fires. Skip explicit-model sessions
        // (configuredModel set) and placeholder values.
        if (
          !this.processManager.configuredModel &&
          event.model &&
          event.model !== 'unknown' &&
          event.model !== 'connected'
        ) {
          void this.globalState?.update('claui.lastResolvedDefaultModel', event.model);
          this.webview.postMessage({ type: 'defaultModelHint', model: event.model });
        }
        const runtimeMcpServers = this.mcpRegistryService.buildRuntimeServers(event);
        this.currentRuntimeMcpServers = runtimeMcpServers;
        // Send runtime-only metadata for Context Inspector tab
        this.webview.postMessage({
          type: 'sessionMetadata',
          tools: event.tools ?? [],
          model: event.model ?? '',
          cwd: event.cwd ?? '',
          mcpServers: runtimeMcpServers,
        });
        void this.refreshMcpInventory(runtimeMcpServers);
      }
    );

    this.demux.on(
      'textDelta',
      (data: { messageId: string; blockIndex: number; text: string }) => {
        this.markApprovalCycleResumeObserved('textDelta');
        this.log(`-> webview: streamingText msgId=${data.messageId} block=${data.blockIndex} "${data.text.slice(0, 40)}"`);
        this.webview.postMessage({
          type: 'streamingText',
          text: data.text,
          messageId: data.messageId,
          blockIndex: data.blockIndex,
        });
        // VPM: keep last 200 chars of assistant text for context
        this.vpmProcessor?.updateAssistantContext(data.text);
      }
    );

    this.demux.on(
      'toolUseStart',
      (data: { messageId: string; blockIndex: number; toolName: string; toolId: string }) => {
        this.markApprovalCycleResumeObserved(`toolUseStart:${data.toolName}`);
        this.log(`-> webview: toolUseStart ${data.toolName}`);
        // Codex consultation: detect when the MCP tool is invoked
        if (data.toolName.includes('codex') && this._codexConsultStartedAt) {
          const elapsed = Date.now() - this._codexConsultStartedAt;
          this.log(`[CODEX_CONSULT] Tool invoked: ${data.toolName} (${elapsed}ms since request)`);
        }
        this.currentMessageToolNames.push(data.toolName);
        // Track plan mode: EnterPlanMode sets the flag so ExitPlanMode knows it's legitimate
        if (isEnterPlanModeTool(data.toolName)) {
          this.planModeActive = true;
          this.exitPlanModeReopenCount = 0;
          this.exitPlanModeBarActive = false;
          this.resetExitPlanModeProcessed('EnterPlanMode detected');
          this.log('Plan mode activated (EnterPlanMode detected, reopen counter reset)');
        } else {
          this.notePostExitPlanNonPlanActivity(data.toolName);
          // Bug 16 fix: auto-dismiss stale ExitPlanMode approval bar when the model
          // starts using non-plan tools (implementation has begun). Without this, the
          // bar persists indefinitely because messageStart doesn't clear it (Bug 3/13).
          // Also set exitPlanModeProcessed so any subsequent ExitPlanMode calls from
          // the model are suppressed (prevents the bar from re-appearing).
          if (this.exitPlanModeBarActive && !isApprovalToolName(data.toolName)) {
            this.log(`[EPM_AUTODISMISS] Auto-dismissing ExitPlanMode bar - non-plan tool ${data.toolName} started`);
            this.exitPlanModeBarActive = false;
            if (!this.exitPlanModeProcessed) {
              this.markExitPlanModeProcessed(`non-plan tool ${data.toolName} started while ExitPlanMode bar visible`);
            }
            // Tell webview to clear the approval bar
            this.webview.postMessage({ type: 'planApprovalDismissed' });
          }
        }
        // Track for activity summarizer enrichment and diff capture
        this.toolBlockNames.set(data.blockIndex, data.toolName);
        this.toolBlockIds.set(data.blockIndex, data.toolId);
        this.webview.postMessage({
          type: 'toolUseStart',
          messageId: data.messageId,
          blockIndex: data.blockIndex,
          toolName: data.toolName,
          toolId: data.toolId,
        });
        // Real-time tool activity indicator (instant, no API calls)
        const baseTool = data.toolName.includes('__') ? data.toolName.split('__').pop() || data.toolName : data.toolName;
        this.webview.postMessage({
          type: 'toolActivity',
          toolName: data.toolName,
          detail: `Using ${baseTool}`,
        });
        if (this.adventureInterpreter) {
          this.emitAdventureBeat(this.buildLiveToolBeat(data.toolName), 'toolUseStart');
        }
        // VPM: emit a visual progress card for this tool use
        this.vpmProcessor?.onToolUseStart(data.toolName, data.toolId, data.blockIndex);
      }
    );

    this.demux.on(
      'toolUseDelta',
      (data: { messageId: string; blockIndex: number; partialJson: string }) => {
        // Accumulate streamed JSON input so enrichment can parse real tool arguments.
        const prev = this.toolBlockContexts.get(data.blockIndex) || '';
        const combined = prev + data.partialJson;
        // Guard memory growth in unusually large tool payloads.
        this.toolBlockContexts.set(data.blockIndex, combined.length > 8000 ? combined.slice(0, 8000) : combined);
        this.webview.postMessage({
          type: 'toolUseInput',
          messageId: data.messageId,
          blockIndex: data.blockIndex,
          partialJson: data.partialJson,
        });
      }
    );

    this.demux.on(
      'blockStop',
      (data: { blockIndex: number }) => {
        const toolName = this.toolBlockNames.get(data.blockIndex);
        const rawInput = this.toolBlockContexts.get(data.blockIndex) || '';
        if (toolName) {
          this.sawToolBlockStopThisMessage = true;
          if (this.activitySummarizer) {
            const enriched = this.enrichToolNameFromRaw(toolName, rawInput);
            this.activitySummarizer.recordToolUse(enriched);
          }
          // VPM: enrich card with full accumulated input
          this.vpmProcessor?.onBlockStop(data.blockIndex, rawInput);
          this.achievementService.onToolUse(this.tabId, toolName, rawInput);
          this.collectAdventureContext(toolName, rawInput);
          // Real-time tool activity: send enriched detail now that we have full input
          this.webview.postMessage({
            type: 'toolActivity',
            toolName,
            detail: this.formatToolActivity(toolName, rawInput),
          });
          // Extract Bash command strings for dashboard
          if (toolName === 'Bash') {
            try {
              const parsed = JSON.parse(rawInput);
              if (parsed.command && typeof parsed.command === 'string') {
                this.currentBashCommands.push(parsed.command.trim());
              }
            } catch {
              // ignore malformed JSON - rawInput may be partial
            }
          }
          // Capture pre-write file content for detailed diff view
          if (toolName === 'Write' || toolName === 'NotebookEdit') {
            const toolId = this.toolBlockIds.get(data.blockIndex);
            if (toolId) {
              try {
                const parsed = JSON.parse(rawInput);
                const filePath: string = parsed.file_path || parsed.notebook_path || '';
                if (filePath) {
                  const config = vscode.workspace.getConfiguration('claudeMirror');
                  const diffEnabled = config.get<boolean>('detailedDiffView', false);
                  if (diffEnabled) {
                    // Read the file before Write executes (blockStop fires before tool execution)
                    const workspaceFolders = vscode.workspace.workspaceFolders;
                    const rootPath = workspaceFolders?.[0]?.uri?.fsPath ?? '';
                    const absolutePath = path.isAbsolute(filePath)
                      ? filePath
                      : path.join(rootPath, filePath);
                    try {
                      const raw = fs.readFileSync(absolutePath, 'utf8');
                      // Cap at 500KB to avoid posting huge messages
                      const capped = raw.length > 512000 ? raw.slice(0, 512000) : raw;
                      this.pendingWriteOldContent.set(toolId, { filePath, oldContent: capped });
                    } catch {
                      // File does not exist yet — Write is creating a new file
                      this.pendingWriteOldContent.set(toolId, { filePath, oldContent: '' });
                    }
                  }
                }
              } catch {
                // ignore malformed JSON
              }
            }
          }
          // Checkpoint: capture before-content for ALL code-write tools (unconditional)
          this.captureCheckpointForToolBlock(toolName, rawInput, 'demux');
        }
        this.toolBlockIds.delete(data.blockIndex);
        this.toolBlockNames.delete(data.blockIndex);
        this.toolBlockContexts.delete(data.blockIndex);
      }
    );

    this.demux.on(
      'messageDelta',
      (data: { stopReason: string | null }) => {
        // When stop_reason is 'tool_use', the CLI is pausing for tool execution.
        // If one of the tools is an approval tool (ExitPlanMode, AskUserQuestion),
        // the CLI is waiting for the user to respond - notify the webview.
        if (data.stopReason === 'tool_use') {
          const approvalTool = this.currentMessageToolNames.find(
            name => isApprovalToolName(name)
          );
          if (approvalTool) {
            this.log(`messageDelta: detected approval tool=${approvalTool} in tools=[${this.currentMessageToolNames.join(',')}]`);
            this.logApprovalState('messageDelta-before-notify');
            this.notifyPlanApprovalRequired(approvalTool);
          }
        }
      }
    );

    this.demux.on(
      'assistantMessage',
      (event: AssistantMessage) => {
        const blockTypes = event.message.content.map(b => b.type).join(', ');
        const assistantText = event.message.content
          .filter((block) => block.type === 'text')
          .map((block) => block.text || '')
          .join('\n');
        if (assistantText.trim()) {
          this.achievementService.onAssistantText(this.tabId, assistantText);
        }
        // Auto-Continue: some CLI builds surface the session-limit banner as assistant
        // text rather than a result error. Only scan when the user opted in and no
        // limit is already armed; parseUsageLimitError self-guards against false hits.
        if (
          assistantText.trim() &&
          !this.usageLimitActive &&
          this.getActiveProvider() === 'claude' &&
          this.isAutoContinueOnLimitEnabled()
        ) {
          this.handleUsageLimitDetected(assistantText);
        }
        // Babel Fish: auto-translate each assistant message as it arrives (intermediate + final)
        if (this.babelFishEnabled && this.messageTranslator && !this.babelFishTranslatedIds.has(event.message.id)) {
          this.babelFishTranslatedIds.add(event.message.id);
          const textForTranslation = event.message.content
            .filter((block) => block.type === 'text')
            .map((block) => (block as any).text || '')
            .join('\n\n')
            .replace(/```[\w]*\n[\s\S]*?```/g, '')
            .trim();
          if (textForTranslation) {
            const msgId = event.message.id;
            const config = vscode.workspace.getConfiguration('claudeMirror');
            const targetLang = config.get<string>('translationLanguage', 'Hebrew');
            this.webview.postMessage({ type: 'autoTranslateStarted', messageId: msgId });
            this.log(`[BabelFish] Auto-translating message ${msgId} to ${targetLang} (${textForTranslation.length} chars)`);
            this.getApiKey().then((apiKey) =>
              this.messageTranslator!.translate(textForTranslation, targetLang, apiKey)
            ).then((translatedText) => {
              this.webview.postMessage({
                type: 'translationResult',
                messageId: msgId,
                translatedText,
                success: !!translatedText,
                error: translatedText ? undefined : 'Translation failed',
              });
              this.log(`[BabelFish] Auto-translation ${translatedText ? 'succeeded' : 'failed'} for message ${msgId}`);
            }).catch((err) => {
              this.log(`[BabelFish] Auto-translation error for message ${msgId}: ${err}`);
            });
          }
        }
        this.recordToolUseFallbackFromAssistantMessage(event.message.content);
        // Track input tokens for context usage indicator (always present in AssistantMessage)
        // Total context = input_tokens + cache_creation + cache_read
        const assistUsage = event.message.usage;
        if (assistUsage) {
          const totalAssistInput = (assistUsage.input_tokens ?? 0)
            + (assistUsage.cache_creation_input_tokens ?? 0)
            + (assistUsage.cache_read_input_tokens ?? 0);
          if (totalAssistInput > 0) {
            this.lastAssistantInputTokens = totalAssistInput;
            this.turnMaxRequestPromptTokens = Math.max(this.turnMaxRequestPromptTokens, totalAssistInput);
          }
        }
        // Detect thinking effort from content blocks (presence of 'thinking' type blocks).
        // When thinking happened but no explicit per-message effort was reported, label
        // it with the session-level effort (from CLI init or user config) so the badge
        // reflects the actual selected level instead of a hardcoded default.
        const hasThinkingBlocks = event.message.content.some((b: any) => b.type === 'thinking');
        if (hasThinkingBlocks && !this.currentThinkingEffort) {
          this.currentThinkingEffort = this.sessionThinkingEffort || 'high';
        }
        const effortForMessage = this.currentThinkingEffort || this.demux.getThinkingEffort() || undefined;
        this.log(`-> webview: assistantMessage id=${event.message.id} blocks=[${blockTypes}] usage=${JSON.stringify(event.message.usage)} thinkingEffort=${effortForMessage}`);
        // Flush pre-write old content so webview can show diffs (must arrive before assistantMessage)
        if (this.pendingWriteOldContent.size > 0) {
          for (const [toolUseId, { filePath, oldContent }] of this.pendingWriteOldContent) {
            this.webview.postMessage({
              type: 'fileOldContent',
              toolUseId,
              filePath,
              oldContent,
            });
          }
          this.pendingWriteOldContent.clear();
        }
        this.webview.postMessage({
          type: 'assistantMessage',
          messageId: event.message.id,
          content: event.message.content,
          model: event.message.model,
          thinkingEffort: effortForMessage,
        });
        // Fallback for CLI variants that don't emit (or reorder) message_delta.
        // Detect approval waits directly from assistant stop_reason + tool blocks.
        if (!this.pendingApprovalTool && event.message.stop_reason === 'tool_use') {
          const approvalToolBlock = event.message.content.find(
            (block) => block.type === 'tool_use' && !!block.name && isApprovalToolName(block.name)
          );
          if (approvalToolBlock?.name) {
            this.log(`assistantMessage fallback: detected approval tool=${approvalToolBlock.name}`);
            this.logApprovalState('assistantMessage-fallback-before-notify');
            this.notifyPlanApprovalRequired(approvalToolBlock.name);
          }
        }
        // Don't set busy=false here - intermediate assistant events arrive mid-stream.
        // Busy is cleared on 'result' event only.
      }
    );

    this.demux.on(
      'messageStart',
      (data: { messageId: string; model: string; inputTokens?: number }) => {
        this.log(`-> webview: messageStart id=${data.messageId} inputTokens=${data.inputTokens}`);
        this.inAssistantTurn = true;
        this.currentTurnModel = data.model ?? '';
        // Reset per-message thinking effort (will be set if thinking blocks arrive)
        this.currentThinkingEffort = null;
        // Track input tokens from message_start (reliable during live streaming)
        if (data.inputTokens && data.inputTokens > 0) {
          this.lastAssistantInputTokens = data.inputTokens;
          this.turnMaxRequestPromptTokens = Math.max(this.turnMaxRequestPromptTokens, data.inputTokens);
        }
        this.logApprovalState('messageStart');
        this.lastMessageId = data.messageId;
        this.currentMessageToolNames = [];
        this.pendingApprovalTool = null;
        this.approvalResponseProcessed = false;
        // After context compaction, the model may re-enter plan mode and call
        // ExitPlanMode without first calling EnterPlanMode. Reset the guard so
        // the approval bar can show again. See BUG_EXITPLANMODE_INFINITE_LOOP.md Bug 9.
        if (this.compactPending) {
          this.log('Post-compact messageStart: resetting exitPlanModeProcessed');
          this.exitPlanModeReopenCount = 0;
          this.resetExitPlanModeProcessed('post-compact messageStart');
          this.compactPending = false;
        }
        // A real assistant message means the /compact closing window is over
        // (its result was lost, e.g. the CLI crashed mid-compaction).
        if (this.manualCompactClosing) {
          this.log('messageStart inside /compact closing window: closing it');
          this.manualCompactClosing = false;
          this.manualCompactPostTokens = null;
        }
        // Same for a blocked prompt whose closing result never arrived: the
        // result of this real turn must be recorded normally.
        this.blockedPrompts.turnStarted();
        this.toolBlockNames.clear();
        this.toolBlockContexts.clear();
        this.currentAdventureArtifacts.clear();
        this.currentAdventureIndicators.clear();
        this.currentAdventureCommandTags.clear();
        this.sawToolBlockStopThisMessage = false;
        this.fallbackToolUseRecordedForMessage = false;
        this.currentBashCommands = [];
        this.webview.postMessage({
          type: 'messageStart',
          messageId: data.messageId,
          model: data.model,
          inputTokens: data.inputTokens,
        });
      }
    );

    this.demux.on(
      'messageStop',
      () => {
        this.log(`-> webview: messageStop`);
        this.webview.postMessage({ type: 'messageStop' });
      }
    );

    this.demux.on(
      'thinkingDetected',
      (data: { effort: string }) => {
        // The demux reports a generic 'high' when it sees thinking blocks without an
        // explicit level. Prefer the session-level effort (from CLI init or user
        // config) so the live badge reflects the actually selected level.
        const effort = this.sessionThinkingEffort || data.effort;
        this.log(`-> webview: thinkingDetected effort=${effort} (raw=${data.effort})`);
        this.currentThinkingEffort = effort;
        this.webview.postMessage({
          type: 'thinkingEffortUpdate',
          effort,
        });
      }
    );

    this.demux.on(
      'userMessage',
      (event: UserMessage) => {
        // Subagent (Task/Agent) child events arrive on the parent stream with
        // parent_tool_use_id set. The first such event is the prompt the parent
        // passed via tool_use.input.prompt, which is already rendered inside
        // AgentSpawnBlock. Drop it here so it does not double-render as "YOU".
        if (event.parent_tool_use_id) {
          return;
        }

        // A manual /compact replays its summary and a
        // "<local-command-stdout>Compacted</local-command-stdout>" line as
        // user-role envelopes at idle. The compact divider already reports
        // the result, so neither may render as "YOU".
        if (this.manualCompactClosing) {
          this.log('[userMessage] Suppressed /compact output envelope');
          return;
        }

        const content: ContentBlock[] = Array.isArray(event.message.content)
          ? event.message.content
          : [{ type: 'text', text: String(event.message.content) } as ContentBlock];

        // CLI-injected synthetic content (skill body, sub-agent dispatch
        // context, system reminders) arrives as a `type: "user"` envelope
        // with isMeta=true. These are NOT real user prompts -- they are
        // content surfaced as part of Claude's tool flow. Route them as
        // synthetic assistant-side content so they never render as "YOU".
        if (event.isMeta === true) {
          // Strip tool_result blocks defensively (CLI sometimes mixes them
          // in the same envelope); they have their own rendering path.
          const visible = content.filter((b) => b.type !== 'tool_result');
          if (visible.length > 0) {
            this.postSyntheticToolContent(visible, event.sourceToolUseID);
          }
          return;
        }

        // Tool results -- from a normal tool, or a finished top-level
        // Task/sub-agent -- are delivered as `type: "user"` envelopes by
        // Anthropic API convention. They must never render as "YOU" nor
        // pollute the TurnAnalyzer context. Two independent signals identify
        // them; either is sufficient:
        //   1. A structured tool_result content block (array content; normal
        //      Read/Bash/etc. tool results).
        //   2. The envelope arrived while an assistant turn is in flight
        //      (inAssistantTurn) and is NOT the echo of a message ClaUi sent
        //      from its own input box. A top-level Task result loses signal (1)
        //      when the CLI flattens it to a string, but it always arrives
        //      mid-turn, so signal (2) still catches it.
        // Genuine input never matches: optimistic input is recorded in
        // lastPostedUserMsg (matches -> handled as the echo below), and replayed
        // history on resume arrives at idle (inAssistantTurn === false; history
        // is rebuilt via the separate conversationHistory path regardless).
        const flatText = content
          .filter((b) => b.type === 'text')
          .map((b) => (b as any).text || '')
          .join('');
        const isOptimisticEcho =
          flatText.length > 0
          && this.lastPostedUserMsg !== null
          && this.lastPostedUserMsg.text === flatText;
        const hasToolResultBlock = content.some((b) => b.type === 'tool_result');
        if (hasToolResultBlock || (this.inAssistantTurn && !isOptimisticEcho)) {
          this.log(
            `[userMessage] Suppressed non-input tool-result envelope `
            + `(toolResultBlock=${hasToolResultBlock}, inAssistantTurn=${this.inAssistantTurn}, `
            + `optimisticEcho=${isOptimisticEcho})`
          );
          return;
        }

        // Capture user message text for TurnAnalyzer context
        const userText = extractTextFromContent(content).slice(0, 600);
        this.lastUserMessageText = userText;
        this.recentUserMessages = [...this.recentUserMessages.slice(-4), userText];
        // Post to webview (postUserMessage deduplicates against the optimistic send)
        this.postUserMessage(content);
      }
    );

    this.demux.on(
      'result',
      (event: ResultSuccess | ResultError) => {
        this.log(`[RESULT_HANDLER] demux result listener fired: subtype=${event.subtype}`);
        this.handleResultEvent(event, 'demux');
      }
    );
  }

  /**
   * Capture the "before" content for a code-write tool at content_block_stop.
   *
   * Called from BOTH the demux 'blockStop' listener AND directly from
   * SessionTab.wireProcessEvents on raw content_block_stop events. The demux
   * listener has been observed to silently not fire in webpack production
   * builds (same EventEmitter bug as 'result'); the direct path guarantees
   * checkpoints are created so the Revert button can render.
   *
   * Idempotent: CheckpointManager.captureBeforeContent dedupes by absolute
   * path, so a duplicate call from the other path is a no-op.
   */
  captureCheckpointForToolBlock(toolName: string, rawInput: string, source: string = 'unknown'): void {
    if (!this.checkpointManager) return;
    if (!CODE_WRITE_TOOLS.includes(toolName)) return;
    // Extract file_path using regex first - rawInput may be truncated
    // at 8000 chars (toolBlockContexts memory guard), causing JSON.parse
    // to fail for Write tools with large file content. The file_path
    // field always appears near the start of the JSON input.
    let cpFilePath = '';
    const fpMatch = rawInput.match(/"(?:file_path|notebook_path)"\s*:\s*"((?:[^"\\]|\\.)*)"/);
    if (fpMatch) {
      // Unescape JSON string escapes (backslashes in Windows paths)
      cpFilePath = fpMatch[1].replace(/\\(.)/g, '$1');
    } else {
      // Fallback: try full JSON parse (works when input is small enough)
      try {
        const parsed = JSON.parse(rawInput);
        cpFilePath = parsed.file_path || parsed.notebook_path || '';
      } catch (e) {
        this.log(`[CHECKPOINT-DEBUG] (${source}) Could not extract file_path from rawInput (${rawInput.length} chars): ${e}`);
      }
    }
    this.log(`[CHECKPOINT-DEBUG] (${source}) toolName="${toolName}" file_path="${cpFilePath}"`);
    if (cpFilePath) {
      this.checkpointManager.captureBeforeContent(cpFilePath, toolName);
    }
  }

  /**
   * Handle a CLI result event (turn completed). Called from both the demux
   * 'result' listener AND directly from SessionTab.wireProcessEvents as a
   * reliable backup path (the demux listener has been observed to silently
   * not fire in some webpack-bundled builds).
   */
  handleResultEvent(event: ResultSuccess | ResultError, source: string = 'unknown'): void {
    // Dedup guard: the same result object arrives via both the direct
    // wireProcessEvents path and the demux listener. Compared by reference:
    // turnIndex advances while a result is processed, so it cannot spot a repeat.
    if (event === this.lastHandledResultEvent) {
      this.log(`[RESULT_HANDLER] Skipping duplicate result (source=${source})`);
      return;
    }
    this.lastHandledResultEvent = event;

    // Take this turn's largest request prompt and reset it before any early
    // return, so a /compact request never leaks its size into the next turn.
    const turnMaxRequestPromptTokens = this.turnMaxRequestPromptTokens;
    this.turnMaxRequestPromptTokens = 0;

    // The result that closes a manual /compact is not a conversation turn: it
    // must not add a timeline/vitals record, checkpoint or turn analysis.
    if (this.manualCompactClosing) {
      this.manualCompactClosing = false;
      this.finishManualCompact(event, source);
      return;
    }

    // Neither is the result that closes a prompt a UserPromptSubmit hook
    // refused: nothing reached the model. The result repeats the block notice,
    // so it is also the fallback when the notice event itself was missed. A
    // prompt refused in the middle of a running turn has no result of its own:
    // that turn's result (num_turns above 0) is handled normally below.
    const blockedPromptResult = this.blockedPrompts.handleResult(event);
    if (blockedPromptResult === 'ignore') {
      return;
    }
    if (blockedPromptResult === 'close') {
      this.finishBlockedPrompt(event, source);
      return;
    }

    this.log(`[RESULT_HANDLER] Processing result: subtype=${event.subtype} source=${source} turnIndex=${this.turnIndex}`);
    this.inAssistantTurn = false;
    try {
      // Codex consultation: log result timing if a consultation was in flight
      if (this._codexConsultStartedAt) {
        const elapsed = Date.now() - this._codexConsultStartedAt;
        const hadCodexTool = this.currentMessageToolNames.some(n => n.includes('codex'));
        this.log(`[CODEX_CONSULT] Result received: elapsed=${elapsed}ms, subtype=${event.subtype}, codexToolUsed=${hadCodexTool}, tools=[${this.currentMessageToolNames.join(',')}]`);
        this._codexConsultStartedAt = null;
        this.clearCodexConsultTimeout();
      }
      this.logApprovalState(`result:${event.subtype}`);
      // Snapshot BEFORE clearing (clearApprovalTracking resets the array)
      const toolNamesSnapshot = [...this.currentMessageToolNames];
      const adventureSnapshot = this.snapshotAdventureMetadata();
      const bashCommandsSnapshot = [...this.currentBashCommands];
      const messageIdSnapshot = this.lastMessageId;
      if (toolNamesSnapshot.length > 0 || this.pendingApprovalCycleResumeObserved) {
        this.markApprovalCycleResultObserved(`result:${event.subtype}`);
      }

      // Preserve pendingApprovalTool across the result event if an approval
      // bar is currently visible in the webview. The `result` event fires
      // when the CLI turn completes, but the user may not have responded to
      // the approval bar yet. Without this, the approval response handler
      // can't identify which tool was pending.
      const savedApprovalTool = this.pendingApprovalTool;
      this.clearApprovalTracking({
        preserveApprovalCycle: !!savedApprovalTool || this.pendingApprovalCycleId != null,
      });
      if (savedApprovalTool) {
        this.pendingApprovalTool = savedApprovalTool;
        this.log(`Preserved pendingApprovalTool=${savedApprovalTool} across result event`);
      }
      if (event.subtype === 'success') {
        this.achievementService.onResult(this.tabId, true);
        if (this.usageLimitActive) {
          this.clearUsageLimitState('successful result after usage-limit mode', {
            notifyWebview: true,
            clearQueuedPrompt: true,
          });
        }
        const success = event as ResultSuccess;
        // result.usage is CUMULATIVE across all API calls in the turn.
        // For context-window display we need the LAST API call's input
        // tokens (= actual prompt size). lastAssistantInputTokens is set
        // from the most recent message_start event and reflects that.
        // Only fall back to the cumulative value when no messageStart was seen.
        const resultTotalInput = (success.usage?.input_tokens ?? 0)
          + (success.usage?.cache_creation_input_tokens ?? 0)
          + (success.usage?.cache_read_input_tokens ?? 0);
        const contextWindowTokens = this.lastAssistantInputTokens || resultTotalInput;
        this.log(`costUpdate: result.total=${resultTotalInput} (input=${success.usage?.input_tokens} cache_create=${success.usage?.cache_creation_input_tokens} cache_read=${success.usage?.cache_read_input_tokens}) lastAssistant=${this.lastAssistantInputTokens} contextWindow=${contextWindowTokens}`);
        this.webview.postMessage({
          type: 'costUpdate',
          costUsd: success.cost_usd ?? 0,
          totalCostUsd: success.total_cost_usd ?? 0,
          inputTokens: contextWindowTokens,
          outputTokens: success.usage?.output_tokens ?? 0,
        });
        // Auto-refresh subscription usage data after each turn (throttled to once per 60s)
        const now = Date.now();
        if (now - this.lastUsageAutoFetchMs > 60_000) {
          this.lastUsageAutoFetchMs = now;
          void this.fetchAndSendUsage();
        }
        // Session Vitals: emit turn completion record
        const successTurn = {
          turnIndex: this.turnIndex++,
          toolNames: toolNamesSnapshot,
          toolCount: toolNamesSnapshot.length,
          durationMs: (success as any).duration_ms ?? 0,
          costUsd: success.cost_usd ?? 0,
          totalCostUsd: success.total_cost_usd ?? 0,
          isError: false,
          category: categorizeTurn(toolNamesSnapshot, false),
          timestamp: Date.now(),
          messageId: messageIdSnapshot,
          adventureArtifacts: adventureSnapshot.artifacts,
          adventureIndicators: adventureSnapshot.indicators,
          adventureCommandTags: adventureSnapshot.commandTags,
          inputTokens: (success as any).usage?.input_tokens ?? 0,
          outputTokens: (success as any).usage?.output_tokens ?? 0,
          cacheCreationTokens: (success as any).usage?.cache_creation_input_tokens ?? 0,
          cacheReadTokens: (success as any).usage?.cache_read_input_tokens ?? 0,
          bashCommands: bashCommandsSnapshot,
        };
        this.log(`Emitting turnComplete: turn=${successTurn.turnIndex} category=${successTurn.category} tools=[${successTurn.toolNames.join(',')}]`);
        this.webview.postMessage({ type: 'turnComplete', turn: successTurn });
        this.turnRecords.push(successTurn as TurnRecord);
        // Checkpoint: finalize turn and broadcast state to webview
        this.log(`[CHECKPOINT-DEBUG] handleResultEvent: hasManager=${!!this.checkpointManager} turnIndex=${successTurn.turnIndex} messageId=${messageIdSnapshot}`);
        if (this.checkpointManager) {
          this.checkpointManager.finalizeTurn(successTurn.turnIndex, messageIdSnapshot);
          const cpState = this.checkpointManager.getState();
          this.log(`[CHECKPOINT-DEBUG] After finalizeTurn: ${cpState.checkpoints.length} checkpoints, revertedToIndex=${cpState.revertedToIndex}`);
          this.postCheckpointState();
        }
        // Token-Usage Ratio Tracker: record turn and sample if due
        if (this.tokenRatioTracker) {
          const shouldSample = this.tokenRatioTracker.recordTurn({
            inputTokens: successTurn.inputTokens ?? 0,
            outputTokens: successTurn.outputTokens ?? 0,
            cacheCreationTokens: successTurn.cacheCreationTokens ?? 0,
            cacheReadTokens: successTurn.cacheReadTokens ?? 0,
            model: this.currentTurnModel,
          });
          if (shouldSample) {
            void this.sampleTokenUsageRatio();
          }
        }
        // Developer Usage Reporter: accumulate per-model/per-type counts for the
        // admin usage dashboard (full model id, not normalized).
        this.developerUsageReporter?.recordTurn({
          inputTokens: successTurn.inputTokens ?? 0,
          outputTokens: successTurn.outputTokens ?? 0,
          cacheCreationTokens: successTurn.cacheCreationTokens ?? 0,
          cacheReadTokens: successTurn.cacheReadTokens ?? 0,
          model: this.currentTurnModel,
          // Falls back to the last known request size when no message_start was seen.
          maxRequestPromptTokens: turnMaxRequestPromptTokens || this.lastAssistantInputTokens,
        });
        // TurnAnalyzer: fire-and-forget semantic analysis
        if (this.turnAnalyzer) {
          void this.turnAnalyzer.analyze({
            messageId: messageIdSnapshot,
            userMessage: this.lastUserMessageText,
            toolNames: toolNamesSnapshot,
            bashCommands: bashCommandsSnapshot,
            isError: false,
            recentUserMessages: this.recentUserMessages.slice(-3),
          });
        }
        // Adventure Widget: generate and send beat
        if (this.adventureInterpreter) {
          const beat = this.adventureInterpreter.interpret(successTurn as TurnRecord);
          this.emitAdventureBeat(beat, 'resultSuccess');
        }
        // Babel Fish: clear dedup set at end of turn
        this.babelFishTranslatedIds.clear();
      } else {
        this.achievementService.onResult(this.tabId, false);
        const error = event as ResultError;
        this.handleUsageLimitDetected(error.error);
        this.webview.postMessage({
          type: 'error',
          message: error.error,
        });
        // Session Vitals: emit error turn record
        const errorTurn = {
          turnIndex: this.turnIndex++,
          toolNames: toolNamesSnapshot,
          toolCount: toolNamesSnapshot.length,
          durationMs: 0,
          costUsd: 0,
          totalCostUsd: 0,
          isError: true,
          category: 'error' as const,
          timestamp: Date.now(),
          messageId: messageIdSnapshot,
          adventureArtifacts: adventureSnapshot.artifacts,
          adventureIndicators: adventureSnapshot.indicators,
          adventureCommandTags: adventureSnapshot.commandTags,
          bashCommands: bashCommandsSnapshot,
        };
        this.log(`Emitting turnComplete (error): turn=${errorTurn.turnIndex}`);
        this.webview.postMessage({ type: 'turnComplete', turn: errorTurn });
        this.turnRecords.push(errorTurn as TurnRecord);
        // Token-Usage Ratio Tracker: record turn (0 tokens for error turns)
        if (this.tokenRatioTracker) {
          const shouldSample = this.tokenRatioTracker.recordTurn({
            inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0,
            model: this.currentTurnModel,
          });
          if (shouldSample) {
            void this.sampleTokenUsageRatio();
          }
        }
        // Developer Usage Reporter: record the (zero-token) error turn for symmetry.
        this.developerUsageReporter?.recordTurn({
          inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0,
          model: this.currentTurnModel,
        });
        // TurnAnalyzer: fire-and-forget semantic analysis for error turns
        if (this.turnAnalyzer) {
          void this.turnAnalyzer.analyze({
            messageId: messageIdSnapshot,
            userMessage: this.lastUserMessageText,
            toolNames: toolNamesSnapshot,
            bashCommands: bashCommandsSnapshot,
            isError: true,
            recentUserMessages: this.recentUserMessages.slice(-3),
          });
        }
        // Adventure Widget: generate and send beat
        if (this.adventureInterpreter) {
          const beat = this.adventureInterpreter.interpret(errorTurn as TurnRecord);
          this.emitAdventureBeat(beat, 'resultError');
        }
      }
      this.currentAdventureArtifacts.clear();
      this.currentAdventureIndicators.clear();
      this.currentAdventureCommandTags.clear();
      // Clear tool activity indicator before marking idle
      this.webview.postMessage({ type: 'toolActivity', toolName: '', detail: '' });
      this.webview.postMessage({ type: 'processBusy', busy: false });
    } catch (err) {
      this.log(`[RESULT_HANDLER] ERROR in result handler: ${err instanceof Error ? err.stack || err.message : String(err)}`);
    }
  }

  /** Emit adventure beat with a unique monotonically increasing index (not tied to turnIndex). */
  private emitAdventureBeat(beat: AdventureBeatMessage['beat'], source: string): void {
    const emittedBeat: AdventureBeatMessage['beat'] = {
      ...beat,
      turnIndex: this.adventureBeatIndex++,
      timestamp: beat.timestamp || Date.now(),
    };
    this.log(
      `Emitting adventureBeat [${source}]: beatIdx=${emittedBeat.turnIndex} beat=${emittedBeat.beat} intensity=${emittedBeat.intensity}`
    );
    this.webview.postMessage({ type: 'adventureBeat', beat: emittedBeat });
  }

  /** Generate a live beat from a single tool-use event to keep movement flowing during long turns. */
  private buildLiveToolBeat(toolName: string): AdventureBeatMessage['beat'] {
    const baseName = toolName.includes('__') ? toolName.split('__').pop() || toolName : toolName;

    let beat: AdventureBeatMessage['beat']['beat'] = 'wander';
    let roomType: AdventureBeatMessage['beat']['roomType'] = 'corridor';
    let labelShort = 'Exploring...';
    let outcome: AdventureBeatMessage['beat']['outcome'] = 'neutral';
    let intensity: AdventureBeatMessage['beat']['intensity'] = 1;
    const artifacts: string[] = [];
    const indicators: string[] = [];
    const commandTags: string[] = [];

    if (baseName === 'Read') {
      beat = 'read';
      roomType = 'library';
      labelShort = 'Reading scrolls';
      outcome = 'success';
      intensity = 2;
      artifacts.push('scroll');
      indicators.push('lore-scan');
    } else if (RESEARCH_TOOLS.includes(baseName)) {
      beat = 'scout';
      roomType = 'library';
      labelShort = 'Searching the map';
      outcome = 'success';
      intensity = 2;
      artifacts.push('map-fragment');
      indicators.push('recon');
    } else if (CODE_WRITE_TOOLS.includes(baseName)) {
      beat = 'carve';
      roomType = 'forge';
      labelShort = 'Mining the wall';
      outcome = 'success';
      intensity = 2;
      artifacts.push('rune-shard');
      indicators.push('crafting');
    } else if (COMMAND_TOOLS.includes(baseName)) {
      beat = 'forge';
      roomType = 'arena';
      labelShort = 'Working the forge';
      outcome = 'success';
      intensity = 2;
      artifacts.push('gear');
      indicators.push('execution');
      commandTags.push('build');
    } else if (baseName === 'ExitPlanMode' || baseName === 'AskUserQuestion') {
      beat = 'fork';
      roomType = 'junction';
      labelShort = 'Crossroads';
      outcome = 'neutral';
      intensity = 1;
      artifacts.push('junction-key');
      indicators.push('planning');
    }

    return {
      turnIndex: -1,
      timestamp: Date.now(),
      beat,
      intensity,
      outcome,
      toolNames: [toolName],
      labelShort,
      tooltipDetail: toolName,
      roomType,
      isHaikuEnhanced: false,
      artifacts,
      indicators,
      commandTags,
    };
  }

  /** Mark ExitPlanMode as handled by the user and start stale-event suppression. */
  private markExitPlanModeProcessed(reason: string): void {
    this.planModeActive = false;
    this.exitPlanModeProcessed = true;
    this.postExitPlanNonPlanActivityObserved = false;
    this.log(`ExitPlanMode marked as processed (${reason})`);
  }

  /** Reset ExitPlanMode stale-event suppression state. */
  private resetExitPlanModeProcessed(reason: string): void {
    this.exitPlanModeProcessed = false;
    this.postExitPlanNonPlanActivityObserved = false;
    this.log(`ExitPlanMode processed flag reset (${reason})`);
  }

  /** Dump all approval-related state for diagnostics. Call at key lifecycle moments. */
  private logApprovalState(context: string): void {
    this.log(
      `[APPROVAL_STATE] ${context} | ` +
      `pendingTool=${this.pendingApprovalTool ?? 'null'} ` +
      `epmBarActive=${this.exitPlanModeBarActive} ` +
      `approvalRespProcessed=${this.approvalResponseProcessed} ` +
      `planModeActive=${this.planModeActive} ` +
      `exitPlanProcessed=${this.exitPlanModeProcessed} ` +
      `postActivity=${this.postExitPlanNonPlanActivityObserved} ` +
      `reopenCount=${this.exitPlanModeReopenCount}/${MAX_EXITPLANMODE_REOPENS} ` +
      `cycleId=${this.pendingApprovalCycleId ?? 'null'} ` +
      `resumeObs=${this.pendingApprovalCycleResumeObserved} ` +
      `resultObs=${this.pendingApprovalCycleResultObserved} ` +
      `inAssistantTurn=${this.inAssistantTurn} ` +
      `compactPending=${this.compactPending} ` +
      `tools=[${this.currentMessageToolNames.join(',')}]`
    );
  }

  /** Track concrete post-approval execution so a future ExitPlanMode is treated as a new cycle. */
  private notePostExitPlanNonPlanActivity(toolName: string): void {
    if (!this.exitPlanModeProcessed) {
      return; // Not post-approval yet; skip silently (would be extremely noisy)
    }
    if (this.postExitPlanNonPlanActivityObserved) {
      return; // Already tracked once; skip silently
    }
    if (this.pendingApprovalTool) {
      // IMPORTANT: this means the CLI auto-resumed (started a new turn with non-plan tools)
      // BEFORE the user clicked approve. The timing gap between CLI auto-approval and user
      // click means this tool won't be counted as post-approval activity.
      // If this shows up in logs frequently, it indicates a race between CLI speed and user
      // click speed — which is why Bug 10 re-open tracking may not work as expected.
      this.log(`[EPM_TRACK] notePostExitPlanNonPlanActivity(${toolName}): skipped - approval bar still visible (pendingApprovalTool=${this.pendingApprovalTool}). CLI ran tool before user clicked approve.`);
      return;
    }
    if (isApprovalToolName(toolName) || isEnterPlanModeTool(toolName)) {
      return; // Plan-related tools don't count as implementation activity
    }
    this.postExitPlanNonPlanActivityObserved = true;
    this.log(`[EPM_TRACK] ExitPlanMode cycle: post-approval non-plan activity observed via ${toolName} (exitPlanModeProcessed=${this.exitPlanModeProcessed} reopenCount=${this.exitPlanModeReopenCount})`);
  }

  /** Reset tool name tracking and pending approval state */
  private clearApprovalTracking(options?: { preserveApprovalCycle?: boolean }): void {
    this.currentMessageToolNames = [];
    this.pendingApprovalTool = null;
    if (!options?.preserveApprovalCycle) {
      this.clearApprovalCycleState();
    }
  }

  /** Clear the Codex consultation timeout timer */
  private clearCodexConsultTimeout(): void {
    if (this._codexConsultTimeoutTimer) {
      clearTimeout(this._codexConsultTimeoutTimer);
      this._codexConsultTimeoutTimer = null;
    }
  }

  /** Reset approval-cycle metadata and any delayed ExitPlanMode fallback nudge */
  private clearApprovalCycleState(): void {
    this.pendingApprovalCycleId = null;
    this.pendingApprovalCycleResumeObserved = false;
    this.pendingApprovalCycleResultObserved = false;
    this.cancelExitPlanApproveResumeFallback();
  }

  /** Cancel a scheduled ExitPlanMode approve fallback nudge (if any) */
  private cancelExitPlanApproveResumeFallback(): void {
    if (this.exitPlanApproveResumeFallbackTimer) {
      clearTimeout(this.exitPlanApproveResumeFallbackTimer);
      this.exitPlanApproveResumeFallbackTimer = null;
    }
    this.exitPlanApproveResumeFallbackCycleId = null;
  }

  /** Cancel the post-approve nudge timer (separate from approval cycle state) */
  private cancelPostApproveNudge(): void {
    if (this.postApproveNudgeTimer) {
      clearTimeout(this.postApproveNudgeTimer);
      this.postApproveNudgeTimer = null;
    }
  }

  /** Record post-approval meaningful progress (tool/text activity) */
  private markApprovalCycleResumeObserved(source: string): void {
    if (this.pendingApprovalCycleId == null || this.pendingApprovalCycleResumeObserved) {
      return;
    }
    // Ignore events that belong to the original approval-generating turn.
    // After the approval bar is shown, `pendingApprovalTool` remains set until a
    // new assistant turn starts or the user clicks a button.
    if (this.pendingApprovalTool) {
      // The CLI auto-resumed into a new turn while the approval bar is still visible
      // (user hasn't clicked yet). This is the race condition window.
      this.log(`[EPM_CYCLE] markApprovalCycleResumeObserved(${source}): skipped - approval bar still visible (pendingApprovalTool=${this.pendingApprovalTool}). CLI resumed before user click.`);
      return;
    }
    this.pendingApprovalCycleResumeObserved = true;
    this.log(`[EPM_CYCLE] Approval cycle ${this.pendingApprovalCycleId}: resume observed via ${source}`);
    if (this.exitPlanApproveResumeFallbackCycleId === this.pendingApprovalCycleId) {
      this.cancelExitPlanApproveResumeFallback();
      this.log(`[EPM_CYCLE] ExitPlanMode approve fallback cancelled - auto-resume observed (cycle ${this.pendingApprovalCycleId})`);
    }
  }

  /** Record that the Claude turn completed after the approval bar was shown */
  private markApprovalCycleResultObserved(source: string): void {
    if (this.pendingApprovalCycleId == null || this.pendingApprovalCycleResultObserved) {
      return;
    }
    this.pendingApprovalCycleResultObserved = true;
    this.log(`[EPM_CYCLE] Approval cycle ${this.pendingApprovalCycleId}: result observed via ${source} (pendingApprovalTool=${this.pendingApprovalTool ?? 'null'})`);
    // Do NOT cancel the fallback timer here. If a timer is running, its
    // callback now checks pendingApprovalCycleResultObserved and will send
    // the proceed nudge when it fires (Bug 7 fix). Cancelling here would
    // prevent the nudge from being sent when the CLI auto-resumed with
    // brief text and went idle.
  }

  /** If ExitPlanMode approve does not auto-resume, send a proceed nudge.
   *
   * Bug 15 fix: one delayed check was not enough. If it fired while the CLI
   * was still inside a non-executing turn (for example compaction), the nudge
   * was skipped permanently and the click became a no-op. This logic now
   * re-checks until either real non-plan progress is observed, CLI goes idle,
   * or a max-wait timeout forces one final nudge. */
  private scheduleExitPlanApproveResumeFallback(
    cycleId: number | null,
    startedAt = Date.now(),
    attempt = 1
  ): void {
    if (cycleId == null) {
      this.log('ExitPlanMode approve fallback skipped - no approval cycle id');
      return;
    }
    if (this.pendingApprovalCycleId !== cycleId) {
      this.log(`ExitPlanMode approve fallback skipped - stale cycle ${cycleId}, current=${this.pendingApprovalCycleId ?? 'none'}`);
      return;
    }

    this.cancelPostApproveNudge();
    const elapsedMs = Math.max(0, Date.now() - startedAt);
    const sawNonPlanProgress = this.postExitPlanNonPlanActivityObserved;

    // Primary check: is the CLI currently between messageStart and result?
    if (!this.inAssistantTurn) {
      if (sawNonPlanProgress) {
        this.log(`ExitPlanMode approve nudge skipped - CLI idle but non-plan progress already observed (cycle ${cycleId}, elapsed=${elapsedMs}ms)`);
        this.logApprovalState('approve-nudge-skip-idle-progress');
        this.clearApprovalCycleState();
        return;
      }
      // CLI is idle and there was no post-approval execution progress: nudge now.
      this.log(`ExitPlanMode approve - CLI idle (attempt=${attempt}, elapsed=${elapsedMs}ms), sending proceed nudge (cycle ${cycleId})`);
      this.logApprovalState('approve-nudge-immediate');
      try {
        const nudgeText = 'Plan mode has been exited successfully. ExitPlanMode was already approved. Do not call ExitPlanMode again. Proceed directly with writing code and making changes.';
        // Suppress nudge from appearing as a user message bubble in the webview:
        // set lastPostedUserMsg so the CLI echo dedup catches it.
        this.lastPostedUserMsg = { text: nudgeText, time: Date.now() };
        this.control.sendText(nudgeText);
        this.webview.postMessage({ type: 'processBusy', busy: true });
      } catch (err) {
        const errorText = err instanceof Error ? err.message : String(err);
        this.log(`ExitPlanMode approve nudge failed: ${errorText}`);
        this.webview.postMessage({
          type: 'error',
          message: `Plan approval follow-up failed: ${errorText}`,
        });
      } finally {
        this.clearApprovalCycleState();
      }
      return;
    }

    // CLI is currently busy. If real non-plan progress is already observed,
    // do not inject any nudge; implementation is underway.
    if (sawNonPlanProgress) {
      this.log(`ExitPlanMode approve nudge skipped - CLI busy and non-plan progress observed (cycle ${cycleId}, elapsed=${elapsedMs}ms)`);
      this.logApprovalState('approve-nudge-skip-busy-progress');
      this.clearApprovalCycleState();
      return;
    }

    // No post-approval execution progress yet. Retry while waiting for idle,
    // and force one last nudge if we exceed the max wait.
    if (elapsedMs >= EXIT_PLANMODE_APPROVE_MAX_WAIT_MS) {
      this.log(
        `ExitPlanMode approve nudge timeout - forcing proceed nudge after ${elapsedMs}ms ` +
        `(cycle ${cycleId}, attempt=${attempt}, inAssistantTurn=${this.inAssistantTurn})`
      );
      this.logApprovalState('approve-nudge-timeout-force');
      try {
        const nudgeText = 'Plan mode has been exited successfully. ExitPlanMode was already approved. Do not call ExitPlanMode again. Proceed directly with writing code and making changes.';
        this.lastPostedUserMsg = { text: nudgeText, time: Date.now() };
        this.control.sendText(nudgeText);
        this.webview.postMessage({ type: 'processBusy', busy: true });
      } catch (err) {
        const errorText = err instanceof Error ? err.message : String(err);
        this.log(`ExitPlanMode approve forced nudge failed: ${errorText}`);
        this.webview.postMessage({
          type: 'error',
          message: `Plan approval follow-up failed after timeout: ${errorText}`,
        });
      } finally {
        this.clearApprovalCycleState();
      }
      return;
    }

    const remainingMs = EXIT_PLANMODE_APPROVE_MAX_WAIT_MS - elapsedMs;
    const nextDelayMs = Math.min(EXIT_PLANMODE_APPROVE_RESUME_FALLBACK_DELAY_MS, remainingMs);
    this.log(
      `ExitPlanMode approve - CLI busy with no non-plan progress yet; retrying nudge check in ${nextDelayMs}ms ` +
      `(cycle ${cycleId}, attempt=${attempt}, elapsed=${elapsedMs}ms)`
    );
    this.logApprovalState('approve-nudge-retry-scheduled');
    this.postApproveNudgeTimer = setTimeout(() => {
      this.postApproveNudgeTimer = null;
      this.scheduleExitPlanApproveResumeFallback(cycleId, startedAt, attempt + 1);
    }, nextDelayMs);
  }

  /** Notify webview that user approval is required for a plan/question tool */
  private notifyPlanApprovalRequired(toolName: string): void {
    // When the control protocol is active, can_use_tool (handlePermissionRequest)
    // is the authoritative trigger. Skip the legacy stream-detection path so the
    // two never double-show or fight over suppression state.
    if (this.processManager.controlProtocolActive) {
      return;
    }
    if (this.pendingApprovalTool === toolName) {
      return;
    }
    // After the user responds to an approval, late events (e.g. assistantMessage
    // fallback) can race with clearApprovalTracking and re-trigger. Suppress them.
    if (this.approvalResponseProcessed) {
      this.log(`Suppressing stale plan approval notification for ${toolName} - already responded`);
      return;
    }
    // Suppress stale ExitPlanMode notifications when an ExitPlanMode cycle already
    // completed in this session. If we already saw concrete non-plan activity
    // after that approval (e.g., TodoWrite/Read), treat the new ExitPlanMode call
    // as a fresh cycle instead of a stale replay to avoid deadlock in plan mode.
    // Bug 11 fix: limit re-opens to MAX_EXITPLANMODE_REOPENS to prevent the model
    // from looping: work -> ExitPlanMode -> approve -> work -> ExitPlanMode...
    const norm = toolName.trim().toLowerCase();
    const isExitPlanMode = norm === 'exitplanmode' || norm.endsWith('.exitplanmode');
    if (isExitPlanMode && this.exitPlanModeProcessed) {
      if (this.postExitPlanNonPlanActivityObserved) {
        if (this.exitPlanModeReopenCount >= MAX_EXITPLANMODE_REOPENS) {
          this.log(
            `Suppressing ExitPlanMode reopen - hit max reopens (${this.exitPlanModeReopenCount}/${MAX_EXITPLANMODE_REOPENS}). ` +
            `Model is likely in an ExitPlanMode loop. Will not show approval bar again until EnterPlanMode.`
          );
          this.logApprovalState('reopen-limit-hit');
          return;
        }
        this.exitPlanModeReopenCount++;
        this.log(
          `ExitPlanMode detected after post-approval execution activity; ` +
          `treating as a new approval cycle (reopen ${this.exitPlanModeReopenCount}/${MAX_EXITPLANMODE_REOPENS})`
        );
        this.resetExitPlanModeProcessed('post-approval non-plan activity detected');
      } else {
        this.log(`Suppressing stale ExitPlanMode notification - already processed in this plan cycle`);
        this.logApprovalState('stale-suppression');
        return;
      }
    }
    // NOTE: We intentionally do NOT auto-approve ExitPlanMode by sending user
    // messages. The CLI already auto-approves ExitPlanMode (via bypassPermissions
    // or allowedTools). Sending approval-sounding text as a user message creates
    // a spurious conversation turn that causes the model to call ExitPlanMode
    // again (infinite loop). Instead, we always show the approval bar and let
    // the user interact with it. The approve action closes the bar; a delayed
    // fallback nudge fires only if no post-approval activity is observed.
    // IMPORTANT: Both button-click AND typed-text paths must set
    // exitPlanModeProcessed=true to suppress re-triggers. The button path
    // does this via planApprovalResponse; the typed-text path does this via
    // the sendMessage handler (which checks pendingApprovalTool).
    this.cancelExitPlanApproveResumeFallback();
    this.cancelPostApproveNudge();
    this.pendingApprovalCycleId = this.nextApprovalCycleId++;
    this.pendingApprovalCycleResumeObserved = false;
    this.pendingApprovalCycleResultObserved = false;
    this.log(`Plan approval required: tool=${toolName} cycle=${this.pendingApprovalCycleId}`);
    this.logApprovalState('showing-approval-bar');
    this.pendingApprovalTool = toolName;
    if (isExitPlanMode) {
      this.exitPlanModeBarActive = true;
    }
    this.webview.postMessage({
      type: 'planApprovalRequired',
      toolName,
    });
  }

  /** Run the CLI's in-place context compaction (the /compact slash command,
   *  the Tools menu item and the `claudeMirror.compact` command all land here).
   *  The command is posted as text; the CLI queues it behind a running turn. */
  requestCompact(instructions?: string): void {
    // The bridge runtime (Grok / Antigravity / OpenAI-compatible / Council) has
    // no compaction: a posted "/compact" would reach the bridge model as a prompt.
    if (isBridgeCliCommand(this.getCliPathOverride())) {
      this.log('Compact request ignored: bridge tab');
      this.webview.postMessage({ type: 'compactFailed', error: 'bridge tab' });
      this.webview.postMessage({
        type: 'error',
        message: '/compact is not supported in bridge tabs (Grok, Antigravity, OpenAI-compatible, Council).',
      });
      return;
    }
    try {
      this.control.compact(instructions);
      this.compactPending = true;
    } catch (err) {
      const errorText = err instanceof Error ? err.message : String(err);
      this.log(`Compact request failed: ${errorText}`);
      this.webview.postMessage({ type: 'compactFailed', error: errorText });
      this.webview.postMessage({ type: 'error', message: `Compact failed: ${errorText}` });
    }
  }

  /** Forward a CLI `system/compact_boundary` event to the webview so it can
   *  render a visible "context compacted" divider. Covers both a manual
   *  /compact and the CLI's automatic compaction. A manual boundary also opens
   *  the window in which the /compact output envelopes and its closing result
   *  are consumed (see manualCompactClosing). */
  handleCompactBoundary(meta?: { trigger?: string; pre_tokens?: number; post_tokens?: number }): void {
    const trigger =
      meta?.trigger === 'manual' ? 'manual' : meta?.trigger === 'auto' ? 'auto' : 'unknown';
    const preTokens = typeof meta?.pre_tokens === 'number' ? meta.pre_tokens : undefined;
    const postTokens = typeof meta?.post_tokens === 'number' ? meta.post_tokens : undefined;
    this.log(`Compact boundary: trigger=${trigger} preTokens=${preTokens ?? '?'} postTokens=${postTokens ?? '?'}`);
    if (trigger === 'manual') {
      this.manualCompactClosing = true;
      this.manualCompactPostTokens = postTokens ?? null;
    }
    this.webview.postMessage({ type: 'compactBoundary', trigger, preTokens });
  }

  /** A compaction attempt ended without compacting (CLI `system/status` with
   *  compact_result "failed"). The CLI explains why in a synthetic assistant
   *  reply, so only the pending "Compacting context..." divider is cleared. */
  handleCompactFailed(error?: string): void {
    this.log(`Compact failed: ${error ?? '(no reason given)'}`);
    this.webview.postMessage({ type: 'compactFailed', error });
  }

  /** The CLI reported that a UserPromptSubmit hook (for example an organization
   *  security policy) refused the prompt that was just submitted. Tell the
   *  webview so the prompt is shown as blocked. */
  handlePromptBlocked(promptBlock: PromptBlockDetails, notice: PromptBlockNoticeIdentity): void {
    this.blockedPrompts.handleNotice(promptBlock, notice);
  }

  /** Open the saved text of a refused prompt, with the clicked fragment selected.
   *  The path comes from the webview, so it is accepted only inside our folder.
   *  Neither the path nor the text is logged. */
  private async handleOpenBlockedPromptFile(filePath: unknown, range: BlockedPromptFileRange | undefined): Promise<void> {
    const resolvedPath = this.blockedPromptStoragePath
      ? resolveBlockedPromptFile(getBlockedPromptsRoot(this.blockedPromptStoragePath), filePath)
      : null;
    if (resolvedPath === null) {
      this.log('Rejected a blocked-prompt file outside the blocked-prompts folder');
      return;
    }
    const warnFileMissing = (): void => {
      void vscode.window.showWarningMessage('הקובץ עם הטקסט שנחסם כבר לא קיים. קבצים כאלה נמחקים אחרי 30 יום.');
    };
    if (resolvedPath === 'missing') {
      warnFileMissing();
      return;
    }
    try {
      const document = await vscode.workspace.openTextDocument(vscode.Uri.file(resolvedPath));
      const editor = await vscode.window.showTextDocument(document);
      const positions = [range?.startLine, range?.startColumn, range?.endLine, range?.endColumn];
      if (range && positions.every((position) => Number.isInteger(position) && (position as number) >= 1)) {
        const selection = new vscode.Selection(
          range.startLine - 1,
          range.startColumn - 1,
          range.endLine - 1,
          range.endColumn - 1,
        );
        editor.selection = selection;
        editor.revealRange(selection, vscode.TextEditorRevealType.InCenter);
      }
      this.log(`Opened a blocked-prompt file (selection=${range ? 'yes' : 'no'})`);
    } catch {
      this.log('Opening a blocked-prompt file failed');
      warnFileMissing();
    }
  }

  /** Close a blocked prompt: mark the tab idle without recording a
   *  conversation turn (no timeline/vitals record, checkpoint or analysis). */
  private finishBlockedPrompt(event: ResultSuccess | ResultError, source: string): void {
    this.log(`[RESULT_HANDLER] blocked prompt closed: subtype=${event.subtype} source=${source}`);
    this.inAssistantTurn = false;
    this.webview.postMessage({ type: 'toolActivity', toolName: '', detail: '' });
    this.webview.postMessage({ type: 'processBusy', busy: false });
  }

  /** Close a manual /compact: report the compacted context size and mark the
   *  tab idle without recording a conversation turn. */
  private finishManualCompact(event: ResultSuccess | ResultError, source: string): void {
    this.log(
      `[RESULT_HANDLER] /compact finished: subtype=${event.subtype} source=${source} ` +
      `postTokens=${this.manualCompactPostTokens ?? '?'}`,
    );
    this.inAssistantTurn = false;
    if (this.manualCompactPostTokens !== null) {
      // A later result without a messageStart must not fall back to the pre-compact size.
      this.lastAssistantInputTokens = this.manualCompactPostTokens;
    }
    this.manualCompactPostTokens = null;
    if (event.subtype === 'success') {
      const success = event as ResultSuccess;
      this.webview.postMessage({
        type: 'costUpdate',
        costUsd: success.cost_usd ?? 0,
        totalCostUsd: success.total_cost_usd ?? 0,
        inputTokens: this.lastAssistantInputTokens,
        outputTokens: 0,
      });
    } else {
      this.webview.postMessage({ type: 'error', message: (event as ResultError).error });
    }
    this.webview.postMessage({ type: 'processBusy', busy: false });
  }

  /** Clear this tab's conversation state and start a fresh CLI session (the
   *  /clear slash command, the Clear button, and the plan approval "clear
   *  context" option). `afterStart` runs once the new process is up. */
  private clearAndRestartSession(workspacePath?: string, afterStart?: () => void): void {
    // Save analytics for the current session BEFORE clearing records
    this.webview.saveProjectAnalyticsNow?.();
    this.clearUsageLimitState('clearSession', { notifyWebview: true, clearQueuedPrompt: true });
    this.clearScheduledPromptState(true);
    this.firstMessageSent = false;
    this.clearPendingHandoffPrompt();
    this.exitPlanModeBarActive = false;
    this.cancelExitPlanApproveResumeFallback();
    this.cancelPostApproveNudge();
    this.clearApprovalTracking();
    this.resetExitPlanModeProcessed('clearSession');
    this.exitPlanModeReopenCount = 0;
    this.manualCompactClosing = false;
    this.manualCompactPostTokens = null;
    this.discardPendingBlockedPrompts();
    this.activitySummarizer?.reset();
    this.adventureInterpreter?.reset();
    this.turnRecords = [];
    this.resetCheckpointState('clearSession');
    this.log('clearSession - stopping current process and starting fresh');
    this.achievementService.onSessionEnd(this.tabId);
    // Sync CLI override with provider dropdown before restarting
    this.syncProviderOverrideForNewSession();
    let restart: Promise<void>;
    if (this.webview.restartFresh) {
      restart = this.webview.restartFresh();
    } else {
      this.processManager.stop();
      restart = this.processManager.start({
        cwd: workspacePath,
        cliPathOverride: this.getCliPathOverride(),
        // A bridge tab starts a FRESH (non-resume) session on clear; carry
        // its bridge:* model so it stays on the same backend instead of
        // erroring "no backend selected".
        ...this.bridgeSpawnModelOption(),
      });
    }
    restart
      .then(() => {
        this.achievementService.onSessionStart(this.tabId);
        this.log('Process restarted after clear');
        this.webview.postMessage({
          type: 'sessionStarted',
          sessionId: this.processManager.currentSessionId || 'pending',
          model: this.processManager.configuredModel,
          provider: this.getActiveProvider(),
        });
        // The webview's reset() returns these display preferences to their
        // defaults, and they are otherwise only sent on 'ready'.
        this.sendTextSettings();
        this.sendTypingThemeSetting();
        this.sendMessageColorSchemeSetting();
        this.sendPermissionModeSetting();
        this.sendGitPushSettings();
        afterStart?.();
      })
      .catch((err) => {
        const errorText = err instanceof Error ? err.message : String(err);
        this.webview.postMessage({ type: 'processBusy', busy: false });
        this.webview.postMessage({
          type: 'error',
          message: `Failed to restart session: ${errorText}`,
        });
      });
  }

  /** Plan approval option 1, "Yes, clear context and bypass permissions".
   *  Mirrors the Claude Code CLI: ExitPlanMode is denied (the old conversation
   *  never starts implementing), the conversation is replaced by a fresh
   *  session, and that session's first message is the approved plan plus a
   *  pointer to the previous transcript. Returns false when no plan text is
   *  available; the caller then approves in place instead. */
  private approvePlanInFreshSession(webviewPlan?: string): boolean {
    const req = this.pendingPermissionRequest;
    const reqNorm = req?.toolName.trim().toLowerCase() ?? '';
    const reqIsExitPlanMode = reqNorm === 'exitplanmode' || reqNorm.endsWith('.exitplanmode');
    const requestPlan = reqIsExitPlanMode && typeof req?.input.plan === 'string' ? req.input.plan : '';
    const planText = (requestPlan || webviewPlan || '').trim();
    if (!planText) {
      this.log('[EPM_CLEAR] No plan text available; approving in place without clearing context');
      this.webview.postMessage({
        type: 'error',
        message: 'Could not read the plan text, so the plan was approved without clearing the context.',
      });
      return false;
    }

    // Capture the old transcript before the restart drops the session id.
    const previousSessionId = this.processManager.currentSessionId;
    const transcriptPath = previousSessionId
      ? findSessionJsonlPath(
          previousSessionId,
          this.getWorkspacePath(),
          this.webview.getClaudeConfigDir?.() ?? undefined,
        )
      : null;
    this.log(
      `[EPM_CLEAR] Approving plan (${planText.length} chars) in a fresh session; ` +
      `previousSession=${previousSessionId ?? '(none)'} transcript=${transcriptPath ?? '(not found)'}`,
    );

    if (req && reqIsExitPlanMode) {
      this.finishPermission(
        {
          behavior: 'deny',
          message: 'The user approved this plan and chose to clear the context. It will be implemented in a fresh session, so stop here without taking further action.',
        },
        true,
      );
    }

    const transcriptHint = transcriptPath
      ? '\n\nIf you need specific details from before exiting plan mode (like exact code snippets, error messages, or content you generated), ' +
        `read the full transcript at: ${transcriptPath}`
      : '';
    const seedPrompt = `Implement the following plan:\n\n${planText}${transcriptHint}`;

    this.webview.postMessage({ type: 'conversationReset' });
    this.clearAndRestartSession(undefined, () => {
      void this.dlpScanAndDispatch(seedPrompt, [], () => undefined, (message) => {
        this.log(`[EPM_CLEAR] Failed to send the plan to the fresh session: ${message}`);
        this.webview.postMessage({ type: 'processBusy', busy: false });
        this.webview.postMessage({
          type: 'error',
          message: `Failed to send the plan to the new session: ${message}`,
        });
      });
    });
    return true;
  }

  handlePermissionRequest(req: PermissionRequestPayload): void {
    this.log(`[Permission] can_use_tool received: tool=${req.toolName} requestId=${req.requestId}`);
    this.pendingPermissionRequest = req;
    this.pendingApprovalTool = req.toolName;
    this.approvalResponseProcessed = false;
    const norm = req.toolName.trim().toLowerCase();
    if (norm === 'exitplanmode' || norm.endsWith('.exitplanmode')) {
      this.exitPlanModeBarActive = true;
    }
    this.webview.postMessage({ type: 'processBusy', busy: false });
    const pendingDetail = this.serializeToolInput(req.input);
    this.webview.postMessage({ type: 'planApprovalRequired', toolName: req.toolName, planText: pendingDetail });
  }

  private resolvePermissionFromApproval(msg: { action: string; feedback?: string; selectedOptions?: string[]; questionAnswers?: { question: string; answers: string[] }[] }): boolean {
    const req = this.pendingPermissionRequest;
    if (!req) { return false; }
    const norm = req.toolName.trim().toLowerCase();
    const isExitPlanMode = norm === 'exitplanmode' || norm.endsWith('.exitplanmode');
    let result: PermissionResult;
    if (msg.action === 'reject') {
      result = { behavior: 'deny', message: 'The user rejected this plan. Revise it based on their feedback and present an updated plan before proceeding.' };
    } else if (msg.action === 'feedback') {
      const fb = (msg.feedback || '').trim();
      result = { behavior: 'deny', message: fb || 'The user requested changes. Revise the plan accordingly before proceeding.' };
    } else if (msg.action === 'questionAnswer') {
      const questionCount = this.countPendingQuestions(req.input);
      if (questionCount > 1 && (!msg.questionAnswers || msg.questionAnswers.length === 0)) {
        // Free-text reply (or a stale webview) covering several questions: a single
        // string cannot be mapped onto all of them, and silently defaulting the rest
        // fabricates answers the user never gave. Deny with the text so the model
        // reads the real reply instead.
        const freeText = (msg.selectedOptions?.join(', ') || msg.feedback || '').trim();
        result = {
          behavior: 'deny',
          message: `The user replied in free text instead of selecting options: "${freeText}". Treat this as their answer to your questions; do not assume default answers for questions it does not address.`,
        };
      } else {
        const answers = this.buildQuestionAnswers(req.input, msg.selectedOptions, msg.feedback, msg.questionAnswers);
        result = { behavior: 'allow', updatedInput: { ...req.input, answers } };
      }
    } else {
      result = { behavior: 'allow', updatedInput: req.input };
      if (msg.action === 'approveClearBypass') {
        // Reached only when no plan text was available (approvePlanInFreshSession
        // returned false): approve in place, the context is kept.
        this.compactPending = true;
      } else if (msg.action === 'approveManual') {
        vscode.workspace.getConfiguration('claudeMirror').update('permissionMode', 'supervised', true);
        this.webview.postMessage({ type: 'permissionModeSetting', mode: 'supervised' });
      }
    }
    this.finishPermission(result, isExitPlanMode);
    return true;
  }

  private resolvePermissionFromText(text: string): boolean {
    const req = this.pendingPermissionRequest;
    if (!req) { return false; }
    const trimmed = (text || '').trim();
    if (!trimmed) { return false; }
    const norm = req.toolName.trim().toLowerCase();
    const isAsk = norm === 'askuserquestion' || norm.endsWith('.askuserquestion');
    const isExitPlanMode = norm === 'exitplanmode' || norm.endsWith('.exitplanmode');
    this.postUserMessage([{ type: 'text', text: trimmed } as ContentBlock], true);
    let result: PermissionResult;
    if (isAsk) {
      if (this.countPendingQuestions(req.input) > 1) {
        // One typed reply cannot be split across several questions; deny with the
        // text so the model reads it instead of getting fabricated defaults.
        result = {
          behavior: 'deny',
          message: `The user replied in free text instead of selecting options: "${trimmed}". Treat this as their answer to your questions; do not assume default answers for questions it does not address.`,
        };
      } else {
        const answers = this.buildQuestionAnswers(req.input, [trimmed], trimmed);
        result = { behavior: 'allow', updatedInput: { ...req.input, answers } };
      }
    } else {
      result = { behavior: 'deny', message: trimmed };
    }
    this.finishPermission(result, isExitPlanMode);
    return true;
  }

  /** Number of questions in a pending AskUserQuestion tool input. */
  private countPendingQuestions(input: Record<string, unknown>): number {
    const rawQuestions = (input as { questions?: unknown }).questions;
    return Array.isArray(rawQuestions) ? rawQuestions.length : 0;
  }

  private buildQuestionAnswers(
    input: Record<string, unknown>,
    selected?: string[],
    fallback?: string,
    perQuestion?: { question: string; answers: string[] }[]
  ): Record<string, string> {
    const answers: Record<string, string> = {};
    const rawQuestions = (input as { questions?: unknown }).questions;
    const questions = Array.isArray(rawQuestions) ? rawQuestions : [];
    const chosen = (selected && selected.length > 0) ? selected.join(', ') : (fallback || '').trim();
    questions.forEach((q: unknown, idx: number) => {
      const question = q as { question?: unknown; options?: unknown };
      const qText = typeof question?.question === 'string' ? question.question : `question_${idx}`;
      // Per-question answers from the multi-question UI: match by position first
      // (the webview sends them in tool-input order), then by question text.
      const uiEntry = perQuestion
        ? (perQuestion[idx]?.question === qText ? perQuestion[idx] : perQuestion.find(a => a.question === qText))
        : undefined;
      const uiAnswer = uiEntry ? uiEntry.answers.map(a => (a || '').trim()).filter(Boolean).join(', ') : '';
      if (uiAnswer) { answers[qText] = uiAnswer; return; }
      if (idx === 0 && chosen) { answers[qText] = chosen; return; }
      const options = Array.isArray(question?.options) ? question.options : [];
      const firstOption = options[0] as { label?: unknown } | undefined;
      answers[qText] = typeof firstOption?.label === 'string' ? firstOption.label : chosen;
    });
    return answers;
  }

  private finishPermission(result: PermissionResult, isExitPlanMode: boolean): void {
    const req = this.pendingPermissionRequest;
    if (!req) { return; }
    this.pendingPermissionRequest = null;
    this.approvalResponseProcessed = true;
    if (isExitPlanMode) { this.exitPlanModeBarActive = false; }
    this.clearApprovalTracking();
    try {
      this.processManager.respondPermission(req.requestId, result);
      this.log(`[Permission] responded requestId=${req.requestId} behavior=${result.behavior}`);
    } catch (err) {
      const errorText = err instanceof Error ? err.message : String(err);
      this.log(`[Permission] respondPermission failed: ${errorText}`);
      this.webview.postMessage({ type: 'error', message: `Failed to deliver your response to Claude: ${errorText}` });
    }
    this.webview.postMessage({ type: 'processBusy', busy: true });
  }

  /** Wire activity summarizer callback to forward summaries to webview and SessionTab */
  private wireActivitySummarizer(): void {
    if (!this.activitySummarizer) {
      return;
    }
    this.activitySummarizer.onSummaryGenerated((summary) => {
      this.log(`[ActivitySummary] Generated: "${summary.shortLabel}" | "${summary.fullSummary}"`);
      // Forward to webview for busy indicator
      this.webview.postMessage({
        type: 'activitySummary',
        shortLabel: summary.shortLabel,
        fullSummary: summary.fullSummary,
      });
      // Forward per-message summary for Summary Mode
      if (this.lastMessageId) {
        this.webview.postMessage({
          type: 'messageSummary',
          messageId: this.lastMessageId,
          shortLabel: summary.shortLabel,
          fullSummary: summary.fullSummary,
        });
      }
      // Forward to SessionTab for tab title update
      this.activitySummaryCallback?.(summary);
    });
  }

  /** Fallback: extract tool uses from assistant snapshots if blockStop events are missing */
  private recordToolUseFallbackFromAssistantMessage(content: ContentBlock[]): void {
    if (this.sawToolBlockStopThisMessage || this.fallbackToolUseRecordedForMessage) {
      return;
    }

    const toolBlocks = content.filter(
      (block): block is ContentBlock => block.type === 'tool_use' && typeof block.name === 'string' && !!block.name.trim()
    );
    if (toolBlocks.length === 0) {
      return;
    }

    this.log(`[ToolUseFallback] Extracting ${toolBlocks.length} tool uses from assistantMessage (no tool blockStop seen)`);
    for (const block of toolBlocks) {
      const toolName = (block.name || '').trim();
      if (!toolName) {
        continue;
      }
      const rawInput = this.serializeToolInput(block.input);
      if (this.activitySummarizer) {
        const enriched = this.enrichToolNameFromRaw(toolName, rawInput);
        this.activitySummarizer.recordToolUse(enriched);
      }
      this.achievementService.onToolUse(this.tabId, toolName, rawInput);
      this.collectAdventureContext(toolName, rawInput);
      if (!this.currentMessageToolNames.includes(toolName)) {
        this.currentMessageToolNames.push(toolName);
      }
    }

    this.fallbackToolUseRecordedForMessage = true;
  }

  /** Snapshot semantic adventure metadata collected across tool calls in this turn. */
  private snapshotAdventureMetadata(): {
    artifacts: string[];
    indicators: string[];
    commandTags: string[];
  } {
    return {
      artifacts: Array.from(this.currentAdventureArtifacts).slice(0, 8),
      indicators: Array.from(this.currentAdventureIndicators).slice(0, 8),
      commandTags: Array.from(this.currentAdventureCommandTags).slice(0, 8),
    };
  }

  /** Extract game-facing semantic signals from tool usage so visuals can react meaningfully. */
  private collectAdventureContext(toolName: string, rawInput: string): void {
    const baseName = toolName.includes('__') ? toolName.split('__').pop() || toolName : toolName;

    if (baseName === 'Read') {
      this.currentAdventureArtifacts.add('scroll');
      this.currentAdventureIndicators.add('lore-scan');
    } else if (RESEARCH_TOOLS.includes(baseName)) {
      this.currentAdventureArtifacts.add('map-fragment');
      this.currentAdventureIndicators.add('recon');
    } else if (CODE_WRITE_TOOLS.includes(baseName)) {
      this.currentAdventureArtifacts.add('rune-shard');
      this.currentAdventureIndicators.add('crafting');
    } else if (COMMAND_TOOLS.includes(baseName)) {
      this.currentAdventureArtifacts.add('gear');
      this.currentAdventureIndicators.add('execution');
    } else if (baseName === 'ExitPlanMode' || baseName === 'AskUserQuestion' || baseName === 'EnterPlanMode') {
      this.currentAdventureArtifacts.add('junction-key');
      this.currentAdventureIndicators.add('planning');
    }

    const commands = this.extractCommandTexts(rawInput);
    for (const command of commands) {
      const tags = this.classifyCommandTags(command);
      for (const tag of tags) {
        this.currentAdventureCommandTags.add(tag);
        switch (tag) {
          case 'git':
            this.currentAdventureArtifacts.add('commit-sigil');
            this.currentAdventureIndicators.add('vcs-flow');
            break;
          case 'test':
            this.currentAdventureArtifacts.add('trial-mark');
            this.currentAdventureIndicators.add('validation');
            break;
          case 'build':
            this.currentAdventureArtifacts.add('blueprint');
            this.currentAdventureIndicators.add('assembly');
            break;
          case 'deploy':
            this.currentAdventureArtifacts.add('portal-seal');
            this.currentAdventureIndicators.add('release-window');
            break;
          case 'search':
            this.currentAdventureArtifacts.add('tracker-lens');
            this.currentAdventureIndicators.add('trace-hunt');
            break;
        }
      }
    }
  }

  private extractCommandTexts(rawInput: string): string[] {
    if (!rawInput) return [];
    const commands = new Set<string>();
    const pushCommand = (value: unknown): void => {
      if (typeof value !== 'string') return;
      const normalized = value.replace(/\s+/g, ' ').trim();
      if (!normalized) return;
      commands.add(normalized.slice(0, 180));
    };

    try {
      const parsed = JSON.parse(rawInput) as unknown;
      if (parsed && typeof parsed === 'object') {
        if (Array.isArray(parsed)) {
          for (const entry of parsed) {
            if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
              const payload = entry as Record<string, unknown>;
              pushCommand(payload.command);
            }
          }
        } else {
          const payload = parsed as Record<string, unknown>;
          pushCommand(payload.command);
          pushCommand(payload.cmd);
          if (Array.isArray(payload.commands)) {
            for (const entry of payload.commands) pushCommand(entry);
          }
          if (Array.isArray(payload.tool_uses)) {
            for (const toolUse of payload.tool_uses) {
              if (!toolUse || typeof toolUse !== 'object') continue;
              const use = toolUse as Record<string, unknown>;
              const params = use.parameters;
              if (!params || typeof params !== 'object' || Array.isArray(params)) continue;
              pushCommand((params as Record<string, unknown>).command);
            }
          }
        }
      }
    } catch {
      // Fallback regex for partial/invalid tool JSON fragments.
    }

    if (commands.size === 0) {
      const regex = /"command"\s*:\s*"([^"]{1,500})"/g;
      let match: RegExpExecArray | null;
      while ((match = regex.exec(rawInput)) !== null) {
        pushCommand(match[1]);
        if (commands.size >= 6) break;
      }
    }

    return Array.from(commands).slice(0, 6);
  }

  private classifyCommandTags(command: string): string[] {
    const normalized = command.toLowerCase();
    const tags = new Set<string>();

    if (/\bgit\b/.test(normalized)) tags.add('git');
    if (/\b(test|jest|vitest|pytest)\b/.test(normalized) || normalized.includes('go test') || normalized.includes('cargo test')) {
      tags.add('test');
    }
    if (
      /\b(build|compile|tsc)\b/.test(normalized) ||
      normalized.includes('vite build') ||
      normalized.includes('webpack') ||
      normalized.includes('cargo build') ||
      normalized.includes('go build')
    ) {
      tags.add('build');
    }
    if (/\b(deploy|release|publish|docker|kubectl|terraform)\b/.test(normalized)) tags.add('deploy');
    if (/\b(rg|grep|find|ls|dir|cat)\b/.test(normalized)) tags.add('search');

    return Array.from(tags);
  }

  /** Serialize tool input to a JSON string for enrichment and achievement classification */
  private serializeToolInput(input: unknown): string {
    if (typeof input === 'string') {
      return input;
    }
    if (input === null || input === undefined) {
      return '';
    }
    try {
      return JSON.stringify(input);
    } catch {
      return '';
    }
  }

  /**
   * Create a human-readable tool activity description for the busy indicator.
   * Returns a short label like "Reading src/app.ts" or "Running: npm test".
   */
  private formatToolActivity(toolName: string, rawJson: string): string {
    const baseName = toolName.includes('__') ? toolName.split('__').pop() || toolName : toolName;

    let key = '';
    try {
      const parsed = JSON.parse(rawJson) as Record<string, unknown>;
      key =
        (typeof parsed.file_path === 'string' && parsed.file_path) ||
        (typeof parsed.path === 'string' && parsed.path) ||
        (typeof parsed.command === 'string' && parsed.command) ||
        (typeof parsed.pattern === 'string' && parsed.pattern) ||
        (typeof parsed.query === 'string' && parsed.query) ||
        (typeof parsed.url === 'string' && parsed.url) ||
        (typeof parsed.prompt === 'string' && parsed.prompt) ||
        '';
    } catch {
      // Partial JSON - try regex fallback
      const m = rawJson.match(/"(?:file_path|path|command|pattern|query|url)"\s*:\s*"([^"]{1,200})"/);
      if (m?.[1]) key = m[1];
    }

    // Truncate long values
    if (key.length > 60) key = key.slice(0, 57) + '...';

    // Extract just the filename from paths for Read/Write/Edit
    const filename = (val: string) => {
      const parts = val.replace(/\\/g, '/').split('/');
      return parts[parts.length - 1] || val;
    };

    switch (baseName) {
      case 'Read':
        return key ? `Reading ${filename(key)}` : 'Reading file';
      case 'Write':
        return key ? `Writing ${filename(key)}` : 'Writing file';
      case 'Edit':
        return key ? `Editing ${filename(key)}` : 'Editing file';
      case 'Bash':
        return key ? `Running: ${key.length > 50 ? key.slice(0, 47) + '...' : key}` : 'Running command';
      case 'Grep':
        return key ? `Searching: ${key}` : 'Searching code';
      case 'Glob':
        return key ? `Finding files: ${key}` : 'Finding files';
      case 'Task':
        return 'Running agent';
      case 'WebFetch':
        return key ? `Fetching: ${key.length > 40 ? key.slice(0, 37) + '...' : key}` : 'Fetching URL';
      case 'WebSearch':
        return key ? `Searching web: ${key}` : 'Searching web';
      case 'TodoWrite':
        return 'Updating tasks';
      case 'NotebookEdit':
        return 'Editing notebook';
      default:
        return `Using ${baseName}`;
    }
  }

  /** Enrich a tool name using raw JSON tool input */
  private enrichToolNameFromRaw(toolName: string, rawJson: string): string {
    if (!rawJson) {
      return toolName;
    }

    const snippets: string[] = [];
    const seenLabels = new Set<string>();

    const normalizeSnippet = (value: string, maxLen = 90): string => {
      const compact = value.replace(/\s+/g, ' ').trim();
      if (compact.length <= maxLen) {
        return compact;
      }
      return `${compact.slice(0, maxLen - 3)}...`;
    };

    const addSnippet = (label: string, value: unknown): void => {
      if (snippets.length >= 4 || seenLabels.has(label) || typeof value !== 'string') {
        return;
      }
      const cleaned = normalizeSnippet(value);
      if (!cleaned) {
        return;
      }
      snippets.push(`${label}=${cleaned}`);
      seenLabels.add(label);
    };

    const extractSearchQuery = (value: unknown): string | null => {
      if (!Array.isArray(value)) {
        return null;
      }
      for (const entry of value) {
        if (entry && typeof entry === 'object') {
          const q = (entry as Record<string, unknown>).q;
          if (typeof q === 'string' && q.trim()) {
            return q.trim();
          }
        }
      }
      return null;
    };

    try {
      const parsed = JSON.parse(rawJson) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const payload = parsed as Record<string, unknown>;

        addSnippet('file', payload.file_path);
        addSnippet('path', payload.path);
        addSnippet('pattern', payload.pattern);
        addSnippet('query', payload.query);
        addSnippet('url', payload.url);
        addSnippet('command', payload.command);
        addSnippet('prompt', payload.prompt);

        const q = extractSearchQuery(payload.search_query);
        if (q) {
          addSnippet('query', q);
        }

        if (Array.isArray(payload.open)) {
          for (const entry of payload.open) {
            if (entry && typeof entry === 'object') {
              addSnippet('ref', (entry as Record<string, unknown>).ref_id);
              if (snippets.length >= 4) {
                break;
              }
            }
          }
        }

        if (Array.isArray(payload.tool_uses)) {
          for (const toolUse of payload.tool_uses) {
            if (!toolUse || typeof toolUse !== 'object') {
              continue;
            }
            const use = toolUse as Record<string, unknown>;
            addSnippet('tool', use.recipient_name);
            const parameters = use.parameters;
            if (parameters && typeof parameters === 'object' && !Array.isArray(parameters)) {
              const params = parameters as Record<string, unknown>;
              addSnippet('command', params.command);
              addSnippet('query', params.q);
              addSnippet('path', params.path);
              addSnippet('pattern', params.pattern);
            }
            if (snippets.length >= 4) {
              break;
            }
          }
        }
      }
    } catch {
      // Keep regex fallback below for partially streamed or invalid JSON fragments.
    }

    if (snippets.length === 0) {
      const patterns: Array<{ label: string; regex: RegExp }> = [
        { label: 'file', regex: /"(?:file_path|filepath)"\s*:\s*"([^"]{1,200})"/ },
        { label: 'path', regex: /"(?:path|relative_workspace_path)"\s*:\s*"([^"]{1,200})"/ },
        { label: 'pattern', regex: /"pattern"\s*:\s*"([^"]{1,200})"/ },
        { label: 'query', regex: /"(?:query|q)"\s*:\s*"([^"]{1,200})"/ },
        { label: 'url', regex: /"url"\s*:\s*"([^"]{1,200})"/ },
        { label: 'command', regex: /"command"\s*:\s*"([^"]{1,400})"/ },
      ];

      for (const entry of patterns) {
        const match = rawJson.match(entry.regex);
        if (match?.[1]) {
          addSnippet(entry.label, match[1]);
        }
        if (snippets.length >= 4) {
          break;
        }
      }
    }

    if (snippets.length === 0) {
      return toolName;
    }

    const details = snippets.join('; ');
    return `${toolName} (${details})`;
  }

  /** Fire-and-forget: spawn a Haiku process to name this session */
  private triggerSessionNaming(userText: string): void {
    this.log(`[SessionNaming] triggerSessionNaming called, text="${userText.slice(0, 50)}..."`);

    const config = vscode.workspace.getConfiguration('claudeMirror');
    const autoName = config.get<boolean>('autoNameSessions', true);
    if (!autoName) {
      this.log('[SessionNaming] SKIPPED: autoNameSessions is disabled');
      return;
    }

    if (this.firstMessageSent) {
      this.log('[SessionNaming] SKIPPED: firstMessageSent is already true');
      return;
    }

    // If the session already has a custom name (e.g. restored from store after
    // resume/fork), skip auto-naming so we don't overwrite it.
    const currentName = this.getSessionName?.();
    if (currentName && !/^(ClaUi|Session|Search|Codex) \d+$/.test(currentName)) {
      this.log(`[SessionNaming] SKIPPED: session already has a custom name "${currentName}"`);
      this.firstMessageSent = true;
      return;
    }

    if (!this.sessionNamer) {
      this.log('[SessionNaming] SKIPPED: no sessionNamer attached');
      return;
    }

    this.firstMessageSent = true;

    // Capture the first line of the prompt for session history display
    const firstLine = userText.split('\n')[0].trim().slice(0, 120);
    if (firstLine && this.firstPromptCallback) {
      this.firstPromptCallback(firstLine);
    }

    this.log('[SessionNaming] Launching generateName...');

    this.getApiKey().then((apiKey) => this.sessionNamer!
      .generateName(userText, apiKey))
      .then((name) => {
        this.log(`[SessionNaming] generateName returned: "${name}"`);
        if (name && this.titleCallback) {
          this.log(`[SessionNaming] Calling titleCallback with "${name}"`);
          this.titleCallback(name);
        } else {
          this.log(`[SessionNaming] NOT calling titleCallback: name=${name}, hasCallback=${!!this.titleCallback}`);
        }
      })
      .catch((err) => {
        this.log(`[SessionNaming] ERROR: ${err}`);
      });
  }

  // --- Particle Accelerator handlers ---

  private async handleParticleAcceleratorGetStatus(): Promise<void> {
    const service = this.particleAcceleratorService;
    if (!service) {
      this.webview.postMessage({ type: 'particleAcceleratorStatus', status: { enabled: false, installed: false, version: null, claudeHookInstalled: false, codexHookInstalled: false, codexMode: 'off', nodeAvailable: false, error: null } } as any);
      return;
    }
    await service.refreshHookStatus();
    this.webview.postMessage({ type: 'particleAcceleratorStatus', status: service.getStatus() } as any);

    const traceReader = service.getTraceReader();
    if (traceReader) {
      try {
        const aggregate = await traceReader.getAggregate();
        this.webview.postMessage({ type: 'particleAcceleratorAggregateUpdate', aggregate } as any);
      } catch {
        // Aggregate fetch is best-effort
      }
      try {
        const recentTraces = await traceReader.getRecentTraces(100);
        this.webview.postMessage({ type: 'particleAcceleratorRecentTraces', traces: recentTraces } as any);
      } catch {
        // Recent traces fetch is best-effort
      }
    }
  }

  private async handleParticleAcceleratorSetEnabled(enabled: boolean): Promise<void> {
    const service = this.particleAcceleratorService;
    if (!service) return;
    await service.setEnabled(enabled);
    await service.refreshHookStatus();
    this.webview.postMessage({ type: 'particleAcceleratorStatus', status: service.getStatus() } as any);
  }

  private async handleParticleAcceleratorInstallHooks(provider: 'claude' | 'codex' | 'both'): Promise<void> {
    const service = this.particleAcceleratorService;
    const hookManager = service?.getHookManager();
    if (!hookManager) {
      this.webview.postMessage({ type: 'particleAcceleratorError', error: 'Particle Accelerator is not initialized. Try disabling and re-enabling.' } as any);
      return;
    }
    const workspacePath = this.getWorkspacePath();
    if (!workspacePath) {
      this.webview.postMessage({ type: 'particleAcceleratorError', error: 'No workspace folder open' } as any);
      return;
    }
    try {
      if (provider === 'claude' || provider === 'both') {
        await hookManager.installClaudeHook(workspacePath);
        this.log(`[ParticleAccelerator] Installed Claude hook at ${workspacePath}`);
      }
      if (provider === 'codex' || provider === 'both') {
        await hookManager.installCodexHook(workspacePath);
        this.log(`[ParticleAccelerator] Installed Codex hook at ${workspacePath}`);
      }
      await service!.refreshHookStatus();
      this.webview.postMessage({ type: 'particleAcceleratorStatus', status: service!.getStatus() } as any);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.log(`[ParticleAccelerator] Hook install error: ${msg}`);
      this.webview.postMessage({ type: 'particleAcceleratorError', error: msg } as any);
    }
  }

  private async handleParticleAcceleratorUninstallHooks(provider: 'claude' | 'codex' | 'both'): Promise<void> {
    const service = this.particleAcceleratorService;
    const hookManager = service?.getHookManager();
    if (!hookManager) return;
    const workspacePath = this.getWorkspacePath();
    if (!workspacePath) return;
    try {
      if (provider === 'claude' || provider === 'both') {
        await hookManager.uninstallClaudeHook(workspacePath);
        this.log(`[ParticleAccelerator] Removed Claude hook at ${workspacePath}`);
      }
      if (provider === 'codex' || provider === 'both') {
        await hookManager.uninstallCodexHook(workspacePath);
        this.log(`[ParticleAccelerator] Removed Codex hook at ${workspacePath}`);
      }
      await service!.refreshHookStatus();
      this.webview.postMessage({ type: 'particleAcceleratorStatus', status: service!.getStatus() } as any);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.log(`[ParticleAccelerator] Hook uninstall error: ${msg}`);
      this.webview.postMessage({ type: 'particleAcceleratorError', error: msg } as any);
    }
  }

  private async handleParticleAcceleratorClearData(scope: 'workspace' | 'all'): Promise<void> {
    const service = this.particleAcceleratorService;
    const traceReader = service?.getTraceReader();
    if (!traceReader) return;
    const settings = service!.getSettings();
    const result = await traceReader.cleanExpired({
      ...settings,
      rawLogRetentionDays: 0,
      traceRetentionDays: 0,
      dailyReportRetentionDays: 0,
    });
    this.log(`[ParticleAccelerator] Cleared data: ${result.deletedTraces} traces, ${result.deletedRawLogs} raw logs, ${result.deletedReports} reports`);
    this.webview.postMessage({ type: 'particleAcceleratorStatus', status: service!.getStatus() } as any);
  }

  private async sendSecretProtectionStatus(): Promise<void> {
    const service = this.secretProtectionService;
    if (!service) {
      const settings = vscode.workspace.getConfiguration('claudeMirror.secretProtection');
      this.webview.postMessage({
        type: 'secretProtectionStatus',
        enabled: false,
        settings: {
          enabled: settings.get<boolean>('enabled', false),
          mode: settings.get<any>('mode', 'balanced'),
          blockProtectedPaths: settings.get<boolean>('blockProtectedPaths', true),
          scanPrompts: settings.get<boolean>('scanPrompts', true),
          scanTerminalOutput: settings.get<boolean>('scanTerminalOutput', true),
          scanGitPublication: settings.get<boolean>('scanGitPublication', true),
          scanMcp: settings.get<boolean>('scanMcp', true),
          requireBrowserCaptureApproval: settings.get<boolean>('requireBrowserCaptureApproval', true),
          exceptionMaxMinutes: settings.get<number>('exceptionMaxMinutes', 30),
          auditRetentionDays: settings.get<number>('auditRetentionDays', 90),
          enableEntropyScanner: settings.get<boolean>('enableEntropyScanner', false),
        },
        auditCount: 0,
        lastEvent: null,
      } as any);
      return;
    }

    try {
      const events = await service.readAuditEvents(undefined, 1);
      const report = await service.getComplianceReport();
      this.webview.postMessage({
        type: 'secretProtectionStatus',
        enabled: service.isEnabled(),
        settings: service.getSettings(),
        auditCount: report.stats.totalEvents,
        lastEvent: events[0] ?? null,
      });
    } catch (err) {
      this.webview.postMessage({
        type: 'secretProtectionError',
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private async handleSecretProtectionSetSetting(key: string, value: unknown): Promise<void> {
    const allowed = new Set([
      'enabled',
      'mode',
      'blockProtectedPaths',
      'scanPrompts',
      'scanTerminalOutput',
      'scanGitPublication',
      'scanMcp',
      'requireBrowserCaptureApproval',
      'exceptionMaxMinutes',
      'auditRetentionDays',
      'enableEntropyScanner',
    ]);
    if (!allowed.has(key)) {
      this.webview.postMessage({ type: 'secretProtectionError', error: `Unknown Secret Protection setting: ${key}` });
      return;
    }

    try {
      if (this.secretProtectionService) {
        await this.secretProtectionService.updateSetting(key as any, value as any);
      } else {
        await vscode.workspace
          .getConfiguration('claudeMirror.secretProtection')
          .update(key, value, vscode.ConfigurationTarget.Global);
      }
      await this.sendSecretProtectionStatus();
    } catch (err) {
      this.webview.postMessage({
        type: 'secretProtectionError',
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private async handleSecretProtectionGetAuditEvents(
    filter?: import('../../shared/audit/AuditStore').AuditEventFilter,
    limit?: number,
  ): Promise<void> {
    const service = this.secretProtectionService;
    if (!service) {
      this.webview.postMessage({ type: 'secretProtectionAuditEvents', events: [] });
      return;
    }
    try {
      const events = await service.readAuditEvents(filter, limit ?? 100);
      this.webview.postMessage({ type: 'secretProtectionAuditEvents', events });
    } catch (err) {
      this.webview.postMessage({
        type: 'secretProtectionError',
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private async handleSecretProtectionGetComplianceReport(
    filter?: import('../../shared/audit/AuditStore').AuditEventFilter,
  ): Promise<void> {
    const service = this.secretProtectionService;
    if (!service) {
      this.webview.postMessage({
        type: 'secretProtectionError',
        error: 'Secret Protection service is not initialized.',
      });
      return;
    }
    try {
      const report = await service.getComplianceReport(filter);
      this.webview.postMessage({ type: 'secretProtectionComplianceReport', report });
    } catch (err) {
      this.webview.postMessage({
        type: 'secretProtectionError',
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // ---- Super Particle Accelerator handlers ----

  private async sendSuperParticleAcceleratorStatus(): Promise<void> {
    const service = this.superParticleAcceleratorService;
    const settings = vscode.workspace.getConfiguration('claudeMirror.superParticleAccelerator');
    const enabled = settings.get<boolean>('enabled', false);
    const mode = settings.get<'block' | 'audit'>('mode', 'block');

    if (!service) {
      this.webview.postMessage({
        type: 'superParticleAcceleratorStatus',
        status: enabled ? 'enabled-hooks-missing' : 'disabled',
        enabled,
        mode,
      } as any);
      return;
    }

    try {
      const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      const status = await service.getStatus(workspaceRoot);
      this.webview.postMessage({
        type: 'superParticleAcceleratorStatus',
        status,
        enabled: service.isEnabled(),
        mode,
      } as any);
    } catch (err) {
      this.webview.postMessage({
        type: 'superParticleAcceleratorError',
        error: err instanceof Error ? err.message : String(err),
      } as any);
    }
  }

  private async handleSuperParticleAcceleratorGetAuditEvents(limit?: number): Promise<void> {
    const service = this.superParticleAcceleratorService;
    if (!service) {
      this.webview.postMessage({ type: 'superParticleAcceleratorAuditEvents', events: [] } as any);
      return;
    }
    try {
      const events = await service.getAuditEvents(limit);
      this.webview.postMessage({ type: 'superParticleAcceleratorAuditEvents', events } as any);
    } catch (err) {
      this.webview.postMessage({
        type: 'superParticleAcceleratorError',
        error: err instanceof Error ? err.message : String(err),
      } as any);
    }
  }

  private async sendWorkspaceAccessGuardStatus(): Promise<void> {
    const service = this.workspaceAccessGuardService;
    const settings = vscode.workspace.getConfiguration('claudeMirror.workspaceAccessGuard');
    const enabled = settings.get<boolean>('enabled', false);
    const mode = settings.get<'block' | 'audit'>('mode', 'block');

    if (!service) {
      this.webview.postMessage({
        type: 'workspaceAccessGuardStatus',
        status: { enabled, mode, hookStatus: enabled ? 'enabled-hooks-missing' : 'disabled' },
      } as any);
      return;
    }

    try {
      const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      const hookStatus = await service.getStatus(workspaceRoot);
      this.webview.postMessage({
        type: 'workspaceAccessGuardStatus',
        status: { enabled: service.isEnabled(), mode, hookStatus },
      } as any);
    } catch (err) {
      this.webview.postMessage({
        type: 'workspaceAccessGuardError',
        error: err instanceof Error ? err.message : String(err),
      } as any);
    }
  }

  private async sendWorkspaceAccessGuardAllowedRoots(): Promise<void> {
    const service = this.workspaceAccessGuardService;
    if (!service) return;
    const roots = service.getAllowedRoots();
    this.webview.postMessage({ type: 'workspaceAccessGuardAllowedRoots', roots } as any);
  }

  private async sendWorkspaceAccessGuardOrgPolicyStatus(): Promise<void> {
    const service = this.workspaceAccessGuardService;
    if (!service) return;
    const status = service.getOrgPolicyStatus();
    this.webview.postMessage({ type: 'workspaceAccessGuardOrgPolicyStatus', status } as any);
  }

  private async handleWorkspaceAccessGuardGetAuditEvents(limit?: number): Promise<void> {
    const service = this.workspaceAccessGuardService;
    if (!service) {
      this.webview.postMessage({ type: 'workspaceAccessGuardAuditEvents', events: [] } as any);
      return;
    }
    try {
      const events = await service.getAuditEvents(limit);
      this.webview.postMessage({ type: 'workspaceAccessGuardAuditEvents', events } as any);
    } catch (err) {
      this.webview.postMessage({
        type: 'workspaceAccessGuardError',
        error: err instanceof Error ? err.message : String(err),
      } as any);
    }
  }

}
