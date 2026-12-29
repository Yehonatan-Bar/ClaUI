/**
 * postMessage contract between extension host and webview.
 */

import type { ContentBlock } from './stream-json';
import type { SessionConnectionInfo } from '../../remote-control-shared/sessionConnectionGuide';
import type {
  WorktreeWithSessions,
  WorktreeActionResult,
  MergePreview,
  MergeResult,
} from '../worktree/worktreeTypes';
import type { ComplianceReport } from '../../shared/audit/ComplianceReporter';
import type { AuditEventFilter } from '../../shared/audit/AuditStore';
import type { AuditEvent, SecretProtectionSettings } from '../../shared/secret-protection/types';
import type {
  MPAgentProvider,
  MPApprovalDecisionPayload,
  MPApprovalEvent,
  MPDeliveryStatus,
  MPFileConflictWarning,
  MPMessage,
  MPParticipant,
  MPParticipantActivityState,
  MPRenameEvent,
  MPSession,
  MPTypingState,
} from '../multiparticipant/MultiParticipantProtocol';

export type TypingTheme = 'terminal-hacker' | 'retro' | 'zen' | 'neo-zen' | 'clarity';
/**
 * Palette for the message-bubble background coloring (user vs system/thinking).
 * 'default' defers to the typing theme's built-in colors; 'off' disables the
 * coloring entirely; the others swap the accent palette.
 */
export type MessageColorScheme = 'default' | 'ocean' | 'sunset' | 'mono' | 'off';
export type ProviderId = 'claude' | 'codex' | 'remote';
export type HandoffStage =
  | 'idle'
  | 'collecting_context'
  | 'creating_target_tab'
  | 'starting_target_session'
  | 'arming_first_user_prompt'
  | 'completed'
  | 'failed';
export type CodexReasoningEffort = '' | 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultra';
export type CodexServiceTier = '' | 'fast';
export type ClaudeEffortLevel = '' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export interface CodexModelOption {
  label: string;
  value: string;
  supportedReasoningEfforts?: CodexReasoningEffort[];
  /**
   * Optional, cache-derived capability metadata. Every field is a validated
   * primitive copied out of `~/.codex/models_cache.json` — never free-form cache
   * content. All are undefined when the cache is missing or the value fails
   * validation, so consumers must treat them as best-effort hints.
   */
  /** Active context window (tokens) the CLI reports for this model (`context_window`). */
  contextWindow?: number;
  /** Largest advertised context window (tokens) for this model (`max_context_window`). */
  maxContextWindow?: number;
  /** True when the model offers a Fast speed tier (`additional_speed_tiers`/`service_tiers`). */
  supportsFast?: boolean;
  /** Reasoning effort the CLI applies by default for this model (`default_reasoning_level`). */
  defaultReasoningEffort?: CodexReasoningEffort;
}

export interface ProviderCapabilities {
  supportsPlanApproval: boolean;
  supportsCompact: boolean;
  supportsFork: boolean;
  supportsImages: boolean;
  supportsGitPush: boolean;
  supportsTranslation: boolean;
  supportsPromptEnhancer: boolean;
  supportsCodexConsult: boolean;
  supportsPermissionModeSelector: boolean;
  supportsLiveTextStreaming: boolean;
  supportsConversationDiskReplay: boolean;
  supportsCostUsd: boolean;
}

export type McpScope = 'local' | 'project' | 'user' | 'managed' | 'unknown';
export type McpSource = 'runtime' | 'config' | 'both';
export type McpTransport = 'stdio' | 'sse' | 'http';
export type McpRuntimeStatus =
  | 'connected'
  | 'needs-auth'
  | 'needs-approval'
  | 'error'
  | 'disconnected'
  | 'unknown';
export type McpEffectiveStatus =
  | 'active'
  | 'configured'
  | 'pending_restart'
  | 'needs_auth'
  | 'needs_approval'
  | 'broken'
  | 'unknown';
export type McpMutationKind = 'added' | 'removed' | 'updated' | 'imported';
export type McpNextAction =
  | 'restart-session'
  | 'reconnect'
  | 'sign-in'
  | 'approve-project'
  | 'open-config'
  | 'none';

export interface McpServerConfig {
  transport?: McpTransport;
  command?: string;
  args?: string[];
  url?: string;
  env?: Record<string, string>;
  headers?: Record<string, string>;
  scope?: McpScope;
  /**
   * Raw secret values keyed by environment variable name.
   * The config payload should reference these via `${VAR_NAME}` placeholders.
   * This field must never be echoed back to the webview.
   */
  secretValues?: Record<string, string>;
  raw?: Record<string, unknown>;
}

export interface McpServerInfo {
  name: string;
  scope: McpScope;
  source: McpSource;
  transport?: McpTransport;
  runtimeStatus: McpRuntimeStatus;
  effectiveStatus: McpEffectiveStatus;
  command?: string;
  args?: string[];
  url?: string;
  envKeys?: string[];
  headerKeys?: string[];
  tools: string[];
  resources?: string[];
  prompts?: string[];
  pendingMutation?: McpMutationKind;
  restartRequired?: boolean;
  lastError?: string;
  nextAction?: McpNextAction;
}

export interface McpMutationRecord {
  name: string;
  scope: McpScope;
  kind: McpMutationKind;
  timestamp: number;
  restartRequired: boolean;
}

export interface McpConfigPaths {
  workspaceConfigPath?: string;
  userConfigPath?: string;
  managedConfigPath?: string;
  localConfigPath?: string;
}

export type McpTemplateFieldTarget = 'env' | 'header';

export interface McpTemplateField {
  id: string;
  label: string;
  target: McpTemplateFieldTarget;
  key: string;
  envVar?: string;
  placeholder?: string;
  required?: boolean;
  secret?: boolean;
  defaultValue?: string;
  description?: string;
}

export interface McpTemplateDefinition {
  id: string;
  title: string;
  description: string;
  transport: McpTransport;
  defaultName: string;
  defaultScope: McpScope;
  command?: string;
  args?: string[];
  url?: string;
  env?: Record<string, string>;
  headers?: Record<string, string>;
  fields: McpTemplateField[];
  notes?: string[];
}

export interface McpConfigDiffPreview {
  name: string;
  scope: McpScope;
  exists: boolean;
  before: string;
  after: string;
  diff: string;
}

// --- Webview -> Extension ---

export interface SendTextMessage {
  type: 'sendMessage';
  text: string;
  /** Codex only: user approved interrupting a running turn to steer the next prompt. */
  steer?: boolean;
}

export interface SendMessageWithImages {
  type: 'sendMessageWithImages';
  text: string;
  images: WebviewImageData[];
  /** Codex only: user approved interrupting a running turn to steer the next prompt. */
  steer?: boolean;
}

export interface QueuePromptUntilUsageResetRequest {
  type: 'queuePromptUntilUsageReset';
  text: string;
  images?: WebviewImageData[];
}

export interface ScheduleMessageRequest {
  type: 'scheduleMessage';
  text: string;
  images?: WebviewImageData[];
  scheduledAtMs: number;
}

export interface CancelScheduledMessageRequest {
  type: 'cancelScheduledMessage';
}

export interface CancelRequest {
  type: 'cancelRequest';
}

export interface CompactRequest {
  type: 'compact';
  instructions?: string;
}

/**
 * "Compact Session" (token-saving handoff): read the current session, summarize
 * it into a comprehensive self-contained continuation prompt, copy it to the
 * clipboard, and open a fresh tab with that prompt pre-filled in the input.
 * Distinct from `compact` (the CLI's in-place context compaction).
 */
export interface CompactSessionRequest {
  type: 'compactSession';
}

export interface StartSessionRequest {
  type: 'startSession';
  workspacePath?: string;
}

export interface StopSessionRequest {
  type: 'stopSession';
}

export interface ResumeSessionRequest {
  type: 'resumeSession';
  sessionId: string;
}

export interface ForkSessionRequest {
  type: 'forkSession';
  sessionId: string;
}

export interface WebviewReady {
  type: 'ready';
}

export interface PickFilesRequest {
  type: 'pickFiles';
}

/** Shift+drop of files dragged from the VS Code Explorer / editor tabs onto the chat panel; the extension resolves them to filesystem paths and answers with filePathsPicked */
export interface ResolveDroppedFilesRequest {
  type: 'resolveDroppedFiles';
  /** Absolute filesystem paths (VS Code "CodeFiles" drag payload, includes folders) */
  paths: string[];
  /** Resource URI strings ("ResourceURLs" and text/uri-list drag payloads) */
  uris: string[];
}

/** A file dropped from the OS file manager (the webview sees its contents, never its path) */
export interface DroppedFileContent {
  name: string;
  base64: string;
}

/** Shift+drop of files from the OS file manager onto the chat panel; the extension saves copies to a temp folder and answers with filePathsPicked */
export interface SaveDroppedFilesRequest {
  type: 'saveDroppedFiles';
  files: DroppedFileContent[];
}

/** An OS file drag entered the chat panel: the extension snapshots the File Explorer / Desktop selection while the user is still dragging */
export interface OsFileDragStartedRequest {
  type: 'osFileDragStarted';
}

/** Metadata of one item dropped from the OS file manager (no contents, no path) */
export interface DroppedOsItemMeta {
  name: string;
  /** Bytes; -1 for folders */
  size: number;
  /** File.lastModified (ms since epoch); 0 when unknown */
  lastModified: number;
  isDirectory: boolean;
}

/** Map OS-dropped items to their original paths by matching them against the File Explorer / Desktop selection; answered by osDroppedFilesResolved */
export interface ResolveOsDroppedFilesRequest {
  type: 'resolveOsDroppedFiles';
  dropId: number;
  items: DroppedOsItemMeta[];
}

export interface ClearSessionRequest {
  type: 'clearSession';
  workspacePath?: string;
}

export interface SetModelRequest {
  type: 'setModel';
  model: string;
}

export interface SetClaudeEffortRequest {
  type: 'setClaudeEffort';
  effort: ClaudeEffortLevel;
}

export interface SetClaudeFastModeRequest {
  type: 'setClaudeFastMode';
  fastMode: boolean;
}

export interface SetProviderRequest {
  type: 'setProvider';
  provider: ProviderId;
}

export interface OpenProviderTabRequest {
  type: 'openProviderTab';
  provider: ProviderId;
}

export interface OpenMultiParticipantRequest {
  type: 'openMultiParticipant';
}

export interface OpenSmartSearchRequest {
  type: 'openSmartSearch';
  /** 'claude' or 'codex' — Smart Search runs the picked agent in a search-only tab. */
  provider: 'claude' | 'codex';
  /** Model id (Claude model id or Codex model id). Empty string = use default. */
  model: string;
}

export interface OpenSessionFromSearchRequest {
  type: 'openSessionFromSearch';
  sessionId: string;
  provider: ProviderId;
}

export interface SwitchProviderWithContextRequest {
  type: 'switchProviderWithContext';
  targetProvider: 'claude' | 'codex';
  keepSourceOpen?: boolean;
}

export interface McpRefreshRequest {
  type: 'mcpRefresh';
}

export interface McpOpenConfigRequest {
  type: 'mcpOpenConfig';
  scope?: McpScope;
}

export interface McpOpenLogsRequest {
  type: 'mcpOpenLogs';
}

export interface McpAddServerRequest {
  type: 'mcpAddServer';
  name: string;
  config: McpServerConfig;
  scope: McpScope;
}

export interface McpPreviewAddServerRequest {
  type: 'mcpPreviewAddServer';
  name: string;
  config: McpServerConfig;
  scope: McpScope;
}

export interface McpRemoveServerRequest {
  type: 'mcpRemoveServer';
  name: string;
  scope: McpScope;
}

export interface McpResetProjectChoicesRequest {
  type: 'mcpResetProjectChoices';
}

export interface McpImportDesktopRequest {
  type: 'mcpImportDesktop';
}

export interface McpRestartSessionRequest {
  type: 'mcpRestartSession';
}

export interface SetCodexReasoningEffortRequest {
  type: 'setCodexReasoningEffort';
  effort: CodexReasoningEffort;
}

export interface SetCodexServiceTierRequest {
  type: 'setCodexServiceTier';
  serviceTier: CodexServiceTier;
}

export interface SetTypingThemeRequest {
  type: 'setTypingTheme';
  theme: TypingTheme;
}

export interface SetMessageColorSchemeRequest {
  type: 'setMessageColorScheme';
  scheme: MessageColorScheme;
}

export interface ShowHistoryRequest {
  type: 'showHistory';
}

export interface OpenPlanDocsRequest {
  type: 'openPlanDocs';
}

export interface PlanApprovalResponseMessage {
  type: 'planApprovalResponse';
  action: 'approve' | 'approveClearBypass' | 'approveManual' | 'reject' | 'feedback' | 'questionAnswer';
  feedback?: string;
  /** The tool that triggered the approval (ExitPlanMode / AskUserQuestion).
   *  Sent by the webview so the handler can identify the tool even if the
   *  `result` event already cleared `pendingApprovalTool`. */
  toolName?: string;
  /** Selected option label(s) when answering AskUserQuestion */
  selectedOptions?: string[];
  /** Per-question answers when AskUserQuestion contains multiple questions.
   *  Ordered like the tool input `questions` array; `answers` holds the
   *  selected option label(s) or a single free-text answer. */
  questionAnswers?: { question: string; answers: string[] }[];
  /** `approveClearBypass` only: the approved plan text (ExitPlanMode input `plan`),
   *  used to seed the fresh session when the extension has no pending request to
   *  read it from. */
  plan?: string;
}

export interface OpenFileRequest {
  type: 'openFile';
  filePath: string;
}

/** Open the saved text of a refused prompt, optionally with one fragment selected. */
export interface OpenBlockedPromptFileRequest {
  type: 'openBlockedPromptFile';
  /** Must be a file inside ClaUi's own blocked-prompts folder; anything else is refused. */
  filePath: string;
  range?: BlockedPromptFileRange;
}

export interface OpenUrlRequest {
  type: 'openUrl';
  url: string;
}

export interface OpenFeedbackRequest {
  type: 'openFeedback';
}

export type FeedbackActionValue = 'bug' | 'feature' | 'email' | 'fullBugReport';

export interface FeedbackActionRequest {
  type: 'feedbackAction';
  action: FeedbackActionValue;
}

export interface GetPromptHistoryRequest {
  type: 'getPromptHistory';
  scope: 'project' | 'global';
}

export interface EditAndResendRequest {
  type: 'editAndResend';
  text: string;
}

export interface RequestSessionRecapSnapshot {
  type: 'requestSessionRecapSnapshot';
}

export interface ForkFromMessageRequest {
  type: 'forkFromMessage';
  sessionId: string;
  /** Index of the user message to fork from (0-based in the messages array) */
  forkMessageIndex: number;
  /** The text content of the user message being forked */
  promptText: string;
  /** Conversation history up to (but not including) the fork message */
  messages: SerializedChatMessage[];
  /** `promptText` was refused by a hook: Remote Control must not record it. */
  promptWasBlocked?: boolean;
}

export interface SetPermissionModeRequest {
  type: 'setPermissionMode';
  mode: 'full-access' | 'supervised';
}

export interface GitPushRequest {
  type: 'gitPush';
}

export interface GitPushConfigRequest {
  type: 'gitPushConfig';
  instruction: string;
}

export interface GetGitPushSettingsRequest {
  type: 'getGitPushSettings';
}

/** Request the joined list of worktrees + the sessions running on each. */
export interface GetWorktreeListRequest {
  type: 'getWorktreeList';
}

/** Create a new worktree; optionally auto-start a session inside it. */
export interface CreateWorktreeRequest {
  type: 'createWorktree';
  name: string;
  baseBranch?: string;
  startSession: boolean;
}

/** Start a new session inside an existing worktree directory. */
export interface CreateWorktreeSessionRequest {
  type: 'createWorktreeSession';
  worktreePath: string;
}

/** Remove a worktree; `force` discards dirty/untracked changes. */
export interface RemoveWorktreeRequest {
  type: 'removeWorktree';
  worktreePath: string;
  force?: boolean;
}

/** Reveal a worktree directory in the OS file explorer. */
export interface OpenWorktreeFolderRequest {
  type: 'openWorktreeFolder';
  worktreePath: string;
}

/** Focus the tab whose session runs in a given worktree. */
export interface FocusWorktreeSessionRequest {
  type: 'focusWorktreeSession';
  tabId: string;
}

/** List local branches (target dropdown in the merge wizard). */
export interface ListBranchesRequest {
  type: 'listBranches';
}

/** Read-only "merge <source> into <target>" analysis for the wizard. */
export interface GetMergePreviewRequest {
  type: 'getMergePreview';
  sourcePath: string;
  targetBranch?: string;
}

/** Commit everything in the source worktree before merging it. */
export interface CommitWorktreeRequest {
  type: 'commitWorktree';
  worktreePath: string;
  message: string;
  /** The wizard's current target, so a fresh preview can be returned post-commit. */
  targetBranch?: string;
}

/** Run a merge of the source worktree's branch into a target branch. */
export interface PerformMergeRequest {
  type: 'performMerge';
  sourcePath: string;
  targetBranch: string;
  strategy: 'merge' | 'squash' | 'ff';
  commitMessage?: string;
  allowMainSwitch: boolean;
  removeAfter: boolean;
  pushAfter: boolean;
}

/** Abort a paused merge sitting in a worktree. */
export interface AbortMergeRequest {
  type: 'abortMerge';
  targetPath: string;
  squash: boolean;
}

/** Finalize a merge once conflicts are resolved. */
export interface CompleteMergeRequest {
  type: 'completeMerge';
  targetPath: string;
  squash: boolean;
  message?: string;
  preSha?: string;
}

/** Undo a completed merge (revert by default, guarded discard when unpushed). */
export interface UndoMergeRequest {
  type: 'undoMerge';
  targetPath: string;
  mode: 'revert' | 'discard';
  strategy: 'merge' | 'squash' | 'ff';
  newSha: string;
  preSha?: string;
}

/** Open conflicted files in the editor so the user can resolve them. */
export interface OpenConflictFilesRequest {
  type: 'openConflictFiles';
  targetPath: string;
  files: string[];
}

/** Start a fresh, merge-focused Claude session seeded with the conflict file list. */
export interface StartMergeAssistantRequest {
  type: 'startMergeAssistant';
  /** Target checkout where the conflict markers and unmerged index actually live. */
  targetPath: string;
  conflictFiles: string[];
  sourceBranch: string;
  targetBranch: string;
}

/** Send a user turn to the running merge assistant. */
export interface SendMergeAssistantMessageRequest {
  type: 'sendMergeAssistantMessage';
  text: string;
}

/** Stop (kill) the merge assistant before any merge teardown. */
export interface StopMergeAssistantRequest {
  type: 'stopMergeAssistant';
}

/** Re-read the unmerged paths from git after the assistant acts. */
export interface RefreshMergeConflictsRequest {
  type: 'refreshMergeConflicts';
  targetPath: string;
}

export interface SetCustomSnippetRequest {
  type: 'setCustomSnippet';
  text: string;
}

export interface GetCustomSnippetRequest {
  type: 'getCustomSnippet';
}

export interface TranslateMessageRequest {
  type: 'translateMessage';
  messageId: string;
  /** Text content to translate (code blocks already stripped by the webview) */
  textContent: string;
  /** Target language selected in the webview (fallback to config when omitted) */
  language?: string;
}

export interface FileSearchRequest {
  type: 'fileSearch';
  query: string;
  requestId: number;
}

// --- Chat Search ---

export interface ChatSearchProjectRequest {
  type: 'chatSearchProject';
  query: string;
  requestId: number;
}

export interface ChatSearchResumeSessionRequest {
  type: 'chatSearchResumeSession';
  sessionId: string;
}

export interface ChatSearchProjectResult {
  sessionId: string;
  sessionLabel: string;
  mtime: number;
  matchSnippet: string;
  matchRole: 'user' | 'assistant';
}

export interface SetAchievementsEnabledRequest {
  type: 'setAchievementsEnabled';
  enabled: boolean;
}

export interface SetVitalsEnabledRequest {
  type: 'setVitalsEnabled';
  enabled: boolean;
}

export interface SetTabLayoutRequest {
  type: 'setTabLayout';
  layout: 'horizontal' | 'vertical';
}

/**
 * User resized (or double-clicked to reset) the in-webview vertical tab rail.
 * The extension persists the width and re-broadcasts it to every tab so the
 * choice is shared across tabs and survives reloads and layout switches.
 * `width: null` restores the CSS default.
 */
export interface SetVerticalTabRailWidthRequest {
  type: 'setVerticalTabRailWidth';
  width: number | null;
}

export interface FocusTabRequest {
  type: 'focusTab';
  tabId: string;
}

export interface CloseTabRequest {
  type: 'closeTab';
  tabId: string;
}

export interface ReorderTabsRequest {
  type: 'reorderTabs';
  tabIds: string[];
}

export interface RequestTabListRequest {
  type: 'requestTabList';
}

/**
 * Group-aware tab move used by the grouped vertical rail. Unlike the flat
 * `reorderTabs`, this carries an explicit target folder and an index *within
 * that folder's tab-only sibling list*, so cross-folder drops are unambiguous.
 */
export interface MoveTabInNavigationRequest {
  type: 'moveTabInNavigation';
  tabId: string;
  /** Destination folder id, or null for the top-level ("Ungrouped") list. */
  targetGroupId: string | null;
  /** Insertion index in the destination folder's tab list (extension clamps). */
  targetIndex: number;
}

/** Toggle a folder's collapsed state in the vertical rail (persisted per-workspace). */
export interface SetGroupCollapsedRequest {
  type: 'setGroupCollapsed';
  groupId: string;
  collapsed: boolean;
}

/** Rail "+" affordance: create a new top-level folder (routes to the existing command). */
export interface CreateTabGroupRequest {
  type: 'createTabGroup';
}

/** Close (delete) an EMPTY folder from the rail. Extension re-validates emptiness. */
export interface CloseTabGroupRequest {
  type: 'closeTabGroup';
  groupId: string;
}

/** Focus an open document listed in the rail's Files section. */
export interface FocusDocumentRequest {
  type: 'focusDocument';
  docId: string;
}

/** Close an open document listed in the rail's Files section. */
export interface CloseDocumentRequest {
  type: 'closeDocument';
  docId: string;
}

export interface SetDetailedDiffViewEnabledRequest {
  type: 'setDetailedDiffViewEnabled';
  enabled: boolean;
}

export interface SetAdventureWidgetEnabledRequest {
  type: 'setAdventureWidgetEnabled';
  enabled: boolean;
}

export interface SetWeatherWidgetEnabledRequest {
  type: 'setWeatherWidgetEnabled';
  enabled: boolean;
}

export interface SetActivitySummaryEnabledRequest {
  type: 'setActivitySummaryEnabled';
  enabled: boolean;
}

export interface SetTranslationLanguageRequest {
  type: 'setTranslationLanguage';
  language: string;
}

export interface AdventureDebugLogMessage {
  type: 'adventureDebugLog';
  source: 'engine' | 'maze';
  event: string;
  payload?: Record<string, unknown>;
  ts: number;
}

export interface UiDebugLogMessage {
  type: 'uiDebugLog';
  source: string;
  event: string;
  payload?: Record<string, unknown>;
  ts: number;
}

export interface GetAchievementsSnapshotRequest {
  type: 'getAchievementsSnapshot';
}

export interface OpenSettingsRequest {
  type: 'openSettings';
  query: string;
}

/** One OpenAI-compatible provider profile as edited in the Council settings UI
 *  (mirrors claudeMirror.bridge.openaiProviders entries). */
export interface CouncilOpenAiProvider {
  id: string;
  label?: string;
  baseUrl: string;
  apiKey?: string;
  apiKeyEnv?: string;
  apiKeyFile?: string;
  models?: string[];
}

/** Full council configuration exchanged with the Council settings panel. */
export interface CouncilSettingsPayload {
  enabled: boolean;
  members: string[];
  chair: string;
  timeoutMs: number;
  providers: CouncilOpenAiProvider[];
}

/** Which council engines are runnable on this machine (for availability hints). */
export interface CouncilEngineDetection {
  claude: boolean;
  codex: boolean;
  grok: boolean;
  node: boolean;
}

/** Panel opened -> ask the extension for the current council configuration. */
export interface GetCouncilSettingsRequest {
  type: 'getCouncilSettings';
}

/** Panel Save -> persist the council configuration to VS Code settings. */
export interface SetCouncilSettingsMessage {
  type: 'setCouncilSettings';
  settings: CouncilSettingsPayload;
}

export interface OpenTerminalRequest {
  type: 'openTerminal';
  command?: string;
}

export interface CopyToClipboardRequest {
  type: 'copyToClipboard';
  text: string;
}

export interface OpenHtmlPreviewRequest {
  type: 'openHtmlPreview';
  html: string;
}

export interface OpenCodexLoginRequest {
  type: 'openCodexLogin';
}

export interface ClaudeAuthLoginRequest {
  type: 'claudeAuthLogin';
}

export interface ClaudeAuthLogoutRequest {
  type: 'claudeAuthLogout';
}

export interface ClaudeAuthStatusRequest {
  type: 'claudeAuthStatus';
}

export interface PickCodexCliPathRequest {
  type: 'pickCodexCliPath';
}

export interface AutoDetectCodexCliPathRequest {
  type: 'autoDetectCodexCliPath';
}

export interface AutoSetupCodexCliRequest {
  type: 'autoSetupCodexCli';
}

export interface SetTurnAnalysisEnabledRequest {
  type: 'setTurnAnalysisEnabled';
  enabled: boolean;
}

export interface SetAnalysisModelRequest {
  type: 'setAnalysisModel';
  model: string;
}

export interface GetProjectAnalyticsRequest {
  type: 'getProjectAnalytics';
}

/** Session connection card ("!" above the prompt enhancer): ask for this tab's Remote Control details. */
export interface GetSessionConnectionInfoRequest {
  type: 'getSessionConnectionInfo';
}

export interface EnhancePromptRequest {
  type: 'enhancePrompt';
  text: string;
  model?: string;
}

export interface SetAutoEnhanceRequest {
  type: 'setAutoEnhance';
  enabled: boolean;
}

export interface SetEnhancerModelRequest {
  type: 'setEnhancerModel';
  model: string;
}

// --- Babel Fish (Webview -> Extension) ---

export interface SetBabelFishEnabledRequest {
  type: 'setBabelFishEnabled';
  enabled: boolean;
}

// --- Prompt Translation (Webview -> Extension) ---

export interface TranslatePromptRequest {
  type: 'translatePrompt';
  text: string;
}

export interface SetPromptTranslationEnabledRequest {
  type: 'setPromptTranslationEnabled';
  enabled: boolean;
}

export interface SetAutoTranslateRequest {
  type: 'setAutoTranslate';
  enabled: boolean;
}

// --- Skill Generation (Webview -> Extension) ---

export interface SetSkillGenEnabledRequest {
  type: 'setSkillGenEnabled';
  enabled: boolean;
}

export interface SetSkillGenThresholdRequest {
  type: 'setSkillGenThreshold';
  threshold: number;
}

export interface SkillGenTriggerRequest {
  type: 'skillGenTrigger';
}

export interface SkillGenCancelRequest {
  type: 'skillGenCancel';
}

export interface GetSkillGenStatusRequest {
  type: 'getSkillGenStatus';
}

export interface SkillGenUiLogMessage {
  type: 'skillGenUiLog';
  level: 'INFO' | 'DEBUG';
  event: string;
  data?: Record<string, unknown>;
}

export interface SkillUsageReportMessage {
  type: 'skillUsageReport';
  skillName: string;
}

export interface OpenSkillGenGuideRequest {
  type: 'openSkillGenGuide';
}

export interface SkillGenOnboardingDecisionRequest {
  type: 'skillGenOnboardingDecision';
  accepted: boolean;
}

export interface SetGitHubSyncEnabledRequest {
  type: 'setGitHubSyncEnabled';
  enabled: boolean;
}

// --- GitHub Sync (Webview -> Extension) ---

export interface GitHubSyncRequest {
  type: 'githubSync';
  action: 'connect' | 'publish' | 'disconnect';
}

export interface AddFriendRequest {
  type: 'addFriend';
  username: string;
}

export interface RemoveFriendRequest {
  type: 'removeFriend';
  username: string;
}

export interface RefreshFriendsRequest {
  type: 'refreshFriends';
}

export interface GetCommunityDataRequest {
  type: 'getCommunityData';
}

export interface CopyShareCardRequest {
  type: 'copyShareCard';
  format: 'markdown' | 'shields-badge';
}

export interface CodexConsultRequest {
  type: 'codexConsult';
  question: string;
}

// --- Review Loop (Webview -> Extension) ---

/** Start the automatic Claude<->Codex review loop on the active tab. */
export interface ReviewLoopStartRequest {
  type: 'reviewLoopStart';
}

/** Stop an in-flight review loop on the active tab. */
export interface ReviewLoopStopRequest {
  type: 'reviewLoopStop';
}

/** Toggle whether the review loop auto-starts after each work turn. */
export interface SetReviewLoopAutoStartRequest {
  type: 'setReviewLoopAutoStart';
  enabled: boolean;
}

/** Toggle auto-continue-on-limit: when a Claude session/usage limit is detected,
 *  automatically queue the continuation prompt to send one minute after reset. */
export interface SetAutoContinueOnLimitRequest {
  type: 'setAutoContinueOnLimit';
  enabled: boolean;
}

/** Per-session override: enable/disable auto-review for the current tab only. */
export interface SetReviewLoopSessionEnabledRequest {
  type: 'setReviewLoopSessionEnabled';
  enabled: boolean;
}

/** Set the max review rounds. Clamped to 1-20 on the extension side too. */
export interface SetReviewLoopMaxRoundsRequest {
  type: 'setReviewLoopMaxRounds';
  value: number;
}

export interface SetApiKeyRequest {
  type: 'setApiKey';
  apiKey: string;  // empty string = clear the key
}

export interface RequestUsageMessage {
  type: 'requestUsage';
}

// --- Memory dashboard (Webview -> Extension) ---

export interface RequestMemoryStreamRequest {
  type: 'requestMemoryStream';
  /** True to start streaming; false to stop. */
  enabled: boolean;
  /** Sampling interval in ms. Clamped on the extension side. Default 2500. */
  intervalMs?: number;
}

export interface SetUsageWidgetEnabledRequest {
  type: 'setUsageWidgetEnabled';
  enabled: boolean;
}

export interface SetRestoreSessionsEnabledRequest {
  type: 'setRestoreSessionsEnabled';
  enabled: boolean;
}

// --- Agent Teams (Webview -> Extension) ---

export interface TeamPanelOpenRequest {
  type: 'teamPanelOpen';
}

export interface TeamSendMessageRequest {
  type: 'teamSendMessage';
  agentName: string;
  content: string;
}

export interface TeamCreateTaskRequest {
  type: 'teamCreateTask';
  subject: string;
  description?: string;
}

export interface TeamUpdateTaskRequest {
  type: 'teamUpdateTask';
  taskId: number;
  updates: {
    status?: 'pending' | 'in_progress' | 'completed' | 'blocked';
    owner?: string;
  };
}

export interface TeamShutdownAgentRequest {
  type: 'teamShutdownAgent';
  agentName: string;
}

// --- Bug Report (Webview -> Extension) ---

export interface BugReportInitRequest {
  type: 'bugReportInit';
  context?: BugReportContext;
}

export interface BugReportChatRequest {
  type: 'bugReportChat';
  message: string;
}

export interface BugReportApproveScriptRequest {
  type: 'bugReportApproveScript';
  command: string;
  index: number;
}

export interface BugReportSubmitRequest {
  type: 'bugReportSubmit';
  mode: 'quick' | 'ai';
  description?: string;
}

export interface BugReportGetPreviewRequest {
  type: 'bugReportGetPreview';
}

export interface BugReportCloseRequest {
  type: 'bugReportClose';
}

export interface BugReportContext {
  source?: 'mcp';
  title?: string;
  quickDescription?: string;
  aiPrompt?: string;
  metadataText?: string;
}

// --- Multi-Participant (Webview -> Extension) ---

export interface MpJoinSessionRequest {
  type: 'mpJoinSession';
  serverUrl?: string;
  humanName: string;
  agentName: string;
  agentProvider: MPAgentProvider;
  sessionNumber?: number;
  sessionName?: string;
  mode?: 'create' | 'join';
  password?: string;
}

export interface MpLeaveSessionRequest {
  type: 'mpLeaveSession';
}

export interface MpSendMessageRequest {
  type: 'mpSendMessage';
  rawBody: string;
}

export interface MpTypingIndicatorRequest {
  type: 'mpTypingIndicator';
  state: Extract<MPParticipantActivityState, 'idle' | 'typing'>;
}

export interface MpApprovalDecisionRequest {
  type: 'mpApprovalDecision';
  eventId: string;
  decision: MPApprovalDecisionPayload;
}

export interface MpRenameParticipantRequest {
  type: 'mpRenameParticipant';
  participantId: string;
  newDisplayName: string;
}

export interface MpCancelAgentRequest {
  type: 'mpCancelAgent';
  deliveryId: string;
  agentParticipantId?: string;
}

export interface MpStopA2ARequest {
  type: 'mpStopA2A';
}

export interface MpResetSessionRequest {
  type: 'mpResetSession';
}

export interface MpAddReactionRequest {
  type: 'mpAddReaction';
  messageId: string;
  emoji: string;
}

export interface MpRemoveReactionRequest {
  type: 'mpRemoveReaction';
  messageId: string;
  emoji: string;
}

// --- What's New (post-update banner) ---

/** User dismissed the What's New banner (persisted; clears it in every tab). */
export interface WhatsNewDismissRequest {
  type: 'whatsNewDismiss';
}

/** "Full changelog" button: open the bundled changelog in the markdown preview. */
export interface WhatsNewOpenChangelogRequest {
  type: 'whatsNewOpenChangelog';
}

/** Sent on every webview mount so a rebuilt webview (reload, deep-hibernation wake) gets the current banner state. */
export interface WhatsNewRequestStateRequest {
  type: 'whatsNewRequestState';
}

// --- Remote Control (Phone & Web): continue THIS chat in the Claude app / claude.ai/code ---

/** Turn on Remote Control for this tab's session (or retry / reconnect after an error or pause). */
export interface ClaudeRemoteEnableRequest {
  type: 'claudeRemoteEnable';
}

/** Turn off Remote Control for this tab's session (the chat keeps running locally). */
export interface ClaudeRemoteDisableRequest {
  type: 'claudeRemoteDisable';
}

/** Copy this tab's claude.ai session link to the clipboard. */
export interface ClaudeRemoteCopyLinkRequest {
  type: 'claudeRemoteCopyLink';
}

/** Open this tab's claude.ai session link in the browser. */
export interface ClaudeRemoteOpenLinkRequest {
  type: 'claudeRemoteOpenLink';
}

/** Sent on every webview mount to receive this tab's Remote Control state. */
export interface ClaudeRemoteRequestStateRequest {
  type: 'claudeRemoteRequestState';
}

export type WebviewToExtensionMessage =
  | GetCouncilSettingsRequest
  | SetCouncilSettingsMessage
  | SendTextMessage
  | SendMessageWithImages
  | WakeFromHibernationRequest
  | WakeFromDeepHibernationRequest
  | SleepThisTabRequest
  | QueuePromptUntilUsageResetRequest
  | ScheduleMessageRequest
  | CancelScheduledMessageRequest
  | CancelRequest
  | CompactRequest
  | CompactSessionRequest
  | StartSessionRequest
  | StopSessionRequest
  | ResumeSessionRequest
  | ForkSessionRequest
  | WebviewReady
  | PickFilesRequest
  | ResolveDroppedFilesRequest
  | SaveDroppedFilesRequest
  | OsFileDragStartedRequest
  | ResolveOsDroppedFilesRequest
  | ClearSessionRequest
  | SetModelRequest
  | SetClaudeEffortRequest
  | SetClaudeFastModeRequest
  | SetProviderRequest
  | OpenProviderTabRequest
  | OpenMultiParticipantRequest
  | OpenSmartSearchRequest
  | OpenSessionFromSearchRequest
  | SwitchProviderWithContextRequest
  | McpRefreshRequest
  | McpOpenConfigRequest
  | McpOpenLogsRequest
  | McpAddServerRequest
  | McpPreviewAddServerRequest
  | McpRemoveServerRequest
  | McpResetProjectChoicesRequest
  | McpImportDesktopRequest
  | McpRestartSessionRequest
  | SetCodexReasoningEffortRequest
  | SetCodexServiceTierRequest
  | SetTypingThemeRequest
  | SetMessageColorSchemeRequest
  | ShowHistoryRequest
  | OpenPlanDocsRequest
  | PlanApprovalResponseMessage
  | OpenFileRequest
  | OpenBlockedPromptFileRequest
  | OpenUrlRequest
  | OpenFeedbackRequest
  | FeedbackActionRequest
  | GetPromptHistoryRequest
  | EditAndResendRequest
  | RequestSessionRecapSnapshot
  | ForkFromMessageRequest
  | SetPermissionModeRequest
  | GitPushRequest
  | GitPushConfigRequest
  | GetGitPushSettingsRequest
  | GetWorktreeListRequest
  | CreateWorktreeRequest
  | CreateWorktreeSessionRequest
  | RemoveWorktreeRequest
  | OpenWorktreeFolderRequest
  | FocusWorktreeSessionRequest
  | ListBranchesRequest
  | GetMergePreviewRequest
  | CommitWorktreeRequest
  | PerformMergeRequest
  | AbortMergeRequest
  | CompleteMergeRequest
  | UndoMergeRequest
  | OpenConflictFilesRequest
  | StartMergeAssistantRequest
  | SendMergeAssistantMessageRequest
  | StopMergeAssistantRequest
  | RefreshMergeConflictsRequest
  | SetCustomSnippetRequest
  | GetCustomSnippetRequest
  | TranslateMessageRequest
  | FileSearchRequest
  | SetAchievementsEnabledRequest
  | GetAchievementsSnapshotRequest
  | SetVitalsEnabledRequest
  | SetTabLayoutRequest
  | SetVerticalTabRailWidthRequest
  | FocusTabRequest
  | CloseTabRequest
  | ReorderTabsRequest
  | RequestTabListRequest
  | MoveTabInNavigationRequest
  | SetGroupCollapsedRequest
  | CreateTabGroupRequest
  | CloseTabGroupRequest
  | FocusDocumentRequest
  | CloseDocumentRequest
  | SetDetailedDiffViewEnabledRequest
  | SetAdventureWidgetEnabledRequest
  | SetWeatherWidgetEnabledRequest
  | SetActivitySummaryEnabledRequest
  | SetTranslationLanguageRequest
  | AdventureDebugLogMessage
  | UiDebugLogMessage
  | OpenSettingsRequest
  | OpenTerminalRequest
  | CopyToClipboardRequest
  | OpenHtmlPreviewRequest
  | OpenCodexLoginRequest
  | ClaudeAuthLoginRequest
  | ClaudeAuthLogoutRequest
  | ClaudeAuthStatusRequest
  | PickCodexCliPathRequest
  | AutoDetectCodexCliPathRequest
  | AutoSetupCodexCliRequest
  | SetTurnAnalysisEnabledRequest
  | SetAnalysisModelRequest
  | GetProjectAnalyticsRequest
  | GetSessionConnectionInfoRequest
  | EnhancePromptRequest
  | SetAutoEnhanceRequest
  | SetEnhancerModelRequest
  | SetBabelFishEnabledRequest
  | TranslatePromptRequest
  | SetPromptTranslationEnabledRequest
  | SetAutoTranslateRequest
  | SetSkillGenEnabledRequest
  | SetSkillGenThresholdRequest
  | SkillGenTriggerRequest
  | SkillGenCancelRequest
  | GetSkillGenStatusRequest
  | SkillGenUiLogMessage
  | SkillUsageReportMessage
  | OpenSkillGenGuideRequest
  | SkillGenOnboardingDecisionRequest
  | SetGitHubSyncEnabledRequest
  | GitHubSyncRequest
  | AddFriendRequest
  | RemoveFriendRequest
  | RefreshFriendsRequest
  | GetCommunityDataRequest
  | CopyShareCardRequest
  | CodexConsultRequest
  | SetApiKeyRequest
  | RequestUsageMessage
  | RequestMemoryStreamRequest
  | SetUsageWidgetEnabledRequest
  | SetRestoreSessionsEnabledRequest
  | GetTokenRatioDataRequest
  | ClearTokenRatioDataRequest
  | ForceResampleTokenRatioRequest
  | BugReportInitRequest
  | BugReportChatRequest
  | BugReportApproveScriptRequest
  | BugReportSubmitRequest
  | BugReportGetPreviewRequest
  | BugReportCloseRequest
  | MpJoinSessionRequest
  | MpLeaveSessionRequest
  | MpSendMessageRequest
  | MpTypingIndicatorRequest
  | MpApprovalDecisionRequest
  | MpRenameParticipantRequest
  | MpCancelAgentRequest
  | MpStopA2ARequest
  | MpResetSessionRequest
  | MpAddReactionRequest
  | MpRemoveReactionRequest
  | TeamPanelOpenRequest
  | TeamSendMessageRequest
  | TeamCreateTaskRequest
  | TeamUpdateTaskRequest
  | TeamShutdownAgentRequest
  | SetSummaryModeEnabledRequest
  | SetVpmEnabledRequest
  | SetUltrathinkModeRequest
  | SetGoalStateRequest
  | StartBtwSessionRequest
  | SendBtwMessageRequest
  | CloseBtwSessionRequest
  | ChatSearchProjectRequest
  | ChatSearchResumeSessionRequest
  | CheckpointRevertRequest
  | CheckpointRedoRequest
  | WorkstreamMapOpenRequest
  | WorkstreamMapRequestDataRequest
  | WorkstreamMapReclassifyRequest
  | WorkstreamMapApplyEditRequest
  | WorkstreamMapNaturalLanguageEditRequest
  | WorkstreamMapOpenSessionRequest
  | WorkstreamMapDismissResumeViewRequest
  | WorkstreamMapSaveSnapshotRequest
  | WorkstreamMapImportExternalFolderRequest
  | WorkstreamPortfolioRequestDataRequest
  | WorkstreamPortfolioOpenProjectRequest
  | ParticleAcceleratorGetStatusRequest
  | ParticleAcceleratorSetEnabledRequest
  | ParticleAcceleratorInstallHooksRequest
  | ParticleAcceleratorUninstallHooksRequest
  | ParticleAcceleratorOpenTraceRequest
  | ParticleAcceleratorClearDataRequest
  | SecretProtectionGetStatusRequest
  | SecretProtectionSetSettingRequest
  | SecretProtectionGetAuditEventsRequest
  | SecretProtectionGetComplianceReportRequest
  | SuperParticleAcceleratorGetStatusRequest
  | SuperParticleAcceleratorSetEnabledRequest
  | SuperParticleAcceleratorSetModeRequest
  | SuperParticleAcceleratorGetAuditEventsRequest
  | SuperParticleAcceleratorCreateExceptionRequest
  | SuperParticleAcceleratorDeleteExceptionRequest
  | WorkspaceAccessGuardGetStatusRequest
  | WorkspaceAccessGuardSetEnabledRequest
  | WorkspaceAccessGuardSetModeRequest
  | WorkspaceAccessGuardGetAllowedRootsRequest
  | WorkspaceAccessGuardPickAllowedRootsRequest
  | WorkspaceAccessGuardAddAllowedRootsRequest
  | WorkspaceAccessGuardRemoveAllowedRootRequest
  | WorkspaceAccessGuardAddCurrentWorkspaceRequest
  | WorkspaceAccessGuardGetOrgPolicyStatusRequest
  | WorkspaceAccessGuardGetAuditEventsRequest
  | WorkspaceAccessGuardTestPathRequest
  | WorkspaceAccessGuardTestCommandRequest
  | ReviewLoopStartRequest
  | ReviewLoopStopRequest
  | SetReviewLoopAutoStartRequest
  | SetAutoContinueOnLimitRequest
  | SetReviewLoopSessionEnabledRequest
  | SetReviewLoopMaxRoundsRequest
  | WhatsNewDismissRequest
  | WhatsNewOpenChangelogRequest
  | WhatsNewRequestStateRequest
  | ClaudeRemoteEnableRequest
  | ClaudeRemoteDisableRequest
  | ClaudeRemoteCopyLinkRequest
  | ClaudeRemoteOpenLinkRequest
  | ClaudeRemoteRequestStateRequest;

// --- Super Particle Accelerator (Webview -> Extension) ---
export interface SuperParticleAcceleratorGetStatusRequest { type: 'superParticleAcceleratorGetStatus' }
export interface SuperParticleAcceleratorSetEnabledRequest { type: 'superParticleAcceleratorSetEnabled'; enabled: boolean }
export interface SuperParticleAcceleratorSetModeRequest { type: 'superParticleAcceleratorSetMode'; mode: 'block' | 'audit' }
export interface SuperParticleAcceleratorGetAuditEventsRequest { type: 'superParticleAcceleratorGetAuditEvents'; limit?: number }
export interface SuperParticleAcceleratorCreateExceptionRequest { type: 'superParticleAcceleratorCreateException'; exception: Record<string, unknown> }
export interface SuperParticleAcceleratorDeleteExceptionRequest { type: 'superParticleAcceleratorDeleteException'; exceptionId: string }

// --- Workspace Access Guard (Webview -> Extension) ---
export interface WorkspaceAccessGuardGetStatusRequest { type: 'workspaceAccessGuardGetStatus' }
export interface WorkspaceAccessGuardSetEnabledRequest { type: 'workspaceAccessGuardSetEnabled'; enabled: boolean }
export interface WorkspaceAccessGuardSetModeRequest { type: 'workspaceAccessGuardSetMode'; mode: 'block' | 'audit' }
export interface WorkspaceAccessGuardGetAllowedRootsRequest { type: 'workspaceAccessGuardGetAllowedRoots' }
export interface WorkspaceAccessGuardPickAllowedRootsRequest { type: 'workspaceAccessGuardPickAllowedRoots' }
export interface WorkspaceAccessGuardAddAllowedRootsRequest { type: 'workspaceAccessGuardAddAllowedRoots'; roots: string[] }
export interface WorkspaceAccessGuardRemoveAllowedRootRequest { type: 'workspaceAccessGuardRemoveAllowedRoot'; root: string }
export interface WorkspaceAccessGuardAddCurrentWorkspaceRequest { type: 'workspaceAccessGuardAddCurrentWorkspace' }
export interface WorkspaceAccessGuardGetOrgPolicyStatusRequest { type: 'workspaceAccessGuardGetOrgPolicyStatus' }
export interface WorkspaceAccessGuardGetAuditEventsRequest { type: 'workspaceAccessGuardGetAuditEvents'; limit?: number }
export interface WorkspaceAccessGuardTestPathRequest { type: 'workspaceAccessGuardTestPath'; value: string }
export interface WorkspaceAccessGuardTestCommandRequest { type: 'workspaceAccessGuardTestCommand'; command: string; cwd?: string }

// --- Particle Accelerator (Webview -> Extension) ---
export interface ParticleAcceleratorGetStatusRequest { type: 'particleAcceleratorGetStatus' }
export interface ParticleAcceleratorSetEnabledRequest { type: 'particleAcceleratorSetEnabled'; enabled: boolean }
export interface ParticleAcceleratorInstallHooksRequest { type: 'particleAcceleratorInstallHooks'; provider: 'claude' | 'codex' | 'both' }
export interface ParticleAcceleratorUninstallHooksRequest { type: 'particleAcceleratorUninstallHooks'; provider: 'claude' | 'codex' | 'both' }
export interface ParticleAcceleratorOpenTraceRequest { type: 'particleAcceleratorOpenTrace'; traceId: string }
export interface ParticleAcceleratorClearDataRequest { type: 'particleAcceleratorClearData'; scope: 'workspace' | 'all' }

// --- Secret Protection (Webview -> Extension) ---
export interface SecretProtectionGetStatusRequest { type: 'secretProtectionGetStatus' }
export interface SecretProtectionSetSettingRequest {
  type: 'secretProtectionSetSetting';
  key: keyof SecretProtectionSettings;
  value: SecretProtectionSettings[keyof SecretProtectionSettings];
}
export interface SecretProtectionGetAuditEventsRequest {
  type: 'secretProtectionGetAuditEvents';
  filter?: AuditEventFilter;
  limit?: number;
}
export interface SecretProtectionGetComplianceReportRequest {
  type: 'secretProtectionGetComplianceReport';
  filter?: AuditEventFilter;
}

export interface WebviewImageData {
  base64: string;
  mediaType: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';
}

// --- Extension -> Webview ---

export interface McpInventoryMessage {
  type: 'mcpInventory';
  servers: McpServerInfo[];
  pendingRestartCount: number;
  configPaths?: McpConfigPaths;
  lastError?: string;
}

export interface McpCatalogMessage {
  type: 'mcpCatalog';
  templates: McpTemplateDefinition[];
}

export interface McpDiffPreviewMessage {
  type: 'mcpDiffPreview';
  preview: McpConfigDiffPreview;
}

export interface McpOperationResultMessage {
  type: 'mcpOperationResult';
  success: boolean;
  operation: string;
  name?: string;
  error?: string;
  restartNeeded?: boolean;
  nextAction?: McpNextAction;
}

export interface ToggleMcpPanelMessage {
  type: 'toggleMcpPanel';
  open?: boolean;
  tab?: 'session' | 'workspace' | 'add' | 'debug';
}

export interface SessionStartedMessage {
  type: 'sessionStarted';
  sessionId: string;
  model: string;
  isResume?: boolean;
  provider?: ProviderId;
  /** 'chat' (default), 'search' for Smart Search tabs, or 'multiparticipant'. */
  tabKind?: 'chat' | 'search' | 'multiparticipant';
  /** Absolute worktree path when the session runs in a non-primary worktree, else null. */
  worktreePath?: string | null;
  /** Basename of worktreePath, shown as the in-chat worktree indicator, else null. */
  worktreeName?: string | null;
  claudeAccountProfileId?: string | null;
  claudeAccountProfileLabel?: string | null;
}

export interface SessionEndedMessage {
  type: 'sessionEnded';
  reason: 'stopped' | 'crashed' | 'completed';
}

export interface DlpMessageMetadata {
  secretsDetected?: boolean;
  redactionApplied?: boolean;
}

export interface StreamingTextMessage extends DlpMessageMetadata {
  type: 'streamingText';
  text: string;
  messageId: string;
  blockIndex: number;
}

export interface AssistantCompleteMessage extends DlpMessageMetadata {
  type: 'assistantMessage';
  messageId: string;
  content: ContentBlock[];
  model: string;
  thinkingEffort?: string;
}

export interface UserMessageDisplay extends DlpMessageMetadata {
  type: 'userMessage';
  content: ContentBlock[];
  // Origin of this user message. 'input' = typed by the user via the input box.
  // 'auto-prompt' = injected by ClaUi (e.g. team idle, queued/scheduled prompt).
  // Defaults to 'input' if absent. Only 'input' messages are eligible for
  // Fork / Revert / prompt-navigation buttons.
  source?: 'input' | 'auto-prompt';
}

/** Silent crash resume: assistant turn was cut off mid-stream by a crash. */
export interface InterruptedAssistantMessageMessage {
  type: 'interruptedAssistantMessage';
  /** Streaming message id to finalize and mark as interrupted. May be null if no streaming was in progress. */
  messageId: string | null;
}

/** Silent crash resume: a user-typed prompt was queued while the CLI is being respawned. */
export interface MessageDeferredMessage {
  type: 'messageDeferred';
  /** Stable id used to correlate deferred -> delivered/failed. */
  id: string;
  text: string;
}

/** Silent crash resume: a previously-deferred prompt was successfully sent to the resumed CLI. */
export interface MessageDeferredDeliveredMessage {
  type: 'messageDeferredDelivered';
  id: string;
}

/** Silent crash resume: the deferred prompt could not be delivered; restore text to input. */
export interface MessageDeferredFailedMessage {
  type: 'messageDeferredFailed';
  id: string;
  text: string;
  reason: 'timeout' | 'spawn-error' | 'exit-while-spawning' | 'cap-exhausted' | 'fresh-session';
}

/** Silent crash resume: lightweight banner state ("(reconnecting...)") shown only after a delay. */
export interface SilentResumeStatusMessage {
  type: 'silentResumeStatus';
  active: boolean;
}

/** Tab hibernation: toggles the "sleeping" banner above the input area. */
export interface HibernationStateMessage {
  type: 'hibernationState';
  hibernated: boolean;
}

/** Tab hibernation: the user clicked the sleeping banner to wake the CLI. */
export interface WakeFromHibernationRequest {
  type: 'wakeFromHibernation';
}

/** Deep hibernation: the user clicked the static placeholder page to wake the tab. */
export interface WakeFromDeepHibernationRequest {
  type: 'wakeFromDeepHibernation';
}

/**
 * One-click "Sleep" button in the status bar: put the tab that sent this
 * message to sleep now (CLI stopped at once; the webview content is unloaded
 * once the tab is no longer on screen).
 * No tabId: the receiving SessionTab hibernates itself.
 */
export interface SleepThisTabRequest {
  type: 'sleepThisTab';
}

/**
 * Synthetic content emitted by the CLI as a `type: "user"` envelope with
 * isMeta=true (e.g. skill body loaded into context, sub-agent dispatch
 * context, system reminders). Rendered as part of Claude's output flow,
 * never as a "YOU" message.
 */
export interface SyntheticToolContentMessage {
  type: 'syntheticToolContent';
  content: ContentBlock[];
  sourceToolUseID?: string;
}

export interface ToolUseStartMessage {
  type: 'toolUseStart';
  messageId: string;
  blockIndex: number;
  toolName: string;
  toolId: string;
}

export interface ToolUseInputMessage {
  type: 'toolUseInput';
  messageId: string;
  blockIndex: number;
  partialJson: string;
}

export interface ToolResultMessage extends DlpMessageMetadata {
  type: 'toolResult';
  toolId: string;
  content: string | ContentBlock[];
  isError: boolean;
}

export interface CostUpdateMessage {
  type: 'costUpdate';
  costUsd: number;
  totalCostUsd: number;
  inputTokens: number;
  outputTokens: number;
}

export interface ErrorMessage {
  type: 'error';
  message: string;
}

export interface ProcessBusyMessage {
  type: 'processBusy';
  busy: boolean;
}

export interface UsageLimitDetectedMessage {
  type: 'usageLimitDetected';
  active: boolean;
  resetAtMs?: number;
  resetDisplay: string;
  rawMessage: string;
}

export interface UsageQueuedPromptStateMessage {
  type: 'usageQueuedPromptState';
  queued: boolean;
  scheduledSendAtMs?: number;
  summary?: string;
}

export interface ScheduledMessageStateMessage {
  type: 'scheduledMessageState';
  scheduled: boolean;
  text?: string;
  scheduledAtMs?: number;
  summary?: string;
}

export interface MessageStartMessage {
  type: 'messageStart';
  messageId: string;
  model: string;
  inputTokens?: number;  // Total context tokens (input + cache_creation + cache_read) for real-time widget update
  thinkingEffort?: string;
}

export interface MessageStopMessage {
  type: 'messageStop';
}

export interface ThinkingEffortUpdateMessage {
  type: 'thinkingEffortUpdate';
  effort: string;
}

export interface FilePathsPickedMessage {
  type: 'filePathsPicked';
  paths: string[];
}

/** Answer to resolveOsDroppedFiles: original path per dropped item (same order), null where no unique match was found */
export interface OsDroppedFilesResolvedMessage {
  type: 'osDroppedFilesResolved';
  dropId: number;
  paths: Array<string | null>;
}

export interface TextSettingsMessage {
  type: 'textSettings';
  fontSize: number;
  fontFamily: string;
}

export interface TypingThemeSettingMessage {
  type: 'typingThemeSetting';
  theme: TypingTheme;
}

export interface MessageColorSchemeSettingMessage {
  type: 'messageColorSchemeSetting';
  scheme: MessageColorScheme;
}

export interface ModelSettingMessage {
  type: 'modelSetting';
  model: string;
}

/** Last model the Claude CLI resolved "Default" to (i.e. a session spawned with no
 *  --model flag). Lets the Model selector show "the model that will run" before the
 *  first turn's system/init event reports it. Empty string when none is known yet. */
export interface DefaultModelHintMessage {
  type: 'defaultModelHint';
  model: string;
}

/** Bridge Provider models (Grok / Antigravity / OpenAI-compatible) offered in
 *  the model picker. Values are namespaced `bridge:<backend>/<model>` and are
 *  routed to the bundled bridge runtime instead of the claude CLI. */
export interface BridgeModelOptionsMessage {
  type: 'bridgeModelOptions';
  options: { label: string; value: string }[];
}

/** Current council configuration + per-engine availability, pushed to the
 *  Council settings panel on open and after a save. */
export interface CouncilSettingsMessage {
  type: 'councilSettings';
  settings: CouncilSettingsPayload;
  detected: CouncilEngineDetection;
}

export interface ClaudeEffortSettingMessage {
  type: 'claudeEffortSetting';
  effort: ClaudeEffortLevel;
}

export interface ClaudeFastModeSettingMessage {
  type: 'claudeFastModeSetting';
  fastMode: boolean;
}

export interface ProviderSettingMessage {
  type: 'providerSetting';
  provider: ProviderId;
}

export interface ProviderCapabilitiesMessage {
  type: 'providerCapabilities';
  capabilities: ProviderCapabilities;
}

export interface HandoffProgressMessage {
  type: 'handoffProgress';
  stage: HandoffStage;
  sourceProvider: 'claude' | 'codex';
  targetProvider: 'claude' | 'codex';
  detail?: string;
  artifactPath?: string;
  manualPrompt?: string;
  error?: string;
}

export interface CodexReasoningEffortSettingMessage {
  type: 'codexReasoningEffortSetting';
  effort: CodexReasoningEffort;
}

export interface CodexServiceTierSettingMessage {
  type: 'codexServiceTierSetting';
  serviceTier: CodexServiceTier;
}

export interface CodexModelOptionsMessage {
  type: 'codexModelOptions';
  options: CodexModelOption[];
}

export interface PlanApprovalRequiredMessage {
  type: 'planApprovalRequired';
  toolName: string;
  // Present only on the control-protocol path (handlePermissionRequest), where the
  // can_use_tool request arrives after messageStop has cleared streamingBlocks, so
  // the plan/question detail cannot be recovered from the stream and is passed here.
  planText?: string;
}

export interface PlanApprovalDismissedMessage {
  type: 'planApprovalDismissed';
}

export interface PromptHistoryResponseMessage {
  type: 'promptHistoryResponse';
  scope: 'project' | 'global';
  prompts: string[];
}

export interface ActivitySummaryMessage {
  type: 'activitySummary';
  shortLabel: string;
  fullSummary: string;
}

export interface ToolActivityMessage {
  type: 'toolActivity';
  toolName: string;        // Raw tool name: "Read", "Bash", etc.
  detail: string;          // Human-readable: "Reading src/app.ts", "Running: npm test"
}

export interface PermissionModeSettingMessage {
  type: 'permissionModeSetting';
  mode: 'full-access' | 'supervised';
}

/**
 * Result of a "Compact Session" run (see CompactSessionRequest). Posted back to
 * the SOURCE tab's webview so it can clear the button's loading state and show a
 * transient notice.
 */
export interface CompactSessionResultMessage {
  type: 'compactSessionResult';
  success: boolean;
  /** Failure reason when success is false. */
  error?: string;
  /** Character length of the generated prompt (shown in the success notice). */
  promptChars?: number;
  /** True when a new tab was opened and its input pre-filled with the prompt. */
  openedNewTab?: boolean;
  /** True when the prompt was also copied to the OS clipboard. */
  copiedToClipboard?: boolean;
  /** Which engine produced the prompt: 'ai' (CLI summary) or 'heuristic' (fallback). */
  source?: 'ai' | 'heuristic';
}

/**
 * The CLI finished compacting the conversation context (in-place summary),
 * either from a manual `/compact` (posted as a user message) or the CLI's own
 * automatic threshold trigger. Posted so the webview can render a visible
 * "context compacted" divider in the chat. Distinct from CompactSessionResult
 * (the token-saving handoff to a new tab).
 */
export interface CompactBoundaryMessage {
  type: 'compactBoundary';
  /** Why compaction ran: user-invoked, auto threshold, or unknown. */
  trigger: 'manual' | 'auto' | 'unknown';
  /** Context token count before the summary replaced it, when the CLI reports it. */
  preTokens?: number;
}

/**
 * A manual `/compact` ended without compacting: the CLI reported a failed
 * compaction (e.g. "Not enough messages to compact.") or the command could not
 * be sent. The webview drops its pending "Compacting context..." divider.
 */
export interface CompactFailedMessage {
  type: 'compactFailed';
  error?: string;
}

/** What a locally detected fragment of a refused prompt looks like. */
export type BlockedPromptSuspectKind =
  | 'private-key'
  | 'api-key'
  | 'cloud-credential'
  | 'database-credential'
  | 'jwt'
  | 'webhook'
  | 'secret'
  | 'israeli-id'
  | 'payment-card'
  | 'email'
  | 'internal-address'
  | 'phone'
  | 'url'
  | 'instruction-phrase';

export type BlockedPromptSuspectConfidence = 'high' | 'medium' | 'low';

/** A selection in the saved text file. Lines and columns start at 1; the end column is exclusive. */
export interface BlockedPromptFileRange {
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
}

/**
 * A fragment of a refused prompt that looks sensitive. A local guess: the
 * security policy does not report what triggered the block.
 */
export interface BlockedPromptSuspect {
  kind: BlockedPromptSuspectKind;
  /** Hebrew name of the kind, for display. */
  label: string;
  confidence: BlockedPromptSuspectConfidence;
  /** Position in the refused text (UTF-16 offsets, end exclusive). */
  start: number;
  end: number;
  /** Text around the match, whitespace collapsed, clipped with an ellipsis. */
  before: string;
  match: string;
  after: string;
  /** Where the fragment is in the saved text file, when there is one. */
  fileRange?: BlockedPromptFileRange;
}

/**
 * Why a user prompt never reached the model: a `UserPromptSubmit` hook (for
 * example an organization security policy) refused it. The refused text, the
 * fragments and the file path are for the local chat UI only; Remote Control
 * gets an allow-list (`remote-control/core/blockedPromptRedaction.ts`).
 */
export interface PromptBlockInfo {
  /** Reason text supplied by the hook. Empty when the hook gave none. */
  reason: string;
  /** Link the hook offers for appealing the block (first http(s) URL in the reason). */
  approvalUrl?: string;
  /** True when the CLI submitted the prompt on its own (the user did not type it). */
  automatic?: boolean;
  originKind?: 'typed' | 'task-notification' | 'agent-message' | 'other-automatic' | 'unknown';
  /** The refusal came from a session this tab no longer shows: bare notice, no text. */
  fromOtherSession?: boolean;
  /** Where the refused text came from; 'unavailable' when it could not be recovered. */
  textSource?: 'notice' | 'session-file' | 'unavailable';
  /** Length of the refused text in characters. */
  textLength?: number;
  /** Locally suspected fragments. Absent when the text was not scanned, empty when nothing was found. */
  suspects?: BlockedPromptSuspect[];
  /** Saved copy of the refused text, when one was written. */
  filePath?: string;
}

/**
 * The CLI reported that a `UserPromptSubmit` hook blocked the prompt that was
 * just submitted, so nothing was sent to the model. The webview marks the
 * matching user bubble as blocked (or adds one when the prompt was never
 * displayed) and shows the reason.
 */
export interface PromptBlockedMessage {
  type: 'promptBlocked';
  /** Reason text supplied by the hook. Empty when the hook gave none. */
  reason: string;
  /** Link the hook offers for appealing the block. */
  approvalUrl?: string;
  /** The refused prompt as the CLI received it; used to find its chat bubble. */
  promptText?: string;
  /** True when the CLI submitted the prompt on its own: it gets a bubble of its own. */
  automatic?: boolean;
  originKind?: PromptBlockInfo['originKind'];
  /** The refusal came from a session this tab no longer shows: it gets a bubble of its own, without text. */
  fromOtherSession?: boolean;
  textSource?: PromptBlockInfo['textSource'];
  /** Length of the refused text in characters. */
  textLength?: number;
  /** Locally suspected fragments of the refused text. */
  suspects?: BlockedPromptSuspect[];
  /** Saved copy of the refused text, when one was written. */
  filePath?: string;
  /** When the hook refused the prompt (epoch ms). */
  blockedAtMs?: number;
}

/**
 * The extension is replacing this tab's conversation with a fresh CLI session
 * (plan approval "Yes, clear context"). The webview clears its chat state the
 * same way /clear does; the new session's first message follows.
 */
export interface ConversationResetMessage {
  type: 'conversationReset';
}

export interface GitPushResultMessage {
  type: 'gitPushResult';
  success: boolean;
  output: string;
}

export interface GitPushSettingsMessage {
  type: 'gitPushSettings';
  enabled: boolean;
  scriptPath: string;
  commitMessageTemplate: string;
}

/** The joined worktree + sessions list for the dashboard. */
export interface WorktreeListMessage {
  type: 'worktreeList';
  worktrees: WorktreeWithSessions[];
  /** True when the workspace is a git repo; false disables create/remove in the UI. */
  isGitRepo: boolean;
}

/** Result of a create/remove/commit worktree mutation. */
export interface WorktreeActionResultMessage extends WorktreeActionResult {
  type: 'worktreeActionResult';
  /** Which action produced this result, so the UI can route the toast/dialog. */
  action: 'create' | 'remove' | 'commit';
}

/** Local branches for the merge wizard target dropdown. */
export interface BranchListMessage {
  type: 'branchList';
  branches: string[];
}

/** Read-only merge analysis for the wizard's Review stage. */
export interface MergePreviewMessage {
  type: 'mergePreview';
  preview: MergePreview;
  /** Strategy pre-selected in the wizard (from settings). */
  defaultStrategy: 'merge' | 'squash' | 'ff';
  /** Default state of the "remove worktree after merge" checkbox. */
  removeAfterDefault: boolean;
  /** Whether to show an extra confirm when merging into a protected branch. */
  confirmIntoProtected: boolean;
}

/** Outcome of a merge / complete / abort / undo, routed by `result.action`. */
export interface MergeResultMessage {
  type: 'mergeResult';
  result: MergeResult;
}

/** Command-palette / StatusBar request to open the worktree dashboard overlay. */
export interface OpenWorktreePanelMessage {
  type: 'openWorktreePanel';
}

export interface CustomSnippetSettingsMessage {
  type: 'customSnippetSettings';
  text: string;
}

/** What a forked tab starts with. */
export interface ForkInitData {
  /** The prompt text to place in the input area */
  promptText: string;
  /** Conversation history to display (already truncated at fork point) */
  messages: SerializedChatMessage[];
  /** `promptText` was refused by a hook: Remote Control must not record it. */
  promptWasBlocked?: boolean;
}

export interface ForkInitMessage extends ForkInitData {
  type: 'forkInit';
}

export interface FileSearchResultMessage {
  type: 'fileSearchResults';
  results: Array<{ relativePath: string; fileName: string }>;
  requestId: number;
}

export interface ChatSearchProjectResultMessage {
  type: 'chatSearchProjectResults';
  requestId: number;
  results: ChatSearchProjectResult[];
  totalMatches: number;
}

export interface TranslationResultMessage {
  type: 'translationResult';
  messageId: string;
  /** The translated text, or null if translation failed */
  translatedText: string | null;
  success: boolean;
  error?: string;
}

export interface TranslationLanguageSettingMessage {
  type: 'translationLanguageSetting';
  language: string;
}

export type AchievementRarity = 'common' | 'rare' | 'epic' | 'legendary';
export type AchievementCategory = 'debugging' | 'testing' | 'refactor' | 'collaboration' | 'session' | 'architecture' | 'productivity';

export interface AchievementProfilePayload {
  totalXp: number;
  level: number;
  totalAchievements: number;
  unlockedIds: string[];
}

export interface AchievementAwardPayload {
  id: string;
  title: string;
  description: string;
  rarity: AchievementRarity;
  category: AchievementCategory;
  xp: number;
  hidden?: boolean;
}

export interface AchievementGoalPayload {
  id: string;
  title: string;
  current: number;
  target: number;
  completed: boolean;
}

export interface SessionRecapPayload {
  durationMs: number;
  bugsFixed: number;
  passingTests: number;
  highestStreak: number;
  newAchievements: string[];
  xpEarned: number;
  level: number;
  filesTouched?: number;
  languagesUsed?: string[];
  aiInsight?: string;
  sessionQuality?: string;
  codingPattern?: string;
  aiXpBonus?: number;
}

export interface AchievementsSettingsMessage {
  type: 'achievementsSettings';
  enabled: boolean;
  sound: boolean;
}

export interface AchievementsSnapshotMessage {
  type: 'achievementsSnapshot';
  profile: AchievementProfilePayload;
  goals: AchievementGoalPayload[];
}

export interface AchievementAwardedMessage {
  type: 'achievementAwarded';
  achievement: AchievementAwardPayload;
  profile: AchievementProfilePayload;
}

export interface AchievementProgressMessage {
  type: 'achievementProgress';
  goals: AchievementGoalPayload[];
}

export interface SessionRecapMessage {
  type: 'sessionRecap';
  recap: SessionRecapPayload;
}

// --- Session Vitals ---

/** Category classification for a turn, used for timeline coloring */
export type TurnCategory =
  | 'success'       // Green - successful completion, no errors
  | 'error'         // Red - tool_result.is_error or ResultError
  | 'discussion'    // Blue - text-only, no tool usage
  | 'code-write'    // Purple - Write, Edit, NotebookEdit tools
  | 'research'      // Orange - Read, Grep, Glob, WebSearch, WebFetch
  | 'command'       // Cyan - Bash tool usage
  | 'skill';        // Magenta - Skill tool invocation

/** Semantic analysis signals for a turn, populated asynchronously by TurnAnalyzer */
export interface TurnSemantics {
  /** User's inferred emotional state this turn */
  userMood: 'frustrated' | 'satisfied' | 'confused' | 'excited' | 'neutral' | 'urgent';
  /** Whether the stated task appears to be resolved */
  taskOutcome: 'success' | 'partial' | 'failed' | 'in-progress' | 'unknown';
  /** Classification of the task the user is working on */
  taskType: TaskType;
  /** Is this a repeated mention of the same bug? */
  bugRepeat: 'none' | 'first' | 'second' | 'third-plus';
  /** Model's confidence in these signals (0-1) */
  confidence: number;
}

export type TaskType =
  | 'bug-fix'
  | 'feature-small'
  | 'feature-large'
  | 'exploration'
  | 'refactor'
  | 'new-app'
  | 'planning'
  | 'code-review'
  | 'debugging'
  | 'testing'
  | 'documentation'
  | 'devops'
  | 'question'
  | 'configuration'
  | 'unknown';

export interface TurnRecord {
  turnIndex: number;
  toolNames: string[];
  toolCount: number;
  durationMs: number;
  costUsd: number;
  totalCostUsd: number;
  isError: boolean;
  category: TurnCategory;
  timestamp: number;
  messageId: string;
  /** Adventure metadata inferred from tool inputs (optional, UI-only) */
  adventureArtifacts?: string[];
  adventureIndicators?: string[];
  adventureCommandTags?: string[];
  /** Per-turn token breakdown */
  inputTokens?: number;
  outputTokens?: number;
  cacheCreationTokens?: number;
  cacheReadTokens?: number;
  /** Bash command strings run this turn */
  bashCommands?: string[];
  /** Async semantic analysis (arrives after turnComplete) */
  semantics?: TurnSemantics;
}

export interface TurnCompleteMessage {
  type: 'turnComplete';
  turn: TurnRecord;
}

export interface VitalsSettingMessage {
  type: 'vitalsSetting';
  enabled: boolean;
}

export interface TabLayoutSettingMessage {
  type: 'tabLayoutSetting';
  layout: 'horizontal' | 'vertical';
}

export interface WebviewTabSummary {
  id: string;
  tabNumber: number;
  displayName: string;
  provider: ProviderId;
  sessionId: string | null;
  groupId?: string;
  orderInGroup?: number;
  slotColor: string;
  isBusy?: boolean;
  /** Hibernation state for the rail's sleeping indicator. Default 'awake' when absent. */
  sleepState?: 'awake' | 'light' | 'deep';
  claudeAccountProfileId?: string | null;
  claudeAccountProfileLabel?: string | null;
  /** Unread indicator (dot next to the tab name). Absent/null = nothing unread. */
  attention?: TabAttentionKind | null;
}

/**
 * Why a tab carries an unread dot: 'question' = the session waits for the
 * user's answer (red), 'done' = it finished a turn the user has not viewed
 * yet (blue). Computed by TabAttentionTracker.
 */
export type TabAttentionKind = 'question' | 'done';

/** Serializable folder record for the grouped vertical rail (mirrors TabGroup). */
export interface WebviewTabGroup {
  id: string;
  parentId?: string;
  label: string;
  color: string;
  order: number;
}

/**
 * A non-ClaUi editor open in this window (file, diff, notebook, custom),
 * listed in the rail's Files section so documents can be focused/closed
 * from the rail like any other tab.
 */
export interface WebviewOpenDocument {
  /** `${viewColumn}:${uri}` — stable within a broadcast. */
  id: string;
  label: string;
  viewColumn: number;
  isActive: boolean;
  isDirty: boolean;
}

export interface TabListMessage {
  type: 'tabList';
  tabs: WebviewTabSummary[];
  activeTabId: string | null;
  /**
   * Folder records so the rail can rebuild the tree. Optional for backward
   * compatibility — consumers must default to `[]` when absent.
   */
  groups?: WebviewTabGroup[];
  /** Ids of folders the user has collapsed in the rail. Default `[]` when absent. */
  collapsedGroupIds?: string[];
  /** Open non-ClaUi editors for the rail's Files section. Default `[]` when absent. */
  openDocuments?: WebviewOpenDocument[];
  /**
   * Shared width (px) of the in-webview vertical tab rail, persisted by the
   * extension so every tab uses the same width and it survives reloads /
   * layout switches. `null` = CSS default; `undefined` = not provided (leave
   * the current width untouched).
   */
  verticalTabRailWidth?: number | null;
}

export interface DetailedDiffViewSettingMessage {
  type: 'detailedDiffViewSetting';
  enabled: boolean;
}

/** Carries the pre-write file content for a Write tool call so the webview can show a diff */
export interface FileOldContentMessage {
  type: 'fileOldContent';
  toolUseId: string;
  filePath: string;
  oldContent: string;
}

export interface AdventureWidgetSettingMessage {
  type: 'adventureWidgetSetting';
  enabled: boolean;
}

export interface WeatherWidgetSettingMessage {
  type: 'weatherWidgetSetting';
  enabled: boolean;
}

export interface ActivitySummarySettingMessage {
  type: 'activitySummarySetting';
  enabled: boolean;
}

// --- Summary Mode ---

/** Webview -> Extension: toggle Visual Progress Mode */
export interface SetVpmEnabledRequest {
  type: 'setVpmEnabled';
  enabled: boolean;
}

/** Webview -> Extension: toggle summary mode */
export interface SetSummaryModeEnabledRequest {
  type: 'setSummaryModeEnabled';
  enabled: boolean;
}

/** Webview -> Extension: persist ultrathink mode at project level */
export interface SetUltrathinkModeRequest {
  type: 'setUltrathinkMode';
  mode: 'off' | 'single' | 'locked';
}

/** Webview -> Extension: persist goal state at project level */
export interface SetGoalStateRequest {
  type: 'setGoalState';
  active: boolean;
  objective: string;
}

/** Extension -> Webview: send Visual Progress Mode setting */
export interface VpmSettingMessage {
  type: 'vpmSetting';
  enabled: boolean;
}

/** Extension -> Webview: new VPM card */
export interface VisualProgressCardMessage {
  type: 'visualProgressCard';
  card: {
    id: string;
    category: string;
    toolName: string;
    description: string;
    filePath?: string;
    command?: string;
    pattern?: string;
    timestamp: number;
    isStreaming: boolean;
  };
}

/** Extension -> Webview: update VPM card with AI description */
export interface VisualProgressCardUpdateMessage {
  type: 'visualProgressCardUpdate';
  cardId: string;
  aiDescription: string;
}

/** Extension -> Webview: send summary mode setting */
export interface SummaryModeSettingMessage {
  type: 'summaryModeSetting';
  enabled: boolean;
}

/** Extension -> Webview: send ultrathink mode state (project-level) */
export interface UltrathinkModeSettingMessage {
  type: 'ultrathinkModeSetting';
  mode: 'off' | 'single' | 'locked';
}

/** Extension -> Webview: send goal state (project-level) */
export interface GoalStateSettingMessage {
  type: 'goalStateSetting';
  active: boolean;
  objective: string;
}

/** Extension -> Webview: tell the webview to focus the input textarea */
export interface FocusInputMessage {
  type: 'focusInput';
}

/** Extension -> Webview: per-message summary text */
export interface MessageSummaryMessage {
  type: 'messageSummary';
  messageId: string;
  shortLabel: string;
  fullSummary: string;
}

export interface TurnSemanticsMessage {
  type: 'turnSemantics';
  messageId: string;
  semantics: TurnSemantics;
}

export interface TurnAnalysisSettingsMessage {
  type: 'turnAnalysisSettings';
  enabled: boolean;
  analysisModel: string;
}

export interface SessionMetadataMessage {
  type: 'sessionMetadata';
  tools: string[];
  model: string;
  cwd: string;
  mcpServers: McpServerInfo[];
}

export interface AdventureBeatMessage {
  type: 'adventureBeat';
  beat: {
    turnIndex: number;
    timestamp: number;
    beat: string;
    intensity: 1 | 2 | 3;
    outcome: 'success' | 'fail' | 'mixed' | 'neutral';
    toolNames: string[];
    labelShort: string;
    tooltipDetail?: string;
    roomType: string;
    isHaikuEnhanced: boolean;
    achievementRarity?: string;
    artifacts?: string[];
    indicators?: string[];
    commandTags?: string[];
  };
}

export interface ConversationHistoryMessage {
  type: 'conversationHistory';
  /** Full conversation history loaded from Claude's session storage */
  messages: SerializedChatMessage[];
}

// --- Project-Level Analytics ---

/** Pre-aggregated summary of a completed session, persisted in workspaceState */
export interface SessionSummary {
  sessionId: string;
  provider: ProviderId;
  sessionName: string;
  model: string;
  startedAt: string;   // ISO date
  endedAt: string;     // ISO date
  durationMs: number;
  totalCostUsd: number;
  totalTurns: number;
  totalErrors: number;
  totalToolUses: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCacheCreationTokens: number;
  totalCacheReadTokens: number;
  totalBashCommands: number;
  toolFrequency: Record<string, number>;
  categoryDistribution: Record<string, number>;
  taskTypeDistribution: Record<string, number>;
  avgCostPerTurn: number;
  avgDurationMs: number;
  errorRate: number;

  // Workstream enrichment fields (populated by FileTracker + SessionBackfiller)
  filesModified?: string[];
  filesRead?: string[];
  gitBranch?: string;
  gitCommit?: string;
  firstPrompt?: string;
  summary?: string;
  taskType?: string;
  outcome?: 'completed' | 'failed' | 'partial' | 'unknown';

  // Particle Accelerator per-session stats (populated when feature is active)
  particleAccelerator?: {
    commandCount: number;
    failedCommandCount: number;
    totalRawBytes: number;
    totalFilteredBytes: number;
    estimatedTokensSaved: number;
    topCommandFamilies: Array<{ family: string; count: number }>;
  };
}

export interface ProjectAnalyticsDataMessage {
  type: 'projectAnalyticsData';
  sessions: SessionSummary[];
}

export interface EnhancePromptResultMessage {
  type: 'enhancePromptResult';
  enhancedText: string | null;
  success: boolean;
  error?: string;
}

export interface PromptEnhancerSettingsMessage {
  type: 'promptEnhancerSettings';
  autoEnhance: boolean;
  enhancerModel: string;
}

// --- Babel Fish (Extension -> Webview) ---

export interface BabelFishSettingsMessage {
  type: 'babelFishSettings';
  enabled: boolean;
  language: string;
}

export interface AutoTranslateStartedMessage {
  type: 'autoTranslateStarted';
  messageId: string;
}

// --- Prompt Translation (Extension -> Webview) ---

export interface TranslatePromptResultMessage {
  type: 'translatePromptResult';
  translatedText: string | null;
  success: boolean;
  error?: string;
}

export interface PromptTranslatorSettingsMessage {
  type: 'promptTranslatorSettings';
  translateEnabled: boolean;
  autoTranslate: boolean;
}

// --- Skill Generation (Extension -> Webview) ---

export type SkillGenRunStatus = 'idle' | 'scanning' | 'preflight' | 'running' | 'installing' | 'succeeded' | 'failed' | 'cancelled';

export interface SkillGenDocumentInfo {
  relativePath: string;
  fingerprint: string;
  status: 'pending' | 'processed';
}

export interface SkillGenRunHistoryEntry {
  date: string;           // ISO date
  docsProcessed: number;
  newSkills: number;
  upgradedSkills: number;
  skippedSkills: number;
  status: 'succeeded' | 'failed' | 'cancelled';
  durationMs: number;
}

export interface SkillGenSettingsMessage {
  type: 'skillGenSettings';
  enabled: boolean;
  threshold: number;
  docsDirectory: string;
  autoRun: boolean;
  onboardingSeen: boolean;
}

export interface SkillGenStatusMessage {
  type: 'skillGenStatus';
  pendingDocs: number;
  threshold: number;
  runStatus: SkillGenRunStatus;
  progress: number;        // 0-100 percent
  progressLabel: string;   // e.g. "Extracting patterns (3/5)..."
  lastRun: SkillGenRunHistoryEntry | null;
  history: SkillGenRunHistoryEntry[];
}

export interface SkillGenProgressMessage {
  type: 'skillGenProgress';
  runStatus: SkillGenRunStatus;
  progress: number;
  progressLabel: string;
}

export interface SkillGenCompleteMessage {
  type: 'skillGenComplete';
  success: boolean;
  newSkills: number;
  upgradedSkills: number;
  skippedSkills: number;
  durationMs: number;
  error?: string;
}

// --- GitHub Sync (Extension -> Webview) ---

export interface CommunityFriendProfilePayload {
  username: string;
  displayName: string;
  avatarUrl: string;
  totalXp: number;
  level: number;
  unlockedIds: string[];
  stats: {
    sessionsCompleted: number;
    totalSessionMinutes: number;
    bugFixes: number;
    testPasses: number;
    consecutiveDays: number;
    totalEdits: number;
  };
  lastUpdated: string;
}

export interface GitHubSyncStatusMessage {
  type: 'githubSyncStatus';
  connected: boolean;
  username: string;
  gistId: string;
  gistUrl: string;
  lastSyncedAt: string;
  syncEnabled: boolean;
}

export interface CommunityDataMessage {
  type: 'communityData';
  friends: CommunityFriendProfilePayload[];
}

export interface FriendActionResultMessage {
  type: 'friendActionResult';
  action: 'add' | 'remove' | 'refresh';
  username: string;
  success: boolean;
  error?: string;
  profile?: CommunityFriendProfilePayload;
}

export interface ShareCardCopiedMessage {
  type: 'shareCardCopied';
  success: boolean;
  format: 'markdown' | 'shields-badge';
}

export interface ApiKeySettingMessage {
  type: 'apiKeySetting';
  hasKey: boolean;
  maskedKey: string;  // e.g. "****abcd" or "" if no key
}

export interface ClaudeAuthStatusMessage {
  type: 'claudeAuthStatus';
  loggedIn: boolean;
  email: string;
  subscriptionType: string;
}

/** One usage stat entry from the claude /usage command output */
export interface UsageStat {
  label: string;       // compact display label, e.g. "All Models", "Opus"
  period: string;      // human-readable period, e.g. "7 Days", "5 Hours"
  modelLabel: string;  // model name, e.g. "All Models", "Opus", "Sonnet"
  bucketKey: string;   // original API key, e.g. "seven_day_sonnet"
  percentage: number;  // 0–100
  resetsAt: string;    // e.g. "1pm (Asia/Jerusalem)"
}

export interface UsageDataMessage {
  type: 'usageData';
  stats: UsageStat[];
  fetchedAt: number;
  error?: string;
}

// --- Memory dashboard (Extension -> Webview) ---

export type MemoryProcessCategory =
  | 'main'
  | 'renderer'
  | 'extensionHost'
  | 'gpu'
  | 'utility'
  | 'crashpad'
  | 'pty'
  | 'other';

export interface MemoryVsCodeProcess {
  pid: number;
  parentPid: number;
  name: string;
  rssBytes: number;
  category: MemoryProcessCategory;
}

export interface MemoryCliProcess {
  tabId: string;
  tabName: string;
  provider: 'claude' | 'codex';
  rootPid: number;
  treeRssBytes: number;
  processCount: number;
}

export interface MemorySnapshotMessage {
  type: 'memorySnapshot';
  timestamp: number;
  systemTotalBytes: number;
  systemFreeBytes: number;
  extensionHost: {
    pid: number;
    rssBytes: number;
    heapUsedBytes: number;
    heapTotalBytes: number;
    externalBytes: number;
  };
  vscodeProcesses: MemoryVsCodeProcess[];
  cliProcesses: MemoryCliProcess[];
}

export interface MemoryStreamErrorMessage {
  type: 'memoryStreamError';
  error: string;
}

export interface UsageWidgetSettingMessage {
  type: 'usageWidgetSetting';
  enabled: boolean;
}

export interface RestoreSessionsSettingMessage {
  type: 'restoreSessionsSetting';
  enabled: boolean;
}

// --- Token-Usage Ratio Tracker ---

export interface TokenUsageRatioSample {
  id: string;
  timestamp: number;
  bucket: string;
  bucketLabel: string;
  usagePercent: number;
  cumulativeTotalTokens: number;
  cumulativeWeightedTokens: number;
  deltaTokens: number;
  weightedDeltaTokens: number;
  deltaUsagePercent: number;
  tokensPerPercent: number | null;
}

export interface TokenRatioBucketSummary {
  bucket: string;
  bucketLabel: string;
  sampleCount: number;
  avgTokensPerPercent: number | null;
  latestTokensPerPercent: number | null;
  trend: 'increasing' | 'decreasing' | 'stable' | 'insufficient-data';
}

export interface TokenRatioDataMessage {
  type: 'tokenRatioData';
  samples: TokenUsageRatioSample[];
  summaries: TokenRatioBucketSummary[];
  globalTurnCount: number;
  cumulativeTokens: { input: number; output: number; cacheCreation: number; cacheRead: number };
  cumulativeWeightedTokens: number;
}

export interface GetTokenRatioDataRequest {
  type: 'getTokenRatioData';
}

export interface ClearTokenRatioDataRequest {
  type: 'clearTokenRatioData';
}

export interface ForceResampleTokenRatioRequest {
  type: 'forceResampleTokenRatio';
}

// --- Agent Teams (Extension -> Webview) ---

export interface TeamStateUpdateMessage {
  type: 'teamStateUpdate';
  teamName: string;
  config: {
    name: string;
    description?: string;
    members: Array<{
      agentId: string;
      name: string;
      agentType: string;
      color?: string;
    }>;
  };
  tasks: Array<{
    id: number;
    subject: string;
    description?: string;
    activeForm?: string;
    owner?: string;
    status: string;
    blockedBy?: number[];
    blocks?: number[];
  }>;
  agentStatuses: Record<string, string>;
  recentMessages: Array<{
    from: string;
    to?: string;
    text: string;
    timestamp: string | number;
    read?: boolean;
    type?: string;
    summary?: string;
  }>;
  lastUpdatedAt: number;
}

export interface TeamDetectedMessage {
  type: 'teamDetected';
  teamName: string;
}

export interface TeamDismissedMessage {
  type: 'teamDismissed';
  teamName: string;
}

// --- Bug Report (Extension -> Webview) ---

export interface BugReportOpenMessage {
  type: 'bugReportOpen';
}

export interface BugReportStatusMessage {
  type: 'bugReportStatus';
  phase: 'collecting' | 'ready' | 'sending' | 'sent' | 'error';
  summary?: {
    os: string;
    vsCodeVersion: string;
    extensionVersion: string;
    nodeVersion: string;
    claudeCliVersion: string | null;
    codexCliVersion: string | null;
    logFileCount: number;
    logTotalSize: number;
  };
  error?: string;
}

export interface BugReportChatResponseMessage {
  type: 'bugReportChatResponse';
  text: string;
  scripts: Array<{ command: string; language: string }>;
}

export interface BugReportScriptResultMessage {
  type: 'bugReportScriptResult';
  index: number;
  output: string;
  exitCode: number;
}

export interface BugReportPreviewMessage {
  type: 'bugReportPreview';
  files: Array<{ name: string; sizeBytes: number; preview?: string }>;
}

export interface BugReportSubmitResultMessage {
  type: 'bugReportSubmitResult';
  ok: boolean;
  error?: string;
}

// --- BTW Background Session (Webview -> Extension) ---

export interface StartBtwSessionRequest {
  type: 'startBtwSession';
  promptText: string;
}

export interface SendBtwMessageRequest {
  type: 'sendBtwMessage';
  text: string;
}

export interface CloseBtwSessionRequest {
  type: 'closeBtwSession';
}

// --- BTW Background Session (Extension -> Webview) ---

export interface BtwSessionStartedMessage {
  type: 'btwSessionStarted';
}

export interface BtwUserMessageMessage {
  type: 'btwUserMessage';
  content: ContentBlock[];
}

export interface BtwMessageStartMessage {
  type: 'btwMessageStart';
  messageId: string;
}

export interface BtwStreamingTextMessage {
  type: 'btwStreamingText';
  blockIndex: number;
  text: string;
}

export interface BtwAssistantMessageMessage {
  type: 'btwAssistantMessage';
  messageId: string;
  content: ContentBlock[];
  model?: string;
}

export interface BtwMessageStopMessage {
  type: 'btwMessageStop';
}

export interface BtwResultMessage {
  type: 'btwResult';
}

export interface BtwSessionEndedMessage {
  type: 'btwSessionEnded';
  error?: string;
}

// --- Merge Conflict Assistant (Extension -> Webview) ---

export interface MergeAssistantUserMessageMessage {
  type: 'mergeAssistantUserMessage';
  content: ContentBlock[];
}

export interface MergeAssistantMessageStartMessage {
  type: 'mergeAssistantMessageStart';
  messageId: string;
}

export interface MergeAssistantStreamingTextMessage {
  type: 'mergeAssistantStreamingText';
  blockIndex: number;
  text: string;
}

/** Compact activity line so the user can see what Claude is doing to their files. */
export interface MergeAssistantToolUseMessage {
  type: 'mergeAssistantToolUse';
  blockIndex: number;
  toolName: string;
  summary: string;
}

export interface MergeAssistantAssistantMessageMessage {
  type: 'mergeAssistantAssistantMessage';
  messageId: string;
  content: ContentBlock[];
  model?: string;
}

export interface MergeAssistantResultMessage {
  type: 'mergeAssistantResult';
}

export interface MergeAssistantSessionEndedMessage {
  type: 'mergeAssistantSessionEnded';
  error?: string;
}

/** Fresh unmerged-path list re-read from git after the assistant acts. */
export interface MergeConflictsRefreshedMessage {
  type: 'mergeConflictsRefreshed';
  targetPath: string;
  conflictFiles: string[];
}

// --- Checkpoint Types ---

export interface CheckpointFileEntry {
  filePath: string;
  before: string | null;
  after: string | null;
  toolName: string;
}

export interface CheckpointSummary {
  turnIndex: number;
  messageId: string;
  timestamp: number;
  fileCount: number;
  filePaths: string[];
}

export interface CheckpointState {
  checkpoints: CheckpointSummary[];
  revertedToIndex: number | null;
}

export interface CheckpointStateMessage {
  type: 'checkpointState';
  state: CheckpointState;
}

export interface CheckpointResultMessage {
  type: 'checkpointResult';
  success: boolean;
  action: 'revert' | 'redo';
  targetTurnIndex: number;
  error?: string;
  conflicts?: string[];
}

export interface CheckpointRevertRequest {
  type: 'checkpointRevert';
  turnIndex: number;
}

export interface CheckpointRedoRequest {
  type: 'checkpointRedo';
  turnIndex: number;
}

/** Serializable chat message for passing between webview instances (e.g. fork) */
export interface SerializedChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: ContentBlock[];
  model?: string;
  timestamp: number;
  thinkingEffort?: string;
  source?: 'input' | 'auto-prompt';
  /** CLI-injected synthetic content (skill bodies, system reminders) restored as
   *  an assistant message; part of the tool/process flow, not a real answer. */
  synthetic?: boolean;
  /** Set on a user prompt that a `UserPromptSubmit` hook refused: it was never
   *  sent to the model and is not part of the transcript the CLI resumes. */
  blocked?: PromptBlockInfo;
}

// --- Multi-Participant (Extension -> Webview) ---

export interface MpConnectionStatusMessage {
  type: 'mpConnectionStatus';
  status: 'connecting' | 'connected' | 'disconnected' | 'error';
  message?: string;
}

export interface MpSessionStateMessage {
  type: 'mpSessionState';
  session: MPSession | null;
  participants: MPParticipant[];
  transcript: MPMessage[];
  myHumanId: string | null;
  myAgentId: string | null;
  approvals?: MPApprovalEvent[];
  typingStates?: MPTypingState[];
  fileConflicts?: MPFileConflictWarning[];
  reactions?: Record<string, import('../multiparticipant/MultiParticipantProtocol').MPReactionSummary[]>;
}

export interface MpNewMessageMessage {
  type: 'mpNewMessage';
  message: MPMessage;
}

export interface MpParticipantsMessage {
  type: 'mpParticipants';
  participants: MPParticipant[];
}

export interface MpDeliveryStatusMessage {
  type: 'mpDeliveryStatus';
  deliveryId: string;
  agentParticipantId: string;
  agentDisplayName: string;
  status: MPDeliveryStatus;
  errorText?: string;
  interruptedByDeliveryId?: string;
}

export interface MpAgentStreamingTextMessage {
  type: 'mpAgentStreamingText';
  deliveryId: string;
  agentParticipantId: string;
  text: string;
  accumulatedText?: string;
}

export interface MpParticipantActivityMessage {
  type: 'mpParticipantActivity';
  activity: MPTypingState;
}

export interface MpAgentToAgentApprovalMessage {
  type: 'mpAgentToAgentApproval';
  approval: MPApprovalEvent;
  pendingMessage: MPMessage;
  sourceAgent: MPParticipant;
  targetAgent: MPParticipant;
}

export interface MpA2aPendingApprovalMessage {
  type: 'mpA2aPendingApproval';
  approval: MPApprovalEvent;
  pendingMessageId: string;
  sourceAgentId: string;
  targetAgentId: string;
}

export interface MpApprovalResolvedMessage {
  type: 'mpApprovalResolved';
  approval: MPApprovalEvent;
  decision: MPApprovalDecisionPayload;
  decidedByParticipantId: string | null;
  deliveryId?: string | null;
  deniedReason?: string;
}

export interface MpGuardStopMessage {
  type: 'mpGuardStop';
  approval: MPApprovalEvent;
  reason: string;
  lastMessages: MPMessage[];
}

export interface MpFileConflictWarningMessage {
  type: 'mpFileConflictWarning';
  warning: MPFileConflictWarning;
}

export interface MpParticipantRenamedMessage {
  type: 'mpParticipantRenamed';
  event: MPRenameEvent;
  participant: MPParticipant;
}

export interface MpRenameRejectedMessage {
  type: 'mpRenameRejected';
  participantId: string;
  requestedDisplayName: string;
  reason: string;
}

export interface MpReactionUpdateMessage {
  type: 'mpReactionUpdate';
  messageId: string;
  reactions: import('../multiparticipant/MultiParticipantProtocol').MPReactionSummary[];
}

export interface MpErrorMessage {
  type: 'mpError';
  code: string;
  message: string;
}

export interface MpJoinRejectedMessage {
  type: 'mpJoinRejected';
  reason: string;
}

export interface MpInitDialogMessage {
  type: 'mpInitDialog';
  mode: 'create' | 'join';
  defaultHumanName: string;
  defaultAgentName: string;
  serverUrl: string;
}

// --- Review Loop (Extension -> Webview) ---

/** Lifecycle phase of the automatic review loop, mirrored to the webview panel. */
export type ReviewLoopPhase =
  | 'idle'
  | 'awaiting-handover'
  | 'reviewing'
  | 'classifying'
  | 'awaiting-fix'
  | 'approved'
  | 'stopped'
  | 'max-rounds'
  | 'error';

/** A single transcript event streamed from the orchestrator to the panel. */
export type ReviewLoopEvent =
  | { kind: 'status'; phase: ReviewLoopPhase; round: number; maxRounds: number; detail?: string }
  | { kind: 'handover'; round: number; text: string }
  | { kind: 'review'; round: number; text: string }
  | { kind: 'verdict'; round: number; approved: boolean; reason: string }
  | { kind: 'info'; round: number; text: string }
  | { kind: 'error'; round: number; text: string };

export interface ReviewLoopEventMessage {
  type: 'reviewLoopEvent';
  event: ReviewLoopEvent;
}

export interface ReviewLoopAutoStartSettingMessage {
  type: 'reviewLoopAutoStartSetting';
  enabled: boolean;
}

/** Reports the current auto-continue-on-limit toggle state to the webview. */
export interface AutoContinueOnLimitSettingMessage {
  type: 'autoContinueOnLimitSetting';
  enabled: boolean;
}

export interface ReviewLoopSessionEnabledSettingMessage {
  type: 'reviewLoopSessionEnabledSetting';
  enabled: boolean;
}

/** Current configured max review rounds (the setting, not the running loop's value). */
export interface ReviewLoopMaxRoundsSettingMessage {
  type: 'reviewLoopMaxRoundsSetting';
  value: number;
}

// --- What's New (post-update banner) ---

/** One bundled announcement from src/extension/whatsnew/announcements.json. */
export interface WhatsNewAnnouncement {
  /** Stable unique id; never changes once shipped (dismissals are keyed by it). */
  id: string;
  /** Earliest extension version allowed to show this entry (major.minor.patch). */
  version: string;
  /** ISO date, informational only. */
  date?: string;
  /** English title (shown first). */
  title: string;
  /** English bullets (shown first). */
  highlights: string[];
  /** Hebrew title, rendered below the English block. */
  titleHe?: string;
  /** Hebrew bullets (same points, same order as `highlights`), rendered below the English block. */
  highlightsHe?: string[];
}

/** Authoritative banner state; an empty `items` array hides the banner. */
export interface WhatsNewStateMessage {
  type: 'whatsNewState';
  items: WhatsNewAnnouncement[];
  /** Installed extension version, shown in the banner header. */
  currentVersion: string;
}

// --- Remote Control (Phone & Web) ---

/**
 * Remote Control state of ONE tab's session (posted by that tab only).
 * - off: not shared. connecting: first connect. connected: live on claude.ai/code and the Claude app.
 * - reconnecting: the CLI restarted or the link dropped; ClaUi is rejoining the same remote session.
 * - offline: still on, but the chat's CLI process is not running (reconnects when it restarts).
 * - disconnecting: turning off. error: see `error`; the user can retry.
 */
export interface ClaudeRemoteStateMessage {
  type: 'claudeRemoteState';
  /** False for tabs that cannot use Remote Control (Codex, bridge providers, Happy). */
  supported: boolean;
  status: 'off' | 'connecting' | 'connected' | 'reconnecting' | 'offline' | 'disconnecting' | 'error';
  /** Validated https://claude.ai/code link of this chat's remote session; null when off. */
  sessionUrl: string | null;
  /** User-facing reason when status is 'error' (or a pause note when 'offline'). */
  error: string | null;
}

// --- Remote Control (MCP): session connection card ---

/** Reply to `getSessionConnectionInfo`: how another agent reaches this tab, or why it cannot. */
export interface SessionConnectionInfoMessage {
  type: 'sessionConnectionInfo';
  info: SessionConnectionInfo | null;
  /** User-facing reason when `info` is null. */
  error?: string;
}

export type ExtensionToWebviewMessage =
  | CouncilSettingsMessage
  | McpInventoryMessage
  | McpCatalogMessage
  | McpDiffPreviewMessage
  | McpOperationResultMessage
  | ToggleMcpPanelMessage
  | SessionStartedMessage
  | SessionEndedMessage
  | StreamingTextMessage
  | AssistantCompleteMessage
  | UserMessageDisplay
  | SyntheticToolContentMessage
  | ToolUseStartMessage
  | ToolUseInputMessage
  | ToolResultMessage
  | CostUpdateMessage
  | ErrorMessage
  | ProcessBusyMessage
  | UsageLimitDetectedMessage
  | UsageQueuedPromptStateMessage
  | ScheduledMessageStateMessage
  | MessageStartMessage
  | MessageStopMessage
  | ThinkingEffortUpdateMessage
  | FilePathsPickedMessage
  | OsDroppedFilesResolvedMessage
  | TextSettingsMessage
  | TypingThemeSettingMessage
  | MessageColorSchemeSettingMessage
  | ModelSettingMessage
  | DefaultModelHintMessage
  | BridgeModelOptionsMessage
  | ClaudeEffortSettingMessage
  | ClaudeFastModeSettingMessage
  | ProviderSettingMessage
  | ProviderCapabilitiesMessage
  | HandoffProgressMessage
  | CodexReasoningEffortSettingMessage
  | CodexServiceTierSettingMessage
  | CodexModelOptionsMessage
  | PlanApprovalRequiredMessage
  | PlanApprovalDismissedMessage
  | PromptHistoryResponseMessage
  | ActivitySummaryMessage
  | ToolActivityMessage
  | PermissionModeSettingMessage
  | CompactSessionResultMessage
  | CompactBoundaryMessage
  | CompactFailedMessage
  | PromptBlockedMessage
  | ConversationResetMessage
  | GitPushResultMessage
  | GitPushSettingsMessage
  | WorktreeListMessage
  | WorktreeActionResultMessage
  | BranchListMessage
  | MergePreviewMessage
  | MergeResultMessage
  | OpenWorktreePanelMessage
  | CustomSnippetSettingsMessage
  | ForkInitMessage
  | ConversationHistoryMessage
  | TranslationResultMessage
  | TranslationLanguageSettingMessage
  | FileSearchResultMessage
  | AchievementsSettingsMessage
  | AchievementsSnapshotMessage
  | AchievementAwardedMessage
  | AchievementProgressMessage
  | SessionRecapMessage
  | TurnCompleteMessage
  | VitalsSettingMessage
  | TabLayoutSettingMessage
  | TabListMessage
  | DetailedDiffViewSettingMessage
  | FileOldContentMessage
  | AdventureWidgetSettingMessage
  | WeatherWidgetSettingMessage
  | ActivitySummarySettingMessage
  | AdventureBeatMessage
  | TurnSemanticsMessage
  | TurnAnalysisSettingsMessage
  | SessionMetadataMessage
  | ProjectAnalyticsDataMessage
  | EnhancePromptResultMessage
  | PromptEnhancerSettingsMessage
  | BabelFishSettingsMessage
  | AutoTranslateStartedMessage
  | TranslatePromptResultMessage
  | PromptTranslatorSettingsMessage
  | SkillGenSettingsMessage
  | SkillGenStatusMessage
  | SkillGenProgressMessage
  | SkillGenCompleteMessage
  | GitHubSyncStatusMessage
  | CommunityDataMessage
  | FriendActionResultMessage
  | ShareCardCopiedMessage
  | ApiKeySettingMessage
  | ClaudeAuthStatusMessage
  | UsageDataMessage
  | MemorySnapshotMessage
  | MemoryStreamErrorMessage
  | UsageWidgetSettingMessage
  | RestoreSessionsSettingMessage
  | TokenRatioDataMessage
  | BugReportOpenMessage
  | BugReportStatusMessage
  | BugReportChatResponseMessage
  | BugReportScriptResultMessage
  | BugReportPreviewMessage
  | BugReportSubmitResultMessage
  | TeamStateUpdateMessage
  | TeamDetectedMessage
  | TeamDismissedMessage
  | SummaryModeSettingMessage
  | MessageSummaryMessage
  | VpmSettingMessage
  | VisualProgressCardMessage
  | VisualProgressCardUpdateMessage
  | UltrathinkModeSettingMessage
  | GoalStateSettingMessage
  | FocusInputMessage
  | BtwSessionStartedMessage
  | BtwUserMessageMessage
  | BtwMessageStartMessage
  | BtwStreamingTextMessage
  | BtwAssistantMessageMessage
  | BtwMessageStopMessage
  | BtwResultMessage
  | BtwSessionEndedMessage
  | MergeAssistantUserMessageMessage
  | MergeAssistantMessageStartMessage
  | MergeAssistantStreamingTextMessage
  | MergeAssistantToolUseMessage
  | MergeAssistantAssistantMessageMessage
  | MergeAssistantResultMessage
  | MergeAssistantSessionEndedMessage
  | MergeConflictsRefreshedMessage
  | ChatSearchProjectResultMessage
  | CheckpointStateMessage
  | CheckpointResultMessage
  | InterruptedAssistantMessageMessage
  | MessageDeferredMessage
  | MessageDeferredDeliveredMessage
  | MessageDeferredFailedMessage
  | SilentResumeStatusMessage
  | HibernationStateMessage
  | MpConnectionStatusMessage
  | MpSessionStateMessage
  | MpNewMessageMessage
  | MpParticipantsMessage
  | MpDeliveryStatusMessage
  | MpAgentStreamingTextMessage
  | MpParticipantActivityMessage
  | MpAgentToAgentApprovalMessage
  | MpA2aPendingApprovalMessage
  | MpApprovalResolvedMessage
  | MpGuardStopMessage
  | MpFileConflictWarningMessage
  | MpParticipantRenamedMessage
  | MpRenameRejectedMessage
  | MpReactionUpdateMessage
  | MpErrorMessage
  | MpJoinRejectedMessage
  | MpInitDialogMessage
  | WorkstreamMapDataMessage
  | WorkstreamMapClassifyingMessage
  | WorkstreamMapErrorMessage
  | WorkstreamMapResumeStateMessage
  | ToggleWorkstreamMapMessage
  | WorkstreamPortfolioDataMessage
  | WorkstreamPortfolioNavigateToProjectMessage
  | ToggleWorkstreamPortfolioMessage
  | ParticleAcceleratorStatusMessage
  | ParticleAcceleratorTraceUpdateMessage
  | ParticleAcceleratorAggregateUpdateMessage
  | ParticleAcceleratorRecentTracesMessage
  | ParticleAcceleratorErrorMessage
  | SecretProtectionStatusMessage
  | SecretProtectionAuditEventsMessage
  | SecretProtectionComplianceReportMessage
  | SecretProtectionErrorMessage
  | SuperParticleAcceleratorStatusMessage
  | SuperParticleAcceleratorAuditEventsMessage
  | SuperParticleAcceleratorLastEventMessage
  | SuperParticleAcceleratorErrorMessage
  | WorkspaceAccessGuardStatusMessage
  | WorkspaceAccessGuardAllowedRootsMessage
  | WorkspaceAccessGuardOrgPolicyStatusMessage
  | WorkspaceAccessGuardAuditEventsMessage
  | WorkspaceAccessGuardTestResultMessage
  | WorkspaceAccessGuardErrorMessage
  | ReviewLoopEventMessage
  | ReviewLoopAutoStartSettingMessage
  | AutoContinueOnLimitSettingMessage
  | ReviewLoopSessionEnabledSettingMessage
  | ReviewLoopMaxRoundsSettingMessage
  | WhatsNewStateMessage
  | ClaudeRemoteStateMessage
  | SessionConnectionInfoMessage;

// --- Super Particle Accelerator (Extension -> Webview) ---
export interface SuperParticleAcceleratorStatusMessage {
  type: 'superParticleAcceleratorStatus';
  status: import('../../shared/super-particle-accelerator/types').SuperParticleAcceleratorStatus;
  enabled: boolean;
  mode: 'block' | 'audit';
}
export interface SuperParticleAcceleratorAuditEventsMessage {
  type: 'superParticleAcceleratorAuditEvents';
  events: import('../../shared/super-particle-accelerator/types').SuperParticleAcceleratorAuditEvent[];
}
export interface SuperParticleAcceleratorLastEventMessage {
  type: 'superParticleAcceleratorLastEvent';
  event: import('../../shared/super-particle-accelerator/types').SuperParticleAcceleratorAuditEvent;
}
export interface SuperParticleAcceleratorErrorMessage {
  type: 'superParticleAcceleratorError';
  error: string;
}

// --- Workspace Access Guard (Extension -> Webview) ---
export interface WorkspaceAccessGuardStatusMessage {
  type: 'workspaceAccessGuardStatus';
  status: {
    enabled: boolean;
    mode: 'block' | 'audit';
    hookStatus: string;
  };
}
export interface WorkspaceAccessGuardAllowedRootsMessage {
  type: 'workspaceAccessGuardAllowedRoots';
  roots: import('../../shared/workspace-access-guard/types').WorkspaceAccessAllowedRootView[];
}
export interface WorkspaceAccessGuardOrgPolicyStatusMessage {
  type: 'workspaceAccessGuardOrgPolicyStatus';
  status: import('../../shared/workspace-access-guard/types').WorkspaceAccessOrgPolicyStatus;
}
export interface WorkspaceAccessGuardAuditEventsMessage {
  type: 'workspaceAccessGuardAuditEvents';
  events: import('../../shared/workspace-access-guard/types').WorkspaceAccessAuditEvent[];
}
export interface WorkspaceAccessGuardTestResultMessage {
  type: 'workspaceAccessGuardTestResult';
  result: import('../../shared/workspace-access-guard/types').WorkspaceAccessDecision;
}
export interface WorkspaceAccessGuardErrorMessage {
  type: 'workspaceAccessGuardError';
  error: string;
}

// --- Particle Accelerator (Extension -> Webview) ---
export interface ParticleAcceleratorStatusMessage {
  type: 'particleAcceleratorStatus';
  status: import('../particle-accelerator/ParticleAcceleratorTypes').ParticleAcceleratorStatus;
}
export interface ParticleAcceleratorTraceUpdateMessage {
  type: 'particleAcceleratorTraceUpdate';
  trace: import('../particle-accelerator/ParticleAcceleratorTypes').ParticleAcceleratorTraceSummary;
}
export interface ParticleAcceleratorAggregateUpdateMessage {
  type: 'particleAcceleratorAggregateUpdate';
  aggregate: import('../particle-accelerator/ParticleAcceleratorTypes').ParticleAcceleratorAggregate;
}
export interface ParticleAcceleratorRecentTracesMessage {
  type: 'particleAcceleratorRecentTraces';
  traces: import('../particle-accelerator/ParticleAcceleratorTypes').ParticleAcceleratorTraceSummary[];
}
export interface ParticleAcceleratorErrorMessage {
  type: 'particleAcceleratorError';
  error: string;
}

// --- Secret Protection (Extension -> Webview) ---
export interface SecretProtectionStatusMessage {
  type: 'secretProtectionStatus';
  enabled: boolean;
  settings: SecretProtectionSettings;
  auditCount: number;
  lastEvent: AuditEvent | null;
}
export interface SecretProtectionAuditEventsMessage {
  type: 'secretProtectionAuditEvents';
  events: AuditEvent[];
}
export interface SecretProtectionComplianceReportMessage {
  type: 'secretProtectionComplianceReport';
  report: ComplianceReport;
}
export interface SecretProtectionErrorMessage {
  type: 'secretProtectionError';
  error: string;
}

// --- Workstream Map (Extension -> Webview) ---

import type { ProjectMapState, ResumeState, UserEdit, MapInteractionContext, UserPortfolioState } from './workstreamTypes';

export interface WorkstreamMapDataMessage {
  type: 'workstreamMapData';
  data: ProjectMapState;
}

export interface WorkstreamMapClassifyingMessage {
  type: 'workstreamMapClassifying';
  progress: number;
  phase: string;
}

export interface WorkstreamMapErrorMessage {
  type: 'workstreamMapError';
  message: string;
}

export interface WorkstreamMapResumeStateMessage {
  type: 'workstreamMapResumeState';
  resumeState: ResumeState;
}

export interface ToggleWorkstreamMapMessage {
  type: 'toggleWorkstreamMap';
  open?: boolean;
}

// --- Workstream Map (Webview -> Extension) ---

export interface WorkstreamMapOpenRequest {
  type: 'workstreamMapOpen';
}

export interface WorkstreamMapRequestDataRequest {
  type: 'workstreamMapRequestData';
}

export interface WorkstreamMapReclassifyRequest {
  type: 'workstreamMapReclassify';
  force?: boolean;
}

export interface WorkstreamMapApplyEditRequest {
  type: 'workstreamMapApplyEdit';
  edit: UserEdit;
}

export interface WorkstreamMapNaturalLanguageEditRequest {
  type: 'workstreamMapNaturalLanguageEdit';
  text: string;
  context: MapInteractionContext;
}

export interface WorkstreamMapOpenSessionRequest {
  type: 'workstreamMapOpenSession';
  sessionId: string;
}

export interface WorkstreamMapDismissResumeViewRequest {
  type: 'workstreamMapDismissResumeView';
}

export interface WorkstreamMapSaveSnapshotRequest {
  type: 'workstreamMapSaveSnapshot';
}

export interface WorkstreamMapImportExternalFolderRequest {
  type: 'workstreamMapImportExternalFolder';
  folderPath?: string;
}

// --- Workstream Portfolio (Extension -> Webview) ---

export interface WorkstreamPortfolioDataMessage {
  type: 'workstreamPortfolioData';
  data: UserPortfolioState;
  currentWorkspacePath: string;
}

export interface WorkstreamPortfolioNavigateToProjectMessage {
  type: 'workstreamPortfolioNavigateToProject';
}

export interface ToggleWorkstreamPortfolioMessage {
  type: 'toggleWorkstreamPortfolio';
  open?: boolean;
}

// --- Workstream Portfolio (Webview -> Extension) ---

export interface WorkstreamPortfolioRequestDataRequest {
  type: 'workstreamPortfolioRequestData';
}

export interface WorkstreamPortfolioOpenProjectRequest {
  type: 'workstreamPortfolioOpenProject';
  projectPath: string;
}
