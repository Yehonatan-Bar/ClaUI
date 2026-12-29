# ClaUi - Technical Documentation

## Overview

A VS Code extension that provides a rich chat interface for Claude Code. The extension owns the Claude CLI process and distributes its output to a React-based webview chat UI (Phase 2 will add terminal mirroring).

**Architecture**: Each tab creates its own CLI process (`claude -p --output-format stream-json`), stream parser, and React webview panel. A `TabManager` coordinates multiple independent sessions running in parallel.

```
                   TabManager
                      |
           +----------+----------+
           |                     |
      SessionTab 1          SessionTab 2         ...
      +-----------+         +-----------+
      | Process   |         | Process   |
      | Demux     |         | Demux     |
      | Control   |         | Control   |
      | MsgHandler|         | MsgHandler|
      | Panel     |         | Panel     |
      +-----------+         +-----------+
```

---

## Quick Start

For build instructions, development setup, and contributing: see [DEVELOPMENT.md](DEVELOPMENT.md).

User-facing documentation (features, shortcuts, settings): see [README.md](README.md).

---

## Directory Structure

```
claude-code-mirror/
+-- package.json                          # Extension manifest, commands, settings, Activity Bar views
+-- llms.txt                              # LLM-oriented pointer file (shipped): how AI agents connect to ClaUi
+-- tsconfig.json                         # TypeScript config (ES2022, JSX)
+-- webpack.config.js                     # Multi-target: extension (Node) + webview (browser) + bridge / remote-control / accelerator / SPA / WAG runtimes (Node)
+-- .vscodeignore
+-- dist/                                 # Build output
|   +-- extension.js                      #   Extension host bundle (15 KB)
|   +-- webview.js                        #   React webview bundle (170 KB)
+-- images/
|   +-- claui-activity.svg               # Activity Bar icon for the ClaUi sidebar container
+-- src/
|   +-- extension/                        # Extension host code (Node.js context)
|   |   +-- extension.ts                  #   Activation, creates TabManager + TabGroupStore + TreeView
|   |   +-- commands.ts                   #   VS Code command handlers (routes via TabManager)
|   |   +-- commands/
|   |   |   +-- tabGroupCommands.ts       #   Folder/sub-folder + tab-move commands for the Sessions TreeView
|   |   +-- whatsnew/
|   |   |   +-- announcements.json        #   Bundled What's New catalog (one entry per feature release)
|   |   |   +-- whatsNewLogic.ts          #   Pure eligibility / persisted-state math (unit-tested)
|   |   |   +-- whatsNewCore.ts           #   Orchestration behind injected ports (queue, fan-out, toast routing)
|   |   |   +-- toastReceipt.ts           #   Exclusive receipt file: toast at-most-once across VS Code windows
|   |   |   +-- WhatsNewService.ts        #   VS Code adapter + wireWhatsNew() (commands, TabManager hookup)
|   |   +-- blocked-prompt/               #   Refused prompts (UserPromptSubmit hook): text, suspected fragments, saved file
|   |   |   +-- blockedPromptDetails.ts   #   Per-tab service: details for live blocks and restored history
|   |   |   +-- blockedPromptPublishGate.ts # Pure: keeps details of a replaced session out of the next one
|   |   |   +-- blockedPromptPublisher.ts #   Posts promptBlocked (typed: same tick), binds it to its session, closing result
|   |   |   +-- blockedPromptRecovery.ts  #   Pure: text of a refused automatic prompt from the session file's queue records
|   |   |   +-- sessionNoticeScanner.ts   #   Streams a live session file through the recovery index
|   |   |   +-- blockedPromptSuspects.ts  #   Local guesses at the sensitive fragment, with context
|   |   |   +-- blockedPromptFile.ts      #   Refused-text file: write, reuse, 30-day pruning, path guard
|   |   +-- claude-remote/                #   Remote Control (Phone & Web): share a chat tab's own session with claude.ai/code
|   |   |   +-- tabRemoteControl.ts       #   Pure per-tab state machine (serialized enable/disable, reattach, recovery)
|   |   |   +-- claudeRemoteLogic.ts      #   Pure: link validation, response parsing, session title
|   |   |   +-- claudeRemoteCommands.ts   #   Consent modal, open/copy link, palette commands on the active tab
|   |   +-- views/
|   |   |   +-- TabGroupsTreeProvider.ts  #   Sidebar TreeView (folders + tabs + summary tooltips)
|   |   |   +-- ProjectHistoryTreeProvider.ts # Sidebar TreeView: all on-disk history for the project, grouped by date
|   |   +-- sidebar/
|   |   |   +-- ClaUiSidebarViewProvider.ts #   Activity Bar sidebar launcher (WebviewViewProvider)
|   |   +-- process/
|   |   |   +-- ClaudeProcessManager.ts   #   Spawns and manages CLI process
|   |   |   +-- CodexCliDetector.ts        #  Shared Codex CLI detection, probing & candidate scoring
|   |   |   +-- CodexExecProcessManager.ts #  Spawns and manages Codex exec processes
|   |   |   +-- codexExecArgs.ts           #  Pure `codex exec` / `exec resume` argv builder (always --skip-git-repo-check)
|   |   |   +-- CodexExecDemux.ts          #  Codex JSONL -> internal events (fatal `error` vs non-fatal `warning`)
|   |   |   +-- codexErrorText.ts          #  Readable Codex failure text (JSON error unwrap, tracing-line filter, outdated-CLI hint)
|   |   |   +-- codexModelCache.ts         #  Reads ~/.codex/models_cache.json (shared by both handlers)
|   |   |   +-- envUtils.ts               #   Shared env sanitization & API key management
|   |   |   +-- gitConfigEnv.ts           #   Restores GIT_CONFIG_VALUE_<i> dropped from a Codex-launched VS Code (run once in activate)
|   |   |   +-- killTree.ts              #   Shared cross-platform process tree kill utility
|   |   |   +-- orphanCleanup.ts         #   Startup cleanup of orphaned ClaUi processes
|   |   |   +-- spawnCli.ts              #   cross-spawn wrapper preserving exact Codex argv through Windows .cmd shims
|   |   |   +-- ProcessMemorySampler.ts   #   Samples VS Code/extension-host/CLI process memory for the dashboard Memory tab
|   |   |   +-- usageLimitParser.ts      #   Parses usage-limit + session-limit banner errors into reset timestamps
|   |   |   +-- promptBlock.ts           #   Detects prompts refused by a UserPromptSubmit hook (live events + session-file entries)
|   |   |   +-- StreamDemux.ts            #   Parses JSON lines, routes events
|   |   |   +-- ControlProtocol.ts        #   Higher-level command API
|   |   +-- webview/
|   |   |   +-- WebviewProvider.ts        #   buildWebviewHtml() utility + legacy class
|   |   |   +-- MessageHandler.ts         #   postMessage bridge (uses WebviewBridge interface, broadcasts checkpoint state/reset)
|   |   |   +-- CodexMessageHandler.ts    #   Codex bridge, including Workstream Map/Portfolio message routing
|   |   |   +-- HtmlPreviewPanel.ts       #   Opens HTML code blocks as rendered preview tabs
|   |   |   +-- droppedFiles.ts           #   Shift+drop files: VS Code drag URIs to paths, OS drops matched to originals, temp-copy fallback
|   |   |   +-- explorerSelection.ts      #   Windows: File Explorer / Desktop selection via Shell.Application COM (original paths of OS drops)
|   |   +-- session/
|   |   |   +-- SessionTab.ts             #   Per-tab bundle (process+demux+panel+handler)
|   |   |   +-- TabManager.ts             #   Manages all tabs, tracks active tab
|   |   |   +-- tabSpawnModel.ts          #   Pure per-tab spawn-model resolution + reload-restore rule (picker == running model)
|   |   |   +-- modelSwitchPlan.ts        #   Pure plan for a model switch: resume / re-fork / fresh / on wake (keeps the conversation)
|   |   |   +-- SessionNamer.ts           #   Auto-generates tab names via Haiku
|   |   |   +-- CodexSessionNamer.ts      #   Auto-generates Codex tab names via one-shot codex exec
|   |   |   +-- ActivitySummarizer.ts     #   Periodic tool activity summary via Haiku
|   |   |   +-- VisualProgressProcessor.ts #  VPM card generator: tool events -> visual cards + Haiku AI descriptions
|   |   |   +-- AdventureInterpreter.ts  #   Converts TurnRecords to AdventureBeats (dungeon crawler)
|   |   |   +-- MessageTranslator.ts      #   Translates assistant messages to Hebrew via Sonnet CLI call
|   |   |   +-- FileLogger.ts             #   Per-session file logging with rotation and rename
|   |   |   +-- SessionStore.ts           #   Persists session metadata in globalState (incl. end-of-session summary)
|   |   |   +-- SessionSummarizer.ts      #   End-of-session summary via Haiku (Codex low-reasoning fallback)
|   |   |   +-- CompactSessionService.ts  #   "Compact Session": summarize a session into a continuation prompt (AI + heuristic fallback)
|   |   |   +-- TabGroupStore.ts          #   Memento-backed CRUD for tab folders/sub-folders + collapse state (workspaceState)
|   |   |   +-- tabOrdering.ts            #   Pure sibling-order planner for grouped rail moves (unit-tested)
|   |   |   +-- TabAttentionTracker.ts    #   Pure per-tab unread-dot state (finished turn = blue, waiting for an answer = red; unit-tested)
|   |   |   +-- tabIcon.ts                #   Native tab icon SVG (tab color, sleeping, unread-dot badge) + per-variant icon files
|   |   |   +-- OpenTabsSnapshot.ts       #   Persists list of open tabs per-workspace for restore-on-startup (groupId/orderInGroup/lastFocusedAt/lastActivityAt/tabOrder/hibernated)
|   |   |   +-- hibernation/
|   |   |   |   +-- HibernationPlanner.ts #   Pure eligibility planner for light/deep tab hibernation (unit-tested)
|   |   |   +-- ProjectAnalyticsStore.ts  #   Persists SessionSummary in workspaceState (per-project)
|   |   |   +-- ConversationReader.ts     #   Reads conversation history (with original message timestamps) from Claude's session JSONL files
|   |   |   +-- PromptHistoryStore.ts     #   Persists prompt history (project + global scope)
|   |   |   +-- TurnAnalyzer.ts           #   Semantic turn analysis via Claude (mood, task type, outcome)
|   |   |   +-- PromptEnhancer.ts         #   AI-powered prompt rewriting via one-shot CLI call
|   |   |   +-- PromptTranslator.ts       #   Prompt-to-English translation via one-shot CLI call
|   |   |   +-- TokenUsageRatioTracker.ts #   Correlates token consumption with usage % (per-model + global, persisted)
|   |   |   +-- SessionDiscovery.ts       #   Discover all Claude sessions from ~/.claude/projects/ filesystem
|   |   |   +-- ChatSearchService.ts      #   Cross-session text search via raw JSONL string matching
|   |   |   +-- CheckpointManager.ts      #   Per-session file change checkpoint for revert/redo
|   |   |   +-- SessionTruncator.ts       #   Truncates Claude JSONL for forked sessions (reduces API context)
|   |   |   +-- CodexSessionTruncator.ts  #   Isolated-branch Codex fork: truncated rollout copy under a new thread id
|   |   |   +-- sessionPathResolver.ts    #   Shared utility to find session JSONL files
|   |   +-- usage/                        #   Developer usage reporting for admin cost dashboard
|   |   |   +-- DeveloperUsageReporter.ts #   Hourly usage reporting: token accumulation, consent, registration, delta computation
|   |   |   +-- promptLengthPriceTiers.ts #   Prompt-length price tiers (Haiku 5.5 turns over 100K -> "-over-100k" price key)
|   |   |   +-- UsageReportClient.ts      #   HTTP(S) client for register + report endpoints
|   |   +-- multiparticipant/              #   Multi-participant shared session (Phase 0-2, Tracks A-D)
|   |   |   +-- MultiParticipantProtocol.ts #  Client-server WebSocket message types, including A2A/typing/file/rename contracts
|   |   |   +-- MultiParticipantClient.ts  #   WebSocket client connecting to coordination server
|   |   |   +-- FileChangeTracker.ts       #   Tracks agent file changes via tool-use events (Claude) and snapshot diffs (Codex)
|   |   |   +-- HeadlessAgentRunner.ts     #   Drives local Claude/Codex agent without a webview, integrates FileChangeTracker
|   |   |   +-- AgentBridge.ts             #   Connects server deliverPrompt/cancelAgent commands to local agent, reports file changes
|   |   |   +-- MultiParticipantSessionTab.ts # Shared UI tab with activity indicators, approval banners, conflict warnings
|   |   +-- terminal/                     #   Phase 2 stubs
|   |   +-- feedback/
|   |   |   +-- FormspreeService.ts      #   Formspree.io feedback submission (text + file attachments)
|   |   |   +-- BugReportService.ts      #   Bug report lifecycle: auto-collect, AI chat, feature-context snapshots, ZIP packaging, submission
|   |   |   +-- DiagnosticsCollector.ts  #   Collects system/environment info + recent logs
|   |   |   +-- BugReportTypes.ts        #   Shared WebviewBridge interface (avoids circular imports)
|   |   +-- mcp/
|   |   |   +-- McpCliService.ts         #   One-shot `claude mcp` wrapper using execFile + arg arrays only
|   |   |   +-- McpConfigService.ts      #   Reads file-backed MCP config and CLI fallback discovery
|   |   |   +-- McpRegistryService.ts    #   Merges runtime truth, config truth, and restart drift into UI inventory
|   |   |   +-- McpTemplateCatalog.ts    #   Curated MCP templates with Windows-safe defaults
|   |   |   +-- McpSecretsService.ts     #   SecretStorage registry for MCP placeholders + process env injection
|   |   +-- remote-control/              #   Remote Control (MCP): external scripts / MCP clients drive ClaUi
|   |   |   +-- RemoteControlService.ts  #   Lifecycle, settings, instance record, runtime install, setup quick pick, status bar
|   |   |   +-- RemoteControlToolHandlers.ts # Every tool's implementation (validation + access check, hybrid host API / UI dispatch)
|   |   |   +-- RemoteControlTap.ts      #   Process-wide in/out observation point called by every tab class (Remote Control listener + always-on observers)
|   |   |   +-- uiActionCatalog.generated.json # Generated list of all UI actions/events (scripts/generate-remote-control-catalog.js)
|   |   |   +-- core/                    #   Pure modules (no vscode): HTTP server, EventLog, TabStateTracker, TurnWaiter, accessPolicy, argValidator, payload/content helpers, blockedPromptRedaction
|   |   +-- auth/
|   |   |   +-- AuthManager.ts           #   Claude CLI auth status/login/logout helpers
|   |   +-- skillgen/
|   |   |   +-- SkillGenStore.ts          #   Document ledger persistence (globalState)
|   |   |   +-- SkillGenService.ts        #   Main orchestrator (scan, preflight, lock, pipeline, dedup, install)
|   |   |   +-- PhaseOrchestrator.ts      #   Phase-by-phase pipeline execution (replaces PythonPipelineRunner)
|   |   |   +-- ClaudeCliCaller.ts        #   Shared one-shot Claude CLI utility for AI phases
|   |   |   +-- DeduplicationEngine.ts    #   3-tier dedup (traceability, metadata similarity, AI placeholder)
|   |   |   +-- SkillInstaller.ts         #   Atomic skill installation with backup/rollback
|   |   |   +-- SrPtdBootstrap.ts         #   Auto-install SR-PTD skill + inject CLAUDE.md instructions
|   |   |   +-- phases/
|   |   |   |   +-- types.ts              #   Shared types (PhaseId, PhaseResult, progress ranges)
|   |   |   |   +-- PythonPhaseRunner.ts  #   Runs non-AI Python scripts (B, C.0-C.1, C.5, sanity)
|   |   |   |   +-- PhaseC2TagEnrichment.ts      #   AI tag enrichment via Claude CLI
|   |   |   |   +-- PhaseC3IncrementalClustering.ts  #   AI incremental clustering via Claude CLI
|   |   |   |   +-- PhaseC4CrossBucketMerge.ts       #   AI cross-bucket merging via Claude CLI
|   |   |   |   +-- PhaseDSkillSynthesis.ts          #   AI skill synthesis via Claude CLI (parallelized)
|   |   +-- teams/
|   |   |   +-- TeamTypes.ts             #   Core types (AgentStatus, TeamMember, TeamConfig, TeamTask, InboxMessage, TeamStateSnapshot)
|   |   |   +-- TeamDetector.ts          #   Scans ContentBlock[] for TeamCreate/TeamDelete tool_use
|   |   |   +-- TeamWatcher.ts           #   File watcher for ~/.claude/teams/ and ~/.claude/tasks/ (EventEmitter, polling fallback)
|   |   |   +-- TeamActions.ts           #   Write operations: sendMessage, createTask, updateTask, shutdownAgent
|   |   +-- achievements/
|   |   |   +-- AchievementCatalog.ts     #   30 achievement definitions, 7 categories
|   |   |   +-- AchievementStore.ts       #   Persistence via VS Code globalState (8 counters, 15 levels)
|   |   |   +-- AchievementEngine.ts      #   Game logic (files, languages, error cycles, goals)
|   |   |   +-- AchievementService.ts     #   Lifecycle bridge, streaks, tiers, AI insight wiring, GitHub auto-sync
|   |   |   +-- AchievementInsightAnalyzer.ts #  Sonnet CLI spawn for session analysis (once/day)
|   |   |   +-- GitHubSyncService.ts     #   GitHub PAT auth (SecretStorage), Gist CRUD, friend lookup, badge generation, auto-reconnect
|   |   +-- workstream/
|   |   |   +-- WorkstreamManager.ts      #   Main orchestrator: classification pipeline, user edits, resume state
|   |   |   +-- WorkstreamStore.ts        #   Persistence layer (workspaceState) with schema migration + cap limits
|   |   |   +-- WorkstreamSnapshotStore.ts #  Snapshot capture/diff for Resume View
|   |   |   +-- WorkstreamClassifier.ts   #   Heuristic pre-clustering + Sonnet classification
|   |   |   +-- StationExtractor.ts       #   Sonnet-based station extraction (1-5 per session)
|   |   |   +-- CurrentStateSynthesizer.ts #  Project + per-workstream current state via Sonnet
|   |   |   +-- ResumeStateBuilder.ts     #   Builds resume state by comparing snapshots
|   |   |   +-- PlanRealityAnalyzer.ts    #   Plan vs actual work comparison via Sonnet
|   |   |   +-- WorkstreamNLEditor.ts     #   Natural language map editing (pattern + Sonnet fallback)
|   |   |   +-- WorkstreamImportanceScorer.ts #  Composite importance/attention scoring
|   |   |   +-- SessionBackfiller.ts      #   Enriches existing sessions with workstream fields
|   |   |   +-- GitCommitIngestor.ts     #   Discovers orphan git commits and creates synthetic sessions
|   |   |   +-- FileTracker.ts            #   Captures file/git signals from tool events
|   |   |   +-- ExternalWorkFolderIngestor.ts # Explicit folder import for external docs as workstreams
|   |   |   +-- UserPortfolioStore.ts     #   Cross-project portfolio persistence (globalState, max 30 projects)
|   |   |   +-- UserPortfolioManager.ts   #   Portfolio orchestrator: health scoring, resume algorithm, path validation
|   |   +-- particle-accelerator/
|   |   |   +-- ParticleAcceleratorTypes.ts        #   Shared types, version constants, settings interface
|   |   |   +-- ParticleAcceleratorSettings.ts     #   VS Code settings reader (claudeMirror.particleAccelerator.*)
|   |   |   +-- ParticleAcceleratorService.ts      #   Top-level service (lifecycle, initialization, disposal)
|   |   |   +-- ParticleAcceleratorInstaller.ts    #   Runtime directory setup, launcher script generation
|   |   |   +-- ParticleAcceleratorEnvBuilder.ts   #   Agent env var injection (PATH prepend, CLAUI_PARTICLE_ACCELERATOR_*)
|   |   |   +-- ParticleAcceleratorContextStore.ts #   Per-tab context JSON files (atomic writes)
|   |   |   +-- ParticleAcceleratorTraceReader.ts  #   Trace reading, aggregation, 3-tier retention cleanup
|   |   |   +-- ParticleAcceleratorDailyReportGenerator.ts # Idempotent daily aggregate reports
|   |   |   +-- ParticleAcceleratorHookManager.ts  #   Install/uninstall Claude & Codex hooks (Bash matcher for PA + mcp__* matcher for Secret Protection)
|   |   +-- super-particle-accelerator/
|   |   |   +-- SuperParticleAcceleratorService.ts  #   Top-level SPA service (lifecycle, hook install, env builder, exceptions)
|   |   |   +-- SuperParticleAcceleratorHookManager.ts # Install/uninstall SPA hooks (PreToolUse/PermissionRequest/PostToolUse/Stop) for Claude & Codex
|   |   |   +-- SuperParticleAcceleratorSettings.ts #   VS Code settings reader (claudeMirror.superParticleAccelerator.*)
|   |   |   +-- SuperParticleAcceleratorEnvBuilder.ts # CLAUI_SPA_* env var builder
|   |   |   +-- SuperParticleAcceleratorAuditReader.ts # JSONL audit event reader
|   |   |   +-- SpaExceptionStore.ts               #   Exception CRUD with atomic writes
|   |   +-- workspace-access-guard/
|   |   |   +-- WorkspaceAccessGuardService.ts    #   Top-level WAG service (lifecycle, hook install, env builder, policy/audit API)
|   |   |   +-- WorkspaceAccessGuardHookManager.ts # Installs Claude/Codex WAG hooks before SPA/PA hooks
|   |   |   +-- WorkspaceAccessGuardSettings.ts   #   VS Code settings reader (claudeMirror.workspaceAccessGuard.*)
|   |   |   +-- WorkspaceAccessGuardEnvBuilder.ts # CLAUI_WORKSPACE_ACCESS_GUARD_* env var builder
|   |   |   +-- WorkspaceAccessGuardAuditReader.ts # JSONL audit event reader
|   |   |   +-- UserAllowedRootsStore.ts          #   Atomic user-approved root persistence
|   |   |   +-- OrgPolicyLoader.ts                #   Organization policy loader/watcher with built-in fallback
|   |   +-- secret-protection/
|   |   |   +-- SecretProtectionSettings.ts        #   VS Code settings reader (claudeMirror.secretProtection.*)
|   |   |   +-- SecretProtectionService.ts         #   Top-level DLP service (lifecycle, broker creation, settings watcher, audit/report API)
|   |   |   +-- SecretProtectionBroker.ts          #   Central DLP orchestrator (boundary-specific scan methods, fail-closed)
|   |   |   +-- guards/
|   |   |       +-- SafePersistenceGuard.ts        #   Wraps trace/log writes through persistence boundary scanning
|   |   +-- types/
|   |       +-- stream-json.ts            #   CLI protocol type definitions
|   |       +-- webview-messages.ts       #   postMessage contract, including future multi-participant React `mp*` messages
|   |       +-- workstreamTypes.ts        #   Workstream map data model (enums, interfaces, constants)
|   +-- server/                           # Shared server-side modules used by hook/enforcement code
|   |   +-- Codex.ts                      #   Codex DLP instruction builder for redaction metadata handling
|   |   +-- enforcement/
|   |       +-- ApprovalEngine.ts         #   DLP approval/allow/block decision wrapper for enforced boundaries
|   |       +-- ExceptionStore.ts         #   JSON-backed temporary DLP exception store
|   +-- remote-control-shared/            # Remote Control contract shared by extension + runtime (protocol, toolCatalog, mcpProtocol, instanceRegistry, httpClient, runtimeInstaller, pythonClient, sessionConnectionGuide)
|   +-- remote-control-runtime/           # Remote Control stdio MCP server, CLI (incl. agent setup commands) and Node client library (webpack target -> dist/remote-control-runtime/{mcp-server,cli,client}.js)
|   +-- particle-accelerator-runtime/               # Standalone CLI runner (separate webpack target, no VS Code deps)
|   |   +-- cli.ts                        #   claui-run entry point (decode, execute, redact, filter, trace)
|   |   +-- SecretRedactor.ts             #   Env-value scanning + regex rules, fail-closed
|   |   +-- CommandEligibility.ts         #   Allow/deny list, pipeline detection, command family classification
|   |   +-- CommandTraceWriter.ts         #   Atomic trace file writing
|   |   +-- executeShellCommand.ts        #   Shell spawn with byte caps, signal forwarding, Windows taskkill
|   |   +-- NoNetworkGuard.ts             #   Blocks fetch/http/https/net/dgram at require level
|   |   +-- filters/
|   |   |   +-- OutputFilterRegistry.ts   #   Filter registry, token estimation, output header builder
|   |   |   +-- filterUtils.ts            #   Shared ANSI/budget/line-classification utilities
|   |   |   +-- DeclarativeFilter.ts      #   Data-driven filter engine processing DeclarativeFilterDefinition[]
|   |   |   +-- builtinDefinitions.ts     #   55 built-in filter definitions (Docker, Go, Rust, K8s, etc.)
|   |   |   +-- GitSemanticFilter.ts      #   Semantic filter for git diff/log/status/show/branch/blame
|   |   |   +-- UserFilterLoader.ts       #   Loads user-defined filters from .claui/filters.json
|   |   |   +-- GenericFilter.ts          #   Fallback: ANSI strip, dedup, head/tail, budget caps
|   |   |   +-- JavaScriptPackageFilter.ts #  npm/pnpm/yarn/bun output compression
|   |   |   +-- PytestFilter.ts           #   pytest output compression (preserves failures/tracebacks)
|   |   |   +-- JestVitestFilter.ts       #   jest/vitest output compression
|   |   |   +-- TypeScriptFilter.ts       #   tsc diagnostic grouping and capping
|   |   |   +-- EslintFilter.ts           #   eslint issue grouping and capping
|   |   +-- hooks/
|   |       +-- claudePreToolUse.ts       #   Claude pre-tool-use hook (rewrites Bash to claui-run, scans MCP tool args)
|   |       +-- codexPreToolUse.ts        #   Codex pre-tool-use hook (deny + retry pattern, scans MCP tool args)
|   +-- super-particle-accelerator-runtime/ # SPA hook scripts (separate webpack target, no VS Code deps)
|   |   +-- SecretWritePolicyEngine.ts    #   Deny-first waterfall policy (5 gates)
|   |   +-- PathClassifier.ts            #   File path -> risk level classification
|   |   +-- SecretScanner.ts             #   Secret detection with safe redaction
|   |   +-- GitStateScanner.ts           #   Git diff/staged/unstaged/untracked + isGitIgnored
|   |   +-- AuditWriter.ts              #   JSONL audit files
|   |   +-- ExceptionLoader.ts          #   Exception persistence + consumeMany
|   |   +-- BaselineStore.ts            #   Per-session baseline for Stop dedup
|   |   +-- hooks/
|   |       +-- claudeSuperParticleAccelerator.ts # Claude SPA hook (PreToolUse/PostToolUse/Stop)
|   |       +-- codexSuperParticleAccelerator.ts  # Codex SPA hook (PreToolUse/PermissionRequest/PostToolUse/Stop)
|   +-- workspace-access-guard-runtime/ # WAG hook scripts (separate webpack target, no VS Code deps)
|   |   +-- PathNormalizer.ts            #   Windows/Git Bash/WSL/env/tilde/relative path normalization + containment
|   |   +-- CommandPathExtractor.ts      #   Shell command tokenizer and path/access-kind extractor
|   |   +-- ToolPathExtractor.ts         #   Direct tool/MCP path extraction
|   |   +-- PathPolicyEngine.ts          #   User allowed roots + org denied roots policy evaluation
|   |   +-- AuditWriter.ts               #   WAG JSONL audit writer
|   |   +-- defaultOrgPolicy.ts          #   Built-in Windows enterprise denied-root policy
|   |   +-- hooks/
|   |       +-- claudeWorkspaceAccessGuard.ts # Claude WAG hook (PreToolUse)
|   |       +-- codexWorkspaceAccessGuard.ts  # Codex WAG hook (PreToolUse/PermissionRequest)
|   +-- shared/                           # Cross-boundary modules (imported by both extension and runtime)
|   |   +-- audit/
|   |       +-- AuditStore.ts             #   Date-partitioned JSONL audit backend with filters, stats, retention cleanup
|   |       +-- AuditEventWriter.ts       #   Audit writer facade over AuditStore
|   |       +-- ComplianceReporter.ts     #   SOC 2 / GDPR evidence report generator from audit events
|   |   +-- workspace-access-guard/
|   |       +-- types.ts                  #   WAG decisions, settings, policy, status, audit, and hook types
|   |   +-- secret-protection/
|   |       +-- types.ts                  #   Core DLP types: DlpEvent, DlpDestination, DlpFinding, RedactionToken, PolicyConfig, etc.
|   |       +-- policySchema.ts           #   Policy loader + validator (.claui/secret-protection.policy.json)
|   |       +-- PolicyEngine.ts           #   Destination-aware decision matrix (finding x destination -> action), mode-aware, exception-checking
|   |       +-- RedactionEngine.ts        #   Structured token replacement with overlap-by-severity, streaming chunked mode, deferred-findings flush
|   |       +-- CommandRiskClassifier.ts   #   Command risk classification (16 classes, cross-pipe obfuscation, integrates CommandEligibility)
|   |       +-- AuditEventWriter.ts       #   Compatibility re-export for the shared audit writer
|   |       +-- DestinationClassifier.ts  #   Boundary -> DlpDestination mapping with trust tier resolution
|   |       +-- scanners/
|   |       |   +-- types.ts              #   Scanner interfaces: ISecretScanner, ScanContext, ScanResult
|   |       |   +-- EnvValueScanner.ts    #   Env KEY=VALUE scanning with HMAC tokens
|   |       |   +-- RegexRuleScanner.ts   #   Provider token regexes (14 built-in + rule pack rules, pattern-source dedup)
|   |       |   +-- EntropyScanner.ts     #   Shannon entropy scanner (opt-in)
|   |       |   +-- PathSensitivityClassifier.ts #  File path sensitivity (6 finders: absolute, tilde, relative, dot-prefixed, bare ext, specific names)
|   |       |   +-- StructuredPayloadScanner.ts  #  JSON/YAML sensitive key detection
|   |       |   +-- PiiAndInternalTopologyScanner.ts # Email, RFC 1918 IPs, internal hostnames
|   |       |   +-- CompositeSecretScanner.ts    #  Orchestrator: all 10 scanners (6 core + 4 boundary-specific) + dedup + perf budget
|   |       +-- scanners/ (boundary-specific, registered in CompositeSecretScanner)
|   |       |   +-- ../../../extension/scanners/ExtensionOutboundScanner.ts  #  Extension->webview: passwords, conn strings, stack traces, auth headers (gated by scanTerminalOutput)
|   |       |   +-- ../../../webview/scanners/WebviewOutboundScanner.ts      #  Webview->server: pasted API keys, private keys, JWTs, webhooks (gated by scanPrompts)
|   |       |   +-- ../../../server/scanners/ServerOutboundScanner.ts        #  Server->external: DB creds, URL tokens, PII, cert material (gated by scanMcp)
|   |       |   +-- ../../scanners/GitPublicationScanner.ts                  #  Git: sensitive files (incl. binary) + secrets in added lines (gated by scanGitPublication)
|   |       +-- rules/
|   |           +-- types.ts              #   Rule pack schema: RulePackDefinition, RuleDefinition (with type?: FindingType)
|   |           +-- index.ts              #   Registry: getRulePack(), getAllRulePacks(), getEnabledRulePacks()
|   |           +-- cloud/               #   AWS (4 rules), GCP (3), Azure (3)
|   |           +-- providers/           #   GitHub (4), OpenAI (2), Anthropic (1), Slack (4), Stripe (3)
|   |           +-- vcs/                 #   Git credentials (2)
|   |           +-- files/               #   Protected file paths (8)
|   |           +-- pii/                 #   Email, phone, SSN (3)
|   |           +-- topology/            #   Internal IPs, hostnames (4)
|   |           +-- commands/            #   Exfiltration patterns (4)
|   +-- webview/                          # React webview code (browser context)
|       +-- index.tsx                     #   React entry point
|       +-- App.tsx                       #   Main app with welcome/chat/status (StatusBar extracted to components/StatusBar/)
|       +-- tabNav.ts                     #   Pure grouped-rail tree builder (dedup/orphan/cycle-hardened, unit-tested) + unread-dot labels/roll-up
|       +-- assets/                       #   Small images inlined as data: URIs (webpack asset/inline for *.png)
|       |   +-- lime-icon.png             #   Remote Control button icon (transparent 64px, from images/Lime.jpeg)
|       |   +-- assets.d.ts               #   `declare module '*.png'` (default export = data URI)
|       +-- state/store.ts               #   Zustand state management, including DLP status/audit/compliance UI state
|       +-- store/
|       |   +-- auditSlice.ts             #   Audit panel state helpers and last-event tracking
|       |   +-- dlpSettingsSlice.ts       #   Secret Protection settings/status defaults for webview state
|       +-- panels/
|       |   +-- OutboundManifestPanel.ts  #   Pure manifest preview builder for guarded boundaries and latest decision
|       +-- hooks/
|       |   +-- useClaudeStream.ts        #   postMessage event dispatcher
|       |   +-- useRtlDetection.ts        #   detectRtl() / resolveDir() - RTL auto-detection (per-message LTR override lives in Zustand messageForcedLtr Set)
|       |   +-- useFileMention.ts         #   @ file mention trigger detection, debounced search, popup state
|       |   +-- useFileDrop.ts            #   Shift+drag file drop onto the panel: drag tracking, overlay, payload extraction
|       |   +-- useSlashCommand.ts        #   / slash command trigger detection, synchronous filtering, popup state
|       |   +-- useStatusBarCollapse.ts  #   3-stage responsive layout hook for grouped StatusBar (full/compact/minimal) + progressive right-side collapse (clock/MCP/usage)
|       |   +-- useOutsideClick.ts      #   Centralized outside-click manager for all dropdowns/popovers
|       +-- components/
|       |   +-- StatusBadge.tsx           #   Shared compact status badge primitive
|       |   +-- SecretProtectionStatusBadge.tsx # StatusBar DLP badge and audit/settings panel launcher
|       |   +-- SettingsPanel.tsx         #   Secret Protection settings/audit/manifest overlay
|       |   +-- AuditLogPanel.tsx         #   Interactive audit log and compliance evidence viewer
|       |   +-- ChatView/
|       |   |   +-- MessageList.tsx       #   Scrollable message list with scroll-to-bottom button, checkpoint dispatch, interleaved compact dividers
|       |   |   +-- BlockedPromptDetails.tsx #  Blocked prompt: refused text, file link, suspected fragments, origin chip
|       |   |   +-- MessageBubble.tsx     #   Single message with content blocks and per-turn checkpoint revert/redo affordances
|       |   |   +-- CompactDivider.tsx    #   Inline "Compacting context…" / "Context compacted" divider (manual /compact + CLI auto-compact)
|       |   |   +-- StreamingText.tsx     #   In-progress text with cursor
|       |   |   +-- ToolUseBlock.tsx      #   Tool use display (collapsible, plan-aware, TodoWrite visual card, agent/team delegation)
|       |   |   +-- AgentSpawnBlock.tsx  #   Inline agent spawn card with type badge, status dot, collapsible prompt/result
|       |   |   +-- AgentHierarchyBlock.tsx # Nested sub-agent tree visualization with connector lines
|       |   |   +-- TeamInlineWidget.tsx #   Compact inline team card with member status dots
|       |   |   +-- PlanApprovalBar.tsx  #   CLI-matching plan approval (4 options: clear+bypass, bypass, manual, feedback) or question UI (option buttons + custom answer; height-capped, question list scrolls, Submit stays pinned)
|       |   |   +-- PromptHistoryPanel.tsx #  3-tab prompt history overlay (session/project/global)
|       |   |   +-- VisualProgress/
|       |   |   |   +-- VisualProgressView.tsx  #  VPM container with auto-scroll card timeline
|       |   |   |   +-- ProgressCard.tsx        #  Individual VPM card with character SVG, descriptions, meta
|       |   |   |   +-- characters/             #  10 animated SVG character components + index.ts (colors, labels, maps)
|       |   |   +-- CodeBlock.tsx         #   Syntax block with copy + HTML preview button
|       |   |   +-- MarkdownContent.tsx  #   Markdown rendering with sanitization and link detection
|       |   |   +-- filePathLinks.tsx   #   Clickable file path and URL detection and rendering
|       |   +-- InputArea/
|       |   |   +-- InputArea.tsx         #   Text input with RTL, Ctrl+Enter, clear session, interrupt/steer, usage-limit queue mode, scheduled messages, image paste, @ file mentions, / slash commands, ultrathink button, prompt navigation arrows
|       |   |   +-- FileMentionPopup.tsx  #   Autocomplete popup for @ file mentions
|       |   |   +-- SlashCommandPopup.tsx #   Inline autocomplete popup for / slash commands
|       |   |   +-- SlashCommandBrowser.tsx # Full grouped/searchable modal of all slash commands
|       |   |   +-- SessionConnectionInfoButton.tsx # "!" above the prompt enhancer: this tab's Remote Control connection card + Copy guide
|       |   |   +-- GitPushPanel.tsx      #   Config panel for git push (status, ask Claude to configure)
|       |   |   +-- CustomSnippetPanel.tsx #  Config panel for the custom snippet button (text, Save, Clear)
|       |   |   +-- CodexConsultPanel.tsx #   Input panel for Codex GPT expert consultation
|       |   +-- ModelSelector/
|       |   |   +-- ModelSelector.tsx          #   Claude model menu: Default, Fable 5.2, Opus 5.6/5.5, Sonnet 5.6/5.5, Haiku 5.5; collapsible "More models" (Mythos, Fable 5.1/5, Opus 5/4.x, Sonnet 5/4.x, Haiku 4.5)
|       |   |   +-- ClaudeEffortSelector.tsx   #   Claude thinking effort dropdown (Low/Medium/High/XHigh/Max)
|       |   |   +-- ClaudeFastModeSelector.tsx  #   Claude Speed dropdown (Default / Fast, Fable 5.2 + Mythos 5.2 + Opus 5.5/5; not Opus 5.6)
|       |   |   +-- CodexModelSelector.tsx     #   Codex model dropdown (dynamic cache + fallback options)
|       |   |   +-- CodexReasoningEffortSelector.tsx # Codex reasoning effort dropdown
|       |   |   +-- CodexServiceTierSelector.tsx # Codex Speed dropdown (Default / Fast)
|       |   +-- PermissionModeSelector/
|       |   |   +-- PermissionModeSelector.tsx #   Full Access / Supervised mode toggle
|       |   +-- Vitals/
|       |   |   +-- SessionTimeline.tsx  #   Vertical color-coded turn minimap
|       |   |   +-- WeatherWidget.tsx    #   Animated weather mood icon
|       |   |   +-- VitalsContainer.tsx  #   Conditional wrapper for weather widget
|       |   |   +-- AdventureWidget.tsx  #   Pixel-art dungeon crawler canvas wrapper
|       |   |   +-- VitalsInfoPanel.tsx  #   Info panel with explanations + toggles
|       |   |   +-- adventure/           #   Dungeon crawler engine
|       |   |       +-- types.ts         #     AdventureBeat, RoomType, AdventureConfig
|       |   |       +-- sprites.ts       #     Palette, 4x4 mini sprites, drawSprite()
|       |   |       +-- dungeon.ts       #     Maze class: generation, BFS, wall rendering, camera
|       |   |       +-- AdventureEngine.ts #   State machine, animation loop, renderer
|       |   +-- Achievements/
|       |   |   +-- AchievementPanel.tsx    #   Panel overlay (level, XP, goals, settings, Community + Share buttons)
|       |   |   +-- CommunityPanel.tsx      #   GitHub sync, friends list, side-by-side comparison
|       |   |   +-- ShareCard.tsx           #   Profile preview modal, copy markdown/shields badge
|       |   |   +-- AchievementToastStack.tsx #  Toast notifications for earned achievements
|       |   |   +-- SessionRecapCard.tsx     #   End-of-session summary card
|       |   |   +-- achievementI18n.ts       #   i18n translations (EN/HE) for all achievement + community UI
|       |   |   +-- levelThresholds.ts       #   XP level thresholds (shared with webview)
|       |   +-- SkillGen/
|       |   |   +-- SkillGenPanel.tsx     #   Full overlay panel (toggle, progress, history, actions)
|       |   |   +-- index.ts             #   Barrel export
|       |   +-- BugReport/
|       |   |   +-- BugReportPanel.tsx    #   Full-screen overlay (Quick/AI mode tabs, chat, script approve/reject, feature-specific prefill)
|       |   |   +-- index.ts             #   Barrel export
|       |   +-- Dashboard/
|       |   |   +-- DashboardPanel.tsx    #   Root overlay (tab nav, close, Esc, Session/Project toggle)
|       |   |   +-- MetricsCards.tsx      #   8-card summary row
|       |   |   +-- TurnTable.tsx         #   Sortable paginated turn table
|       |   |   +-- dashboardUtils.ts     #   Colors, helpers, command categorization
|       |   |   +-- index.ts             #   Re-exports DashboardPanel
|       |   |   +-- tabs/
|       |   |   |   +-- OverviewTab.tsx   #     Session: Metrics + cost/duration charts + tools + mood
|       |   |   |   +-- TokensTab.tsx     #     Session: Token breakdown per turn
|       |   |   |   +-- ToolsTab.tsx      #     Session: Tool frequency + category donut
|       |   |   |   +-- TimelineTab.tsx   #     Session: Duration bar + task type + turn table
|       |   |   |   +-- CommandsTab.tsx   #     Session: Bash command timeline + filters
|       |   |   |   +-- ContextTab.tsx    #     Session: Metadata + conversation inspector
|       |   |   |   +-- ProjectOverviewTab.tsx  #  Project: Aggregated metrics + charts across sessions
|       |   |   |   +-- Project30DaysTab.tsx   #  Project: Last-30-days filtered analytics view
|       |   |   |   +-- ProjectSessionsTab.tsx  #  Project: Sortable/filterable session table
|       |   |   |   +-- ProjectTokensTab.tsx    #  Project: Aggregated token breakdown
|       |   |   |   +-- ProjectToolsTab.tsx     #  Project: Aggregated tool/category/task type
|       |   |   |   +-- UsageTab.tsx           #     Session: Usage widget (quota % per bucket)
|       |   |   |   +-- ParticleAcceleratorTab.tsx       #     Session: Particle Accelerator settings + aggregate stats
|       |   |   |   +-- TokenRatioTab.tsx      #     User: Token-usage ratio tracker (tokens per 1%)
|       |   |   |   +-- MemoryTab.tsx          #     User: Live VS Code/extension/CLI memory monitor (RSS over time)
|       |   |   +-- charts/
|       |   |       +-- RechartsWrappers.tsx  # 7 Recharts chart components
|       |   |       +-- SemanticWidgets.tsx   # MoodTimeline, FrustrationAlert, BugRepeatTracker
|       |   +-- Teams/
|       |   |   +-- TeamPanel.tsx           #   Full-screen overlay with 4 tabs (Topology, Tasks, Messages, Activity)
|       |   |   +-- TopologyTab.tsx         #   CSS Grid agent cards with status dots, badges, pulse animation
|       |   |   +-- TasksTab.tsx            #   Kanban board (Pending/InProgress/Completed) with inline add form
|       |   |   +-- MessagesTab.tsx         #   Chronological message feed with inline send form
|       |   |   +-- ActivityTab.tsx         #   Per-agent activity sections with shutdown buttons
|       |   |   +-- TeamStatusWidget.tsx    #   Draggable floating widget with progress bar
|       |   |   +-- teamColors.ts           #   Color constants for agents, statuses, tasks
|       |   |   +-- index.ts               #   Barrel exports
|       |   +-- MultiParticipant/            #   Phase 2 Track D: MP session React components
|       |   |   +-- ParticipantList.tsx      #   Sidebar: status dot, kind badge, provider icon, route key, typing indicator
|       |   |   +-- JoinDialog.tsx           #   Modal form: human name, agent name, provider selector, server URL
|       |   |   +-- ConflictWarning.tsx      #   Dismissable banner for file conflict warnings
|       |   |   +-- MpMessageBubble.tsx      #   MP message renderer: colored author badge, delivery status, streaming text
|       |   |   +-- mpColors.ts             #   Deterministic color assignment from participantId hash
|       |   |   +-- index.ts               #   Barrel exports
|       |   +-- ContextWidget/
|       |   |   +-- ContextUsageWidget.tsx  #   Thin draggable context strip (blue-first gradient + hover tooltip hit-zone)
|       |   +-- StatusBar/
|       |   |   +-- StatusBar.tsx            #   Grouped status bar: AI Chip + Session/Tools/View dropdowns + metrics
|       |   |   +-- AIChip.tsx               #   Compound control: Provider + display-normalized Model + Permissions in one chip
|       |   |   +-- StatusBarGroupButton.tsx #   Reusable dropdown group button (uses useOutsideClick for outside-click handling)
|       |   +-- McpPanel/
|       |   |   +-- McpPanel.tsx         #   Full-screen MCP inventory overlay (Session/Workspace/Add/Debug)
|       |   |   +-- McpServerCard.tsx    #   Shared MCP card layout with status/action badges
|       |   |   +-- McpToolsMap.tsx      #   Preserves `server -> tool` identity in runtime views
|       |   |   +-- McpSessionTab.tsx    #   Active-session runtime truth and drift banner
|       |   |   +-- McpWorkspaceTab.tsx  #   Config truth grouped by scope
|       |   |   +-- McpAddTab.tsx        #   Add tab entry point for guided MCP management
|       |   |   +-- McpAddWizard.tsx     #   Template/custom/import wizard with preview + apply flow
|       |   |   +-- McpAddForm.tsx       #   Transport-aware MCP form editor
|       |   |   +-- McpQuickAdd.tsx      #   Recommended templates + custom transport launchers
|       |   |   +-- McpDebugTab.tsx      #   Paths, diagnostics, and copyable MCP commands
|       |   |   +-- index.ts             #   Barrel export
|       |   +-- WorkstreamMap/
|       |   |   +-- WorkstreamMapView.tsx    #   Top-level container (error/portfolio/cached-view/empty/loading/map states, current-project empty action)
|       |   |   +-- ProjectMapView.tsx       #   Main SVG canvas (layout, lines, stations, splits/merges, overlays)
|       |   |   +-- WorkstreamLine.tsx       #   SVG workstream line with hit area, label, status badge
|       |   |   +-- StationNode.tsx          #   SVG station shapes (circle/diamond/square/triangle/star)
|       |   |   +-- SplitJunction.tsx        #   SVG split visualization (circle + diverging arrows) with confidence indicator
|       |   |   +-- MergeJunction.tsx        #   SVG merge visualization (circle + converging arrows) with confidence indicator
|       |   |   +-- PlanOverlayLine.tsx      #   Thin muted plan route overlay with step markers and status colors
|       |   |   +-- CurrentStateLayer.tsx    #   Resume point markers, blocker highlights, glow animations
|       |   |   +-- ResumeViewLayer.tsx      #   Change summary banner, new workstream/station highlights
|       |   |   +-- MapHeader.tsx            #   Summary chips (Active/Blocked/Done counts)
|       |   |   +-- MapControls.tsx          #   Toggle buttons (Current State, Plan, Resolve, filters)
|       |   |   +-- MapLegend.tsx            #   Line colors, textures, station shapes legend
|       |   |   +-- MapTooltip.tsx           #   Floating detail tooltip on hover
|       |   |   +-- WorkstreamDetailPanel.tsx #  Side panel with workstream metadata + stations
|       |   |   +-- WorkstreamFocusView.tsx  #   Workstream-focused detail view with metrics, events, related workstreams
|       |   |   +-- StationDetailView.tsx    #   Side panel with station detail + evidence
|       |   |   +-- ConfidenceReviewPanel.tsx #  Floating panel for low-confidence workstream review and reclassification
|       |   |   +-- ResolveToolbar.tsx       #   Action buttons (Rename, Complete, Abandon, Pin)
|       |   |   +-- NLCommandBar.tsx         #   Natural language map editing input
|       |   |   +-- UserPortfolioView.tsx    #   Cross-project portfolio view (header, resume banner, current-project escape hatch, stacked full maps)
|       |   |   +-- PortfolioProjectMap.tsx  #   Full cached map renderer for each portfolio project
|       |   |   +-- ProjectCard.tsx          #   Legacy compact project card (health border, subway lines, hover tooltip)
|       |   |   +-- layout.ts               #   Deterministic lane-based SVG layout algorithm
|       |   |   +-- visualEncoding.ts        #   Status colors, shapes, sizes, line styles
|       |   |   +-- animations.ts            #   CSS keyframe definitions
|       |   +-- ParticleAccelerator/
|       |   |   +-- ParticleAcceleratorStatusBadge.tsx  # StatusBar badge (green/red dot + summary text)
|       |   |   +-- ParticleAcceleratorSettingsPanel.tsx # Toggle, hook management, status info
|       |   |   +-- ParticleAcceleratorTracePanel.tsx    # Aggregate stats cards (commands, tokens, compression)
|       |   |   +-- ParticleAcceleratorTraceDetail.tsx   # Single trace detail card
|       |   +-- TextSettingsBar/
|       |       +-- TextSettingsBar.tsx   #   Font size/family/theme controls
|       +-- styles/
|           +-- global.css                #   VS Code theme variables
|           +-- markdown.css              #   Markdown element styles (headers, lists, tables, etc.)
|           +-- rtl.css                   #   RTL-specific overrides (includes Markdown RTL rules)
|       +-- utils/
|       |   +-- claudeModelDisplay.ts     #   Shared Claude model options (main / More models split) + raw model ID -> friendly label mapping
|       |   +-- modelContextLimits.ts     #   Context window heuristics for Claude/Codex/Gemini models
|       |   +-- messageTimestamp.ts       #   formatMessageTimestamp() - chat message header time as `dd/mm Ddd HH:MM`
|       |   +-- animationBudget.ts        #   One-minute animation budget: DECORATIVE_ANIMATION_BUDGET_MS + isPastAnimationBudget() (settled messages)
|       |   +-- promptBlock.ts            #   Blocked-prompt chat helpers (target bubble, fork index, fragment marking, reason/link display)
|       +-- data/
|           +-- slashCommands.ts          #   Static slash-command catalog (grouped) + filter/parse/native-route helpers
+-- sr-ptd-skill/                         # Bundled SR-PTD skill (installed to ~/.claude/skills/)
|   +-- SKILL.md                          #   Main skill instructions (949 lines)
|   +-- CLAUDE_MD_INSTRUCTIONS.md         #   Template for CLAUDE.md injection
|   +-- assets/
|   |   +-- full-template.md              #   Full SR-PTD template (Sections A-J)
|   |   +-- quick-template.md             #   Quick capture template
|   +-- references/
|       +-- example-completed.md          #   Worked example
+-- server/                               # Multi-participant coordination server (standalone Node.js)
|   +-- src/
|   |   +-- index.ts                      #   Entry point, starts HTTP + WebSocket server on shared port
|   |   +-- CoordinationServer.ts         #   WebSocket server, session/participant/delivery management
|   |   +-- Router.ts                     #   Name validation, routeKey extraction, message routing
|   |   +-- types.ts                      #   Shared data model and WebSocket protocol types
|   |   +-- http/
|   |   |   +-- UsageHttpServer.ts        #   REST API for developer registration, usage reporting, admin dashboard, price settings
|   |   +-- usage/
|   |   |   +-- UsageStore.ts             #   JSONL-backed persistence (developers.jsonl, usage.jsonl, prices.json)
|   |   |   +-- UsageAggregator.ts        #   Windowing, aggregation, leaderboard, alerts, drill-down analytics
|   |   |   +-- CostCalculator.ts         #   Token cost computation, price resolution, unpriced token surfacing
|   |   |   +-- PriceDefaults.ts          #   Seeded API pricing from official Anthropic price list
|   |   |   +-- types.ts                  #   Shared types (CostConfig, DeveloperRecord, UsageRecord)
|   |   +-- admin/
|   |   |   +-- AdminAuth.ts              #   JWT-based admin authentication with constant-time credential verification
|   |   +-- util/
|   |   |   +-- crypto.ts                 #   Salted scrypt hashing, random tokens, HS256 JWT signing/verification
|   +-- public/
|   |   +-- admin/
|   |   |   +-- index.html                #   Admin dashboard SPA (login, KPIs, leaderboard, alerts, price settings, charts)
|   +-- deploy/
|   |   +-- SERVER_SETUP_GUIDE.md         #   User-facing guide for server deployment (designed to be given to an AI assistant)
|   |   +-- DEPLOY.md                     #   Internal deployment notes
|   |   +-- install-service.ps1           #   NSSM Windows Service installer script
|   |   +-- uninstall-service.ps1         #   Service uninstaller script
|   |   +-- web.config                    #   IIS reverse proxy config template
|   +-- package.json                      #   Server dependencies (ws, uuid)
|   +-- tsconfig.json
+-- Kingdom_of_Claudes_Beloved_MDs/       # Detailed component documentation
    +-- API_KEY_MANAGEMENT.md             #   Environment sanitization & API key management
    +-- ARCHITECTURE.md                   #   Data flow and component interaction
    +-- ACTIVITY_SUMMARIZER.md            #   Periodic activity summary via Haiku
    +-- ADVENTURE_WIDGET.md              #   Pixel-art dungeon crawler session visualizer
    +-- CLAUDE_AUTH_LOGIN_LOGOUT.md      #   Claude CLI account login/logout/status integration
    +-- CLAUDE_MODEL_CONTROLS.md         #   Claude model (incl. Opus 5.6, Sonnet 5.6, Fable 5.2, Mythos 5.2/5.1, Haiku 5.5; More models section), thinking effort, and fast mode controls
    +-- CODEX_FAST_MODE.md              #   Codex Fast mode selector + CLI service tier override
    +-- CUSTOM_SNIPPET_BUTTON.md         #   Configurable text snippet button that injects text into the input
    +-- DOUBLE_CLICK_FOCUS_FIX_2026-03.md #   Focus hardening for click reliability + rollback guide
    +-- FILE_DRAG_AND_DROP.md             #   Shift+drag files into the chat (VS Code Explorer paths, OS files)
    +-- FILE_LOGGER.md                    #   File-based logging with rotation and rename
    +-- FILE_MENTION.md                   #   @ file mention autocomplete feature
    +-- SLASH_COMMANDS.md                 #   / slash command autocomplete popup + full-list browser + smart routing + in-place /compact (transport, output handling, divider)
    +-- GIT_PUSH_BUTTON.md               #   Git push button and configuration
    +-- PARTICLE_ACCELERATOR.md                    #   Local command output compression feature
    +-- SECRET_PROTECTION_BROKER.md      #   Multi-boundary DLP broker, scanners, policy, enforcement, UI
    +-- DLP_SETUP.md                     #   Secret Protection setup and validation guide
    +-- CLAUI_TRAINING_GUIDE.md          #   Hebrew training guide for external dev teams (productivity + SPA/DLP/WAG/PA safe-usage)
    +-- MARKDOWN_RENDERING.md            #   Markdown rendering pipeline (marked + DOMPurify)
    +-- MCP_SUPPORT.md                  #   Implemented MCP visibility + management model
    +-- REMOTE_CONTROL_MCP.md           #   Remote Control (MCP server + HTTP API + CLI that control ClaUi from outside)
    +-- CLAUDE_REMOTE_CONTROL.md        #   Remote Control (Phone & Web): share a chat tab's session with the Claude app / claude.ai/code
    +-- AI_AGENT_INTEGRATION.md         #   User/agent-facing guide to connecting AI agents (the only file of this folder shipped in the VSIX)
    +-- Archive/plans/MCP_SUPPORT_PLAN.md #  (archived) MCP product, UX, and architecture roadmap for ClaUi
    +-- MESSAGE_TRANSLATION.md           #   Hebrew translation via Sonnet CLI
    +-- PROJECT_30_DAYS_TAB.md          #   Project dashboard 30-day filtered tab behavior
    +-- SESSION_NAMER.md                  #   Auto-naming feature (data flow, gotchas, debugging)
    +-- SESSION_VITALS.md                 #   Session health dashboard (timeline, weather, intensity borders)
    +-- SKILL_VISUAL_INDICATOR.md        #   Skill tool invocation visual indicators (badge, pill, category)
    +-- STREAM_JSON_PROTOCOL.md           #   CLI protocol reference (incl. control protocol)
    +-- BLOCKED_PROMPT_NOTICE.md          #   Prompts refused by a UserPromptSubmit hook: blocked bubble, reason, appeal button, restore from history
    +-- CONTROL_PROTOCOL_PERMISSIONS.md   #   can_use_tool synchronous pause for AskUserQuestion/ExitPlanMode (full-access)
    +-- PROMPT_ENHANCER.md               #   AI prompt enhancement feature
    +-- USAGE_LIMIT_DEFERRED_SEND.md      #   Implemented usage-limit queue and deferred auto-send flow
    +-- USAGE_LIMIT_DEFERRED_SEND_PLAN.md #   Archived execution plan
    +-- SKILL_GENERATION.md             #   Auto skill generation from SR-PTD docs
    +-- WEBVIEW_ANIMATION_BUDGET.md     #   One-minute rule for decorative webview animations (why, how, test, measuring)
    +-- WORKSTREAM_MAP.md               #   Workstream map feature (classification, visualization, editing)
```

---

## Component Index

**SessionTab** - Bundles all per-tab resources (process, demux, control, message handler, webview panel) and wires them together. Each tab is fully independent with its own CLI process. Generates a colored SVG icon for the VS Code tab bar and supports tab renaming via a hover button. Supports per-tab CLI override (`cliPathOverride`) so Happy provider sessions can reuse the same pipeline while spawning `happy` instead of `claude`. Exposes `getCliPathOverride()` and `getProvider()` via `WebviewBridge`, stamps `sessionStarted` with the active provider, and persists provider-aware metadata/analytics (`claude` vs `remote`). Detects missing CLI binaries and Happy auth-required stderr patterns, suppresses known non-fatal CLI stderr notices (for example `Using Claude Code v... from npm`), and sends targeted guidance to the webview instead of generic noise. Focus behavior is hardened: window-focus events no longer call `panel.reveal()`, `focusInput` is delayed/throttled, and diagnostic logs capture schedule/suppress/post decisions.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/ARCHITECTURE.md`

**TabManager** - Manages all SessionTab instances. Tracks the active (focused) tab, provides create/close/closeAll methods, shares a single status bar item, assigns distinct colors from an 8-color palette, and groups tabs in the same editor column. Owns the open-tabs snapshot: listens to `onSessionIdAssigned` / `onNameChanged` / focus / close callbacks, writes a debounced per-workspace snapshot to `workspaceState`, and exposes `restoreFromSnapshot()` for startup restoration.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/ARCHITECTURE.md`

**Session Restore on Startup** - Optional feature (setting `claudeMirror.restoreSessionsOnStartup`, default true). When enabled, automatically reopens all ClaUi tabs (Claude / Codex / Happy) that were open when VS Code last closed. Snapshot is stored per-workspace in `workspaceState`, capped by configurable setting `claudeMirror.restoreSessionsMaxTabs` (default 15, range 1–50), and restored serially with a progress notification. Tab selection prioritizes **most-recently focused tabs** (`lastFocusedAt` field) when truncating, and guarantees the **active tab is always included** even if it would fall outside the limit. Unrestored tabs (including truncation overflow) are preserved as `preserved-{sessionId}` entries (up to 50 total) so users can reopen them from Conversation History. Deep-hibernated tabs (see Tab Hibernation) restore as live sleeping placeholders in the tab bar rather than as preserved entries. Only the originally-active tab eagerly spawns its CLI process; the rest are restored as **lazy panels** that spawn their CLI on first user focus, keeping memory and CPU low when many tabs are restored but only a few are actively used. Tab order is preserved via `tabOrder` field assigned at shutdown. A sticky `restoreInProgress` flag in `workspaceState` acts as a **crash-loop breaker**: if a previous restore did not finish cleanly, auto-restore is skipped and a `Restore now` button is offered. Smart Search tabs are restored fresh (no resume): the snapshot keeps `tabKind='search'` + `searchModel`, and the restore branch calls `configureSearchMode` + `startSession({ cwd: $HOME })` instead of the resume path.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/SESSION_RESTORE.md`

**What's New After Update** - Tells users when a release ships new features, without nagging on bug-fix patches. A bundled catalog (`src/extension/whatsnew/announcements.json`, one entry per feature release, `version` = earliest eligible version, immutable `id`) gates everything. On activation `WhatsNewService` computes eligible/new/pending entries against a single globalState key (`claui.whatsNew.state`, monotonic `knownIds` + `dismissedIds`), broadcasts a `whatsNewState` message to every Claude/Codex tab (banner rendered by `WhatsNewBanner.tsx` above the chat), and shows a one-time toast (`What's New` / `Full changelog` / `Dismiss`) guarded by an exclusive receipt file so several windows never toast twice. Dismiss persists and clears all tabs; the webview re-requests state on every mount (covers reloads and deep-hibernation wakes). Palette commands `ClaUi: What's New` (works even after dismissal or with the setting off) and `ClaUi: Open Changelog`. Setting `claudeMirror.showWhatsNew` (default true). Entries are bilingual (`title`/`highlights` in English, `titleHe`/`highlightsHe` in Hebrew; the banner renders English first, Hebrew below). Adding an entry after every user-visible feature is step 4 of the project `CLAUDE.md` checklist, which also defines the wording rules. Tests: `npm run test:whats-new`.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/WHATS_NEW.md`

**Smart Search** - New tab kind ("Smart Search") that delegates "find a past session" to a real Claude or Codex agent, spawned with a baked-in system prompt and a read-only tool allow-list. Opened from `StatusBar -> Tools -> Smart Search` (Claude rows are fixed: Opus 4.7, Sonnet 4.6, Haiku 4.5; Codex rows are built from `~/.codex/models_cache.json` via `codexModelCache.ts`, so they list exactly the models the current account may use, falling back to a static list only when the cache is unreadable). Search-mode flags reach the CLIs via `SessionTab.configureSearchMode` (Claude path: `--allowedTools "Read,Glob,Grep,Bash"` + `--append-system-prompt`) and `CodexSessionTab.configureSearchMode` (Codex path: `--sandbox read-only` + system preamble prepended to every turn). The agent ripgreps over `~/.claude/projects/` and `~/.codex/sessions/` and emits `[[OPEN_SESSION:<id>:<provider>]]` tokens that `MarkdownContent.tsx` transforms into `Open session ->` buttons. Click dispatches `openSessionFromSearch`, which routes through `claudeMirror.resumeSession` with an explicit provider hint so disk-resident sessions resume on the correct provider. Search tabs use a magenta slot color (`#FF00C8`).
> Detail: `Kingdom_of_Claudes_Beloved_MDs/SMART_SEARCH.md`

**Tab Folders / Sub-folders** - Nestable folders for session tabs, surfaced in two places: the sidebar TreeView (`claudeMirror.sessionsTree`) and the vertical tab rail (collapsible group headers with color swatch, tab count, and drag-and-drop). Folders live in `TabGroupStore` (`workspaceState`, key `claudeMirror.tabGroups`; collapse state under `claudeMirror.tabGroupCollapsed`); tab membership rides on `OpenTabSnapshotEntry.groupId/orderInGroup` (sibling-relative, contiguous per folder — normalized after restore by `TabManager.normalizeAllOrders()`). Right-click commands cover create/rename/recolor/delete (with cascade-vs-reparent prompt) and move/remove tabs; the rail adds drag-to-folder via the `moveTabInNavigation` message (planned by pure `tabOrdering.ts`, unit-tested in `tests/tabs/`). When a tab joins a folder its native VS Code tab icon recolors to the folder's color via each tab's `applyTabColor()`. Folder assignments and collapse state survive restore-on-startup.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/TAB_GROUPS.md`

**Tab Layout (Horizontal / Vertical)** - Setting `claudeMirror.tabs.layout` controls how ClaUi session tabs are navigated. Horizontal (default) keeps VS Code's native editor tab strip. Vertical collapses editor splits into one full-height group, hides VS Code's native tabs (`workbench.editor.showTabs` -> `'none'`), and renders a resizable in-webview vertical tab rail (drag right edge to resize, double-click to reset; the chosen width persists in globalState and is shared across all tabs, surviving reloads and layout toggles). The rail groups tabs under collapsible folder headers (full nesting, capped visual indent), shows even with a single tab when folders exist, and offers a "+ Folder" button; tab drops post `moveTabInNavigation` with an explicit target folder + index. The rail is rendered at the `App` level so it appears on all tab kinds (chat, search, multiparticipant). Files open as regular tabs in the same editor group (no side split); the native strip returns temporarily while a document tab is active and re-hides when a ClaUi panel regains focus. Three entry points: bottom-toolbar **View -> Tab layout** segmented control (`StatusBar.tsx`), Sessions title-bar gear (`claudeMirror.tabs.openLayoutMenu` QuickPick), and the Settings UI. `TabManager` registers an `onDidChangeConfiguration` listener that auto-calls `applyTabLayout()` so all three entry points apply the same behavior.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/TAB_LAYOUT.md`

**Tab Unread Dot** - A small dot next to a session's name when it needs a look the user has not given yet: **red** = waiting for the user's answer (AskUserQuestion / plan / permission approval, or a final reply ending with `?`), **blue** = finished a turn the user has not opened. Horizontal layout draws it as a badge on the native tab icon; vertical layout shows it before the name in the rail (and on collapsed folder headers). `TabAttentionTracker` watches every tab's traffic through `RemoteControlTap` observers; opening or acting in the tab clears it.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/TAB_UNREAD_INDICATOR.md`

**End-of-Session Summary** - On every session-end (completed, crashed, or stopped), `SessionTab.maybeRunSummarizer()` fires `SessionSummarizer` to generate a 1-3 sentence recap via Haiku (`claude -p --model <analysisModel>`, 35s timeout) with a Codex `exec --json -c model_reasoning_effort=low` fallback (45s). The summary, generated-at timestamp, and source are persisted on `SessionMetadata` and shown on hover in the Sessions TreeView (Markdown tooltip with relative time). Skipped when fewer than 2 user messages. Toggle: `claudeMirror.sessionEndSummary` (default true). Independent of `claudeMirror.activitySummary`.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/SESSION_SUMMARY.md`

**Tab Hibernation** - Automatically puts long-idle tabs to sleep to free CPU and RAM. **The tab always stays in the tab bar** (never removed); waking takes a few seconds and that latency is acceptable. **Light** (default after 12h idle): kills the CLI process tree (incl. MCP children) but keeps the panel; the tab title gets a `(sleeping)` suffix, the icon dims, and focusing / clicking the banner / typing wakes it transparently via `--resume` + `skipReplay`. **Deep** (default after 24h idle): additionally replaces the webview content with a tiny static placeholder page (React app + chat DOM + store torn down, retained context shrinks to a few KB); clicking the tab rebuilds the app and resumes with full history reload (`buildSleepingPlaceholderHtml` / `SessionTab.hibernateDeep` + `wakeFromDeepHibernation`). A `TabManager` sweep runs every 10 minutes using the pure `HibernationPlanner` (unit-tested); the idle clock (`lastActivityAt`) updates on focus + busy changes and persists across reloads, so a reload restores deep-hibernated tabs as sleeping placeholders. Settings: `claudeMirror.hibernation.enabled/idleHours/deepIdleHours` (0 disables deep). Manual: the one-click **Sleep / Wake** button (moon icon in the status bar; `TabManager.sleepTabNow`: an on-screen tab goes light now and deep once hidden, because its webview hosts the vertical tab rail) and the commands `ClaUi: Hibernate Tab`, `ClaUi: Deep Hibernate Tab`.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/TAB_HIBERNATION.md`

**Silent Crash Resume** - Suppresses the legacy "process exited - Restart?" toast / `sessionEnded` UI on a non-zero CLI exit when an eligibility classifier passes. The tab is armed with the existing `pendingResumeSessionId`; on the next user message (or panel focus, for Claude), the extension transparently respawns the CLI with `--resume <sessionId>` (Claude) / `--resume <threadId>` (Codex), flushes any queued prompts, and streams responses normally. Mid-stream interruptions finalize the partial assistant bubble with a muted "(message ended unexpectedly)" footer (`ChatMessage.interrupted`). Failure paths (timeout, spawn-error, exit-while-spawning, fresh-session, cap-exhausted) escalate to the visible Restart UX and restore the user's typed text via a `messageDeferredFailed -> silent-resume-restore-input` handoff. Configurable via `claudeMirror.silentCrashResume.enabled` (default true), `.maxAttempts` (default 2), `.timeoutMs` (default 15000), `.reconnectingHintDelayMs` (default 4000). Telemetry under `[SilentResume]` tags in `Output -> ClaUi`.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/SILENT_CRASH_RESUME.md`

**Fork From Message (Isolated Branch)** - Forking a conversation from a user message opens a new tab that resumes an isolated, truncated copy of the source session so the model (Claude or Codex) keeps the context up to the fork point without mutating the original. Claude uses `SessionTruncator` (truncated `.jsonl` copy, resumed with `--resume`); Codex uses `CodexSessionTruncator` (truncated rollout copy under a new thread id, resumed with `codex exec resume`). The truncated file always ends on a terminal assistant turn, so no dangling `tool_use` reaches the API.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/FORK_ISOLATED_BRANCH.md`

**Deferred First Spawn** - Opening a new interactive session tab does not launch the provider CLI (`claude` / `happy`) up front; the spawn is deferred until the user's first prompt. A missing or misconfigured CLI therefore can never block opening the panel or surface an install/auth/fallback prompt before the first message - the tab always renders a clean, ready chat. The interactive commands call `SessionTab.startSession({ defer: true })`, which posts a `pending` `sessionStarted` and arms the tab; the first `sendMessage`/`sendMessageWithImages` runs `ensureStarted()` (real spawn) then dispatches through the normal DLP + send path. Any missing-CLI UX then fires via the existing exit/error handlers, only after that first prompt. Resume/fork/restore/Smart Search keep eager spawn. Codex is already turn-based (its CLI is invoked per turn), so it was never affected.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/DEFERRED_FIRST_SPAWN.md`

**Multi-Participant Session** - Shared coding sessions where multiple humans and agents participate through a coordination server. Supports **multiple concurrent sessions** (rooms) identified by session number. Users **create** (name + number) or **join** (by number) sessions via separate protocol messages; the server rejects invalid operations (create on existing number, join on non-existent). Each room has isolated state (transcript, participants, deliveries, approvals). The server routes messages by name/routeKey prefix, builds delta context for agents, manages delivery lifecycles, A2A loop protection (LoopController + GuardService), rename handling, typing relay, JSONL persistence, ping/pong keepalive, and textDelta stream coalescing. Supports **reset session** (new sessionId, same sessionNumber, archives old JSONL) via "New Session" button in header. Persistence restores rooms on startup with participants marked offline for rejoin. Each ClaUi instance connects via WebSocket with auto-reconnect (exponential backoff, identity-preserving rejoin with sessionNumber), runs a headless local agent (Claude or Codex), and routes human input through the server. The webview uses the React bundle with `MPSessionView` (header shows session name + number badge + "New Session" button) as the top-level component, with full Zustand store integration for all MP state.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/MULTI_PARTICIPANT.md`
> Server setup: `server/deploy/SERVER_SETUP_GUIDE.md` (user-facing guide designed to be given to an AI assistant for step-by-step deployment)

**ClaUiSidebarViewProvider** - Provides the Activity Bar sidebar launcher view (`claui.sidebarLauncher`) and forwards button clicks from the sidebar webview to existing extension commands (start session, history, discovery, logs). This gives ClaUi a dedicated left-side VS Code icon without moving the main chat UI into the sidebar.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/ACTIVITY_BAR_LAUNCHER.md`

**AuthManager** - Claude account auth helper for the extension host. Reads `.claude/.credentials.json` presence (legacy stub behavior) and now runs `claude auth status --json` / `claude auth logout` via `execFile` with a 10s timeout. Returns normalized `{ loggedIn, email, subscriptionType }` to `MessageHandler`, which forwards status to the webview and triggers logout refresh.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/CLAUDE_AUTH_LOGIN_LOGOUT.md`

**ClaudeProcessManager** - Spawns the Claude CLI child process with stream-json flags, handles stdin/stdout piping, process lifecycle, and crash detection. Uses the shared `killProcessTree()` utility on Windows to kill the entire process tree (required because `shell: true` creates a cmd.exe wrapper that SIGTERM alone cannot penetrate). Reads the user's API key from SecretStorage before each spawn and passes it via `buildClaudeCliEnv()`. Instantiated per-tab by SessionTab.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/ARCHITECTURE.md`

**Process Tree Kill (`killTree.ts`)** - Shared utility for cross-platform child process tree termination. On Windows, uses `taskkill /F /T /PID` to kill the cmd.exe wrapper AND all descendant processes. On Unix, uses standard `SIGTERM`. Used by all 13 CLI spawn points: `ClaudeProcessManager`, `CodexExecProcessManager`, `SessionNamer`, `CodexSessionNamer`, `ActivitySummarizer`, `VisualProgressProcessor`, `MessageTranslator`, `TurnAnalyzer`, `PromptEnhancer`, `PromptTranslator`, `ClaudeCliCaller`, `AchievementInsightAnalyzer`, `PythonPhaseRunner`.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/PROCESS_LIFECYCLE.md`

**Orphan Cleanup (`orphanCleanup.ts`)** - Runs on extension activation. Scans for orphaned node.exe processes from previous ClaUi sessions (identified by `stream-json` CLI flag in command line) whose parent process is dead, and kills them. Prevents zombie process accumulation when VS Code crashes or extension host dies without running `deactivate()`.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/PROCESS_LIFECYCLE.md`

**Exact-argv CLI spawn (`spawnCli.ts`)** - Used by `CodexExecProcessManager` and `CodexSessionNamer` to spawn `codex exec`. The directly declared `cross-spawn` dependency resolves bare commands, concrete executables, and Windows `.cmd` shims while preserving argv boundaries for workspace/image paths with spaces, cmd metacharacters, and nested TOML quotes such as the reviewer's `instructions="...\"Changed files\"..."`. This fixes both the original spaced-path failure and the later manual-quoting regression that made Codex reject the final stdin `-` with exit code 2. Regression tests: `tests/process/spawnCli.test.ts` / `npm run test:spawn-cli`.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/PROCESS_LIFECYCLE.md`

**Environment Sanitization & API Key Management** - Shared utility (`envUtils.ts`) that sanitizes inherited environment variables for all spawned CLI processes. Strips `CLAUDECODE`, `CLAUDE_CODE_ENTRYPOINT`, and `ANTHROPIC_API_KEY` (case-insensitive on Windows) from the inherited env. Two modes: `buildSanitizedEnv()` for Codex processes (no key injection), `buildClaudeCliEnv(apiKey?)` for Claude CLI processes (optional key injection). API key is stored in VS Code SecretStorage (OS keychain) and managed through the Settings panel UI. Used by all 9 CLI spawn points. At activation, `repairGitConfigEnv()` (`gitConfigEnv.ts`) restores the `GIT_CONFIG_VALUE_<i>` entries that a Codex-launched VS Code drops, which otherwise make every git call exit 128.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/API_KEY_MANAGEMENT.md`

**StreamDemux** - Receives raw CLI JSON events and demultiplexes them into typed, semantic events (textDelta, toolUseStart, messageDelta, assistantMessage, thinkingDetected, etc.) for UI consumers. Detects `thinking` content blocks, silently consumes thinking deltas, and emits `thinkingDetected` with effort level. Instantiated per-tab.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/ARCHITECTURE.md`

**WebviewProvider / buildWebviewHtml** - `buildWebviewHtml()` is an exported utility that generates CSP-safe HTML for webview panels. WebviewProvider class is retained for backward compatibility. SessionTab uses `buildWebviewHtml()` directly.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/ARCHITECTURE.md`

**MessageHandler** - Bidirectional bridge translating webview postMessages into CLI commands and StreamDemux events into webview messages. Accepts a `WebviewBridge` interface (implemented by SessionTab). Uses optional bridge hooks (`getCliPathOverride`, `getProvider`) so webview-triggered start/restart flows keep the tab's runtime routing (including Happy CLI override) and report the correct provider in `sessionStarted`. Provider-tab shortcuts pass the requested provider directly to `claudeMirror.startSession`; updating the global default remains best-effort, so an unsaved User Settings editor cannot block tab creation. Triggers auto-naming on first user message. Detects plan approval pauses (ExitPlanMode/AskUserQuestion) and forwards approval responses.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/ARCHITECTURE.md`

**CodexMessageHandler** - Codex-specific webview/runtime bridge for `codex exec --json` sessions. Maps `CodexExecDemux` events into existing webview message types (including synthesized `messageStart`/`streamingText`/`messageStop` around complete Codex `agent_message` items), handles Codex settings/history/image sends, syncs Codex model/reasoning/service-tier settings, and serializes live turn message emission order. Additional hardening exists in the Codex tab and webview layers: `CodexSessionTab` serializes actual `panel.webview.postMessage(...)` deliveries by awaiting the VS Code Thenable in a FIFO queue, adds a turn-complete exit watchdog (force-stop if process lingers after `turn.completed`), recovers idle-but-running stale turns before starting a new one, and now supports approved mid-turn steering by cancelling the active turn before dispatching the new one. `CodexMessageHandler` keeps `processBusy` aligned with runtime state on send failures via `session.isTurnRunning()` and enforces a Codex-specific steer gate (`Stop`/`Steer`) when a turn is still active. It also assigns a fresh UI message ID for each Codex assistant message (instead of reusing raw `agent_message.id`, which can repeat across turns like `item_1`) to prevent long-session reply overwrite in the webview store. `useClaudeStream` also applies a Codex-only fallback that immediately upserts complete `assistantMessage` payloads so replies remain visible even if finalize/clear events arrive out of order. Focus behavior in Codex tabs is hardened in the same way as Claude tabs: no `panel.reveal()` on window-focus, delayed/throttled `focusInput`, and explicit schedule/suppress/post logs.
Workstream Map parity: `CodexMessageHandler` receives the shared `WorkstreamManager`, `SessionStore`, and open-tab session getter from `TabManager`, so Codex tabs can request cached map data, build/reclassify maps, import external folders, and open the cross-project Portfolio through the same message protocol as Claude tabs.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/CODEX_INTEGRATION_PROGRESS.md`

**Codex Model Cache & Capabilities** - `~/.codex/models_cache.json` is the source of truth for which Codex models the account may use (incl. GPT-6 Astra/Sol/Luna; Sol/Luna need Codex CLI 0.156.1+) and each model's reasoning levels, Fast tier, and context window. `codexModelCache.ts` parses it (pure `parseCodexModelOptions()`) into `CodexModelOption` metadata (`contextWindow`, `maxContextWindow`, `supportsFast`, `defaultReasoningEffort` — validated primitives only), re-posted to the webview after each turn. `src/webview/utils/codexModels.ts` holds the static fallback table + `resolveCodexModelOption()` used by the model / reasoning / Speed selectors and `getModelMaxContext()` so capabilities stay correct before the cache exists. A static option never grants access; the Fast tier and unknown-model choices are enforced/flagged rather than sent silently. Tests: `npm run test:codex-models`.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/CODEX_INTEGRATION_PROGRESS.md`

**Bridge Providers** - Drives non-Claude backends (xAI Grok, Google Antigravity, any OpenAI-compatible server, and a native **model council**) through ordinary Claude tabs. A bundled Node runtime (`dist/bridge-runtime/cli.js`) impersonates the claude `stream-json` protocol and reuses the Happy/remote `cliPathOverride` seam; models are namespaced `bridge:<backend>/<model>` (or `bridge:council[/<chair>]`) and never persisted to `claudeMirror.model`. `BridgeProviderService` mirrors `claudeMirror.bridge.*` (plus the claude/codex CLI paths) into `~/.claui/bridge.json`, detects installed CLIs, and builds the picker options. The **council** (`bridge:council`) fans a turn out to several non-mutating members in parallel and a chair synthesizes a ruling; cost is reported as 0. Members: **Claude Code** (`claude -p --restricted --permission-prompts none` in a throwaway cwd, using the user's existing login — no API key), codex read-only, grok no-tools, and openai HTTP no-tools (GPT / Gemini / Claude API); only the Antigravity local CLI is deferred to v2. The whole council config is editable in the webview via **Tools -> Council settings** (`CouncilSettingsPanel` <-> `getCouncilSettings`/`setCouncilSettings`; per-engine availability from `BridgeProviderService.detectedEngines()`), with one-click GPT/Gemini/Claude-API provider presets. Supervised mode limits Grok to read-only tools; note that ClaUi's PreToolUse guard hooks do not apply to third-party backends (they run their own executors).
> Detail: `Kingdom_of_Claudes_Beloved_MDs/BRIDGE_PROVIDERS.md`

**Bridge Command Tools** - Makes Claude Code slash commands (`/code-review`, `/security-review`, `/simplify`) actually execute inside Bridge Provider tabs instead of being forwarded as inert text. Layer A (macro, all backends): `dispatcher.ts` rewrites the prompt into a rubric + local-diff task packet (`src/bridge-runtime/commands/`). Layer B (MCP tool, Grok only): the same commands are registered as ACP `mcpServers` tools (`src/bridge-runtime/mcp/command-server.js`) that Grok calls itself. Layer C (opt-in, any backend): offloads the command to a real `claude -p` run in the project cwd and relays its result through the bridge model ("the bridge model stays the voice") rather than bypassing it — see `offload.ts`. Every catalog command offloads via Claude Code today; the runner also supports a Codex path (`codex exec`) for future commands. `claudeMirror.bridge.commandTools.*` settings (`enabled`/`strategy`/`offload`/`diffBase`) control it; `strategy: 'macro'` is an escape hatch that also stops Grok's MCP server from being registered; `strategy: 'offload'` + `offload: true` (both required) enables Layer C. A per-turn "write window" (`/simplify --fix`) lets Grok use its own write/execute tools for that one turn only.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/BRIDGE_COMMAND_TOOLS.md`

**Remote Control (MCP)** - Zero-setup control of ClaUi for agents, MCP clients (Claude Code, Claude Desktop, Cursor, Codex, VS Code) and scripts: ~45 tools for tabs, prompts with wait-for-reply, transcripts, approvals/questions, model/permission/effort, history, folders, settings, commands, events, plus a policy-checked `dispatch_ui_action`. Each chat tab's "!" button (above the prompt enhancer) shows and copies a ready-to-paste guide for reaching that exact tab. Every activation installs stable launchers + Node/Python clients + `connection.json`/`CONNECT.md` in `~/.claui/remote-control` and registers the server with VS Code's MCP registry. Each window's localhost token-authenticated server (`/mcp` + `/api/*`) starts on the first client request (`claudeMirror.remoteControl.mode`: auto/on/off). Agents asked how to connect find the answer in shipped docs (README, `llms.txt`, `AI_AGENT_INTEGRATION.md`, `~/.claui/README.md`). Tests: `npm run test:remote-control`.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/REMOTE_CONTROL_MCP.md`

**Remote Control (Phone & Web)** - Lime button in the status bar (and `ClaUi: Remote Control (Phone & Web): ...` commands) that shares the chat tab's OWN Claude session with the Claude app and claude.ai/code via the stream-json `remote_control` control request (as the official extension's `/remote-control`); reattaches the same remote session after every CLI respawn, keeps shared tabs out of hibernation, Claude tabs only, MCP access blocked. Tests: `npm run test:claude-remote`.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/CLAUDE_REMOTE_CONTROL.md`

**SessionNamer** - Spawns a one-shot `claude -p` process using Haiku to generate a 1-3 word tab name from the user's first message. Matches the language of the message (Hebrew/English). 10-second timeout, sanitized output, all errors silently logged.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/SESSION_NAMER.md`

**CodexSessionNamer** - Spawns a one-shot `codex exec --json` process (read-only sandbox) to generate a 1-3 word tab name from the first user message in Codex tabs. Uses `model_reasoning_effort=medium`, runs in the session/workspace `cwd` (same as normal Codex turns), parses `agent_message` JSON events, sanitizes output, and silently falls back if the CLI call fails. `CodexSessionTab` defers persistence/re-application when the name arrives before `thread.started` so the title is not overwritten by the temporary `Codex [threadId]` label.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/CODEX_INTEGRATION_PROGRESS.md`

**ActivitySummarizer** - Periodically summarizes Claude's tool activity via Haiku. After every N tool uses (configurable, default 3), sends enriched tool names to Haiku for a short label + full summary. Displays a detailed summary panel in the busy indicator (short label + full sentence). Updates status bar tooltip. Does NOT overwrite tab title (session name stays fixed). Debounces rapid tool uses, prevents concurrent calls.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/ACTIVITY_SUMMARIZER.md`

**CheckpointManager** - Per-session file change tracking for revert/redo. Captures file content before and after each code-write tool (Write, Edit, MultiEdit, NotebookEdit) executes. Each user prompt that modifies files creates a checkpoint. Users can revert all file changes from a specific prompt onward, and redo to re-apply them. Session-isolated with conflict detection for external modifications. Files > 1MB and binary files are skipped.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/CHECKPOINT_MANAGER.md`

**Message Translation** -- Translates assistant message text to a configurable target language (default: Hebrew) using a one-shot Claude Sonnet 4.6 CLI call. Language is selectable via the gear icon panel next to Vitals, or via the `claudeMirror.translationLanguage` VS Code setting. Supports 10 languages: Hebrew, Arabic, Russian, Spanish, French, German, Portuguese, Chinese, Japanese, Korean. RTL layout is applied automatically for Hebrew and Arabic. Triggered by a per-message button showing the target language name. Translations are cached per message; toggling is instant after first translation. Code blocks and technical terms are preserved.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/MESSAGE_TRANSLATION.md`

**FileLogger** - Writes log lines to disk files alongside the OutputChannel. Each session tab gets its own log file named `<session-name>_<dd-hh-mm>.log`. A global logger captures extension-level messages. Files auto-rotate at 2MB, rename when the session name changes, and new files are created on Reload Window or new session. Configurable via `claudeMirror.enableFileLogging` and `claudeMirror.logDirectory`.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/FILE_LOGGER.md`

**Stream-JSON Protocol** - Type definitions for the Claude CLI bidirectional JSON line protocol (stdin input, stdout output). The CLI sends two flavors of `type: "user"` envelopes: real input echoes (added as `role: 'user'` chat messages) and synthetic `isMeta: true` injections — skill bodies loaded by the `Skill` tool, sub-agent dispatch context, and system reminders. ClaUi routes the latter through `addInjectedAssistantContent` so they render as part of Claude's output flow and never appear as "YOU". User chat messages also carry a `source` field (`'input'` for input-box prompts, `'auto-prompt'` for ClaUi-injected prompts like team-idle) — only `'input'` messages are eligible for Fork / Revert / prompt-navigation actions. The protocol also carries the **control protocol** (`control_request`/`control_response`): an `initialize` handshake plus the `can_use_tool` permission round-trip used in full-access mode for `AskUserQuestion`/`ExitPlanMode`.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/STREAM_JSON_PROTOCOL.md`
> Detail: `Kingdom_of_Claudes_Beloved_MDs/CONTROL_PROTOCOL_PERMISSIONS.md`

**Blocked Prompt Notice** - When a `UserPromptSubmit` hook (typically an organization security policy) refuses a prompt, typed or automatic (a background agent's report), the bubble is marked "נחסמה" with the hook's reason, an appeal button, the refused text, a link to a saved copy and locally suspected fragments, live and again when the session is reopened. The refused text is never passed on to summaries, handoffs or Remote Control callers. Claude tabs only.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/BLOCKED_PROMPT_NOTICE.md`

**Markdown Rendering** - Text content in messages is rendered as formatted Markdown using `marked` (parser) and `DOMPurify` (sanitizer). Supports bold, italic, headers, lists, tables, blockquotes, inline code, links, and horizontal rules. Fenced code blocks are extracted first and rendered by `CodeBlock` (with copy/collapse); remaining text segments go through `MarkdownContent`. Bare file paths and URLs in rendered Markdown are linkified via DOM post-processing. `openFile` now normalizes pasted/link tokens (leading punctuation/wrappers), supports both `:line[:col]` and GitHub-style `#Lline[Ccol]` anchors, and falls back to basename/suffix lookup (including parent-folder lookup for `.xcodeproj`/`.xcworkspace` workspaces) before opening. Full RTL/Hebrew support with directional overrides for blockquotes, lists, and code.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/MARKDOWN_RENDERING.md`

**React Chat UI** - React 18 components for message display, streaming text, tool use blocks, code blocks, image display, and RTL-aware input. The input area supports sending prompts while busy (interrupt/steer). In Codex tabs, when a turn is active the controls switch to `Stop` + `Steer`; pressing `Steer` asks for approval and then interrupts the running turn before sending the new prompt. Ctrl+V pastes images from clipboard as base64 attachments (shown as thumbnails above the input, removable before sending) when the active provider capability `supportsImages` is enabled (Claude + Codex). In Codex tabs, image attachments are converted to temporary files and passed to `codex exec` / `codex exec resume` via repeatable `--image` flags. Clipboard shortcut/paste diagnostics from `InputArea` can be forwarded to the extension log as `[UiDebug][InputArea] ...` entries for troubleshooting paste/image issues in the webview. InputArea now also guards extension-driven `focusInput`: it suppresses textarea refocus when pointer interaction is very recent or another interactive element is active, and emits `focusInputApplied` / `focusInputSuppressed` debug events. Both Send/Steer and Cancel/Stop buttons are visible during processing; Escape cancels/stops the current response.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/ARCHITECTURE.md`

**Usage-Limit Deferred Send** - Claude-only deferred-send mode for temporary usage-limit errors. When the CLI returns a usage-limit reset message, the extension parses reset time, flips InputArea into `Send When Available`, and allows immediate queueing. The queue is tab-local (latest prompt wins), supports text and image payloads, schedules auto-send at `resetAt + 60s`, and retries every 15 seconds if the process is still busy at fire time. State and timers are cleared on session lifecycle transitions, provider switch away from Claude, and after a successful result. An opt-in **Auto-continue on limit** toggle in the status-bar Tools dropdown (`claudeMirror.autoContinueOnLimit.enabled`) auto-queues a fixed continuation prompt (`claudeMirror.autoContinueOnLimit.prompt`, default `המשך`) with no typing required, detecting the session-limit banner (`You've hit your session limit · resets 5pm`) via the parser and, secondarily, assistant text; re-arming each reset cycle for a persistent auto-continue loop.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/USAGE_LIMIT_DEFERRED_SEND.md`

**Scheduled Messages** - Users can schedule a message to be sent at a specific future time via a toggle in the send settings gear popover. A date/time picker sets the target time (default: 1 hour from now); the extension-side timer dispatches the message when the time arrives. A blue banner shows the scheduled message status with a cancel option. Only one scheduled message at a time (latest wins). State lives on the extension side (survives webview reloads) and is cleared on session lifecycle events. The shared InputArea flow is now wired for both Claude and Codex tabs; the Codex path keeps its own tab-local timer/state inside `CodexMessageHandler` and retries after 15 seconds if a turn is still busy at fire time. Mirrors the usage-limit deferred send architecture.

**StatusBar (Grouped Layout)** - Bottom status bar reorganized with a UX-first grouped design. Uses **AI Chip** compound control (`AIChip.tsx`) showing Provider+Model+Permissions in one segmented button that opens a config panel with provider pills, model/permissions selectors, and carry-context. Claude/Codex provider pills are clean-session shortcuts and are never disabled by current-tab busy/handoff state, including the active provider pill for opening another same-provider session; carry-context remains a separate idle-only handoff action. Features organized into **3 semantic group dropdowns**: **Session** (History, Plans, Prompts, Dashboard, Teams, Achievements), **Tools** (Git, Consult, Babel Fish, SkillDocs, Feedback/Bugs), **View** (TextSettings/Font, Vitals toggle+settings). Right side shows **passive metrics**: session clock, MCP status, and the usage bar with inline progress indicator. Uses `useStatusBarCollapse` with 3 responsive stages for left-side dropdown grouping (`full` >=650px: all groups visible; `collapsed` 380-650px: Session + merged "More"; `minimal` <380px: single "Menu") AND progressive right-side collapse that moves bar elements into dropdowns as width shrinks: **Stage 1** (<580px) session timer moves into View dropdown, **Stage 2** (<500px) MCP chip moves into Tools dropdown, **Stage 3** (<430px) usage metric moves into View dropdown. All thresholds use hysteresis (20px gap) to prevent flicker. Reduces ~25 inline buttons to ~7 visible elements while keeping every feature exactly 1 click away. Dropdowns open upward with click-outside dismiss, mutual exclusivity, and Escape key support. StatusBar action clicks for History/Plans/Prompts now emit `[UiDebug][StatusBar]` logs with click detail + layout/dropdown state.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/ARCHITECTURE.md`

**Global Tooltip System** - Unified, VS Code-themed tooltip rendered via a single `GlobalTooltip` React component mounted at the App root. Uses document-level event delegation to detect `mouseover` on any element with a `data-tooltip` attribute, then renders a positioned tooltip via `createPortal`. 400ms hover delay, auto-flips above/below trigger, shifts horizontally to stay within viewport, hides on scroll. Accessible (`role="tooltip"`, dynamic `aria-describedby`). Touch-device guard. All ~25 component files use `data-tooltip="..."` instead of native `title` attributes.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/GLOBAL_TOOLTIP_SYSTEM.md`

**Image Lightbox** - Full-screen overlay for viewing pasted/message images at natural size, annotating them (pencil/rect/arrow toolbar), and copying them to the OS clipboard with annotations baked in. Copy works via a Copy button in the toolbar or via right-click -> "Copy image" (a custom menu replaces VS Code's native context menu, which cannot copy images). Uses `navigator.clipboard.write` with `ClipboardItem('image/png')`. Portal-based component mounted at App root, driven by `lightboxImageSrc` Zustand state field.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/IMAGE_LIGHTBOX.md`

**TextSettingsBar** - In-webview UI for adjusting chat text font size, font family, and typing personality theme. Supports Hebrew-friendly font presets and five rendering themes: Terminal Hacker, Retro, Zen, Neo Zen, and **Clarity** (high-contrast theme that visually separates user input, Claude's process, and final answer). Settings are stored in Zustand and synced from VS Code configuration on startup and on change. (Per-message LTR alignment override is a separate per-message button on each MessageBubble — see `MARKDOWN_RENDERING.md`.)
> Detail: `Kingdom_of_Claudes_Beloved_MDs/TYPING_PERSONALITY_THEMES.md`

**ModelSelector / Codex Selectors** - Dropdowns in the AI chip for choosing provider-specific model behavior. Claude uses `ModelSelector`, a custom listbox that shows the current models (Default, Fable 5.2, Opus 5.6/5.5, Sonnet 5.6/5.5, Haiku 5.5) and keeps older and limited-availability ones under a collapsible "More models" row (`underMoreModels` in `CLAUDE_MODEL_OPTIONS`); it live-switches via `SessionTab.switchModel()`, which keeps the conversation of restored, resumed and forked tabs too (`session/modelSwitchPlan.ts`, `npm run test:model-switch`). Model selection is **per-session**: each tab tracks its own choice (`SessionTab.selectedModel` / `getSelectedModel()`), so picking a model in one session never changes another session's picker (in the same or another window); the `claudeMirror.model` setting only seeds the default for new tabs. Every spawn (including hibernation wake and reload restore) runs on the tab's own model via `session/tabSpawnModel.ts`, so the picker always matches what runs. It also exposes `ClaudeEffortSelector` (thinking effort -> `--effort`) and `ClaudeFastModeSelector` (Speed -> `--settings` overlay), which persist to `claudeMirror.effortLevel` and `claudeMirror.fastMode` and apply on the next session start. Codex uses `CodexModelSelector`, `CodexReasoningEffortSelector`, and `CodexServiceTierSelector`; values persist to `claudeMirror.codex.model`, `claudeMirror.codex.reasoningEffort`, and `claudeMirror.codex.serviceTier`, then apply on the next `codex exec` turn. `CodexModelSelector` loads `~/.codex/models_cache.json` when available and falls back to current OpenAI Codex options including GPT-6 Astra/Sol/Luna, GPT-5.6 Sol/Terra/Luna, GPT-5.5, GPT-5.4 Mini, and GPT-5.3-Codex-Spark. The Codex Reasoning selector supports model-dependent efforts through `ultra`, `max`, `xhigh`, `high`, `medium`, `low`, `minimal`, and `none`; when model cache metadata is present it filters to the selected model's supported levels. The Codex Speed selector passes Fast mode as `-c service_tier="fast" -c features.fast_mode=true` when selected. Shows the currently active runtime model label when connected; `claudeModelDisplay.ts` maps IDs like `claude-opus-4-7` to `Opus 4.7` in the AI chip, message badges, and dashboard metadata. Tests (Claude labels, main / More models split, context windows, price keys): `npm run test:claude-models`.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/ARCHITECTURE.md`
> Detail: `Kingdom_of_Claudes_Beloved_MDs/CLAUDE_MODEL_CONTROLS.md`
> Detail: `Kingdom_of_Claudes_Beloved_MDs/CODEX_FAST_MODE.md`

**PermissionModeSelector** - Dropdown in the status bar for choosing between "Full Access" and "Supervised" modes. Selection is persisted to VS Code settings (`claudeMirror.permissionMode`). In the Claude path, "Full Access" passes `--permission-mode bypassPermissions` and "Supervised" passes `--allowedTools` (read-only tool set). In the Codex path, "Full Access" passes `--dangerously-bypass-approvals-and-sandbox` and "Supervised" passes `--sandbox read-only`. Every Codex turn also passes `--skip-git-repo-check`, so Supervised works in folders that are not git repos or trusted in `~/.codex/config.toml`. Changes take effect on the next process/session start (Claude) or next turn spawn (Codex).

**GitPushButton** - One-click git add/commit/push via the `scripts/git-push.ps1` PowerShell script. The "Git" button in InputArea executes the script with the session tab name as commit message; the script commits only when there are changes but always pushes the current branch with `--follow-tags` (so `vsce publish` version commits and tags go too). Tests: `npm run test:git-push-script`. A companion gear button opens a configuration panel where users can ask Claude to set up or modify the git push settings (`claudeMirror.gitPush.*`). If not configured (enabled=false), clicking the Git button opens the config panel instead. Results appear as auto-dismissing toast notifications.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/GIT_PUSH_BUTTON.md`
> Detail: `Kingdom_of_Claudes_Beloved_MDs/ARCHITECTURE.md`

**CustomSnippetButton** - A user-configurable text snippet button in the status bar `Tools` group (next to Git). The user saves any text via a simple config panel (gear button); clicking the snippet button injects that text into the chat input box at the current cursor position (`claui-insert-snippet` window event). Text persists as the global setting `claudeMirror.customSnippet.text`. When empty, the button shows `Snippet` and clicking opens the config panel.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/CUSTOM_SNIPPET_BUTTON.md`

**Ultrathink Button & Glow** - Brain icon button in the input area with a 3-state cycle (off -> single -> locked -> off), plus a separate lock button rendered directly above it as a shortcut to toggle `locked` mode. Single mode prepends "ultrathink" for one prompt then resets. Locked mode auto-prepends on every prompt and highlights both the brain button and the lock button. On activation, plays one of 4 random CSS animations. The word "ultrathink" displays with an animated rainbow glow effect in chat messages.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/ULTRATHINK_BUTTON.md`

**Webview Animation Budget** - Rule for all webview animations: a decorative animation (effort badge glow, "ultrathink" glow, sub-agent status dot, skill pills, scene loops) has a finite iteration count and ends in under one minute, and a message older than one minute is drawn static (`.message-settled`); only indicators of an activity still in progress repeat. All ClaUi webviews share one renderer UI thread, so never-ending per-message animations saturate it. Tests: `npm run test:animation-budget`.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/WEBVIEW_ANIMATION_BUDGET.md`

**Prompt Navigation Arrows** - Up/down arrow buttons above the Send button that scroll the chat view to the previous/next user prompt. Filters messages by `role === 'user'`, tracks an index ref, and uses `data-message-id` DOM queries with `scrollIntoView({ behavior: 'smooth', block: 'center' })`. Navigation index resets when new messages arrive.

**Clear Session** - Button in the input area (and `/clear`) that resets all UI state (messages, cost, streaming) and restarts the CLI process. Sends `clearSession`; `MessageHandler.clearAndRestartSession` calls `SessionTab.restartFresh`, which suppresses the old process's exit and spawns a fresh session on the tab's own model, cwd/worktree, account and bridge backend.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/ARCHITECTURE.md`

**SessionStore** - Persists session metadata (ID, name, model, timestamps, first prompt) in VS Code `globalState`. The History command (`Ctrl+Shift+H`) first shows a source picker with two options: "Extension Sessions" (ClaUi-only sessions from SessionStore) and "All Sessions" (delegates to SessionDiscovery for disk-wide scan including CLI sessions). Extension Sessions shows session name, model, relative time, and first prompt line. Preserves existing names when sessions are resumed. Capped at 100 entries, sorted by most recently active. `claudeMirror.showHistory` now includes request-scoped diagnostics (`[showHistory#N] ...`) and an in-flight guard to prevent overlapping quick-pick flows.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/ARCHITECTURE.md`

**ConversationReader** - Reads full conversation history from Claude Code's local session storage (`~/.claude/projects/<project-hash>/<session-id>.jsonl`). When resuming a session, the CLI in pipe mode waits for user input before replaying messages. ConversationReader bypasses this by reading the JSONL file directly, merging partial assistant entries by message ID, filtering out tool_result and thinking blocks, and sending the conversation to the webview for immediate display. Used by `SessionTab.startSession()` during resume (not fork).
> Detail: `Kingdom_of_Claudes_Beloved_MDs/ARCHITECTURE.md`

**SessionTruncator** - Truncates JSONL session files for fork-with-context-reduction. When a user forks a conversation at message N, creates a new JSONL file containing only messages 0..N-1 (plus metadata). Classifies JSONL lines (real user, tool_result user, isMeta user, assistant, metadata), maps them to UI message indices mirroring ConversationReader's logic, determines the cut point, extends forward through agentic tool_use loops to avoid dangling tool_use blocks, and ensures the truncated file ends with an assistant message. The fork command uses `--resume <truncated-id>` (no `--fork-session`) so the CLI loads only the truncated context. Falls back to the original full-fork behavior on any failure. Path resolution uses the shared `sessionPathResolver` utility.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/FORK_CONTEXT_TRUNCATION_SPEC.md`

**SessionDiscovery** - Scans `~/.claude/projects/` filesystem to discover all Claude Code sessions on disk, including sessions created outside ClaUi. Provides `discoverAll()` (all workspaces) and `discoverForWorkspace()` (current only). Extracts first user prompt from JSONL files (first 16KB scan). Two-step QuickPick: scope selection then session picker with relative time and file size. Keybinding: `Ctrl+Alt+D`.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/SESSION_DISCOVERY.md`

**Project History Tree** - Persistent, collapsible `claudeMirror.projectHistory` sidebar TreeView (in the ClaUi Activity Bar, below Sessions) listing all on-disk conversations for the current project, grouped into collapsible date buckets (Today / Yesterday / Last 7 Days / Last 30 Days / Older). Sourced from `SessionDiscovery`, enriched with names/summaries from `SessionStore`. Click a leaf to resume in a new tab; context menu offers fork, reveal file, and delete; view title toggles project/all scope and refreshes. Auto-refreshes via a `.jsonl` FileSystemWatcher.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/PROJECT_HISTORY_TREE.md`

**PromptHistoryStore** - Persists user prompts at two scopes: project (`workspaceState`) and global (`globalState`). Prompts are saved on every `sendMessage`/`sendMessageWithImages` (and Codex text sends / edit-and-resend). Deduplicates consecutive entries, capped at 200 per scope. The webview requests history via `getPromptHistory` message and receives it via `promptHistoryResponse` (handled by both Claude and Codex message handlers).
> Detail: `Kingdom_of_Claudes_Beloved_MDs/ARCHITECTURE.md`

**Prompt History Panel** - Modal overlay with 3 tabs (Session / Project / Global) showing prompt history. Session tab uses in-memory `promptHistory` from the Zustand store. Project and Global tabs fetch from `PromptHistoryStore` via extension messaging. Includes text filter and click-to-insert into the input textarea. Opened via the "Prompts" button in the status bar (next to "History"). In collapsed mode, appears under the "More" dropdown.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/ARCHITECTURE.md`

**Error Banner Behavior** - Runtime errors from extension/webview messaging are stored in `store.lastError` and rendered by `App.tsx` as a top banner. Setup guidance errors (missing Claude/Codex CLI) stay persistent with action buttons. Generic command failures matching `Command failed (exit N)` auto-dismiss after 10 seconds, while still allowing manual dismiss.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/ARCHITECTURE.md`

**File Mention (@)** - Inline autocomplete triggered by typing `@` in the chat textarea. Searches workspace files via `vscode.workspace.findFiles()` with 150ms debounce, showing results in a popup above the input. Navigate with ArrowUp/Down, select with Enter/Tab/click. Replaces `@query` with the relative file path. Uses custom DOM events for extension-to-webview communication (same pattern as prompt history). All state is local to the `useFileMention` hook (not in Zustand).
> Detail: `Kingdom_of_Claudes_Beloved_MDs/FILE_MENTION.md`

**Slash Commands (/)** - Inline autocomplete triggered by typing `/` at the start of the input or after whitespace (backward scan, same rule as `@` mentions, so paths like `src/webview` do not trigger it), listing the built-in Claude Code commands (grouped catalog in `src/webview/data/slashCommands.ts`), filtered synchronously as you type. Navigate with ArrowUp/Down. **Picking a command runs it** (click or Enter in the popup, or a click in the full-list browser), matching the CLI - `applyNativeRoute` (shared by `runSlashCommand` and `sendMessage`) fires the native action for `/clear`+aliases (clearSession), `/compact [instructions]` (in-place compaction: posted to the CLI as the `/compact` text command; also on Tools > Compact Context and `Ctrl+Alt+K`), `/context` (reveal context strip), `/model <id>` (setModel), `/effort <level>` (setClaudeEffort), `/usage`+aliases (reveal usage widget) and `/resume`/`/continue` (open session picker); everything else is sent to the CLI verbatim as `/name`. Commands that need a value (`needsValue`: `/model`, `/effort`, `/goal`; or a required `<...>` arg; decided by `slashCommandNeedsArg`) are inserted into the input instead; and for commands with enumerable values (`/effort` -> levels, `/model` -> the model list) `useSlashCommand` opens a second autocomplete stage (`mode: 'arg'`) that lists the values filtered as you type, and picking one runs `/name value` immediately. Commands with no headless support (`unavailable` in the catalog - `/fork`, `/branch`, `/theme`, `/login`, the Terminal-appearance and Platforms groups, ...) stay listed but greyed with a "לא זמין" tag and cannot be run. The full grouped/searchable `SlashCommandBrowser` modal (rendered at the App root, gated on the `slashBrowserOpen` store flag) opens from a `/`-glyph button in the input `browse-stack` toolbar and the "Slash Commands" item in the status-bar Tools dropdown, and dispatches `claui-slash-command-selected` for InputArea to route. Typing `/name` + Send still smart-routes the same way. Webview routing reuses existing message types; `/compact` output (summary envelope, closing `num_turns: 0` result) is consumed by `MessageHandler` without rendering or recording a turn.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/SLASH_COMMANDS.md`

**Plan Approval UI** - When Claude calls `ExitPlanMode` or `AskUserQuestion`, ClaUi shows a CLI-matching 4-option approval bar: (1) clear context + bypass permissions, (2) bypass permissions, (3) manually approve edits, (4) type feedback. **In full-access mode** these two tools go through the CLI's `can_use_tool` control protocol: the CLI blocks until the user responds and the answer is injected back via `updatedInput` (a true synchronous pause), so the legacy stream-detection + nudge machinery is bypassed (`notifyPlanApprovalRequired` early-returns when `controlProtocolActive`). **In supervised mode** (no control protocol) the extension instead detects the tools via the `messageDelta` event with `stop_reason: 'tool_use'` and uses the fallback machinery: the bar **persists until user interaction**; for `ExitPlanMode`, approve actions close the bar without immediately sending user messages (the CLI auto-approves via allowedTools; immediate text would create spurious turns causing infinite loops), with a busy re-check that nudges `"Continue with the implementation."` on idle and a 30s max-wait failsafe. Reject/feedback send text to the CLI; `AskUserQuestion` responses are sent as user messages. `AskUserQuestion` renders **all** questions in the call (up to 4): a single question answers on click, multiple questions show stacked question groups with per-question option/custom-answer state, a progress line, and one Submit button gated on every question being answered; answers travel per-question via `questionAnswers` on `planApprovalResponse` so no question silently falls back to its first option. Option 1 clears the chat and implements the plan in a fresh session seeded with the plan (like the Claude Code CLI; `approvePlanInFreshSession`); Option 3 switches to supervised permission mode. Context usage percentage is shown when token data is available. Debugging adds approval-path logs (`[Permission]`, `[EPM_APPROVE]`, `[APPROVAL_STATE]`) and webview click telemetry (`[UiDebug][PlanApprovalBar]`) in `Output -> ClaUi`. Plan tool blocks render with distinct blue styling and show extracted plan text instead of raw JSON. `TodoWrite` blocks render as a dedicated visual task card with progress bar, status counters, and color-coded todo rows instead of raw JSON.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/CONTROL_PROTOCOL_PERMISSIONS.md` (full-access authoritative path)
> Detail: `Kingdom_of_Claudes_Beloved_MDs/ARCHITECTURE.md`
> Bug history (supervised fallback): `Kingdom_of_Claudes_Beloved_MDs/BUG_EXITPLANMODE_INFINITE_LOOP.md`

**Open Plan Docs** - "Plans" button in the status bar that opens HTML plan documents from both `Kingdom_of_Claudes_Beloved_MDs/` and the project root in the default browser. Files from both locations are merged and sorted by modification time (newest first), with a location tag (Kingdom/Root) in the QuickPick description. Single file opens directly; multiple files show a QuickPick. When no plan documents exist in either location, offers to activate the Plans feature by injecting a "Plan mode" prompt into the project's `CLAUDE.md` (with Hebrew or English language choice). Also available via Command Palette (`claudeMirror.openPlanDocs`). The command now logs request-scoped diagnostics (`[openPlanDocs#N] ...`) including scan duration/counts and picker cancel/select outcomes, with an in-flight guard for overlapping invocations.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/ARCHITECTURE.md`

**Editable Prompts** - Users can edit previously sent messages by hovering over a user message and clicking "Edit". The message content switches to an inline textarea. On send, all messages from the edit point onward are removed from the UI, the current CLI session is stopped, then **resumed** with `--resume <sessionId>` (without `--replay-user-messages` to avoid re-emitting old messages). The edited prompt is sent into the resumed session so Claude retains full prior conversation context. Only text-only user messages are editable (not images). The edit button is hidden while the assistant is busy. Edit refuses to start a fresh session when no session id is known (e.g. before init has fired); instead it surfaces an explicit error so prior context is never silently dropped. The session id is also seeded from disk when a session is restored (via `ClaudeProcessManager.seedSessionId`) so edit works immediately on restored tabs without waiting for the first turn.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/ARCHITECTURE.md`

**Fork Conversation** - Users can fork the conversation from any user message by hovering and clicking "Fork". The webview sends a truncated message history (everything before the selected user message) plus the selected message text. `claudeMirror.forkFromMessage` creates a new tab using the same provider as the source session. Claude tabs use a **single-phase fork** (matching `BackgroundSession.startFork`): the new tab spawns `claude --resume <id> --fork-session`, posts the parent's history to the webview via `forkInit`, and pre-fills the selected text in the input area. The CLI stays alive on the (not-yet-forked) session and waits for stdin input. When the user presses Send, the CLI receives the message, performs the fork, and emits `system/init` with the new forked session id; the webview's `sessionStarted` is updated automatically and the conversation continues normally on the forked session. Codex tabs use a simple UI-level fork (new Codex session, copied history snapshot in the webview, and the forked message prefilled in the input box, without resuming the original thread). **BTW (Side Thought)**: Right-click anywhere in the message list to open the chat context menu (Copy / Paste / "btw...", plus a "Copy link" item when the right-clicked target is a link — a web URL or a file path — see `MARKDOWN_RENDERING.md`). In compose mode, users can either open a new tab (same fork flow as above) or click **Send** to start an in-place floating side chat. Claude tabs route BTW chat through `BackgroundSession` (forked Claude side process). Codex tabs route BTW chat through `CodexBackgroundSession` (dedicated Codex side thread, seeded with clipped recent context from the current tab). This keeps BTW chat isolated from the main message stream while using the active provider. Key files: `BtwContextMenu.tsx`, `BtwPopup.tsx`, `MessageBubble.tsx` (Fork button), `MessageList.tsx` (handlers for both fork and BTW), `MessageHandler.ts` / `CodexMessageHandler.ts` (BTW + fork routing), `BackgroundSession.ts` / `CodexBackgroundSession.ts`, `SessionTab.ts` / `CodexSessionTab.ts`, `commands.ts` (`claudeMirror.forkFromMessage`), `App.tsx` (fork completion logic), `InputArea.tsx` (`fork-set-input` listener).
> Detail: `Kingdom_of_Claudes_Beloved_MDs/ARCHITECTURE.md`

**Session Vitals** - Visual session health dashboard with 4 components: Session Timeline (vertical color-coded minimap alongside messages, click-to-jump), Weather Widget (animated mood icon reflecting error/success patterns), Turn Intensity Borders (colored left border on assistant messages based on tool activity), and a Vitals toggle button in the StatusBar. The Vitals gear dropdown (`VitalsInfoPanel`) also hosts quick settings utilities including API key management and Claude CLI account Login/Logout/Refresh controls (status shown as email + subscription type when available). Data pipeline: `MessageHandler` builds `TurnRecord` on each CLI result event, sends to webview via `turnComplete` postMessage, stored in Zustand (`turnHistory[]`, `turnByMessageId{}`). Weather mood recalculated on each turn via sliding window algorithm. All components hidden when vitals disabled.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/SESSION_VITALS.md`

**Skill Visual Indicator** - Three-layer visual system for Skill tool invocations: (1) SkillBadge in the message stream -- magenta-accented card with skill name chip and "invoking..." streaming label; (2) Status bar skill pill -- animated magenta pill with glowing dot, appears during active invocation, disappears on turn completion; (3) Turn category integration -- `'skill'` category with magenta color (`#e040fb`) in timeline segments, intensity borders, and dashboard charts.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/SKILL_VISUAL_INDICATOR.md`

**Adventure Widget** - Pixel-art dungeon crawler that visualizes session activity as a thin-wall maze grid. Each CLI turn extends the maze and maps to an encounter: scrolls (Read), anvils (Edit), traps (errors), dragons (3+ errors), treasure (recovery). Canvas 2D engine with 4x4 mini sprites on a 40x40 cell maze, PICO-8 palette, BFS pathfinding, state machine (IDLE/WALKING/ENCOUNTER/RESOLUTION). Extension-side `AdventureInterpreter` converts `TurnRecord` to `AdventureBeat` via deterministic rules. Toggleable separately from main vitals.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/ADVENTURE_WIDGET.md`

**Display Mode Slider** - A 4-position slider in the Vitals panel selects the active display mode: **Normal** (default, standard output), **Summary**, **Visual Progress**, or **Detailed Diff**. All modes are mutually exclusive -- the slider sets all 3 boolean flags atomically. Replaces the previous individual toggles.

**Summary Mode** - When enabled, splits the chat area 50/50: a full-height animated visualization panel on the left, and text-only messages on the right. Animation type is session-fixed (randomly chosen from 5 types: Building Blocks, Progress Path, Puzzle Assembly, Rocket Launch, Growing Tree). Each tool call visibly advances the animation (continuous progression, full at ~50 tools). Tool blocks are hidden from messages. Persists across sessions.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/SUMMARY_MODE.md`

**Visual Progress Mode (VPM)** - Card-based visual progress display that shows what Claude is doing in real time. Each tool action generates an animated card with a category-specific SVG character illustration and a template description. Cards flow in a vertical timeline with connecting arrows in a 340px side panel alongside messages. Extension-side `VisualProgressProcessor` maps tool events to 10 categories (reading, writing, editing, searching, executing, delegating, planning, skill, deciding, researching), emits template cards at `toolUseStart`, enriches with full input details at `blockStop`, and optionally queues Haiku API calls for AI-generated natural language descriptions (max 2 concurrent, cached, 8s timeout). Webview uses upsert logic so cards update in-place. AI descriptions toggle separately.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/VISUAL_PROGRESS_MODE.md`

**Achievements / Trophy** - Gamification system that awards badges for coding milestones. Features: 30 achievements across 7 categories (debugging, testing, refactor, collaboration, session, architecture, productivity), 4 rarities, XP-based leveling (15 tiers), per-session goals (7 templates), daily streaks, file/language tracking, frontend/backend classification, error cycle detection, toast notifications with optional sound, session recap card with AI insights, and full i18n (EN+HE). AI Session Insight: spawns Sonnet CLI once per day at session end for deeper analysis (quality, pattern, XP bonus). Includes a live recap snapshot request (`requestSessionRecapSnapshot`) used by an idle reminder nudge (1 hour idle, with Later=3h deferral / Dismiss) without ending the session. Edit-and-resend now abandons the current achievement session state and restarts cleanly without emitting a false session recap. **Community / GitHub Sync**: Publish achievements to a public GitHub Gist, discover and compare with other developers via friend lookup, generate shields.io dynamic badges and markdown profile cards for GitHub README. Backend: `AchievementEngine`, `AchievementCatalog`, `AchievementStore`, `AchievementService`, `AchievementInsightAnalyzer`, `GitHubSyncService`. Frontend: `AchievementPanel`, `CommunityPanel`, `ShareCard`, `AchievementToastStack`, `SessionRecapCard`, `achievementI18n.ts`.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/ACHIEVEMENTS.md`

**Analytics Dashboard** - Full-screen overlay with three modes: **Session** (7 tabs: Overview, Tokens, Tools, Timeline, Commands, Context, Usage), **Project** (5 tabs: Overview, 30 Days, Sessions, Tokens, Tools), and **User** (Token Ratio, Memory). A pill toggle in the header switches modes (blue=Session, purple=Project, amber=User). Session mode shows current-session analytics from Zustand `turnHistory`. Project mode aggregates `SessionSummary` records across all past sessions in the workspace, persisted in `ProjectAnalyticsStore` (VS Code `workspaceState`, survives restarts). User mode shows global user-level analytics from VS Code `globalState` (shared across all workspaces). Session summaries are auto-saved from ALL exit paths (normal exit, crash, tab close, VS Code close, session clear, edit-and-resend) via `flushTurnRecords()` + `analyticsSaved` guard to prevent data loss and double-save. Project data is loaded on demand. Usage and Token Ratio period chips use a fixed period list (`5 Hours`, `24 Hours`, `7 Days`, `14 Days`, `30 Days`, `2 Months`) and show empty states when a specific bucket has no data.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/ANALYTICS_DASHBOARD.md`

**Project 30 Days Tab** - Additional Project-mode analytics tab that filters `projectSessions` to the last 30 days (`startedAt >= now - 30d`) and reuses `ProjectOverviewTab` charts/metrics on the filtered subset. Displays contextual count + cutoff date banner and an empty-state message when no recent sessions exist.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/PROJECT_30_DAYS_TAB.md`

**TurnAnalyzer** - Background semantic analysis engine (enabled by default). After each turn completes, spawns a one-shot Claude CLI process (using `claudeMirror.analysisModel`) to classify user mood, task type, outcome, and bug repetition. Results arrive asynchronously and merge into `turnHistory` via `turnSemantics` postMessage. Includes queue (max 20), per-session cap, timeout, and enable flag for cost control.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/ANALYTICS_DASHBOARD.md`

**Memory Monitor** - User-mode dashboard tab that streams a live snapshot of process memory consumption every 2.5s while open. Reports VS Code total RSS, Extension Host heap+RSS via `process.memoryUsage()`, and per-tab CLI process trees (cmd.exe / node.exe descendants spawned for each ClaUi tab) via PowerShell process counters (`Get-Counter` PID / parent PID / working set). VS Code process categorization identifies the current Extension Host by PID, separates the main Code process by parent relationship, and groups the rest as contextual VS Code processes. CLI roots are enumerated through `TabManager.enumerateCliProcesses()` which reads new `cliPid` getters on `ClaudeProcessManager` and `CodexExecProcessManager`. Sampling stops on tab unmount and on `MessageHandler.dispose`. Caveat: VS Code shares one Extension Host across all extensions, so the host RSS is not isolated to ClaUi -- only the CLI tree column is precisely attributable.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/ANALYTICS_DASHBOARD.md`

**Token-Usage Ratio Tracker** - Correlates token consumption with Anthropic usage percentage to answer "how many tokens equal 1% of usage?" Uses cost-weighted token calculation (Output=5x, CacheWrite=1.25x, Input=1x, CacheRead=0.1x) so the ratio accurately reflects actual API spend. Global singleton (`TokenUsageRatioTracker`) injected via extension.ts -> TabManager -> SessionTab -> MessageHandler. Samples every 5 turns: records cumulative weighted tokens, fetches usage % via `UsageFetcher`, computes delta-based `tokensPerPercent` ratio. Stores up to 500 samples in VS Code `globalState` (persists across sessions). Groups samples by billing bucket, computes per-bucket summaries (avg, latest, trend). Displayed in the dashboard's **User** mode (top-level, alongside Session and Project) since it operates at user level, not session or project level. Dashboard `TokenRatioTab` shows summary cards with cost weight info, Recharts trend line, raw + weighted token columns in samples table. The trend chart uses period-aware X-axis labels (time for 5/24-hour buckets, date for 7-day+ buckets). Serialized write queue prevents race conditions from concurrent tabs.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/ANALYTICS_DASHBOARD.md`

**Auto Skill Generation** - Automatically generates Claude skills from accumulated SR-PTD documentation files. Scans a configurable docs directory, maintains a persistent document ledger (fingerprint-based change detection), and triggers a phase-orchestrated pipeline when the pending document count reaches a configurable threshold. The pipeline runs 8 phases: non-AI phases (B, C.0-C.1, C.5, sanity) execute as Python subprocesses, while AI phases (C.2 tag enrichment, C.3 incremental clustering, C.4 cross-bucket merge, D skill synthesis) use Claude Code CLI one-shot calls -- no API key required. Features configurable min-docs thresholds (C3 minDocsPerBucket=3, C4 minDocsPerSkill=3), aggressive merge bias (maxSkillsPerRollup=2), 120-char trigger-first descriptions, lower dedup upgrade threshold (0.45), usage tracking via `SkillUsageTracker` (`_usage.json`), and auto-archiving when skills exceed maxSkills cap (50). 3-tier deduplication, atomic install with backup/rollback, cross-process locking, resume support. Backend: `SkillGenStore`, `SkillGenService`, `PhaseOrchestrator`, `ClaudeCliCaller`, `phases/*`, `DeduplicationEngine`, `SkillInstaller`, `SkillUsageTracker`. Frontend: `SkillGenPanel`.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/SKILL_GENERATION.md`

**SR-PTD Bootstrap** - On activation, automatically installs the bundled SR-PTD skill to `~/.claude/skills/sr-ptd-skill/` and injects post-task documentation instructions into the project-level `CLAUDE.md`. Skill files are only overwritten when the bundled version changes (size comparison). CLAUDE.md injection uses marker-based duplicate detection (`MANDATORY: Post-Task Documentation (SR-PTD)`). The docs save path in the template uses the configured `claudeMirror.skillGen.docsDirectory` value. Enabled by default, can be disabled via `claudeMirror.srPtdAutoInject`.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/SKILL_GENERATION.md`

**Prompt Enhancer** - AI-powered prompt rewriting that improves user prompts before sending. Uses a one-shot `claude -p` CLI call with a meta-prompt applying advanced prompt engineering (scaffolding, structure, context cues). Manual mode: sparkles button or Ctrl+Shift+E opens a comparison panel showing original and enhanced prompts stacked vertically for side-by-side review. Auto mode: intercepts Send, enhances, then auto-sends (falls back to original on failure). Gear popover with auto-enhance toggle and model selector. Configurable via `claudeMirror.promptEnhancer.*` settings.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/PROMPT_ENHANCER.md`

**Babel Fish (Unified Translation)** - Bi-directional translation layer that lets users work in their native language while Claude Code receives and responds in English. One master toggle in the StatusBar enables auto-translation in both directions: user prompts are translated to English (via PromptTranslator), and Claude's responses are auto-translated back to the user's chosen language (via MessageTranslator). Settings panel accessible via "Babel Fish" button next to Vitals, with language selector and info (!) explainer. Supports 10 languages. Both translators use Sonnet 4.6.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/PROMPT_TRANSLATOR.md`

**Codex Consultation** - Consult an external GPT expert (Codex) directly from the chat UI. A "Consult" button in the StatusBar opens an input panel where the user types a question. The question is sent to the Claude CLI session as a structured prompt instructing Claude to enrich it with system context and call the `mcp__codex__codex` MCP tool. The Codex response streams into the chat, and Claude continues development based on the advice.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/CODEX_CONSULTATION.md`

**File Path Insertion / Drag-and-Drop** - Shift+drag files onto the chat panel (VS Code only passes drags to webviews while Shift is held): VS Code Explorer / tab items and Windows File Explorer / Desktop items insert their ORIGINAL paths (OS drops are matched against the Explorer selection, which the extension reads via Shell.Application COM while the user drags); items with no location on disk fall back to inline images or copies in `%TEMP%\claui-dropped-files`. Other flows: `+` file picker, Explorer context command `ClaUi: Send Path to Chat`, `Ctrl+Alt+Shift+C` (active editor file path); all end in `filePathsPicked`.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/FILE_DRAG_AND_DROP.md`

**FormspreeService** - Standalone service for sending user feedback (text + optional file attachments) to the developer via Formspree.io. Write-only endpoint, no secrets in the codebase. Supports native multipart file uploads (paid plan) with automatic fallback to base64-embedded files in the message body (free plan). 15-second timeout, logger injection, follows GitHubSyncService patterns.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/FORMSPREE_FEEDBACK.md`

**Full Bug Report** - Comprehensive in-extension bug reporting. 4th option in the Feedback QuickPick. Opens an overlay panel with two modes: Quick Report (required text description + auto-collected diagnostics) and AI-Assisted Report (chat with Claude Sonnet for guided diagnosis, with script suggestion approve/reject). Auto-collects system info, VS Code environment, CLI versions, and recent logs. Packages everything into a ZIP via `adm-zip` and submits via `FormspreeService`. Privacy-first: nothing sent until explicit user approval. Backend: `BugReportService`, `DiagnosticsCollector`. Frontend: `BugReportPanel`.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/BUG_REPORT_FEATURE.md`

**Agent Teams** -- Visualization and flow control for Claude Code's experimental Agent Teams feature. Auto-detects team creation/deletion from CLI stream (`TeamCreate`/`TeamDelete` tool_use blocks). Watches `~/.claude/teams/{name}/` and `~/.claude/tasks/{name}/` directories for live state updates (config, tasks, inbox messages) via `TeamWatcher` (EventEmitter, 100ms debounce, 2s polling fallback). Full-screen overlay panel with 4 tabs: Topology (agent cards with status dots and pulse animation), Tasks (kanban board with inline add), Messages (chronological feed with inline send), Activity (per-agent status with shutdown). Draggable floating widget shows team name, agent counts, and task progress bar. **Inline chat visualization**: `AgentSpawnBlock` renders specialized cards for `Agent`/`Task`/`dispatch_agent` tool_use blocks with type badge (Explore=orange, Plan=blue, general-purpose=purple), pulsing status dot, description, and collapsible prompt/result. `AgentHierarchyBlock` renders nested sub-agent trees with connector lines. `TeamInlineWidget` renders compact inline team cards with member status dots. `ToolUseBlock` delegates to these components when detecting agent/team tool names. `MessageBubble` pairs agent tool_use blocks with their tool_result for inline display. Backend: `TeamDetector`, `TeamWatcher`, `TeamActions`, `TeamTypes`. Frontend: `TeamPanel`, `TeamStatusWidget`, `TopologyTab`, `TasksTab`, `MessagesTab`, `ActivityTab`, `AgentSpawnBlock`, `AgentHierarchyBlock`, `TeamInlineWidget`. Keybinding: `Ctrl+Alt+T`.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/AGENT_TEAMS.md`

**Chat Search** -- Search bar for finding text across chat messages. Two scopes: Session (instant client-side filtering of loaded messages with match navigation and message highlighting) and Project (extension-side raw string search across JSONL session files with 300ms debounce, cancellation, max 50 results). Activated via StatusBar > Session > Search or `Ctrl+Shift+F`. Backend: `ChatSearchService`. Frontend: `ChatSearchBar`.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/CHAT_SEARCH.md`

**Admin Usage Dashboard** -- Team-wide API cost tracking and developer usage analytics. Developers opt-in to hourly reporting via a consent dialog + register command (`ClaUi: Register for Usage Reporting`). The extension's `DeveloperUsageReporter` accumulates **numeric token counts only** (per model/type, never code/prompts) in VS Code `globalState`, computes hourly deltas, and POSTs them to the coordination server with a bearer token (stored in `SecretStorage`). The server's `UsageStore` persists reports to JSONL (developers.json, usage.jsonl) and maintains in-memory aggregates. Admins log into a standalone web SPA at `/admin` (served alongside the WebSocket server on the same port) using credentials from `CLAUI_ADMIN_USER` / `CLAUI_ADMIN_PASSWORD` environment variables. The dashboard displays KPIs (total cost, model breakdown, developer count), a leaderboard ranked by cost (with cost-share percentages), cost-over-time charts, and three alert types (budget breach, usage spike, inactive developer). Admins can edit the API price list (seeded from official Anthropic rates) and set alert thresholds; price changes retroactively re-cost history. Backend isolation: `UsageStore` (JSONL + in-memory registry), `UsageAggregator` (windowing, leaderboard, alerts), `CostCalculator` (token-to-dollar conversion with "unknown" fallback for unpriced models), `AdminAuth` (JWT session tokens with constant-time credential compare), `UsageHttpServer` (REST API endpoints). Frontend: `public/admin/index.html` with RTL Hebrew layout, responsive grids, and Recharts visualizations. Privacy: only numeric token counts leave the client; heartbeat-only developers (no usage) still update `lastReportAt` to disambiguate from offline. Developer token stored in SecretStorage, registration gated by shared secret (re-uses `CLAUI_SESSION_TOKEN`), and heartbeat silently retries on network failure.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/ADMIN_USAGE_DASHBOARD_TECH_PLAN.md`

**Remote Server & Data Capture** -- (Archived) Historical technical reference for two planned capabilities. The actual remote implementation uses a simpler provider/CLI override approach via Happy provider.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/Archive/plans/REMOTE_SERVER_AND_DATA_CAPTURE.md`

**Happy Provider (remote)** -- Integration with Happy Coder, an external remote AI coding relay that enables cross-device Claude Code sessions (local-to-mobile and back). ClaUi's role is a thin CLI-swap layer: the internal provider id remains `'remote'`, and the implementation reuses the standard `SessionTab` + `ClaudeProcessManager` pipeline, only swapping the executable path to Happy CLI via `ProcessStartOptions.cliPathOverride`. All remote/mobile capabilities are handled by the external Happy CLI and its relay server, not by ClaUi. Auth flow uses QR code / device auth via `happy auth` in a VS Code terminal (`claudeMirror.authenticateHappy`), and `SessionTab` detects auth-required stderr patterns to show targeted guidance.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/REMOTE_SESSIONS.md`

**Particle Accelerator** -- Local-only command output compressor that intercepts Bash commands from coding agents (Claude/Codex), routes eligible commands through a `claui-run` CLI, redacts secrets, filters/compresses noisy output, preserves exit codes, and writes trace files for analytics. Architecture: extension-side service (`ParticleAcceleratorService`) manages lifecycle, installer, context store, trace reader, hook manager, and daily reports. A standalone CLI runner (`claui-run`, separate webpack target) executes commands in isolation with no network access. Pre-tool-use hooks rewrite eligible Bash commands to route through `claui-run` with base64url-encoded arguments. Three-tier filter architecture: (1) specialized TypeScript filters (npm/pnpm/yarn, pytest, jest/vitest, tsc, eslint, git semantic) for structurally complex output, (2) declarative filter engine with 55 built-in definitions covering Docker, Go, Rust, .NET, K8s, Cloud/Infra, C/C++, linters, and more, (3) generic fallback. User-defined custom filters via `.claui/filters.json`. Command eligibility: three-phase classification with pipe stripping, redirect/substitution rejection, expanded allow list (~80 commands). Configurable budget profiles (balanced/strict/verbose). Three-tier retention: raw logs (7d/100MB), traces (30d/10k), daily reports (90d). UI: StatusBar badge, VitalsInfoPanel toggle, Dashboard "Particle Accelerator" tab with settings and aggregate stats.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/PARTICLE_ACCELERATOR.md`

**Secret Protection Broker** -- Multi-boundary, destination-aware DLP broker that extends Particle Accelerator's terminal-output redaction into a comprehensive secret protection system across 13 boundaries: prompt submission, context expansion, file exposure, command preflight/output, MCP request/response, browser capture, Git diff/publish, persistence, telemetry/diagnostic export. Foundation types define the full data model (`DlpEvent`, `DlpDestination`, `DlpFinding`, `RedactionToken`, `DlpDecision`, `AuditEvent`, `PolicyConfig`). Project-level policy via `.claui/secret-protection.policy.json` controls protected paths, allowed providers/remotes, command risk classes, and exception scoping. VS Code settings under `claudeMirror.secretProtection.*` (11 settings: mode, per-boundary scan toggles, entropy scanner opt-in, audit retention). Core detection engine: 10 scanner implementations (6 core: env values, regex rules, entropy, path sensitivity, structured payloads including JSON/YAML/multipart form fields, PII/topology; 4 boundary-specific: `ExtensionOutboundScanner` for extension context leaks, `WebviewOutboundScanner` for user input secrets, `ServerOutboundScanner` for outbound API/MCP/telemetry data, `GitPublicationScanner` for git diffs including binary files) orchestrated by `CompositeSecretScanner` with severity-based dedup, settings-gated registration, and 100ms perf budget. 13 rule packs (45 rules, each with explicit `FindingType`) covering cloud providers, API tokens, VCS, protected files, PII, internal topology, and exfiltration commands. `RedactionEngine` handles severity-prioritized overlap and chunked streaming redaction. `CommandRiskClassifier` provides 16 command risk classes. `AuditStore`, `AuditEventWriter`, and `ComplianceReporter` persist JSONL audit events, expose filters/stats, prune by retention, and generate SOC 2 / GDPR evidence summaries. `DestinationClassifier` maps boundaries to trust tiers. **Orchestration layer**: `PolicyEngine` implements a destination-aware decision matrix with mode-aware evaluation (off/observe/balanced/strict), hard-block rule enforcement, HMAC allowlisting, and exception checking; `ApprovalEngine` and `ExceptionStore` provide server-side approval gating and temporary allowlist persistence for enforced boundaries. `SecretProtectionBroker` provides boundary-specific scan methods (prompt, context, file, command, terminal, MCP, browser capture, git, persistence, diagnostic export) with fail-closed error handling. **Active wiring**: prompt scanning in `MessageHandler`/`CodexMessageHandler` with per-message `secretsDetected` / `redactionApplied` metadata and UI badges, browser/image capture approval gating for image prompt sends, git publication scanning in `handleGitPush()` (both handlers), MCP tool arg scanning in Claude/Codex pre-tool-use hooks (`mcp__` tool interception, fail-closed on scanner errors), diagnostic export scanning in `BugReportService.submit()`, Codex DLP redaction guidance via appended session instructions, and webview status/settings/audit/manifest panels via `secretProtection*` messages. `SecretProtectionService` manages lifecycle and audit/report API. `SafePersistenceGuard` wraps trace/log writes. CLI pipeline integration adds `CompositeSecretScanner` to `claui-run`.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/SECRET_PROTECTION_BROKER.md`

**Secret Protection Demo Test Harness** -- Comprehensive evidence-producing test suite for the Secret Protection Broker covering all 13 DLP boundaries, all rule packs, and all enforcement modes. Wired boundaries execute through `SecretProtectionBroker`; `git.diff`, `mcp.response`, and `telemetry.export` are recorded as scanner-only. 26 fixtures (21 dirty, 5 clean) include rule-aligned `minimumExpectedFindings`, expected rule IDs/finding types, severity floors, and clean negative cases. Outputs include `demo-results.json`, `live-evidence.json`, `screenshot-manifest.json`, audit JSONL, no-regression clean workflow proxy evidence, policy decision matrix, acceptance failures, and a generated HTML report.
> Detail: `tests/secret-protection-demo/DEMO_GUIDE.md`

**Super Particle Accelerator (SPA)** -- Hook-based secret write guard that intercepts every AI agent write operation (Edit, Write, Bash file-writes, MCP writes, git commit/push) and, in block mode, denies any attempt to write API keys, tokens, credentials, or other secrets into the codebase; audit mode is strictly log-only and never blocks. Runs as Claude Code and Codex hooks (PreToolUse, PermissionRequest, PostToolUse, Stop). Architecture: deny-first waterfall policy engine with 5 gates (no findings, placeholder filter, public-path rule that in block mode no exception can override, gitignored env file audit, exception matching). PathClassifier maps files to risk levels (public-client-code, generated-public-artifact, server-code, local-secret-file, unknown-repository-file). GitStateScanner verifies gitignore status and scans staged/unstaged/untracked files. Per-session baselines prevent blocking pre-existing secrets in Stop hook. Single source of truth: `runtime-enabled.json` (rewritten by `reconcile()` on init, settings change, toggle, and mode change; `enabled:false` in the file overrides stale spawn-time env vars, so a mid-session disable reaches running agents). Extension-side: SuperParticleAcceleratorService manages lifecycle, reconciliation, and drift detection (`disabled-drift` status when the setting is off but stale hooks/runtime file remain), SuperParticleAcceleratorHookManager installs SPA hooks BEFORE PA hooks with per-matcher status verification plus `hasAnySpaHook()` residue detection, SuperParticleAcceleratorEnvBuilder always injects CLAUI_SPA_STORE_DIR (even when disabled). UI: status pushed to the webview on `ready` so the badge is truthful from first paint (On/Audit/Off/Stale/Warn), modal SPA panel with enable toggle, mode selector, audit event viewer, and a Force-cleanup action for drift. Configurable via `claudeMirror.superParticleAccelerator.*` (11 settings).
> Detail: `Kingdom_of_Claudes_Beloved_MDs/SUPER_PARTICLE_ACCELERATOR.md`

**Workspace Access Guard (WAG)** -- Hook-based filesystem boundary enforcer that prevents AI coding agents (Claude Code and Codex) from reading, writing, or searching files outside user-approved working folders or inside organization-denied folders (credential stores, browser profiles, SSH keys, cloud configs). Claude coverage uses PreToolUse hooks; Codex coverage uses PreToolUse hooks plus a Bash PermissionRequest hook. WAG entries are installed BEFORE SPA and PA hooks. Architecture: Windows path normalizer handles Git Bash `/c/`, WSL `/mnt/c/`, `%ENV%`, `$ENV`, `~`, relative paths, and symlinks/junctions; segment-aware containment uses `path.win32.relative()` (not prefix matching); command parser tokenizes Bash commands and classifies 10 access kinds (recursive-file-read, file-write, git-operation, network-or-exfiltration, unknown-file-access, etc.); two-layer policy: user-allowed roots + organization-denied roots (deny always wins), including wildcard denied roots and deny-by-default when no allowed roots exist. Runtime hooks load the complete `runtime-enabled.json` settings snapshot and apply env overrides for hook-time toggles; direct file tool requests with no parseable path fail closed. Organization policy loads from `C:\ProgramData\ClaUi\workspace-access-guard.policy.json` with 20 built-in Windows denied roots as fallback. JSONL audit logging records denied/audit decisions without file contents. Extension-side: `WorkspaceAccessGuardService` manages lifecycle, hook installation, user roots store, org policy loader, test helpers, and env injection through `SessionTab`/`CodexSessionTab` process managers. UI: Dashboard Tools tab card for enable/mode, allowed roots, org policy status, audit preview, and path/command testing. Configurable via `claudeMirror.workspaceAccessGuard.*` (14 settings). Tests: `tests/workspace-access-guard/*`.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/WORKSPACE_ACCESS_GUARD.md`

**ClaUi Training Guide (Hebrew)** -- User-facing training document for external development teams (Codex / Claude Code / Copilot users): what ClaUi is, high-level architecture, key productivity features, the four protection layers (WAG -> SPA -> PA hook order, plus the DLP Secret Protection Broker), recommended team settings and rollout order, real-work scenarios, safe-usage do/don't rules, practical tips, and known coverage limits (Copilot and Bridge providers are not covered by ClaUi hooks).
> Detail: `Kingdom_of_Claudes_Beloved_MDs/CLAUI_TRAINING_GUIDE.md`

**Workstream Map** -- Subway-map style visualization that groups sessions into logical workstreams (coherent threads of work with a goal, status, and history). AI-powered classification pipeline: scoped to open-tab sessions + last 3 days, heuristic pre-clustering (git branch, file overlap Jaccard, temporal proximity), then Sonnet classification via stdin-piped CLI call. Explicit external folder import lets the user enter a folder path and digest supported documents (`md/txt/json/yaml/html/xml/docx`, capped) into a dashed `external_folder` workstream with source-file evidence; normal reclassification preserves those imported workstreams. Stations represent meaningful events (milestones, decisions, blockers, discoveries). SVG deterministic lane layout with visual encodings for status, confidence, type. Layers: Current State, Resume View, Plan Overlay, Resolve Mode. Backend: `WorkstreamManager` orchestrator + 14 service classes. Frontend includes `UserPortfolioView`, `PortfolioProjectMap`, `ProjectMapView`, and shared SVG primitives. Claude and Codex tabs both route Workstream Map/Portfolio messages through the shared manager. Includes **User Portfolio View** (cross-project): `UserPortfolioManager` + `UserPortfolioStore` use `globalState` for cross-workspace persistence; project health scoring (healthy/needs_attention/blocked/stale), cross-project resume recommendations, path validation for deleted projects, and a stacked full-map overview that renders every cached project workstream with simple project separators. Portfolio auto-open is suppressed for unclassified current workspaces so the empty Project Map remains available for first classification. Commands: `claudeMirror.openWorkstreamMap`, `claudeMirror.openWorkstreamPortfolio`.
> Detail: `Kingdom_of_Claudes_Beloved_MDs/WORKSTREAM_MAP.md`

---

## Configuration

| Setting | Default | Description |
|---------|---------|-------------|
| `claudeMirror.cliPath` | `"claude"` | Path to Claude CLI executable |
| `claudeMirror.happy.cliPath` | `"happy"` | Path to the Happy Coder CLI executable (used by provider `'remote'`) |
| `claudeMirror.useCtrlEnterToSend` | `true` | Ctrl+Enter sends, Enter adds newline |
| `claudeMirror.autoRestart` | `true` | Auto-restart process on crash |
| `claudeMirror.chatFontSize` | `14` | Font size (px) for chat messages (10-32) |
| `claudeMirror.chatFontFamily` | `""` | Font family for chat messages (empty = VS Code default) |
| `claudeMirror.typingTheme` | `"neo-zen"` | Response rendering personality theme: "terminal-hacker", "retro", "zen", "neo-zen", or "clarity" (Clarity separates user input in blue, process in purple, and final answer in green) |
| `claudeMirror.messageColorScheme` | `"default"` | Chat message background palette: "default" (blue/violet), "ocean" (teal/indigo), "sunset" (amber/rose), "mono" (subtle), or "off". Picked via the "Message colors" dropdown in the text settings panel. See `TYPING_PERSONALITY_THEMES.md` |
| `claudeMirror.autoNameSessions` | `true` | Auto-generate tab names from first message (Claude: Haiku, Codex: one-shot codex exec) |
| `claudeMirror.blockedPrompt.saveTextFile` | `true` | Save the text of a prompt a security hook refused to a local file (extension storage, deleted after 30 days) and link to it from the blocked bubble. See `BLOCKED_PROMPT_NOTICE.md` |
| `claudeMirror.showWhatsNew` | `true` | After an update that ships announced features, show a one-time toast and the in-panel What's New banner. Off = silent; `ClaUi: What's New` still works. See `WHATS_NEW.md` |
| `claudeMirror.activitySummary` | `true` | Periodically summarize tool activity in busy indicator via Haiku |
| `claudeMirror.activitySummaryThreshold` | `3` | Tool uses before triggering an activity summary (1-10) |
| `claudeMirror.model` | `""` | Claude model to use for new sessions (empty = CLI default; choices include Mythos 5.2 and Mythos 5.1 (limited availability: Anthropic-verified organizations only), Mythos 5 [Blocked], Fable 5.2, Fable 5.1, Fable 5, Opus 5.6, Opus 5.5, Opus 5, Opus 4.8/4.7/4.6, Sonnet 5.6/5.5/5/4.6/4.5, Haiku 5.5, and Haiku 4.5; Sonnet 5.5 needs Claude Code CLI 2.1.284+, Haiku 5.5 needs 2.1.293+, Fable 5.2 needs 2.1.321+, Opus 5.6 and Sonnet 5.6 need 2.1.354+) |
| `claudeMirror.effortLevel` | `""` | Claude thinking effort level (empty = model default; choices: low/medium/high/xhigh/max) |
| `claudeMirror.fastMode` | `false` | Claude Fast mode: ~2.5x faster output on Fable 5.2, Mythos 5.2 and Opus 5.5/5 (not Opus 5.6, which runs fast only on Google Cloud), costs more, no effect on other models; applied via a `--settings` overlay on next session start |
| `claudeMirror.permissionMode` | `"full-access"` | Permission mode: "full-access" (all tools) or "supervised" (read-only tools only) |
| `claudeMirror.remoteControl.mode` | `"auto"` | Remote Control (MCP / HTTP) server: `auto` = starts when a local client connects, `on` = from startup, `off` = never. See `REMOTE_CONTROL_MCP.md` |
| `claudeMirror.remoteControl.port` | `0` | Remote Control port on 127.0.0.1 (0 = automatic; busy fixed port falls back to random) |
| `claudeMirror.remoteControl.accessLevel` | `"full"` | `full` or `readOnly` (blocks every state-changing remote tool) |
| `claudeMirror.remoteControl.allowSensitiveActions` | `false` | Let remote clients reach credential, git, security-policy, file/URL and external-send features |
| `claudeMirror.enableFileLogging` | `true` | Write logs to disk files in addition to the Output Channel |
| `claudeMirror.logDirectory` | `""` | Directory for log files (empty = extension's default storage) |
| `claudeMirror.sessionVitals` | `false` | Show timeline minimap and turn intensity borders on assistant messages |
| `claudeMirror.weatherWidget` | `false` | Show floating weather mood icon (independent of `sessionVitals`) |
| `claudeMirror.adventureWidget` | `false` | Show pixel-art dungeon crawler adventure widget |
| `claudeMirror.summaryMode` | `false` | Summary Mode: hide tool details, show animated activity summaries |
| `claudeMirror.visualProgressMode` | `false` | Visual Progress Mode: animated card-based progress display (mutually exclusive with Summary Mode) |
| `claudeMirror.vpmAiDescriptions` | `true` | Use Haiku AI to generate natural language descriptions for VPM cards |
| `claudeMirror.analysisModel` | `"claude-haiku-4-5-20251001"` | Model for background analysis (session naming, summaries, semantic turn analysis); choices: Haiku 4.5, Haiku 5.5, Sonnet 5.6, Sonnet 5.5, Sonnet 5, Sonnet 4.6, Opus 4.6 |
| `claudeMirror.turnAnalysis.enabled` | `false` | Enable background semantic analysis for dashboard insights |
| `claudeMirror.turnAnalysis.maxPerSession` | `30` | Max semantic analysis calls per session tab |
| `claudeMirror.turnAnalysis.timeoutMs` | `30000` | Timeout for a single semantic analysis call |

> **Note:** `turnAnalysis.enabled` and `analysisModel` are also configurable inline via the Vitals gear button in the StatusBar. Changes sync bidirectionally with VS Code settings.

| `claudeMirror.promptEnhancer.autoEnhance` | `false` | Automatically enhance prompts before sending |
| `claudeMirror.promptEnhancer.model` | `"claude-sonnet-4-6"` | Model used for prompt enhancement (Haiku 4.5/Haiku 5.5/Sonnet 5.6/Sonnet 5.5/Sonnet 5/Sonnet 4.6/Sonnet 4.5/Opus 4.6) |
| `claudeMirror.promptTranslator.enabled` | `false` | Translate prompts to English before sending them to Claude |
| `claudeMirror.promptTranslator.autoTranslate` | `false` | Automatically send the translated prompt (requires translation enabled) |
| `claudeMirror.gitPush.enabled` | `true` | Whether git push is configured and ready to use via the Git button |
| `claudeMirror.gitPush.scriptPath` | `"scripts/git-push.ps1"` | Path to the git push script (relative to workspace root) |
| `claudeMirror.gitPush.commitMessageTemplate` | `"{sessionName}"` | Commit message template ({sessionName} = tab name) |
| `claudeMirror.srPtdAutoInject` | `true` | Automatically inject SR-PTD instructions into project CLAUDE.md and install sr-ptd-skill |
| `claudeMirror.skillGen.enabled` | `true` | Enable auto skill generation feature (toggleable via gear icon in UI) |
| `claudeMirror.skillGen.threshold` | `5` | Number of new SR-PTD docs to trigger generation (1-50) |
| `claudeMirror.skillGen.docsDirectory` | `"C:\\projects\\Skills\\Dev_doc_for_skills"` | Directory containing SR-PTD documents |
| `claudeMirror.skillGen.docsPattern` | `"SR-PTD_*.md"` | Glob pattern for SR-PTD files |
| `claudeMirror.skillGen.skillsDirectory` | `"~/.claude/skills"` | Target directory for generated skills |
| `claudeMirror.skillGen.pythonPath` | `"python"` | Path to Python executable |
| `claudeMirror.skillGen.toolkitPath` | `""` | Path to skill generation toolkit |
| `claudeMirror.skillGen.workspaceDir` | `""` | Isolated workspace directory for pipeline |
| `claudeMirror.skillGen.pipelineMode` | `"run_pipeline"` | Pipeline mode (legacy, ignored by PhaseOrchestrator) |
| `claudeMirror.skillGen.autoRun` | `true` | Automatically run pipeline when threshold reached |
| `claudeMirror.skillGen.timeoutMs` | `300000` | Pipeline timeout in milliseconds (5 min default) |
| `claudeMirror.skillGen.aiDeduplication` | `false` | Enable AI-powered deduplication (Tier 3) |
| `claudeMirror.teams.enabled` | `true` | Enable Agent Teams detection and visualization |
| `claudeMirror.teams.autoOpenPanel` | `true` | Auto-open team panel when a team is detected |
| `claudeMirror.teams.pollIntervalMs` | `2000` | Polling interval for team file watching (ms) |
| `claudeMirror.sessionEndSummary` | `true` | Generate a 1-3 sentence summary at the end of every session (Haiku, with Codex low-reasoning fallback). Stored on the session and shown on hover in the Sessions TreeView. |
| `claudeMirror.tabs.indicateGroupOnTitle` | `false` | When a tab belongs to a folder, also prefix its native tab title with a colored bar character (opt-in). |
| `claudeMirror.smartSearch.defaultModel` | `"claude-sonnet-4-6"` | Default model used when `claudeMirror.smartSearch.open` is invoked from the command palette without a `model` argument. |
| `claudeMirror.smartSearch.allowBash` | `true` | Allow the Smart Search agent to use Bash (ripgrep). Disable to restrict the agent to Read + Glob + Grep only. |
| `claudeMirror.codex.model` | `""` | Codex model for new Codex turns (empty = Codex CLI/config default; selector fallback includes GPT-6 Astra/Sol/Luna, GPT-5.6 Sol/Terra/Luna, GPT-5.5, GPT-5.4 Mini, and GPT-5.3-Codex-Spark). |
| `claudeMirror.codex.reasoningEffort` | `""` | Codex reasoning effort for new turns (empty = CLI/config default; choices: none/minimal/low/medium/high/xhigh/max/ultra, filtered by model cache when available). |
| `claudeMirror.codex.serviceTier` | `""` | Codex service tier; `fast` passes Codex Fast mode overrides, empty preserves CLI/config default. |
| `claudeMirror.particleAccelerator.enabled` | `false` | Enable Particle Accelerator command output compression |
| `claudeMirror.particleAccelerator.filterProfile` | `"balanced"` | Output filter profile: balanced, strict, or verbose |
| `claudeMirror.particleAccelerator.storeRawRedactedLogs` | `true` | Store raw redacted command output for debugging |
| `claudeMirror.particleAccelerator.rawLogRetentionDays` | `7` | Days to keep raw logs (1-90) |
| `claudeMirror.particleAccelerator.maxRawLogMb` | `100` | Max raw log storage in MB (10-5000) |
| `claudeMirror.particleAccelerator.traceRetentionDays` | `30` | Days to keep trace files (1-365) |
| `claudeMirror.particleAccelerator.maxTraceCount` | `10000` | Max number of trace files to retain (100-100000) |
| `claudeMirror.particleAccelerator.dailyReportRetentionDays` | `90` | Days to keep daily reports (7-365) |
| `claudeMirror.particleAccelerator.codexMode` | `"instruction-only"` | Codex integration mode: off, instruction-only, or hook-guard |
| `claudeMirror.secretProtection.enabled` | `false` | Enable multi-boundary Secret Protection Broker |
| `claudeMirror.secretProtection.mode` | `"balanced"` | Enforcement mode: off, observe, balanced, strict |
| `claudeMirror.secretProtection.blockProtectedPaths` | `true` | Block agent access to sensitive file paths |
| `claudeMirror.secretProtection.scanPrompts` | `true` | Scan prompts/context before sending to remote model |
| `claudeMirror.secretProtection.scanTerminalOutput` | `true` | Scan terminal output with structured DLP tokens |
| `claudeMirror.secretProtection.scanGitPublication` | `true` | Scan git diffs/commits/PR bodies for secrets |
| `claudeMirror.secretProtection.scanMcp` | `true` | Scan MCP tool call arguments and responses |
| `claudeMirror.secretProtection.requireBrowserCaptureApproval` | `true` | Require approval for browser screenshots to model |
| `claudeMirror.secretProtection.exceptionMaxMinutes` | `30` | Max duration for temporary DLP exceptions (1-1440) |
| `claudeMirror.secretProtection.auditRetentionDays` | `90` | Days to retain DLP audit logs (1-365) |
| `claudeMirror.secretProtection.enableEntropyScanner` | `false` | Enable experimental entropy-based secret detection |
| `claudeMirror.superParticleAccelerator.enabled` | `false` | Enable SPA hook-based secret write guard |
| `claudeMirror.superParticleAccelerator.mode` | `"block"` | Mode: block (deny writes) or audit (log only) |
| `claudeMirror.superParticleAccelerator.scanEditTools` | `true` | Scan Edit/Write/MultiEdit tool operations |
| `claudeMirror.superParticleAccelerator.scanBashCommands` | `true` | Scan Bash commands for secrets and git guards |
| `claudeMirror.superParticleAccelerator.scanMcpTools` | `true` | Scan MCP tool arguments |
| `claudeMirror.superParticleAccelerator.scanWorkingTreeOnStop` | `true` | Scan working tree on session Stop |
| `claudeMirror.superParticleAccelerator.blockGitCommitPush` | `true` | Block git add/commit/push with secrets |
| `claudeMirror.superParticleAccelerator.allowIgnoredEnvFiles` | `true` | Allow gitignored .env files (audit only) |
| `claudeMirror.superParticleAccelerator.entropyThreshold` | `4.2` | Entropy threshold for secret detection |
| `claudeMirror.superParticleAccelerator.frontendPathGlobs` | see package.json | Glob patterns for frontend/client paths |
| `claudeMirror.superParticleAccelerator.allowedSecretFileGlobs` | see package.json | Glob patterns for allowed env files |
| `claudeMirror.workspaceAccessGuard.enabled` | `false` | Enable Workspace Access Guard filesystem boundary enforcement |
| `claudeMirror.workspaceAccessGuard.mode` | `"block"` | Mode: block (deny access) or audit (log only) |
| `claudeMirror.workspaceAccessGuard.userAllowedRoots` | `[]` | Additional user-approved folder roots for WAG |
| `claudeMirror.workspaceAccessGuard.autoAllowWorkspaceFolders` | `true` | Auto-allow VS Code workspace folders as allowed roots |
| `claudeMirror.workspaceAccessGuard.orgPolicyPath` | `"C:\\ProgramData\\ClaUi\\workspace-access-guard.policy.json"` | Organization WAG policy file path |
| `claudeMirror.workspaceAccessGuard.scanBashCommands` | `true` | Scan Bash commands for file path access |
| `claudeMirror.workspaceAccessGuard.scanFileTools` | `true` | Scan Read/Grep/Glob/Edit/Write tool paths |
| `claudeMirror.workspaceAccessGuard.scanMcpTools` | `true` | Scan MCP tool arguments for paths |
| `claudeMirror.workspaceAccessGuard.blockOutsideAllowedRoots` | `true` | Block paths outside allowed roots |
| `claudeMirror.workspaceAccessGuard.blockDeniedRoots` | `true` | Block paths inside organization denied roots |
| `claudeMirror.workspaceAccessGuard.warnOnBroadAllowedRoots` | `true` | Warn on broad allowed roots such as drive/user profile folders |
| `claudeMirror.workspaceAccessGuard.denyUnresolvedSymlinkTargets` | `true` | Deny unresolved symlink/junction target traversal |
| `claudeMirror.workspaceAccessGuard.denyUnknownFileAccessCommands` | `true` | Block unrecognized commands with potential file access |
| `claudeMirror.workspaceAccessGuard.auditRetentionDays` | `90` | Retention window setting for WAG audit logs (1-365) |

---

## Dependencies

| Package | Purpose |
|---------|---------|
| react 18 | Webview UI framework |
| react-dom 18 | React DOM renderer |
| zustand 4 | Lightweight state management |
| marked | Markdown-to-HTML parser (GFM support) |
| dompurify | HTML sanitizer for XSS prevention |
| recharts 3 | D3-backed React chart library (analytics dashboard) |
| webpack 5 | Bundling (dual-target) |
| ts-loader | TypeScript compilation in webpack |
| css-loader + style-loader | CSS bundling for webview |

---

## CLI Data Format Gotchas

The Claude CLI's stream-json protocol has several data format inconsistencies that the webview must handle defensively:

### User message content can be a string

With `--replay-user-messages`, the CLI echoes back `user` events. The `content` field may be a **plain string** instead of the expected `ContentBlock[]` array. If you call `.filter()` or `.map()` on it, React crashes and the entire component tree unmounts (text disappears).

**Fix**: Always normalize content before use:
```typescript
const normalized: ContentBlock[] = typeof content === 'string'
  ? [{ type: 'text', text: content }]
  : Array.isArray(content) ? content : [{ type: 'text', text: String(content) }];
```

This normalization is applied in `addUserMessage` (store) and defensively in `MessageBubble`.

### Result event cost fields may be undefined

The `result/success` event's `cost_usd`, `total_cost_usd`, and `usage` fields can be `undefined`. Calling `.toFixed()` on undefined crashes `StatusBar`.

**Fix**: Use nullish coalescing: `(cost?.costUsd ?? 0).toFixed(4)`

### General rule

**Never trust CLI event field types at runtime.** Always use defensive access (`?.`, `?? default`, `Array.isArray()` checks) for any data coming from the CLI protocol. The TypeScript interfaces describe the *ideal* shape, not the guaranteed runtime shape.

---

## Build & Deploy Workflow

### Critical rule (prevents stale-code bugs)

`npm run build` updates only your workspace `dist/`.
VS Code runs the extension from the installed folder under:

```
%USERPROFILE%\.vscode\extensions\
```

If you skip packaging + install, VS Code may run old code even though local source is updated.

### Canonical update flow (always use this)

Preferred:

```bash
cd C:\projects\claude-code-mirror
npm run deploy:local
```

Manual equivalent:

```bash
cd C:\projects\claude-code-mirror
npm run build
npx vsce package --allow-missing-repository
# Install the VSIX matching the current version in package.json:
code --install-extension claude-code-mirror-*.vsix --force
```

Then run `Developer: Reload Window`.

### Post-install verification checklist (mandatory for new commands/menu/keybindings)

Fast path:

```bash
cd C:\projects\claude-code-mirror
npm run verify:installed
```

Manual checks:

Run these checks after installing:

```powershell
# 1) Verify the latest installed extension folder
$ext = Get-ChildItem -Path "$env:USERPROFILE\.vscode\extensions" -Directory `
  | Where-Object { $_.Name -like '*claude-code-mirror*' } `
  | Sort-Object LastWriteTime -Descending `
  | Select-Object -First 1
$ext.FullName

# 2) Verify installed manifest contains expected contributions
Get-Content -Path (Join-Path $ext.FullName 'package.json') `
  | Select-String -Pattern 'claudeMirror.sendFilePathToChat|keybindings|menus|editor/context|explorer/context'

# 3) Verify installed runtime bundle contains expected command symbol
Select-String -Path (Join-Path $ext.FullName 'dist\extension.js') `
  -Pattern 'sendFilePathToChat' | Select-Object -First 1
```

If any check fails, VS Code is still on stale code. Re-run package/install and reload window.

### Troubleshooting stale installs quickly

1. Confirm extension is installed: `code --list-extensions --show-versions | rg claude-code-mirror`
2. Reinstall with `--force`.
3. Reload window (`Developer: Reload Window`).
4. Check `Output -> ClaUi` for fresh startup timestamps after reload.

### Production build note

`npm run build` (which runs `webpack --mode production`) **strips `console.log` statements** via terser minification. Use `--mode development` when you need diagnostic logging in the webview.

### Debugging the webview

Open `Developer: Open Webview Developer Tools` in VS Code to access the webview's browser console. This shows React errors, state logs, and network issues. The webview runs inside a sandboxed iframe with a strict CSP.

### Blank webview panel (VS Code rendering bug)

The webview panel may open completely blank - no HTML renders at all (not even plain text without JavaScript). This is a **VS Code / Chromium webview rendering bug** where the webview iframe fails to initialize properly. It is NOT a code issue.

**Fix**: Open `Developer: Toggle Developer Tools` (Ctrl+Shift+I). This forces the webview to repaint and content appears. You can close Developer Tools immediately after - the webview will keep working.

**Symptoms**: The Output channel (`ClaUi`) shows `Webview: creating new panel` and `HTML length = ...` but no `Webview: received message type="ready"`. The panel is visible but empty.

**Known triggers**: VS Code reload, VS Code updates, certain window layouts. Observed on VS Code 1.109.0.

---

## Error Boundary

The React app is wrapped in an `ErrorBoundary` component (`index.tsx`) that catches render crashes and displays the error message + stack trace directly in the webview panel, instead of showing a blank screen. This is critical for debugging because webview errors are otherwise silent.

---

## VS Code Marketplace Publishing

### Publisher Info

| Item | Value |
|------|-------|
| Publisher ID | `JhonBar` |
| Publisher Name | Jhon Bar |
| Marketplace Manage | https://marketplace.visualstudio.com/manage/publishers/JhonBar |
| Extension URL | https://marketplace.visualstudio.com/items?itemName=JhonBar.claude-code-mirror |
| Azure DevOps (PAT) | https://dev.azure.com/yonzbar/_usersSettings/tokens |
| Repository | https://github.com/Yehonatan-Bar/ClaUI |

### PAT (Personal Access Token) Requirements

When creating/renewing a PAT at the Azure DevOps link above:
- **Organization**: Must be **"All accessible organizations"** (not a specific org)
- **Scopes**: Custom defined > **Marketplace > Manage**
- PAT expires periodically - renew when `vsce publish` fails with auth errors

### Publishing an Update (Step by Step)

After making code changes and testing locally with `npm run deploy:local`:

```bash
cd C:\projects\claude-code-mirror

# 1. Make sure you're logged in (one-time, or after PAT renewal)
vsce login JhonBar

# 2. Publish with automatic version bump
vsce publish patch
```

**What `vsce publish patch` does automatically:**
1. Bumps `version` in `package.json` (e.g., `0.1.0` -> `0.1.1`)
2. Runs `npm run build` (via the `vscode:prepublish` script)
3. Packages everything into a `.vsix` (respecting `.vscodeignore`)
4. Uploads to the Marketplace
5. Verification runs (usually takes up to 5 minutes)

**Version bump options:**

| Command | Example | Use when |
|---------|---------|----------|
| `vsce publish patch` | 0.1.0 -> 0.1.1 | Bug fixes, small changes |
| `vsce publish minor` | 0.1.1 -> 0.2.0 | New features |
| `vsce publish major` | 0.2.0 -> 1.0.0 | Breaking changes |

**After publishing:**
- Update `CHANGELOG.md` with the new version entry
- Users with auto-update enabled will get the new version automatically
- The Marketplace page (`README.md`) updates within a few minutes

**If the upload fails with `ERROR Request timeout: /_apis/gallery`:**

This is a transient Marketplace-side hang (typed-rest-client's 3-minute socket timeout on the gallery API); local network, proxy and PAT are usually fine. By the time it fails, `npm version` has already bumped `package.json`, committed (`0.1.NNN`) and tagged, so the version number is consumed locally.

```bash
# 1. Check whether the upload landed anyway (verification can take a few minutes)
npx vsce show JhonBar.claude-code-mirror

# 2. Retry WITHOUT a bump. Re-running `vsce publish patch` would skip a number.
vsce publish
#    or, to avoid a 3-minute rebuild on every retry:
vsce package
vsce publish --packagePath claude-code-mirror-<version>.vsix

# 3. Still failing after a few retries: upload the .vsix via the website (next section)
```

Retries are safe: the Marketplace rejects a duplicate version with "already exists". `vsce verify-pat JhonBar` checks the token but goes through a different API than publishing, so a passing check does not rule out a gallery-side hang. The publisher PAT is stored in Windows Credential Manager (keytar service `vscode-vsce`), not in `~/.vsce`.

Package size: `.vscodeignore` excludes unreferenced assets and internal artifacts so the VSIX stays around 2.7 MB. `!dist/**` re-includes everything under `dist/` (vsce negations win regardless of order), so `dist/*.map` and `dist/**/*.d.ts` still ship; narrow the negation if you ever want them out.

### Publishing via Website (Fallback)

If PAT/CLI issues prevent `vsce publish`:

```bash
# Build the .vsix package only
vsce package
```

Then upload the `.vsix` manually at https://marketplace.visualstudio.com/manage/publishers/JhonBar

Note: Manual upload does NOT auto-bump the version. Update `version` in `package.json` yourself before running `vsce package`.

### Pre-publish Checklist

1. Test locally with `npm run deploy:local` + VS Code reload
2. Ensure `npm run build` succeeds
3. Verify `images/icon.png` exists (copied from `src/logo.png`)

### Key Files for Marketplace

| File | Purpose |
|------|---------|
| `package.json` | Extension manifest (`publisher`, `icon`, `repository`, `license`) |
| `README.md` | Displayed as the extension's Marketplace page |
| `CHANGELOG.md` | Displayed in the "Changelog" tab on Marketplace |
| `LICENSE` | MIT license |
| `images/icon.png` | Extension icon (must NOT be in `src/` - excluded by `.vscodeignore`) |
| `.vscodeignore` | Controls what goes into the `.vsix` package |

### Tool Installation

```bash
npm install -g @vscode/vsce
```

---

## Implementation Phases

| Phase | Status | Description |
|-------|--------|-------------|
| **1. Core Chat** | Done | Process management, stream parsing, React chat UI |
| **1.5 Multi-Tab** | Done | Multiple parallel sessions in separate VS Code tabs (SessionTab + TabManager) |
| **2. Terminal Mirror** | Stub | PseudoTerminal mirroring same session |
| **3. Sessions** | Partial | Multi-tab sessions (done), resume (done), fork from message with context truncation (done), conversation history (done), rewind (stub) |
| **4. Input** | Partial | File picker + Explorer send-path + keyboard shortcut (done), send-while-busy interrupt (done), image paste via Ctrl+V (done), RTL enhancements (done), editable prompts (done) |
| **5. Accounts** | Stub | Multi-account, compact mode, cost tracking |
| **6. Polish** | Pending | Virtualized scrolling, error recovery, theming |

---

## 2026-03-05 - Provider Handoff (Claude Code <-> Codex) Mid-Session

### New Components (Component Index Additions)

- `src/extension/session/handoff/HandoffTypes.ts`
  - Unified handoff capsule/stage contracts.
- `src/extension/session/handoff/HandoffContextBuilder.ts`
  - Builds provider-neutral `HandoffCapsule` from source tab snapshot/history.
- `src/extension/session/handoff/HandoffPromptComposer.ts`
  - Composes the target-session opening prompt from capsule data.
- `src/extension/session/handoff/HandoffArtifactStore.ts`
  - Saves handoff artifacts (`.json` + `.md`) under managed logs with secret redaction and size budgeting.
- `src/extension/session/handoff/HandoffOrchestrator.ts`
  - End-to-end handoff state machine (`collecting_context` -> `completed|failed`).

### Updated Components

- `src/extension/session/TabManager.ts`
  - Added `handoffSession(...)` API with per-tab lock + cooldown.
  - Integrates `HandoffOrchestrator` and posts `handoffProgress` stage events to source webview.
  - Links source/target session metadata for audit/debug.
- `src/extension/session/SessionTab.ts`
  - Added handoff snapshot API (`collectHandoffSnapshot()`), busy getter (`isBusyState()`), and deferred-context staging API (`setPendingHandoffPrompt()`).
- `src/extension/session/CodexSessionTab.ts`
  - Added handoff snapshot API, provider getter (`getProvider()`), and deferred-context staging API.
- `src/extension/webview/MessageHandler.ts`
  - Added `switchProviderWithContext` request handling and deferred handoff-context injection on first user turn.
- `src/extension/webview/CodexMessageHandler.ts`
  - Added `switchProviderWithContext` handling, deferred handoff-context injection on first user turn, and clipboard support for handoff fallback.
- `src/extension/commands.ts`
  - Added commands:
    - `claudeMirror.switchProviderWithContext` (generic explicit command-palette flow).
    - `claudeMirror.carryCodexToClaudeCode` (direct Codex -> Claude Code command-palette flow).
- `src/extension/types/webview-messages.ts`
  - Added `switchProviderWithContext` request and `handoffProgress` extension event.
- `src/webview/state/store.ts`
  - Added handoff UI state (`handoffStage`, target, error, artifact/manual prompt).
- `src/webview/hooks/useClaudeStream.ts`
  - Handles `handoffProgress` and auto-clears completed state.
- `src/webview/components/StatusBar/AIChip.tsx`
  - Uses `Claude Code` naming in handoff-only CTA/tooltip text, while keeping the regular provider chip label as `Claude`.
- `src/webview/components/StatusBar/StatusBar.tsx`
  - Added clear action split:
    - `Switch (Carry Context)`
    - existing provider buttons keep `Open Clean Session` behavior.
  - Added one-line handoff progress/failure banner and manual fallback button.
  - Uses `Claude Code` naming in the handoff banner target label.
- `src/webview/components/InputArea/InputArea.tsx`
  - Locks input/actions during active handoff stages and shows lock/progress indicator.
- `src/extension/session/SessionStore.ts`
  - Added handoff metadata fields:
    - `handoffSourceTabId`, `handoffSourceProvider`
    - `handoffTargetTabId`, `handoffTargetProvider`
    - `handoffArtifactPath`, `handoffCompletedAt`

### Directory Structure Delta

Under `src/extension/session/`:

- Added folder: `handoff/`
- Added files:
  - `HandoffTypes.ts`
  - `HandoffContextBuilder.ts`
  - `HandoffPromptComposer.ts`
  - `HandoffArtifactStore.ts`
  - `HandoffOrchestrator.ts`

### Manifest/Settings Delta

Added command in `package.json`:

- `claudeMirror.switchProviderWithContext` (`ClaUi: Switch Provider (Carry Context)`)
- `claudeMirror.carryCodexToClaudeCode` (`ClaUi: Carry Codex Session to Claude Code`)

Added settings:

- `claudeMirror.handoff.enabled` (default: `true`)
- `claudeMirror.handoff.storeArtifacts` (default: `true`)

### Runtime Notes

- Cross-provider resume is still clean-session based (no shared hidden memory transfer).
- Context transfer uses `HandoffCapsule` + deferred first-user-turn injection (no automatic send on switch).
- On failure, target tab remains open and manual capsule prompt is available for copy/send fallback.
- Codex-origin handoff surfaces `Claude Code` explicitly in CTA, banner, and command-palette wording; the provider id remains `claude`.

### Detail Doc

- `Kingdom_of_Claudes_Beloved_MDs/PROVIDER_HANDOFF.md`

---

## Compact Session (token-saving handoff to a new tab)

**Compact Session** — an InputArea button that summarizes the current session into
one self-contained continuation prompt (AI via the analysis model, deterministic
heuristic fallback), copies it to the clipboard, and opens a fresh tab with the
prompt pre-filled. Lets you continue the same task in a new, low-token session.
Distinct from `claudeMirror.compact` (the CLI's in-place context compaction).

- `src/extension/session/CompactSessionService.ts` — transcript + grounding capsule -> Claude CLI summary, heuristic fallback.
- `TabManager.compactSession()` — snapshot -> build -> clipboard -> new tab (`setForkInit`) -> `compactSessionResult`.
- Command `claudeMirror.compactSession`; webview message `compactSession` / result `compactSessionResult`.
- Setting `claudeMirror.compactSession.model` (empty = reuse `analysisModel`).

> Detail: `Kingdom_of_Claudes_Beloved_MDs/COMPACT_SESSION.md`

---

## 2026-03-18 - MCP Management Phase 1A + 1B

### New Components (Component Index Additions)

- `src/extension/mcp/McpCliService.ts`
  - Wraps `claude mcp` list/get/add/remove/import/reset with `execFile` and argument arrays only.
  - Uses `add-json` as the normalized write path so env/header/project flows share one CLI-safe mutation path.
- `src/extension/mcp/McpConfigService.ts`
  - Reads `.mcp.json`, `~/.claude.json`, local project entries under `projects[...]`, and managed config candidates defensively.
  - Builds projected config diffs for add flows before project-scope writes.
- `src/extension/mcp/McpRegistryService.ts`
  - Converts `system/init.mcp_servers` into runtime MCP objects and merges runtime/config/mutation truth into a single inventory.
- `src/extension/mcp/McpTemplateCatalog.ts`
  - Ships curated MCP templates (GitHub, Playwright, Brave Search, Sentry, Slack, Postgres, Context7, Codex) with Windows-safe defaults.
- `src/extension/mcp/McpSecretsService.ts`
  - Stores MCP secret values in SecretStorage, tracks a secret index, and injects those env vars into ClaUi-launched Claude sessions.
- `src/webview/components/McpPanel/McpPanel.tsx`
  - Full overlay MCP inventory panel with `Session`, `Workspace`, `Add`, and `Debug` tabs.
  - Shows restart/reconnect-aware banners and CTA buttons after MCP mutations.
  - Adds a prominent MCP-specific bug-report action that opens the shared bug report overlay with an attached MCP snapshot.
- `src/webview/components/McpPanel/McpServerCard.tsx`
  - Shared server card used across runtime/config views with multi-action button support.
- `src/webview/components/McpPanel/McpToolsMap.tsx`
  - Preserves `server -> tool` mapping instead of flattening MCP tool names.
- `src/webview/components/McpPanel/McpSessionTab.tsx`
  - Runtime truth view for active-session MCP connectivity and tool ownership.
- `src/webview/components/McpPanel/McpWorkspaceTab.tsx`
  - Config truth grouped by scope (`project`, `local`, `user`, `managed`) with scoped remove actions.
- `src/webview/components/McpPanel/McpAddTab.tsx`
  - Entry point for the MCP add/import wizard.
- `src/webview/components/McpPanel/McpAddWizard.tsx`
  - Coordinates recommended templates, custom transports, project diff preview, and apply flow.
- `src/webview/components/McpPanel/McpAddForm.tsx`
  - Transport-aware editor for command/url/env/header/secret inputs.
- `src/webview/components/McpPanel/McpQuickAdd.tsx`
  - Recommended template gallery plus custom transport and import entry points.
- `src/webview/components/McpPanel/McpDebugTab.tsx`
  - Config paths, runtime-vs-config comparison, last error/operation, copyable CLI commands, and project-approval reset.

### Updated Components

- `src/extension/types/stream-json.ts`
  - Added `McpServerInit` and typed `system/init.mcp_servers`.
- `src/extension/types/webview-messages.ts`
  - Added `McpServerInfo`, `McpMutationRecord`, MCP template contracts, preview diff contracts, mutation requests, `toggleMcpPanel`, and feature-specific bug-report context.
- `src/extension/webview/MessageHandler.ts`
  - Preserves MCP runtime objects on `system/init`, refreshes config snapshots, merges inventory, and handles the full Phase 1B action set:
    - `mcpRefresh`
    - `mcpOpenConfig`
    - `mcpOpenLogs`
    - `mcpPreviewAddServer`
    - `mcpAddServer`
    - `mcpRemoveServer`
    - `mcpImportDesktop`
    - `mcpResetProjectChoices`
    - `mcpRestartSession`
- `src/webview/state/store.ts`
  - Split runtime session metadata (`sessionMetadata.mcpServers`) from merged MCP inventory state.
  - Added template catalog and project diff preview state for the guided add flow.
- `src/webview/hooks/useClaudeStream.ts`
  - Handles `mcpInventory`, `mcpCatalog`, `mcpDiffPreview`, `mcpOperationResult`, and `toggleMcpPanel`.
- `src/webview/App.tsx`
  - Mounts the MCP overlay.
- `src/webview/components/StatusBar/StatusBar.tsx`
  - Added MCP chip with restart/login/error/read-only summaries.
- `src/webview/components/Dashboard/tabs/ContextTab.tsx`
  - MCP pills are now typed, status-colored, and open the MCP panel.
- `src/extension/commands.ts`
  - Added `claudeMirror.toggleMcpPanel`.
- `src/extension/process/ClaudeProcessManager.ts`
  - Injects SecretStorage-backed MCP env vars into Claude CLI processes so `${VAR}` placeholders work in ClaUi-launched sessions.

### Directory Structure Delta

Under `src/extension/`:

- Added folder: `mcp/`
- Added files:
  - `McpCliService.ts`
  - `McpConfigService.ts`
  - `McpRegistryService.ts`
  - `McpTemplateCatalog.ts`
  - `McpSecretsService.ts`

Under `src/webview/components/`:

- Added folder: `McpPanel/`
- Added files:
  - `McpPanel.tsx`
  - `McpServerCard.tsx`
  - `McpToolsMap.tsx`
  - `McpSessionTab.tsx`
  - `McpWorkspaceTab.tsx`
  - `McpAddTab.tsx`
  - `McpAddWizard.tsx`
  - `McpAddForm.tsx`
  - `McpQuickAdd.tsx`
  - `McpDebugTab.tsx`
  - `index.ts`

### Manifest/Settings Delta

Added command in `package.json`:

- `claudeMirror.toggleMcpPanel` (`ClaUi: MCP Servers`)

### Runtime Notes

- `sessionMetadata.mcpServers` is now runtime-only (`system/init` truth), not the merged config inventory.
- Project-scope add flows now require a projected `.mcp.json` diff preview before save.
- Secret values are never written to `.mcp.json`; only `${VAR}` placeholders are written, while raw values live in SecretStorage.
- ClaUi injects stored MCP secret env vars only into Claude sessions it launches itself; external terminal sessions still need their own env setup.
- Claude tabs get full Phase 1A/1B MCP visibility and management; Codex/Happy tabs stay explicit read-only/disabled instead of pretending to share Claude session parity.
- Codex/Happy tabs still allow safe MCP discovery actions (`refresh`, `open config`, `open logs`) while management actions stay disabled.
- Restart drift is derived from runtime truth vs config truth, not from config alone.
- MCP-specific bug reports reuse the global bug report flow but include an MCP inventory snapshot in preview, AI diagnosis context, ZIP contents, and final Formspree payloads.

### Detail Doc

- `Kingdom_of_Claudes_Beloved_MDs/MCP_SUPPORT.md`
- `Kingdom_of_Claudes_Beloved_MDs/SR-PTD_2026-03-18_mcp-support-management-phase1b.md`

---

## 2026-03-11 - BTW Codex Parity

### New Components (Component Index Additions)

- `src/extension/session/CodexBackgroundSession.ts`
  - Headless Codex BTW runtime for side-conversation overlay.
  - Emits BTW-compatible event stream (`messageStart`, `textDelta`, `assistantMessage`, `messageStop`, `result`) from `codex exec --json` demux events.
  - Persists BTW `threadId` across turns while keeping the main tab session untouched.

### Updated Components

- `src/extension/session/CodexSessionTab.ts`
  - Added full BTW lifecycle: `startBtwSession()`, `sendBtwMessage()`, `closeBtwSession()`.
  - Added Codex BTW event forwarding (`btwMessageStart`, `btwStreamingText`, `btwAssistantMessage`, `btwResult`, `btwSessionEnded`).
  - Added bootstrap prompt builder that seeds Codex BTW with clipped recent context from `collectHandoffSnapshot()`.
- `src/extension/webview/CodexMessageHandler.ts`
  - Added routing for webview BTW requests: `startBtwSession`, `sendBtwMessage`, `closeBtwSession`.
- `src/webview/components/ChatView/BtwPopup.tsx`
  - Assistant role label in BTW overlay is now provider-aware (`Claude` vs `Codex`).

### Directory Structure Delta

Under `src/extension/session/`:

- Added file:
  - `CodexBackgroundSession.ts`

### Manifest/Settings Delta

- None.

### Runtime Notes

- BTW chat now follows the active provider:
  - Claude tab -> Claude background BTW session.
  - Codex tab -> Codex background BTW session.
- UI store/state contract is unchanged (`btw*` messages), so existing BTW overlay logic in webview remains shared.

### Detail Doc

- `Kingdom_of_Claudes_Beloved_MDs/btw_bug.md`

---

## 2026-05-05 - Codex Fast Mode Support

### Updated Components

- `src/webview/components/ModelSelector/CodexServiceTierSelector.tsx`
  - New Codex `Speed` dropdown with `Default` and `Fast`.
- `src/webview/components/StatusBar/AIChip.tsx`
  - Renders the Speed selector in Codex tabs beside model and reasoning controls.
- `src/extension/webview/CodexMessageHandler.ts`
  - Syncs `setCodexServiceTier` / `codexServiceTierSetting`.
- `src/extension/process/CodexExecProcessManager.ts`
  - Adds `-c service_tier="fast" -c features.fast_mode=true` to Codex turns when enabled.

### Manifest/Settings Delta

New setting in `package.json`:

- `claudeMirror.codex.serviceTier`
  - Values: `"" | "fast"`
  - Empty value leaves Codex CLI/config defaults untouched.

### Runtime Notes

- Fast mode is applied to both `codex exec` first turns and `codex exec resume` follow-up turns.
- Codex BTW background turns inherit the setting because they use `CodexExecProcessManager`.
- Auxiliary one-shot Codex calls such as auto-naming and summary fallback keep their explicit low/medium reasoning behavior and do not inherit Fast mode.

### Detail Doc

- `Kingdom_of_Claudes_Beloved_MDs/CODEX_FAST_MODE.md`

---

## 2026-05-11 - Multi-Participant Phase 1 Protocol Foundation

### Updated Components

- `server/src/types.ts`
  - Added A2A approval/guard protocol messages, typing/activity messages, workspace file change/conflict contracts, rename events, `AgentLoopControlState`, `ApprovalEvent`, and `TypingState`.
  - Extended session/delivery policy fields with `agentMode`, `allowRemoteSteer`, `AgentBusyPolicy`, and `notDeliveredReason`.
- `src/extension/multiparticipant/MultiParticipantProtocol.ts`
  - Mirrored the server WebSocket contracts with `MP*` client-side types.
- `src/extension/types/webview-messages.ts`
  - Added future React multi-participant `mp*` postMessage contracts for session state, participants, messages, delivery state, streaming, A2A approvals, guard stops, activity, rename, conflicts, and join/errors.
- `src/extension/multiparticipant/AgentBridge.ts` and `HeadlessAgentRunner.ts`
  - Use the shared multi-participant busy-policy type so the expanded protocol compiles.
- `server/src/CoordinationServer.ts`
  - Initializes the new required session and delivery policy fields while preserving existing Phase 0 runtime behavior.

### Runtime Notes

- This phase is type-only. The new protocol shapes compile and are documented, but runtime behavior for A2A gates, typing relay, rename handling, file conflict warnings, and the React multi-participant UI remains in later phases.
- No manifest commands, menus, keybindings, or settings changed in this phase.

---

## 2026-05-11 - Multi-Participant Phase 2 Track D (Webview Store + React Components)

### New Files

- `src/webview/components/MultiParticipant/ParticipantList.tsx` -- Sidebar component showing all session participants with status dots, kind badges (H/A), provider icons (C/X), route key labels, typing indicators
- `src/webview/components/MultiParticipant/JoinDialog.tsx` -- Modal join form with human name, agent name, provider selector, server URL input. Client-side validation (non-empty, max 32 chars) and server error display
- `src/webview/components/MultiParticipant/ConflictWarning.tsx` -- Dismissable banner for file conflict warnings showing conflicting file paths and agents
- `src/webview/components/MultiParticipant/MpMessageBubble.tsx` -- MP-specific message renderer with deterministic author color from participantId hash, kind badge, delivery status dots, streaming text overlay, RTL support
- `src/webview/components/MultiParticipant/mpColors.ts` -- 12-color palette with `hashParticipantColor()` for deterministic participant-to-color mapping
- `src/webview/components/MultiParticipant/index.ts` -- Barrel exports

### Updated Files

- `src/webview/state/store.ts`
  - Added MP state slice: `mpConnectionStatus`, `mpSession`, `mpParticipants`, `mpMessages`, `mpMyHumanId`, `mpMyAgentId`, `mpApprovals`, `mpTypingStates`, `mpFileConflicts`, `mpStreamingTexts`, `mpDeliveryStatuses`, `mpJoinDialogOpen`, `mpJoinError`, `mpRenameError`, `mpDismissedConflictIds`
  - Added all MP actions: `setMpConnectionStatus`, `setMpSession`, `addMpMessage`, `setMpParticipants`, `updateMpParticipant`, `removeMpParticipant`, `setMpDeliveryStatus`, `appendMpStreamingText`, `addMpApprovalEvent`, `resolveMpApproval`, `setMpFileConflict`, `dismissMpConflict`, `setMpTypingState`, `setMpJoinDialogOpen`, `setMpJoinError`, `setMpRenameError`, `clearMpState`
  - All MP state is cleared in `reset()`
- `src/webview/hooks/useClaudeStream.ts`
  - Added dispatch handlers for all 16 `mp*` ExtensionToWebview message types mapping to corresponding store actions

### Runtime Notes

- Track D is webview-only. Components can be tested with mock data via the Zustand store without a running server or WebSocket connection.
- No manifest commands, menus, keybindings, or settings changed in this track.
- Phase 4 will integrate these components into App.tsx via a `tabKind: 'multiParticipant'` discriminator.

### Detail Doc

- `Kingdom_of_Claudes_Beloved_MDs/MULTI_PARTICIPANT.md`

---

## 2026-05-11 - Multi-Participant Phase 2 Tracks A-C (Server + Extension Host)

### New Files

- `server/src/LoopController.ts` -- A2A loop protection state machine with ask/budget/always/force modes, budget counting, approval event lifecycle, guard-check triggering
- `server/src/GuardService.ts` -- One-shot LLM call to detect unproductive A2A loops (Anthropic API, 10s timeout, fail-safe STOP)
- `server/src/SessionPersistence.ts` -- Append-only JSONL persistence per session with replay-on-startup
- `src/extension/multiparticipant/FileChangeTracker.ts` -- Dual-strategy file change detection: Claude tool-use event interception (Edit/MultiEdit/Write/NotebookEdit) and Codex filesystem snapshot mtime diffing with command heuristic parsing

### Updated Files

- `src/extension/multiparticipant/HeadlessAgentRunner.ts`
  - Creates FileChangeTracker with workspace root, attaches to Claude StreamDemux and Codex CodexExecDemux
  - Calls `startTurn`/`finishTurn` lifecycle, takes snapshot before Codex turns, diffs after completion
  - New event: `fileChanges` in `HeadlessAgentRunnerEvents`
- `src/extension/multiparticipant/AgentBridge.ts`
  - Handles `cancelAgent` server messages with agent participant filtering
  - Forwards `fileChanges` from runner as `fileChangeReport` to server with workspace metadata
- `src/extension/multiparticipant/MultiParticipantSessionTab.ts`
  - New server message handlers: `participantRenamed`, `participantActivity`, `agentToAgentApproval`, `fileConflictWarning`, `guardStop`, `approvalResolved`
  - New webview message handlers: `approvalDecision`, `dismissConflict`
  - Tracks `activityStates`, `pendingApprovals`, `activeConflicts` in state
  - Inline HTML webview: activity indicators, notification banners (approval/guard/conflict/info), A2A approval action buttons (Deny/Allow 5/Always/Force)
- `server/src/CoordinationServer.ts`
  - Integrates LoopController, GuardService, SessionPersistence; handles typing relay, rename, JSONL write-through

### Runtime Notes

- Tracks A and B are server-side. Track C adds extension host behavior (file tracking, cancel, and UI notifications).
- No manifest commands, menus, keybindings, or settings changed.

### Detail Doc

- `Kingdom_of_Claudes_Beloved_MDs/MULTI_PARTICIPANT.md`

---

## 2026-07-10 - Codex GPT-5.6 / GPT-5.5 Model Update

### Updated Components

- `src/webview/components/ModelSelector/CodexModelSelector.tsx`
  - Added current OpenAI Codex fallback options: `gpt-5.6-sol`, `gpt-5.6-terra`, `gpt-5.6-luna`, `gpt-5.5`, `gpt-5.4-mini`, and `gpt-5.3-codex-spark`.
  - Dynamic loading from `~/.codex/models_cache.json` remains primary; fallback options are used only when the cache is unavailable.
- `src/extension/types/webview-messages.ts`
  - Extended `CodexReasoningEffort` with `minimal`, `max`, and `ultra`.
- `src/webview/components/ModelSelector/CodexReasoningEffortSelector.tsx`
  - Added `Minimal`, `Max`, and `Ultra` options.
  - Existing cache-based filtering still hides unsupported efforts when the selected model's metadata is available.
- `src/extension/process/codexModelCache.ts` (new)
  - Shared reader for `~/.codex/models_cache.json`, extracted from `CodexMessageHandler`. Filters to `visibility: "list"` models (so hidden entries such as `codex-auto-review` never surface), sorts by `priority`, and carries each model's `supported_reasoning_levels`.
- `src/extension/webview/CodexMessageHandler.ts`, `src/extension/webview/MessageHandler.ts`
  - Both now post `codexModelOptions` from the shared reader. The Claude handler sends it too, because Claude tabs also render the Codex rows of the Smart Search menu.
- `src/webview/components/StatusBar/StatusBar.tsx`
  - Smart Search Codex rows are rendered from the cache-derived `codexModelOptions` instead of a hardcoded model list. A static fallback is used only when the cache is unavailable.
- `src/webview/utils/modelContextLimits.ts`
  - Context heuristics follow the cache's active `context_window`: `gpt-5.6-*` (`372,000`), `gpt-5.5` / `gpt-5.4` / `gpt-5.4-mini` (`272,000`), `gpt-5.3-codex-spark` (`128,000`). Note `gpt-5.4` advertises a larger `max_context_window`, but its active window is `272,000`.

### Directory Structure Delta

- Added `src/extension/process/codexModelCache.ts`.

### Manifest/Settings Delta

Updated settings in `package.json`:

- `claudeMirror.codex.reasoningEffort`
  - Added enum values: `minimal`, `max`, `ultra`
  - Added enum descriptions for those values
- `claudeMirror.reviewLoop.reviewerReasoningEffort`
  - Added enum values: `minimal`, `max`, `ultra`
- `claudeMirror.reviewLoop.reviewerModel`
  - Description examples now include `gpt-5.6-sol`

### Runtime Notes

- `CodexExecProcessManager` already forwards the selected effort with `-c model_reasoning_effort=<value>`, so no runtime argument change was needed.
- Review-loop defaults remain unchanged (`gpt-5.5` + `xhigh` + Fast) to avoid implicit cost/behavior changes; users can opt into GPT-5.6 models via settings.

### Detail Doc

- `Kingdom_of_Claudes_Beloved_MDs/CODEX_INTEGRATION_PROGRESS.md`

---

## 2026-03-18 - Codex GPT-5.4 Support Update

### Updated Components

- `src/webview/components/ModelSelector/CodexModelSelector.tsx`
  - Added `gpt-5.4` to fallback Codex model options (used when `~/.codex/models_cache.json` is unavailable).
- `src/extension/types/webview-messages.ts`
  - Extended `CodexReasoningEffort` union with `'none'`.
- `src/webview/components/ModelSelector/CodexReasoningEffortSelector.tsx`
  - Added `None` option for Codex reasoning effort.
- `src/webview/utils/modelContextLimits.ts`
  - Updated GPT context heuristics:
    - `gpt-5.4` / `gpt-5.4-pro` -> `1,050,000`
    - other `gpt-5*` -> `400,000`
- `README.md`
  - Updated Codex reasoning effort docs to include `none`.

### Directory Structure Delta

- None.

### Manifest/Settings Delta

Updated setting in `package.json`:

- `claudeMirror.codex.reasoningEffort`
  - Added enum value: `none`
  - Added enum description: no-reasoning mode

### Runtime Notes

- Codex model options are still loaded dynamically from `~/.codex/models_cache.json` when available; fallback list is only a resilience path.
- `model_reasoning_effort=none` is now fully selectable via UI and represented in message-contract types.

### Detail Doc

- `Kingdom_of_Claudes_Beloved_MDs/CODEX_INTEGRATION_PROGRESS.md`
