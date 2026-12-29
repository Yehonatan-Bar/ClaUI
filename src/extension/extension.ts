import * as vscode from 'vscode';
import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs';
import { TabManager } from './session/TabManager';
import { getBlockedPromptsRoot, pruneBlockedPromptFiles } from './blocked-prompt/blockedPromptFile';
import { SessionStore } from './session/SessionStore';
import { ProjectAnalyticsStore } from './session/ProjectAnalyticsStore';
import { PromptHistoryStore } from './session/PromptHistoryStore';
import { FileLogger } from './session/FileLogger';
import { AchievementService } from './achievements/AchievementService';
import { AchievementInsightAnalyzer } from './achievements/AchievementInsightAnalyzer';
import { GitHubSyncService } from './achievements/GitHubSyncService';
import { SkillGenService } from './skillgen/SkillGenService';
import { installSkillFiles, injectClaudeMdInstructions, removeClaudeMdInstructions } from './skillgen/SrPtdBootstrap';
import { TokenUsageRatioTracker } from './session/TokenUsageRatioTracker';
import { DeveloperUsageReporter } from './usage/DeveloperUsageReporter';
import { SkillUsageTracker } from './skillgen/SkillUsageTracker';
import { registerCommands } from './commands';
import { registerTabGroupCommands } from './commands/tabGroupCommands';
import { registerDiscoverCommand } from './session/SessionDiscovery';
import { ClaUiSidebarViewProvider } from './sidebar/ClaUiSidebarViewProvider';
import { cleanupOrphanedProcesses } from './process/orphanCleanup';
import { ProcessMemorySampler } from './process/ProcessMemorySampler';
import { repairGitConfigEnv } from './process/gitConfigEnv';
import { TabGroupStore } from './session/TabGroupStore';
import { TabGroupsTreeProvider } from './views/TabGroupsTreeProvider';
import { ProjectHistoryTreeProvider } from './views/ProjectHistoryTreeProvider';
import { WorkstreamManager } from './workstream/WorkstreamManager';
import { UserPortfolioManager } from './workstream/UserPortfolioManager';
import { ParticleAcceleratorService } from './particle-accelerator/ParticleAcceleratorService';
import { SecretProtectionService } from './secret-protection/SecretProtectionService';
import { SuperParticleAcceleratorService } from './super-particle-accelerator/SuperParticleAcceleratorService';
import { WorkspaceAccessGuardService } from './workspace-access-guard/WorkspaceAccessGuardService';
import { BridgeProviderService } from './bridge/BridgeProviderService';
import { WhatsNewService, wireWhatsNew } from './whatsnew/WhatsNewService';
import { RemoteControlService } from './remote-control/RemoteControlService';
import { registerClaudeRemoteCommands } from './claude-remote/claudeRemoteCommands';

let tabManager: TabManager;
let outputChannel: vscode.OutputChannel;
let globalFileLogger: FileLogger | null = null;

function log(message: string): void {
  const timestamp = new Date().toISOString().slice(11, 23);
  const formatted = `[${timestamp}] ${message}`;
  outputChannel.appendLine(formatted);
  globalFileLogger?.write(formatted);
}

export function activate(context: vscode.ExtensionContext): void {
  try {

  // Create output channel for debugging (shared by all tabs)
  outputChannel = vscode.window.createOutputChannel('ClaUi');
  context.subscriptions.push(outputChannel);

  // Set up file-based logging
  const config = vscode.workspace.getConfiguration('claudeMirror');
  const enableFileLogging = config.get<boolean>('enableFileLogging', true);
  const customLogDir = config.get<string>('logDirectory', '');
  const logDir = customLogDir || path.join(context.globalStorageUri.fsPath, 'logs', 'ClaUiLogs');

  if (enableFileLogging) {
    try {
      globalFileLogger = new FileLogger(logDir, 'extension');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      outputChannel.appendLine(`[WARN] File logging disabled - failed to create logger: ${msg}`);
    }
  }

  log('Extension activating...');

  // Saved texts of refused prompts expire even when no new prompt is refused.
  void pruneBlockedPromptFiles(getBlockedPromptsRoot(context.globalStorageUri.fsPath));

  // Repair git's env config BEFORE anything spawns a child process. When VS
  // Code is launched from the Codex desktop app, GIT_CONFIG_COUNT arrives but
  // its empty GIT_CONFIG_VALUE_<i> entries do not, and every git call (push
  // button, Claude / Codex sessions) fails with exit 128. Children inherit
  // process.env, so one repair here covers all of them.
  const restoredGitConfigValues = repairGitConfigEnv(process.env);
  if (restoredGitConfigValues.length > 0) {
    log(`[GitEnv] Restored missing ${restoredGitConfigValues.join(', ')} as empty (GIT_CONFIG_COUNT=${process.env.GIT_CONFIG_COUNT}); without this git fails with "missing config value"`);
  }

  // Bridge Providers: mirror claudeMirror.bridge.* settings into
  // ~/.claui/bridge.json for the bundled bridge runtime (Grok / Antigravity /
  // OpenAI-compatible backends driven through ordinary Claude tabs).
  BridgeProviderService.init(context);

  // Create session store for conversation history persistence
  const sessionStore = new SessionStore(context.globalState);

  // Diagnostic: log stored sessions on activation
  const storedSessions = sessionStore.getSessions();
  log(`[SessionStore] Found ${storedSessions.length} stored sessions on activation`);
  for (const s of storedSessions.slice(0, 5)) {
    log(`[SessionStore]   - ${s.sessionId.slice(0, 8)}: "${s.name}" (${s.model}) lastActive=${s.lastActiveAt}`);
  }

  // "What's New" after update (toast + in-panel banner gated by bundled
  // announcements). Existing-install detection reads claui.hasLaunched BEFORE
  // the first-install logic further down can flip it, and treats stored
  // sessions as proof of prior use for installs that predate that key.
  // Isolated in its own try/catch: a failure here must never block activation.
  let whatsNewService: WhatsNewService | null = null;
  try {
    const isExistingInstall =
      context.globalState.get<boolean>('claui.hasLaunched', false) || storedSessions.length > 0;
    whatsNewService = new WhatsNewService(context, log, isExistingInstall);
    context.subscriptions.push(whatsNewService);
  } catch (err) {
    log(`[WhatsNew] Disabled - failed to initialize: ${err instanceof Error ? err.message : String(err)}`);
  }

  // Create prompt history store for cross-session prompt persistence
  const promptHistoryStore = new PromptHistoryStore(context.globalState, context.workspaceState);
  const achievementService = new AchievementService(context.globalState, log);
  const insightAnalyzer = new AchievementInsightAnalyzer(context.globalState);
  insightAnalyzer.setLogger(log);
  insightAnalyzer.setSecrets(context.secrets);
  achievementService.setInsightAnalyzer(insightAnalyzer);
  const githubSyncService = new GitHubSyncService(context.globalState, context.secrets, log);
  achievementService.setSyncService(githubSyncService);
  // Auto-reconnect GitHub if PAT exists in SecretStorage (fire-and-forget)
  void githubSyncService.tryAutoReconnect();

  // Create project analytics store for cross-session dashboard data (workspace-scoped)
  const projectAnalyticsStore = new ProjectAnalyticsStore(context.workspaceState);
  const storedAnalytics = projectAnalyticsStore.getSummaries();
  log(`[ProjectAnalytics] Found ${storedAnalytics.length} stored session summaries on activation`);

  // Create skill generation service (global, cross-session)
  const skillGenService = new SkillGenService(context.globalState);
  skillGenService.setLogger(log);
  skillGenService.setSecrets(context.secrets);
  // SkillDocs / SR-PTD bootstrap. The whole feature is OPT-IN: nothing is
  // installed, injected, or scanned unless the user has explicitly enabled it.
  // `skillGen.enabled` is the master switch; `srPtdAutoInject` additionally
  // gates installing the sr-ptd-skill and injecting the post-task documentation
  // instructions into the project CLAUDE.md. Both default to false.
  const applySkillGenBootstrap = (): void => {
    const cfg = vscode.workspace.getConfiguration('claudeMirror');
    const skillGenEnabled = cfg.get<boolean>('skillGen.enabled', false);
    const srPtdAutoInject = cfg.get<boolean>('srPtdAutoInject', false);

    // Skill-generation pipeline: only scan documents when the master switch is on.
    if (skillGenEnabled) {
      void skillGenService.scanDocuments().then(pending => {
        log(`[SkillGen] Scan: ${pending} pending documents`);
      });
    }

    // SR-PTD documentation mandate (install skill + inject CLAUDE.md instructions):
    // strictly opt-in. Requires both the master switch and srPtdAutoInject.
    if (skillGenEnabled && srPtdAutoInject) {
      void installSkillFiles(context.extensionPath, log);
      const docsDir = cfg.get<string>(
        'skillGen.docsDirectory',
        'C:\\projects\\Skills\\Dev_doc_for_skills'
      );
      void injectClaudeMdInstructions(docsDir, log);
    } else {
      // Disabled (or injection opted out) -> remove any previously injected block
      // so Claude stops being told to generate documentation.
      void removeClaudeMdInstructions(log);
    }
  };

  applySkillGenBootstrap();

  // Re-apply when the user toggles the feature (onboarding decision or settings
  // gear) so opting in/out takes effect immediately without a window reload.
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration(e => {
      if (
        e.affectsConfiguration('claudeMirror.skillGen.enabled') ||
        e.affectsConfiguration('claudeMirror.srPtdAutoInject')
      ) {
        log('[SkillGen] Settings changed, re-applying SkillDocs bootstrap');
        applySkillGenBootstrap();
      }
    })
  );

  // Create global token-usage ratio tracker (shared across all tabs)
  const tokenRatioTracker = new TokenUsageRatioTracker(context.globalState);

  // Create global developer usage reporter (admin usage/cost dashboard).
  // Off by default; only reports after explicit registration + consent.
  const developerUsageReporter = new DeveloperUsageReporter(
    context.globalState,
    context.secrets,
    () => vscode.workspace.getConfiguration('claudeMirror'),
    vscode.env.machineId,
    log,
  );
  developerUsageReporter.startHourlyTimer();
  context.subscriptions.push({ dispose: () => developerUsageReporter.dispose() });

  // Create global skill usage tracker (shared across all tabs)
  const skillsDir = path.join(os.homedir(), '.claude', 'skills');
  const skillUsageTracker = new SkillUsageTracker(skillsDir);
  skillUsageTracker.setLogger(log);
  skillGenService.setSkillUsageTracker(skillUsageTracker);

  // Memory sampler shared across all tabs for the dashboard memory tab.
  // Wired with a CLI-root provider after TabManager exists to avoid a
  // circular constructor dependency.
  const memorySampler = new ProcessMemorySampler();
  memorySampler.setLogger(log);

  // Tab folder/sub-folder store (per-workspace).
  const tabGroupStore = new TabGroupStore(context.workspaceState);

  // Create workstream map manager (per-workspace)
  const workstreamManager = new WorkstreamManager(
    context.workspaceState,
    outputChannel,
    () => {
      const cfg = vscode.workspace.getConfiguration('claudeMirror');
      return cfg.get<string>('cliPath', 'claude');
    },
    () => vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? process.cwd(),
  );

  // Create user portfolio manager (cross-project, uses globalState)
  const portfolioManager = new UserPortfolioManager(context.globalState);
  workstreamManager.setPortfolioManager(portfolioManager);

  // Create Particle Accelerator service (local-only command output compression)
  const particleAcceleratorService = new ParticleAcceleratorService(context, log);
  void particleAcceleratorService.initialize();
  context.subscriptions.push(particleAcceleratorService);

  // Create Secret Protection service (multi-boundary DLP broker)
  const secretProtectionService = new SecretProtectionService(context, log);
  void secretProtectionService.initialize();
  context.subscriptions.push(secretProtectionService);

  // Create Super Particle Accelerator service (blocks AI agents from writing secrets)
  const superParticleAcceleratorService = new SuperParticleAcceleratorService(context);
  void superParticleAcceleratorService.initialize();
  context.subscriptions.push(superParticleAcceleratorService);

  // Create Workspace Access Guard service (filesystem boundary enforcement)
  const workspaceAccessGuardService = new WorkspaceAccessGuardService(context);
  void workspaceAccessGuardService.initialize();
  context.subscriptions.push(workspaceAccessGuardService);

  // Create the tab manager that owns all session tabs
  tabManager = new TabManager(
    context,
    log,
    sessionStore,
    projectAnalyticsStore,
    promptHistoryStore,
    achievementService,
    enableFileLogging ? logDir : null,
    skillGenService,
    tokenRatioTracker,
    skillUsageTracker,
    memorySampler,
    tabGroupStore,
    developerUsageReporter
  );
  memorySampler.setRootProvider(() => tabManager.enumerateCliProcesses());

  // Register commands routed through the tab manager
  registerCommands(context, tabManager, sessionStore, log, logDir, developerUsageReporter);
  registerDiscoverCommand(context, tabManager, log);

  // Register workstream map command
  context.subscriptions.push(
    vscode.commands.registerCommand('claudeMirror.openWorkstreamMap', () => {
      const tab = tabManager.getOrCreateTab();
      tab.reveal();
      tab.postMessage({ type: 'toggleWorkstreamMap', open: true });
      log('Opening Workstream Map');
    })
  );

  // Register portfolio command
  context.subscriptions.push(
    vscode.commands.registerCommand('claudeMirror.openWorkstreamPortfolio', () => {
      const tab = tabManager.getOrCreateTab();
      tab.reveal();
      tab.postMessage({ type: 'toggleWorkstreamPortfolio', open: true });
      log('Opening Workstream Portfolio');
    })
  );

  // Expose workstreamManager to TabManager for message handler access
  tabManager.workstreamManager = workstreamManager;
  // Expose Particle Accelerator service to TabManager for env injection
  tabManager.particleAcceleratorService = particleAcceleratorService;
  // Expose Secret Protection service to TabManager for DLP scanning
  tabManager.secretProtectionService = secretProtectionService;
  // Expose Super Particle Accelerator service for secret write blocking
  tabManager.superParticleAcceleratorService = superParticleAcceleratorService;
  // Expose Workspace Access Guard service for filesystem boundary enforcement
  tabManager.workspaceAccessGuardService = workspaceAccessGuardService;
  // What's New: register tab fan-out, palette + internal commands, and run the
  // post-update check (toast is at-most-once per version across windows).
  if (whatsNewService) {
    try {
      wireWhatsNew(context, whatsNewService, tabManager);
    } catch (err) {
      log(`[WhatsNew] Disabled - failed to wire: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  // Remote Control (Phone & Web): palette commands for the active chat tab
  // (each SessionTab owns its own Remote Control state).
  registerClaudeRemoteCommands(context, tabManager);
  // Propagate settings changes to all existing tabs at runtime
  secretProtectionService.onDidChangeSettings(() => {
    tabManager.refreshSecretProtectionForAllTabs();
  });
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(
      ClaUiSidebarViewProvider.viewType,
      new ClaUiSidebarViewProvider(context, log)
    )
  );

  // Sessions TreeView (folders + tabs). Listens to TabManager + TabGroupStore changes.
  const treeIconStorageDir = path.join(context.globalStorageUri.fsPath, 'tab-group-icons');
  const tabGroupsTreeProvider = new TabGroupsTreeProvider(
    tabManager,
    tabGroupStore,
    sessionStore,
    treeIconStorageDir
  );
  const sessionsTreeView = vscode.window.createTreeView('claudeMirror.sessionsTree', {
    treeDataProvider: tabGroupsTreeProvider,
    showCollapseAll: true,
  });
  context.subscriptions.push(sessionsTreeView);
  context.subscriptions.push(tabManager.onTreeStateChanged(() => tabGroupsTreeProvider.refresh()));

  // Project History TreeView: all conversations on disk for the current project,
  // grouped into collapsible date buckets. Resume/fork commands live in commands.ts
  // (they need account-profile resolution); the view-instance commands are here.
  const projectHistoryProvider = new ProjectHistoryTreeProvider(sessionStore, log);
  const projectHistoryView = vscode.window.createTreeView('claudeMirror.projectHistory', {
    treeDataProvider: projectHistoryProvider,
    showCollapseAll: true,
  });
  const updateHistoryScopeDescription = () => {
    projectHistoryView.description =
      projectHistoryProvider.getScope() === 'all' ? 'All projects' : 'This project';
  };
  updateHistoryScopeDescription();
  context.subscriptions.push(projectHistoryView);
  context.subscriptions.push(
    vscode.commands.registerCommand('claudeMirror.history.refresh', () => {
      projectHistoryProvider.refresh();
    }),
    vscode.commands.registerCommand('claudeMirror.history.toggleScope', () => {
      projectHistoryProvider.toggleScope();
      updateHistoryScopeDescription();
    }),
    vscode.commands.registerCommand('claudeMirror.history.revealFile', (node?: unknown) => {
      const filePath = ProjectHistoryTreeProvider.filePathFromNode(node);
      if (filePath) {
        void vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(filePath));
      }
    }),
    vscode.commands.registerCommand('claudeMirror.history.delete', async (node?: unknown) => {
      const ref = ProjectHistoryTreeProvider.sessionRefFromNode(node);
      if (!ref) {
        return;
      }
      const confirm = await vscode.window.showWarningMessage(
        'Delete this conversation permanently? This removes the session file from disk and cannot be undone.',
        { modal: true },
        'Delete'
      );
      if (confirm !== 'Delete') {
        return;
      }
      try {
        await fs.promises.unlink(ref.filePath);
        await sessionStore.removeSession(ref.sessionId);
        log(`[history.delete] Deleted session file ${ref.filePath}`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(`Failed to delete conversation: ${msg}`);
      }
      projectHistoryProvider.refresh();
    })
  );

  // Refresh the history tree when session files are written on disk (debounced),
  // plus whenever the tab tree changes (session started/ended inside ClaUi).
  let historyRefreshTimer: NodeJS.Timeout | undefined;
  const debouncedHistoryRefresh = () => {
    if (historyRefreshTimer) {
      clearTimeout(historyRefreshTimer);
    }
    historyRefreshTimer = setTimeout(() => projectHistoryProvider.refresh(), 500);
  };
  const historyWatcher = vscode.workspace.createFileSystemWatcher(
    new vscode.RelativePattern(projectHistoryProvider.projectsDir, '**/*.jsonl')
  );
  historyWatcher.onDidCreate(debouncedHistoryRefresh);
  historyWatcher.onDidChange(debouncedHistoryRefresh);
  historyWatcher.onDidDelete(debouncedHistoryRefresh);
  context.subscriptions.push(historyWatcher);
  context.subscriptions.push(tabManager.onTreeStateChanged(() => debouncedHistoryRefresh()));

  // Tab folder + tab focus commands
  registerTabGroupCommands(context, tabManager, tabGroupStore, log);

  // Remote Control (MCP): lets external scripts / MCP clients drive ClaUi.
  // Isolated: a failure here must never block activation.
  try {
    context.subscriptions.push(new RemoteControlService(context, tabManager, sessionStore, tabGroupStore, log));
  } catch (err) {
    log(`[RemoteControl] Disabled - failed to initialize: ${err instanceof Error ? err.message : String(err)}`);
  }

  // Permanent launcher status bar item (always visible)
  const launcherItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 99);
  launcherItem.text = '$(comment-discussion) ClaUI';
  launcherItem.tooltip = 'Open Claude session (Ctrl+Shift+C)';
  launcherItem.command = 'claudeMirror.startSession';
  launcherItem.show();
  context.subscriptions.push(launcherItem);

  // Kill orphaned ClaUi processes from previous sessions that weren't cleaned up
  cleanupOrphanedProcesses(log);

  // Optional: restore open session tabs that were active when VS Code last closed.
  // Runs AFTER orphan cleanup so it can safely reclaim CLI ports/locks.
  // The first-install auto-open only fires if restoration didn't produce any tabs.
  const restoreEnabled = config.get<boolean>('restoreSessionsOnStartup', true);
  const hasLaunched = context.globalState.get<boolean>('claui.hasLaunched', false);

  const runFirstInstallIfNeeded = (restoredCount: number) => {
    if (restoredCount > 0) {
      return;
    }
    if (!hasLaunched) {
      void context.globalState.update('claui.hasLaunched', true);
      log('First install detected - auto-opening ClaUI session');
      void vscode.commands.executeCommand('claudeMirror.startSession');
    }
  };

  if (restoreEnabled) {
    log('[OpenTabsSnapshot] Restore-on-startup enabled; attempting to restore sessions...');
    void tabManager.restoreFromSnapshot().then(
      (restoredCount) => {
        log(`[OpenTabsSnapshot] Restore complete (${restoredCount} tabs)`);
        runFirstInstallIfNeeded(restoredCount);
      },
      (err) => {
        log(`[OpenTabsSnapshot] Restore failed: ${err instanceof Error ? err.message : String(err)}`);
        runFirstInstallIfNeeded(0);
      }
    );
  } else {
    runFirstInstallIfNeeded(0);
  }

  log('Extension activated');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const detail = err instanceof Error && err.stack ? `\n${err.stack}` : '';
    try { log(`ACTIVATION FAILED: ${msg}${detail}`); } catch { /* outputChannel may not exist */ }
    console.error(`[ClaUi] ACTIVATION FAILED: ${msg}${detail}`);
    vscode.window.showErrorMessage(
      `ClaUi failed to activate: ${msg}. Check Output > ClaUi or Developer Tools console for details.`
    );
    context.subscriptions.push(
      vscode.commands.registerCommand('claudeMirror.startSession', () => {
        vscode.window.showErrorMessage(
          `ClaUi failed to activate: ${msg}. Try reloading the window (Ctrl+Shift+P > Reload Window).`
        );
      })
    );
  }
}

export async function deactivate(): Promise<void> {
  log('Extension deactivating...');
  // Returned promise: VS Code waits on it before killing the extension host,
  // ensuring the open-tabs snapshot lands on disk before shutdown.
  await tabManager?.closeAllTabs();
  globalFileLogger?.dispose();
  globalFileLogger = null;
}
