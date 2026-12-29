import { create } from 'zustand';
import type { ContentBlock } from '../../extension/types/stream-json';
import type {
  BugReportContext,
  ClaudeEffortLevel,
  CodexReasoningEffort,
  CodexServiceTier,
  DlpMessageMetadata,
  HandoffStage,
  McpConfigDiffPreview,
  McpConfigPaths,
  McpMutationRecord,
  McpNextAction,
  McpServerInfo,
  McpTemplateDefinition,
  PromptBlockInfo,
  ProviderCapabilities,
  ProviderId,
  TypingTheme,
  MessageColorScheme,
  WebviewOpenDocument,
  WebviewTabGroup,
  WebviewTabSummary,
  WorktreeActionResultMessage,
  WhatsNewAnnouncement,
  ClaudeRemoteStateMessage,
} from '../../extension/types/webview-messages';
import type {
  WorktreeWithSessions,
  MergePreview,
  MergeResult,
  MergeStrategy,
} from '../../extension/worktree/worktreeTypes';

/** Settings-driven defaults that ride along with each merge preview. */
export interface MergeDefaults {
  defaultStrategy: MergeStrategy;
  removeAfterMerge: boolean;
  confirmIntoProtected: boolean;
}
import type {
  AchievementAwardPayload,
  AchievementGoalPayload,
  AchievementProfilePayload,
  CodexModelOption,
  SessionRecapPayload,
  SessionSummary,
  SkillGenRunStatus,
  SkillGenRunHistoryEntry,
  TokenUsageRatioSample,
  TokenRatioBucketSummary,
  TurnRecord,
  TurnSemantics,
  CommunityFriendProfilePayload,
  UsageStat,
  CheckpointState,
  ReviewLoopEvent,
  ReviewLoopPhase,
} from '../../extension/types/webview-messages';
import type {
  MPSession,
  MPParticipant,
  MPMessage,
  MPDeliveryStatus,
  MPApprovalEvent,
  MPTypingState,
  MPFileConflictWarning,
  MPApprovalDecisionType,
  MPReactionSummary,
} from '../../extension/multiparticipant/MultiParticipantProtocol';
import type { AdventureBeat } from '../components/Vitals/adventure/types';
import { deriveTurnHistoryFromMessages } from '../utils/turnVitals';
import { findBlockedPromptTargetIndex, isStandaloneBlockedPrompt } from '../utils/promptBlock';
import type { AchievementLang } from '../components/Achievements/achievementI18n';
import type { AuditEvent, SecretProtectionSettings } from '../../shared/secret-protection/types';
import type {
  WorkspaceAccessAllowedRootView,
  WorkspaceAccessAuditEvent,
  WorkspaceAccessDecision,
  WorkspaceAccessOrgPolicyStatus,
} from '../../shared/workspace-access-guard/types';
import type { ComplianceReport } from '../../shared/audit/ComplianceReporter';
import { initialAuditUiState, prependAuditEvent } from '../store/auditSlice';
import { initialSecretProtectionUiState } from '../store/dlpSettingsSlice';

// --- Message types for the UI ---

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: ContentBlock[];
  model?: string;
  timestamp: number;
  thinkingEffort?: string;
  secretsDetected?: boolean;
  redactionApplied?: boolean;
  // Origin of user-role messages. 'input' = real prompt typed by the user via
  // the input box. 'auto-prompt' = injected by ClaUi (e.g. team idle, queued
  // prompt). Absent (treated as 'input') for assistant messages and pre-fix
  // restored sessions. Only 'input' messages are eligible for Fork / Revert /
  // prompt-navigation buttons.
  source?: 'input' | 'auto-prompt';
  // Silent crash resume: assistant turn was cut off mid-stream by a CLI crash.
  // Renders a muted "(message ended unexpectedly)" footer in the bubble.
  interrupted?: boolean;
  // CLI-injected synthetic content (skill bodies, sub-agent dispatch context,
  // system reminders) is stored as an assistant-role message but is part of the
  // tool/process flow, NOT a real answer. Excluded from final-answer detection.
  synthetic?: boolean;
  // A UserPromptSubmit hook (for example an organization security policy)
  // refused this user prompt: it was never sent to the model and is missing
  // from the session transcript. Renders the "blocked" badge and reason box.
  blocked?: PromptBlockInfo;
}

/**
 * A visible marker in the chat showing that the CLI compacted the conversation
 * context. `afterMessageId` anchors it just below the message that was last in
 * the transcript when compaction happened (null = anchor at the current end,
 * e.g. compacting an empty chat). A 'pending' marker shows a live "Compacting…"
 * spinner for a manual /compact until the boundary event confirms it.
 */
export interface CompactBoundaryMarker {
  id: string;
  afterMessageId: string | null;
  status: 'pending' | 'done';
  trigger: 'manual' | 'auto' | 'unknown';
  preTokens?: number;
  timestamp: number;
}

export interface StreamingBlock {
  blockIndex: number;
  type: 'text' | 'tool_use';
  text: string;
  toolName?: string;
  toolId?: string;
  partialJson?: string;
}

export interface CostInfo {
  costUsd: number;
  totalCostUsd: number;
  inputTokens: number;
  outputTokens: number;
}

/** Snapshot of the most recent assistant event for a given message */
interface AssistantSnapshot {
  messageId: string;
  content: ContentBlock[];
  model: string;
  dlpMetadata?: DlpMessageMetadata;
}

// --- Visual Progress Mode types ---

export type ToolCategory =
  | 'reading'
  | 'writing'
  | 'editing'
  | 'searching'
  | 'executing'
  | 'delegating'
  | 'planning'
  | 'skill'
  | 'deciding'
  | 'researching';

export interface VisualProgressCard {
  id: string;
  category: ToolCategory;
  toolName: string;
  description: string;
  aiDescription?: string;
  filePath?: string;
  command?: string;
  pattern?: string;
  timestamp: number;
  isStreaming: boolean;
}

// --- Store state ---

export interface TextSettings {
  fontSize: number;    // px
  fontFamily: string;  // CSS font-family string, empty = use VS Code default
}

export interface AchievementToast extends AchievementAwardPayload {
  toastId: string;
  createdAt: number;
}

/** OpenAI-compatible provider profile edited in the Council settings panel. */
export interface CouncilOpenAiProvider {
  id: string;
  label?: string;
  baseUrl: string;
  apiKey?: string;
  apiKeyEnv?: string;
  apiKeyFile?: string;
  models?: string[];
}

/** Full model-council configuration exchanged with the Council settings panel. */
export interface CouncilSettingsData {
  enabled: boolean;
  members: string[];
  chair: string;
  timeoutMs: number;
  providers: CouncilOpenAiProvider[];
}

/** Per-engine availability shown as hints in the Council settings panel. */
export interface CouncilEngineDetection {
  claude: boolean;
  codex: boolean;
  grok: boolean;
  node: boolean;
}

export interface AppState {
  // Session
  sessionId: string | null;
  provider: ProviderId | null;
  /** Drives App.tsx routing: chat, search, or multiparticipant. */
  tabKind: 'chat' | 'search' | 'multiparticipant';
  model: string | null;
  selectedProvider: ProviderId;
  providerCapabilities: ProviderCapabilities;
  selectedModel: string;  // model chosen by user for next session
  // Model the Claude CLI last resolved "Default" to (no --model flag), pushed from
  // the extension's globalState. Lets the Model selector show the likely model on
  // hover BEFORE the session's own system/init reports it. null = none known yet.
  lastResolvedDefaultModel: string | null;
  // Bridge Provider models (Grok / Antigravity / OpenAI-compatible) pushed from
  // the extension; offered in the model picker alongside the Claude models.
  bridgeModelOptions: { label: string; value: string }[];
  selectedClaudeEffort: ClaudeEffortLevel;
  selectedClaudeFastMode: boolean;
  selectedCodexReasoningEffort: CodexReasoningEffort;
  selectedCodexServiceTier: CodexServiceTier;
  codexModelOptions: CodexModelOption[];
  isConnected: boolean;
  isBusy: boolean;
  lastActivityAt: number;
  handoffStage: HandoffStage;
  handoffTargetProvider: ProviderId | null;
  handoffError: string | null;
  handoffArtifactPath: string | null;
  handoffManualPrompt: string | null;

  // Messages
  messages: ChatMessage[];
  streamingMessageId: string | null;
  streamingBlocks: StreamingBlock[];
  /** Inline "context compacted" dividers (manual /compact + CLI auto-compact). */
  compactBoundaries: CompactBoundaryMarker[];

  // Last assistant snapshot (authoritative content from the server)
  lastAssistantSnapshot: AssistantSnapshot | null;

  // Silent crash resume: ids of user prompts queued for delivery while the CLI
  // is being silently respawned. Used to correlate Delivered/Failed events back
  // to the optimistic chat bubble.
  deferredMessages: Record<string, { text: string; addedAt: number }>;
  // Silent crash resume: when true, the input area shows a subtle "(reconnecting...)" hint.
  silentResumeActive: boolean;
  // Tab hibernation: when true, the CLI was stopped to save CPU/RAM and the
  // input area shows a "sleeping" banner (click or type to wake).
  hibernationActive: boolean;

  // Cost
  cost: CostInfo;

  // Errors
  lastError: string | null;

  // Text display settings
  textSettings: TextSettings;
  typingTheme: TypingTheme;
  messageColorScheme: MessageColorScheme;

  // File paths dropped/picked
  pendingFilePaths: string[] | null;

  // Prompt history (most recent last)
  promptHistory: string[];

  // Resume indicator
  isResuming: boolean;

  // Plan approval (CLI paused waiting for user approval of ExitPlanMode / AskUserQuestion)
  pendingApproval: { toolName: string; planText: string } | null;

  // Prompt history panel
  promptHistoryPanelOpen: boolean;
  projectPromptHistory: string[];
  globalPromptHistory: string[];

  // Real-time tool activity (lightweight, no API calls)
  currentToolActivity: string | null;

  // Thinking effort level detected for the current streaming message
  currentThinkingEffort: string | null;

  // Activity summary (from Haiku)
  activitySummary: { shortLabel: string; fullSummary: string } | null;
  activitySummaryDismissed: boolean; // temporarily dismissed for current turn
  activitySummaryEnabled: boolean; // VS Code setting mirror

  // Permission mode
  permissionMode: 'full-access' | 'supervised';

  // Compact Session (token-saving handoff to a new tab)
  compactingSession: boolean;
  compactSessionNotice: { success: boolean; text: string } | null;

  // Git push
  gitPushSettings: { enabled: boolean; scriptPath: string; commitMessageTemplate: string } | null;
  gitPushResult: { success: boolean; output: string } | null;
  gitPushConfigPanelOpen: boolean;
  gitPushRunning: boolean;

  // Custom snippet (status bar Tools button -> inject text into input)
  customSnippetText: string;
  customSnippetConfigPanelOpen: boolean;

  // Fork state (set when a forked tab receives forkInit from extension)
  forkInit: { promptText: string } | null;

  // BTW side-thought popup state
  btwPopup: { contextMessageId: string | null; mode: 'compose' | 'chat' } | null;

  // BTW background session state (separate from main session)
  btwSession: {
    messages: ChatMessage[];
    streamingMessageId: string | null;
    streamingBlocks: StreamingBlock[];
    isBusy: boolean;
  } | null;

  // Merge Conflict Assistant session state (embedded in the Merge Wizard's Stage B)
  mergeAssistant: {
    messages: ChatMessage[];
    streamingMessageId: string | null;
    streamingBlocks: StreamingBlock[];
    isBusy: boolean;
  } | null;
  // Latest refreshed unmerged-path list, keyed by target checkout path
  mergeConflictFiles: Record<string, string[]>;

  // Translation state
  translationLanguage: string;
  translations: Record<string, string>;
  translatingMessageIds: Set<string>;
  showingTranslation: Set<string>;
  /** Per-message forced LTR alignment override. Toggled from the bubble's "יישור לשמאל/לימין" button. */
  messageForcedLtr: Set<string>;
  /** Maps message IDs to translation error messages (cleared on next attempt) */
  translationErrors: Record<string, string>;
  /** Maps user message IDs to the original (pre-translation) text the user typed */
  userOriginalTexts: Record<string, string>;
  /** Holds the original text while waiting for the CLI to echo the translated message */
  pendingOriginalText: string | null;

  // Summary Mode
  summaryModeEnabled: boolean;
  sessionAnimationIndex: number;
  sessionToolCount: number;
  summaryByMessageId: Record<string, { shortLabel: string; fullSummary: string }>;

  // Visual Progress Mode
  vpmEnabled: boolean;
  visualProgressCards: VisualProgressCard[];

  // Detailed Diff View
  detailedDiffEnabled: boolean;
  /** Maps toolUseId -> { filePath, oldContent } for pre-write file captures */
  writeOldContentByToolId: Record<string, { filePath: string; oldContent: string }>;

  // Tab arrangement (mirrors claudeMirror.tabs.layout)
  tabLayout: 'horizontal' | 'vertical';
  verticalTabRailWidth: number | null;
  /** True while the user is actively dragging the rail divider; blocks
   *  incoming broadcasts from clobbering the in-progress width. */
  verticalTabRailResizing: boolean;
  openTabs: WebviewTabSummary[];
  activeTabId: string | null;
  tabGroups: WebviewTabGroup[];
  collapsedGroupIds: string[];
  openDocuments: WebviewOpenDocument[];

  // Session Vitals
  vitalsEnabled: boolean;
  weatherWidgetEnabled: boolean;
  turnHistory: TurnRecord[];
  turnByMessageId: Record<string, TurnRecord>;
  weather: WeatherState;

  // Checkpoint revert/redo
  checkpointState: CheckpointState | null;
  checkpointResult: {
    success: boolean;
    action: 'revert' | 'redo';
    targetTurnIndex: number;
    error?: string;
    conflicts?: string[];
  } | null;

  // Context usage widget
  contextWidgetVisible: boolean;

  // Ultrathink mode: 'off' | 'single' (one-shot) | 'locked' (always on)
  // Persisted via workspaceState at project level.
  ultrathinkMode: 'off' | 'single' | 'locked';

  // Goal mode: autonomous objective tracking. Persisted via workspaceState.
  goalActive: boolean;
  goalObjective: string;

  // Restore-sessions-on-startup toggle (mirrors claudeMirror.restoreSessionsOnStartup)
  restoreSessionsEnabled: boolean;

  // What's New banner: bundled release highlights pushed by the extension after
  // an update (or by the "ClaUi: What's New" command). Empty = hidden.
  whatsNewItems: WhatsNewAnnouncement[];
  whatsNewVersion: string;

  // Remote Control (Phone & Web): whether THIS tab's session is shared with
  // claude.ai/code and the Claude app. Null until the first state message.
  claudeRemoteState: ClaudeRemoteStateMessage | null;

  // Usage widget
  usageWidgetEnabled: boolean;
  usageStats: UsageStat[];
  usageFetchedAt: number | null;
  usageError: string | undefined;
  usageLimit: {
    active: boolean;
    resetAtMs: number | null;
    resetDisplay: string;
    rawMessage: string | null;
  };
  usageQueuedPrompt: {
    queued: boolean;
    scheduledSendAtMs: number | null;
    summary: string | null;
  };

  // Scheduled message
  scheduledMessage: {
    scheduled: boolean;
    text: string | null;
    scheduledAtMs: number | null;
    summary: string | null;
  };
  scheduleMessageEnabled: boolean;
  scheduleMessageAtMs: number | null;

  // Achievements
  achievementsEnabled: boolean;
  achievementsSound: boolean;
  achievementLanguage: AchievementLang;
  achievementProfile: AchievementProfilePayload;
  achievementGoals: AchievementGoalPayload[];
  achievementToasts: AchievementToast[];
  achievementPanelOpen: boolean;
  sessionRecap: SessionRecapPayload | null;

  // Community (GitHub sync)
  communityPanelOpen: boolean;
  githubSyncStatus: {
    connected: boolean;
    username: string;
    gistId: string;
    gistUrl: string;
    lastSyncedAt: string;
    syncEnabled: boolean;
  } | null;
  communityFriends: CommunityFriendProfilePayload[];
  friendActionPending: boolean;

  // Adventure Widget
  adventureEnabled: boolean;
  adventureBeats: AdventureBeat[];

  // Dashboard
  dashboardOpen: boolean;
  /** Pending semantics by messageId (for late/early arrival merge) */
  pendingTurnSemanticsByMessageId: Record<string, TurnSemantics>;

  // Help panel (buttons & commands reference)
  helpPanelOpen: boolean;

  // Prompt Enhancer
  isEnhancing: boolean;
  autoEnhanceEnabled: boolean;
  enhancerModel: string;
  enhancerPopoverOpen: boolean;
  enhanceComparisonData: { originalText: string; enhancedText: string } | null;

  // Babel Fish (unified translation toggle)
  babelFishEnabled: boolean;

  // Prompt Translator
  isTranslatingPrompt: boolean;
  promptTranslateEnabled: boolean;
  autoTranslateEnabled: boolean;
  sendSettingsPopoverOpen: boolean;

  // Turn analysis settings (mirrored from VS Code config)
  turnAnalysisEnabled: boolean;
  analysisModel: string;

  // Session metadata (from system/init event) for Context Inspector
  sessionMetadata: {
    tools: string[];
    model: string;
    cwd: string;
    mcpServers: McpServerInfo[];
  } | null;

  mcpPanelOpen: boolean;
  mcpSelectedTab: 'session' | 'workspace' | 'add' | 'debug';
  mcpInventory: McpServerInfo[];
  mcpPendingMutations: McpMutationRecord[];
  mcpPendingRestartCount: number;
  mcpLoading: boolean;
  mcpLastError: string | null;
  mcpLastOperation: { op: string; name?: string; success: boolean; restartNeeded?: boolean; nextAction?: McpNextAction } | null;
  mcpConfigPaths: McpConfigPaths | null;
  mcpTemplates: McpTemplateDefinition[];
  mcpDiffPreview: McpConfigDiffPreview | null;

  // Project-level analytics (cross-session, from workspaceState)
  projectSessions: SessionSummary[];
  projectDashboardMode: 'session' | 'project' | 'user';

  // Memory dashboard (rolling buffer of recent samples + last error)
  memorySnapshots: import('../../extension/types/webview-messages').MemorySnapshotMessage[];
  memoryStreamError: string | null;

  // Session activity timer (Claude active processing time only)
  sessionActivityStarted: boolean;
  sessionActivityElapsedMs: number;
  sessionActivityRunningSinceMs: number | null;

  // API Key
  hasApiKey: boolean;
  maskedApiKey: string;
  setApiKeySetting: (hasKey: boolean, maskedKey: string) => void;
  claudeAuthLoggedIn: boolean;
  claudeAuthEmail: string;
  claudeAuthSubscriptionType: string;
  setClaudeAuthStatus: (loggedIn: boolean, email: string, subscriptionType: string) => void;

  // Agent Teams
  teamActive: boolean;
  teamName: string | null;
  teamConfig: {
    name: string;
    description?: string;
    members: Array<{
      agentId: string;
      name: string;
      agentType: string;
      color?: string;
    }>;
  } | null;
  teamTasks: Array<{
    id: number;
    subject: string;
    description?: string;
    activeForm?: string;
    owner?: string;
    status: string;
    blockedBy?: number[];
    blocks?: number[];
  }>;
  teamAgentStatuses: Record<string, string>;
  teamRecentMessages: Array<{
    from: string;
    to?: string;
    text: string;
    timestamp: string | number;
    read?: boolean;
    type?: string;
    summary?: string;
  }>;
  teamPanelOpen: boolean;
  teamPanelActiveTab: string;
  setTeamState: (state: {
    teamName: string;
    config: AppState['teamConfig'];
    tasks: AppState['teamTasks'];
    agentStatuses: Record<string, string>;
    recentMessages: AppState['teamRecentMessages'];
  }) => void;
  setTeamActive: (active: boolean, teamName?: string) => void;
  setTeamPanelOpen: (open: boolean) => void;
  clearTeamState: () => void;

  // Codex Consultation
  codexConsultPanelOpen: boolean;
  setCodexConsultPanelOpen: (open: boolean) => void;

  // Council settings panel (Tools -> Council settings)
  councilSettingsOpen: boolean;
  setCouncilSettingsOpen: (open: boolean) => void;
  councilSettings: CouncilSettingsData | null;
  councilDetected: CouncilEngineDetection | null;
  setCouncilSettingsData: (settings: CouncilSettingsData, detected: CouncilEngineDetection) => void;

  // Review Loop (automatic Claude<->Codex review)
  reviewLoopPanelOpen: boolean;
  reviewLoopRunning: boolean;
  reviewLoopPhase: ReviewLoopPhase;
  reviewLoopRound: number;
  reviewLoopMaxRounds: number;
  reviewLoopTranscript: ReviewLoopEvent[];
  setReviewLoopPanelOpen: (open: boolean) => void;
  applyReviewLoopEvent: (event: ReviewLoopEvent) => void;
  resetReviewLoop: () => void;
  reviewLoopAutoStart: boolean;
  setReviewLoopAutoStart: (enabled: boolean) => void;
  /** Auto-Continue on session/usage limit: mirrors claudeMirror.autoContinueOnLimit.enabled. */
  autoContinueOnLimit: boolean;
  setAutoContinueOnLimit: (enabled: boolean) => void;
  /** The CONFIGURED max rounds (claudeMirror.reviewLoop.maxRounds), distinct from
   *  `reviewLoopMaxRounds` which is the running loop's value from status events. */
  reviewLoopMaxRoundsSetting: number;
  setReviewLoopMaxRoundsSetting: (value: number) => void;
  reviewLoopSessionEnabled: boolean;
  setReviewLoopSessionEnabled: (enabled: boolean) => void;

  // Worktree dashboard
  worktreePanelOpen: boolean;
  worktreeList: WorktreeWithSessions[];
  worktreeIsGitRepo: boolean;
  /** Last create/remove/commit result, consumed by the panel for toasts + force-confirm. */
  worktreeActionResult: WorktreeActionResultMessage | null;
  /** Local branches for the merge wizard target dropdown. */
  mergeBranches: string[];
  /** Latest merge preview for the wizard's Review stage. */
  mergePreview: MergePreview | null;
  /** Latest merge / complete / abort / undo outcome for the wizard. */
  mergeResult: MergeResult | null;
  /** Settings-driven wizard defaults that arrive with each preview. */
  mergeDefaults: MergeDefaults | null;
  setWorktreePanelOpen: (open: boolean) => void;

  // Slash command browser modal (opened from the input toolbar or the status-bar Tools menu)
  slashBrowserOpen: boolean;
  setSlashBrowserOpen: (open: boolean) => void;
  setWorktreeList: (worktrees: WorktreeWithSessions[], isGitRepo: boolean) => void;
  setWorktreeActionResult: (result: WorktreeActionResultMessage | null) => void;
  setMergeBranches: (branches: string[]) => void;
  setMergePreview: (preview: MergePreview | null) => void;
  setMergeResult: (result: MergeResult | null) => void;
  setMergeDefaults: (defaults: MergeDefaults | null) => void;

  /** Worktree the active session runs in, shown as an in-chat indicator. Null in the primary worktree. */
  sessionWorktree: { path: string; name: string } | null;
  setSessionWorktree: (worktree: { path: string; name: string } | null) => void;

  // Active Skill indicator (accumulated across session, pills persist)
  sessionSkills: string[];
  addSessionSkill: (name: string) => void;

  // Skill Generation
  skillGenEnabled: boolean;
  skillGenThreshold: number;
  skillGenPendingDocs: number;
  skillGenRunStatus: SkillGenRunStatus;
  skillGenProgress: number;
  skillGenProgressLabel: string;
  skillGenLastRun: SkillGenRunHistoryEntry | null;
  skillGenHistory: SkillGenRunHistoryEntry[];
  skillGenPanelOpen: boolean;
  skillGenShowInfo: boolean;
  skillGenOnboardingSeen: boolean;

  // Bug Report
  bugReportPanelOpen: boolean;
  bugReportMode: 'quick' | 'ai';
  bugReportPhase: 'idle' | 'collecting' | 'ready' | 'sending' | 'sent' | 'error';
  bugReportDiagSummary: {
    os: string; vsCodeVersion: string; extensionVersion: string;
    nodeVersion: string; claudeCliVersion: string | null; codexCliVersion: string | null;
    logFileCount: number; logTotalSize: number;
  } | null;
  bugReportChatMessages: Array<{ role: 'user' | 'assistant' | 'script'; content: string; scripts?: Array<{ command: string; language: string }> }>;
  bugReportChatLoading: boolean;
  bugReportPreviewFiles: Array<{ name: string; sizeBytes: number; preview?: string }>;
  bugReportError: string | null;
  bugReportContext: BugReportContext | null;
  setBugReportPanelOpen: (open: boolean) => void;
  setBugReportMode: (mode: 'quick' | 'ai') => void;
  setBugReportContext: (context: BugReportContext | null) => void;
  bugReportReset: () => void;

  // Secret Protection
  secretProtectionEnabled: boolean;
  secretProtectionSettings: SecretProtectionSettings;
  secretProtectionAuditCount: number;
  secretProtectionLastEvent: AuditEvent | null;
  secretProtectionPanelOpen: boolean;
  secretProtectionPanelTab: 'settings' | 'audit' | 'manifest';
  secretProtectionAuditEvents: AuditEvent[];
  secretProtectionAuditLoading: boolean;
  secretProtectionAuditError: string | null;
  secretProtectionComplianceReport: ComplianceReport | null;
  setSecretProtectionStatus: (status: {
    enabled: boolean;
    settings: SecretProtectionSettings;
    auditCount: number;
    lastEvent: AuditEvent | null;
  }) => void;
  setSecretProtectionPanelOpen: (open: boolean, tab?: 'settings' | 'audit' | 'manifest') => void;
  setSecretProtectionPanelTab: (tab: 'settings' | 'audit' | 'manifest') => void;
  setSecretProtectionAuditEvents: (events: AuditEvent[]) => void;
  setSecretProtectionAuditLoading: (loading: boolean) => void;
  setSecretProtectionAuditError: (error: string | null) => void;
  setSecretProtectionComplianceReport: (report: ComplianceReport | null) => void;

  // Token-Usage Ratio
  tokenRatioSamples: TokenUsageRatioSample[];
  tokenRatioSummaries: TokenRatioBucketSummary[];
  tokenRatioGlobalTurnCount: number;
  tokenRatioCumulativeTokens: { input: number; output: number; cacheCreation: number; cacheRead: number } | null;
  tokenRatioCumulativeWeightedTokens: number | null;
  setTokenRatioData: (samples: TokenUsageRatioSample[], summaries: TokenRatioBucketSummary[], globalTurnCount: number, cumulativeTokens: { input: number; output: number; cacheCreation: number; cacheRead: number }, cumulativeWeightedTokens: number) => void;

  // Chat Search
  chatSearchOpen: boolean;
  chatSearchQuery: string;
  chatSearchScope: 'session' | 'project';
  chatSearchMatchIds: string[];
  chatSearchCurrentIndex: number;
  chatSearchProjectResults: import('../../extension/types/webview-messages').ChatSearchProjectResult[];
  chatSearchProjectLoading: boolean;
  chatSearchProjectRequestId: number;

  // Workstream Map
  workstreamMapOpen: boolean;
  workstreamMapZoom: 'portfolio' | 'project' | 'workstream' | 'station_detail';
  workstreamMapData: import('../../extension/types/workstreamTypes').ProjectMapState | null;
  userPortfolioData: import('../../extension/types/workstreamTypes').UserPortfolioState | null;
  portfolioCurrentWorkspacePath: string;
  cachedViewProject: import('../../extension/types/workstreamTypes').ProjectSummaryEntry | null;
  focusedWorkstreamId: string | null;
  selectedStationId: string | null;
  currentStateLayerEnabled: boolean;
  resumeViewEnabled: boolean;
  planOverlayEnabled: boolean;
  resolveModeEnabled: boolean;
  workstreamMapFilters: import('../../extension/types/workstreamTypes').WorkstreamMapFilter;
  hoveredEntityId: string | null;
  workstreamMapClassifying: boolean;
  workstreamMapClassifyProgress: number;
  workstreamMapClassifyPhase: string;
  workstreamMapError: string | null;
  workstreamResumeState: import('../../extension/types/workstreamTypes').ResumeState | null;

  // Workstream Map Actions
  setWorkstreamMapOpen: (open: boolean) => void;
  setWorkstreamMapZoom: (zoom: 'portfolio' | 'project' | 'workstream' | 'station_detail') => void;
  setWorkstreamMapData: (data: import('../../extension/types/workstreamTypes').ProjectMapState | null) => void;
  setUserPortfolioData: (data: import('../../extension/types/workstreamTypes').UserPortfolioState | null, currentWorkspacePath?: string) => void;
  setCachedViewProject: (project: import('../../extension/types/workstreamTypes').ProjectSummaryEntry | null) => void;
  setFocusedWorkstreamId: (id: string | null) => void;
  setSelectedStationId: (id: string | null) => void;
  setCurrentStateLayerEnabled: (enabled: boolean) => void;
  setResumeViewEnabled: (enabled: boolean) => void;
  setPlanOverlayEnabled: (enabled: boolean) => void;
  setResolveModeEnabled: (enabled: boolean) => void;
  setWorkstreamMapFilters: (filters: Partial<import('../../extension/types/workstreamTypes').WorkstreamMapFilter>) => void;
  setHoveredEntityId: (id: string | null) => void;
  setWorkstreamMapClassifying: (classifying: boolean, progress?: number, phase?: string) => void;
  setWorkstreamMapError: (error: string | null) => void;
  setWorkstreamResumeState: (state: import('../../extension/types/workstreamTypes').ResumeState | null) => void;

  // Image Lightbox
  lightboxImageSrc: string | null;
  setLightboxImageSrc: (src: string | null) => void;
  lightboxOnSave: ((dataUri: string) => void) | null;
  setLightboxOnSave: (cb: ((dataUri: string) => void) | null) => void;

  // Actions
  setSession: (sessionId: string, model: string, tabKind?: 'chat' | 'search' | 'multiparticipant') => void;
  setTabKind: (kind: 'chat' | 'search' | 'multiparticipant') => void;
  endSession: (reason: string) => void;
  addUserMessage: (
    content: string | ContentBlock[],
    source?: 'input' | 'auto-prompt',
    dlpMetadata?: DlpMessageMetadata,
  ) => void;
  addAssistantMessage: (
    messageId: string,
    content: ContentBlock[],
    model: string,
    thinkingEffort?: string,
    dlpMetadata?: DlpMessageMetadata,
  ) => void;
  addInjectedAssistantContent: (content: ContentBlock[]) => void;

  // Streaming lifecycle
  handleMessageStart: (messageId: string, model: string) => void;
  appendStreamingText: (
    messageId: string,
    blockIndex: number,
    text: string
  ) => void;
  startToolUse: (
    messageId: string,
    blockIndex: number,
    toolName: string,
    toolId: string
  ) => void;
  appendToolInput: (
    messageId: string,
    blockIndex: number,
    partialJson: string
  ) => void;
  updateAssistantSnapshot: (
    messageId: string,
    content: ContentBlock[],
    model: string,
    dlpMetadata?: DlpMessageMetadata,
  ) => void;
  finalizeStreamingMessage: () => void;
  clearStreaming: () => void;

  // Silent crash resume
  markStreamingMessageInterrupted: (messageId: string | null) => void;
  recordDeferredMessage: (id: string, text: string) => void;
  clearDeferredMessage: (id: string) => void;
  failDeferredMessage: (id: string, text: string, reason: string) => void;
  setSilentResumeActive: (active: boolean) => void;
  setHibernationActive: (active: boolean) => void;

  setBusy: (busy: boolean) => void;
  setHandoffProgress: (progress: {
    stage: HandoffStage;
    targetProvider: 'claude' | 'codex';
    artifactPath?: string;
    manualPrompt?: string;
    error?: string;
    detail?: string;
  }) => void;
  clearHandoffProgress: () => void;
  markActivity: () => void;
  updateCost: (cost: CostInfo) => void;
  setError: (message: string | null) => void;
  setPendingFilePaths: (paths: string[] | null) => void;
  addToPromptHistory: (prompt: string) => void;
  setTextSettings: (settings: Partial<TextSettings>) => void;
  setTypingTheme: (theme: TypingTheme) => void;
  setMessageColorScheme: (scheme: MessageColorScheme) => void;
  setProvider: (provider: ProviderId | null) => void;
  setSelectedProvider: (provider: ProviderId) => void;
  setProviderCapabilities: (capabilities: ProviderCapabilities) => void;
  setResuming: (resuming: boolean) => void;
  setSelectedModel: (model: string) => void;
  setLastResolvedDefaultModel: (model: string | null) => void;
  setBridgeModelOptions: (options: { label: string; value: string }[]) => void;
  setSelectedClaudeEffort: (effort: ClaudeEffortLevel) => void;
  setSelectedClaudeFastMode: (fastMode: boolean) => void;
  setSelectedCodexReasoningEffort: (effort: CodexReasoningEffort) => void;
  setSelectedCodexServiceTier: (serviceTier: CodexServiceTier) => void;
  setCodexModelOptions: (options: CodexModelOption[]) => void;
  setPendingApproval: (approval: { toolName: string; planText: string } | null) => void;
  truncateFromMessage: (messageId: string) => void;
  /** Add a live "Compacting context…" divider for a manual /compact. */
  beginManualCompact: () => void;
  /** Confirm compaction finished: resolve a pending manual marker, or add a
   *  new done marker for an auto-compact that had no pending state. */
  resolveCompactBoundary: (data: { trigger: 'manual' | 'auto' | 'unknown'; preTokens?: number }) => void;
  /** Remove any lingering pending compact marker (safety net on timeout). */
  dropPendingCompact: () => void;
  /** A UserPromptSubmit hook refused the prompt just submitted: flag its
   *  bubble as blocked, or add a flagged bubble when it was never displayed. */
  markPromptBlocked: (data: PromptBlockInfo & { promptText?: string; blockedAtMs?: number }) => void;
  setToolActivity: (detail: string | null) => void;
  setThinkingEffort: (effort: string | null) => void;
  setActivitySummary: (summary: { shortLabel: string; fullSummary: string } | null) => void;
  setActivitySummaryDismissed: (dismissed: boolean) => void;
  setActivitySummaryEnabled: (enabled: boolean) => void;
  setPromptHistoryPanelOpen: (open: boolean) => void;
  setPermissionMode: (mode: 'full-access' | 'supervised') => void;
  setProjectPromptHistory: (history: string[]) => void;
  setGlobalPromptHistory: (history: string[]) => void;
  setCompactingSession: (running: boolean) => void;
  setCompactSessionNotice: (notice: { success: boolean; text: string } | null) => void;
  setGitPushSettings: (settings: { enabled: boolean; scriptPath: string; commitMessageTemplate: string }) => void;
  setGitPushResult: (result: { success: boolean; output: string } | null) => void;
  setGitPushConfigPanelOpen: (open: boolean) => void;
  setGitPushRunning: (running: boolean) => void;
  setCustomSnippetText: (text: string) => void;
  setCustomSnippetConfigPanelOpen: (open: boolean) => void;
  setForkInit: (init: { promptText: string } | null) => void;
  setBtwPopup: (popup: { contextMessageId: string | null; mode: 'compose' | 'chat' } | null) => void;
  // BTW background session actions
  initBtwSession: () => void;
  addBtwUserMessage: (content: ContentBlock[]) => void;
  handleBtwMessageStart: (messageId: string) => void;
  handleBtwStreamingText: (blockIndex: number, text: string) => void;
  addBtwAssistantMessage: (messageId: string, content: ContentBlock[], model?: string) => void;
  handleBtwMessageStop: () => void;
  handleBtwResult: () => void;
  clearBtwSession: () => void;
  // Merge Conflict Assistant actions
  initMergeAssistant: () => void;
  addMergeAssistantUserMessage: (content: ContentBlock[]) => void;
  handleMergeAssistantMessageStart: (messageId: string) => void;
  handleMergeAssistantStreamingText: (blockIndex: number, text: string) => void;
  addMergeAssistantToolUse: (blockIndex: number, toolName: string, summary: string) => void;
  addMergeAssistantAssistantMessage: (messageId: string, content: ContentBlock[], model?: string) => void;
  handleMergeAssistantResult: () => void;
  clearMergeAssistant: () => void;
  setMergeConflictFiles: (targetPath: string, files: string[]) => void;
  clearMergeConflicts: () => void;
  setTranslationLanguage: (language: string) => void;
  setTranslation: (messageId: string, translatedText: string) => void;
  setTranslating: (messageId: string, translating: boolean) => void;
  setTranslationError: (messageId: string, error: string) => void;
  toggleTranslationView: (messageId: string) => void;
  toggleMessageForcedLtr: (messageId: string) => void;
  setPendingOriginalText: (text: string | null) => void;
  setUserOriginalText: (messageId: string, text: string) => void;
  setSummaryModeEnabled: (enabled: boolean) => void;
  setMessageSummary: (messageId: string, summary: { shortLabel: string; fullSummary: string }) => void;
  incrementSessionToolCount: () => void;
  setVpmEnabled: (enabled: boolean) => void;
  addVisualProgressCard: (card: VisualProgressCard) => void;
  updateCardDescription: (cardId: string, description: string) => void;
  clearVisualProgressCards: () => void;
  setDetailedDiffEnabled: (enabled: boolean) => void;
  addWriteOldContent: (toolUseId: string, filePath: string, oldContent: string) => void;
  setUltrathinkMode: (mode: 'off' | 'single' | 'locked') => void;
  setGoalActive: (active: boolean, objective: string) => void;
  setVitalsEnabled: (enabled: boolean) => void;
  setTabLayout: (layout: 'horizontal' | 'vertical') => void;
  setVerticalTabRailWidth: (width: number | null) => void;
  setVerticalTabRailResizing: (resizing: boolean) => void;
  setOpenTabs: (
    tabs: WebviewTabSummary[],
    activeTabId: string | null,
    groups?: WebviewTabGroup[],
    collapsedGroupIds?: string[],
    openDocuments?: WebviewOpenDocument[],
  ) => void;
  setWeatherWidgetEnabled: (enabled: boolean) => void;
  setCheckpointState: (state: CheckpointState) => void;
  setCheckpointResult: (result: AppState['checkpointResult']) => void;
  clearCheckpointResult: () => void;
  setContextWidgetVisible: (visible: boolean) => void;
  setUsageWidgetEnabled: (enabled: boolean) => void;
  setRestoreSessionsEnabled: (enabled: boolean) => void;
  setWhatsNewState: (items: WhatsNewAnnouncement[], currentVersion: string) => void;
  setClaudeRemoteState: (state: ClaudeRemoteStateMessage | null) => void;
  setUsageData: (stats: UsageStat[], fetchedAt: number, error?: string) => void;
  setUsageLimitState: (state: { active: boolean; resetAtMs: number | null; resetDisplay: string; rawMessage: string | null }) => void;
  setUsageQueuedPromptState: (state: { queued: boolean; scheduledSendAtMs: number | null; summary: string | null }) => void;
  setScheduledMessageState: (state: { scheduled: boolean; text: string | null; scheduledAtMs: number | null; summary: string | null }) => void;
  setScheduleMessageEnabled: (enabled: boolean) => void;
  setScheduleMessageAtMs: (atMs: number | null) => void;
  rebuildTurnHistoryFromMessages: (messages?: ChatMessage[]) => void;
  addTurnRecord: (turn: TurnRecord) => void;
  setAchievementLanguage: (lang: AchievementLang) => void;
  setAchievementsSettings: (settings: { enabled: boolean; sound: boolean }) => void;
  setAchievementsSnapshot: (snapshot: { profile: AchievementProfilePayload; goals: AchievementGoalPayload[] }) => void;
  addAchievementToast: (toast: AchievementAwardPayload, profile: AchievementProfilePayload) => void;
  dismissAchievementToast: (toastId: string) => void;
  setAchievementPanelOpen: (open: boolean) => void;
  setSessionRecap: (recap: SessionRecapPayload | null) => void;
  setAchievementGoals: (goals: AchievementGoalPayload[]) => void;
  setCommunityPanelOpen: (open: boolean) => void;
  setGithubSyncStatus: (status: { connected: boolean; username: string; gistId: string; gistUrl: string; lastSyncedAt: string; syncEnabled: boolean }) => void;
  setCommunityFriends: (friends: CommunityFriendProfilePayload[]) => void;
  setFriendActionPending: (pending: boolean) => void;
  setAdventureEnabled: (enabled: boolean) => void;
  addAdventureBeat: (beat: AdventureBeat) => void;
  markSessionPromptSent: () => void;
  toggleDashboard: () => void;
  setDashboardOpen: (open: boolean) => void;
  setHelpPanelOpen: (open: boolean) => void;
  applyTurnSemantics: (messageId: string, semantics: TurnSemantics) => void;
  setIsEnhancing: (enhancing: boolean) => void;
  setAutoEnhanceEnabled: (enabled: boolean) => void;
  setEnhancerModel: (model: string) => void;
  setEnhancerPopoverOpen: (open: boolean) => void;
  setEnhanceComparisonData: (data: { originalText: string; enhancedText: string } | null) => void;
  setPromptEnhancerSettings: (settings: { autoEnhance: boolean; enhancerModel: string }) => void;
  setBabelFishEnabled: (enabled: boolean) => void;
  setIsTranslatingPrompt: (translating: boolean) => void;
  setPromptTranslateEnabled: (enabled: boolean) => void;
  setAutoTranslateEnabled: (enabled: boolean) => void;
  setSendSettingsPopoverOpen: (open: boolean) => void;
  setPromptTranslatorSettings: (settings: { translateEnabled: boolean; autoTranslate: boolean }) => void;
  setTurnAnalysisSettings: (settings: { enabled: boolean; analysisModel: string }) => void;
  setSessionMetadata: (meta: { tools: string[]; model: string; cwd: string; mcpServers: McpServerInfo[] }) => void;
  setMcpPanelOpen: (open: boolean) => void;
  setMcpSelectedTab: (tab: 'session' | 'workspace' | 'add' | 'debug') => void;
  setMcpInventory: (servers: McpServerInfo[], configPaths?: McpConfigPaths | null) => void;
  setMcpPendingRestartCount: (count: number) => void;
  setMcpLoading: (loading: boolean) => void;
  setMcpLastError: (error: string | null) => void;
  setMcpLastOperation: (operation: { op: string; name?: string; success: boolean; restartNeeded?: boolean; nextAction?: McpNextAction } | null) => void;
  setMcpTemplates: (templates: McpTemplateDefinition[]) => void;
  setMcpDiffPreview: (preview: McpConfigDiffPreview | null) => void;
  setProjectSessions: (sessions: SessionSummary[]) => void;
  setProjectDashboardMode: (mode: 'session' | 'project' | 'user') => void;
  appendMemorySnapshot: (snapshot: import('../../extension/types/webview-messages').MemorySnapshotMessage) => void;
  setMemoryStreamError: (error: string | null) => void;
  clearMemoryHistory: () => void;
  setSkillGenSettings: (settings: { enabled: boolean; threshold: number; onboardingSeen: boolean }) => void;
  setSkillGenStatus: (status: { pendingDocs: number; threshold: number; runStatus: SkillGenRunStatus; progress: number; progressLabel: string; lastRun: SkillGenRunHistoryEntry | null; history: SkillGenRunHistoryEntry[] }) => void;
  setSkillGenProgress: (update: { runStatus: SkillGenRunStatus; progress: number; progressLabel: string }) => void;
  setSkillGenPanelOpen: (open: boolean) => void;
  setSkillGenShowInfo: (show: boolean) => void;

  // Chat Search actions
  setChatSearchOpen: (open: boolean) => void;
  setChatSearchQuery: (query: string) => void;
  setChatSearchScope: (scope: 'session' | 'project') => void;
  setChatSearchCurrentIndex: (index: number) => void;
  setChatSearchProjectResults: (results: import('../../extension/types/webview-messages').ChatSearchProjectResult[], requestId: number) => void;
  setChatSearchProjectLoading: (loading: boolean) => void;
  clearChatSearch: () => void;

  // Multi-Participant state
  mpConnectionStatus: 'connecting' | 'connected' | 'disconnected' | 'error' | null;
  mpConnectionMessage: string | null;
  mpSession: MPSession | null;
  mpParticipants: MPParticipant[];
  mpMessages: MPMessage[];
  mpMyHumanId: string | null;
  mpMyAgentId: string | null;
  mpApprovals: MPApprovalEvent[];
  mpTypingStates: MPTypingState[];
  mpFileConflicts: MPFileConflictWarning[];
  mpStreamingTexts: Record<string, string>;
  mpDeliveryStatuses: Record<string, { status: MPDeliveryStatus; agentParticipantId: string; agentDisplayName: string; errorText?: string; interruptedByDeliveryId?: string }>;
  mpJoinDialogOpen: boolean;
  mpJoinError: string | null;
  mpRenameError: string | null;
  mpDialogDefaults: { mode: 'create' | 'join'; humanName: string; agentName: string; serverUrl: string } | null;
  mpDismissedConflictIds: Set<string>;
  mpGuardStop: { reason: string; lastMessages: Array<{ participantId: string; preview: string }>; resolved: boolean } | null;
  mpReactions: Record<string, MPReactionSummary[]>;

  // Multi-Participant actions
  setMpConnectionStatus: (status: AppState['mpConnectionStatus'], message?: string | null) => void;
  setMpSession: (session: MPSession | null, participants: MPParticipant[], transcript: MPMessage[], myHumanId: string | null, myAgentId: string | null, approvals?: MPApprovalEvent[], typingStates?: MPTypingState[], fileConflicts?: MPFileConflictWarning[], reactions?: Record<string, MPReactionSummary[]>) => void;
  addMpMessage: (message: MPMessage) => void;
  setMpParticipants: (participants: MPParticipant[]) => void;
  updateMpParticipant: (participantId: string, updates: Partial<MPParticipant>) => void;
  removeMpParticipant: (participantId: string) => void;
  setMpDeliveryStatus: (deliveryId: string, agentParticipantId: string, agentDisplayName: string, status: MPDeliveryStatus, errorText?: string, interruptedByDeliveryId?: string) => void;
  appendMpStreamingText: (deliveryId: string, text: string, accumulatedText?: string) => void;
  addMpApprovalEvent: (approval: MPApprovalEvent) => void;
  resolveMpApproval: (eventId: string, decision: MPApprovalDecisionType, decidedByParticipantId: string | null) => void;
  setMpFileConflict: (warning: MPFileConflictWarning) => void;
  dismissMpConflict: (conflictId: string) => void;
  setMpTypingState: (activity: MPTypingState) => void;
  setMpJoinDialogOpen: (open: boolean) => void;
  setMpJoinError: (error: string | null) => void;
  setMpRenameError: (error: string | null) => void;
  setMpDialogDefaults: (defaults: { mode: 'create' | 'join'; humanName: string; agentName: string; serverUrl: string }) => void;
  setMpGuardStop: (reason: string, lastMessages: Array<{ participantId: string; preview: string }>) => void;
  resolveMpGuardStop: () => void;
  setMpReactions: (reactions: Record<string, MPReactionSummary[]>) => void;
  updateMpReaction: (messageId: string, reactions: MPReactionSummary[]) => void;
  clearMpState: () => void;

  // Particle Accelerator
  particleAcceleratorEnabled: boolean;
  particleAcceleratorStatus: { enabled: boolean; installed: boolean; version: string | null; claudeHookInstalled: boolean; codexHookInstalled: boolean; codexMode: string; nodeAvailable: boolean; error: string | null } | null;
  particleAcceleratorAggregate: {
    totalCommands: number;
    failedCommands: number;
    totalRawBytes: number;
    totalFilteredBytes: number;
    totalEstimatedTokensSaved: number;
    avgCompressionRatio: number;
    avgDurationMs: number;
    totalRedactions: number;
    totalRawLines: number;
    totalFilteredLines: number;
    totalRawWords: number;
    totalFilteredWords: number;
    secretTypeBreakdown: Array<{ secretType: string; count: number }>;
    topCommandFamilies: Array<{ family: string; count: number; tokensSaved: number }>;
    topFilters: Array<{ filter: string; count: number }>;
    providerBreakdown: Record<string, { count: number; tokensSaved: number }>;
  } | null;
  particleAcceleratorRecentTraces: Array<{ traceId: string; timestamp: string; provider: string; commandFamily: string; exitCode: number | null; durationMs: number; rawBytes: number; filteredBytes: number; estimatedTokensSaved: number; filterName: string; redactions: number; rulesTriggered?: string[]; rawLines?: number; filteredLines?: number }>;
  particleAcceleratorError: string | null;
  setParticleAcceleratorEnabled: (enabled: boolean) => void;
  setParticleAcceleratorStatus: (status: NonNullable<AppState['particleAcceleratorStatus']>) => void;
  setParticleAcceleratorAggregate: (aggregate: NonNullable<AppState['particleAcceleratorAggregate']>) => void;
  addParticleAcceleratorTrace: (trace: AppState['particleAcceleratorRecentTraces'][number]) => void;
  setParticleAcceleratorRecentTraces: (traces: AppState['particleAcceleratorRecentTraces']) => void;
  setParticleAcceleratorError: (error: string | null) => void;

  // Super Particle Accelerator
  superParticleAcceleratorEnabled: boolean;
  superParticleAcceleratorMode: 'block' | 'audit';
  superParticleAcceleratorStatus: string;
  superParticleAcceleratorAuditEvents: Array<{ id: string; timestamp: string; provider: string; toolName: string; source: string; action: string; reason: string; filePath?: string; findings: Array<{ ruleId: string; type: string; severity: string; confidence: string; valueSha256: string; redactedPreview: string; line?: number }> }>;
  superParticleAcceleratorLastEvent?: { action: string };
  superParticleAcceleratorError?: string;
  superParticleAcceleratorPanelOpen: boolean;
  setSuperParticleAcceleratorPanelOpen: (open: boolean) => void;
  setSuperParticleAcceleratorStatus: (status: string, enabled: boolean, mode: 'block' | 'audit') => void;
  setSuperParticleAcceleratorAuditEvents: (events: AppState['superParticleAcceleratorAuditEvents']) => void;
  setSuperParticleAcceleratorLastEvent: (event: { action: string }) => void;
  setSuperParticleAcceleratorError: (error: string | undefined) => void;

  // Workspace Access Guard
  workspaceAccessGuardEnabled: boolean;
  workspaceAccessGuardMode: 'block' | 'audit';
  workspaceAccessGuardStatus: string;
  workspaceAccessGuardAllowedRoots: WorkspaceAccessAllowedRootView[];
  workspaceAccessGuardOrgPolicyStatus: WorkspaceAccessOrgPolicyStatus | null;
  workspaceAccessGuardAuditEvents: WorkspaceAccessAuditEvent[];
  workspaceAccessGuardTestResult: WorkspaceAccessDecision | null;
  workspaceAccessGuardError: string | null;
  setWorkspaceAccessGuardStatus: (status: { enabled: boolean; mode: 'block' | 'audit'; hookStatus: string }) => void;
  setWorkspaceAccessGuardAllowedRoots: (roots: WorkspaceAccessAllowedRootView[]) => void;
  setWorkspaceAccessGuardOrgPolicyStatus: (status: WorkspaceAccessOrgPolicyStatus) => void;
  setWorkspaceAccessGuardAuditEvents: (events: WorkspaceAccessAuditEvent[]) => void;
  setWorkspaceAccessGuardTestResult: (result: WorkspaceAccessDecision | null) => void;
  setWorkspaceAccessGuardError: (error: string | null) => void;

  reset: () => void;
}

const defaultTextSettings: TextSettings = {
  fontSize: 14,
  fontFamily: '',
};

const initialCost: CostInfo = {
  costUsd: 0,
  totalCostUsd: 0,
  inputTokens: 0,
  outputTokens: 0,
};

const DEFAULT_PROVIDER_CAPABILITIES: ProviderCapabilities = {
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

// --- Session Vitals ---

export type WeatherMood = 'clear' | 'partly-sunny' | 'cloudy' | 'rainy' | 'thunderstorm' | 'rainbow' | 'night' | 'snowflake';
export type PulseRate = 'slow' | 'normal' | 'fast';

export interface WeatherState {
  mood: WeatherMood;
  pulseRate: PulseRate;
}

const initialWeather: WeatherState = { mood: 'night', pulseRate: 'slow' };

/**
 * Multi-dimensional weather: composite score from 4 signals.
 * Each dimension scores 0-1 (higher = worse).
 *   - Error pressure  (30%): errors in recent turns
 *   - Cost velocity   (25%): recent per-turn cost vs session average
 *   - Momentum        (25%): recent turn duration vs session average
 *   - Productivity    (20%): productive categories vs discussion/error
 */
function calculateWeather(turns: TurnRecord[]): WeatherState {
  if (turns.length === 0) return { mood: 'night', pulseRate: 'slow' };

  const recent = turns.slice(-5);
  const recentLen = recent.length;
  const lastTurn = turns[turns.length - 1];
  const secondLast = turns.length > 1 ? turns[turns.length - 2] : null;

  // Rainbow: recovery after error
  if (secondLast?.isError && !lastTurn.isError) {
    return { mood: 'rainbow', pulseRate: 'normal' };
  }

  // 1. Error pressure (0-1)
  const errorScore = recent.filter(t => t.isError).length / recentLen;

  // 2. Cost velocity (0-1): how much recent cost exceeds session average
  const avgCost = turns.reduce((s, t) => s + t.costUsd, 0) / turns.length;
  const recentAvgCost = recent.reduce((s, t) => s + t.costUsd, 0) / recentLen;
  const costRatio = avgCost > 0.0001 ? recentAvgCost / avgCost : 0;
  // 0 when at-or-below average, 1 when 3x average
  const costScore = Math.min(1, Math.max(0, (costRatio - 1) / 2));

  // 3. Momentum (0-1): rising turn duration = worse
  const avgDur = turns.reduce((s, t) => s + t.durationMs, 0) / turns.length;
  const recentAvgDur = recent.reduce((s, t) => s + t.durationMs, 0) / recentLen;
  const durRatio = avgDur > 100 ? recentAvgDur / avgDur : 0;
  const momentumScore = Math.min(1, Math.max(0, (durRatio - 1) / 2));

  // 4. Productivity flow (0-1): low ratio of productive turns = worse
  const productiveCategories = new Set(['code-write', 'research', 'command', 'success', 'skill']);
  const productiveCount = recent.filter(t => productiveCategories.has(t.category)).length;
  const flowScore = 1 - (productiveCount / recentLen);

  // Weighted composite
  const composite = errorScore * 0.30 + costScore * 0.25 + momentumScore * 0.25 + flowScore * 0.20;

  // Map to mood
  let mood: WeatherMood;
  if (composite < 0.15) mood = 'clear';
  else if (composite < 0.30) mood = 'partly-sunny';
  else if (composite < 0.45) mood = 'cloudy';
  else if (composite < 0.60) mood = 'rainy';
  else mood = 'thunderstorm';

  const pulseRate: PulseRate = composite < 0.15 ? 'slow' : composite < 0.45 ? 'normal' : 'fast';

  return { mood, pulseRate };
}

const initialAchievementProfile: AchievementProfilePayload = {
  totalXp: 0,
  level: 1,
  totalAchievements: 0,
  unlockedIds: [],
};

/**
 * Convert current streaming blocks into ContentBlock[] for a finalized message.
 * Falls back to building from streaming state if no server snapshot is available.
 */
function buildContentFromBlocks(blocks: StreamingBlock[]): ContentBlock[] {
  return blocks.map((b): ContentBlock => {
    if (b.type === 'tool_use') {
      let parsedInput: Record<string, unknown> = {};
      if (b.partialJson) {
        try {
          parsedInput = JSON.parse(b.partialJson);
        } catch {
          // Partial JSON that couldn't be parsed - store as raw string
          parsedInput = { _raw: b.partialJson };
        }
      }
      return {
        type: 'tool_use',
        id: b.toolId || '',
        name: b.toolName || '',
        input: parsedInput,
      };
    }
    return { type: 'text', text: b.text };
  });
}

function buildTurnByMessageId(turns: TurnRecord[]): Record<string, TurnRecord> {
  const byId: Record<string, TurnRecord> = {};
  for (const turn of turns) {
    byId[turn.messageId] = turn;
  }
  return byId;
}

export const useAppStore = create<AppState>((set, get) => ({
  // Initial state
  sessionId: null,
  provider: 'claude',
  tabKind: 'chat',
  model: null,
  lastResolvedDefaultModel: null,
  bridgeModelOptions: [],
  selectedProvider: 'claude',
  providerCapabilities: { ...DEFAULT_PROVIDER_CAPABILITIES },
  selectedModel: '',
  selectedClaudeEffort: '' as ClaudeEffortLevel,
  selectedClaudeFastMode: false,
  selectedCodexReasoningEffort: '',
  selectedCodexServiceTier: '',
  codexModelOptions: [],
  isConnected: false,
  isBusy: false,
  lastActivityAt: 0,
  handoffStage: 'idle',
  handoffTargetProvider: null,
  handoffError: null,
  handoffArtifactPath: null,
  handoffManualPrompt: null,
  messages: [],
  compactBoundaries: [],
  streamingMessageId: null,
  streamingBlocks: [],
  lastAssistantSnapshot: null,
  deferredMessages: {},
  silentResumeActive: false,
  hibernationActive: false,
  cost: { ...initialCost },
  lastError: null,
  textSettings: { ...defaultTextSettings },
  typingTheme: 'zen' as const,
  messageColorScheme: 'default' as const,
  pendingFilePaths: null,
  promptHistory: [],
  isResuming: false,
  pendingApproval: null,
  promptHistoryPanelOpen: false,
  projectPromptHistory: [],
  globalPromptHistory: [],
  currentToolActivity: null,
  currentThinkingEffort: null,
  activitySummary: null,
  activitySummaryDismissed: false,
  activitySummaryEnabled: true,
  permissionMode: 'full-access' as const,
  compactingSession: false,
  compactSessionNotice: null,
  gitPushSettings: null,
  gitPushResult: null,
  gitPushConfigPanelOpen: false,
  gitPushRunning: false,
  customSnippetText: '',
  customSnippetConfigPanelOpen: false,
  forkInit: null,
  btwPopup: null,
  btwSession: null,
  mergeAssistant: null,
  mergeConflictFiles: {},
  translationLanguage: 'Hebrew',
  translations: {},
  translatingMessageIds: new Set(),
  showingTranslation: new Set(),
  messageForcedLtr: new Set(),
  translationErrors: {},
  userOriginalTexts: {},
  pendingOriginalText: null,
  summaryModeEnabled: false,
  sessionAnimationIndex: Math.floor(Math.random() * 5),
  sessionToolCount: 0,
  summaryByMessageId: {},
  vpmEnabled: false,
  visualProgressCards: [],
  detailedDiffEnabled: false,
  writeOldContentByToolId: {},
  ultrathinkMode: 'off' as 'off' | 'single' | 'locked',
  goalActive: false,
  goalObjective: '',
  tabLayout: 'horizontal' as 'horizontal' | 'vertical',
  verticalTabRailWidth: null as number | null,
  verticalTabRailResizing: false,
  openTabs: [],
  activeTabId: null,
  tabGroups: [] as WebviewTabGroup[],
  collapsedGroupIds: [] as string[],
  openDocuments: [] as WebviewOpenDocument[],
  vitalsEnabled: false,
  weatherWidgetEnabled: false,
  turnHistory: [],
  turnByMessageId: {},
  weather: { ...initialWeather },
  checkpointState: null,
  checkpointResult: null,
  contextWidgetVisible: true,
  usageWidgetEnabled: false,
  restoreSessionsEnabled: true,
  whatsNewItems: [],
  whatsNewVersion: '',
  claudeRemoteState: null,
  usageStats: [],
  usageFetchedAt: null,
  usageError: undefined,
  usageLimit: { active: false, resetAtMs: null, resetDisplay: '', rawMessage: null },
  usageQueuedPrompt: { queued: false, scheduledSendAtMs: null, summary: null },
  scheduledMessage: { scheduled: false, text: null, scheduledAtMs: null, summary: null },
  scheduleMessageEnabled: false,
  scheduleMessageAtMs: null,
  achievementsEnabled: true,
  achievementsSound: false,
  achievementLanguage: (() => {
    try {
      const stored = localStorage.getItem('claui-achievement-lang');
      if (stored === 'he' || stored === 'en') return stored;
    } catch { /* webview localStorage may not be available */ }
    return 'en' as AchievementLang;
  })(),
  achievementProfile: { ...initialAchievementProfile },
  achievementGoals: [],
  achievementToasts: [],
  achievementPanelOpen: false,
  sessionRecap: null,
  communityPanelOpen: false,
  githubSyncStatus: null,
  communityFriends: [],
  friendActionPending: false,
  adventureEnabled: false,
  adventureBeats: [],
  dashboardOpen: false,
  helpPanelOpen: false,
  pendingTurnSemanticsByMessageId: {},
  isEnhancing: false,
  autoEnhanceEnabled: false,
  enhancerModel: 'claude-sonnet-4-6',
  enhancerPopoverOpen: false,
  enhanceComparisonData: null,
  babelFishEnabled: false,
  isTranslatingPrompt: false,
  promptTranslateEnabled: false,
  autoTranslateEnabled: false,
  sendSettingsPopoverOpen: false,
  turnAnalysisEnabled: true,
  analysisModel: 'claude-haiku-4-5-20251001',
  sessionMetadata: null,
  mcpPanelOpen: false,
  mcpSelectedTab: 'session',
  mcpInventory: [],
  mcpPendingMutations: [],
  mcpPendingRestartCount: 0,
  mcpLoading: false,
  mcpLastError: null,
  mcpLastOperation: null,
  mcpConfigPaths: null,
  mcpTemplates: [],
  mcpDiffPreview: null,
  projectSessions: [],
  projectDashboardMode: 'session',
  memorySnapshots: [],
  memoryStreamError: null,
  sessionActivityStarted: false,
  sessionActivityElapsedMs: 0,
  sessionActivityRunningSinceMs: null,

  // API Key
  hasApiKey: false,
  maskedApiKey: '',
  setApiKeySetting: (hasKey, maskedKey) => set({ hasApiKey: hasKey, maskedApiKey: maskedKey }),
  claudeAuthLoggedIn: false,
  claudeAuthEmail: '',
  claudeAuthSubscriptionType: '',
  setClaudeAuthStatus: (loggedIn, email, subscriptionType) =>
    set({
      claudeAuthLoggedIn: loggedIn,
      claudeAuthEmail: email,
      claudeAuthSubscriptionType: subscriptionType,
    }),

  // Agent Teams
  teamActive: false,
  teamName: null,
  teamConfig: null,
  teamTasks: [],
  teamAgentStatuses: {},
  teamRecentMessages: [],
  teamPanelOpen: false,
  teamPanelActiveTab: 'topology',
  setTeamState: (teamState) => set({
    teamActive: true,
    teamName: teamState.teamName,
    teamConfig: teamState.config,
    teamTasks: teamState.tasks,
    teamAgentStatuses: teamState.agentStatuses,
    teamRecentMessages: teamState.recentMessages,
  }),
  setTeamActive: (active, teamName) => set({
    teamActive: active,
    ...(teamName ? { teamName } : {}),
  }),
  setTeamPanelOpen: (open) => set({ teamPanelOpen: open }),
  clearTeamState: () => set({
    teamActive: false,
    teamName: null,
    teamConfig: null,
    teamTasks: [],
    teamAgentStatuses: {},
    teamRecentMessages: [],
    teamPanelOpen: false,
    teamPanelActiveTab: 'topology',
  }),

  // Codex Consultation
  codexConsultPanelOpen: false,
  setCodexConsultPanelOpen: (open) => set({ codexConsultPanelOpen: open }),

  // Council settings panel
  councilSettingsOpen: false,
  setCouncilSettingsOpen: (open) => set({ councilSettingsOpen: open }),
  councilSettings: null,
  councilDetected: null,
  setCouncilSettingsData: (settings, detected) => set({ councilSettings: settings, councilDetected: detected }),

  // Review Loop
  reviewLoopPanelOpen: false,
  reviewLoopRunning: false,
  reviewLoopPhase: 'idle',
  reviewLoopRound: 0,
  reviewLoopMaxRounds: 0,
  reviewLoopTranscript: [],
  setReviewLoopPanelOpen: (open) => set({ reviewLoopPanelOpen: open }),
  applyReviewLoopEvent: (event) =>
    set((state) => {
      // The first status of a run ('awaiting-handover', round 1) starts a fresh
      // transcript, so auto-started runs don't accumulate on top of an old one.
      const isFreshRun =
        event.kind === 'status' && event.phase === 'awaiting-handover' && event.round === 1;
      const transcript = [...(isFreshRun ? [] : state.reviewLoopTranscript), event];
      if (event.kind === 'status') {
        const terminal = ['idle', 'approved', 'stopped', 'max-rounds', 'error'];
        return {
          reviewLoopTranscript: transcript,
          reviewLoopPhase: event.phase,
          reviewLoopRound: event.round,
          reviewLoopMaxRounds: event.maxRounds,
          reviewLoopRunning: !terminal.includes(event.phase),
          reviewLoopPanelOpen: true,
        };
      }
      return { reviewLoopTranscript: transcript, reviewLoopPanelOpen: true };
    }),
  resetReviewLoop: () =>
    set({
      reviewLoopRunning: false,
      reviewLoopPhase: 'idle',
      reviewLoopRound: 0,
      reviewLoopMaxRounds: 0,
      reviewLoopTranscript: [],
    }),
  reviewLoopAutoStart: false,
  setReviewLoopAutoStart: (enabled) => set({ reviewLoopAutoStart: enabled }),
  autoContinueOnLimit: false,
  setAutoContinueOnLimit: (enabled) => set({ autoContinueOnLimit: enabled }),
  reviewLoopMaxRoundsSetting: 5,
  setReviewLoopMaxRoundsSetting: (value) => set({ reviewLoopMaxRoundsSetting: value }),
  reviewLoopSessionEnabled: true,
  setReviewLoopSessionEnabled: (enabled) => set({ reviewLoopSessionEnabled: enabled }),

  // Worktree dashboard
  worktreePanelOpen: false,
  worktreeList: [],
  worktreeIsGitRepo: false,
  worktreeActionResult: null,
  mergeBranches: [],
  mergePreview: null,
  mergeResult: null,
  mergeDefaults: null,
  setWorktreePanelOpen: (open) => set({ worktreePanelOpen: open }),

  // Slash command browser modal
  slashBrowserOpen: false,
  setSlashBrowserOpen: (open) => set({ slashBrowserOpen: open }),
  setWorktreeList: (worktrees, isGitRepo) =>
    set({ worktreeList: worktrees, worktreeIsGitRepo: isGitRepo }),
  setWorktreeActionResult: (result) => set({ worktreeActionResult: result }),
  setMergeBranches: (branches) => set({ mergeBranches: branches }),
  setMergePreview: (preview) => set({ mergePreview: preview }),
  setMergeResult: (result) => set({ mergeResult: result }),
  setMergeDefaults: (defaults) => set({ mergeDefaults: defaults }),

  // Session worktree indicator
  sessionWorktree: null,
  setSessionWorktree: (worktree) => set({ sessionWorktree: worktree }),

  // Active Skill indicator (accumulated across session)
  sessionSkills: [],
  addSessionSkill: (name) => set((state) => {
    if (state.sessionSkills.includes(name)) return state;
    return { sessionSkills: [...state.sessionSkills, name] };
  }),

  // Skill Generation
  skillGenEnabled: true,
  skillGenThreshold: 30,
  skillGenPendingDocs: 0,
  skillGenRunStatus: 'idle' as SkillGenRunStatus,
  skillGenProgress: 0,
  skillGenProgressLabel: '',
  skillGenLastRun: null,
  skillGenHistory: [],
  skillGenPanelOpen: false,
  skillGenShowInfo: false,
  skillGenOnboardingSeen: false,

  // Bug Report
  bugReportPanelOpen: false,
  bugReportMode: 'quick' as 'quick' | 'ai',
  bugReportPhase: 'idle' as 'idle' | 'collecting' | 'ready' | 'sending' | 'sent' | 'error',
  bugReportDiagSummary: null,
  bugReportChatMessages: [],
  bugReportChatLoading: false,
  bugReportPreviewFiles: [],
  bugReportError: null,
  bugReportContext: null,
  ...initialSecretProtectionUiState,
  ...initialAuditUiState,
  setBugReportPanelOpen: (open) => set({ bugReportPanelOpen: open }),
  setBugReportMode: (mode) => set({ bugReportMode: mode }),
  setBugReportContext: (context) => set({ bugReportContext: context }),
  bugReportReset: () => set({
    bugReportPanelOpen: false,
    bugReportMode: 'quick' as 'quick' | 'ai',
    bugReportPhase: 'idle' as 'idle' | 'collecting' | 'ready' | 'sending' | 'sent' | 'error',
    bugReportDiagSummary: null,
    bugReportChatMessages: [],
    bugReportChatLoading: false,
    bugReportPreviewFiles: [],
    bugReportError: null,
    bugReportContext: null,
  }),

  setSecretProtectionStatus: (status) => set((state) => ({
    secretProtectionEnabled: status.enabled,
    secretProtectionSettings: status.settings,
    secretProtectionAuditCount: status.auditCount,
    secretProtectionLastEvent: status.lastEvent,
    secretProtectionAuditEvents: prependAuditEvent(state.secretProtectionAuditEvents, status.lastEvent),
    secretProtectionAuditError: null,
  })),
  setSecretProtectionPanelOpen: (open, tab) => set({
    secretProtectionPanelOpen: open,
    ...(tab ? { secretProtectionPanelTab: tab } : {}),
  }),
  setSecretProtectionPanelTab: (tab) => set({ secretProtectionPanelTab: tab }),
  setSecretProtectionAuditEvents: (events) => set({
    secretProtectionAuditEvents: events,
    secretProtectionAuditLoading: false,
    secretProtectionAuditError: null,
  }),
  setSecretProtectionAuditLoading: (loading) => set({ secretProtectionAuditLoading: loading }),
  setSecretProtectionAuditError: (error) => set({
    secretProtectionAuditError: error,
    secretProtectionAuditLoading: false,
  }),
  setSecretProtectionComplianceReport: (report) => set({ secretProtectionComplianceReport: report }),

  // Token-Usage Ratio
  tokenRatioSamples: [],
  tokenRatioSummaries: [],
  tokenRatioGlobalTurnCount: 0,
  tokenRatioCumulativeTokens: null,
  tokenRatioCumulativeWeightedTokens: null,
  setTokenRatioData: (samples, summaries, globalTurnCount, cumulativeTokens, cumulativeWeightedTokens) =>
    set({ tokenRatioSamples: samples, tokenRatioSummaries: summaries, tokenRatioGlobalTurnCount: globalTurnCount, tokenRatioCumulativeTokens: cumulativeTokens, tokenRatioCumulativeWeightedTokens: cumulativeWeightedTokens }),

  // Chat Search
  chatSearchOpen: false,
  chatSearchQuery: '',
  chatSearchScope: 'session' as 'session' | 'project',
  chatSearchMatchIds: [],
  chatSearchCurrentIndex: -1,
  chatSearchProjectResults: [],
  chatSearchProjectLoading: false,
  chatSearchProjectRequestId: 0,

  // Workstream Map
  workstreamMapOpen: false,
  workstreamMapZoom: 'project' as 'portfolio' | 'project' | 'workstream' | 'station_detail',
  workstreamMapData: null,
  userPortfolioData: null,
  portfolioCurrentWorkspacePath: '',
  cachedViewProject: null,
  focusedWorkstreamId: null,
  selectedStationId: null,
  currentStateLayerEnabled: true,
  resumeViewEnabled: false,
  planOverlayEnabled: false,
  resolveModeEnabled: false,
  workstreamMapFilters: {
    statuses: [],
    types: [],
    showInactive: false,
    showLowConfidence: false,
    showLowImportanceStations: false,
  },
  hoveredEntityId: null,
  workstreamMapClassifying: false,
  workstreamMapClassifyProgress: 0,
  workstreamMapClassifyPhase: '',
  workstreamMapError: null,
  workstreamResumeState: null,

  setWorkstreamMapOpen: (open) => set(open ? { workstreamMapOpen: true } : { workstreamMapOpen: false, cachedViewProject: null }),
  setWorkstreamMapZoom: (zoom) => set({ workstreamMapZoom: zoom }),
  setWorkstreamMapData: (data) => set({ workstreamMapData: data }),
  setUserPortfolioData: (data, currentWorkspacePath) => set((state) => ({
    userPortfolioData: data,
    portfolioCurrentWorkspacePath: currentWorkspacePath ?? state.portfolioCurrentWorkspacePath,
  })),
  setCachedViewProject: (project) => set({ cachedViewProject: project }),
  setFocusedWorkstreamId: (id) => set({
    focusedWorkstreamId: id,
    workstreamMapZoom: id ? 'workstream' : 'project',
    selectedStationId: null,
  }),
  setSelectedStationId: (id) => set((state) => ({
    selectedStationId: id,
    workstreamMapZoom: id ? 'station_detail' : state.focusedWorkstreamId ? 'workstream' : 'project',
  })),
  setCurrentStateLayerEnabled: (enabled) => set({ currentStateLayerEnabled: enabled }),
  setResumeViewEnabled: (enabled) => set({ resumeViewEnabled: enabled }),
  setPlanOverlayEnabled: (enabled) => set({ planOverlayEnabled: enabled }),
  setResolveModeEnabled: (enabled) => set({ resolveModeEnabled: enabled }),
  setWorkstreamMapFilters: (filters) => set((state) => ({
    workstreamMapFilters: { ...state.workstreamMapFilters, ...filters },
  })),
  setHoveredEntityId: (id) => set({ hoveredEntityId: id }),
  setWorkstreamMapClassifying: (classifying, progress, phase) => set({
    workstreamMapClassifying: classifying,
    workstreamMapClassifyProgress: progress ?? 0,
    workstreamMapClassifyPhase: phase ?? '',
  }),
  setWorkstreamMapError: (error) => set({ workstreamMapError: error }),
  setWorkstreamResumeState: (resumeState) => set({
    workstreamResumeState: resumeState,
    resumeViewEnabled: !!resumeState,
  }),

  // Image Lightbox
  lightboxImageSrc: null,
  setLightboxImageSrc: (src) => set({ lightboxImageSrc: src }),
  lightboxOnSave: null,
  setLightboxOnSave: (cb) => set({ lightboxOnSave: cb }),

  // Actions
  setSession: (sessionId, model, tabKind) =>
    set((state) => {
      const isPendingToRealTransition =
        state.sessionId === 'pending' &&
        sessionId !== 'pending' &&
        !!sessionId;
      const isBrandNewSession =
        !state.isConnected ||
        (!isPendingToRealTransition &&
          state.sessionId !== null &&
          state.sessionId !== sessionId);
      return {
        sessionId,
        model: model || (isBrandNewSession ? null : state.model),
        ...(tabKind ? { tabKind } : {}),
        isConnected: true,
        lastError: null,
        sessionRecap: null,
        // Session connected: show clear sky (not night/idle) even before first turn completes
        ...(isBrandNewSession
          ? {
            sessionActivityStarted: false,
            sessionActivityElapsedMs: 0,
            sessionActivityRunningSinceMs: null,
            weather: { mood: 'clear' as WeatherMood, pulseRate: 'slow' as PulseRate },
            visualProgressCards: [],
          }
          : {}),
      };
    }),

  setTabKind: (kind) => set({ tabKind: kind }),

  endSession: (_reason) =>
    set((state) => {
      const now = Date.now();
      const finalElapsed = state.sessionActivityRunningSinceMs
        ? state.sessionActivityElapsedMs + (now - state.sessionActivityRunningSinceMs)
        : state.sessionActivityElapsedMs;
      return {
        isConnected: false,
        isBusy: false,
        streamingMessageId: null,
        streamingBlocks: [],
        lastAssistantSnapshot: null,
        pendingApproval: null,
        currentToolActivity: null,
        currentThinkingEffort: null,
        activitySummary: null,
        activitySummaryDismissed: false,
        sessionSkills: [],
        sessionActivityElapsedMs: finalElapsed,
        sessionActivityRunningSinceMs: null,
        weather: { mood: 'night' as WeatherMood, pulseRate: 'slow' as PulseRate },
        lastActivityAt: 0,
        handoffStage: 'idle' as HandoffStage,
        handoffTargetProvider: null,
        handoffError: null,
        handoffArtifactPath: null,
        handoffManualPrompt: null,
        usageLimit: { active: false, resetAtMs: null, resetDisplay: '', rawMessage: null },
        usageQueuedPrompt: { queued: false, scheduledSendAtMs: null, summary: null },
        scheduledMessage: { scheduled: false, text: null, scheduledAtMs: null, summary: null },
        scheduleMessageEnabled: false,
        scheduleMessageAtMs: null,
        // Clear team state when the session ends - teammates die with the session
        teamActive: false,
        teamName: null,
        teamConfig: null,
        teamTasks: [],
        teamAgentStatuses: {},
        teamRecentMessages: [],
        teamPanelOpen: false,
      };
    }),

  addUserMessage: (content, source = 'input', dlpMetadata) => {
    // Normalize content: CLI may send a plain string instead of ContentBlock[]
    const normalizedContent: ContentBlock[] = typeof content === 'string'
      ? [{ type: 'text', text: content }]
      : Array.isArray(content)
        ? content
        : [{ type: 'text', text: String(content) }];

    // Filter out tool_result blocks - these are API-internal messages
    // (tool results sent back to Claude as user-role), not actual user input.
    // They should not appear as "You" messages in the chat UI.
    const userVisibleContent = normalizedContent.filter(
      (block) => block.type !== 'tool_result'
    );

    // Skip entirely if no user-visible content remains
    if (userVisibleContent.length === 0) {
      return;
    }

    // Deduplicate: search recent messages (not just the last one) for a user
    // message with matching text.  The optimistic display adds the user message
    // immediately, but the CLI echo can arrive *after* assistant events
    // (messageStart, textDelta, messageStop) have already been appended,
    // so checking only the very last message is insufficient.
    // The 15-second window is generous enough to cover slow CLI echoes while
    // still allowing legitimate repeated messages sent minutes apart.
    const DEDUP_WINDOW_MS = 15_000;
    const state = get();
    const now = Date.now();
    const newText = userVisibleContent
      .filter((b) => b.type === 'text')
      .map((b) => b.text || '')
      .join('');

    for (let i = state.messages.length - 1; i >= 0; i--) {
      const msg = state.messages[i];
      if (now - msg.timestamp >= DEDUP_WINDOW_MS) break;
      if (msg.role !== 'user') continue;
      const existingText = msg.content
        .filter((b) => b.type === 'text')
        .map((b) => b.text || '')
        .join('');
      if (newText === existingText) {
        return; // duplicate — suppress
      }
    }

    const messageId = `user-${Date.now()}`;
    const pending = get().pendingOriginalText;

    set((s) => {
      const updates: Partial<AppState> = {
        messages: [
          ...s.messages,
          {
            id: messageId,
            role: 'user' as const,
            content: userVisibleContent,
            timestamp: Date.now(),
            source,
            ...dlpMetadata,
          },
        ],
      };
      // If there's a pending original text from Babel Fish translation, associate it
      if (pending) {
        updates.userOriginalTexts = { ...s.userOriginalTexts, [messageId]: pending };
        updates.pendingOriginalText = null;
      }
      return updates;
    });
  },

  /**
   * Append CLI-injected synthetic content (skill body, sub-agent dispatch
   * context, system reminders) as an assistant-role message. The CLI emits
   * these as `type: "user"` envelopes with isMeta=true, but they are NOT
   * user input -- they are content surfaced as part of Claude's tool flow.
   * Stored as a discrete assistant message so it never collides with the
   * streaming-message merge logic in addAssistantMessage.
   */
  addInjectedAssistantContent: (content) => {
    const normalizedContent: ContentBlock[] = Array.isArray(content)
      ? content
      : [{ type: 'text', text: String(content) }];
    if (normalizedContent.length === 0) return;
    const messageId = `synthetic-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    set((s) => ({
      messages: [
        ...s.messages,
        {
          id: messageId,
          role: 'assistant' as const,
          content: normalizedContent,
          timestamp: Date.now(),
          synthetic: true,
        },
      ],
    }));
  },

  /**
   * Add a complete assistant message directly to the messages array.
   * Used for replayed messages during session resume (no streaming pipeline).
   */
  addAssistantMessage: (messageId, content, model, thinkingEffort?, dlpMetadata?) => {
    // Normalize content defensively
    const normalizedContent: ContentBlock[] = Array.isArray(content)
      ? content
      : [{ type: 'text', text: String(content) }];

    const newMessage: ChatMessage = {
      id: messageId,
      role: 'assistant',
      content: normalizedContent,
      model,
      timestamp: Date.now(),
      thinkingEffort: thinkingEffort || get().currentThinkingEffort || undefined,
      ...dlpMetadata,
    };

    set((state) => {
      // Upsert: replace if same ID exists, otherwise append
      const existingIndex = state.messages.findIndex((m) => m.id === messageId);
      if (existingIndex >= 0) {
        // Guard: with --include-partial-messages, the CLI sends incremental
        // assistantMessage events (each containing only the most recently
        // completed block). Once a message is finalized by the streaming
        // pipeline (finalizeStreamingMessage), it has the complete, authoritative
        // content. Any subsequent assistantMessage event is a partial snapshot
        // that must not overwrite the finalized message.
        //
        // Rule: if the existing finalized message has any tool_use blocks,
        // treat it as authoritative and skip ALL replacement attempts.
        // The streaming pipeline (finalizeStreamingMessage) is the only
        // correct source for messages containing tool_use blocks.
        const existing = state.messages[existingIndex];
        const existingContent = Array.isArray(existing.content) ? existing.content : [];
        const existingHasToolUse = existingContent.some((b: ContentBlock) => b.type === 'tool_use');
        if (existingHasToolUse) {
          return {};
        }
        const updatedMessages = [...state.messages];
        updatedMessages[existingIndex] = newMessage;
        return { messages: updatedMessages };
      }
      return { messages: [...state.messages, newMessage] };
    });
  },

  /**
   * Called when a new assistant message starts streaming (messageStart event).
   * If there was a previous streaming message, finalize it first.
   */
  handleMessageStart: (messageId, _model) => {
    const state = get();

    // If we were streaming a different message, finalize it first
    if (state.streamingMessageId && state.streamingMessageId !== messageId && state.streamingBlocks.length > 0) {
      // Finalize previous message
      get().finalizeStreamingMessage();
    }

    // Start fresh for the new message
    set({
      streamingMessageId: messageId,
      streamingBlocks: [],
      lastAssistantSnapshot: null,
      currentThinkingEffort: null,
    });
  },

  appendStreamingText: (messageId, blockIndex, text) =>
    set((state) => {
      const existingBlock = state.streamingBlocks.find(
        (b) => b.blockIndex === blockIndex
      );

      let updatedBlocks: StreamingBlock[];
      if (existingBlock) {
        updatedBlocks = state.streamingBlocks.map((b) =>
          b.blockIndex === blockIndex
            ? { ...b, text: b.text + text }
            : b
        );
      } else {
        updatedBlocks = [
          ...state.streamingBlocks,
          { blockIndex, type: 'text', text },
        ];
      }

      return {
        streamingMessageId: messageId,
        streamingBlocks: updatedBlocks,
      };
    }),

  startToolUse: (messageId, blockIndex, toolName, toolId) =>
    set((state) => ({
      streamingMessageId: messageId,
      streamingBlocks: [
        ...state.streamingBlocks,
        {
          blockIndex,
          type: 'tool_use',
          text: '',
          toolName,
          toolId,
          partialJson: '',
        },
      ],
    })),

  appendToolInput: (_messageId, blockIndex, partialJson) =>
    set((state) => ({
      streamingBlocks: state.streamingBlocks.map((b) =>
        b.blockIndex === blockIndex
          ? { ...b, partialJson: (b.partialJson || '') + partialJson }
          : b
      ),
    })),

  /**
   * Store the latest assistant snapshot from the server.
   * This is NOT added to the messages array - it's used as the authoritative
   * content when the message is finalized (on messageStop or result).
   */
  updateAssistantSnapshot: (messageId, content, model, dlpMetadata) =>
    set({ lastAssistantSnapshot: { messageId, content, model, dlpMetadata } }),

  /**
   * Convert current streaming state into a finalized ChatMessage.
   * Prefer accumulated streaming blocks because they are the complete picture.
   * If Claude ends a message without any streamed blocks, fall back to the
   * last assistant snapshot so text-only replies are not dropped from history.
   */
  finalizeStreamingMessage: () => {
    const state = get();
    const snapshot = state.lastAssistantSnapshot;
    const hasStreamingBlocks = state.streamingBlocks.length > 0;
    const canUseSnapshotOnly =
      !hasStreamingBlocks &&
      snapshot?.messageId === state.streamingMessageId &&
      Array.isArray(snapshot.content) &&
      snapshot.content.length > 0;

    console.error('[FINALIZE] called', {
      streamingMessageId: state.streamingMessageId,
      streamingBlocksLength: state.streamingBlocks.length,
      streamingBlockTypes: state.streamingBlocks.map(b => `${b.type}[${b.blockIndex}]`),
      currentMessagesCount: state.messages.length,
      snapshotMessageId: snapshot?.messageId,
      canUseSnapshotOnly,
    });

    if (!state.streamingMessageId || (!hasStreamingBlocks && !canUseSnapshotOnly)) {
      console.error('[FINALIZE] SKIPPED - nothing to finalize');
      return;
    }

    const content = hasStreamingBlocks
      ? buildContentFromBlocks(state.streamingBlocks)
      : snapshot!.content;
    const model = snapshot?.messageId === state.streamingMessageId
      ? snapshot.model
      : undefined;

    console.error('[FINALIZE] built content', {
      contentLength: content.length,
      contentTypes: content.map(b => b.type),
      textPreview: content.filter(b => b.type === 'text').map(b => (b.text || '').slice(0, 50)),
    });

    const newMessage: ChatMessage = {
      id: state.streamingMessageId,
      role: 'assistant',
      content,
      model,
      timestamp: Date.now(),
      thinkingEffort: state.currentThinkingEffort || undefined,
      ...snapshot?.dlpMetadata,
    };

    // Upsert into messages (in case the same message ID was already finalized)
    const existingIndex = state.messages.findIndex(
      (m) => m.id === state.streamingMessageId
    );

    let updatedMessages: ChatMessage[];
    if (existingIndex >= 0) {
      updatedMessages = [...state.messages];
      updatedMessages[existingIndex] = newMessage;
    } else {
      updatedMessages = [...state.messages, newMessage];
    }

    console.error('[FINALIZE] setting messages', {
      newMessagesCount: updatedMessages.length,
      allIds: updatedMessages.map(m => `${m.role}:${m.id.slice(0,10)}`),
    });

    set({
      messages: updatedMessages,
      streamingMessageId: null,
      streamingBlocks: [],
      lastAssistantSnapshot: null,
      currentThinkingEffort: null,
    });
  },

  /**
   * Called when the turn is complete (result event).
   * Finalizes any remaining streaming message and clears streaming state.
   */
  clearStreaming: () => {
    // Finalize first if there's an in-progress message
    get().finalizeStreamingMessage();
    set({
      streamingMessageId: null,
      streamingBlocks: [],
      lastAssistantSnapshot: null,
      isResuming: false,
      currentToolActivity: null,
      // sessionSkills intentionally NOT reset here - pills persist across turns
    });
  },

  /**
   * Silent crash resume: assistant turn was cut off mid-stream by a CLI crash.
   * Finalize whatever streaming bubble exists for `messageId` (if any) and mark
   * it `interrupted` so the bubble renders a muted "(message ended unexpectedly)" footer.
   *
   * Falls back to finalizing whatever is currently streaming if `messageId` is null
   * (defensive — the extension occasionally lacks the id when message_start was never seen).
   */
  markStreamingMessageInterrupted: (messageId) => {
    const state = get();
    const targetId = messageId ?? state.streamingMessageId;
    if (!targetId) {
      // No streaming in progress and no id provided — nothing to do.
      return;
    }

    // Finalize the streaming bubble first so the partial content lands in messages[].
    if (state.streamingMessageId === targetId) {
      get().finalizeStreamingMessage();
    }

    // Mark the now-finalized bubble (or a pre-existing one) as interrupted.
    set((s) => ({
      messages: s.messages.map((m) =>
        m.id === targetId && m.role === 'assistant' ? { ...m, interrupted: true } : m,
      ),
      // Make sure no streaming spinner remains.
      streamingMessageId: s.streamingMessageId === targetId ? null : s.streamingMessageId,
      streamingBlocks: s.streamingMessageId === targetId ? [] : s.streamingBlocks,
      lastAssistantSnapshot:
        s.lastAssistantSnapshot?.messageId === targetId ? null : s.lastAssistantSnapshot,
      isBusy: false,
    }));
  },

  /** Silent crash resume: record a deferred user prompt awaiting delivery. */
  recordDeferredMessage: (id, text) =>
    set((s) => ({
      deferredMessages: { ...s.deferredMessages, [id]: { text, addedAt: Date.now() } },
    })),

  /** Silent crash resume: deferred prompt was successfully delivered to the resumed CLI. */
  clearDeferredMessage: (id) =>
    set((s) => {
      if (!(id in s.deferredMessages)) return {};
      const next = { ...s.deferredMessages };
      delete next[id];
      return { deferredMessages: next };
    }),

  /** Silent crash resume: deferred prompt could not be delivered. Drop the optimistic
   *  user bubble (if still findable by text) and let the input area pick up the
   *  text via a window event. */
  failDeferredMessage: (id, text, _reason) => {
    set((s) => {
      const next = { ...s.deferredMessages };
      delete next[id];
      // Remove the most recent matching user message (added in the last 30s) so
      // the user's input is not duplicated when they re-send.
      const cutoff = Date.now() - 30_000;
      const idx = (() => {
        for (let i = s.messages.length - 1; i >= 0; i--) {
          const m = s.messages[i];
          if (m.role !== 'user') continue;
          if (m.timestamp < cutoff) break;
          const blockText =
            (m.content || [])
              .filter((b: ContentBlock) => b.type === 'text')
              .map((b) => (b as { type: 'text'; text: string }).text)
              .join('\n')
              .trim();
          if (blockText === text.trim()) return i;
        }
        return -1;
      })();
      if (idx === -1) {
        return { deferredMessages: next, silentResumeActive: false };
      }
      const updated = [...s.messages];
      updated.splice(idx, 1);
      return {
        deferredMessages: next,
        messages: updated,
        silentResumeActive: false,
      };
    });
    // Hand the text back to the input area via a window event (keeps the
    // InputArea component decoupled from this action).
    try {
      window.dispatchEvent(new CustomEvent('silent-resume-restore-input', { detail: text }));
    } catch {
      /* non-DOM environment (tests) */
    }
  },

  /** Silent crash resume: toggle the "(reconnecting...)" hint in the input area. */
  setSilentResumeActive: (active) => set({ silentResumeActive: active }),

  /** Tab hibernation: toggle the "sleeping" banner in the input area. */
  setHibernationActive: (active) => set({ hibernationActive: active }),

  setBusy: (busy) =>
    set((state) => {
      const now = Date.now();
      if (!state.sessionActivityStarted) {
        return busy
          ? { isBusy: true, lastActivityAt: now }
          : { isBusy: false };
      }

      if (busy && state.sessionActivityRunningSinceMs === null) {
        return {
          isBusy: true,
          sessionActivityRunningSinceMs: now,
          lastActivityAt: now,
        };
      }

      if (busy) {
        return { isBusy: true, lastActivityAt: now };
      }

      if (!busy && state.sessionActivityRunningSinceMs !== null) {
        return {
          isBusy: false,
          currentToolActivity: null,
          sessionActivityElapsedMs: state.sessionActivityElapsedMs + (now - state.sessionActivityRunningSinceMs),
          sessionActivityRunningSinceMs: null,
        };
      }

      return { isBusy: busy, ...(!busy ? { currentToolActivity: null } : {}) };
    }),

  setHandoffProgress: (progress) =>
    set(() => ({
      handoffStage: progress.stage,
      handoffTargetProvider: progress.targetProvider,
      handoffError: progress.error ?? null,
      handoffArtifactPath: progress.artifactPath ?? null,
      handoffManualPrompt: progress.manualPrompt ?? null,
    })),

  clearHandoffProgress: () =>
    set({
      handoffStage: 'idle',
      handoffTargetProvider: null,
      handoffError: null,
      handoffArtifactPath: null,
      handoffManualPrompt: null,
    }),

  markActivity: () => set({ lastActivityAt: Date.now() }),

  updateCost: (cost) => set({ cost }),

  setError: (message) => set({ lastError: message }),

  setPendingFilePaths: (paths) => set({ pendingFilePaths: paths }),

  addToPromptHistory: (prompt) =>
    set((state) => {
      // Avoid consecutive duplicates
      if (state.promptHistory.length > 0 && state.promptHistory[state.promptHistory.length - 1] === prompt) {
        return state;
      }
      // Keep last 50 prompts
      const updated = [...state.promptHistory, prompt];
      if (updated.length > 50) updated.shift();
      return { promptHistory: updated };
    }),

  setTextSettings: (settings) =>
    set((state) => ({
      textSettings: { ...state.textSettings, ...settings },
    })),

  setTypingTheme: (theme) => set({ typingTheme: theme }),

  setMessageColorScheme: (scheme) => set({ messageColorScheme: scheme }),

  setProvider: (provider) => set((state) => ({
    provider,
    ...(provider !== 'claude'
      ? {
        usageLimit: { active: false, resetAtMs: null, resetDisplay: '', rawMessage: null },
        usageQueuedPrompt: { queued: false, scheduledSendAtMs: null, summary: null },
        scheduledMessage: { scheduled: false, text: null, scheduledAtMs: null, summary: null },
        scheduleMessageEnabled: false,
        scheduleMessageAtMs: null,
      }
      : {}),
  })),

  setSelectedProvider: (provider) => set({ selectedProvider: provider }),

  setProviderCapabilities: (providerCapabilities) => set({ providerCapabilities }),

  setResuming: (resuming) => set({ isResuming: resuming }),

  setSelectedModel: (model) => set({ selectedModel: model }),

  setLastResolvedDefaultModel: (model) => set({ lastResolvedDefaultModel: model }),

  setBridgeModelOptions: (options) => set({ bridgeModelOptions: options }),

  setSelectedClaudeEffort: (effort) => set({ selectedClaudeEffort: effort }),

  setSelectedClaudeFastMode: (fastMode) => set({ selectedClaudeFastMode: fastMode }),

  setSelectedCodexReasoningEffort: (effort) => set({ selectedCodexReasoningEffort: effort }),

  setSelectedCodexServiceTier: (serviceTier) => set({ selectedCodexServiceTier: serviceTier }),

  setCodexModelOptions: (options) => set({ codexModelOptions: options }),

  setPendingApproval: (approval) => set({ pendingApproval: approval }),

  truncateFromMessage: (messageId) =>
    set((state) => {
      const index = state.messages.findIndex((m) => m.id === messageId);
      if (index < 0) return state;
      // Keep messages before the target, discard target and everything after
      const retainedMessages = state.messages.slice(0, index);
      const retainedAssistantIds = new Set(
        retainedMessages
          .filter((m) => m.role === 'assistant')
          .map((m) => m.id)
      );
      const retainedTurns = state.turnHistory
        .filter((turn) => retainedAssistantIds.has(turn.messageId))
        .map((turn, turnIndex) => ({ ...turn, turnIndex }));
      // Drop compact dividers whose anchor message was truncated away; keep
      // null-anchored ones (they render at the end).
      const retainedMessageIds = new Set(retainedMessages.map((m) => m.id));
      const retainedBoundaries = state.compactBoundaries.filter(
        (b) => b.afterMessageId === null || retainedMessageIds.has(b.afterMessageId)
      );
      return {
        messages: retainedMessages,
        turnHistory: retainedTurns,
        turnByMessageId: buildTurnByMessageId(retainedTurns),
        weather: calculateWeather(retainedTurns),
        checkpointState: null,
        checkpointResult: null,
        compactBoundaries: retainedBoundaries,
      };
    }),

  beginManualCompact: () =>
    set((state) => {
      // One pending marker at a time; avoid stacking spinners on double-send.
      if (state.compactBoundaries.some((b) => b.status === 'pending')) return {};
      const lastId = state.messages.length
        ? state.messages[state.messages.length - 1].id
        : null;
      const marker: CompactBoundaryMarker = {
        id: `compact-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        afterMessageId: lastId,
        status: 'pending',
        trigger: 'manual',
        timestamp: Date.now(),
      };
      return { compactBoundaries: [...state.compactBoundaries, marker] };
    }),

  resolveCompactBoundary: ({ trigger, preTokens }) =>
    set((state) => {
      const pendingIdx = state.compactBoundaries.findIndex((b) => b.status === 'pending');
      if (pendingIdx >= 0) {
        const next = state.compactBoundaries.slice();
        next[pendingIdx] = { ...next[pendingIdx], status: 'done', trigger, preTokens };
        return { compactBoundaries: next };
      }
      // Auto-compact (or a manual one whose spinner already timed out): add a
      // fresh done marker anchored at the current end of the transcript.
      const lastId = state.messages.length
        ? state.messages[state.messages.length - 1].id
        : null;
      const marker: CompactBoundaryMarker = {
        id: `compact-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        afterMessageId: lastId,
        status: 'done',
        trigger,
        preTokens,
        timestamp: Date.now(),
      };
      return { compactBoundaries: [...state.compactBoundaries, marker] };
    }),

  dropPendingCompact: () =>
    set((state) => {
      if (!state.compactBoundaries.some((b) => b.status === 'pending')) return {};
      return {
        compactBoundaries: state.compactBoundaries.filter((b) => b.status !== 'pending'),
      };
    }),

  markPromptBlocked: ({ promptText, blockedAtMs, ...blockInfo }) =>
    set((state) => {
      const isStandalone = isStandaloneBlockedPrompt({ blocked: blockInfo });
      const targetIndex = findBlockedPromptTargetIndex(state.messages, promptText, isStandalone);
      if (targetIndex >= 0) {
        const messages = state.messages.slice();
        messages[targetIndex] = { ...messages[targetIndex], blocked: blockInfo };
        return { messages };
      }
      // The refused prompt has no bubble (it was not typed in this chat, or
      // its bubble is gone): add one so the block is never silent.
      const blockedMessage: ChatMessage = {
        id: `user-blocked-${Date.now()}-${state.messages.length}`,
        role: 'user',
        content: [{ type: 'text', text: promptText ?? '' }],
        timestamp: blockedAtMs ?? Date.now(),
        // 'auto-prompt' keeps Edit, Fork and prompt navigation away from a
        // prompt the user did not type.
        source: isStandalone ? 'auto-prompt' : 'input',
        blocked: blockInfo,
      };
      return { messages: [...state.messages, blockedMessage] };
    }),

  setToolActivity: (detail) => set({ currentToolActivity: detail }),

  setThinkingEffort: (effort) => set({ currentThinkingEffort: effort }),

  setActivitySummary: (summary) => set({ activitySummary: summary }),
  setActivitySummaryDismissed: (dismissed) => set({ activitySummaryDismissed: dismissed }),
  setActivitySummaryEnabled: (enabled) => set({
    activitySummaryEnabled: enabled,
    // Clear any existing summary when disabling so it doesn't linger in the UI
    ...(enabled ? {} : { activitySummary: null, activitySummaryDismissed: false }),
  }),

  setPermissionMode: (mode) => set({ permissionMode: mode }),

  setPromptHistoryPanelOpen: (open) => set({ promptHistoryPanelOpen: open }),

  setProjectPromptHistory: (history) => set({ projectPromptHistory: history }),

  setGlobalPromptHistory: (history) => set({ globalPromptHistory: history }),

  setCompactingSession: (running) => set({ compactingSession: running }),
  setCompactSessionNotice: (notice) => set({ compactSessionNotice: notice }),

  setGitPushSettings: (settings) => set({ gitPushSettings: settings }),
  setGitPushResult: (result) => set({ gitPushResult: result }),
  setGitPushConfigPanelOpen: (open) => set({ gitPushConfigPanelOpen: open }),
  setGitPushRunning: (running) => set({ gitPushRunning: running }),
  setCustomSnippetText: (text) => set({ customSnippetText: text }),
  setCustomSnippetConfigPanelOpen: (open) => set({ customSnippetConfigPanelOpen: open }),
  setForkInit: (init) => set({ forkInit: init }),
  setBtwPopup: (popup) => set({ btwPopup: popup }),

  // BTW background session actions
  // Idempotent: skip if already initialized (preserves optimistic user messages)
  initBtwSession: () => set((state) => {
    if (state.btwSession) { return {}; }
    return {
      btwSession: {
        messages: [],
        streamingMessageId: null,
        streamingBlocks: [],
        isBusy: true,
      },
    };
  }),

  addBtwUserMessage: (content) => set((state) => {
    if (!state.btwSession) { return {}; }
    const normalizedContent: ContentBlock[] = typeof content === 'string'
      ? [{ type: 'text', text: content as string }]
      : content;
    const newMsg: ChatMessage = {
      id: `btw-user-${Date.now()}`,
      role: 'user',
      content: normalizedContent,
      timestamp: Date.now(),
    };
    return {
      btwSession: {
        ...state.btwSession,
        messages: [...state.btwSession.messages, newMsg],
        isBusy: true,
      },
    };
  }),

  handleBtwMessageStart: (messageId) => set((state) => {
    if (!state.btwSession) { return {}; }
    return {
      btwSession: {
        ...state.btwSession,
        streamingMessageId: messageId,
        streamingBlocks: [],
        isBusy: true,
      },
    };
  }),

  handleBtwStreamingText: (blockIndex, text) => set((state) => {
    if (!state.btwSession) { return {}; }
    const blocks = [...state.btwSession.streamingBlocks];
    const existing = blocks.find((b) => b.blockIndex === blockIndex);
    if (existing) {
      existing.text += text;
    } else {
      blocks.push({ blockIndex, type: 'text', text, toolName: undefined, partialJson: undefined });
    }
    return {
      btwSession: { ...state.btwSession, streamingBlocks: blocks },
    };
  }),

  addBtwAssistantMessage: (messageId, content, model) => set((state) => {
    if (!state.btwSession) { return {}; }
    const newMsg: ChatMessage = {
      id: messageId,
      role: 'assistant',
      content,
      model,
      timestamp: Date.now(),
    };
    return {
      btwSession: {
        ...state.btwSession,
        messages: [...state.btwSession.messages, newMsg],
        streamingMessageId: null,
        streamingBlocks: [],
      },
    };
  }),

  handleBtwMessageStop: () => set((state) => {
    if (!state.btwSession) { return {}; }
    return {
      btwSession: { ...state.btwSession },
    };
  }),

  handleBtwResult: () => set((state) => {
    if (!state.btwSession) { return {}; }
    return {
      btwSession: { ...state.btwSession, isBusy: false },
    };
  }),

  clearBtwSession: () => set({ btwSession: null, btwPopup: null }),

  initMergeAssistant: () => set((state) => {
    if (state.mergeAssistant) { return {}; }
    return {
      mergeAssistant: {
        messages: [],
        streamingMessageId: null,
        streamingBlocks: [],
        isBusy: true,
      },
    };
  }),

  addMergeAssistantUserMessage: (content) => set((state) => {
    if (!state.mergeAssistant) { return {}; }
    const normalizedContent: ContentBlock[] = typeof content === 'string'
      ? [{ type: 'text', text: content as string }]
      : content;
    const newMsg: ChatMessage = {
      id: `merge-user-${Date.now()}`,
      role: 'user',
      content: normalizedContent,
      timestamp: Date.now(),
    };
    return {
      mergeAssistant: {
        ...state.mergeAssistant,
        messages: [...state.mergeAssistant.messages, newMsg],
        isBusy: true,
      },
    };
  }),

  handleMergeAssistantMessageStart: (messageId) => set((state) => {
    if (!state.mergeAssistant) { return {}; }
    return {
      mergeAssistant: {
        ...state.mergeAssistant,
        streamingMessageId: messageId,
        streamingBlocks: [],
        isBusy: true,
      },
    };
  }),

  handleMergeAssistantStreamingText: (blockIndex, text) => set((state) => {
    if (!state.mergeAssistant) { return {}; }
    const blocks = [...state.mergeAssistant.streamingBlocks];
    const existing = blocks.find((b) => b.blockIndex === blockIndex);
    if (existing) {
      existing.text += text;
    } else {
      blocks.push({ blockIndex, type: 'text', text, toolName: undefined, partialJson: undefined });
    }
    return {
      mergeAssistant: { ...state.mergeAssistant, streamingBlocks: blocks },
    };
  }),

  addMergeAssistantToolUse: (blockIndex, toolName, summary) => set((state) => {
    if (!state.mergeAssistant) { return {}; }
    const blocks = [...state.mergeAssistant.streamingBlocks];
    const existing = blocks.find((b) => b.blockIndex === blockIndex);
    if (existing) {
      existing.type = 'tool_use';
      existing.toolName = toolName;
      existing.text = summary;
    } else {
      blocks.push({ blockIndex, type: 'tool_use', text: summary, toolName, partialJson: undefined });
    }
    return {
      mergeAssistant: { ...state.mergeAssistant, streamingBlocks: blocks, isBusy: true },
    };
  }),

  addMergeAssistantAssistantMessage: (messageId, content, model) => set((state) => {
    if (!state.mergeAssistant) { return {}; }
    const newMsg: ChatMessage = {
      id: messageId,
      role: 'assistant',
      content,
      model,
      timestamp: Date.now(),
    };
    return {
      mergeAssistant: {
        ...state.mergeAssistant,
        messages: [...state.mergeAssistant.messages, newMsg],
        streamingMessageId: null,
        streamingBlocks: [],
      },
    };
  }),

  handleMergeAssistantResult: () => set((state) => {
    if (!state.mergeAssistant) { return {}; }
    return {
      mergeAssistant: { ...state.mergeAssistant, isBusy: false },
    };
  }),

  clearMergeAssistant: () => set({ mergeAssistant: null }),

  setMergeConflictFiles: (targetPath, files) => set((state) => ({
    mergeConflictFiles: { ...state.mergeConflictFiles, [targetPath]: files },
  })),

  // Drop every cached unmerged list. Kept separate from clearMergeAssistant
  // because stopAssistantThen clears the assistant while the cache must persist
  // (the Complete gate reads it); only the wizard unmount clears the cache.
  clearMergeConflicts: () => set({ mergeConflictFiles: {} }),

  setTranslationLanguage: (language) =>
    set((state) => {
      if (state.translationLanguage === language) {
        return { translationLanguage: language };
      }
      return {
        translationLanguage: language,
        translations: {},
        translatingMessageIds: new Set(),
        showingTranslation: new Set(),
        translationErrors: {},
        userOriginalTexts: {},
        pendingOriginalText: null,
      };
    }),

  setTranslation: (messageId, translatedText) =>
    set((state) => ({
      translations: { ...state.translations, [messageId]: translatedText },
      showingTranslation: new Set([...state.showingTranslation, messageId]),
    })),

  setTranslating: (messageId, translating) =>
    set((state) => {
      const newSet = new Set(state.translatingMessageIds);
      if (translating) {
        newSet.add(messageId);
      } else {
        newSet.delete(messageId);
      }
      // Clear error when starting a new translation attempt
      if (translating) {
        const { [messageId]: _, ...rest } = state.translationErrors;
        return { translatingMessageIds: newSet, translationErrors: rest };
      }
      return { translatingMessageIds: newSet };
    }),

  setTranslationError: (messageId, error) =>
    set((state) => ({
      translationErrors: { ...state.translationErrors, [messageId]: error },
    })),

  toggleTranslationView: (messageId) =>
    set((state) => {
      const newSet = new Set(state.showingTranslation);
      if (newSet.has(messageId)) {
        newSet.delete(messageId);
      } else {
        newSet.add(messageId);
      }
      return { showingTranslation: newSet };
    }),

  toggleMessageForcedLtr: (messageId) =>
    set((state) => {
      const newSet = new Set(state.messageForcedLtr);
      if (newSet.has(messageId)) {
        newSet.delete(messageId);
      } else {
        newSet.add(messageId);
      }
      return { messageForcedLtr: newSet };
    }),

  setPendingOriginalText: (text) => set({ pendingOriginalText: text }),

  setUserOriginalText: (messageId, text) =>
    set((state) => ({
      userOriginalTexts: { ...state.userOriginalTexts, [messageId]: text },
    })),

  setSummaryModeEnabled: (enabled) => set({ summaryModeEnabled: enabled }),
  setVpmEnabled: (enabled) => set({ vpmEnabled: enabled }),
  addVisualProgressCard: (card) =>
    set((state) => {
      // If card with same ID exists, update it (enrichment from blockStop)
      const existing = state.visualProgressCards.findIndex((c) => c.id === card.id);
      if (existing >= 0) {
        const updated = [...state.visualProgressCards];
        updated[existing] = { ...updated[existing], ...card };
        return { visualProgressCards: updated };
      }
      return { visualProgressCards: [...state.visualProgressCards, card] };
    }),
  updateCardDescription: (cardId, description) =>
    set((state) => ({
      visualProgressCards: state.visualProgressCards.map((c) =>
        c.id === cardId ? { ...c, aiDescription: description } : c
      ),
    })),
  clearVisualProgressCards: () => set({ visualProgressCards: [] }),
  setMessageSummary: (messageId, summary) =>
    set((state) => ({
      summaryByMessageId: { ...state.summaryByMessageId, [messageId]: summary },
    })),
  incrementSessionToolCount: () =>
    set((state) => ({ sessionToolCount: state.sessionToolCount + 1 })),

  setDetailedDiffEnabled: (enabled) => set({ detailedDiffEnabled: enabled }),

  addWriteOldContent: (toolUseId, filePath, oldContent) =>
    set((state) => ({
      writeOldContentByToolId: {
        ...state.writeOldContentByToolId,
        [toolUseId]: { filePath, oldContent },
      },
    })),

  setUltrathinkMode: (mode) => set({ ultrathinkMode: mode }),

  setGoalActive: (active, objective) => set({ goalActive: active, goalObjective: objective }),

  setTabLayout: (layout) => set({ tabLayout: layout }),
  setVerticalTabRailWidth: (width) => set({ verticalTabRailWidth: width }),
  setVerticalTabRailResizing: (resizing) => set({ verticalTabRailResizing: resizing }),
  setOpenTabs: (tabs, activeTabId, groups, collapsedGroupIds, openDocuments) => {
    const next = {
      openTabs: tabs,
      activeTabId,
      tabGroups: groups ?? [],
      collapsedGroupIds: collapsedGroupIds ?? [],
      openDocuments: openDocuments ?? [],
    };
    // The extension broadcasts the full tab list on every tabGroups event, so
    // most messages carry data identical to what this webview already holds.
    // Skipping the set() entirely keeps state identity stable, which prevents
    // a re-render of every store subscriber in every live webview.
    const s = get();
    const current = {
      openTabs: s.openTabs,
      activeTabId: s.activeTabId,
      tabGroups: s.tabGroups,
      collapsedGroupIds: s.collapsedGroupIds,
      openDocuments: s.openDocuments,
    };
    if (JSON.stringify(next) === JSON.stringify(current)) {
      return;
    }
    set(next);
  },

  setVitalsEnabled: (enabled) =>
    set((state) => {
      if (!enabled || state.turnHistory.length > 0) {
        return { vitalsEnabled: enabled };
      }
      const rebuilt = deriveTurnHistoryFromMessages(state.messages);
      return {
        vitalsEnabled: enabled,
        turnHistory: rebuilt,
        turnByMessageId: buildTurnByMessageId(rebuilt),
        weather: calculateWeather(rebuilt),
      };
    }),

  setWeatherWidgetEnabled: (enabled) =>
    set((state) => {
      if (!enabled || state.turnHistory.length > 0) {
        return { weatherWidgetEnabled: enabled };
      }
      const rebuilt = deriveTurnHistoryFromMessages(state.messages);
      return {
        weatherWidgetEnabled: enabled,
        turnHistory: rebuilt,
        turnByMessageId: buildTurnByMessageId(rebuilt),
        weather: calculateWeather(rebuilt),
      };
    }),

  setCheckpointState: (checkpointState) => set({ checkpointState }),
  setCheckpointResult: (checkpointResult) => set({ checkpointResult }),
  clearCheckpointResult: () => set({ checkpointResult: null }),
  setContextWidgetVisible: (visible) => set({ contextWidgetVisible: visible }),
  setUsageWidgetEnabled: (enabled) => set({ usageWidgetEnabled: enabled }),
  setRestoreSessionsEnabled: (enabled) => set({ restoreSessionsEnabled: enabled }),
  setWhatsNewState: (items, currentVersion) =>
    set({ whatsNewItems: Array.isArray(items) ? items : [], whatsNewVersion: currentVersion ?? '' }),
  setClaudeRemoteState: (claudeRemoteState) => set({ claudeRemoteState }),

  setUsageData: (stats, fetchedAt, error) =>
    set({ usageStats: stats, usageFetchedAt: fetchedAt, usageError: error }),

  setUsageLimitState: (usageLimit) =>
    set({ usageLimit }),

  setUsageQueuedPromptState: (usageQueuedPrompt) =>
    set({ usageQueuedPrompt }),

  setScheduledMessageState: (scheduledMessage) =>
    set({ scheduledMessage }),

  setScheduleMessageEnabled: (scheduleMessageEnabled) =>
    set({ scheduleMessageEnabled }),

  setScheduleMessageAtMs: (scheduleMessageAtMs) =>
    set({ scheduleMessageAtMs }),

  rebuildTurnHistoryFromMessages: (messages) =>
    set((state) => {
      const rebuilt = deriveTurnHistoryFromMessages(messages ?? state.messages);
      return {
        turnHistory: rebuilt,
        turnByMessageId: buildTurnByMessageId(rebuilt),
        weather: calculateWeather(rebuilt),
      };
    }),

  addTurnRecord: (turn) =>
    set((state) => {
      // Merge pending semantics if they arrived before the turn
      const pendingSem = state.pendingTurnSemanticsByMessageId[turn.messageId];
      const mergedTurn = pendingSem && !turn.semantics ? { ...turn, semantics: pendingSem } : turn;
      const existingIndex = state.turnHistory.findIndex((t) => t.messageId === mergedTurn.messageId);
      let updated = [...state.turnHistory];
      if (existingIndex >= 0) {
        updated[existingIndex] = { ...mergedTurn, turnIndex: existingIndex };
      } else {
        updated.push({ ...mergedTurn, turnIndex: updated.length });
      }
      if (updated.length > 200) {
        updated = updated.slice(-200);
      }
      const normalized = updated.map((t, idx) =>
        t.turnIndex === idx ? t : { ...t, turnIndex: idx }
      );
      return {
        turnHistory: normalized,
        turnByMessageId: buildTurnByMessageId(normalized),
        weather: calculateWeather(normalized),
      };
    }),

  setAchievementLanguage: (lang) => {
    try { localStorage.setItem('claui-achievement-lang', lang); } catch { /* ignore */ }
    set({ achievementLanguage: lang });
  },

  setAchievementsSettings: ({ enabled, sound }) =>
    set((state) => ({
      achievementsEnabled: enabled,
      achievementsSound: sound,
      achievementPanelOpen: enabled ? state.achievementPanelOpen : false,
      achievementToasts: enabled ? state.achievementToasts : [],
    })),

  setAchievementsSnapshot: ({ profile, goals }) =>
    set({
      achievementProfile: profile,
      achievementGoals: goals,
    }),

  addAchievementToast: (toast, profile) =>
    set((state) => ({
      achievementProfile: profile,
      achievementToasts: [
        ...state.achievementToasts,
        {
          ...toast,
          toastId: `${toast.id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          createdAt: Date.now(),
        },
      ],
    })),

  dismissAchievementToast: (toastId) =>
    set((state) => ({
      achievementToasts: state.achievementToasts.filter((toast) => toast.toastId !== toastId),
    })),

  setAchievementPanelOpen: (open) => set({ achievementPanelOpen: open }),
  setSessionRecap: (recap) => set({ sessionRecap: recap }),
  setAchievementGoals: (goals) => set({ achievementGoals: goals }),
  setCommunityPanelOpen: (open) => set({ communityPanelOpen: open }),
  setGithubSyncStatus: (status) => set({ githubSyncStatus: status }),
  setCommunityFriends: (friends) => set({ communityFriends: friends, friendActionPending: false }),
  setFriendActionPending: (pending) => set({ friendActionPending: pending }),
  setAdventureEnabled: (enabled) => set({ adventureEnabled: enabled }),

  addAdventureBeat: (beat) =>
    set((state) => {
      const updated = [...state.adventureBeats, beat];
      const trimmed = updated.length > 100 ? updated.slice(-100) : updated;
      return { adventureBeats: trimmed };
    }),

  markSessionPromptSent: () =>
    set((state) => {
      if (state.sessionActivityStarted) {
        return {};
      }
      return {
        sessionActivityStarted: true,
        sessionActivityElapsedMs: 0,
        sessionActivityRunningSinceMs: null,
      };
    }),

  toggleDashboard: () => set((s) => ({ dashboardOpen: !s.dashboardOpen })),
  setDashboardOpen: (open) => set({ dashboardOpen: open }),
  setHelpPanelOpen: (open) => set({ helpPanelOpen: open }),

  applyTurnSemantics: (messageId, semantics) =>
    set((s) => ({
      turnHistory: s.turnHistory.map((t) =>
        t.messageId === messageId ? { ...t, semantics } : t
      ),
      turnByMessageId: {
        ...s.turnByMessageId,
        ...(s.turnByMessageId[messageId]
          ? { [messageId]: { ...s.turnByMessageId[messageId], semantics } }
          : {}),
      },
      pendingTurnSemanticsByMessageId: {
        ...s.pendingTurnSemanticsByMessageId,
        [messageId]: semantics,
      },
    })),

  setIsEnhancing: (enhancing) => set({ isEnhancing: enhancing }),
  setAutoEnhanceEnabled: (enabled) => set({ autoEnhanceEnabled: enabled }),
  setEnhancerModel: (model) => set({ enhancerModel: model }),
  setEnhancerPopoverOpen: (open) => set({ enhancerPopoverOpen: open }),
  setEnhanceComparisonData: (data) => set({ enhanceComparisonData: data }),
  setPromptEnhancerSettings: ({ autoEnhance, enhancerModel }) =>
    set({ autoEnhanceEnabled: autoEnhance, enhancerModel }),

  setBabelFishEnabled: (enabled) => set({
    babelFishEnabled: enabled,
    promptTranslateEnabled: enabled,
    autoTranslateEnabled: enabled,
  }),
  setIsTranslatingPrompt: (translating) => set({ isTranslatingPrompt: translating }),
  setPromptTranslateEnabled: (enabled) => set({ promptTranslateEnabled: enabled }),
  setAutoTranslateEnabled: (enabled) => set({ autoTranslateEnabled: enabled }),
  setSendSettingsPopoverOpen: (open) => set({ sendSettingsPopoverOpen: open }),
  setPromptTranslatorSettings: ({ translateEnabled, autoTranslate }) =>
    set({ promptTranslateEnabled: translateEnabled, autoTranslateEnabled: autoTranslate }),

  setTurnAnalysisSettings: ({ enabled, analysisModel }) =>
    set({ turnAnalysisEnabled: enabled, analysisModel }),

  setSessionMetadata: (meta) =>
    set({ sessionMetadata: meta }),

  setMcpPanelOpen: (open) => set({ mcpPanelOpen: open }),
  setMcpSelectedTab: (tab) => set({ mcpSelectedTab: tab }),
  setMcpInventory: (servers, configPaths) =>
    set((state) => ({
      mcpInventory: servers,
      mcpConfigPaths: configPaths ?? state.mcpConfigPaths,
      mcpPendingMutations: servers
        .filter((server) => server.pendingMutation)
        .map((server) => ({
          name: server.name,
          scope: server.scope,
          kind: server.pendingMutation!,
          timestamp: Date.now(),
          restartRequired: !!server.restartRequired,
        })),
    })),
  setMcpPendingRestartCount: (count) => set({ mcpPendingRestartCount: count }),
  setMcpLoading: (loading) => set({ mcpLoading: loading }),
  setMcpLastError: (error) => set({ mcpLastError: error }),
  setMcpLastOperation: (operation) => set({ mcpLastOperation: operation }),
  setMcpTemplates: (templates) => set({ mcpTemplates: templates }),
  setMcpDiffPreview: (preview) => set({ mcpDiffPreview: preview }),

  setProjectSessions: (sessions) =>
    set({ projectSessions: sessions }),

  setProjectDashboardMode: (mode) =>
    set({ projectDashboardMode: mode }),

  appendMemorySnapshot: (snapshot) =>
    set((s) => {
      // Cap history at 240 samples (~10 minutes at 2.5s sampling).
      const next = s.memorySnapshots.length >= 240
        ? [...s.memorySnapshots.slice(-239), snapshot]
        : [...s.memorySnapshots, snapshot];
      return { memorySnapshots: next, memoryStreamError: null };
    }),

  setMemoryStreamError: (error) => set({ memoryStreamError: error }),

  clearMemoryHistory: () => set({ memorySnapshots: [], memoryStreamError: null }),

  // Skill Generation actions
  setSkillGenSettings: (settings) =>
    set({ skillGenEnabled: settings.enabled, skillGenThreshold: settings.threshold, skillGenOnboardingSeen: settings.onboardingSeen }),

  setSkillGenStatus: (status) =>
    set({
      skillGenPendingDocs: status.pendingDocs,
      skillGenThreshold: status.threshold,
      skillGenRunStatus: status.runStatus,
      skillGenProgress: status.progress,
      skillGenProgressLabel: status.progressLabel,
      skillGenLastRun: status.lastRun,
      skillGenHistory: status.history,
    }),

  setSkillGenProgress: (update) =>
    set({
      skillGenRunStatus: update.runStatus,
      skillGenProgress: update.progress,
      skillGenProgressLabel: update.progressLabel,
    }),

  setSkillGenPanelOpen: (open) =>
    set({ skillGenPanelOpen: open }),

  setSkillGenShowInfo: (show) =>
    set({ skillGenShowInfo: show }),

  // Chat Search actions
  setChatSearchOpen: (open) =>
    set((state) => {
      if (!open) {
        // Closing search: clear all search state
        return {
          chatSearchOpen: false,
          chatSearchQuery: '',
          chatSearchMatchIds: [],
          chatSearchCurrentIndex: -1,
          chatSearchProjectResults: [],
          chatSearchProjectLoading: false,
        };
      }
      return { chatSearchOpen: true };
    }),

  setChatSearchQuery: (query) =>
    set((state) => {
      if (state.chatSearchScope === 'session') {
        // Client-side search: filter messages immediately
        const queryLower = query.toLowerCase();
        const matchIds: string[] = [];
        if (queryLower.length > 0) {
          for (const msg of state.messages) {
            const blocks = Array.isArray(msg.content) ? msg.content : [];
            const hasMatch = blocks.some((b) => {
              if (b.type === 'text' && b.text) {
                return b.text.toLowerCase().includes(queryLower);
              }
              return false;
            });
            if (hasMatch) matchIds.push(msg.id);
          }
        }
        return {
          chatSearchQuery: query,
          chatSearchMatchIds: matchIds,
          chatSearchCurrentIndex: matchIds.length > 0 ? 0 : -1,
          chatSearchProjectResults: [],
        };
      }
      // Project scope: just update query (caller handles debounce + extension call)
      return {
        chatSearchQuery: query,
        chatSearchMatchIds: [],
        chatSearchCurrentIndex: -1,
      };
    }),

  setChatSearchScope: (scope) =>
    set((state) => {
      if (scope === 'session') {
        // Switching to session: run client-side search with current query
        const queryLower = state.chatSearchQuery.toLowerCase();
        const matchIds: string[] = [];
        if (queryLower.length > 0) {
          for (const msg of state.messages) {
            const blocks = Array.isArray(msg.content) ? msg.content : [];
            const hasMatch = blocks.some((b) => {
              if (b.type === 'text' && b.text) {
                return b.text.toLowerCase().includes(queryLower);
              }
              return false;
            });
            if (hasMatch) matchIds.push(msg.id);
          }
        }
        return {
          chatSearchScope: scope,
          chatSearchMatchIds: matchIds,
          chatSearchCurrentIndex: matchIds.length > 0 ? 0 : -1,
          chatSearchProjectResults: [],
          chatSearchProjectLoading: false,
        };
      }
      // Switching to project: clear session matches
      return {
        chatSearchScope: scope,
        chatSearchMatchIds: [],
        chatSearchCurrentIndex: -1,
      };
    }),

  setChatSearchCurrentIndex: (index) => set({ chatSearchCurrentIndex: index }),

  setChatSearchProjectResults: (results, requestId) =>
    set((state) => {
      // Only apply results if requestId matches (discard stale responses)
      if (requestId !== state.chatSearchProjectRequestId) return {};
      return {
        chatSearchProjectResults: results,
        chatSearchProjectLoading: false,
      };
    }),

  setChatSearchProjectLoading: (loading) => set({ chatSearchProjectLoading: loading }),

  clearChatSearch: () =>
    set({
      chatSearchOpen: false,
      chatSearchQuery: '',
      chatSearchScope: 'session' as 'session' | 'project',
      chatSearchMatchIds: [],
      chatSearchCurrentIndex: -1,
      chatSearchProjectResults: [],
      chatSearchProjectLoading: false,
      chatSearchProjectRequestId: 0,
    }),

  // Multi-Participant
  mpConnectionStatus: null,
  mpConnectionMessage: null,
  mpSession: null,
  mpParticipants: [],
  mpMessages: [],
  mpMyHumanId: null,
  mpMyAgentId: null,
  mpApprovals: [],
  mpTypingStates: [],
  mpFileConflicts: [],
  mpStreamingTexts: {},
  mpDeliveryStatuses: {},
  mpJoinDialogOpen: true,
  mpJoinError: null,
  mpRenameError: null,
  mpDialogDefaults: null,
  mpDismissedConflictIds: new Set<string>(),
  mpGuardStop: null,
  mpReactions: {},

  setMpConnectionStatus: (status, message) => set(state => ({
    mpConnectionStatus: status,
    mpConnectionMessage: message ?? null,
    ...(status === 'connecting' ? { mpJoinDialogOpen: false } : {}),
    ...(status === 'error' && !state.mpSession ? { mpJoinDialogOpen: true } : {}),
  })),

  setMpSession: (session, participants, transcript, myHumanId, myAgentId, approvals, typingStates, fileConflicts, reactions) => set({
    mpSession: session,
    mpParticipants: participants,
    mpMessages: transcript,
    mpMyHumanId: myHumanId,
    mpMyAgentId: myAgentId,
    mpApprovals: approvals ?? [],
    mpTypingStates: typingStates ?? [],
    mpFileConflicts: fileConflicts ?? [],
    mpReactions: reactions ?? {},
    mpStreamingTexts: {},
    mpDeliveryStatuses: {},
    mpJoinDialogOpen: false,
    mpJoinError: null,
  }),

  addMpMessage: (message) => set((state) => ({
    mpMessages: [...state.mpMessages, message],
  })),

  setMpParticipants: (participants) => set({ mpParticipants: participants }),

  updateMpParticipant: (participantId, updates) => set((state) => ({
    mpParticipants: state.mpParticipants.map((p) =>
      p.participantId === participantId ? { ...p, ...updates } : p
    ),
  })),

  removeMpParticipant: (participantId) => set((state) => ({
    mpParticipants: state.mpParticipants.filter((p) => p.participantId !== participantId),
  })),

  setMpDeliveryStatus: (deliveryId, agentParticipantId, agentDisplayName, status, errorText, interruptedByDeliveryId) => set((state) => ({
    mpDeliveryStatuses: {
      ...state.mpDeliveryStatuses,
      [deliveryId]: { status, agentParticipantId, agentDisplayName, errorText, interruptedByDeliveryId },
    },
  })),

  appendMpStreamingText: (deliveryId, text, accumulatedText) => set((state) => ({
    mpStreamingTexts: {
      ...state.mpStreamingTexts,
      [deliveryId]: accumulatedText ?? ((state.mpStreamingTexts[deliveryId] ?? '') + text),
    },
  })),

  addMpApprovalEvent: (approval) => set((state) => ({
    mpApprovals: [...state.mpApprovals, approval],
  })),

  resolveMpApproval: (eventId, decision, decidedByParticipantId) => set((state) => ({
    mpApprovals: state.mpApprovals.map((a) =>
      a.eventId === eventId
        ? { ...a, decision, decidedByParticipantId, decidedAt: new Date().toISOString() }
        : a
    ),
  })),

  setMpFileConflict: (warning) => set((state) => {
    const existing = state.mpFileConflicts.findIndex((c) => c.conflictId === warning.conflictId);
    if (existing >= 0) {
      const updated = [...state.mpFileConflicts];
      updated[existing] = warning;
      return { mpFileConflicts: updated };
    }
    return { mpFileConflicts: [...state.mpFileConflicts, warning] };
  }),

  dismissMpConflict: (conflictId) => set((state) => ({
    mpDismissedConflictIds: new Set([...state.mpDismissedConflictIds, conflictId]),
  })),

  setMpTypingState: (activity) => set((state) => {
    const existing = state.mpTypingStates.findIndex((t) => t.participantId === activity.participantId);
    if (existing >= 0) {
      const updated = [...state.mpTypingStates];
      updated[existing] = activity;
      return { mpTypingStates: updated };
    }
    return { mpTypingStates: [...state.mpTypingStates, activity] };
  }),

  setMpJoinDialogOpen: (open) => set({ mpJoinDialogOpen: open, mpJoinError: null }),
  setMpJoinError: (error) => set({ mpJoinError: error, mpJoinDialogOpen: true }),
  setMpRenameError: (error) => set({ mpRenameError: error }),
  setMpDialogDefaults: (defaults) => set({ mpDialogDefaults: defaults, mpJoinDialogOpen: true }),

  setMpGuardStop: (reason, lastMessages) => set({
    mpGuardStop: { reason, lastMessages, resolved: false },
  }),

  resolveMpGuardStop: () => set((state) => ({
    mpGuardStop: state.mpGuardStop ? { ...state.mpGuardStop, resolved: true } : null,
  })),

  setMpReactions: (reactions) => set({ mpReactions: reactions }),

  updateMpReaction: (messageId, reactions) => set((state) => ({
    mpReactions: {
      ...state.mpReactions,
      ...(reactions.length > 0
        ? { [messageId]: reactions }
        : Object.fromEntries(Object.entries(state.mpReactions).filter(([k]) => k !== messageId))),
    },
  })),

  clearMpState: () => set({
    mpConnectionStatus: null,
    mpConnectionMessage: null,
    mpSession: null,
    mpParticipants: [],
    mpMessages: [],
    mpMyHumanId: null,
    mpMyAgentId: null,
    mpApprovals: [],
    mpTypingStates: [],
    mpFileConflicts: [],
    mpReactions: {},
    mpStreamingTexts: {},
    mpDeliveryStatuses: {},
    mpJoinDialogOpen: true,
    mpJoinError: null,
    mpRenameError: null,
    mpDialogDefaults: null,
    mpDismissedConflictIds: new Set<string>(),
    mpGuardStop: null,
  }),

  // Particle Accelerator
  particleAcceleratorEnabled: false,
  particleAcceleratorStatus: null,
  particleAcceleratorAggregate: null,
  particleAcceleratorRecentTraces: [],
  particleAcceleratorError: null,
  setParticleAcceleratorEnabled: (enabled: boolean) => set({ particleAcceleratorEnabled: enabled }),
  setParticleAcceleratorStatus: (status) => set({ particleAcceleratorStatus: status, particleAcceleratorEnabled: status.enabled }),
  setParticleAcceleratorAggregate: (aggregate) => set({ particleAcceleratorAggregate: aggregate }),
  addParticleAcceleratorTrace: (trace) => set((state) => ({
    particleAcceleratorRecentTraces: [trace, ...state.particleAcceleratorRecentTraces].slice(0, 100),
  })),
  setParticleAcceleratorRecentTraces: (traces) => set({ particleAcceleratorRecentTraces: traces.slice(0, 100) }),
  setParticleAcceleratorError: (error) => set({ particleAcceleratorError: error }),

  // Super Particle Accelerator
  superParticleAcceleratorEnabled: false,
  superParticleAcceleratorMode: 'block' as const,
  superParticleAcceleratorStatus: 'disabled',
  superParticleAcceleratorAuditEvents: [],
  superParticleAcceleratorLastEvent: undefined,
  superParticleAcceleratorError: undefined,
  superParticleAcceleratorPanelOpen: false,
  setSuperParticleAcceleratorPanelOpen: (open: boolean) => set({ superParticleAcceleratorPanelOpen: open }),
  setSuperParticleAcceleratorStatus: (status: string, enabled: boolean, mode: 'block' | 'audit') => set({
    superParticleAcceleratorStatus: status,
    superParticleAcceleratorEnabled: enabled,
    superParticleAcceleratorMode: mode,
  }),
  setSuperParticleAcceleratorAuditEvents: (events: AppState['superParticleAcceleratorAuditEvents']) => set({ superParticleAcceleratorAuditEvents: events }),
  setSuperParticleAcceleratorLastEvent: (event: { action: string }) => set({ superParticleAcceleratorLastEvent: event }),
  setSuperParticleAcceleratorError: (error: string | undefined) => set({ superParticleAcceleratorError: error }),

  // Workspace Access Guard
  workspaceAccessGuardEnabled: false,
  workspaceAccessGuardMode: 'block' as const,
  workspaceAccessGuardStatus: 'disabled',
  workspaceAccessGuardAllowedRoots: [],
  workspaceAccessGuardOrgPolicyStatus: null,
  workspaceAccessGuardAuditEvents: [],
  workspaceAccessGuardTestResult: null,
  workspaceAccessGuardError: null,
  setWorkspaceAccessGuardStatus: (status) => set({
    workspaceAccessGuardEnabled: status.enabled,
    workspaceAccessGuardMode: status.mode,
    workspaceAccessGuardStatus: status.hookStatus,
    workspaceAccessGuardError: null,
  }),
  setWorkspaceAccessGuardAllowedRoots: (roots) => set({ workspaceAccessGuardAllowedRoots: roots }),
  setWorkspaceAccessGuardOrgPolicyStatus: (status) => set({ workspaceAccessGuardOrgPolicyStatus: status }),
  setWorkspaceAccessGuardAuditEvents: (events) => set({ workspaceAccessGuardAuditEvents: events.slice(0, 100) }),
  setWorkspaceAccessGuardTestResult: (result) => set({ workspaceAccessGuardTestResult: result }),
  setWorkspaceAccessGuardError: (error) => set({ workspaceAccessGuardError: error }),

  reset: () =>
    set((state) => ({
      sessionId: null,
      provider: state.provider,
      model: null,
      isConnected: false,
      isBusy: false,
      lastActivityAt: 0,
      handoffStage: 'idle' as HandoffStage,
      handoffTargetProvider: null,
      handoffError: null,
      handoffArtifactPath: null,
      handoffManualPrompt: null,
      usageLimit: { active: false, resetAtMs: null, resetDisplay: '', rawMessage: null },
      usageQueuedPrompt: { queued: false, scheduledSendAtMs: null, summary: null },
      scheduledMessage: { scheduled: false, text: null, scheduledAtMs: null, summary: null },
      scheduleMessageEnabled: false,
      scheduleMessageAtMs: null,
      checkpointState: null,
      checkpointResult: null,
      messages: [],
      compactBoundaries: [],
      streamingMessageId: null,
      streamingBlocks: [],
      lastAssistantSnapshot: null,
      cost: { ...initialCost },
      lastError: null,
      textSettings: { ...defaultTextSettings },
      typingTheme: 'zen' as const,
      messageColorScheme: 'default' as const,
      pendingFilePaths: null,
      selectedProvider: state.selectedProvider,
      providerCapabilities: state.providerCapabilities,
      isResuming: false,
      pendingApproval: null,
      promptHistoryPanelOpen: false,
      projectPromptHistory: [],
      globalPromptHistory: [],
      currentToolActivity: null,
      activitySummary: null,
      activitySummaryDismissed: false,
      sessionSkills: [],
      permissionMode: 'full-access' as const,
      compactingSession: false,
      compactSessionNotice: null,
      gitPushSettings: null,
      gitPushResult: null,
      gitPushConfigPanelOpen: false,
      gitPushRunning: false,
      customSnippetConfigPanelOpen: false,
      forkInit: null,
      btwPopup: null,
      btwSession: null,
      mergeAssistant: null,
      mergeConflictFiles: {},
      translations: {},
      translatingMessageIds: new Set(),
      showingTranslation: new Set(),
      messageForcedLtr: new Set(),
      translationErrors: {},
      userOriginalTexts: {},
      pendingOriginalText: null,
      summaryModeEnabled: state.summaryModeEnabled,
      sessionAnimationIndex: Math.floor(Math.random() * 5),
      sessionToolCount: 0,
      summaryByMessageId: {},
      detailedDiffEnabled: state.detailedDiffEnabled,
      writeOldContentByToolId: {},
      ultrathinkMode: state.ultrathinkMode,
      goalActive: state.goalActive,
      goalObjective: state.goalObjective,
      vitalsEnabled: state.vitalsEnabled,
      weatherWidgetEnabled: state.weatherWidgetEnabled,
      adventureEnabled: state.adventureEnabled,
      adventureBeats: [],
      dashboardOpen: false,
      pendingTurnSemanticsByMessageId: {},
      turnHistory: [],
      turnByMessageId: {},
      weather: { ...initialWeather },
      achievementsEnabled: state.achievementsEnabled,
      achievementsSound: state.achievementsSound,
      achievementLanguage: state.achievementLanguage,
      achievementProfile: state.achievementProfile,
      achievementGoals: [],
      achievementToasts: [],
      achievementPanelOpen: false,
      sessionRecap: null,
      communityPanelOpen: false,
      // Note: githubSyncStatus and communityFriends persist across resets
      friendActionPending: false,
      codexConsultPanelOpen: false,
      councilSettingsOpen: false,
      reviewLoopPanelOpen: false,
      reviewLoopRunning: false,
      reviewLoopPhase: 'idle',
      reviewLoopRound: 0,
      reviewLoopMaxRounds: 0,
      reviewLoopTranscript: [],
      // Worktree dashboard: close on session reset (data re-fetched on open)
      worktreePanelOpen: false,
      slashBrowserOpen: false,
      worktreeList: [],
      worktreeIsGitRepo: false,
      worktreeActionResult: null,
      mergeBranches: [],
      mergePreview: null,
      mergeResult: null,
      mergeDefaults: null,
      // Session worktree indicator: cleared here, repopulated by the next sessionStarted
      sessionWorktree: null,
      // Agent Teams: clear on session reset
      teamActive: false,
      teamName: null,
      teamConfig: null,
      teamTasks: [],
      teamAgentStatuses: {},
      teamRecentMessages: [],
      teamPanelOpen: false,
      teamPanelActiveTab: 'topology',
      bugReportPanelOpen: false,
      bugReportPhase: 'idle' as 'idle' | 'collecting' | 'ready' | 'sending' | 'sent' | 'error',
      bugReportChatMessages: [],
      bugReportChatLoading: false,
      bugReportPreviewFiles: [],
      bugReportError: null,
      bugReportContext: null,
      secretProtectionPanelOpen: false,
      secretProtectionAuditLoading: false,
      secretProtectionAuditError: null,
      superParticleAcceleratorPanelOpen: false,
      isEnhancing: false,
      enhancerPopoverOpen: false,
      enhanceComparisonData: null,
      autoEnhanceEnabled: state.autoEnhanceEnabled,
      enhancerModel: state.enhancerModel,
      babelFishEnabled: state.babelFishEnabled,
      isTranslatingPrompt: false,
      sendSettingsPopoverOpen: false,
      promptTranslateEnabled: state.promptTranslateEnabled,
      autoTranslateEnabled: state.autoTranslateEnabled,
      sessionMetadata: null,
      mcpPanelOpen: false,
      mcpSelectedTab: 'session' as const,
      mcpInventory: [],
      mcpPendingMutations: [],
      mcpPendingRestartCount: 0,
      mcpLoading: false,
      mcpLastError: null,
      mcpLastOperation: null,
      mcpConfigPaths: null,
      mcpTemplates: [],
      mcpDiffPreview: null,
      projectSessions: [],
      sessionActivityStarted: false,
      sessionActivityElapsedMs: 0,
      sessionActivityRunningSinceMs: null,
      // API Key: reset to defaults (key still lives in SecretStorage;
      // the extension will re-push the setting on the next 'ready' event)
      hasApiKey: false,
      maskedApiKey: '',
      claudeAuthLoggedIn: false,
      claudeAuthEmail: '',
      claudeAuthSubscriptionType: '',
      // Chat Search: reset on session clear
      chatSearchOpen: false,
      chatSearchQuery: '',
      chatSearchScope: 'session' as 'session' | 'project',
      chatSearchMatchIds: [],
      chatSearchCurrentIndex: -1,
      chatSearchProjectResults: [],
      chatSearchProjectLoading: false,
      chatSearchProjectRequestId: 0,
      // Multi-Participant: clear on session reset
      mpConnectionStatus: null,
      mpConnectionMessage: null,
      mpSession: null,
      mpParticipants: [],
      mpMessages: [],
      mpMyHumanId: null,
      mpMyAgentId: null,
      mpApprovals: [],
      mpTypingStates: [],
      mpFileConflicts: [],
      mpStreamingTexts: {},
      mpDeliveryStatuses: {},
      mpJoinDialogOpen: true,
      mpJoinError: null,
      mpRenameError: null,
      mpDialogDefaults: null,
      mpDismissedConflictIds: new Set<string>(),
      mpGuardStop: null,
    })),
}));
