import * as vscode from 'vscode';
import * as path from 'path';
import * as os from 'os';
import { SessionTab } from './SessionTab';
import { BridgeProviderService, isBridgeCliCommand } from '../bridge/BridgeProviderService';
import { CodexSessionTab } from './CodexSessionTab';
import { buildSmartSearchPrompt } from './SmartSearchPrompt';
import { relocateSessionTranscript } from './sessionPathResolver';
import { findWorkingCodexCliCandidates, pickPreferredCodexCliCandidate } from '../process/CodexCliDetector';
import type { SessionStore } from './SessionStore';
import type { ProjectAnalyticsStore } from './ProjectAnalyticsStore';
import type { PromptHistoryStore } from './PromptHistoryStore';
import type { ExtensionToWebviewMessage, ProviderId, TabAttentionKind } from '../types/webview-messages';
import type { AchievementService } from '../achievements/AchievementService';
import type { SkillGenService } from '../skillgen/SkillGenService';
import type { WhatsNewService } from '../whatsnew/WhatsNewService';
import type { TokenUsageRatioTracker } from './TokenUsageRatioTracker';
import type { SkillUsageTracker } from '../skillgen/SkillUsageTracker';
import {
  ClaudeAccountProfileStore,
  DEFAULT_CLAUDE_ACCOUNT_PROFILE_ID,
  type ClaudeAccountProfile,
} from '../auth/ClaudeAccountProfileStore';
import { HandoffContextBuilder } from './handoff/HandoffContextBuilder';
import { HandoffPromptComposer } from './handoff/HandoffPromptComposer';
import { HandoffArtifactStore } from './handoff/HandoffArtifactStore';
import { HandoffOrchestrator, type HandoffTargetRuntime } from './handoff/HandoffOrchestrator';
import { CompactSessionService } from './CompactSessionService';
import type { HandoffProvider, HandoffSessionRequest } from './handoff/HandoffTypes';
import { isHandoffProvider } from './handoff/HandoffTypes';
import {
  OpenTabsSnapshotStore,
  type OpenTabSnapshotEntry,
  type OpenTabsSnapshot,
} from './OpenTabsSnapshot';
import {
  planHibernation,
  type HibernationCandidate,
  type HibernationConfig,
} from './hibernation/HibernationPlanner';
import type { ProcessMemorySampler } from '../process/ProcessMemorySampler';
import type { TabGroupStore } from './TabGroupStore';
import { planMoveTabInNavigation, planNormalizeAllOrders } from './tabOrdering';
import { MultiParticipantSessionTab } from '../multiparticipant/MultiParticipantSessionTab';
import { WorktreeController } from '../worktree/WorktreeController';
import { TabAttentionTracker } from './TabAttentionTracker';
import { remoteControlTap } from '../remote-control/RemoteControlTap';

/** Distinct colors for tab header bars, cycling through the palette */
const TAB_COLORS = [
  '#4A9FD9', // blue
  '#E06C75', // coral
  '#98C379', // green
  '#D19A66', // orange
  '#C678DD', // purple
  '#56B6C2', // cyan
  '#E5C07B', // gold
  '#BE5046', // brick
];

/** Distinct slot color for Smart Search tabs so they're visually obvious. */
const SMART_SEARCH_COLOR = '#FF00C8';

const HANDOFF_COOLDOWN_MS = 4_000;

type ManagedTab = SessionTab | CodexSessionTab | MultiParticipantSessionTab;

export interface TabSummary {
  id: string;
  tabNumber: number;
  displayName: string;
  provider: ProviderId;
  sessionId: string | null;
  groupId?: string;
  orderInGroup?: number;
  slotColor: string;
  isBusy: boolean;
  /** Hibernation state: 'light' = CLI stopped (panel live), 'deep' = placeholder webview. */
  sleepState: 'awake' | 'light' | 'deep';
  /** Absolute worktree path this tab's session runs in, or null for the primary worktree. */
  worktreePath: string | null;
  claudeAccountProfileId: string | null;
  claudeAccountProfileLabel: string | null;
  /** Unread dot: 'question' = waits for the user's answer, 'done' = finished, not viewed yet. */
  attention?: TabAttentionKind | null;
}

/** A worktree the active session could be moved into (for the move-session picker). */
export interface MoveTarget {
  path: string;
  branch: string | null;
  isMain: boolean;
}

/** Result of validating + planning a session move (refusal carries a friendly reason). */
export type PrepareSessionMoveResult =
  | { ok: true; sessionId: string; currentCwd: string; targets: MoveTarget[] }
  | { ok: false; reason: string };

/**
 * Manages all open SessionTab instances.
 * Tracks the active (focused) tab and provides command routing helpers.
 */
export class TabManager {
  private tabs = new Map<string, ManagedTab>();
  private tabSlotColors = new Map<string, string>();
  private activeTabId: string | null = null;
  private nextTabNumber = 1;
  private readonly statusBarItem: vscode.StatusBarItem;
  private readonly handoffOrchestrator: HandoffOrchestrator;
  private readonly handoffLocks = new Set<string>();
  private readonly handoffLastByTab = new Map<string, number>();
  private readonly compactSessionService: CompactSessionService;

  /** Shared workstream manager, injected after construction to avoid circular dependency */
  workstreamManager: import('../workstream/WorkstreamManager').WorkstreamManager | null = null;
  /** "What's New" banner broadcaster; wired from extension.ts after construction (see wireWhatsNew). */
  whatsNewService: WhatsNewService | null = null;

  /** Shared Particle Accelerator service, injected after construction */
  particleAcceleratorService: import('../particle-accelerator/ParticleAcceleratorService').ParticleAcceleratorService | null = null;

  /** Shared Secret Protection service, injected after construction */
  secretProtectionService: import('../secret-protection/SecretProtectionService').SecretProtectionService | null = null;

  /** Shared Super Particle Accelerator service, injected after construction */
  superParticleAcceleratorService: import('../super-particle-accelerator/SuperParticleAcceleratorService').SuperParticleAcceleratorService | null = null;

  /** Shared Workspace Access Guard service, injected after construction */
  workspaceAccessGuardService: import('../workspace-access-guard/WorkspaceAccessGuardService').WorkspaceAccessGuardService | null = null;

  /** Bridges the git worktree service with the live tab list (built in the constructor). */
  private readonly worktreeController: WorktreeController;
  /** Unread dots (finished turn / open question on a tab the user is not looking at). */
  private readonly attentionTracker: TabAttentionTracker;

  private readonly snapshotStore: OpenTabsSnapshotStore;
  private readonly accountProfileStore: ClaudeAccountProfileStore;
  private readonly snapshotEntries = new Map<string, OpenTabSnapshotEntry>();
  private snapshotDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private isRestoringSnapshot = false;
  private isShuttingDown = false;
  /** True while vertical mode has hidden the native tab strip in THIS window. */
  private nativeTabsHidden = false;
  /** workbench.editor.showTabs workspace-level value before we hid it (undefined = key was unset). */
  private savedShowTabsWorkspaceValue: string | undefined;
  private static readonly SNAPSHOT_DEBOUNCE_MS = 500;
  private static readonly MAX_RESTORE = 10;
  private static readonly LAYOUT_SETTLE_MS = 75;
  /** Hibernation sweep cadence; each run re-reads config so toggling works live. */
  private static readonly HIBERNATION_SWEEP_INTERVAL_MS = 10 * 60_000;
  private static readonly HIBERNATION_FIRST_SWEEP_DELAY_MS = 2 * 60_000;
  private hibernationSweepTimer: ReturnType<typeof setInterval> | null = null;
  /** Coalesces tab-state broadcast bursts (tab open/close/focus fires many
   *  onDidChangeTabs events in a row; each webview re-renders per message). */
  private static readonly TABS_BROADCAST_DEBOUNCE_MS = 50;
  private tabsBroadcastTimer: ReturnType<typeof setTimeout> | null = null;
  /** globalState key holding the user's chosen vertical-rail width (shared across tabs/windows). */
  private static readonly RAIL_WIDTH_KEY = 'claudeMirror.verticalTabRailWidth';
  /** Clamp bounds for the rail width; must match RAIL_MIN/MAX_WIDTH in the webview. */
  private static readonly RAIL_MIN_WIDTH = 80;
  private static readonly RAIL_MAX_WIDTH = 300;

  /** Fires whenever the tree state (tabs, group assignments, summaries) changes — UI listens for refresh. */
  private readonly treeChangeEmitter = new vscode.EventEmitter<void>();
  readonly onTreeStateChanged = this.treeChangeEmitter.event;
  /** Fires when a session's end-of-session summary is regenerated (carries the sessionId). */
  private readonly summaryChangeEmitter = new vscode.EventEmitter<string>();
  readonly onSummaryChanged = this.summaryChangeEmitter.event;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly log: (msg: string) => void,
    private readonly sessionStore: SessionStore,
    private readonly projectAnalyticsStore: ProjectAnalyticsStore,
    private readonly promptHistoryStore: PromptHistoryStore,
    private readonly achievementService: AchievementService,
    private readonly logDir: string | null,
    private readonly skillGenService?: SkillGenService,
    private readonly tokenRatioTracker?: TokenUsageRatioTracker,
    private readonly skillUsageTracker?: SkillUsageTracker,
    private readonly memorySampler?: ProcessMemorySampler,
    private readonly tabGroupStore?: TabGroupStore,
    private readonly developerUsageReporter?: import('../usage/DeveloperUsageReporter').DeveloperUsageReporter
  ) {
    // Single shared status bar item across all tabs
    this.statusBarItem = vscode.window.createStatusBarItem(
      vscode.StatusBarAlignment.Right,
      100
    );
    this.statusBarItem.text = '$(loading~spin) Claude thinking...';
    context.subscriptions.push(this.statusBarItem);

    const artifactsRoot = this.logDir || path.join(context.globalStorageUri.fsPath, 'logs', 'ClaUiLogs');
    const storeArtifacts = vscode.workspace
      .getConfiguration('claudeMirror')
      .get<boolean>('handoff.storeArtifacts', true);
    this.handoffOrchestrator = new HandoffOrchestrator(
      new HandoffContextBuilder(this.log),
      new HandoffPromptComposer(),
      new HandoffArtifactStore(artifactsRoot, this.log, { persistToDisk: storeArtifacts }),
      this.log,
    );
    this.compactSessionService = new CompactSessionService(
      new HandoffContextBuilder(this.log),
      new HandoffPromptComposer(),
      this.log,
    );

    this.snapshotStore = new OpenTabsSnapshotStore(context.workspaceState);
    this.accountProfileStore = new ClaudeAccountProfileStore(context.globalState, context.globalStorageUri);

    this.worktreeController = new WorktreeController(
      {
        listTabs: () => this.listTabs(),
        createWorktreeTab: (worktreePath, provider) =>
          this.createWorktreeTab(worktreePath, provider),
        focusTab: (tabId) => this.focusTab(tabId),
        closeTab: (tabId) => this.closeTab(tabId),
        broadcastTabsState: () => this.broadcastTabsState(),
      },
      this.log,
    );

    // Unread dots: every tab reports its chat traffic through the tab tap; the
    // tracker turns finished turns / open questions on unseen tabs into a dot
    // on the native tab icon (horizontal) and on the rail row (vertical).
    this.attentionTracker = new TabAttentionTracker({
      isTabSeen: (tabId) => this.isTabSeen(tabId),
      onAttentionChanged: (tabId, attention) => this.handleTabAttentionChanged(tabId, attention),
    });
    const removeAttentionObserver = remoteControlTap.addObserver((tabId, direction, message) => {
      if (direction === 'out') {
        this.attentionTracker.ingestOutbound(tabId, message);
      } else {
        this.attentionTracker.ingestInbound(tabId, message);
      }
    });
    context.subscriptions.push({ dispose: removeAttentionObserver });

    if (this.tabGroupStore) {
      // Forward group changes (rename/recolor/move/delete) so the TreeView refreshes.
      this.tabGroupStore.onDidChange(() => {
        // When group colors change, update icons on every tab assigned to that group.
        this.refreshAllTabIcons();
        this.treeChangeEmitter.fire();
        this.broadcastTabsState();
      });
    }

    // Re-arrange existing tabs whenever the user flips the layout setting from
    // anywhere (Sessions title-bar gear, Settings UI, or the in-tab View toggle).
    context.subscriptions.push(
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (!e.affectsConfiguration('claudeMirror.tabs.layout')) {
          return;
        }
        const mode = this.getTabLayout();
        void this.applyTabLayout(mode).catch((err) => {
          this.log(`[TabLayout] auto-apply failed: ${err instanceof Error ? err.message : String(err)}`);
        });
      })
    );

    // Vertical mode: documents open as regular tabs in the panels' editor
    // group, so an active document covers the in-webview rail. Bring the
    // native tab strip back while a document is the active tab (see
    // showNativeTabsWhileDocumentActive); handleTabFocused() re-hides it once
    // a ClaUi panel regains focus. The same events also keep the rail's
    // Files section in sync with open/closed/dirty editors.
    context.subscriptions.push(
      vscode.window.tabGroups.onDidChangeTabs(() => {
        this.showNativeTabsWhileDocumentActive();
        this.broadcastTabsState();
      }),
      vscode.window.tabGroups.onDidChangeTabGroups(() => {
        this.showNativeTabsWhileDocumentActive();
        this.broadcastTabsState();
      }),
    );

    // Older builds wrote layout + hidden-tabs to user-global settings, which
    // leaked vertical mode into every VS Code window. Clean that up once.
    void this.migratePerWindowLayoutSettings();

    // Tab hibernation: periodic sweep that puts long-idle tabs to sleep
    // (light: CLI killed, panel kept; deep: whole tab disposed, session kept
    // as a wakeable "sleeping" entry). Config is re-read on every run.
    this.hibernationSweepTimer = setInterval(() => {
      void this.runHibernationSweep('timer').catch((err) => {
        this.log(`[Hibernation] sweep failed: ${err instanceof Error ? err.message : String(err)}`);
      });
    }, TabManager.HIBERNATION_SWEEP_INTERVAL_MS);
    setTimeout(() => {
      void this.runHibernationSweep('startup').catch((err) => {
        this.log(`[Hibernation] startup sweep failed: ${err instanceof Error ? err.message : String(err)}`);
      });
    }, TabManager.HIBERNATION_FIRST_SWEEP_DELAY_MS);
  }

  /**
   * One-time migration to per-window layout: lift leftover global values into
   * this window's workspace scope and clear the global slots. Also clears a
   * stale workspace-level "showTabs: none" when this window is horizontal
   * (leftover of a crash while vertical mode was active).
   */
  private async migratePerWindowLayoutSettings(): Promise<void> {
    try {
      const tabsConfig = vscode.workspace.getConfiguration('claudeMirror.tabs');
      const layoutInfo = tabsConfig.inspect<'horizontal' | 'vertical'>('layout');
      if (layoutInfo?.globalValue !== undefined) {
        if (layoutInfo.workspaceValue === undefined) {
          await tabsConfig.update('layout', layoutInfo.globalValue, vscode.ConfigurationTarget.Workspace);
        }
        await tabsConfig.update('layout', undefined, vscode.ConfigurationTarget.Global);
        this.log('[TabLayout] Migrated global layout setting to this window (workspace scope)');
      }

      const editorConfig = vscode.workspace.getConfiguration('workbench.editor');
      const showTabsInfo = editorConfig.inspect<string>('showTabs');
      const layoutNow = this.getTabLayout();
      if (showTabsInfo?.globalValue === 'none' && layoutNow === 'vertical') {
        if (showTabsInfo.workspaceValue === undefined) {
          await editorConfig.update('showTabs', 'none', vscode.ConfigurationTarget.Workspace);
        }
        await editorConfig.update('showTabs', undefined, vscode.ConfigurationTarget.Global);
        this.log('[TabLayout] Migrated hidden native tabs to this window (workspace scope)');
      } else if (showTabsInfo?.workspaceValue === 'none' && layoutNow === 'horizontal') {
        await editorConfig.update('showTabs', undefined, vscode.ConfigurationTarget.Workspace);
        this.log('[TabLayout] Cleared stale hidden-tabs leftover (window is horizontal)');
      }
    } catch (err) {
      this.log(`[TabLayout] Per-window migration skipped: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** Public accessors for the TreeView. */
  getTabGroupStore(): TabGroupStore | undefined {
    return this.tabGroupStore;
  }

  getClaudeAccountProfileStore(): ClaudeAccountProfileStore {
    return this.accountProfileStore;
  }

  applyClaudeAccountProfile(tab: SessionTab, profile: ClaudeAccountProfile | null): void {
    const effective = profile?.isDefault ? null : profile;
    if (effective) {
      this.accountProfileStore.ensureDirectoryExists(effective);
    }
    tab.setClaudeAccountProfile(effective);
    const entry = this.snapshotEntries.get(tab.id);
    if (entry) {
      entry.claudeAccountProfileId = effective?.id;
      entry.savedAt = new Date().toISOString();
      this.schedulePersistSnapshot();
    }
    if (effective?.id) {
      void this.accountProfileStore.markUsed(effective.id);
    }
    this.treeChangeEmitter.fire();
    this.broadcastTabsState();
  }

  listTabs(): TabSummary[] {
    const out: TabSummary[] = [];
    for (const tab of this.tabs.values()) {
      if (tab.isDisposed) continue;
      const entry = this.snapshotEntries.get(tab.id);
      out.push({
        id: tab.id,
        tabNumber: tab.tabNumber,
        displayName: (tab as { displayName?: string }).displayName ?? `Tab ${tab.tabNumber}`,
        provider: tab.getProvider() as ProviderId,
        sessionId: tab.sessionId ?? null,
        groupId: entry?.groupId,
        orderInGroup: entry?.orderInGroup,
        slotColor: this.tabSlotColors.get(tab.id) ?? TAB_COLORS[0],
        isBusy: (tab as { isBusyState?: () => boolean }).isBusyState?.() ?? false,
        sleepState:
          tab instanceof SessionTab
            ? tab.isHibernatedDeep
              ? 'deep'
              : tab.isHibernatedLight
                ? 'light'
                : 'awake'
            : 'awake',
        worktreePath:
          (tab as { getWorktreePath?: () => string | null }).getWorktreePath?.() ?? null,
        claudeAccountProfileId:
          tab instanceof SessionTab ? tab.getClaudeAccountProfileId() : null,
        claudeAccountProfileLabel:
          tab instanceof SessionTab ? tab.getClaudeAccountProfile()?.label ?? null : null,
        attention: this.attentionTracker.get(tab.id),
      });
    }
    return out;
  }

  /** Can the user see this tab right now? Unknown tabs and tab kinds without a
   *  visibility flag count as seen, so they never get an unread dot. */
  private isTabSeen(tabId: string): boolean {
    const tab = this.tabs.get(tabId);
    if (!tab || tab.isDisposed) {
      return true;
    }
    return (tab as { isVisible?: boolean }).isVisible !== false;
  }

  /** Apply a tab's unread-dot change: native tab icon + rail (via tabList). */
  private handleTabAttentionChanged(tabId: string, attention: TabAttentionKind | null): void {
    const tab = this.tabs.get(tabId);
    if (!tab || tab.isDisposed) {
      return;
    }
    (tab as { setAttentionBadge?: (value: TabAttentionKind | null) => void }).setAttentionBadge?.(attention);
    this.log(`[TabAttention] Tab ${tab.tabNumber} unread=${attention ?? 'none'}`);
    this.broadcastTabsState();
  }

  getOpenTabSessionIds(): string[] {
    return this.listTabs()
      .map(t => t.sessionId)
      .filter((id): id is string => id !== null);
  }

  /**
   * Debounced: a single tab open/close/focus (and especially a vertical-mode
   * layout pass) fires many tabGroups events back-to-back, and every broadcast
   * makes each live webview process a full tabList message. Coalescing the
   * burst into one trailing broadcast keeps the payload identical while
   * cutting webview work by an order of magnitude.
   */
  broadcastTabsState(): void {
    if (this.tabsBroadcastTimer) {
      return;
    }
    this.tabsBroadcastTimer = setTimeout(() => {
      this.tabsBroadcastTimer = null;
      if (!this.isShuttingDown) {
        this.broadcastTabsStateNow();
      }
    }, TabManager.TABS_BROADCAST_DEBOUNCE_MS);
  }

  private broadcastTabsStateNow(): void {
    const msg: ExtensionToWebviewMessage = {
      type: 'tabList',
      tabs: this.listTabs(),
      activeTabId: this.activeTabId,
      groups: (this.tabGroupStore?.listGroups() ?? []).map((g) => ({
        id: g.id,
        parentId: g.parentId,
        label: g.label,
        color: g.color,
        order: g.order,
      })),
      collapsedGroupIds: this.tabGroupStore?.getCollapsedGroupIds() ?? [],
      openDocuments: this.listOpenDocuments(),
      verticalTabRailWidth: this.getVerticalTabRailWidth(),
    };
    for (const tab of this.tabs.values()) {
      if (!tab.isDisposed) {
        tab.postMessage(msg);
      }
    }
  }

  /** The user's persisted vertical-rail width, or `null` for the CSS default. */
  private getVerticalTabRailWidth(): number | null {
    const stored = this.context.globalState.get<number | null>(TabManager.RAIL_WIDTH_KEY, null);
    return typeof stored === 'number' ? stored : null;
  }

  /**
   * Persist the vertical tab rail width and re-broadcast it so every tab's
   * rail adopts it immediately. Called from the `claudeMirror.tabs.setRailWidth`
   * command when the user finishes dragging (or double-clicks to reset with
   * `null`). Survives reloads and horizontal<->vertical switches because the
   * value lives in globalState, not the disposable webview store.
   */
  setVerticalTabRailWidth(width: number | null): void {
    const clamped =
      typeof width === 'number' && Number.isFinite(width)
        ? Math.min(TabManager.RAIL_MAX_WIDTH, Math.max(TabManager.RAIL_MIN_WIDTH, Math.round(width)))
        : null;
    if (clamped === this.getVerticalTabRailWidth()) {
      return;
    }
    void this.context.globalState.update(TabManager.RAIL_WIDTH_KEY, clamped);
    this.broadcastTabsState();
  }

  /** Move (or remove) a tab to/from a folder. Triggers tree refresh and icon recolor. */
  async moveTabToGroup(tabId: string, groupId: string | null, orderInGroup?: number): Promise<void> {
    const entry = this.snapshotEntries.get(tabId);
    if (!entry) {
      return;
    }
    if (groupId && this.tabGroupStore && !this.tabGroupStore.getGroup(groupId)) {
      throw new Error(`Folder ${groupId} not found`);
    }
    entry.groupId = groupId ?? undefined;
    entry.orderInGroup = orderInGroup;
    entry.savedAt = new Date().toISOString();
    this.applyEffectiveTabIcon(tabId);
    this.schedulePersistSnapshot();
    this.treeChangeEmitter.fire();
    this.broadcastTabsState();
  }

  /** The folder a tab belongs to, if any. */
  getTabGroup(tabId: string): string | undefined {
    return this.snapshotEntries.get(tabId)?.groupId;
  }

  /** Uri of a document tab (text, diff, notebook, custom), else undefined. */
  private static docTabUri(tab: vscode.Tab): vscode.Uri | undefined {
    const input = tab.input;
    if (input instanceof vscode.TabInputText) return input.uri;
    if (input instanceof vscode.TabInputTextDiff) return input.modified;
    if (input instanceof vscode.TabInputNotebook) return input.uri;
    if (input instanceof vscode.TabInputCustom) return input.uri;
    return undefined;
  }

  /** Open non-ClaUi editors across all groups, for the rail's Files section. */
  private listOpenDocuments(): Array<{
    id: string; label: string; viewColumn: number; isActive: boolean; isDirty: boolean;
  }> {
    const docs: Array<{ id: string; label: string; viewColumn: number; isActive: boolean; isDirty: boolean }> = [];
    for (const group of vscode.window.tabGroups.all) {
      for (const tab of group.tabs) {
        const uri = TabManager.docTabUri(tab);
        if (!uri) continue;
        docs.push({
          id: `${group.viewColumn}:${uri.toString()}`,
          label: tab.label,
          viewColumn: group.viewColumn,
          isActive: tab.isActive && group.isActive,
          isDirty: tab.isDirty,
        });
      }
    }
    return docs;
  }

  /** Resolve a Files-section id back to the live vscode.Tab. */
  private findDocumentTab(docId: string): vscode.Tab | undefined {
    for (const group of vscode.window.tabGroups.all) {
      for (const tab of group.tabs) {
        const uri = TabManager.docTabUri(tab);
        if (uri && `${group.viewColumn}:${uri.toString()}` === docId) {
          return tab;
        }
      }
    }
    return undefined;
  }

  async focusDocument(docId: string): Promise<void> {
    const tab = this.findDocumentTab(docId);
    if (!tab) {
      this.broadcastTabsState();
      return;
    }
    const uri = TabManager.docTabUri(tab);
    if (!uri) return;
    try {
      await vscode.commands.executeCommand('vscode.open', uri, tab.group.viewColumn);
    } catch (err) {
      this.log(`[TabLayout] focusDocument failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async closeDocument(docId: string): Promise<void> {
    const tab = this.findDocumentTab(docId);
    if (!tab) {
      this.broadcastTabsState();
      return;
    }
    try {
      await vscode.window.tabGroups.close(tab);
    } catch (err) {
      this.log(`[TabLayout] closeDocument failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /**
   * Group-aware move from the vertical rail: place a tab inside a folder
   * (null = ungrouped) at a specific sibling index. Validates against current
   * truth; invalid requests mutate nothing and re-broadcast so a stale rail
   * re-syncs. Both affected sibling lists are re-numbered contiguously.
   */
  async moveTabInNavigation(
    tabId: string,
    targetGroupId: string | null,
    targetIndex: number,
  ): Promise<void> {
    if (targetGroupId && !this.tabGroupStore?.getGroup(targetGroupId)) {
      this.log(`[TabGroups] moveTabInNavigation rejected: folder ${targetGroupId} not found`);
      this.broadcastTabsState();
      return;
    }
    const orderable = this.listTabs().map((t) => ({
      id: t.id,
      tabNumber: t.tabNumber,
      groupId: t.groupId,
      orderInGroup: t.orderInGroup,
    }));
    const plan = planMoveTabInNavigation(orderable, tabId, targetGroupId, targetIndex);
    if (!plan) {
      this.log(`[TabGroups] moveTabInNavigation rejected tab=${tabId} index=${targetIndex}`);
      this.broadcastTabsState();
      return;
    }
    const now = new Date().toISOString();
    for (const assignment of plan) {
      const entry = this.snapshotEntries.get(assignment.id);
      if (entry) {
        entry.groupId = assignment.groupId;
        entry.orderInGroup = assignment.orderInGroup;
        entry.savedAt = now;
      }
    }
    this.applyEffectiveTabIcon(tabId);
    this.schedulePersistSnapshot();
    this.treeChangeEmitter.fire();
    this.broadcastTabsState();
  }

  /**
   * One-time idempotent cleanup of legacy orderInGroup values (undefined,
   * duplicates, or the old flat-global numbering). Runs after snapshot
   * restore; no-ops when data is already contiguous per sibling list.
   */
  normalizeAllOrders(): void {
    const orderable = this.listTabs().map((t) => ({
      id: t.id,
      tabNumber: t.tabNumber,
      groupId: t.groupId,
      orderInGroup: t.orderInGroup,
    }));
    const plan = planNormalizeAllOrders(orderable);
    if (plan.length === 0) {
      return;
    }
    const now = new Date().toISOString();
    for (const assignment of plan) {
      const entry = this.snapshotEntries.get(assignment.id);
      if (entry) {
        entry.orderInGroup = assignment.orderInGroup;
        entry.savedAt = now;
      }
    }
    this.log(`[TabGroups] Normalized orderInGroup on ${plan.length} tab(s)`);
    this.schedulePersistSnapshot();
  }

  /** Public surface for SessionSummarizer to broadcast that a session's summary changed. */
  notifySummaryChanged(sessionId: string): void {
    this.summaryChangeEmitter.fire(sessionId);
    this.treeChangeEmitter.fire();
  }

  focusTab(tabId: string): void {
    const tab = this.getTabById(tabId);
    if (!tab) {
      return;
    }
    this.activeTabId = tabId;
    tab.reveal();
    if (tab instanceof SessionTab) {
      tab.wakeIfActiveAndSleeping();
    }
    this.broadcastTabsState();
  }

  /** When a tab joins/leaves a group, or a group recolor happens, re-skin native tab icon. */
  private applyEffectiveTabIcon(tabId: string): void {
    const tab = this.tabs.get(tabId);
    if (!tab || tab.isDisposed) {
      return;
    }
    const groupId = this.snapshotEntries.get(tabId)?.groupId;
    const groupColor = groupId ? this.tabGroupStore?.getGroup(groupId)?.color : undefined;
    const slotColor = this.tabSlotColors.get(tabId) ?? TAB_COLORS[0];
    const effective = groupColor ?? slotColor;
    if (typeof (tab as { applyTabColor?: (color: string) => void }).applyTabColor === 'function') {
      (tab as unknown as { applyTabColor: (color: string) => void }).applyTabColor(effective);
    }
  }

  private refreshAllTabIcons(): void {
    for (const tabId of this.tabs.keys()) {
      this.applyEffectiveTabIcon(tabId);
    }
  }

  /** Create a new tab with its own independent Claude session */
  createTab(): SessionTab {
    return this.createClaudeTab();
  }

  /** Create a new tab routed by provider */
  createTabForProvider(provider: ProviderId, viewColumnOverride?: vscode.ViewColumn): SessionTab | CodexSessionTab {
    if (provider === 'codex') { return this.createCodexTab(viewColumnOverride); }
    if (provider === 'remote') { return this.createRemoteTab(viewColumnOverride); }
    return this.createClaudeTab(viewColumnOverride);
  }

  /** Create a tab whose CLI session runs inside the given worktree directory.
   *  The worktree path is persisted on the tab + snapshot so it survives every
   *  re-spawn and window reload, then the session is started in that tree. */
  async createWorktreeTab(
    worktreePath: string,
    provider: ProviderId = 'claude',
    viewColumnOverride?: vscode.ViewColumn,
  ): Promise<SessionTab | CodexSessionTab> {
    const tab = this.createTabForProvider(provider, viewColumnOverride);
    (tab as { setWorktreePath?: (p: string | null) => void }).setWorktreePath?.(worktreePath);
    // Persist the worktree on the (already-seeded) snapshot entry.
    const entry = this.snapshotEntries.get(tab.id);
    if (entry) {
      entry.worktreePath = worktreePath;
      entry.savedAt = new Date().toISOString();
      this.schedulePersistSnapshot();
    }
    await tab.startSession({ cwd: worktreePath });
    this.broadcastTabsState();
    return tab;
  }

  // ---- move an existing session into a worktree (prototype) ----

  /** Case-insensitive absolute-path key, trailing separators stripped (Windows-friendly). */
  private normalizeFsPath(p: string): string {
    return path.resolve(p).replace(/[\\/]+$/, '').toLowerCase();
  }

  /**
   * Validate that the active tab is an idle Claude session and compute the
   * worktrees it could move into. Returns a refusal reason (rather than throwing)
   * so the command layer can surface a friendly warning. Claude-only by design:
   * the move kills and `--resume`s the CLI, which only Claude's SessionTab does.
   */
  async prepareSessionMove(): Promise<PrepareSessionMoveResult> {
    const tab = this.getActiveTab();
    if (!(tab instanceof SessionTab)) {
      return { ok: false, reason: 'Only Claude sessions can be moved to a worktree.' };
    }
    if (tab.isBusyState()) {
      return { ok: false, reason: 'The session is busy. Wait for the current turn to finish, then try again.' };
    }
    const sessionId = tab.sessionId;
    if (!sessionId || sessionId === 'pending') {
      return { ok: false, reason: 'The session has not started yet, so there is nothing to move.' };
    }

    const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    const currentCwd = tab.getWorktreePath() ?? root ?? process.cwd();
    const currentKey = this.normalizeFsPath(currentCwd);

    const list = await this.worktreeController.buildList();
    if (!list.isGitRepo) {
      return { ok: false, reason: 'This workspace is not a git repository, so there are no worktrees to move into.' };
    }

    const targets: MoveTarget[] = list.worktrees
      .filter((w) => !w.isDetached && this.normalizeFsPath(w.path) !== currentKey)
      .map((w) => ({ path: w.path, branch: w.branch, isMain: w.isMain }));

    if (targets.length === 0) {
      return { ok: false, reason: 'No other worktree is available. Create one from the Worktrees dashboard first.' };
    }

    return { ok: true, sessionId, currentCwd, targets };
  }

  /**
   * Relocate the active session's transcript into the target worktree's CLI
   * project folder, then re-point the tab there and respawn the CLI with
   * `--resume <id>` and the new cwd. The transcript copy is what lets the CLI
   * find the session under the new directory (its `--resume` lookup is cwd-scoped).
   */
  async moveActiveSessionToWorktree(
    targetWorktreePath: string,
  ): Promise<{ ok: true } | { ok: false; reason: string }> {
    const tab = this.getActiveTab();
    if (!(tab instanceof SessionTab)) {
      return { ok: false, reason: 'Only Claude sessions can be moved to a worktree.' };
    }
    if (tab.isBusyState()) {
      return { ok: false, reason: 'The session is busy. Wait for the current turn to finish, then try again.' };
    }
    const sessionId = tab.sessionId;
    if (!sessionId || sessionId === 'pending') {
      return { ok: false, reason: 'The session has not started yet, so there is nothing to move.' };
    }

    const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    const sourceCwd = tab.getWorktreePath() ?? root;

    const relocated = relocateSessionTranscript(
      sessionId,
      targetWorktreePath,
      sourceCwd,
      tab.getClaudeConfigDir() ?? undefined,
    );
    if (!relocated.ok) {
      return { ok: false, reason: `Could not relocate the session transcript: ${relocated.error}` };
    }

    // Persist the new worktree on the tab + snapshot before the respawn so it
    // survives the kill+resume and any later window reload.
    tab.setWorktreePath(targetWorktreePath);
    const entry = this.snapshotEntries.get(tab.id);
    if (entry) {
      entry.worktreePath = targetWorktreePath;
      entry.savedAt = new Date().toISOString();
      this.schedulePersistSnapshot();
    }

    this.log(
      `[MoveSession] moving session ${sessionId} into ${targetWorktreePath} (transcript copied to ${relocated.targetPath})`,
    );
    await tab.startSession({ resume: sessionId, cwd: targetWorktreePath });
    this.broadcastTabsState();
    return { ok: true };
  }

  /** Create a new Claude tab */
  createClaudeTab(viewColumnOverride?: vscode.ViewColumn): SessionTab {
    const tabNumber = this.nextTabNumber++;
    const tabColor = TAB_COLORS[(tabNumber - 1) % TAB_COLORS.length];

    // The panel lands near the active tab. In vertical mode a post-create pass
    // collapses stale editor rows and refreshes the in-webview tab rail.
    // restoreFromSnapshot supplies viewColumnOverride during bulk restore.
    const viewColumn = viewColumnOverride ?? this.resolveViewColumnForNewTab();

    // Enable VS Code tab wrapping when multiple ClaUi tabs exist so tabs
    // wrap to a new row instead of overflowing with a horizontal scroll bar.
    if (this.tabs.size >= 1) {
      void vscode.workspace
        .getConfiguration('workbench.editor')
        .update('wrapTabs', true, vscode.ConfigurationTarget.Global);
    }

    const tab = new SessionTab(
      this.context,
      tabNumber,
      viewColumn,
      tabColor,
      this.log,
      this.statusBarItem,
      {
        onClosed: (tabId) => this.handleTabClosed(tabId),
        onFocused: (tabId) => this.handleTabFocused(tabId),
        onVisible: (tabId) => this.attentionTracker.markSeen(tabId),
        onSleepingTabHidden: (tabId) => this.handleSleepingTabHidden(tabId),
        onSessionIdAssigned: (tabId, sessionId) => this.handleSessionIdAssigned(tabId, sessionId),
        onNameChanged: (tabId, name) => this.handleNameChanged(tabId, name),
        onSummaryGenerated: (sessionId) => this.notifySummaryChanged(sessionId),
        onProviderChanged: (tabId, provider, cliPathOverride) =>
          this.handleProviderChanged(tabId, provider, cliPathOverride),
        onBusyStateChanged: (tabId) => {
          this.touchTabActivity(tabId);
          this.broadcastTabsState();
        },
      },
      this.sessionStore,
      this.projectAnalyticsStore,
      this.promptHistoryStore,
      this.achievementService,
      this.logDir,
      this.skillGenService,
      this.tokenRatioTracker,
      this.skillUsageTracker,
      this.memorySampler,
      this.developerUsageReporter
    );

    this.tabs.set(tab.id, tab);
    // postMessage queues until the webview is ready, so registering here is safe.
    this.whatsNewService?.registerTab(tab.id, (msg) => tab.postMessage(msg));
    this.tabSlotColors.set(tab.id, tabColor);
    this.activeTabId = tab.id;
    if (this.workstreamManager) {
      tab.setWorkstreamManager(this.workstreamManager);
    }
    if (this.particleAcceleratorService) {
      tab.setParticleAcceleratorService(this.particleAcceleratorService);
    }
    if (this.secretProtectionService) {
      tab.setSecretProtectionService(this.secretProtectionService);
    }
    if (this.superParticleAcceleratorService) {
      tab.setSuperParticleAcceleratorService(this.superParticleAcceleratorService);
    }
    if (this.workspaceAccessGuardService) {
      tab.setWorkspaceAccessGuardService(this.workspaceAccessGuardService);
    }
    const currentProfile = this.accountProfileStore.getCurrentProfile();
    if (!currentProfile.isDefault) {
      this.accountProfileStore.ensureDirectoryExists(currentProfile);
      tab.setClaudeAccountProfile(currentProfile);
      void this.accountProfileStore.markUsed(currentProfile.id);
    }
    tab.setWorktreeController(this.worktreeController);
    tab.setSessionStore(this.sessionStore);
    tab.setOpenTabSessionIdsGetter(() => this.getOpenTabSessionIds());
    this.seedSnapshotEntry(tab);
    this.treeChangeEmitter.fire();
    this.broadcastTabsState();
    this.log(`Tab created: ${tab.id} color=${tabColor} column=${viewColumn} (total: ${this.tabs.size})`);
    this.maybeApplyVerticalLayoutAfterCreate();
    return tab;
  }

  /** Create a new Codex tab */
  createCodexTab(viewColumnOverride?: vscode.ViewColumn): CodexSessionTab {
    const tabNumber = this.nextTabNumber++;
    const tabColor = TAB_COLORS[(tabNumber - 1) % TAB_COLORS.length];

    const viewColumn = viewColumnOverride ?? this.resolveViewColumnForNewTab();

    // Enable VS Code tab wrapping when multiple ClaUi tabs exist.
    if (this.tabs.size >= 1) {
      void vscode.workspace
        .getConfiguration('workbench.editor')
        .update('wrapTabs', true, vscode.ConfigurationTarget.Global);
    }

    const tab = new CodexSessionTab(
      this.context,
      tabNumber,
      viewColumn,
      tabColor,
      this.log,
      this.statusBarItem,
      {
        onClosed: (tabId) => this.handleTabClosed(tabId),
        onFocused: (tabId) => this.handleTabFocused(tabId),
        onVisible: (tabId) => this.attentionTracker.markSeen(tabId),
        onSessionIdAssigned: (tabId, sessionId) => this.handleSessionIdAssigned(tabId, sessionId),
        onNameChanged: (tabId, name) => this.handleNameChanged(tabId, name),
        onSummaryGenerated: (sessionId) => this.notifySummaryChanged(sessionId),
        onProviderChanged: (tabId, provider, cliPathOverride) =>
          this.handleProviderChanged(tabId, provider, cliPathOverride),
        onBusyStateChanged: (tabId) => {
          this.touchTabActivity(tabId);
          this.broadcastTabsState();
        },
      },
      this.sessionStore,
      this.projectAnalyticsStore,
      this.promptHistoryStore,
      this.achievementService,
      this.logDir,
      this.skillGenService,
      this.memorySampler
    );

    this.tabs.set(tab.id, tab);
    this.whatsNewService?.registerTab(tab.id, (msg) => tab.postMessage(msg));
    this.tabSlotColors.set(tab.id, tabColor);
    this.activeTabId = tab.id;
    if (this.workstreamManager) {
      tab.setWorkstreamManager(this.workstreamManager);
    }
    if (this.particleAcceleratorService) {
      tab.setParticleAcceleratorService(this.particleAcceleratorService);
    }
    if (this.secretProtectionService) {
      tab.setSecretProtectionService(this.secretProtectionService);
    }
    if (this.superParticleAcceleratorService) {
      tab.setSuperParticleAcceleratorService(this.superParticleAcceleratorService);
    }
    if (this.workspaceAccessGuardService) {
      tab.setWorkspaceAccessGuardService(this.workspaceAccessGuardService);
    }
    tab.setWorktreeController(this.worktreeController);
    tab.setSessionStore(this.sessionStore);
    tab.setOpenTabSessionIdsGetter(() => this.getOpenTabSessionIds());
    this.seedSnapshotEntry(tab);
    this.treeChangeEmitter.fire();
    this.broadcastTabsState();
    this.log(`Codex tab created: ${tab.id} color=${tabColor} column=${viewColumn} (total: ${this.tabs.size})`);
    this.maybeApplyVerticalLayoutAfterCreate();
    return tab;
  }

  /** Create a new Happy tab (remote provider routed through SessionTab + CLI override) */
  createRemoteTab(viewColumnOverride?: vscode.ViewColumn): SessionTab {
    const tab = this.createClaudeTab(viewColumnOverride);
    const happyCliPath = vscode.workspace
      .getConfiguration('claudeMirror')
      .get<string>('happy.cliPath', 'happy');
    tab.setCliPathOverride(happyCliPath);
    tab.setClaudeAccountProfile(null);
    // Upgrade the just-seeded entry now that provider/cliPath are known.
    const entry = this.snapshotEntries.get(tab.id);
    if (entry) {
      entry.provider = 'remote';
      entry.cliPathOverride = happyCliPath;
      entry.claudeAccountProfileId = undefined;
      this.schedulePersistSnapshot();
    }
    this.log(`Happy provider tab created: ${tab.id} cliPath=${happyCliPath}`);
    return tab;
  }

  /** Create a new Multi-Participant session tab managed by this TabManager. */
  createMultiParticipantTab(
    serverUrl: string,
    agentProvider: 'claude' | 'codex',
    viewColumnOverride?: vscode.ViewColumn,
    authToken?: string,
  ): MultiParticipantSessionTab {
    const tabNumber = this.nextTabNumber++;
    const tabColor = TAB_COLORS[(tabNumber - 1) % TAB_COLORS.length];
    const viewColumn = viewColumnOverride ?? this.resolveViewColumnForNewTab();

    if (this.tabs.size >= 1) {
      void vscode.workspace
        .getConfiguration('workbench.editor')
        .update('wrapTabs', true, vscode.ConfigurationTarget.Global);
    }

    const tabId = `mp-${Date.now()}-${tabNumber}`;
    const tab = new MultiParticipantSessionTab(
      tabId,
      tabNumber,
      serverUrl,
      agentProvider,
      this.context,
      {
        onClosed: (id) => this.handleTabClosed(id),
        onFocused: (id) => this.handleTabFocused(id),
      },
      this.log,
      viewColumn,
      authToken,
    );

    this.tabs.set(tab.id, tab);
    this.tabSlotColors.set(tab.id, tabColor);
    this.activeTabId = tab.id;
    this.seedSnapshotEntry(tab);
    this.treeChangeEmitter.fire();
    this.broadcastTabsState();
    this.log(`MP tab created: ${tab.id} color=${tabColor} column=${viewColumn} server=${serverUrl} (total: ${this.tabs.size})`);
    return tab;
  }

  /** Create a new Smart Search tab. The tab is a regular Claude or Codex tab
   *  with a baked-in system prompt and a read-only tool allow-list, spawned
   *  with cwd=$HOME so it can ripgrep the transcript directories.
   *
   *  The tab's display name defaults to "Search N" with a magenta slot color
   *  so it is visually distinct from chat tabs. Snapshot persistence stores
   *  tabKind='search' and the chosen model so a clean re-spawn happens on
   *  workspace restore (no transcript replay).
   */
  async createSmartSearchTab(opts: {
    provider: 'claude' | 'codex';
    model: string;
  }): Promise<ManagedTab> {
    const homeDir = os.homedir();
    const allowBash = vscode.workspace
      .getConfiguration('claudeMirror')
      .get<boolean>('smartSearch.allowBash', true);
    const claudeAllowedTools = allowBash
      ? ['Read', 'Glob', 'Grep', 'Bash']
      : ['Read', 'Glob', 'Grep'];
    // Codex always has shell access via its sandbox; the bash-vs-no-bash
    // branch only matters for Claude's tool allow-list. The Codex prompt
    // therefore always uses the Bash/ripgrep variant.
    const claudePrompt = buildSmartSearchPrompt({ bashAvailable: allowBash });
    const codexPrompt = buildSmartSearchPrompt({ bashAvailable: true });

    // For Codex search: proactively ensure `codex.cliPath` resolves to a
    // working binary BEFORE the user types their first message. Codex
    // spawns one process per turn, so a missing CLI on the first turn
    // would surface the standard "Setting saved. Please retry your
    // message." flow — annoying for a fresh search tab. We auto-detect
    // up-front and save the resolved path so the first turn just works.
    if (opts.provider === 'codex') {
      try {
        await this.ensureCodexCliConfigured();
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.log(`[SmartSearch] Codex CLI auto-detection skipped: ${message}`);
      }
    }

    const tab = this.createTabForProvider(opts.provider);

    if (tab instanceof SessionTab) {
      tab.configureSearchMode({
        appendSystemPrompt: claudePrompt,
        allowedTools: claudeAllowedTools,
        cwdOverride: homeDir,
      });
      await tab.startSession({ cwd: homeDir, model: opts.model });
    } else {
      tab.configureSearchMode({
        appendSystemPrompt: codexPrompt,
        cwdOverride: homeDir,
        model: opts.model,
      });
      await tab.startSession({ cwd: homeDir });
    }

    // Override the slot color so search tabs stand out in the tab bar.
    this.tabSlotColors.set(tab.id, SMART_SEARCH_COLOR);
    this.applyEffectiveTabIcon(tab.id);

    // Update the snapshot entry to mark this as a search tab.
    const entry = this.snapshotEntries.get(tab.id);
    if (entry) {
      entry.tabKind = 'search';
      entry.searchModel = opts.model;
      this.schedulePersistSnapshot();
    }

    this.log(`Smart Search tab created: ${tab.id} provider=${opts.provider} model=${opts.model || '(default)'}`);
    return tab;
  }

  /** Proactive Codex CLI auto-detection used by Smart Search before its
   *  first turn. If `codex.cliPath` is empty, scans common install
   *  locations and saves the best working candidate. If a path is already
   *  configured, leaves it alone (we trust the user's choice and avoid
   *  repeated probes on every tab open). Silent — no toast — because
   *  this runs proactively and most users don't need to know. */
  private async ensureCodexCliConfigured(): Promise<void> {
    const config = vscode.workspace.getConfiguration('claudeMirror');
    const configured = (config.get<string>('codex.cliPath', '') || '').trim();
    if (configured && configured !== 'codex') {
      // User has set a non-default path; trust it.
      return;
    }
    const candidates = await findWorkingCodexCliCandidates();
    if (candidates.length === 0) {
      this.log('[SmartSearch] No working Codex CLI candidates found during proactive detection.');
      return;
    }
    const selected = pickPreferredCodexCliCandidate(candidates);
    await config.update('codex.cliPath', selected.path, true);
    this.log(`[SmartSearch] Proactively configured Codex CLI: "${selected.path}" (${selected.version ?? 'unknown'}).`);
  }

  /** Re-apply SecretProtectionService to all existing tabs (called when settings change at runtime). */
  refreshSecretProtectionForAllTabs(): void {
    if (!this.secretProtectionService) { return; }
    for (const tab of this.tabs.values()) {
      if (tab.isDisposed) { continue; }
      if ('setSecretProtectionService' in tab) {
        (tab as SessionTab | CodexSessionTab).setSecretProtectionService(this.secretProtectionService);
      }
    }
  }

  /** Get the currently focused tab, or null if none (skips disposed zombie tabs) */
  getActiveTab(): ManagedTab | null {
    if (!this.activeTabId) {
      return null;
    }
    const tab = this.tabs.get(this.activeTabId);
    if (!tab) {
      return null;
    }
    // Guard against zombie tabs whose panel was disposed but onClosed never fired
    if (tab.isDisposed) {
      this.log(`Active tab ${this.activeTabId} is disposed (zombie) - removing`);
      this.tabs.delete(this.activeTabId);
      this.activeTabId = null;
      return null;
    }
    return tab;
  }

  /**
   * Reveal a tab that can render the What's New banner: an ordinary Claude or
   * Codex chat tab that is awake. Smart Search and Multi-Participant tabs are
   * skipped (the banner is not rendered there). So is every sleeping tab
   * (deep/light hibernation, lazy restore, armed silent resume): `reveal()`
   * fires their focus handlers and would spawn a CLI just to show release
   * notes. Creates a fresh Claude tab when nothing qualifies.
   */
  revealChatTabForNotice(): void {
    const qualifies = (tab: ManagedTab | null): tab is SessionTab | CodexSessionTab => {
      if (!tab || tab.isDisposed) {
        return false;
      }
      if (tab instanceof SessionTab) {
        return (
          tab.getTabKind() === 'chat' &&
          !tab.isHibernatedDeep &&
          !tab.isHibernatedLight &&
          !tab.isPendingLazyResume &&
          !tab.isSilentResumeArmed()
        );
      }
      if (tab instanceof CodexSessionTab) {
        return tab.getTabKind() === 'chat' && !tab.isPendingLazyResume;
      }
      return false;
    };

    const active = this.getActiveTab();
    let target: SessionTab | CodexSessionTab | null = qualifies(active) ? active : null;
    if (!target) {
      for (const tab of this.tabs.values()) {
        if (qualifies(tab)) {
          target = tab;
          break;
        }
      }
    }
    if (!target) {
      target = this.createClaudeTab();
    }
    target.reveal();
  }

  /** Get or create: returns active tab if one exists, otherwise creates a new one */
  getOrCreateTab(): ManagedTab {
    const active = this.getActiveTab();
    if (active) {
      return active;
    }
    return this.createTab();
  }

  /** Close a specific tab by ID */
  closeTab(tabId: string): void {
    const tab = this.tabs.get(tabId);
    if (!tab) {
      return;
    }
    tab.dispose();
    // onClosed callback handles map cleanup and active selection
  }

  /** Reorder tabs based on the given array of tab IDs. */
  reorderTabs(tabIds: string[]): void {
    for (let i = 0; i < tabIds.length; i++) {
      const entry = this.snapshotEntries.get(tabIds[i]);
      if (entry) {
        entry.orderInGroup = i;
        entry.savedAt = new Date().toISOString();
      }
    }
    this.schedulePersistSnapshot();
    this.treeChangeEmitter.fire();
    this.broadcastTabsState();
  }

  getTabById(tabId: string): ManagedTab | null {
    const tab = this.tabs.get(tabId);
    if (!tab) {
      return null;
    }
    if (tab.isDisposed) {
      this.tabs.delete(tabId);
      if (this.activeTabId === tabId) {
        this.activeTabId = null;
      }
      return null;
    }
    return tab;
  }

  async handoffSession(request: HandoffSessionRequest): Promise<{ targetTabId: string; artifactPath?: string }> {
    const sourceTab = request.sourceTabId ? this.getTabById(request.sourceTabId) : this.getActiveTab();
    if (!sourceTab) {
      throw new Error('No source tab found for provider handoff.');
    }

    if (sourceTab instanceof MultiParticipantSessionTab) {
      throw new Error('Multi-participant tabs do not support provider handoff.');
    }

    const enabled = vscode.workspace.getConfiguration('claudeMirror').get<boolean>('handoff.enabled', true);
    if (!enabled) {
      throw new Error('Provider handoff is disabled by settings (claudeMirror.handoff.enabled=false).');
    }

    const sourceProvider = sourceTab.getProvider();
    if (!isHandoffProvider(sourceProvider)) {
      throw new Error(`Current provider "${sourceProvider}" does not support context handoff.`);
    }

    if (sourceProvider === request.targetProvider) {
      throw new Error('Source and target providers are identical.');
    }

    if (sourceTab.isBusyState()) {
      throw new Error('Finish or stop the current turn before switching provider with context.');
    }

    if (this.handoffLocks.has(sourceTab.id)) {
      throw new Error('A provider handoff is already in progress for this tab.');
    }

    const now = Date.now();
    const lastAt = this.handoffLastByTab.get(sourceTab.id) ?? 0;
    if (now - lastAt < HANDOFF_COOLDOWN_MS) {
      throw new Error('Please wait a moment before switching providers again.');
    }

    this.handoffLocks.add(sourceTab.id);
    const keepSourceOpen = request.keepSourceOpen ?? true;
    let targetTabId = '';
    let artifactPath: string | undefined;

    try {
      this.log(`[Handoff] start tab=${sourceTab.id} source=${sourceProvider} target=${request.targetProvider}`);
      const sourceSnapshot = await sourceTab.collectHandoffSnapshot();
      const startedAt = Date.now();
      const result = await this.handoffOrchestrator.run({
        source: sourceSnapshot,
        targetProvider: request.targetProvider,
        createTargetTab: (provider) => this.wrapHandoffTargetRuntime(this.createTabForProvider(provider)),
        onProgress: (update) => {
          const durationMs = Date.now() - startedAt;
          this.log(
            `[Handoff] stage=${update.stage} tab=${sourceTab.id} source=${update.sourceProvider} target=${update.targetProvider} durationMs=${durationMs}`,
          );
          sourceTab.postMessage({
            type: 'handoffProgress',
            ...update,
          });
        },
      });

      targetTabId = result.targetTabId;
      artifactPath = result.artifact?.markdownPath ?? result.artifact?.jsonPath;
      await this.linkHandoffMetadata({
        sourceSessionId: sourceSnapshot.sessionId,
        sourceProvider,
        sourceTabId: sourceTab.id,
        targetSessionId: result.targetSessionId,
        targetProvider: request.targetProvider,
        targetTabId: result.targetTabId,
        artifactPath,
      });

      this.handoffLastByTab.set(sourceTab.id, Date.now());
      this.handoffLastByTab.set(result.targetTabId, Date.now());

      if (!keepSourceOpen) {
        this.closeTab(sourceTab.id);
      }

      return { targetTabId: result.targetTabId, artifactPath };
    } finally {
      this.handoffLocks.delete(sourceTab.id);
    }
  }

  /**
   * "Compact Session": summarize the source session into a self-contained
   * continuation prompt, copy it to the clipboard, and open a fresh tab (same
   * provider) with that prompt pre-filled in the input box (NOT auto-sent).
   * Lets the user carry the full task context into a new, low-token session.
   *
   * Posts a `compactSessionResult` back to the source tab's webview on success;
   * throws on failure so the caller can surface the error (and, for webview-
   * initiated runs, post the failure result).
   */
  async compactSession(request: { sourceTabId?: string }): Promise<{
    targetTabId: string;
    promptChars: number;
    source: 'ai' | 'heuristic';
  }> {
    const sourceTab = request.sourceTabId ? this.getTabById(request.sourceTabId) : this.getActiveTab();
    if (!sourceTab) {
      throw new Error('No source tab found to compact.');
    }
    if (sourceTab instanceof MultiParticipantSessionTab) {
      throw new Error('Multi-participant tabs do not support Compact Session.');
    }

    const sourceProvider = sourceTab.getProvider();
    if (!isHandoffProvider(sourceProvider)) {
      throw new Error(`Provider "${sourceProvider}" does not support Compact Session.`);
    }

    if (this.handoffLocks.has(sourceTab.id)) {
      throw new Error('A handoff or compact is already in progress for this tab.');
    }

    this.handoffLocks.add(sourceTab.id);
    try {
      this.log(`[Compact] start tab=${sourceTab.id} provider=${sourceProvider}`);
      const snapshot = await sourceTab.collectHandoffSnapshot();
      if (!snapshot.messages || snapshot.messages.length === 0) {
        throw new Error('This session has no conversation yet to compact.');
      }

      const claudeConfigDir =
        sourceTab instanceof SessionTab ? sourceTab.getClaudeConfigDir() ?? undefined : undefined;
      const startedAt = Date.now();
      const compact = await this.compactSessionService.build(snapshot, { claudeConfigDir });
      this.log(
        `[Compact] prompt built tab=${sourceTab.id} source=${compact.source} chars=${compact.prompt.length} durationMs=${Date.now() - startedAt}`,
      );

      // Clipboard copy (best-effort backup so the user can paste anywhere).
      let copiedToClipboard = false;
      try {
        await vscode.env.clipboard.writeText(compact.prompt);
        copiedToClipboard = true;
      } catch (err) {
        this.log(`[Compact] clipboard write failed: ${err instanceof Error ? err.message : String(err)}`);
      }

      // Open a fresh tab (same provider) and pre-fill its input with the prompt.
      const targetTab = this.createTabForProvider(sourceProvider);
      targetTab.setForkInit({ promptText: compact.prompt, messages: [] });
      await targetTab.startSession({ cwd: snapshot.cwd });
      this.log(`[Compact] opened target tab=${targetTab.id} (input pre-filled, not sent)`);

      sourceTab.postMessage({
        type: 'compactSessionResult',
        success: true,
        promptChars: compact.prompt.length,
        openedNewTab: true,
        copiedToClipboard,
        source: compact.source,
      });

      return { targetTabId: targetTab.id, promptChars: compact.prompt.length, source: compact.source };
    } finally {
      this.handoffLocks.delete(sourceTab.id);
    }
  }

  async handoffClaudeAccount(request: {
    sourceTabId?: string;
    targetProfileId: string;
    keepSourceOpen?: boolean;
  }): Promise<{ targetTabId: string; artifactPath?: string }> {
    const sourceTab = request.sourceTabId ? this.getTabById(request.sourceTabId) : this.getActiveTab();
    if (!sourceTab) {
      throw new Error('No source tab found for Claude account handoff.');
    }
    if (!(sourceTab instanceof SessionTab) || sourceTab.getProvider() !== 'claude') {
      throw new Error('Claude account handoff requires an active Claude Code tab.');
    }

    const enabled = vscode.workspace.getConfiguration('claudeMirror').get<boolean>('handoff.enabled', true);
    if (!enabled) {
      throw new Error('Context handoff is disabled by settings (claudeMirror.handoff.enabled=false).');
    }
    if (sourceTab.isBusyState()) {
      throw new Error('Finish or stop the current turn before switching Claude accounts with context.');
    }
    if (this.handoffLocks.has(sourceTab.id)) {
      throw new Error('A handoff is already in progress for this tab.');
    }

    const targetProfile = this.accountProfileStore.getProfile(request.targetProfileId);
    if (!targetProfile) {
      throw new Error(`Claude account profile not found: ${request.targetProfileId}`);
    }
    const sourceProfileId = sourceTab.getClaudeAccountProfileId() ?? DEFAULT_CLAUDE_ACCOUNT_PROFILE_ID;
    if (sourceProfileId === targetProfile.id) {
      throw new Error('Source and target Claude account profiles are identical.');
    }

    const now = Date.now();
    const lastAt = this.handoffLastByTab.get(sourceTab.id) ?? 0;
    if (now - lastAt < HANDOFF_COOLDOWN_MS) {
      throw new Error('Please wait a moment before switching accounts again.');
    }

    this.handoffLocks.add(sourceTab.id);
    const keepSourceOpen = request.keepSourceOpen ?? true;
    let artifactPath: string | undefined;

    try {
      this.log(
        `[AccountHandoff] start tab=${sourceTab.id} sourceProfile=${sourceProfileId} targetProfile=${targetProfile.id}`,
      );
      const sourceSnapshot = await sourceTab.collectHandoffSnapshot();
      sourceSnapshot.accountProfileId = sourceProfileId;
      sourceSnapshot.accountProfileLabel =
        sourceTab.getClaudeAccountProfile()?.label ?? this.accountProfileStore.getDefaultProfile().label;

      const startedAt = Date.now();
      const result = await this.handoffOrchestrator.run({
        source: sourceSnapshot,
        targetProvider: 'claude',
        targetAccountProfileId: targetProfile.id,
        targetAccountProfileLabel: targetProfile.label,
        createTargetTab: () => {
          const targetTab = this.createClaudeTab();
          this.applyClaudeAccountProfile(targetTab, targetProfile);
          return this.wrapHandoffTargetRuntime(targetTab);
        },
        onProgress: (update) => {
          const durationMs = Date.now() - startedAt;
          this.log(
            `[AccountHandoff] stage=${update.stage} tab=${sourceTab.id} ` +
              `sourceProfile=${sourceProfileId} targetProfile=${targetProfile.id} durationMs=${durationMs}`,
          );
          sourceTab.postMessage({
            type: 'handoffProgress',
            ...update,
          });
        },
      });

      artifactPath = result.artifact?.markdownPath ?? result.artifact?.jsonPath;
      await this.linkHandoffMetadata({
        sourceSessionId: sourceSnapshot.sessionId,
        sourceProvider: 'claude',
        sourceTabId: sourceTab.id,
        sourceClaudeAccountProfileId: sourceProfileId,
        targetSessionId: result.targetSessionId,
        targetProvider: 'claude',
        targetTabId: result.targetTabId,
        targetClaudeAccountProfileId: targetProfile.id,
        artifactPath,
      });

      this.handoffLastByTab.set(sourceTab.id, Date.now());
      this.handoffLastByTab.set(result.targetTabId, Date.now());

      if (!keepSourceOpen) {
        this.closeTab(sourceTab.id);
      }

      return { targetTabId: result.targetTabId, artifactPath };
    } finally {
      this.handoffLocks.delete(sourceTab.id);
    }
  }

  /** Dispose all tabs (used during extension deactivation) */
  async closeAllTabs(): Promise<void> {
    // Set the shutdown guard FIRST so the disposal cascade (panel.onDidDispose
    // → onClosed → handleTabClosed) cannot mutate snapshotEntries or schedule
    // a new write that would race with — and overwrite — the final save below.
    this.isShuttingDown = true;
    if (this.snapshotDebounceTimer) {
      clearTimeout(this.snapshotDebounceTimer);
      this.snapshotDebounceTimer = null;
    }
    if (this.tabsBroadcastTimer) {
      clearTimeout(this.tabsBroadcastTimer);
      this.tabsBroadcastTimer = null;
    }
    if (this.hibernationSweepTimer) {
      clearInterval(this.hibernationSweepTimer);
      this.hibernationSweepTimer = null;
    }

    // Last-chance sessionId refresh from live tabs
    for (const [tabId, tab] of this.tabs.entries()) {
      const entry = this.snapshotEntries.get(tabId);
      if (entry && !entry.sessionId) {
        const sid = tab.sessionId;
        if (sid) {
          entry.sessionId = sid;
          entry.savedAt = new Date().toISOString();
        }
      }
    }

    // Assign visual order before final snapshot
    let order = 0;
    for (const entry of this.snapshotEntries.values()) {
      if (!entry.sessionId && entry.tabKind !== 'search') continue;
      entry.tabOrder = order++;
    }

    // Capture the snapshot BEFORE disposing any tabs so it reflects the
    // currently-open set, not the post-disposal empty state.
    const finalSnapshot = this.buildSnapshot();

    // Restore native tabs if we hid them for vertical layout (this window only)
    if (this.nativeTabsHidden) {
      try {
        const editorConfig = vscode.workspace.getConfiguration('workbench.editor');
        await editorConfig.update('showTabs', this.savedShowTabsWorkspaceValue, vscode.ConfigurationTarget.Workspace);
        this.log('[TabLayout] Restored native tabs on shutdown (workspace scope)');
      } catch { /* best-effort */ }
      this.nativeTabsHidden = false;
      this.savedShowTabsWorkspaceValue = undefined;
    }

    for (const tab of this.tabs.values()) {
      tab.dispose();
    }
    this.tabs.clear();
    this.activeTabId = null;
    this.statusBarItem.hide();

    // Awaited so `deactivate()` can hold the extension host alive until the
    // Memento write actually lands on disk.
    try {
      await this.snapshotStore.set(finalSnapshot);
    } catch (err) {
      this.log(`[OpenTabsSnapshot] Failed to persist on shutdown: ${err}`);
    }
  }

  /** Post a message to the active tab's webview */
  postToActiveTab(msg: ExtensionToWebviewMessage): void {
    this.getActiveTab()?.postMessage(msg);
  }

  /** Total number of open tabs */
  get tabCount(): number {
    return this.tabs.size;
  }

  /** Enumerate active CLI processes across all open tabs.
   *  Returns one entry per tab with a running CLI process (Claude shell wrapper or
   *  Codex exec). Used by the memory dashboard to attribute process-tree memory
   *  back to a specific tab. Tabs with no active CLI process are excluded. */
  enumerateCliProcesses(): Array<{ tabId: string; tabName: string; provider: 'claude' | 'codex'; rootPid: number }> {
    const out: Array<{ tabId: string; tabName: string; provider: 'claude' | 'codex'; rootPid: number }> = [];
    for (const tab of this.tabs.values()) {
      if (tab.isDisposed) continue;
      const pid = (tab as { cliPid?: number }).cliPid;
      if (typeof pid !== 'number' || pid <= 0) continue;
      const provider: 'claude' | 'codex' = tab instanceof CodexSessionTab ? 'codex' : 'claude';
      const tabName = (tab as { displayName?: string }).displayName ?? `Tab ${tab.tabNumber}`;
      out.push({ tabId: tab.id, tabName, provider, rootPid: pid });
    }
    return out;
  }

  // --- Internal helpers ---

  /** Get any existing tab (used to find the column for new tabs) */
  private getAnyTab(): ManagedTab | null {
    const first = this.tabs.values().next();
    return first.done ? null : first.value;
  }

  /** Read the user-selected tab arrangement (`horizontal` | `vertical`). */
  private getTabLayout(): 'horizontal' | 'vertical' {
    return vscode.workspace
      .getConfiguration('claudeMirror.tabs')
      .get<'horizontal' | 'vertical'>('layout', 'horizontal');
  }

  /** Pick the initial editor column for a freshly-created tab. Vertical mode
   *  keeps one editor group and renders the tab list inside the webview. */
  private resolveViewColumnForNewTab(): vscode.ViewColumn {
    const existing = this.getActiveTab() ?? this.getAnyTab();
    return existing?.viewColumn ?? vscode.ViewColumn.Beside;
  }

  private maybeApplyVerticalLayoutAfterCreate(): void {
    if (this.isRestoringSnapshot || this.getTabLayout() !== 'vertical') {
      return;
    }
    void this.applyTabLayout('vertical').catch((err) => {
      this.log(`[TabLayout] post-create vertical layout failed: ${err instanceof Error ? err.message : String(err)}`);
    });
  }

  private delay(ms: number): Promise<void> {
    return new Promise<void>((resolve) => setTimeout(resolve, ms));
  }

  private async joinAllEditorGroups(): Promise<void> {
    try {
      await vscode.commands.executeCommand('workbench.action.joinAllGroups');
    } catch (err) {
      this.log(`[TabLayout] joinAllGroups failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    await this.delay(TabManager.LAYOUT_SETTLE_MS);
  }

  async applyTabLayout(mode: 'horizontal' | 'vertical'): Promise<void> {
    const live = Array.from(this.tabs.values()).filter((t) => !t.isDisposed);
    if (live.length === 0) {
      return;
    }

    // Fast path: everything already sits in one editor group (the common case
    // for every tab created after the first). Joining groups, sweeping empty
    // groups, and re-revealing would be no-ops that still fire a storm of
    // tabGroups events and settle delays — skip straight to the cheap parts.
    if (vscode.window.tabGroups.all.length <= 1) {
      await this.syncNativeTabVisibility(mode);
      this.broadcastTabsState();
      return;
    }

    this.log(`[TabLayout] applyTabLayout invoked: mode=${mode} liveCount=${live.length}`);
    const activeBeforeLayout = this.getActiveTab();

    if (live.length > 0) {
      // Merge all editor groups into one — handles stacked-row leftovers
      // where multiple groups share the same viewColumn.
      try {
        await this.joinAllEditorGroups();
      } catch { /* best-effort */ }
      this.log(`[TabLayout] Collapsed ${live.length} tab(s) into single group for ${mode} mode`);
    }

    await this.closeEmptyEditorGroups();

    await this.syncNativeTabVisibility(mode);

    if (mode === 'vertical') {
      this.log(`[TabLayout] Applied vertical tab rail layout: ${live.length} tab(s) in one editor group`);
    } else {
      this.log(`[TabLayout] Applied horizontal layout: ${live.length} tab(s) in one editor group`);
    }

    if (activeBeforeLayout && !activeBeforeLayout.isDisposed) {
      activeBeforeLayout.reveal(undefined, false);
    }
    this.broadcastTabsState();
  }

  /**
   * Hide VS Code's native editor tabs when vertical rail is active,
   * restore the original value when switching back to horizontal.
   */
  private async syncNativeTabVisibility(mode: 'horizontal' | 'vertical'): Promise<void> {
    const editorConfig = vscode.workspace.getConfiguration('workbench.editor');

    if (mode === 'vertical') {
      if (!this.nativeTabsHidden) {
        // Remember this window's workspace-level value so horizontal mode can
        // put it back exactly. A leftover 'none' (crash while vertical) is
        // ours, not the user's — treat it as unset.
        const prior = editorConfig.inspect<string>('showTabs')?.workspaceValue;
        this.savedShowTabsWorkspaceValue = prior === 'none' ? undefined : prior;
        this.nativeTabsHidden = true;
      }
      // Skip the write when the workspace value is already 'none' — a settings
      // write hits disk and fans a configuration-change event out to every
      // extension, and this method runs on every tab creation in vertical mode.
      if (editorConfig.inspect<string>('showTabs')?.workspaceValue !== 'none') {
        await editorConfig.update('showTabs', 'none', vscode.ConfigurationTarget.Workspace);
        this.log(`[TabLayout] Hid native tabs in this window (workspace was "${this.savedShowTabsWorkspaceValue ?? '(unset)'}")`);
      }
    } else if (this.nativeTabsHidden) {
      await editorConfig.update('showTabs', this.savedShowTabsWorkspaceValue, vscode.ConfigurationTarget.Workspace);
      this.log('[TabLayout] Restored native tabs in this window');
      this.nativeTabsHidden = false;
      this.savedShowTabsWorkspaceValue = undefined;
    }
  }

  /**
   * Vertical mode hides the native tab strip because the in-webview rail
   * replaces it — but a document tab that becomes active covers the webview
   * (and the rail with it). Restore the strip while a document is the active
   * tab so files behave like ordinary tabs and the user can navigate back;
   * handleTabFocused() re-hides the strip once a ClaUi panel is active again.
   */
  private showNativeTabsWhileDocumentActive(): void {
    if (this.getTabLayout() !== 'vertical' || !this.nativeTabsHidden) {
      return;
    }
    const activeTab = vscode.window.tabGroups.activeTabGroup?.activeTab;
    if (!activeTab || !TabManager.docTabUri(activeTab)) {
      return;
    }
    const editorConfig = vscode.workspace.getConfiguration('workbench.editor');
    if (editorConfig.get<string>('showTabs') === 'none') {
      this.log('[TabLayout] Document is the active tab in vertical mode; showing native tabs while it is open');
      void Promise.resolve(
        editorConfig.update('showTabs', this.savedShowTabsWorkspaceValue, vscode.ConfigurationTarget.Workspace)
      ).catch(() => {});
    }
  }

  /** Sweep the editor area for empty editor groups left behind by previous
   *  layout passes or manual split cleanup. */
  private async closeEmptyEditorGroups(): Promise<void> {
    await new Promise<void>((resolve) => setTimeout(resolve, 150));
    const all = vscode.window.tabGroups.all;
    const empties = all.filter((g) => g.tabs.length === 0);
    if (empties.length === 0) {
      return;
    }
    if (empties.length >= all.length) {
      // Closing every group at once would leave VS Code with no editor
      // groups; skip to be safe.
      this.log('[TabLayout] All editor groups are empty; skipping cleanup to preserve at least one');
      return;
    }
    this.log(`[TabLayout] Closing ${empties.length} empty editor group(s)`);
    try {
      await vscode.window.tabGroups.close(empties);
    } catch (err) {
      this.log(`[TabLayout] closeEmptyEditorGroups failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private wrapHandoffTargetRuntime(tab: SessionTab | CodexSessionTab): HandoffTargetRuntime {
    return {
      id: tab.id,
      get sessionId() {
        return tab.sessionId;
      },
      setForkInit: (init) => tab.setForkInit(init),
      startSession: (options) => tab.startSession({ cwd: options?.cwd }),
      stageDeferredHandoffPrompt: (prompt) => tab.setPendingHandoffPrompt(prompt),
    };
  }

  private async linkHandoffMetadata(args: {
    sourceSessionId?: string;
    sourceProvider: HandoffProvider;
    sourceTabId: string;
    sourceClaudeAccountProfileId?: string;
    targetSessionId?: string;
    targetProvider: HandoffProvider;
    targetTabId: string;
    targetClaudeAccountProfileId?: string;
    artifactPath?: string;
  }): Promise<void> {
    const completedAt = new Date().toISOString();

    if (args.sourceSessionId) {
      const existing = this.sessionStore.getSession(args.sourceSessionId);
      if (existing) {
        await this.sessionStore.saveSession({
          ...existing,
          handoffTargetTabId: args.targetTabId,
          handoffTargetProvider: args.targetProvider,
          handoffTargetClaudeAccountProfileId: args.targetClaudeAccountProfileId,
          handoffArtifactPath: args.artifactPath,
          handoffCompletedAt: completedAt,
        });
      }
    }

    if (args.targetSessionId) {
      const existing = this.sessionStore.getSession(args.targetSessionId);
      if (existing) {
        await this.sessionStore.saveSession({
          ...existing,
          handoffSourceTabId: args.sourceTabId,
          handoffSourceProvider: args.sourceProvider,
          handoffSourceClaudeAccountProfileId: args.sourceClaudeAccountProfileId,
          handoffArtifactPath: args.artifactPath,
          handoffCompletedAt: completedAt,
        });
      }
    }
  }

  // --- Internal handlers ---

  private handleTabClosed(tabId: string): void {
    this.tabs.delete(tabId);
    this.whatsNewService?.unregisterTab(tabId);
    this.tabSlotColors.delete(tabId);
    this.attentionTracker.remove(tabId);
    // During shutdown, the final snapshot has already been captured. Skip
    // mutation so disposal-order callbacks do not wipe the saved state.
    if (!this.isShuttingDown) {
      this.snapshotEntries.delete(tabId);
      this.schedulePersistSnapshot();
    }
    this.log(`Tab closed: ${tabId} (remaining: ${this.tabs.size})`);

    if (this.activeTabId === tabId) {
      // Select the most recently created remaining tab, or null
      const remaining = Array.from(this.tabs.keys());
      this.activeTabId = remaining.length > 0 ? remaining[remaining.length - 1] : null;
      this.log(`Active tab now: ${this.activeTabId ?? 'none'}`);
    }

    if (this.tabs.size === 0) {
      this.statusBarItem.hide();
    }
    this.treeChangeEmitter.fire();
    this.broadcastTabsState();
  }

  private handleTabFocused(tabId: string): void {
    this.activeTabId = tabId;
    // The user opened the tab: whatever it finished or asked is now seen.
    this.attentionTracker.markSeen(tabId);
    const entry = this.snapshotEntries.get(tabId);
    if (entry) {
      entry.lastFocusedAt = new Date().toISOString();
      entry.lastActivityAt = entry.lastFocusedAt;
    }
    this.schedulePersistSnapshot();
    this.log(`Tab focused: ${tabId}`);
    this.broadcastTabsState();

    // Re-hide native tabs when a ClaUi panel regains focus in vertical mode
    if (this.getTabLayout() === 'vertical' && this.nativeTabsHidden) {
      const cfg = vscode.workspace.getConfiguration('workbench.editor');
      const current = cfg.get<string>('showTabs');
      this.log(`[TabLayout] ClaUi panel focused, re-hiding native tabs: current=${current}`);
      if (current !== 'none') {
        void Promise.resolve(cfg.update('showTabs', 'none', vscode.ConfigurationTarget.Workspace)).catch(() => {});
      }
    }
  }

  // --- Tab hibernation (light: CLI killed / deep: tab disposed, session kept) ---

  private getHibernationConfig(): HibernationConfig {
    const config = vscode.workspace.getConfiguration('claudeMirror.hibernation');
    return {
      enabled: config.get<boolean>('enabled', true),
      idleHours: Math.max(0.1, config.get<number>('idleHours', 12)),
      deepIdleHours: Math.max(0, config.get<number>('deepIdleHours', 24)),
    };
  }

  /** Epoch ms of the tab's last user-visible activity, from the snapshot entry. */
  private entryActivityMs(entry: OpenTabSnapshotEntry | undefined, nowMs: number): number {
    const raw = entry?.lastActivityAt ?? entry?.lastFocusedAt ?? entry?.savedAt;
    const parsed = raw ? new Date(raw).getTime() : NaN;
    return Number.isFinite(parsed) ? parsed : nowMs;
  }

  /** Record user-visible activity (focus / busy change) for the idle clock. */
  private touchTabActivity(tabId: string): void {
    const entry = this.snapshotEntries.get(tabId);
    if (entry) {
      entry.lastActivityAt = new Date().toISOString();
      this.schedulePersistSnapshot();
    }
  }

  /** One sweep: collect per-tab state, ask the planner, apply the actions. */
  async runHibernationSweep(trigger: 'timer' | 'startup' | 'manual' = 'manual'): Promise<void> {
    if (this.isShuttingDown || this.isRestoringSnapshot) {
      return;
    }
    const config = this.getHibernationConfig();
    if (!config.enabled) {
      return;
    }
    const now = Date.now();
    const candidates: HibernationCandidate[] = [];
    for (const tab of this.tabs.values()) {
      if (tab.isDisposed) continue;
      const entry = this.snapshotEntries.get(tab.id);
      const sessionTab = tab instanceof SessionTab ? tab : null;
      candidates.push({
        tabId: tab.id,
        kind: sessionTab ? 'claude' : tab instanceof CodexSessionTab ? 'codex' : 'other',
        hasSessionId: !!(entry?.sessionId || tab.sessionId),
        processRunning: sessionTab ? sessionTab.isProcessRunning : false,
        isBusy: (tab as { isBusyState?: () => boolean }).isBusyState?.() ?? false,
        isVisible: (tab as { isVisible?: boolean }).isVisible ?? true,
        isSleeping: sessionTab
          ? sessionTab.isHibernatedLight || sessionTab.isPendingLazyResume
          : false,
        isDeepSleeping: sessionTab ? sessionTab.isHibernatedDeep : false,
        hasBackgroundWork: sessionTab ? sessionTab.hasBackgroundActivity() : false,
        isSearchTab: (tab as { getTabKind?: () => string }).getTabKind?.() === 'search',
        lastActivityAtMs: this.entryActivityMs(entry, now),
      });
    }
    const actions = planHibernation(now, config, candidates);
    if (actions.length === 0) {
      return;
    }
    let lightCount = 0;
    let deepCount = 0;
    for (const action of actions) {
      const tab = this.tabs.get(action.tabId);
      if (!tab || tab.isDisposed) continue;
      if (action.action === 'light' && tab instanceof SessionTab) {
        if (tab.hibernate()) lightCount++;
      } else if (action.action === 'deep') {
        if (this.deepHibernateTab(action.tabId)) deepCount++;
      }
    }
    if (lightCount > 0 || deepCount > 0) {
      this.log(`[Hibernation] sweep(${trigger}): light=${lightCount} deep=${deepCount}`);
      this.schedulePersistSnapshot();
      this.treeChangeEmitter.fire();
      this.broadcastTabsState();
    }
  }

  /** Light-hibernate a specific tab (command surface). Returns success. */
  lightHibernateTab(tabId: string): boolean {
    const tab = this.tabs.get(tabId);
    if (!(tab instanceof SessionTab) || tab.isDisposed) {
      return false;
    }
    if (!tab.hibernate()) {
      return false;
    }
    this.treeChangeEmitter.fire();
    this.broadcastTabsState();
    return true;
  }

  /**
   * Deep hibernation: the tab STAYS in the tab bar, but its webview content is
   * replaced by a tiny static placeholder (React app + chat DOM torn down) and
   * the CLI process tree is killed. Focusing the tab (or clicking the
   * placeholder) rebuilds the app and resumes with full history reload.
   * Claude tabs only; search tabs are excluded (they re-spawn fresh).
   */
  deepHibernateTab(tabId: string): boolean {
    const tab = this.tabs.get(tabId);
    if (!(tab instanceof SessionTab) || tab.isDisposed) {
      return false;
    }
    if (tab.isBusyState()) {
      return false;
    }
    if (tab.getTabKind() === 'search') {
      return false;
    }
    if (!tab.hibernateDeep()) {
      return false;
    }
    const entry = this.snapshotEntries.get(tabId);
    if (entry) {
      const now = new Date().toISOString();
      entry.hibernated = true;
      entry.hibernatedAt = now;
      entry.savedAt = now;
    }
    this.log(`[Hibernation] deep-hibernated tab=${tabId} (kept in the tab bar as a sleeping placeholder)`);
    this.schedulePersistSnapshot();
    this.treeChangeEmitter.fire();
    this.broadcastTabsState();
    return true;
  }

  /**
   * Manual sleep (status-bar button, deep palette command, remote tool).
   *
   * A tab that is on screen only goes light now (CLI process tree incl. MCP
   * servers killed) and turns deep as soon as it is hidden. Its webview hosts
   * the vertical tab rail, and native tabs are hidden in vertical layout, so
   * unloading it in front of the user would leave no way to reach other tabs.
   * Same rule as the sweep, which never touches a visible panel.
   *
   * A hidden tab goes deep at once; where deep is not allowed (search tabs) it
   * falls back to light. Returns the level reached now, or null when the tab
   * cannot sleep (busy, no running session, background work, Remote Control,
   * not Claude).
   */
  sleepTabNow(tabId: string): 'deep' | 'light' | null {
    const tab = this.tabs.get(tabId);
    if (tab instanceof SessionTab && tab.isVisible) {
      if (!tab.isHibernatedLight && !this.lightHibernateTab(tabId)) {
        return null;
      }
      tab.deepenSleepWhenHidden();
      return 'light';
    }
    if (this.deepHibernateTab(tabId)) {
      return 'deep';
    }
    if (this.lightHibernateTab(tabId)) {
      this.log(`[Hibernation] sleep button: deep not allowed, light-hibernated tab=${tabId}`);
      return 'light';
    }
    return null;
  }

  /** The user left a tab they had put to sleep: finish by unloading its webview. */
  private handleSleepingTabHidden(tabId: string): void {
    if (this.isShuttingDown) {
      return;
    }
    this.deepHibernateTab(tabId);
  }

  /**
   * Re-apply persisted per-tab config (Claude account profile, Happy CLI path,
   * bridge command + picker selection, worktree) to a freshly created tab.
   * Shared by the workspace-restore loop and deep-hibernation wake.
   */
  private applyEntryConfigToTab(
    tab: SessionTab | CodexSessionTab,
    entry: OpenTabSnapshotEntry,
  ): void {
    if (entry.provider === 'claude' && tab instanceof SessionTab) {
      const requestedProfileId =
        entry.claudeAccountProfileId ?? DEFAULT_CLAUDE_ACCOUNT_PROFILE_ID;
      const profile = this.accountProfileStore.getProfile(requestedProfileId);
      if (profile) {
        this.applyClaudeAccountProfile(tab, profile);
      } else {
        this.applyClaudeAccountProfile(tab, this.accountProfileStore.getDefaultProfile());
        this.log(
          `[OpenTabsSnapshot] Claude account profile missing during restore: ${requestedProfileId}; using Default`,
        );
        void vscode.window.showWarningMessage(
          `Claude account profile "${requestedProfileId}" no longer exists. Restored that tab with Default instead.`,
        );
      }
    }

    // For remote (Happy) tabs, prefer the live setting over the snapshot value
    // in case the user has since moved the CLI. A bridge cliPathOverride must
    // NOT take this branch, even if a legacy snapshot mislabeled it
    // provider:'remote' — otherwise the bridge command is replaced with `happy`.
    if (
      entry.provider === 'remote' &&
      tab instanceof SessionTab &&
      !isBridgeCliCommand(entry.cliPathOverride)
    ) {
      const livePath = vscode.workspace
        .getConfiguration('claudeMirror')
        .get<string>('happy.cliPath', '');
      const chosenPath = livePath || entry.cliPathOverride || 'happy';
      tab.setCliPathOverride(chosenPath);
    }

    // Bridge tabs: recompute the bridge command from the CURRENT extension
    // install (the stored absolute path breaks on every extension update).
    // Keyed on the bridge cliPathOverride marker, NOT on provider, so legacy
    // snapshots saved as 'remote' are recovered as a bridge rather than Happy.
    if (tab instanceof SessionTab && isBridgeCliCommand(entry.cliPathOverride)) {
      const bridge = BridgeProviderService.get();
      if (bridge) {
        tab.setCliPathOverride(bridge.cliCommand());
      }
      // Restore the picker selection + in-memory backend key so the first
      // cross-backend switch after reload is detected correctly.
      tab.restoreBridgeSelection(entry.selectedModel);
    } else if (entry.provider === 'claude' && tab instanceof SessionTab) {
      // Regular Claude tabs: restore the tab's own model pick so it resumes on
      // (and its picker shows) that model, not the global default, which follows
      // the last pick in any tab or window. Must run before resume/lazy-wake.
      tab.restoreSelectedModel(entry.selectedModel);
    }

    // Re-apply the worktree so the session spawns in the same tree (must run
    // before resume/lazy-wake so getEffectiveCwd sees it).
    if (entry.worktreePath) {
      (tab as { setWorktreePath?: (p: string | null) => void }).setWorktreePath?.(
        entry.worktreePath,
      );
    }
  }

  // --- Open-tabs snapshot (restore-on-startup feature) ---

  private seedSnapshotEntry(tab: ManagedTab): void {
    if (this.isRestoringSnapshot) {
      // Don't overwrite the snapshot while we're replaying it.
      return;
    }
    const entry: OpenTabSnapshotEntry = {
      tabNumber: tab.tabNumber,
      provider: tab.getProvider() as ProviderId,
      sessionId: tab.sessionId ?? '',
      workspacePath: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath,
      worktreePath:
        (tab as { getWorktreePath?: () => string | null }).getWorktreePath?.() ?? undefined,
      claudeAccountProfileId:
        tab instanceof SessionTab ? tab.getClaudeAccountProfileId() ?? undefined : undefined,
      savedAt: new Date().toISOString(),
      lastActivityAt: new Date().toISOString(),
    };
    this.snapshotEntries.set(tab.id, entry);
    this.schedulePersistSnapshot();
  }

  private handleSessionIdAssigned(tabId: string, sessionId: string): void {
    const entry = this.snapshotEntries.get(tabId);
    if (!entry) {
      return;
    }
    entry.sessionId = sessionId;
    entry.savedAt = new Date().toISOString();
    const preservedKey = `preserved-${sessionId}`;
    this.snapshotEntries.delete(preservedKey);
    this.schedulePersistSnapshot();
  }

  /** Handle a runtime provider/cliPathOverride change on a tab — currently
   *  fired only when SessionTab auto-falls back from Happy to Claude because
   *  the Happy CLI is missing. Updates the persisted snapshot so the tab
   *  doesn't re-spawn as remote on the next workspace load. */
  private handleProviderChanged(
    tabId: string,
    provider: ProviderId,
    cliPathOverride: string | null
  ): void {
    const entry = this.snapshotEntries.get(tabId);
    if (!entry) {
      return;
    }
    entry.provider = provider;
    entry.cliPathOverride = cliPathOverride ?? undefined;
    if (provider !== 'claude') {
      entry.claudeAccountProfileId = undefined;
    }
    entry.savedAt = new Date().toISOString();
    this.schedulePersistSnapshot();
    this.applyEffectiveTabIcon(tabId);
    this.treeChangeEmitter.fire();
    this.broadcastTabsState();
  }

  private handleNameChanged(tabId: string, name: string): void {
    const entry = this.snapshotEntries.get(tabId);
    if (!entry) {
      return;
    }
    // Skip default placeholder names assigned during construction so the
    // snapshot only carries user-meaningful or auto-generated session names.
    if (!this.isDefaultTabName(name, entry.tabNumber)) {
      entry.customName = name;
      entry.savedAt = new Date().toISOString();
      this.schedulePersistSnapshot();
      this.broadcastTabsState();
    }
  }

  private isDefaultTabName(name: string, tabNumber: number): boolean {
    return (
      name === `ClaUi ${tabNumber}` ||
      name === `Codex ${tabNumber}` ||
      name === `Session ${tabNumber}`
    );
  }

  private schedulePersistSnapshot(): void {
    if (this.isRestoringSnapshot || this.isShuttingDown) {
      return;
    }
    if (this.snapshotDebounceTimer) {
      clearTimeout(this.snapshotDebounceTimer);
    }
    this.snapshotDebounceTimer = setTimeout(() => {
      this.snapshotDebounceTimer = null;
      void this.persistSnapshotNow();
    }, TabManager.SNAPSHOT_DEBOUNCE_MS);
  }

  private buildSnapshot(): OpenTabsSnapshot {
    // Refresh the picker selection from live tabs on EVERY persist (incremental
    // debounce + shutdown), so a bridge tab's `bridge:*` model — and thus its
    // restored backend/bridgeBackend — is never lost. The other mutation paths
    // (seedSnapshotEntry, handleProviderChanged) don't carry selectedModel.
    for (const [tabId, entry] of this.snapshotEntries) {
      const tab = this.tabs.get(tabId);
      if (tab instanceof SessionTab) {
        // The live tab is the source of truth, including Default (''): skipping
        // '' would keep an older explicit pick in the entry and restore it after
        // a reload even though the user had switched the tab to Default.
        entry.selectedModel = tab.getSelectedModel();
        // Keep the deep-hibernation flag truthful for live tabs so a reload
        // restores them as sleeping placeholders (preserved-* entries have no
        // live tab and are never touched here).
        if (tab.isHibernatedDeep) {
          entry.hibernated = true;
          entry.hibernatedAt = entry.hibernatedAt ?? new Date().toISOString();
        } else if (entry.hibernated) {
          entry.hibernated = undefined;
          entry.hibernatedAt = undefined;
        }
      }
    }
    const activeEntry = this.activeTabId ? this.snapshotEntries.get(this.activeTabId) : undefined;
    const activeSessionId = activeEntry?.sessionId || undefined;
    return {
      version: 1,
      // Smart Search tabs are persisted even without a sessionId so they can
      // be re-spawned fresh on restore. Chat tabs still require a sessionId.
      entries: Array.from(this.snapshotEntries.values()).filter(
        (e) => !!e.sessionId || e.tabKind === 'search'
      ),
      activeSessionId,
    };
  }

  private async persistSnapshotNow(): Promise<void> {
    try {
      await this.snapshotStore.set(this.buildSnapshot());
    } catch (err) {
      this.log(`[OpenTabsSnapshot] Failed to persist: ${err}`);
    }
  }

  /**
   * Restore tabs from the last-saved snapshot in this workspace.
   * Returns the number of successfully restored tabs.
   *
   * Designed to be called during activate() after cleanupOrphanedProcesses.
   *
   * Behavior:
   *  - Crash-loop breaker: if the previous activation set the
   *    `restoreInProgress` flag and never cleared it, the prior restore
   *    crashed. Auto-restore is skipped and the user is prompted with a
   *    [Restore now] button. Pass `{ force: true }` to bypass the check
   *    (used by the recovery prompt).
   *  - Lazy resume: only the originally-active tab eagerly spawns its CLI.
   *    All other restored tabs create their webview panel and are armed for
   *    lazy-resume; their CLI process is spawned the first time the user
   *    focuses the tab. This keeps memory and CPU low when many tabs are
   *    restored but only a few are actively used.
   */
  async restoreFromSnapshot(options?: { force?: boolean }): Promise<number> {
    const snapshot = this.snapshotStore.get();
    if (snapshot.entries.length === 0) {
      this.log('[OpenTabsSnapshot] No entries to restore');
      return 0;
    }

    const currentWorkspace = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;

    // Filter: workspace match. Search tabs are kept even without a sessionId
    // (they re-spawn fresh on restore). Chat tabs require a sessionId and are
    // de-duped by it.
    const seen = new Set<string>();
    let entries = snapshot.entries
      .filter((e) => e.tabKind === 'search' ? true : !!e.sessionId)
      .filter((e) => !currentWorkspace || !e.workspacePath || e.workspacePath === currentWorkspace)
      .filter((e) => {
        if (e.tabKind === 'search') { return true; }
        if (seen.has(e.sessionId)) { return false; }
        seen.add(e.sessionId);
        return true;
      });

    const maxRestore = vscode.workspace
      .getConfiguration('claudeMirror')
      .get<number>('restoreSessionsMaxTabs', TabManager.MAX_RESTORE);

    let truncated = false;
    if (entries.length > maxRestore) {
      truncated = true;
      entries.sort((a, b) => {
        const tA = a.lastFocusedAt ? new Date(a.lastFocusedAt).getTime() : 0;
        const tB = b.lastFocusedAt ? new Date(b.lastFocusedAt).getTime() : 0;
        return tB - tA;
      });
      const activeIdx = entries.findIndex(e => e.sessionId === snapshot.activeSessionId);
      if (activeIdx > maxRestore - 1) {
        [entries[maxRestore - 1], entries[activeIdx]] = [entries[activeIdx], entries[maxRestore - 1]];
      }
      entries = entries.slice(0, maxRestore);
    }
    entries.sort((a, b) => (a.tabOrder ?? a.tabNumber) - (b.tabOrder ?? b.tabNumber));

    if (entries.length === 0) {
      this.log('[OpenTabsSnapshot] All snapshot entries filtered out');
      return 0;
    }

    // Crash-loop breaker. If the previous activation set the in-progress
    // flag and never cleared it, the previous restore crashed. Skip the
    // automatic restore on this launch and let the user trigger it manually
    // from the prompt. The flag is always cleared before returning so the
    // next launch is allowed to auto-restore again.
    if (!options?.force && this.snapshotStore.isRestoreInProgress()) {
      await this.snapshotStore.setRestoreInProgress(false);
      this.log(
        `[OpenTabsSnapshot] Previous restore did not finish cleanly (${entries.length} pending); skipping auto-restore to break crash loop`,
      );
      void vscode.window
        .showWarningMessage(
          `ClaUi did not finish restoring ${entries.length} session${entries.length === 1 ? '' : 's'} last time, possibly due to a crash. Auto-restore was skipped to avoid a loop.`,
          'Restore now',
          'Skip',
        )
        .then((choice) => {
          if (choice === 'Restore now') {
            void this.restoreFromSnapshot({ force: true });
          }
        });
      return 0;
    }

    this.log(
      `[OpenTabsSnapshot] Restoring ${entries.length} session(s) (lazy mode; only active tab spawns CLI immediately)...`,
    );
    await this.snapshotStore.setRestoreInProgress(true);
    this.isRestoringSnapshot = true;
    let restored = 0;
    let failed = 0;
    const lazyTabs: (SessionTab | CodexSessionTab)[] = [];
    // Pin every restored tab into the same editor column while panels are
    // being recreated. If vertical mode is active, a post-restore pass
    // collapses stale editor rows and refreshes the in-webview tab rail.
    const isVerticalRestore = this.getTabLayout() === 'vertical';
    let restoreColumn: vscode.ViewColumn | undefined = undefined;

    try {
      await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: `Restoring ${entries.length} ClaUi session${entries.length === 1 ? '' : 's'}...`,
          cancellable: false,
        },
        async (progress) => {
          const increment = 100 / entries.length;
          for (const entry of entries) {
            const label = entry.customName || `${entry.provider} session ${entry.tabNumber}`;
            progress.report({ increment, message: label });
            try {
              const tab = this.createTabForProvider(entry.provider, restoreColumn);
              if (restoreColumn === undefined) {
                // VS Code may not have resolved panel.viewColumn synchronously;
                // fall back to ViewColumn.Two so subsequent tabs still cluster.
                restoreColumn = tab.viewColumn ?? vscode.ViewColumn.Two;
                this.log(`[OpenTabsSnapshot] Pinning subsequent restored tabs to column ${restoreColumn}`);
              }

              // Account profile, Happy CLI path, bridge command + selection,
              // worktree — shared with deep-hibernation wake.
              this.applyEntryConfigToTab(tab, entry);

              const isActive =
                !!snapshot.activeSessionId && entry.sessionId === snapshot.activeSessionId;

              if (entry.tabKind === 'search') {
                // Smart Search tabs re-spawn fresh — no resume, no replay.
                const homeDir = os.homedir();
                const allowBash = vscode.workspace
                  .getConfiguration('claudeMirror')
                  .get<boolean>('smartSearch.allowBash', true);
                const claudeAllowedTools = allowBash
                  ? ['Read', 'Glob', 'Grep', 'Bash']
                  : ['Read', 'Glob', 'Grep'];
                const claudePrompt = buildSmartSearchPrompt({ bashAvailable: allowBash });
                const codexPrompt = buildSmartSearchPrompt({ bashAvailable: true });
                const searchModel = entry.searchModel || '';
                if (tab instanceof SessionTab) {
                  tab.configureSearchMode({
                    appendSystemPrompt: claudePrompt,
                    allowedTools: claudeAllowedTools,
                    cwdOverride: homeDir,
                  });
                  await tab.startSession({ cwd: homeDir, model: searchModel });
                } else {
                  (tab as CodexSessionTab).configureSearchMode({
                    appendSystemPrompt: codexPrompt,
                    cwdOverride: homeDir,
                    model: searchModel,
                  });
                  await tab.startSession({ cwd: homeDir });
                }
                this.tabSlotColors.set(tab.id, SMART_SEARCH_COLOR);
                this.applyEffectiveTabIcon(tab.id);
              } else if (entry.hibernated && !isActive && tab instanceof SessionTab) {
                // Deep-hibernated: keep the tab in the bar as a sleeping
                // placeholder (no CLI, no React app). Focus-wake is armed
                // together with the lazy tabs after the restore loop settles.
                tab.prepareForLazyResume(entry.sessionId, entry.customName);
                tab.hibernateDeep({ armWake: false });
                lazyTabs.push(tab);
              } else if (isActive) {
                // Eager start so the user lands on a live, ready session. Also
                // when it was asleep: the placeholder page has no tab rail.
                await tab.startSession({ resume: entry.sessionId });
              } else {
                // Lazy: panel + UI ready, but the CLI process is deferred
                // until the user actually focuses this tab.
                tab.prepareForLazyResume(entry.sessionId, entry.customName);
                lazyTabs.push(tab);
              }
              restored++;
            } catch (err) {
              failed++;
              this.log(
                `[OpenTabsSnapshot] Failed to restore session ${entry.sessionId.slice(0, 8)}: ${err instanceof Error ? err.message : String(err)}`
              );
            }
          }
        }
      );
    } finally {
      this.isRestoringSnapshot = false;
      await this.snapshotStore.setRestoreInProgress(false);
    }

    if (isVerticalRestore) {
      await this.applyTabLayout('vertical');
    }

    // Focus the originally-active session if it was restored.
    if (snapshot.activeSessionId) {
      for (const tab of this.tabs.values()) {
        if (tab.sessionId === snapshot.activeSessionId && !tab.isDisposed) {
          tab.reveal();
          break;
        }
      }
    }

    // Arm wake-on-focus AFTER all panels are created and the originally-
    // active tab has been revealed. The view-state-active events that fire
    // during panel creation and during reveal() would otherwise prematurely
    // wake every lazy tab. Use a microtask to also let any synchronous
    // view-state changes flush before we accept user-driven focus events.
    setTimeout(() => {
      for (const tab of lazyTabs) {
        if (!tab.isDisposed) {
          tab.armLazyWake();
        }
      }
    }, 0);

    // Repopulate snapshotEntries with the newly-restored tabs so subsequent
    // edits (close, focus, name change) flow through the normal persistence
    // path. Each restored tab already emits onSessionIdAssigned, but
    // seedSnapshotEntry was skipped while isRestoringSnapshot was true.
    // Look up groupId/orderInGroup from the original snapshot so folder
    // assignments survive restore.
    this.snapshotEntries.clear();
    const originalBySessionId = new Map<string, OpenTabSnapshotEntry>();
    const originalSearchByTabNumber = new Map<number, OpenTabSnapshotEntry>();
    for (const e of snapshot.entries) {
      if (e.sessionId) {
        originalBySessionId.set(e.sessionId, e);
      }
      if (e.tabKind === 'search') {
        originalSearchByTabNumber.set(e.tabNumber, e);
      }
    }
    for (const tab of this.tabs.values()) {
      const sid = tab.sessionId ?? '';
      const tabKind = (tab as { getTabKind?: () => string }).getTabKind?.() === 'search' ? 'search' : undefined;
      const originalChat = sid ? originalBySessionId.get(sid) : undefined;
      const originalSearch = tabKind === 'search'
        ? originalSearchByTabNumber.get(tab.tabNumber)
        : undefined;
      const original = originalChat ?? originalSearch;
      this.snapshotEntries.set(tab.id, {
        tabNumber: tab.tabNumber,
        provider: tab.getProvider() as ProviderId,
        sessionId: sid,
        cliPathOverride:
          tab instanceof SessionTab ? (tab.getCliPathOverride() ?? undefined) : undefined,
        workspacePath: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath,
        worktreePath:
          (tab as { getWorktreePath?: () => string | null }).getWorktreePath?.() ??
          original?.worktreePath,
        claudeAccountProfileId:
          tab instanceof SessionTab
            ? tab.getClaudeAccountProfileId() ?? original?.claudeAccountProfileId
            : undefined,
        savedAt: new Date().toISOString(),
        customName: original?.customName,
        groupId: original?.groupId,
        orderInGroup: original?.orderInGroup,
        tabKind,
        searchModel: tabKind === 'search' ? originalSearch?.searchModel : undefined,
        // Persist the picker selection so a bridge tab restores its backend/model
        // (bridge:* values are deliberately never written to config).
        selectedModel:
          tab instanceof SessionTab
            ? tab.getSelectedModel() || original?.selectedModel
            : undefined,
        lastFocusedAt: original?.lastFocusedAt,
        lastActivityAt:
          original?.lastActivityAt ?? original?.lastFocusedAt ?? new Date().toISOString(),
        tabOrder: original?.tabOrder,
      });
      this.applyEffectiveTabIcon(tab.id);
    }

    // Carry forward UNRESTORED entries from the original snapshot so they
    // survive partial restores and can be reopened later.
    const restoredSessionIds = new Set<string>();
    for (const tab of this.tabs.values()) {
      if (tab.sessionId) restoredSessionIds.add(tab.sessionId);
    }
    let preservedCount = 0;
    const MAX_PRESERVED = 50;
    for (const originalEntry of snapshot.entries) {
      if (originalEntry.tabKind === 'search') continue;
      if (!originalEntry.sessionId) continue;
      if (restoredSessionIds.has(originalEntry.sessionId)) continue;
      if (preservedCount >= MAX_PRESERVED) break;
      const preservedKey = `preserved-${originalEntry.sessionId}`;
      this.snapshotEntries.set(preservedKey, originalEntry);
      preservedCount++;
    }

    this.normalizeAllOrders();
    void this.persistSnapshotNow();
    this.treeChangeEmitter.fire();
    this.broadcastTabsState();

    if (truncated) {
      void vscode.window.showInformationMessage(
        `ClaUi restored the ${maxRestore} most recent sessions. Older sessions are sleeping in the Sessions view - click one to wake it.`
      );
    }
    if (failed > 0) {
      void vscode.window.showWarningMessage(
        `ClaUi restored ${restored} of ${restored + failed} sessions. ${failed} could not be resumed.`
      );
    }

    this.log(`[OpenTabsSnapshot] Restored ${restored}/${entries.length} sessions (${failed} failed)`);
    return restored;
  }
}
