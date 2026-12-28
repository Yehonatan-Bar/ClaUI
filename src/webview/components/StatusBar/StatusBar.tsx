import React, { useEffect, useState } from 'react';
import { useAppStore } from '../../state/store';
import { TextSettingsBar } from '../TextSettingsBar/TextSettingsBar';
import { VitalsInfoPanel } from '../Vitals/VitalsInfoPanel';
import { BabelFishPanel } from '../BabelFish/BabelFishPanel';
import { postToExtension } from '../../hooks/useClaudeStream';
import { t as tAch } from '../Achievements/achievementI18n';
import { getModelMaxContext, getContextColor } from '../../utils/modelContextLimits';
import { useStatusBarCollapse } from '../../hooks/useStatusBarCollapse';
import { StatusBarGroupButton } from './StatusBarGroupButton';
import { AIChip } from './AIChip';
import { ClaudeRemoteButton } from './ClaudeRemoteButton';
import { ParticleAcceleratorStatusBadge } from '../ParticleAccelerator/ParticleAcceleratorStatusBadge';
import { SecretProtectionStatusBadge } from '../SecretProtectionStatusBadge';
import { SuperParticleAcceleratorStatusBadge } from '../SuperParticleAccelerator/SuperParticleAcceleratorStatusBadge';
import { useOutsideClick } from '../../hooks/useOutsideClick';

/**
 * Shown only when the Codex CLI model cache is unavailable. The cache is the
 * source of truth for which models the account may actually use.
 */
const CODEX_SMART_SEARCH_FALLBACK = [
  { label: 'GPT-6 Astra', value: 'gpt-6-astra' },
  { label: 'GPT-6 Sol', value: 'gpt-6-sol' },
  { label: 'GPT-6 Luna', value: 'gpt-6-luna' },
  { label: 'GPT-5.6 Sol', value: 'gpt-5.6-sol' },
  { label: 'GPT-5.6 Terra', value: 'gpt-5.6-terra' },
  { label: 'GPT-5.6 Luna', value: 'gpt-5.6-luna' },
  { label: 'GPT-5.5', value: 'gpt-5.5' },
  { label: 'GPT-5.3-Codex-Spark', value: 'gpt-5.3-codex-spark' },
];

/**
 * Smart Search runs on the fast, low-cost Luna tier. GPT-6 Luna is listed next to
 * GPT-5.6 Luna (never instead of it), so a Codex CLI older than 0.156.1, whose
 * cache has no GPT-6 Luna yet, still keeps a working Smart Search option.
 */
const CODEX_SMART_SEARCH_MODELS = new Set(['gpt-6-luna', 'gpt-5.6-luna']);

function formatDuration(durationMs: number): string {
  const totalSec = Math.max(0, Math.floor(durationMs / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return [h, m, s].map((n) => n.toString().padStart(2, '0')).join(':');
}

function usageBarColor(pct: number): string {
  if (pct > 75) return '#f85149';
  if (pct > 50) return '#d29922';
  return '#3fb950';
}

export const StatusBar: React.FC<{
  cost: { costUsd: number; totalCostUsd: number; inputTokens: number; outputTokens: number };
}> = ({ cost }) => {
  const [tickMs, setTickMs] = React.useState(() => Date.now());
  const [vitalsInfoOpen, setVitalsInfoOpen] = React.useState(false);
  const vitalsInfoRef = React.useRef<HTMLDivElement>(null);
  const [babelFishOpen, setBabelFishOpen] = React.useState(false);
  const babelFishRef = React.useRef<HTMLDivElement>(null);
  const [usagePopoverOpen, setUsagePopoverOpen] = React.useState(false);
  const [usageLoading, setUsageLoading] = React.useState(false);
  const usageRef = React.useRef<HTMLDivElement>(null);
  const [goalOpen, setGoalOpen] = React.useState(false);
  const [goalInputText, setGoalInputText] = React.useState('');
  const goalRef = React.useRef<HTMLDivElement>(null);
  const [roundsEditing, setRoundsEditing] = React.useState(false);
  const [roundsInput, setRoundsInput] = React.useState('');
  const skipRoundsBlurCommit = React.useRef(false);
  const {
    gitPushSettings,
    gitPushRunning,
    setGitPushRunning,
    setGitPushConfigPanelOpen,
    customSnippetText,
    setCustomSnippetConfigPanelOpen,
    achievementsEnabled,
    achievementProfile,
    achievementLanguage,
    setAchievementPanelOpen,
    vitalsEnabled,
    setVitalsEnabled,
    tabLayout,
    setTabLayout,
    toggleDashboard,
    sessionActivityStarted,
    sessionActivityElapsedMs,
    sessionActivityRunningSinceMs,
    skillGenEnabled,
    skillGenPendingDocs,
    skillGenThreshold,
    skillGenRunStatus,
    skillGenOnboardingSeen,
    setSkillGenPanelOpen,
    setSkillGenShowInfo,
    isConnected,
    isBusy,
    provider,
    providerCapabilities,
    setCodexConsultPanelOpen,
    setCouncilSettingsOpen,
    setReviewLoopPanelOpen,
    resetReviewLoop,
    reviewLoopAutoStart,
    setReviewLoopAutoStart,
    autoContinueOnLimit,
    setAutoContinueOnLimit,
    reviewLoopMaxRoundsSetting,
    setReviewLoopMaxRoundsSetting,
    reviewLoopSessionEnabled,
    setReviewLoopSessionEnabled,
    reviewLoopRunning,
    setPromptHistoryPanelOpen,
    usageStats,
    usageFetchedAt,
    usageError,
    babelFishEnabled,
    teamActive,
    contextWidgetVisible,
    setContextWidgetVisible,
    model,
    sessionWorktree,
    handoffStage,
    handoffTargetProvider,
    handoffError,
    handoffArtifactPath,
    handoffManualPrompt,
    mcpInventory,
    mcpPendingRestartCount,
    mcpLastError,
    setMcpPanelOpen,
    setMcpSelectedTab,
    goalActive,
    goalObjective,
    setGoalActive,
    setHelpPanelOpen,
    codexModelOptions,
    mpSession,
    hibernationActive,
  } = useAppStore();

  // Time of the last Sleep click: the same button wakes the tab, so the second
  // half of a double-click must not undo the sleep.
  const lastSleepClickAt = React.useRef(0);

  const codexSearchModels = (codexModelOptions.length > 0
    ? codexModelOptions
    : CODEX_SMART_SEARCH_FALLBACK
  ).filter((opt) => CODEX_SMART_SEARCH_MODELS.has(opt.value));

  const { barRef, layoutMode, hideClockFromBar, hideMcpFromBar, hideUsageFromBar } = useStatusBarCollapse();
  const logUiDebug = React.useCallback((event: string, payload?: Record<string, unknown>) => {
    postToExtension({
      type: 'uiDebugLog',
      source: 'StatusBar',
      event,
      payload,
      ts: Date.now(),
    });
  }, []);

  // Dropdown states for the new grouped layout
  const [aiChipOpen, setAiChipOpen] = useState(false);
  const [sessionOpen, setSessionOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [viewOpen, setViewOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    const id = setInterval(() => setTickMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // Centralized outside-click handlers
  useOutsideClick('statusbar-vitals', vitalsInfoRef, vitalsInfoOpen, () => setVitalsInfoOpen(false));
  useOutsideClick('statusbar-babelfish', babelFishRef, babelFishOpen, () => setBabelFishOpen(false));
  useOutsideClick('statusbar-usage', usageRef, usagePopoverOpen, () => setUsagePopoverOpen(false));
  useOutsideClick('statusbar-goal', goalRef, goalOpen, () => setGoalOpen(false));

  // Close all group dropdowns when layout mode changes
  useEffect(() => {
    setAiChipOpen(false);
    setSessionOpen(false);
    setToolsOpen(false);
    setViewOpen(false);
    setMoreOpen(false);
    setMenuOpen(false);
  }, [layoutMode]);

  const activityMs = sessionActivityElapsedMs + (
    sessionActivityRunningSinceMs ? Math.max(0, tickMs - sessionActivityRunningSinceMs) : 0
  );

  // --- Shared handlers ---

  const closeAllGroups = () => {
    setAiChipOpen(false);
    setSessionOpen(false);
    setToolsOpen(false);
    setViewOpen(false);
    setMoreOpen(false);
    setMenuOpen(false);
    setVitalsInfoOpen(false);
  };

  const handleAiChipToggle = () => {
    const next = !aiChipOpen;
    closeAllGroups();
    setAiChipOpen(next);
  };

  const handleSessionToggle = () => {
    const next = !sessionOpen;
    closeAllGroups();
    setSessionOpen(next);
  };

  const handleToolsToggle = () => {
    const next = !toolsOpen;
    closeAllGroups();
    setToolsOpen(next);
  };

  const handleViewToggle = () => {
    const next = !viewOpen;
    closeAllGroups();
    setViewOpen(next);
  };

  const handleMoreToggle = () => {
    const next = !moreOpen;
    closeAllGroups();
    setMoreOpen(next);
  };

  const handleMenuToggle = () => {
    const next = !menuOpen;
    closeAllGroups();
    setMenuOpen(next);
  };

  // --- Review-loop max-rounds inline editor (chip next to the rocket) ---

  const clampRounds = (n: number) => Math.max(1, Math.min(20, Math.round(n)));

  const startRoundsEdit = () => {
    setRoundsInput(String(reviewLoopMaxRoundsSetting));
    setRoundsEditing(true);
  };

  const cancelRoundsEdit = () => {
    // Esc unmounts the input, which fires blur; skip the blur-commit for that.
    skipRoundsBlurCommit.current = true;
    setRoundsEditing(false);
  };

  const commitRoundsEdit = () => {
    const parsed = Number(roundsInput);
    const value =
      roundsInput.trim() !== '' && Number.isFinite(parsed)
        ? clampRounds(parsed)
        : reviewLoopMaxRoundsSetting;
    setRoundsEditing(false);
    if (value !== reviewLoopMaxRoundsSetting) {
      setReviewLoopMaxRoundsSetting(value);
      postToExtension({ type: 'setReviewLoopMaxRounds', value });
    }
  };

  const handleHistory = (clickDetail?: number) => {
    logUiDebug('historyClick', {
      clickDetail: clickDetail ?? null,
      layoutMode,
      sessionOpen,
      toolsOpen,
      viewOpen,
      moreOpen,
      menuOpen,
    });
    closeAllGroups();
    postToExtension({ type: 'showHistory' });
  };

  const handlePromptHistory = (clickDetail?: number) => {
    logUiDebug('promptHistoryClick', {
      clickDetail: clickDetail ?? null,
      isConnected,
      layoutMode,
    });
    closeAllGroups();
    setPromptHistoryPanelOpen(true);
  };

  const handleOpenPlans = (clickDetail?: number) => {
    logUiDebug('openPlansClick', {
      clickDetail: clickDetail ?? null,
      layoutMode,
      sessionOpen,
      toolsOpen,
      viewOpen,
      moreOpen,
      menuOpen,
    });
    closeAllGroups();
    postToExtension({ type: 'openPlanDocs' });
  };

  const handleFeedbackAction = (action: 'bug' | 'feature' | 'email' | 'fullBugReport') => {
    // Close the dropdown first: 'fullBugReport' opens an in-webview modal whose
    // panel stops click propagation, so the outside-click handler can never
    // close the menu afterwards and it would stay on top of the modal.
    closeAllGroups();
    postToExtension({ type: 'feedbackAction', action });
  };

  const handleSetGoal = React.useCallback(() => {
    const trimmed = goalInputText.trim();
    if (!trimmed || !isConnected) return;
    postToExtension({ type: 'sendMessage', text: `/goal ${trimmed}` });
    setGoalActive(true, trimmed);
    postToExtension({ type: 'setGoalState', active: true, objective: trimmed } as any);
    setGoalInputText('');
    setGoalOpen(false);
    closeAllGroups();
  }, [goalInputText, isConnected, setGoalActive, closeAllGroups]);

  const handleClearGoal = React.useCallback(() => {
    if (!isConnected) return;
    postToExtension({ type: 'sendMessage', text: '/goal clear' });
    setGoalActive(false, '');
    postToExtension({ type: 'setGoalState', active: false, objective: '' } as any);
    setGoalOpen(false);
    closeAllGroups();
  }, [isConnected, setGoalActive, closeAllGroups]);

  const handleCheckGoalStatus = React.useCallback(() => {
    if (!isConnected) return;
    postToExtension({ type: 'sendMessage', text: '/goal' });
    setGoalOpen(false);
    closeAllGroups();
  }, [isConnected, closeAllGroups]);

  const handleGitPush = () => {
    if (!gitPushSettings?.enabled) {
      setGitPushConfigPanelOpen(true);
      return;
    }
    setGitPushRunning(true);
    postToExtension({ type: 'gitPush' });
  };

  const handleToggleGitConfig = () => {
    setGitPushConfigPanelOpen(!useAppStore.getState().gitPushConfigPanelOpen);
  };

  const handleInsertSnippet = () => {
    if (!customSnippetText) {
      setCustomSnippetConfigPanelOpen(true);
      return;
    }
    window.dispatchEvent(new CustomEvent('claui-insert-snippet', { detail: customSnippetText }));
  };

  const handleToggleSnippetConfig = () => {
    setCustomSnippetConfigPanelOpen(!useAppStore.getState().customSnippetConfigPanelOpen);
  };

  const handleAchievements = () => {
    postToExtension({ type: 'getAchievementsSnapshot' });
    setAchievementPanelOpen(!useAppStore.getState().achievementPanelOpen);
  };

  const handleToggleVitals = () => {
    const next = !vitalsEnabled;
    setVitalsEnabled(next);
    postToExtension({ type: 'setVitalsEnabled', enabled: next });
  };

  const handleSelectTabLayout = (layout: 'horizontal' | 'vertical') => {
    if (layout === tabLayout) return;
    setTabLayout(layout);
    postToExtension({ type: 'setTabLayout', layout });
  };

  const handleUsageClick = () => {
    setUsagePopoverOpen((prev) => !prev);
    if (!usageStats.length) {
      setUsageLoading(true);
      postToExtension({ type: 'requestUsage' });
    }
  };

  const handleUsageRefresh = () => {
    setUsageLoading(true);
    postToExtension({ type: 'requestUsage' });
  };

  const prevUsageFetchedAt = React.useRef(usageFetchedAt);
  useEffect(() => {
    if (usageFetchedAt !== prevUsageFetchedAt.current) {
      prevUsageFetchedAt.current = usageFetchedAt;
      setUsageLoading(false);
    }
  }, [usageFetchedAt]);

  const handleVitalsSettingsToggle = () => {
    setVitalsInfoOpen((prev) => !prev);
  };

  const handleCopyManualCapsule = () => {
    if (!handoffManualPrompt) return;
    postToExtension({ type: 'copyToClipboard', text: handoffManualPrompt });
  };

  const handleContextWidgetToggle = (e: React.MouseEvent) => {
    e.stopPropagation();
    setContextWidgetVisible(!contextWidgetVisible);
  };

  const providerLabel = (p: string): string => p === 'codex' ? 'Codex' : p === 'remote' ? 'Happy' : 'Claude Code';

  const isHandoffRunning =
    handoffStage !== 'idle' &&
    handoffStage !== 'completed' &&
    handoffStage !== 'failed';

  const handoffStageLabel: Record<string, string> = {
    idle: 'Idle',
    collecting_context: 'Collecting context',
    creating_target_tab: 'Creating target tab',
    starting_target_session: 'Starting target session',
    arming_first_user_prompt: 'Preparing first-user context',
    completed: 'Handoff completed',
    failed: 'Handoff failed',
  };

  const isCodexUi = provider === 'codex' || !providerCapabilities.supportsPermissionModeSelector;
  const gitPushSupported = providerCapabilities.supportsGitPush;
  const showCodexConsult = providerCapabilities.supportsCodexConsult;

  // Usage stats
  const maxUsagePct = usageStats.length > 0
    ? Math.max(...usageStats.map((s) => s.percentage))
    : null;

  // Context usage computation
  const ctxMax = getModelMaxContext(model ?? '', codexModelOptions);
  const ctxTokens = cost?.inputTokens ?? 0;
  const ctxPct = ctxMax > 0 ? Math.min((ctxTokens / ctxMax) * 100, 100) : 0;
  const ctxColor = getContextColor(ctxPct);
  const ctxHasData = ctxTokens > 0;

  // --- Layout mode helpers ---
  const isFull = layoutMode === 'full' || layoutMode === 'medium';
  const isCompact = layoutMode === 'collapsed';
  const isMinimal = layoutMode === 'minimal';

  const chipDisplayMode = isMinimal ? 'minimal' : isCompact ? 'compact' : 'full';

  // --- Handoff banner (shared across all modes) ---
  const handoffBanner = handoffStage !== 'idle' ? (
    <div className={`status-bar-handoff-banner ${handoffStage === 'failed' ? 'is-error' : handoffStage === 'completed' ? 'is-success' : ''}`}>
      <span className="status-bar-handoff-banner-text">
        Handoff: {handoffStageLabel[handoffStage] || handoffStage}
        {handoffTargetProvider ? ` -> ${providerLabel(handoffTargetProvider)}` : ''}
        {handoffArtifactPath ? ` | Artifact: ${handoffArtifactPath}` : ''}
        {handoffError ? ` | ${handoffError}` : ''}
      </span>
      {handoffStage === 'failed' && handoffManualPrompt && (
        <button
          className="status-bar-handoff-fallback-btn"
          onClick={handleCopyManualCapsule}
          data-tooltip="Copy capsule prompt for manual send"
        >
          Send capsule manually
        </button>
      )}
    </div>
  ) : null;

  // --- Right-side bar elements (defined before dropdown items so they can be reused) ---

  // --- Usage popover (rendered inline in the metrics area) ---
  const usagePopover = usagePopoverOpen ? (
    <div className="status-bar-usage-popover">
      <div className="status-bar-usage-popover-header">
        <span>Usage Data</span>
        <button
          className="vitals-info-close"
          onClick={handleUsageRefresh}
          disabled={usageLoading}
          data-tooltip="Refresh"
          style={{ fontSize: 13, padding: '0 4px' }}
        >
          {'\u21BB'}
        </button>
      </div>
      {usageLoading && !usageStats.length ? (
        <div className="status-bar-usage-popover-empty">Loading...</div>
      ) : usageError && !usageStats.length ? (
        <div className="status-bar-usage-popover-error">{usageError}</div>
      ) : usageStats.length > 0 ? (
        usageStats.map((stat, i) => (
          <div key={i} className="status-bar-usage-stat">
            <div className="status-bar-usage-stat-header">
              <span className="status-bar-usage-stat-label">{stat.label}</span>
              <span className="status-bar-usage-stat-pct" style={{ color: usageBarColor(stat.percentage) }}>
                {stat.percentage}%
              </span>
            </div>
            <div className="status-bar-usage-bar-bg">
              <div
                className="status-bar-usage-bar-fill"
                style={{ width: `${Math.min(stat.percentage, 100)}%`, background: usageBarColor(stat.percentage) }}
              />
            </div>
            {stat.resetsAt && (
              <div className="status-bar-usage-stat-resets">Resets {stat.resetsAt}</div>
            )}
          </div>
        ))
      ) : (
        <div className="status-bar-usage-popover-empty">No data -- click {'\u21BB'} to load</div>
      )}
      <div className="status-bar-usage-context-section">
        <div className="status-bar-usage-stat-header">
          <span className="status-bar-usage-stat-label">Context window</span>
          <span className="status-bar-usage-stat-pct" style={{ color: ctxHasData ? ctxColor : 'var(--vscode-descriptionForeground)' }}>
            {ctxHasData ? `${ctxPct.toFixed(1)}%` : '\u2014'}
          </span>
        </div>
        <div className="status-bar-usage-bar-bg" style={{ marginBottom: 6 }}>
          <div
            className="status-bar-usage-bar-fill"
            style={{ width: `${ctxPct}%`, background: ctxColor, transition: 'width 0.5s ease, background 0.5s ease' }}
          />
        </div>
        <button
          className={`status-bar-context-widget-toggle ${contextWidgetVisible ? 'active' : ''}`}
          onClick={handleContextWidgetToggle}
          data-tooltip={contextWidgetVisible ? 'Hide context strip' : 'Show context strip'}
        >
          {contextWidgetVisible ? 'Hide strip' : 'Show strip'}
        </button>
      </div>
    </div>
  ) : null;

  // --- Clock element ---
  const clockElement = (
    <div
      className={`status-bar-session-clock ${sessionActivityRunningSinceMs ? 'running' : ''}`}
      data-tooltip="Claude active processing time (starts after first prompt)"
    >
      {sessionActivityStarted ? formatDuration(activityMs) : '00:00:00'}
    </div>
  );

  // --- Usage metric with inline bar ---
  const usageMetric = !isCodexUi ? (
    <div className="status-bar-usage-wrapper" ref={usageRef}>
      <button
        className={`status-bar-usage-metric-btn ${usagePopoverOpen ? 'active' : ''}`}
        onClick={handleUsageClick}
        data-tooltip="Usage Data"
      >
        <span className="status-bar-usage-bar-inline">
          <span
            className="status-bar-usage-bar-inline-fill"
            style={{
              width: maxUsagePct !== null ? `${Math.min(maxUsagePct, 100)}%` : '0%',
              background: maxUsagePct !== null ? usageBarColor(maxUsagePct) : 'transparent',
            }}
          />
        </span>
        <span className="status-bar-usage-metric-label">
          {maxUsagePct !== null ? `${maxUsagePct}%` : 'Usage'}
        </span>
      </button>
      {usagePopover}
    </div>
  ) : null;

  const needsAuthCount = mcpInventory.filter((server) => server.effectiveStatus === 'needs_auth').length;
  const mcpChipLabel = provider !== 'claude'
    ? 'MCP read-only'
    : mcpLastError
      ? 'MCP error'
      : needsAuthCount > 0
        ? `MCP ${mcpInventory.length} | ${needsAuthCount} needs login`
        : mcpPendingRestartCount > 0
          ? `MCP ${mcpInventory.length} | restart needed`
          : `MCP ${mcpInventory.length}`;

  // Hide MCP chip entirely when there are no servers (MCP is not configured or errored with nothing to show)
  const mcpChip = mcpInventory.length === 0 ? null : (
    <button
      onClick={() => {
        setMcpSelectedTab(provider === 'claude' ? 'session' : 'debug');
        setMcpPanelOpen(true);
      }}
      data-tooltip="Open MCP inventory"
      style={{
        padding: '5px 10px',
        borderRadius: 999,
        border: mcpLastError
          ? '1px solid rgba(248, 81, 73, 0.35)'
          : mcpPendingRestartCount > 0
            ? '1px solid rgba(210, 153, 34, 0.35)'
            : '1px solid rgba(88, 166, 255, 0.26)',
        background: mcpLastError
          ? 'rgba(248, 81, 73, 0.12)'
          : mcpPendingRestartCount > 0
            ? 'rgba(210, 153, 34, 0.12)'
            : 'rgba(88, 166, 255, 0.12)',
        color: mcpLastError ? '#ffaba8' : mcpPendingRestartCount > 0 ? '#f2cc60' : '#9ecbff',
        cursor: 'pointer',
        fontSize: 11,
        fontWeight: 700,
        whiteSpace: 'nowrap',
      }}
    >
      {mcpChipLabel}
    </button>
  );

  // --- Reusable dropdown item groups ---

  const sessionItems = (
    <>
      <button className="status-bar-group-dropdown-item" onClick={(e) => handleHistory(e.detail)} data-tooltip="Conversation History (Ctrl+Shift+H)">
        History
      </button>
      <button className="status-bar-group-dropdown-item" onClick={(e) => handleOpenPlans(e.detail)} data-tooltip="Open plan document in browser">
        Plans
      </button>
      <button className="status-bar-group-dropdown-item" onClick={(e) => handlePromptHistory(e.detail)} disabled={!isConnected} data-tooltip="Prompt History">
        Prompts
      </button>
      <button className="status-bar-group-dropdown-item" onClick={() => { useAppStore.getState().setChatSearchOpen(true); closeAllGroups(); }} data-tooltip="Search chat messages (Ctrl+Shift+F)">
        Search
      </button>
      <button className="status-bar-group-dropdown-item" onClick={() => { postToExtension({ type: 'openMultiParticipant' }); closeAllGroups(); }} data-tooltip={"Real-time collaboration: multiple users, each with their own AI agent, in one shared session.\n\nRequires a coordination server. See server/deploy/SERVER_SETUP_GUIDE.md in the ClaUi repo - give it to ChatGPT or Claude for step-by-step setup help."}>
        Multi-Participant
      </button>
      <div className="status-bar-group-dropdown-separator" />
      <button className="status-bar-group-dropdown-item" onClick={toggleDashboard} data-tooltip="Analytics Dashboard">
        Dashboard
      </button>
      <button className="status-bar-group-dropdown-item" onClick={() => useAppStore.getState().setWorkstreamMapOpen(true)} data-tooltip="Workstream Map">
        Workstream Map
      </button>
      <button className="status-bar-group-dropdown-item" onClick={() => { useAppStore.getState().setWorktreePanelOpen(true); closeAllGroups(); }} data-tooltip="Git worktrees dashboard: see every worktree and the sessions running on each">
        Worktrees
      </button>
      {teamActive && (
        <button className="status-bar-group-dropdown-item" onClick={() => useAppStore.getState().setTeamPanelOpen(true)} data-tooltip="Agent Teams Panel">
          Teams
        </button>
      )}
      {achievementsEnabled && (
        <button className="status-bar-group-dropdown-item" onClick={handleAchievements}>
          {tAch(achievementLanguage).trophy} {achievementProfile.totalAchievements}
        </button>
      )}
    </>
  );

  const gitGroup = (
    <div className="status-bar-git-group">
      <button
        className={`status-bar-git-btn ${gitPushSettings?.enabled ? '' : 'not-configured'}`}
        onClick={handleGitPush}
        disabled={gitPushRunning || !gitPushSupported}
        data-tooltip={
          !gitPushSupported
            ? 'Git push is not available in this mode yet'
            : gitPushSettings?.enabled
              ? 'Git: add, commit & push'
              : 'Git push (setup needed)'
        }
      >
        {gitPushRunning ? '...' : 'Git'}
      </button>
      <button
        className="status-bar-git-config-btn"
        onClick={handleToggleGitConfig}
        disabled={!gitPushSupported}
        data-tooltip={gitPushSupported ? 'Git push settings' : 'Git push settings are not available in this mode yet'}
      >
        *
      </button>
    </div>
  );

  const snippetLabel = (() => {
    if (!customSnippetText) return 'Snippet';
    const oneLine = customSnippetText.replace(/\s+/g, ' ').trim();
    return oneLine.length > 16 ? oneLine.slice(0, 16) + '...' : oneLine;
  })();

  const snippetGroup = (
    <div className="status-bar-snippet-group">
      <button
        className={`status-bar-snippet-btn ${customSnippetText ? '' : 'not-configured'}`}
        onClick={handleInsertSnippet}
        data-tooltip={
          customSnippetText
            ? `Insert snippet at cursor: ${customSnippetText.slice(0, 60)}${customSnippetText.length > 60 ? '...' : ''}`
            : 'Custom snippet (click to set it up)'
        }
      >
        {snippetLabel}
      </button>
      <button
        className="status-bar-snippet-config-btn"
        onClick={handleToggleSnippetConfig}
        data-tooltip="Edit custom snippet text"
      >
        *
      </button>
    </div>
  );

  const toolsItems = (
    <>
      <div className="status-bar-group-dropdown-item status-bar-group-dropdown-item--static" style={{ fontWeight: 600, opacity: 0.7 }}>
        Protection
      </div>
      <div
        className="status-bar-group-dropdown-item status-bar-group-dropdown-item--static"
        onClick={() => closeAllGroups()}
        style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}
      >
        <SuperParticleAcceleratorStatusBadge />
        <SecretProtectionStatusBadge />
      </div>
      <div className="status-bar-group-dropdown-separator" />
      {hideMcpFromBar && mcpChip && (
        <div className="status-bar-group-dropdown-item status-bar-group-dropdown-item--static">
          {mcpChip}
        </div>
      )}
      {hideMcpFromBar && mcpChip && <div className="status-bar-group-dropdown-separator" />}
      <div className="status-bar-group-dropdown-item status-bar-group-dropdown-item--static">
        {gitGroup}
      </div>
      <div className="status-bar-group-dropdown-item status-bar-group-dropdown-item--static">
        {snippetGroup}
      </div>
      <button
        className="status-bar-group-dropdown-item"
        onClick={() => { useAppStore.getState().setSlashBrowserOpen(true); closeAllGroups(); }}
        data-tooltip="Browse all slash commands (or type / in the input)"
      >
        Slash Commands
      </button>
      {providerCapabilities.supportsCompact && (
        <button
          className="status-bar-group-dropdown-item"
          onClick={() => {
            // Same path as picking /compact in the slash browser (InputArea runs it).
            window.dispatchEvent(new CustomEvent('claui-slash-command-selected', { detail: 'compact' }));
            closeAllGroups();
          }}
          data-tooltip="Summarize this conversation in place to free context (same as /compact). If Claude is still answering, it runs right after the reply."
        >
          Compact Context
        </button>
      )}
      <button
        className="status-bar-group-dropdown-item"
        onClick={() => { setCouncilSettingsOpen(true); closeAllGroups(); }}
        data-tooltip="Configure the model Council: members (Claude Code, Codex, Grok, GPT/Gemini/Claude API), chair, timeout, and providers"
      >
        Council settings
      </button>
      <div className="status-bar-group-dropdown-item status-bar-group-dropdown-item--static status-bar-autoreview-row">
        <span id="autocontinue-label" className="status-bar-autoreview-label">Auto-continue on limit</span>
        <span className="status-bar-autoreview-controls">
          <label
            className="review-loop-toggle"
            data-tooltip={"When Claude reports a session limit (\"You've hit your session limit · resets 5pm\"), auto-send the continuation prompt one minute after the reset time. Claude only."}
          >
            <input
              type="checkbox"
              role="switch"
              aria-label="Auto-continue on session limit"
              aria-labelledby="autocontinue-label"
              checked={autoContinueOnLimit}
              onChange={() => {
                const next = !autoContinueOnLimit;
                setAutoContinueOnLimit(next);
                postToExtension({ type: 'setAutoContinueOnLimit', enabled: next });
              }}
            />
            <span className="review-loop-toggle-slider" />
          </label>
        </span>
      </div>
      {isConnected && showCodexConsult && (
        <button className="status-bar-group-dropdown-item" onClick={() => setCodexConsultPanelOpen(true)} data-tooltip="Consult Codex GPT expert">
          Consult Codex
        </button>
      )}
      {isConnected && showCodexConsult && !reviewLoopAutoStart && (
        <button
          className="status-bar-group-dropdown-item"
          onClick={() => {
            resetReviewLoop();
            setReviewLoopPanelOpen(true);
            postToExtension({ type: 'reviewLoopStart' });
          }}
          data-tooltip="Run a Claude + Codex review now (Auto-review is off)"
        >
          Run Review Now
        </button>
      )}
      {isConnected && showCodexConsult && (
        <div className="status-bar-group-dropdown-item status-bar-group-dropdown-item--static status-bar-autoreview-row">
          <span id="autoreview-label" className="status-bar-autoreview-label">Auto-review</span>
          <span className="status-bar-autoreview-controls">
            <label
              className="review-loop-toggle"
              data-tooltip="Auto-start the review loop after each work turn — global default for all sessions."
            >
              <input
                type="checkbox"
                role="switch"
                aria-label="Auto-review (global default)"
                aria-labelledby="autoreview-label"
                checked={reviewLoopAutoStart}
                onChange={() => {
                  const next = !reviewLoopAutoStart;
                  setReviewLoopAutoStart(next);
                  postToExtension({ type: 'setReviewLoopAutoStart', enabled: next });
                }}
              />
              <span className="review-loop-toggle-slider" />
            </label>
            <button
              type="button"
              className={`status-bar-autoreview-session-btn ${reviewLoopSessionEnabled ? '' : 'off'}`}
              aria-label="Skip auto-review for this session"
              aria-pressed={!reviewLoopSessionEnabled}
              onClick={() => {
                const next = !reviewLoopSessionEnabled;
                setReviewLoopSessionEnabled(next);
                postToExtension({ type: 'setReviewLoopSessionEnabled', enabled: next });
              }}
              data-tooltip="Skip auto-review for THIS session only — turn off for a simple task. Does not affect other sessions or the global default."
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                <circle cx="8" cy="8" r="6.2" />
                <line x1="3.6" y1="3.6" x2="12.4" y2="12.4" />
              </svg>
            </button>
            <button
              type="button"
              className="status-bar-autoreview-launch-btn"
              disabled={isBusy || reviewLoopRunning}
              aria-label="Launch a review loop for the current session now"
              onClick={() => {
                resetReviewLoop();
                setReviewLoopPanelOpen(true);
                postToExtension({ type: 'reviewLoopStart' });
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                startRoundsEdit();
              }}
              data-tooltip="Launch a review loop for the current session now!  (right-click to edit max rounds)"
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M8 1.5 C 10.5 4 11 7 10.5 10 L 5.5 10 C 5 7 5.5 4 8 1.5 Z" />
                <circle cx="8" cy="5.5" r="1.2" />
                <path d="M5.5 9.5 L 3.5 12.5" />
                <path d="M10.5 9.5 L 12.5 12.5" />
                <path d="M6.8 11 L 8 14 L 9.2 11" />
              </svg>
            </button>
            {roundsEditing ? (
              <input
                type="number"
                min={1}
                max={20}
                className="status-bar-autoreview-rounds-input"
                value={roundsInput}
                autoFocus
                aria-label="Max review rounds"
                onChange={(e) => setRoundsInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitRoundsEdit();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    cancelRoundsEdit();
                  }
                }}
                onBlur={() => {
                  if (skipRoundsBlurCommit.current) {
                    skipRoundsBlurCommit.current = false;
                    return;
                  }
                  commitRoundsEdit();
                }}
              />
            ) : (
              <button
                type="button"
                className="status-bar-autoreview-rounds-badge"
                onClick={startRoundsEdit}
                aria-label={`Max review rounds: ${reviewLoopMaxRoundsSetting}. Click to edit.`}
                data-tooltip={`Max review rounds: ${reviewLoopMaxRoundsSetting} — click to edit (1-20). Applies to the next launch.`}
              >
                {reviewLoopMaxRoundsSetting}
              </button>
            )}
          </span>
        </div>
      )}
      <div className="status-bar-group-dropdown-item status-bar-group-dropdown-item--static" ref={goalRef}>
        <button
          className={`status-bar-goal-btn${goalActive ? ' active' : ''}`}
          onClick={() => setGoalOpen((prev) => !prev)}
          disabled={!isConnected}
          data-tooltip={goalActive ? `Goal active: ${goalObjective.slice(0, 40)}` : 'Set autonomous goal'}
        >
          Goal{goalActive ? ' (Active)' : ''}
        </button>
        {goalOpen && (
          <div className="goal-popover">
            {goalActive ? (
              <>
                <div className="goal-popover-header">Active Goal</div>
                <div className="goal-popover-objective">{goalObjective}</div>
                <div className="goal-popover-actions">
                  <button className="goal-popover-check" onClick={handleCheckGoalStatus} disabled={!isConnected}>
                    Check Status
                  </button>
                  <button className="goal-popover-clear" onClick={handleClearGoal} disabled={!isConnected}>
                    Clear Goal
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="goal-popover-header">Set Goal</div>
                <p className="goal-popover-desc">Define an objective and completion condition. The AI will work autonomously until the goal is met.</p>
                <textarea
                  className="goal-popover-input"
                  placeholder="Describe the objective and completion condition..."
                  value={goalInputText}
                  onChange={(e) => setGoalInputText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                      e.preventDefault();
                      handleSetGoal();
                    }
                  }}
                  rows={4}
                  autoFocus
                />
                <button
                  className="goal-popover-submit"
                  onClick={handleSetGoal}
                  disabled={!goalInputText.trim() || !isConnected}
                >
                  Set Goal (Ctrl+Enter)
                </button>
              </>
            )}
          </div>
        )}
      </div>
      <div className="status-bar-group-dropdown-separator" />
      <div className="status-bar-group-dropdown-item status-bar-group-dropdown-item--static" style={{ fontWeight: 600, opacity: 0.7 }}>
        Smart Search - Claude
      </div>
      <button
        className="status-bar-group-dropdown-item"
        onClick={() => {
          closeAllGroups();
          postToExtension({ type: 'openSmartSearch', provider: 'claude', model: 'claude-sonnet-4-6' });
        }}
        data-tooltip="Search past sessions using Claude Sonnet 4.6"
      >
        Sonnet 4.6
      </button>
      <div className="status-bar-group-dropdown-item status-bar-group-dropdown-item--static" style={{ fontWeight: 600, opacity: 0.7 }}>
        Smart Search - Codex
      </div>
      {codexSearchModels.map((opt) => (
        <button
          key={opt.value}
          className="status-bar-group-dropdown-item"
          onClick={() => {
            closeAllGroups();
            postToExtension({ type: 'openSmartSearch', provider: 'codex', model: opt.value });
          }}
          data-tooltip={`Search past sessions using ${opt.label}`}
        >
          {opt.label}
        </button>
      ))}
      <div className="status-bar-group-dropdown-item status-bar-group-dropdown-item--static" ref={babelFishRef}>
        <button
          className={`status-bar-babelfish-icon-btn ${babelFishEnabled ? 'active' : ''}`}
          onClick={() => setBabelFishOpen((prev) => !prev)}
          data-tooltip="Babel Fish translation settings"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M15 3Q23 3 23 12Q23 21 15 21" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round"/>
            <path d="M16 7Q20 7 20 12Q20 17 16 17" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="round"/>
            <path d="M15 12Q11 8.5 6 12Q11 15.5 15 12Z" fill="currentColor"/>
            <path d="M6 12L3 9.5M6 12L3 14.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
            <circle cx="12.5" cy="11.2" r="0.7" fill="var(--vscode-editor-background, #1e1e1e)"/>
          </svg>
          <span style={{ marginLeft: 4 }}>Babel Fish</span>
        </button>
        {babelFishOpen && <BabelFishPanel onClose={() => setBabelFishOpen(false)} />}
      </div>
      <div className="status-bar-group-dropdown-separator" />
      {skillGenEnabled && !isCodexUi && skillGenOnboardingSeen && (
        <div className="status-bar-group-dropdown-item-row">
          <button
            className={`status-bar-group-dropdown-item ${skillGenPendingDocs >= skillGenThreshold ? 'threshold-reached' : ''}`}
            onClick={() => {
              postToExtension({ type: 'skillGenUiLog', level: 'INFO', event: 'panelOpened', data: { source: 'statusbar-grouped', pendingDocs: skillGenPendingDocs, threshold: skillGenThreshold } });
              postToExtension({ type: 'getSkillGenStatus' });
              setSkillGenPanelOpen(true);
            }}
          >
            SkillDocs {skillGenPendingDocs}/{skillGenThreshold}
          </button>
          <button
            className="skillgen-info-btn"
            data-tooltip="How Skills work"
            onClick={() => {
              postToExtension({ type: 'skillGenUiLog', level: 'INFO', event: 'infoOpened', data: { source: 'statusbar-grouped' } });
              postToExtension({ type: 'getSkillGenStatus' });
              setSkillGenShowInfo(true);
              setSkillGenPanelOpen(true);
            }}
          >
            !
          </button>
        </div>
      )}
      <button className="status-bar-group-dropdown-item" onClick={() => handleFeedbackAction('bug')} data-tooltip="Open bug report">
        Report Bug
      </button>
      <button className="status-bar-group-dropdown-item" onClick={() => handleFeedbackAction('feature')} data-tooltip="Request a new feature">
        Feature Request
      </button>
      <button className="status-bar-group-dropdown-item" onClick={() => handleFeedbackAction('email')} data-tooltip="Send email feedback">
        Email Feedback
      </button>
      <button className="status-bar-group-dropdown-item" onClick={() => handleFeedbackAction('fullBugReport')} data-tooltip="Collect diagnostics and send full report">
        Full Bug Report
      </button>
    </>
  );

  const viewItems = (
    <>
      {hideClockFromBar && (
        <div className="status-bar-group-dropdown-item status-bar-group-dropdown-item--static">
          <div className="status-bar-collapsed-row">
            <span className="status-bar-collapsed-label">Timer</span>
            {clockElement}
          </div>
        </div>
      )}
      {hideUsageFromBar && usageMetric && (
        <div className="status-bar-group-dropdown-item status-bar-group-dropdown-item--static">
          {usageMetric}
        </div>
      )}
      {(hideClockFromBar || hideUsageFromBar) && <div className="status-bar-group-dropdown-separator" />}
      <div className="status-bar-group-dropdown-item status-bar-group-dropdown-item--static">
        <TextSettingsBar />
      </div>
      <div className="status-bar-group-dropdown-separator" />
      <div className="status-bar-group-dropdown-item status-bar-group-dropdown-item--static" ref={vitalsInfoRef}>
        <div className="status-bar-vitals-controls">
          <button
            className={`status-bar-vitals-btn ${vitalsEnabled ? 'active' : ''}`}
            onClick={handleToggleVitals}
            data-tooltip={vitalsEnabled ? 'Hide Session Vitals' : 'Show Session Vitals'}
          >
            Vitals
          </button>
          <button
            className="status-bar-vitals-settings-btn"
            onClick={handleVitalsSettingsToggle}
            data-tooltip="Vitals settings"
            aria-label="Vitals settings"
          >
            {'\u2699'}
          </button>
        </div>
        {vitalsInfoOpen && <VitalsInfoPanel onClose={() => setVitalsInfoOpen(false)} />}
      </div>
      <div className="status-bar-group-dropdown-separator" />
      <div className="status-bar-group-dropdown-item status-bar-group-dropdown-item--static">
        <div className="status-bar-tab-layout-row">
          <span className="status-bar-tab-layout-label">Tab layout</span>
          <div className="status-bar-tab-layout-controls" role="group" aria-label="Tab layout">
            <button
              className={`status-bar-tab-layout-btn ${tabLayout === 'horizontal' ? 'active' : ''}`}
              onClick={() => handleSelectTabLayout('horizontal')}
              data-tooltip="All ClaUi tabs share one editor group (single row)"
              aria-pressed={tabLayout === 'horizontal'}
            >
              Horizontal
            </button>
            <button
              className={`status-bar-tab-layout-btn ${tabLayout === 'vertical' ? 'active' : ''}`}
              onClick={() => handleSelectTabLayout('vertical')}
              data-tooltip="Show a vertical ClaUi tab rail inside the chat panel"
              aria-pressed={tabLayout === 'vertical'}
            >
              Vertical
            </button>
          </div>
        </div>
      </div>
    </>
  );

  // --- Single unified render ---
  return (
    <div className="status-bar status-bar-grouped" ref={barRef}>
      {handoffBanner}

      <div className="status-bar-left">
        {/* AI Chip: Provider + Model + Permissions compound control */}
        <AIChip
          isOpen={aiChipOpen}
          onToggle={handleAiChipToggle}
          displayMode={chipDisplayMode}
        />

        {/* Worktree indicator: shown only when the session runs in a non-primary worktree */}
        {sessionWorktree && (
          <div
            className="status-bar-worktree-chip"
            title={`Worktree: ${sessionWorktree.path}`}
          >
            <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false">
              <path
                fillRule="evenodd"
                fill="currentColor"
                d="M9.5 3.25a2.25 2.25 0 1 1 3 2.122V6A2.5 2.5 0 0 1 10 8.5H6a1 1 0 0 0-1 1v1.128a2.251 2.251 0 1 1-1.5 0V5.372a2.25 2.25 0 1 1 1.5 0v1.836A2.493 2.493 0 0 1 6 7h4a1 1 0 0 0 1-1v-.628A2.25 2.25 0 0 1 9.5 3.25Zm-6 0a.75.75 0 1 0 1.5 0 .75.75 0 0 0-1.5 0Zm8.25-.75a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5ZM4.25 12a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Z"
              />
            </svg>
            <span className="status-bar-worktree-chip-name">{sessionWorktree.name}</span>
          </div>
        )}

        {/* Full: 3 separate group buttons */}
        {isFull && (
          <>
            <StatusBarGroupButton label="Session" isOpen={sessionOpen} onToggle={handleSessionToggle}>
              {sessionItems}
            </StatusBarGroupButton>
            <StatusBarGroupButton label="Tools" isOpen={toolsOpen} onToggle={handleToolsToggle}>
              {toolsItems}
            </StatusBarGroupButton>
            <StatusBarGroupButton label="View" isOpen={viewOpen} onToggle={handleViewToggle}>
              {viewItems}
            </StatusBarGroupButton>
          </>
        )}

        {/* Compact: Session + More (Tools+View merged) */}
        {isCompact && (
          <>
            <StatusBarGroupButton label="Session" isOpen={sessionOpen} onToggle={handleSessionToggle}>
              {sessionItems}
            </StatusBarGroupButton>
            <StatusBarGroupButton label="More" isOpen={moreOpen} onToggle={handleMoreToggle}>
              <div className="status-bar-group-dropdown-section-label">Tools</div>
              {toolsItems}
              <div className="status-bar-group-dropdown-separator" />
              <div className="status-bar-group-dropdown-section-label">View</div>
              {viewItems}
            </StatusBarGroupButton>
          </>
        )}

        {/* Minimal: single Menu button */}
        {isMinimal && (
          <StatusBarGroupButton label="Menu" isOpen={menuOpen} onToggle={handleMenuToggle}>
            <div className="status-bar-group-dropdown-section-label">Session</div>
            {sessionItems}
            <div className="status-bar-group-dropdown-separator" />
            <div className="status-bar-group-dropdown-section-label">Tools</div>
            {toolsItems}
            <div className="status-bar-group-dropdown-separator" />
            <div className="status-bar-group-dropdown-section-label">View</div>
            {viewItems}
          </StatusBarGroupButton>
        )}
      </div>

      <div className="status-bar-right">
        <ClaudeRemoteButton />
        {/* One-click Sleep / Wake (Claude tabs only; Codex tabs hold no idle CLI
            process). Disabled while Claude is working. The chat and the tab
            rail stay on screen while asleep. */}
        {isConnected && !isCodexUi && !mpSession && (
          <button
            className={`status-bar-help-btn status-bar-sleep-btn ${hibernationActive ? 'status-bar-sleep-btn-asleep' : ''}`}
            onClick={() => {
              if (hibernationActive) {
                if (Date.now() - lastSleepClickAt.current < 1000) return;
                postToExtension({ type: 'wakeFromHibernation' });
                return;
              }
              lastSleepClickAt.current = Date.now();
              postToExtension({ type: 'sleepThisTab' });
            }}
            disabled={isBusy}
            data-tooltip={
              isBusy
                ? 'Sleep is available once Claude finishes this reply'
                : hibernationActive
                  ? 'Sleeping. Click to wake this session.'
                  : 'Sleep: free this session\'s CPU and RAM now. Your tabs stay in view; click again to wake.'
            }
            aria-label={hibernationActive ? 'Wake this session' : 'Put this session to sleep'}
            aria-pressed={hibernationActive}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill={hibernationActive ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
            </svg>
          </button>
        )}
        <button
          className="status-bar-help-btn"
          onClick={() => setHelpPanelOpen(true)}
          data-tooltip="Help: what every button & command does"
          aria-label="Help"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="10" />
            <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
            <line x1="12" y1="17" x2="12.01" y2="17" />
          </svg>
        </button>
        <ParticleAcceleratorStatusBadge />
        {!hideClockFromBar && clockElement}
        {!hideMcpFromBar && mcpChip}
        {!hideUsageFromBar && usageMetric}
      </div>
    </div>
  );
};
