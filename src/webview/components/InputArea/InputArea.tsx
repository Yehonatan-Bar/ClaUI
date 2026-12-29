import React, { useState, useRef, useCallback, useEffect, useMemo } from 'react';
import { useAppStore } from '../../state/store';
import { postToExtension } from '../../hooks/useClaudeStream';
import { detectRtl, isLikelyEnglish } from '../../hooks/useRtlDetection';
import { GitPushPanel } from './GitPushPanel';
import { CustomSnippetPanel } from './CustomSnippetPanel';
import { FileMentionPopup } from './FileMentionPopup';
import { SessionConnectionInfoButton } from './SessionConnectionInfoButton';
import { useFileMention } from '../../hooks/useFileMention';
import { SlashCommandPopup } from './SlashCommandPopup';
import { useSlashCommand } from '../../hooks/useSlashCommand';
import { resolveNativeRoute, slashCommandNeedsArg, ALL_SLASH_COMMANDS } from '../../data/slashCommands';
import type { NativeRoute, SlashArgOption, SlashCommand } from '../../data/slashCommands';
import { CLAUDE_MODEL_OPTIONS } from '../../utils/claudeModelDisplay';
import type { WebviewImageData, ClaudeEffortLevel, OsDroppedFilesResolvedMessage } from '../../../extension/types/webview-messages';
import { getModelMaxContext } from '../../utils/modelContextLimits';
import { useOutsideClick } from '../../hooks/useOutsideClick';
import { useFileDrop, readFileAsBase64 } from '../../hooks/useFileDrop';
import type { FileDropPayload } from '../../hooks/useFileDrop';
import { isStandaloneBlockedPrompt } from '../../utils/promptBlock';

const FOCUS_INPUT_POINTER_GUARD_MS = 280;

/** Image types the CLI accepts as inline image attachments */
const INLINE_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
/** Dropped images above this size are attached as a file path instead (the API caps inline images at 5 MB of base64) */
const MAX_INLINE_DROPPED_IMAGE_BYTES = Math.floor(3.75 * 1024 * 1024);
/** Same cap as MAX_DROPPED_FILE_BYTES in src/extension/webview/droppedFiles.ts */
const MAX_DROPPED_FILE_BYTES = 25 * 1024 * 1024;
/** Max wait for the extension to find the originals of OS-dropped files before falling back */
const OS_DROP_RESOLVE_TIMEOUT_MS = 8000;
/** localStorage flag: the user closed the "Shift + drag" hint bar (webview origins are stable, so it persists) */
const SHIFT_DRAG_HINT_DISMISSED_KEY = 'claui-shift-drag-hint-dismissed';

/** "a, b, c and 2 more" */
function formatNameList(names: string[]): string {
  return names.length <= 3 ? names.join(', ') : `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`;
}

/**
 * Manages an undo/redo stack for a textarea controlled by React state.
 * React controlled components break the browser's native undo because React
 * resets the textarea value on every render. This class keeps its own stack
 * of (text, cursorPosition) snapshots so Ctrl+Z / Ctrl+Y work as expected.
 */
class UndoManager {
  private stack: Array<{ text: string; cursor: number }> = [{ text: '', cursor: 0 }];
  private index = 0;
  private static readonly MAX_STACK = 200;

  /** Record a new state. Discards any redo entries beyond current index. */
  push(text: string, cursor: number) {
    // Skip if identical to current state (avoids duplicate entries)
    const current = this.stack[this.index];
    if (current && current.text === text) return;

    // Discard redo history
    this.stack = this.stack.slice(0, this.index + 1);
    this.stack.push({ text, cursor });

    // Cap stack size
    if (this.stack.length > UndoManager.MAX_STACK) {
      this.stack.shift();
    }
    this.index = this.stack.length - 1;
  }

  /** Move back one step. Returns the previous state or null if at bottom. */
  undo(): { text: string; cursor: number } | null {
    if (this.index <= 0) return null;
    this.index--;
    return this.stack[this.index];
  }

  /** Move forward one step. Returns the next state or null if at top. */
  redo(): { text: string; cursor: number } | null {
    if (this.index >= this.stack.length - 1) return null;
    this.index++;
    return this.stack[this.index];
  }

  /** Reset the entire stack (e.g. after sending a message). */
  reset() {
    this.stack = [{ text: '', cursor: 0 }];
    this.index = 0;
  }
}

/**
 * Chat input area with auto-growing textarea.
 * Default: Enter = newline, Ctrl+Enter = send.
 * RTL direction is auto-detected based on content.
 * ArrowUp/Down navigates prompt history when cursor is at start/end.
 * "+" button opens VS Code file picker to paste file paths.
 * Explorer context action can also send paths into this input.
 * Ctrl+V pastes images from clipboard as base64 attachments.
 * Shift+drag files onto the panel attaches them (useFileDrop).
 *
 * When a plan approval bar is active (pendingApproval is set), typed messages
 * are routed as plan feedback instead of a new conversation message. This
 * ensures the CLI receives the text in the approval context.
 */
export const InputArea: React.FC = () => {
  const [text, setText] = useState('');
  const [pendingImages, setPendingImages] = useState<WebviewImageData[]>([]);
  const [codexSteerArmed, setCodexSteerArmed] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const undoMgr = useMemo(() => new UndoManager(), []);
  const [ultrathinkAnim, setUltrathinkAnim] = useState<string | null>(null);
  const ultrathinkMode = useAppStore((s) => s.ultrathinkMode);
  const setUltrathinkMode = useAppStore((s) => s.setUltrathinkMode);
  const {
    provider,
    selectedProvider,
    isBusy,
    isConnected,
    providerCapabilities,
    pendingFilePaths,
    setPendingFilePaths,
    promptHistory,
    addToPromptHistory,
    pendingApproval,
    setPendingApproval,
    compactingSession,
    setCompactingSession,
    compactSessionNotice,
    setCompactSessionNotice,
    gitPushResult,
    setGitPushResult,
    gitPushConfigPanelOpen,
    setGitPushConfigPanelOpen,
    customSnippetConfigPanelOpen,
    setCustomSnippetConfigPanelOpen,
    markSessionPromptSent,
    isEnhancing,
    autoEnhanceEnabled,
    enhancerModel,
    enhancerPopoverOpen,
    enhanceComparisonData,
    setIsEnhancing,
    setAutoEnhanceEnabled,
    setEnhancerModel,
    setEnhancerPopoverOpen,
    setEnhanceComparisonData,
    isTranslatingPrompt,
    promptTranslateEnabled,
    autoTranslateEnabled,
    sendSettingsPopoverOpen,
    setIsTranslatingPrompt,
    setPromptTranslateEnabled,
    setAutoTranslateEnabled,
    setSendSettingsPopoverOpen,
    contextWidgetVisible,
    usageLimit,
    usageQueuedPrompt,
    scheduledMessage,
    scheduleMessageEnabled,
    scheduleMessageAtMs,
    setScheduleMessageEnabled,
    setScheduleMessageAtMs,
    sessionSkills,
    handoffStage,
    handoffTargetProvider,
    silentResumeActive,
    hibernationActive,
    goalActive,
    goalObjective,
    setGoalActive,
    slashBrowserOpen,
    setSlashBrowserOpen,
  } = useAppStore();
  const fileMention = useFileMention(textareaRef);
  // Supplies the second-stage (argument) options for a picked command: static
  // catalog options (e.g. /effort levels) or a dynamic list (the /model list).
  const resolveArgOptions = useCallback((cmd: SlashCommand): SlashArgOption[] | null => {
    if (cmd.argOptions && cmd.argOptions.length) return cmd.argOptions;
    if (cmd.native === 'model') {
      const opts: SlashArgOption[] = [];
      for (const o of CLAUDE_MODEL_OPTIONS) {
        if (!o.value) continue; // skip "Default" (empty) - /model needs an explicit id
        opts.push({ value: o.value, label: o.label });
      }
      for (const o of useAppStore.getState().bridgeModelOptions ?? []) {
        if (o.value) opts.push({ value: o.value, label: o.label });
      }
      return opts;
    }
    return null;
  }, []);
  const slash = useSlashCommand(textareaRef, resolveArgOptions);

  // Context bar: poll store every 5s to keep bar current (same pattern as ContextUsageWidget)
  const [, setContextTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setContextTick((t) => t + 1), 5000);
    return () => clearInterval(id);
  }, []);
  const { inputTokens: ctxInputTokens } = useAppStore.getState().cost;
  const ctxModel = useAppStore.getState().model;
  const ctxCodexModelOptions = useAppStore.getState().codexModelOptions;
  const ctxMaxTokens = getModelMaxContext(ctxModel ?? '', ctxCodexModelOptions);
  const ctxPct = ctxMaxTokens > 0 ? Math.min(((ctxInputTokens ?? 0) / ctxMaxTokens) * 100, 100) : 0;
  const [ctxHovered, setCtxHovered] = useState(false);

  // History navigation: -1 = not browsing, 0..N = index into promptHistory (0 = oldest)
  const historyIndexRef = useRef(-1);
  // Save the draft text when user starts navigating history
  const draftRef = useRef('');

  // Ref: tracks when auto-enhance intercepted a send
  const autoSendAfterEnhanceRef = useRef(false);
  // Ref: captures original text before enhancement for comparison view
  const originalTextBeforeEnhanceRef = useRef('');
  // Ref: client-side safety timeout to reset isEnhancing if result never arrives
  const enhanceTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Elapsed seconds counter for enhance progress indication
  const [enhanceElapsed, setEnhanceElapsed] = useState(0);
  const enhanceElapsedRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // Track prompt length for dynamic progress message
  const enhancePromptLenRef = useRef(0);

  // Ref: guard against key-repeat / double-fire sending the same message twice.
  // React's setText('') is async, so rapid keydown events can re-enter sendMessage
  // before the state update takes effect.
  const lastSentRef = useRef<{ text: string; time: number } | null>(null);

  // Ref: tracks when auto-translate should auto-send after translation completes
  const autoSendAfterTranslateRef = useRef(false);
  // Ref: client-side safety timeout to reset isTranslatingPrompt if result never arrives
  const translateTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const enhanceGroupRef = useRef<HTMLDivElement>(null);
  const sendGroupRef = useRef<HTMLDivElement>(null);
  const lastPointerDownAtRef = useRef(0);
  const lastClickAtRef = useRef(0);

  // Seed prompt history from existing user messages on mount (covers messages
  // sent before this feature was deployed or before a reload)
  const messages = useAppStore((s) => s.messages);
  useEffect(() => {
    const state = useAppStore.getState();
    if (state.promptHistory.length > 0) return; // Already seeded
    const userTexts: string[] = [];
    for (const msg of state.messages) {
      // A refused prompt that was not typed in this conversation is shown as a user bubble too.
      if (msg.role !== 'user' || isStandaloneBlockedPrompt(msg)) continue;
      const textParts = msg.content
        .filter((b): b is { type: 'text'; text: string } => b.type === 'text')
        .map((b) => b.text);
      const joined = textParts.join('\n').trim();
      if (joined) userTexts.push(joined);
    }
    for (const t of userTexts) {
      state.addToPromptHistory(t);
    }
  }, [messages.length]);

  // --- Prompt navigation (scroll chat to prev/next user message) ---
  const promptNavIndexRef = useRef<number | null>(null);
  const userMessages = useMemo(
    // Navigation jumps only between true input-box prompts. Auto-prompts (e.g.
    // ClaUi-generated team-idle messages) display as "YOU" but are not real
    // prompts the user typed, so they are excluded from prompt navigation.
    () => messages.filter((m) => m.role === 'user' && (m.source ?? 'input') === 'input'),
    [messages]
  );

  const scrollToUserPrompt = useCallback((index: number) => {
    const msg = userMessages[index];
    if (!msg) return;
    const el = document.querySelector(`[data-message-id="${msg.id}"]`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [userMessages]);

  const navigatePromptUp = useCallback(() => {
    if (userMessages.length === 0) return;
    if (promptNavIndexRef.current === null) {
      // Start from the last user message
      promptNavIndexRef.current = userMessages.length - 1;
    } else if (promptNavIndexRef.current > 0) {
      promptNavIndexRef.current -= 1;
    } else {
      return; // Already at the top
    }
    scrollToUserPrompt(promptNavIndexRef.current);
  }, [userMessages, scrollToUserPrompt]);

  const navigatePromptDown = useCallback(() => {
    if (userMessages.length === 0) return;
    if (promptNavIndexRef.current === null) return; // No nav started yet
    if (promptNavIndexRef.current < userMessages.length - 1) {
      promptNavIndexRef.current += 1;
      scrollToUserPrompt(promptNavIndexRef.current);
    }
  }, [userMessages, scrollToUserPrompt]);

  // --- Conversation edge jumps (scroll chat to the very start / very end) ---
  const jumpToConversationStart = useCallback(() => {
    const container = document.querySelector('.message-list');
    if (!container) return;
    container.scrollTo({ top: 0, behavior: 'smooth' });
    // Sync prompt nav so a following "next" moves from the first prompt
    promptNavIndexRef.current = userMessages.length > 0 ? 0 : null;
  }, [userMessages]);

  const jumpToConversationEnd = useCallback(() => {
    const container = document.querySelector('.message-list');
    if (!container) return;
    container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
    // Reset prompt nav so a following "previous" starts from the last prompt
    promptNavIndexRef.current = null;
  }, []);

  // Reset nav index when messages change (new message sent)
  useEffect(() => {
    promptNavIndexRef.current = null;
  }, [userMessages.length]);

  // Auto-detect RTL for the input text
  const direction = text ? (detectRtl(text) ? 'rtl' : 'ltr') : 'auto';
  const effectiveProvider = provider ?? selectedProvider;
  const isUsageLimitMode = usageLimit.active && effectiveProvider === 'claude';
  const isCodexBusy = effectiveProvider === 'codex' && isBusy;
  const inputLockedByHandoff =
    handoffStage !== 'idle' &&
    handoffStage !== 'completed' &&
    handoffStage !== 'failed';

  useEffect(() => {
    if (!isCodexBusy || pendingApproval) {
      setCodexSteerArmed(false);
    }
  }, [isCodexBusy, pendingApproval]);

  const logUiDebug = useCallback((event: string, payload?: Record<string, unknown>) => {
    postToExtension({
      type: 'uiDebugLog',
      source: 'InputArea',
      event,
      payload,
      ts: Date.now(),
    });
  }, []);

  /** Start elapsed time counter for enhance progress */
  const startEnhanceTimer = useCallback(() => {
    setEnhanceElapsed(0);
    if (enhanceElapsedRef.current) clearInterval(enhanceElapsedRef.current);
    enhanceElapsedRef.current = setInterval(() => {
      setEnhanceElapsed((prev) => prev + 1);
    }, 1000);
  }, []);

  /** Stop elapsed time counter */
  const stopEnhanceTimer = useCallback(() => {
    if (enhanceElapsedRef.current) {
      clearInterval(enhanceElapsedRef.current);
      enhanceElapsedRef.current = null;
    }
    setEnhanceElapsed(0);
  }, []);

  /** Trigger prompt enhancement via the extension host */
  const handleEnhancePrompt = useCallback(() => {
    const trimmed = text.trim();
    if (!providerCapabilities.supportsPromptEnhancer || !trimmed || isEnhancing || !isConnected) return;
    originalTextBeforeEnhanceRef.current = trimmed;
    enhancePromptLenRef.current = trimmed.length;
    setIsEnhancing(true);
    startEnhanceTimer();
    // Safety timeout: reset isEnhancing if result never arrives (65s > backend 60s timeout)
    if (enhanceTimeoutRef.current) clearTimeout(enhanceTimeoutRef.current);
    enhanceTimeoutRef.current = setTimeout(() => {
      setIsEnhancing(false);
      stopEnhanceTimer();
      enhanceTimeoutRef.current = null;
    }, 65_000);
    postToExtension({ type: 'enhancePrompt', text: trimmed } as any);
  }, [text, isEnhancing, isConnected, setIsEnhancing, providerCapabilities.supportsPromptEnhancer, startEnhanceTimer, stopEnhanceTimer]);

  /** Toggle the enhancer settings popover */
  const handleToggleEnhancerPopover = useCallback(() => {
    setEnhancerPopoverOpen(!enhancerPopoverOpen);
  }, [enhancerPopoverOpen, setEnhancerPopoverOpen]);

  /** Toggle auto-enhance mode */
  const handleAutoEnhanceToggle = useCallback(() => {
    const newVal = !autoEnhanceEnabled;
    setAutoEnhanceEnabled(newVal);
    postToExtension({ type: 'setAutoEnhance', enabled: newVal } as any);
  }, [autoEnhanceEnabled, setAutoEnhanceEnabled]);

  /** Change enhancer model */
  const handleEnhancerModelChange = useCallback((model: string) => {
    setEnhancerModel(model);
    postToExtension({ type: 'setEnhancerModel', model } as any);
  }, [setEnhancerModel]);

  /** Use the enhanced text from the comparison panel */
  const handleUseEnhanced = useCallback(() => {
    if (!enhanceComparisonData) return;
    const enhanced = enhanceComparisonData.enhancedText;
    setText(enhanced);
    undoMgr.push(enhanced, enhanced.length);
    setEnhanceComparisonData(null);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.style.height = 'auto';
        el.style.height = Math.min(el.scrollHeight, 200) + 'px';
        el.focus();
        el.selectionStart = enhanced.length;
        el.selectionEnd = enhanced.length;
      }
    });
  }, [enhanceComparisonData, undoMgr, setEnhanceComparisonData]);

  /** Dismiss comparison panel and keep the original text */
  const handleUseOriginal = useCallback(() => {
    if (!enhanceComparisonData) return;
    const original = enhanceComparisonData.originalText;
    setText(original);
    undoMgr.push(original, original.length);
    setEnhanceComparisonData(null);
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
  }, [enhanceComparisonData, undoMgr, setEnhanceComparisonData]);

  /** Toggle the send settings popover */
  const handleToggleSendSettings = useCallback(() => {
    setSendSettingsPopoverOpen(!sendSettingsPopoverOpen);
  }, [sendSettingsPopoverOpen, setSendSettingsPopoverOpen]);

  /** Toggle prompt translation */
  const handleTranslateToggle = useCallback(() => {
    const newVal = !promptTranslateEnabled;
    setPromptTranslateEnabled(newVal);
    postToExtension({ type: 'setPromptTranslationEnabled', enabled: newVal } as any);
    // If turning off translation, also turn off auto-translate
    if (!newVal && autoTranslateEnabled) {
      setAutoTranslateEnabled(false);
      postToExtension({ type: 'setAutoTranslate', enabled: false } as any);
    }
  }, [promptTranslateEnabled, autoTranslateEnabled, setPromptTranslateEnabled, setAutoTranslateEnabled]);

  /** Toggle auto-translate */
  const handleAutoTranslateToggle = useCallback(() => {
    const newVal = !autoTranslateEnabled;
    setAutoTranslateEnabled(newVal);
    postToExtension({ type: 'setAutoTranslate', enabled: newVal } as any);
  }, [autoTranslateEnabled, setAutoTranslateEnabled]);

  /** Compute default scheduled time: 1 hour from now, rounded up to next 5 minutes */
  const getDefaultScheduleTime = useCallback(() => {
    const d = new Date(Date.now() + 60 * 60 * 1000);
    d.setMinutes(Math.ceil(d.getMinutes() / 5) * 5, 0, 0);
    return d.getTime();
  }, []);

  /** Toggle schedule message mode */
  const handleScheduleToggle = useCallback(() => {
    const newVal = !scheduleMessageEnabled;
    setScheduleMessageEnabled(newVal);
    if (newVal && !scheduleMessageAtMs) {
      setScheduleMessageAtMs(getDefaultScheduleTime());
    }
  }, [scheduleMessageEnabled, scheduleMessageAtMs, setScheduleMessageEnabled, setScheduleMessageAtMs, getDefaultScheduleTime]);

  /** Handle schedule date input change */
  const handleScheduleDateChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const current = scheduleMessageAtMs ? new Date(scheduleMessageAtMs) : new Date();
    const [year, month, day] = e.target.value.split('-').map(Number);
    current.setFullYear(year, month - 1, day);
    setScheduleMessageAtMs(current.getTime());
  }, [scheduleMessageAtMs, setScheduleMessageAtMs]);

  /** Handle schedule time input change */
  const handleScheduleTimeChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const current = scheduleMessageAtMs ? new Date(scheduleMessageAtMs) : new Date();
    const [hours, minutes] = e.target.value.split(':').map(Number);
    current.setHours(hours, minutes, 0, 0);
    setScheduleMessageAtMs(current.getTime());
  }, [scheduleMessageAtMs, setScheduleMessageAtMs]);

  /** Execute a native ClaUi slash-command route. Shared by both entry points:
   *  typing "/name" + Send (sendMessage) and picking a command from a menu
   *  (runSlashCommand). These run the real ClaUi action instead of shipping the
   *  command text to the headless CLI (which does not implement most of them). */
  const applyNativeRoute = useCallback((native: { route: NativeRoute; arg: string }) => {
    switch (native.route) {
      case 'clear': {
        useAppStore.getState().reset();
        postToExtension({ type: 'clearSession' });
        break;
      }
      case 'compact': {
        // "/compact <instructions>" forwards the text as custom summarization
        // instructions.
        const instructions = native.arg || undefined;
        // Providers without in-place compaction (Codex) answer with an error
        // message; skip the spinner there.
        if (!useAppStore.getState().providerCapabilities.supportsCompact) {
          postToExtension({ type: 'compact', instructions });
          break;
        }
        // Show a live "Compacting context…" divider immediately; the CLI's
        // compact_boundary event resolves it to a "Context compacted" divider,
        // and a failed attempt removes it (compactFailed).
        useAppStore.getState().beginManualCompact();
        postToExtension({ type: 'compact', instructions });
        // Safety net: if neither event arrives, clear the spinner rather than
        // leaving it stuck. Generous because the CLI queues /compact behind a
        // running turn and summarizing a large context can take minutes.
        setTimeout(() => {
          const s = useAppStore.getState();
          if (s.compactBoundaries.some((b) => b.status === 'pending')) {
            s.dropPendingCompact();
          }
        }, 5 * 60_000);
        break;
      }
      case 'context':
        useAppStore.getState().setContextWidgetVisible(true);
        break;
      case 'model':
        postToExtension({ type: 'setModel', model: native.arg });
        break;
      case 'effort': {
        const effort = native.arg.toLowerCase() as ClaudeEffortLevel;
        useAppStore.getState().setSelectedClaudeEffort(effort);
        postToExtension({ type: 'setClaudeEffort', effort });
        break;
      }
      case 'usage':
        // Reveal the usage widget and refresh its data (mirrors the Vitals toggle).
        useAppStore.getState().setUsageWidgetEnabled(true);
        postToExtension({ type: 'setUsageWidgetEnabled', enabled: true });
        postToExtension({ type: 'requestUsage' });
        break;
      case 'resume':
        // Open ClaUi's session picker (the headless CLI has no interactive resume).
        postToExtension({ type: 'showHistory' });
        break;
    }
  }, []);

  /** Send the current message to Claude/Codex (allowed even while busy, to interrupt).
   *  When a plan approval bar is active, the text is sent as plan feedback
   *  so the CLI interprets it in the approval context. */
  const sendMessage = useCallback(() => {
    let trimmed = text.trim();
    if ((!trimmed && pendingImages.length === 0) || !isConnected || inputLockedByHandoff) return;

    // Auto-prepend "ultrathink" when mode is 'single' or 'locked'.
    // Never prefix a slash command -- it must keep its leading '/'.
    if (ultrathinkMode !== 'off' && trimmed && !trimmed.startsWith('/') && !trimmed.toLowerCase().startsWith('ultrathink')) {
      trimmed = 'ultrathink ' + trimmed;
    }

    // Guard: block identical text sent within 500ms (key-repeat / double-fire).
    // setText('') is async so rapid keydown events re-enter with stale text.
    const now = Date.now();
    if (lastSentRef.current && lastSentRef.current.text === trimmed && now - lastSentRef.current.time < 500) {
      return;
    }
    lastSentRef.current = { text: trimmed, time: now };

    // Slash-command smart routing: commands ClaUi implements natively run their
    // real action instead of being shipped to the CLI as plain text. Anything
    // not natively handled falls through and is sent verbatim (matching how the
    // CLI would receive it).
    if (trimmed.startsWith('/')) {
      const native = resolveNativeRoute(trimmed);
      if (native) {
        addToPromptHistory(trimmed);
        historyIndexRef.current = -1;
        draftRef.current = '';
        applyNativeRoute(native);
        setText('');
        setCodexSteerArmed(false);
        undoMgr.reset();
        if (textareaRef.current) {
          textareaRef.current.style.height = 'auto';
        }
        return;
      }
    }

    // Scheduled message mode: store on extension side for timed dispatch
    if (scheduleMessageEnabled && scheduleMessageAtMs) {
      const schedNow = Date.now();
      if (scheduleMessageAtMs <= schedNow) {
        // Time is in the past -- disable toggle and fall through to normal send
        setScheduleMessageEnabled(false);
        setScheduleMessageAtMs(null);
      } else {
        if (trimmed) {
          addToPromptHistory(trimmed);
        }
        historyIndexRef.current = -1;
        draftRef.current = '';
        markSessionPromptSent();
        postToExtension({
          type: 'scheduleMessage',
          text: trimmed,
          scheduledAtMs: scheduleMessageAtMs,
          ...(pendingImages.length > 0 ? { images: pendingImages } : {}),
        } as any);
        setText('');
        setPendingImages([]);
        setCodexSteerArmed(false);
        setScheduleMessageEnabled(false);
        setScheduleMessageAtMs(null);
        undoMgr.reset();
        if (textareaRef.current) {
          textareaRef.current.style.height = 'auto';
        }
        return;
      }
    }

    // Usage-limit queue mode (Claude only): queue now, send automatically later.
    if (isUsageLimitMode) {
      if (trimmed) {
        addToPromptHistory(trimmed);
      }
      historyIndexRef.current = -1;
      draftRef.current = '';
      markSessionPromptSent();
      postToExtension({
        type: 'queuePromptUntilUsageReset',
        text: trimmed,
        ...(pendingImages.length > 0 ? { images: pendingImages } : {}),
      } as any);
      setText('');
      setPendingImages([]);
      setCodexSteerArmed(false);
      undoMgr.reset();
      if (textareaRef.current) {
        textareaRef.current.style.height = 'auto';
      }
      return;
    }

    // Auto-enhance: intercept send, enhance first, then auto-send
    if (
      providerCapabilities.supportsPromptEnhancer &&
      autoEnhanceEnabled &&
      trimmed &&
      !isEnhancing &&
      pendingImages.length === 0 &&
      !pendingApproval &&
      !isCodexBusy
    ) {
      setIsEnhancing(true);
      autoSendAfterEnhanceRef.current = true;
      originalTextBeforeEnhanceRef.current = trimmed;
      enhancePromptLenRef.current = trimmed.length;
      startEnhanceTimer();
      // Safety timeout: reset isEnhancing if result never arrives (65s > backend 60s timeout)
      if (enhanceTimeoutRef.current) clearTimeout(enhanceTimeoutRef.current);
      enhanceTimeoutRef.current = setTimeout(() => {
        setIsEnhancing(false);
        stopEnhanceTimer();
        autoSendAfterEnhanceRef.current = false;
        enhanceTimeoutRef.current = null;
      }, 65_000);
      postToExtension({ type: 'enhancePrompt', text: trimmed } as any);
      return;
    }

    // Translate: intercept send, translate first, then auto-send or show in input
    // Skip translation if the text is already in English (Latin script)
    if (
      promptTranslateEnabled &&
      trimmed &&
      !isTranslatingPrompt &&
      !isLikelyEnglish(trimmed) &&
      pendingImages.length === 0 &&
      !pendingApproval &&
      !isCodexBusy
    ) {
      setIsTranslatingPrompt(true);
      autoSendAfterTranslateRef.current = autoTranslateEnabled;
      // Store original text so it can be shown alongside the translated version in the message bubble
      useAppStore.getState().setPendingOriginalText(trimmed);
      // Safety timeout: reset isTranslatingPrompt if result never arrives (65s > backend 60s timeout)
      if (translateTimeoutRef.current) clearTimeout(translateTimeoutRef.current);
      translateTimeoutRef.current = setTimeout(() => {
        setIsTranslatingPrompt(false);
        autoSendAfterTranslateRef.current = false;
        translateTimeoutRef.current = null;
      }, 65_000);
      postToExtension({ type: 'translatePrompt', text: trimmed } as any);
      return;
    }

    let steerRequested = false;
    if (isCodexBusy && !pendingApproval) {
      if (!codexSteerArmed) {
        setCodexSteerArmed(true);
        logUiDebug('codexSteerArmed', {
          textLength: trimmed.length,
          imageCount: pendingImages.length,
        });
        return;
      }
      steerRequested = true;
      setCodexSteerArmed(false);
      logUiDebug('codexSteerConfirmed', {
        textLength: trimmed.length,
        imageCount: pendingImages.length,
      });
    }

    if (trimmed) {
      addToPromptHistory(trimmed);
    }
    historyIndexRef.current = -1;
    draftRef.current = '';

    // If AskUserQuestion approval is pending, route text as answer
    if (pendingApproval && pendingApproval.toolName === 'AskUserQuestion' && trimmed && pendingImages.length === 0) {
      markSessionPromptSent();
      postToExtension({
        type: 'planApprovalResponse',
        action: 'questionAnswer',
        feedback: trimmed,
        selectedOptions: [trimmed],
        toolName: pendingApproval.toolName,
      });
      setPendingApproval(null);
    } else if (pendingApproval && trimmed && pendingImages.length === 0) {
      // Non-AskUserQuestion approval (ExitPlanMode) with typed text: clear the bar and
      // send as a regular message. The backend turns this into plan feedback when a
      // permission request is pending, or an ordinary follow-up message otherwise.
      setPendingApproval(null);
      markSessionPromptSent();
      postToExtension({ type: 'sendMessage', text: trimmed });
    } else if (pendingImages.length > 0) {
      markSessionPromptSent();
      postToExtension({ type: 'sendMessageWithImages', text: trimmed, images: pendingImages, steer: steerRequested || undefined });
      setPendingImages([]);
    } else {
      markSessionPromptSent();
      postToExtension({ type: 'sendMessage', text: trimmed, steer: steerRequested || undefined });
    }
    setText('');
    setCodexSteerArmed(false);
    undoMgr.reset();

    // Reset ultrathink mode from 'single' to 'off' after sending
    if (ultrathinkMode === 'single') {
      setUltrathinkMode('off');
      postToExtension({ type: 'setUltrathinkMode', mode: 'off' } as any);
    }

    // Reset textarea height
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
  }, [text, pendingImages, isConnected, inputLockedByHandoff, addToPromptHistory, pendingApproval, setPendingApproval, undoMgr, markSessionPromptSent, autoEnhanceEnabled, isEnhancing, setIsEnhancing, providerCapabilities.supportsPromptEnhancer, promptTranslateEnabled, autoTranslateEnabled, isTranslatingPrompt, setIsTranslatingPrompt, isCodexBusy, codexSteerArmed, logUiDebug, ultrathinkMode, isUsageLimitMode, scheduleMessageEnabled, scheduleMessageAtMs, setUltrathinkMode, applyNativeRoute]);

  /**
   * Run a slash command immediately, the way selecting one in the CLI does.
   * Natively-implemented commands (clear/compact/context/model) fire their real
   * ClaUi action; everything else is sent to the CLI verbatim as "/name". Slash
   * commands intentionally bypass the enhance / translate / schedule / queue
   * paths - they are actions, not prompts. Commands that need a value are never
   * routed here (see slashCommandNeedsArg); they are inserted for the user to
   * complete instead.
   */
  const runSlashCommand = useCallback((name: string, arg?: string) => {
    if (!isConnected || inputLockedByHandoff) return;
    const commandText = arg ? `/${name} ${arg}` : `/${name}`;
    addToPromptHistory(commandText);
    historyIndexRef.current = -1;
    draftRef.current = '';

    const native = resolveNativeRoute(commandText);
    if (native) {
      applyNativeRoute(native);
    } else {
      markSessionPromptSent();
      postToExtension({ type: 'sendMessage', text: commandText });
    }

    // Clear any partially-typed slash token and reset the input UI.
    setText('');
    setCodexSteerArmed(false);
    undoMgr.reset();
    slash.dismiss();
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
  }, [isConnected, inputLockedByHandoff, addToPromptHistory, markSessionPromptSent, undoMgr, slash, applyNativeRoute]);

  /** Cancel the in-flight request */
  const cancelRequest = useCallback(() => {
    setCodexSteerArmed(false);
    postToExtension({ type: 'cancelRequest' });
  }, []);

  /** Resize textarea to fit its content */
  const resizeTextarea = useCallback(() => {
    const el = textareaRef.current;
    if (el) {
      el.style.height = 'auto';
      el.style.height = Math.min(el.scrollHeight, 200) + 'px';
    }
  }, []);

  /** Handle keyboard events - Ctrl+Enter sends, Enter adds newline, Esc cancels, Ctrl+Z/Y undo/redo, ArrowUp/Down navigates history */
  /** Helper to apply a file mention insertion result to textarea state */
  const applyMentionInsert = useCallback((inserted: { text: string; cursor: number }) => {
    setText(inserted.text);
    undoMgr.push(inserted.text, inserted.cursor);
    requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.selectionStart = inserted.cursor;
        textareaRef.current.selectionEnd = inserted.cursor;
      }
      resizeTextarea();
    });
  }, [undoMgr, resizeTextarea]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      const keyLower = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if ((e.ctrlKey || e.metaKey) && (keyLower === 'c' || keyLower === 'v' || keyLower === 'x')) {
        logUiDebug('clipboardShortcutKeydown', {
          key: e.key,
          ctrlKey: e.ctrlKey,
          metaKey: e.metaKey,
          shiftKey: e.shiftKey,
          defaultPrevented: e.defaultPrevented,
          provider: effectiveProvider,
          supportsImages: providerCapabilities.supportsImages,
          selectionStart: textareaRef.current?.selectionStart ?? null,
          selectionEnd: textareaRef.current?.selectionEnd ?? null,
        });
      }

      // File mention popup intercepts navigation keys when open
      if (fileMention.isOpen) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          fileMention.moveSelection(1);
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          fileMention.moveSelection(-1);
          return;
        }
        if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
          e.preventDefault();
          const inserted = fileMention.confirmSelection();
          if (inserted) applyMentionInsert(inserted);
          return;
        }
        if (e.key === 'Tab') {
          e.preventDefault();
          const inserted = fileMention.confirmSelection();
          if (inserted) applyMentionInsert(inserted);
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          fileMention.dismiss();
          return;
        }
      }

      // Slash command popup intercepts navigation keys when open
      if (slash.isOpen) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          slash.moveSelection(1);
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          slash.moveSelection(-1);
          return;
        }
        if ((e.key === 'Enter' && !e.ctrlKey && !e.metaKey) || e.key === 'Tab') {
          e.preventDefault();
          // Argument stage: pick a value and run "/name value" (like the CLI).
          if (slash.mode === 'arg') {
            const picked = slash.confirmArg();
            if (!picked) return;
            const wholeInput = picked.text.trim() === `/${picked.name} ${picked.value}`;
            if (wholeInput) runSlashCommand(picked.name, picked.value);
            else applyMentionInsert({ text: picked.text, cursor: picked.cursor });
            return;
          }
          const selected = slash.results[slash.selectedIndex];
          if (selected?.unavailable) return; // greyed, not runnable here (popup stays open)
          const inserted = slash.confirmSelection();
          if (!inserted) return;
          // Enter runs the command (CLI-style) when it needs no value and is the
          // whole input; Tab always just completes the token so args can be typed.
          const isWholeInput = selected ? inserted.text.trim() === `/${selected.name}` : false;
          if (e.key === 'Enter' && selected && !slashCommandNeedsArg(selected) && isWholeInput) {
            runSlashCommand(selected.name);
          } else {
            applyMentionInsert(inserted);
            // If the command takes selectable values, open the argument stage now.
            if (selected && resolveArgOptions(selected)?.length) {
              slash.handleTextChange(inserted.text, inserted.cursor);
            }
          }
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          slash.dismiss();
          return;
        }
      }

      // Undo: Ctrl+Z (without Shift)
      if (e.key === 'z' && (e.ctrlKey || e.metaKey) && !e.shiftKey) {
        e.preventDefault();
        const prev = undoMgr.undo();
        if (prev) {
          setText(prev.text);
          requestAnimationFrame(() => {
            const el = textareaRef.current;
            if (el) {
              el.selectionStart = prev.cursor;
              el.selectionEnd = prev.cursor;
            }
            resizeTextarea();
          });
        }
        return;
      }
      // Redo: Ctrl+Y or Ctrl+Shift+Z
      if (
        ((e.key === 'y' || e.key === 'Y') && (e.ctrlKey || e.metaKey)) ||
        (e.key === 'z' && (e.ctrlKey || e.metaKey) && e.shiftKey)
      ) {
        e.preventDefault();
        const next = undoMgr.redo();
        if (next) {
          setText(next.text);
          requestAnimationFrame(() => {
            const el = textareaRef.current;
            if (el) {
              el.selectionStart = next.cursor;
              el.selectionEnd = next.cursor;
            }
            resizeTextarea();
          });
        }
        return;
      }
      // Ctrl+Shift+E: enhance prompt
      if (e.key === 'e' && (e.ctrlKey || e.metaKey) && e.shiftKey) {
        e.preventDefault();
        if (providerCapabilities.supportsPromptEnhancer) {
          handleEnhancePrompt();
        }
        return;
      }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        sendMessage();
      } else if (e.key === 'Escape' && enhanceComparisonData) {
        e.preventDefault();
        handleUseOriginal();
      } else if (e.key === 'Escape' && isBusy) {
        e.preventDefault();
        cancelRequest();
      } else if (e.key === 'ArrowUp') {
        const el = textareaRef.current;
        if (!el) return;
        // Navigate history when cursor is on the first line (no newline before cursor)
        const textBeforeCursor = el.value.substring(0, el.selectionStart);
        const cursorOnFirstLine = !textBeforeCursor.includes('\n');
        if (cursorOnFirstLine) {
          const history = useAppStore.getState().promptHistory;
          if (history.length === 0) return;

          e.preventDefault();

          if (historyIndexRef.current === -1) {
            // Starting to browse: save current draft
            draftRef.current = text;
            historyIndexRef.current = history.length - 1;
          } else if (historyIndexRef.current > 0) {
            historyIndexRef.current--;
          } else {
            // Already at oldest - do nothing
            return;
          }

          const historyText = history[historyIndexRef.current];
          setText(historyText);
          undoMgr.push(historyText, 0);
          requestAnimationFrame(() => {
            if (textareaRef.current) {
              textareaRef.current.selectionStart = 0;
              textareaRef.current.selectionEnd = 0;
            }
            resizeTextarea();
          });
        }
      } else if (e.key === 'ArrowDown') {
        const el = textareaRef.current;
        if (!el) return;
        // Navigate history when cursor is on the last line (no newline after cursor)
        const textAfterCursor = el.value.substring(el.selectionEnd);
        const cursorOnLastLine = !textAfterCursor.includes('\n');
        if (cursorOnLastLine) {
          if (historyIndexRef.current === -1) return; // Not browsing history

          e.preventDefault();
          const history = useAppStore.getState().promptHistory;

          if (historyIndexRef.current < history.length - 1) {
            historyIndexRef.current++;
            const historyText = history[historyIndexRef.current];
            setText(historyText);
            undoMgr.push(historyText, historyText.length);
          } else {
            // Back to draft
            historyIndexRef.current = -1;
            setText(draftRef.current);
            undoMgr.push(draftRef.current, draftRef.current.length);
          }
          requestAnimationFrame(() => {
            const textarea = textareaRef.current;
            if (textarea) {
              textarea.selectionStart = textarea.value.length;
              textarea.selectionEnd = textarea.value.length;
            }
            resizeTextarea();
          });
        }
      }
    },
    [sendMessage, runSlashCommand, resolveArgOptions, isBusy, cancelRequest, text, resizeTextarea, undoMgr, fileMention, slash, applyMentionInsert, handleEnhancePrompt, enhanceComparisonData, handleUseOriginal, providerCapabilities.supportsPromptEnhancer, providerCapabilities.supportsImages, logUiDebug, effectiveProvider]
  );

  /** Auto-resize textarea to fit content, reset history browsing on manual edits */
  const handleInput = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      const newValue = e.target.value;
      if (codexSteerArmed) {
        setCodexSteerArmed(false);
      }
      setText(newValue);
      undoMgr.push(newValue, e.target.selectionStart);
      // Any manual typing exits history browsing mode
      historyIndexRef.current = -1;
      const el = e.target;
      el.style.height = 'auto';
      el.style.height = Math.min(el.scrollHeight, 200) + 'px';
      // Notify file mention hook for @ trigger detection
      fileMention.handleTextChange(newValue, e.target.selectionStart);
      // Notify slash command hook for / trigger detection
      slash.handleTextChange(newValue, e.target.selectionStart);
      // Diagnostic: record every typed '/' so trigger failures are traceable in Output -> ClaUi
      if (newValue[e.target.selectionStart - 1] === '/') {
        logUiDebug('slashTyped', {
          cursor: e.target.selectionStart,
          length: newValue.length,
          prevChar: e.target.selectionStart >= 2 ? newValue[e.target.selectionStart - 2] : '<start>',
        });
      }
    },
    [undoMgr, fileMention, slash, codexSteerArmed, logUiDebug]
  );

  /** Handle right-click to paste clipboard content (VS Code webview blocks native context menu) */
  const handleContextMenu = useCallback((e: React.MouseEvent<HTMLTextAreaElement>) => {
    e.preventDefault();
    const el = textareaRef.current;
    if (!el) return;
    logUiDebug('contextMenuPasteAttempt', {
      provider: effectiveProvider,
      supportsImages: providerCapabilities.supportsImages,
      selectionStart: el.selectionStart,
      selectionEnd: el.selectionEnd,
    });

    navigator.clipboard.readText().then((clipboardText) => {
      logUiDebug('contextMenuClipboardReadText', {
        provider: effectiveProvider,
        textLen: clipboardText?.length ?? 0,
        hasText: !!clipboardText,
      });
      if (!clipboardText) return;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const before = text.substring(0, start);
      const after = text.substring(end);
      const newText = before + clipboardText + after;
      const newCursorPos = start + clipboardText.length;
      setText(newText);
      undoMgr.push(newText, newCursorPos);

      // Place cursor after pasted text
      requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.selectionStart = newCursorPos;
          textareaRef.current.selectionEnd = newCursorPos;
        }
        resizeTextarea();
      });
    }).catch(() => {
      logUiDebug('contextMenuClipboardReadTextFailed', { provider: effectiveProvider });
      // Clipboard API not available or permission denied - silently ignore
    });
  }, [text, resizeTextarea, undoMgr, logUiDebug, effectiveProvider, providerCapabilities.supportsImages]);

  /** Read an image file into a pending base64 attachment (clipboard paste and file drop) */
  const queueImageFile = useCallback((file: File, source: 'paste' | 'drop', mimeHint = '') => {
    logUiDebug(`${source}ImageFileReadStart`, {
      provider: effectiveProvider,
      mime: file.type || mimeHint,
      size: file.size,
    });

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      // dataUrl format: "data:image/png;base64,iVBOR..."
      const match = dataUrl.match(/^data:(image\/\w+);base64,(.+)$/);
      if (!match) {
        logUiDebug(`${source}ImageDataUrlParseFailed`, {
          provider: effectiveProvider,
          resultType: typeof reader.result,
          preview: typeof dataUrl === 'string' ? dataUrl.slice(0, 40) : '',
        });
        return;
      }

      const mediaType = match[1] as WebviewImageData['mediaType'];
      const base64 = match[2];

      logUiDebug(`${source}ImageQueued`, {
        provider: effectiveProvider,
        mediaType,
        base64Len: base64.length,
      });
      setPendingImages((prev) => [...prev, { base64, mediaType }]);
    };
    reader.onerror = () => {
      logUiDebug(`${source}ImageFileReadError`, {
        provider: effectiveProvider,
        mime: file.type || mimeHint,
        size: file.size,
      });
    };
    reader.readAsDataURL(file);
  }, [logUiDebug, effectiveProvider]);

  /** Handle paste events - extract images from clipboard */
  const handlePaste = useCallback((e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) {
      logUiDebug('pasteEventNoClipboardItems', {
        provider: effectiveProvider,
        supportsImages: providerCapabilities.supportsImages,
      });
      return;
    }

    const imageItems: DataTransferItem[] = [];
    const itemSummaries: Array<{ kind: string; type: string }> = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      itemSummaries.push({ kind: item.kind, type: item.type });
      if (item.type.startsWith('image/')) {
        imageItems.push(item);
      }
    }

    logUiDebug('pasteEvent', {
      provider: effectiveProvider,
      supportsImages: providerCapabilities.supportsImages,
      itemCount: items.length,
      imageItemCount: imageItems.length,
      items: itemSummaries,
    });

    if (imageItems.length === 0) return;

    if (!providerCapabilities.supportsImages) {
      logUiDebug('pasteImageBlockedUnsupportedProvider', {
        provider: effectiveProvider,
        imageItemCount: imageItems.length,
        items: itemSummaries,
      });
      return;
    }

    // Prevent default only when we have images (let text paste through normally)
    e.preventDefault();
    logUiDebug('pasteImageIntercepted', {
      provider: effectiveProvider,
      imageItemCount: imageItems.length,
    });

    for (const item of imageItems) {
      const file = item.getAsFile();
      if (!file) {
        logUiDebug('pasteImageItemNoFile', { provider: effectiveProvider, mime: item.type });
        continue;
      }
      queueImageFile(file, 'paste', item.type);
    }
  }, [providerCapabilities.supportsImages, logUiDebug, effectiveProvider, queueImageFile]);

  // "Shift + drag" hint bar above the input: shown until the user closes it
  const [shiftDragHintDismissed, setShiftDragHintDismissed] = useState(() => {
    try { return localStorage.getItem(SHIFT_DRAG_HINT_DISMISSED_KEY) === '1'; } catch { return false; }
  });
  const dismissShiftDragHint = useCallback(() => {
    setShiftDragHintDismissed(true);
    try { localStorage.setItem(SHIFT_DRAG_HINT_DISMISSED_KEY, '1'); } catch { /* webview localStorage may not be available */ }
  }, []);

  // Notice for dropped items that could not be attached (folders from the OS, oversized files)
  const [dropNotice, setDropNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!dropNotice) return;
    const id = setTimeout(() => setDropNotice(null), 8000);
    return () => clearTimeout(id);
  }, [dropNotice]);

  /**
   * Fallback for OS-dropped items that have no original path (dragged from Outlook,
   * a browser, an archive, or the Explorer lookup failed): small images attach inline,
   * other files are copied to a temp folder by the extension (answered with filePathsPicked).
   */
  const attachOsItemsWithoutPath = useCallback((files: File[], folderNames: string[]) => {
    const notices: string[] = [];
    if (folderNames.length > 0) {
      notices.push(`Could not find the original location of ${formatNameList(folderNames)}: drag folders from File Explorer or the VS Code Explorer.`);
    }
    const oversizedFiles = files.filter((file) => file.size > MAX_DROPPED_FILE_BYTES);
    if (oversizedFiles.length > 0) {
      notices.push(`Not attached, larger than 25 MB: ${formatNameList(oversizedFiles.map((file) => file.name))}.`);
    }

    const acceptedFiles = files.filter((file) => file.size <= MAX_DROPPED_FILE_BYTES);
    const inlineImageFiles = providerCapabilities.supportsImages
      ? acceptedFiles.filter((file) => INLINE_IMAGE_TYPES.has(file.type) && file.size <= MAX_INLINE_DROPPED_IMAGE_BYTES)
      : [];
    const filesToCopy = acceptedFiles.filter((file) => !inlineImageFiles.includes(file));

    for (const imageFile of inlineImageFiles) {
      queueImageFile(imageFile, 'drop');
    }

    if (filesToCopy.length > 0) {
      notices.push(`No original location for ${formatNameList(filesToCopy.map((file) => file.name))}: attached as a temporary copy.`);
      void Promise.allSettled(
        filesToCopy.map(async (file) => ({ name: file.name, base64: await readFileAsBase64(file) })),
      ).then((results) => {
        const readableFiles = results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
        const unreadableNames = filesToCopy
          .filter((_, index) => results[index].status === 'rejected')
          .map((file) => file.name);
        if (unreadableNames.length > 0) {
          setDropNotice(`Could not read: ${formatNameList(unreadableNames)}.`);
        }
        if (readableFiles.length > 0) {
          postToExtension({ type: 'saveDroppedFiles', files: readableFiles });
        }
      });
    }

    if (notices.length > 0) {
      setDropNotice(notices.join(' '));
    }
  }, [providerCapabilities.supportsImages, queueImageFile]);

  // OS drops waiting for the extension to find their original paths (keyed by dropId).
  // The File objects are kept so the fallback can still read them.
  const pendingOsDropsRef = useRef(new Map<number, { files: File[]; folderNames: string[]; fallbackTimer: number }>());
  const osDropCounterRef = useRef(0);

  /**
   * Files Shift+dropped onto the panel. VS Code Explorer / tab items carry their
   * paths. OS items (File Explorer, Desktop) only have name/size/date here, so the
   * extension maps them to the originals through the Explorer selection
   * (osDroppedFilesResolved); whatever it cannot map goes to attachOsItemsWithoutPath.
   */
  const handleFileDrop = useCallback((payload: FileDropPayload) => {
    logUiDebug('fileDrop', {
      provider: effectiveProvider,
      vscodePathCount: payload.vscodePaths.length,
      vscodeUriCount: payload.vscodeUris.length,
      osFileCount: payload.osFiles.length,
      osFolderCount: payload.osFolderNames.length,
    });

    if (payload.vscodePaths.length > 0 || payload.vscodeUris.length > 0) {
      postToExtension({ type: 'resolveDroppedFiles', paths: payload.vscodePaths, uris: payload.vscodeUris });
      return;
    }
    if (payload.osFiles.length === 0 && payload.osFolderNames.length === 0) return;

    const dropId = ++osDropCounterRef.current;
    // Safety net: if the extension never answers, attach everything without paths
    const fallbackTimer = window.setTimeout(() => {
      const pendingDrop = pendingOsDropsRef.current.get(dropId);
      if (!pendingDrop) return;
      pendingOsDropsRef.current.delete(dropId);
      logUiDebug('osDropResolveTimeout', { dropId });
      attachOsItemsWithoutPath(pendingDrop.files, pendingDrop.folderNames);
    }, OS_DROP_RESOLVE_TIMEOUT_MS);
    pendingOsDropsRef.current.set(dropId, { files: payload.osFiles, folderNames: payload.osFolderNames, fallbackTimer });

    postToExtension({
      type: 'resolveOsDroppedFiles',
      dropId,
      items: [
        ...payload.osFiles.map((file) => ({ name: file.name, size: file.size, lastModified: file.lastModified, isDirectory: false })),
        ...payload.osFolderNames.map((name) => ({ name, size: -1, lastModified: 0, isDirectory: true })),
      ],
    });
    textareaRef.current?.focus();
  }, [logUiDebug, effectiveProvider, attachOsItemsWithoutPath]);

  /** Let the extension snapshot the File Explorer selection while the user is still dragging */
  const handleOsFileDragEnter = useCallback(() => {
    postToExtension({ type: 'osFileDragStarted' });
  }, []);

  const { isFileDragActive, blockedDragHintVisible, dismissBlockedDragHint } = useFileDrop({
    enabled: isConnected && !inputLockedByHandoff,
    onDrop: handleFileDrop,
    onOsFileDragEnter: handleOsFileDragEnter,
  });

  // Drop all pending fallback timers on unmount
  useEffect(() => {
    const pendingOsDrops = pendingOsDropsRef.current;
    return () => {
      pendingOsDrops.forEach((pendingDrop) => window.clearTimeout(pendingDrop.fallbackTimer));
      pendingOsDrops.clear();
    };
  }, []);

  /** Remove a pending image by index */
  const removePendingImage = useCallback((index: number) => {
    setPendingImages((prev) => prev.filter((_, i) => i !== index));
  }, []);

  /** Open the VS Code file picker via extension host */
  const handleBrowseFiles = useCallback(() => {
    postToExtension({ type: 'pickFiles' });
  }, []);


  /** Clear all messages and restart the session */
  const handleClearSession = useCallback(() => {
    const { reset } = useAppStore.getState();
    reset();
    postToExtension({ type: 'clearSession' });
  }, []);

  /**
   * Compact Session: ask the extension to summarize this session into a
   * continuation prompt, copy it to the clipboard, and open a fresh tab with
   * that prompt pre-filled. Guarded against double-runs; the loading state is
   * cleared by the `compactSessionResult` message (with a safety timeout).
   */
  const compactTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleCompactSession = useCallback(() => {
    if (!isConnected || inputLockedByHandoff || compactingSession) return;
    setCompactSessionNotice(null);
    setCompactingSession(true);
    if (compactTimeoutRef.current) clearTimeout(compactTimeoutRef.current);
    // Safety: the CLI summary can run up to ~90s; give it headroom before giving up.
    compactTimeoutRef.current = setTimeout(() => {
      setCompactingSession(false);
      setCompactSessionNotice({ success: false, text: 'Compact timed out. Please try again.' });
      compactTimeoutRef.current = null;
    }, 120_000);
    postToExtension({ type: 'compactSession' } as any);
  }, [isConnected, inputLockedByHandoff, compactingSession, setCompactingSession, setCompactSessionNotice]);

  // Clear the safety timeout as soon as a result arrives (or on unmount).
  useEffect(() => {
    if (!compactingSession && compactTimeoutRef.current) {
      clearTimeout(compactTimeoutRef.current);
      compactTimeoutRef.current = null;
    }
  }, [compactingSession]);
  useEffect(() => () => {
    if (compactTimeoutRef.current) clearTimeout(compactTimeoutRef.current);
  }, []);

  // Auto-dismiss the compact notice after a few seconds.
  useEffect(() => {
    if (!compactSessionNotice) return;
    const id = setTimeout(() => setCompactSessionNotice(null), 6000);
    return () => clearTimeout(id);
  }, [compactSessionNotice, setCompactSessionNotice]);

  const handleClearGoal = useCallback(() => {
    if (!isConnected) return;
    postToExtension({ type: 'sendMessage', text: '/goal clear' });
    setGoalActive(false, '');
    postToExtension({ type: 'setGoalState', active: false, objective: '' } as any);
  }, [isConnected, setGoalActive]);

  const persistUltrathinkMode = useCallback((mode: 'off' | 'single' | 'locked') => {
    setUltrathinkMode(mode);
    postToExtension({ type: 'setUltrathinkMode', mode } as any);
  }, [setUltrathinkMode]);

  const stripUltrathinkPrefix = useCallback(() => {
    setText((prev) => {
      const lower = prev.toLowerCase();
      if (lower.startsWith('ultrathink ')) {
        const newText = prev.slice('ultrathink '.length);
        undoMgr.push(newText, 0);
        return newText;
      }
      if (lower === 'ultrathink') {
        undoMgr.push('', 0);
        return '';
      }
      return prev;
    });
  }, [undoMgr]);

  const handleUltrathinkLockToggle = useCallback(() => {
    if (ultrathinkAnim) return;
    const nextMode = ultrathinkMode === 'locked' ? 'off' : 'locked';
    if (nextMode === 'off') {
      stripUltrathinkPrefix();
    }
    persistUltrathinkMode(nextMode);
  }, [ultrathinkAnim, ultrathinkMode, stripUltrathinkPrefix, persistUltrathinkMode]);

  /** Cycle ultrathink mode: off -> single -> locked -> off */
  const handleUltrathink = useCallback(() => {
    if (ultrathinkAnim) return; // Guard against double-click during animation
    const nextMode = ultrathinkMode === 'off' ? 'single' : ultrathinkMode === 'single' ? 'locked' : 'off';

    // Play animation when activating (off -> single)
    if (nextMode === 'single') {
      const anims = ['rocket', 'brain', 'wizard', 'turbo'];
      const picked = anims[Math.floor(Math.random() * anims.length)];
      setUltrathinkAnim(picked);
      setTimeout(() => {
        setText((prev) => {
          if (prev.toLowerCase().startsWith('ultrathink')) return prev;
          const newText = 'ultrathink ' + prev;
          undoMgr.push(newText, 'ultrathink '.length);
          return newText;
        });
        setUltrathinkAnim(null);
        requestAnimationFrame(() => {
          const el = textareaRef.current;
          if (el) {
            el.style.height = 'auto';
            el.style.height = el.scrollHeight + 'px';
            el.focus();
            el.selectionStart = el.selectionEnd = el.value.length;
          }
        });
      }, 1200);
    } else if (nextMode === 'off') {
      stripUltrathinkPrefix();
    }
    // No animation for single -> locked (just visual state change)

    persistUltrathinkMode(nextMode);
  }, [ultrathinkAnim, ultrathinkMode, undoMgr, stripUltrathinkPrefix, persistUltrathinkMode]);

  /** Append file paths to the input, one per line (picker, Explorer command, file drops) */
  const appendPathsToInput = useCallback((paths: string[]) => {
    if (paths.length === 0) return;
    const pathText = paths.join('\n');
    setText((prev) => {
      const newText = !prev ? pathText : prev + (prev.endsWith('\n') ? '' : '\n') + pathText;
      undoMgr.push(newText, newText.length);
      return newText;
    });

    // Auto-resize textarea after inserting paths
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.style.height = 'auto';
        el.style.height = Math.min(el.scrollHeight, 200) + 'px';
        el.focus();
      }
    });
  }, [undoMgr]);

  // Consume file paths inserted by picker or Explorer context command
  useEffect(() => {
    if (!pendingFilePaths || pendingFilePaths.length === 0) return;
    appendPathsToInput(pendingFilePaths);
    setPendingFilePaths(null);
  }, [pendingFilePaths, setPendingFilePaths, appendPathsToInput]);

  // Original paths found for OS-dropped items: insert them, send the rest to the fallback
  useEffect(() => {
    const handler = (event: Event) => {
      const { dropId, paths } = (event as CustomEvent<OsDroppedFilesResolvedMessage>).detail;
      const pendingDrop = pendingOsDropsRef.current.get(dropId);
      if (!pendingDrop) return; // already handled by the timeout fallback
      pendingOsDropsRef.current.delete(dropId);
      window.clearTimeout(pendingDrop.fallbackTimer);

      // Items were sent as [...files, ...folders]; paths come back in the same order
      const resolvedPaths: string[] = [];
      const unresolvedFiles: File[] = [];
      const unresolvedFolderNames: string[] = [];
      pendingDrop.files.forEach((file, index) => {
        const originalPath = Array.isArray(paths) ? paths[index] : null;
        if (originalPath) resolvedPaths.push(originalPath);
        else unresolvedFiles.push(file);
      });
      pendingDrop.folderNames.forEach((folderName, index) => {
        const originalPath = Array.isArray(paths) ? paths[pendingDrop.files.length + index] : null;
        if (originalPath) resolvedPaths.push(originalPath);
        else unresolvedFolderNames.push(folderName);
      });

      logUiDebug('osDropResolved', {
        dropId,
        resolvedCount: resolvedPaths.length,
        unresolvedCount: unresolvedFiles.length + unresolvedFolderNames.length,
      });
      appendPathsToInput(resolvedPaths);
      if (unresolvedFiles.length > 0 || unresolvedFolderNames.length > 0) {
        attachOsItemsWithoutPath(unresolvedFiles, unresolvedFolderNames);
      }
    };
    window.addEventListener('claui-os-drop-resolved', handler);
    return () => window.removeEventListener('claui-os-drop-resolved', handler);
  }, [appendPathsToInput, attachOsItemsWithoutPath, logUiDebug]);

  // Listen for prompt selection from history panel
  useEffect(() => {
    const handler = (e: Event) => {
      const prompt = (e as CustomEvent<string>).detail;
      setText(prompt);
      undoMgr.push(prompt, prompt.length);
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (el) {
          el.style.height = 'auto';
          el.style.height = Math.min(el.scrollHeight, 200) + 'px';
          el.focus();
        }
      });
    };
    window.addEventListener('prompt-history-select', handler);
    return () => window.removeEventListener('prompt-history-select', handler);
  }, [undoMgr]);

  // Silent crash resume: restore the user's typed text after a failed deferred send.
  useEffect(() => {
    const handler = (e: Event) => {
      const restored = (e as CustomEvent<string>).detail;
      if (typeof restored !== 'string' || restored.length === 0) return;
      // Only restore if the input is currently empty so we don't clobber a fresh draft.
      setText((current) => {
        if (current.trim().length > 0) return current;
        undoMgr.push(restored, restored.length);
        requestAnimationFrame(() => {
          const el = textareaRef.current;
          if (el) {
            el.style.height = 'auto';
            el.style.height = Math.min(el.scrollHeight, 200) + 'px';
            el.focus();
          }
        });
        return restored;
      });
    };
    window.addEventListener('silent-resume-restore-input', handler);
    return () => window.removeEventListener('silent-resume-restore-input', handler);
  }, [undoMgr]);

  // Listen for fork-set-input events (from App.tsx fork completion logic)
  useEffect(() => {
    const handler = (e: Event) => {
      const prompt = (e as CustomEvent<string>).detail;
      setText(prompt);
      undoMgr.push(prompt, prompt.length);
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (el) {
          el.style.height = 'auto';
          el.style.height = Math.min(el.scrollHeight, 200) + 'px';
          el.focus();
          el.selectionStart = 0;
          el.selectionEnd = el.value.length;
        }
      });
    };
    window.addEventListener('fork-set-input', handler);
    return () => window.removeEventListener('fork-set-input', handler);
  }, [undoMgr]);

  // Listen for custom snippet insertion (from the status bar snippet button).
  // Inserts at the current cursor position, preserving text on either side.
  useEffect(() => {
    const handler = (e: Event) => {
      const snippet = (e as CustomEvent<string>).detail;
      if (typeof snippet !== 'string' || snippet.length === 0) return;
      const el = textareaRef.current;
      setText((prev) => {
        const start = el?.selectionStart ?? prev.length;
        const end = el?.selectionEnd ?? prev.length;
        const next = prev.slice(0, start) + snippet + prev.slice(end);
        const caret = start + snippet.length;
        undoMgr.push(next, caret);
        requestAnimationFrame(() => {
          const target = textareaRef.current;
          if (target) {
            target.style.height = 'auto';
            target.style.height = Math.min(target.scrollHeight, 200) + 'px';
            target.focus();
            target.selectionStart = target.selectionEnd = caret;
          }
        });
        return next;
      });
    };
    window.addEventListener('claui-insert-snippet', handler);
    return () => window.removeEventListener('claui-insert-snippet', handler);
  }, [undoMgr]);

  // Slash command chosen in the full-list browser (rendered at the App root).
  // Run it immediately, like the CLI, unless it needs a value to complete - in
  // which case insert it (via the snippet listener above) so the user can type
  // the argument, then Send.
  useEffect(() => {
    const handler = (e: Event) => {
      const name = (e as CustomEvent<string>).detail;
      if (typeof name !== 'string' || !name) return;
      const cmd = ALL_SLASH_COMMANDS.find((c) => c.name === name);
      if (cmd?.unavailable) return; // greyed, not runnable in the headless environment
      if (cmd && slashCommandNeedsArg(cmd)) {
        window.dispatchEvent(new CustomEvent('claui-insert-snippet', { detail: `/${name} ` }));
        // Once the command is in the box, open the argument stage if it has values.
        if (resolveArgOptions(cmd)?.length) {
          requestAnimationFrame(() => {
            const el = textareaRef.current;
            if (el) slash.handleTextChange(el.value, el.selectionStart);
          });
        }
      } else {
        runSlashCommand(name);
      }
    };
    window.addEventListener('claui-slash-command-selected', handler);
    return () => window.removeEventListener('claui-slash-command-selected', handler);
  }, [runSlashCommand, resolveArgOptions, slash]);

  // Listen for prompt enhancement results
  useEffect(() => {
    const handler = (e: Event) => {
      const enhanced = (e as CustomEvent<string>).detail;

      // Clear safety timeout and elapsed timer since result arrived
      stopEnhanceTimer();
      if (enhanceTimeoutRef.current) {
        clearTimeout(enhanceTimeoutRef.current);
        enhanceTimeoutRef.current = null;
      }

      // If auto-enhance triggered this, check if we also need to translate
      if (autoSendAfterEnhanceRef.current) {
        autoSendAfterEnhanceRef.current = false;
        const store = useAppStore.getState();

        // Chain: enhance -> translate -> send (when both are enabled)
        // Skip translation if the enhanced text is already in English
        if (store.promptTranslateEnabled && !isLikelyEnglish(enhanced)) {
          setText(enhanced);
          store.setIsTranslatingPrompt(true);
          autoSendAfterTranslateRef.current = store.autoTranslateEnabled;
          store.setPendingOriginalText(enhanced);
          if (translateTimeoutRef.current) clearTimeout(translateTimeoutRef.current);
          translateTimeoutRef.current = setTimeout(() => {
            store.setIsTranslatingPrompt(false);
            autoSendAfterTranslateRef.current = false;
            translateTimeoutRef.current = null;
          }, 65_000);
          postToExtension({ type: 'translatePrompt', text: enhanced } as any);
          return;
        }

        setTimeout(() => {
          store.addToPromptHistory(enhanced);
          store.markSessionPromptSent();
          postToExtension({ type: 'sendMessage', text: enhanced });
          setText('');
          undoMgr.reset();
          if (textareaRef.current) {
            textareaRef.current.style.height = 'auto';
          }
        }, 0);
        return;
      }

      // Manual enhance: show comparison panel
      const original = originalTextBeforeEnhanceRef.current;
      setEnhanceComparisonData({ originalText: original, enhancedText: enhanced });
    };
    window.addEventListener('prompt-enhanced', handler);
    return () => window.removeEventListener('prompt-enhanced', handler);
  }, [undoMgr, setEnhanceComparisonData]);

  // Listen for prompt enhancement failures
  useEffect(() => {
    const handler = () => {
      // Clear safety timeout and elapsed timer since result arrived (even if failure)
      stopEnhanceTimer();
      if (enhanceTimeoutRef.current) {
        clearTimeout(enhanceTimeoutRef.current);
        enhanceTimeoutRef.current = null;
      }

      // Auto-send was pending but enhancement failed -- send original text
      if (autoSendAfterEnhanceRef.current) {
        autoSendAfterEnhanceRef.current = false;
        sendMessage();
        return;
      }

      // Manual enhance failed: briefly flash the enhance button red
      const btn = document.querySelector('.enhance-button');
      if (btn) {
        btn.classList.add('enhance-error');
        setTimeout(() => btn.classList.remove('enhance-error'), 2000);
      }
    };
    window.addEventListener('prompt-enhance-failed', handler);
    return () => window.removeEventListener('prompt-enhance-failed', handler);
  }, [sendMessage]);

  // Centralized outside-click for enhancer popover
  useOutsideClick('input-enhancer', enhanceGroupRef, enhancerPopoverOpen, () => setEnhancerPopoverOpen(false));

  // Listen for prompt translation results
  useEffect(() => {
    const handler = (e: Event) => {
      const translated = (e as CustomEvent<string>).detail;

      // Clear safety timeout since result arrived
      if (translateTimeoutRef.current) {
        clearTimeout(translateTimeoutRef.current);
        translateTimeoutRef.current = null;
      }

      // If auto-send, send translated text directly
      if (autoSendAfterTranslateRef.current) {
        autoSendAfterTranslateRef.current = false;
        setTimeout(() => {
          const store = useAppStore.getState();
          store.addToPromptHistory(translated);
          store.markSessionPromptSent();
          postToExtension({ type: 'sendMessage', text: translated });
          setText('');
          undoMgr.reset();
          if (textareaRef.current) {
            textareaRef.current.style.height = 'auto';
          }
        }, 0);
        return;
      }

      // Manual translate: place translated text in the input box for review
      useAppStore.getState().setIsTranslatingPrompt(false);
      setText(translated);
      undoMgr.push(translated, translated.length);
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (el) {
          el.style.height = 'auto';
          el.style.height = Math.min(el.scrollHeight, 200) + 'px';
          el.focus();
        }
      });
    };
    window.addEventListener('prompt-translated', handler);
    return () => window.removeEventListener('prompt-translated', handler);
  }, [undoMgr]);

  // Listen for prompt translation failures
  useEffect(() => {
    const handler = () => {
      // Clear safety timeout since result arrived (even if failure)
      if (translateTimeoutRef.current) {
        clearTimeout(translateTimeoutRef.current);
        translateTimeoutRef.current = null;
      }

      // Auto-send was pending but translation failed -- send original text
      if (autoSendAfterTranslateRef.current) {
        autoSendAfterTranslateRef.current = false;
        sendMessage();
      }
    };
    window.addEventListener('prompt-translate-failed', handler);
    return () => window.removeEventListener('prompt-translate-failed', handler);
  }, [sendMessage]);

  // Centralized outside-click for send settings popover
  useOutsideClick('input-send-settings', sendGroupRef, sendSettingsPopoverOpen, () => setSendSettingsPopoverOpen(false));

  // Auto-dismiss git push result toast after 5 seconds
  useEffect(() => {
    if (gitPushResult) {
      const timer = setTimeout(() => setGitPushResult(null), 5000);
      return () => clearTimeout(timer);
    }
  }, [gitPushResult, setGitPushResult]);

  // Request git push settings on mount
  useEffect(() => {
    postToExtension({ type: 'getGitPushSettings' });
  }, []);

  // Request custom snippet text on mount
  useEffect(() => {
    postToExtension({ type: 'getCustomSnippet' });
  }, []);

  // Focus textarea when component mounts
  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  // Track recent pointer interactions so extension-driven focus can avoid stealing a click.
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!event.isTrusted) return;
      lastPointerDownAtRef.current = Date.now();
    };
    const onClick = (event: MouseEvent) => {
      if (!event.isTrusted) return;
      lastClickAtRef.current = Date.now();
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('click', onClick, true);
    };
  }, []);

  // Refocus textarea when the extension tells us the panel regained focus
  // (browser focus/visibilitychange events don't fire reliably in VS Code webview iframes)
  useEffect(() => {
    const handleFocusInput = () => {
      // Use requestAnimationFrame to ensure the webview iframe has settled focus
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el || el.disabled) return;

        const now = Date.now();
        const lastPointerAt = Math.max(lastPointerDownAtRef.current, lastClickAtRef.current);
        const pointerAgeMs = lastPointerAt > 0 ? now - lastPointerAt : Number.POSITIVE_INFINITY;

        if (pointerAgeMs >= 0 && pointerAgeMs < FOCUS_INPUT_POINTER_GUARD_MS) {
          logUiDebug('focusInputSuppressed', {
            reason: 'recentPointer',
            pointerAgeMs,
            guardMs: FOCUS_INPUT_POINTER_GUARD_MS,
          });
          return;
        }

        const activeEl = document.activeElement as HTMLElement | null;
        if (activeEl && activeEl !== el) {
          const isInteractive =
            activeEl.isContentEditable ||
            activeEl.matches(
              'button, a[href], input, select, textarea, summary, [role="button"], [role="tab"], [role="menuitem"], [contenteditable="true"]',
            );
          if (isInteractive) {
            logUiDebug('focusInputSuppressed', {
              reason: 'interactiveActiveElement',
              activeTag: activeEl.tagName.toLowerCase(),
              activeRole: activeEl.getAttribute('role') || '',
            });
            return;
          }
        }

        el.focus();
        logUiDebug('focusInputApplied', {
          reason: 'extensionSignal',
          pointerAgeMs: Number.isFinite(pointerAgeMs) ? pointerAgeMs : null,
        });
      });
    };

    window.addEventListener('claui-focus-input', handleFocusInput);
    return () => {
      window.removeEventListener('claui-focus-input', handleFocusInput);
    };
  }, [logUiDebug]);

  return (
    <div className="input-area">
      {inputLockedByHandoff && (
        <div className="handoff-lock-banner">
          Switching provider{handoffTargetProvider ? ` -> ${handoffTargetProvider}` : ''}... {handoffStage.replace(/_/g, ' ')}
        </div>
      )}
      {silentResumeActive && (
        <div
          className="silent-resume-hint"
          style={{
            padding: '4px 10px',
            fontSize: '0.85em',
            fontStyle: 'italic',
            color: 'var(--vscode-descriptionForeground)',
            opacity: 0.85,
          }}
        >
          (reconnecting...)
        </div>
      )}
      {hibernationActive && (
        <div
          className="hibernation-hint"
          onClick={() => {
            // Same cached instance as the rest of the webview (single-call API).
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (window as any).acquireVsCodeApi?.()?.postMessage({ type: 'wakeFromHibernation' });
          }}
          style={{
            padding: '5px 10px',
            fontSize: '0.85em',
            color: 'var(--vscode-descriptionForeground)',
            background: 'var(--vscode-editorWidget-background)',
            borderTop: '1px solid var(--vscode-widget-border, transparent)',
            cursor: 'pointer',
            opacity: 0.9,
          }}
          title="The CLI process was stopped to save CPU and RAM. Click to wake, or just type a message."
        >
          This session is sleeping to save CPU and RAM - click to wake (or just type)
        </div>
      )}
      {/* Context usage bar: thin line at the top of the input area, visible when contextWidgetVisible is on */}
      {contextWidgetVisible && (
        <div
          onMouseEnter={() => setCtxHovered(true)}
          onMouseLeave={() => setCtxHovered(false)}
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: '100%',
            height: 12,
            zIndex: 10,
            cursor: 'default',
          }}
        >
          {/* Visible 2px bar track */}
          <div
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              height: 2,
              overflow: 'hidden',
              background: 'rgba(255, 255, 255, 0.08)',
              pointerEvents: 'none',
            }}
          >
            {/* Fill with gradient: spans full track width, clipped by fill div bounds */}
            <div
              style={{
                width: `${ctxPct}%`,
                height: '100%',
                backgroundImage: 'linear-gradient(90deg, #3794ff 0%, #41b5ff 35%, #63c97a 62%, #d29922 82%, #f85149 100%)',
                backgroundSize: ctxPct > 0 ? `${(100 / ctxPct) * 100}% 100%` : '100% 100%',
                backgroundRepeat: 'no-repeat',
                transition: 'width 1s ease',
              }}
            />
          </div>
          {/* Tooltip on hover */}
          {ctxHovered && (
            <div
              style={{
                position: 'absolute',
                top: -24,
                left: '50%',
                transform: 'translateX(-50%)',
                background: 'var(--vscode-editorWidget-background, #252526)',
                border: '1px solid var(--vscode-editorWidget-border, #454545)',
                borderRadius: 4,
                padding: '2px 8px',
                fontSize: 11,
                lineHeight: '16px',
                color: 'var(--vscode-editorWidget-foreground, #cccccc)',
                whiteSpace: 'nowrap' as const,
                pointerEvents: 'none' as const,
                boxShadow: '0 2px 8px rgba(0,0,0,0.36)',
                zIndex: 10001,
              }}
            >
              {`Context: ${ctxPct.toFixed(1)}%`}
            </div>
          )}
        </div>
      )}
      {/* Image thumbnails preview */}
      {pendingImages.length > 0 && (
        <div className="pending-images">
          {pendingImages.map((img, i) => (
            <div key={i} className="pending-image-thumb">
              <img
                src={`data:${img.mediaType};base64,${img.base64}`}
                alt={`Pasted image ${i + 1}`}
                onClick={() => {
                  const store = useAppStore.getState();
                  const idx = i;
                  store.setLightboxOnSave((dataUri: string) => {
                    const match = dataUri.match(/^data:(image\/\w+);base64,(.+)$/);
                    if (match) {
                      setPendingImages((prev) => {
                        const next = [...prev];
                        next[idx] = { base64: match[2], mediaType: match[1] as WebviewImageData['mediaType'] };
                        return next;
                      });
                    }
                  });
                  store.setLightboxImageSrc(`data:${img.mediaType};base64,${img.base64}`);
                }}
              />
              <button
                className="pending-image-remove"
                onClick={() => removePendingImage(i)}
                data-tooltip="Remove image"
              >
                x
              </button>
            </div>
          ))}
        </div>
      )}
      {/* File drag-and-drop: drop target highlight + hints (see useFileDrop) */}
      {isFileDragActive && (
        <div className="file-drop-overlay" aria-hidden="true">
          <span className="file-drop-overlay-text">Drop to attach to the message</span>
        </div>
      )}
      {dropNotice && (
        <div className="git-push-toast info">
          <span>{dropNotice}</span>
          <button className="git-push-toast-dismiss" onClick={() => setDropNotice(null)} data-tooltip="Dismiss">x</button>
        </div>
      )}
      {/* Compact Session result toast (reuses git-push-toast styling) */}
      {compactSessionNotice && (
        <div className={`git-push-toast ${compactSessionNotice.success ? 'success' : 'error'}`}>
          <span>{compactSessionNotice.text}</span>
          <button className="git-push-toast-dismiss" onClick={() => setCompactSessionNotice(null)} data-tooltip="Dismiss">x</button>
        </div>
      )}
      {/* Git push result toast */}
      {gitPushResult && (
        <div className={`git-push-toast ${gitPushResult.success ? 'success' : 'error'}`}>
          <span>{gitPushResult.success ? 'Git push successful' : gitPushResult.output}</span>
          <button className="git-push-toast-dismiss" onClick={() => setGitPushResult(null)} data-tooltip="Dismiss">x</button>
        </div>
      )}

      {/* Git push config panel */}
      {gitPushConfigPanelOpen && (
        <GitPushPanel onClose={() => setGitPushConfigPanelOpen(false)} />
      )}

      {/* Custom snippet config panel */}
      {customSnippetConfigPanelOpen && (
        <CustomSnippetPanel onClose={() => setCustomSnippetConfigPanelOpen(false)} />
      )}

      {/* Prompt enhancement comparison panel */}
      {providerCapabilities.supportsPromptEnhancer && enhanceComparisonData && (
        <div className="enhance-comparison-panel">
          <div className="enhance-comparison-header">
            <span className="enhance-comparison-title">Prompt Comparison</span>
            <button
              className="enhance-comparison-close"
              onClick={handleUseOriginal}
              data-tooltip="Dismiss and keep original"
            >
              x
            </button>
          </div>
          <div className="enhance-comparison-body">
            <div className="enhance-comparison-section">
              <div className="enhance-comparison-label">Original</div>
              <div
                className="enhance-comparison-text"
                dir={detectRtl(enhanceComparisonData.originalText) ? 'rtl' : 'ltr'}
              >
                {enhanceComparisonData.originalText}
              </div>
            </div>
            <div className="enhance-comparison-section">
              <div className="enhance-comparison-label">Enhanced</div>
              <div
                className="enhance-comparison-text enhanced"
                dir={detectRtl(enhanceComparisonData.enhancedText) ? 'rtl' : 'ltr'}
              >
                {enhanceComparisonData.enhancedText}
              </div>
            </div>
          </div>
          <div className="enhance-comparison-actions">
            <button
              className="enhance-comparison-btn original"
              onClick={handleUseOriginal}
            >
              Use Original
            </button>
            <button
              className="enhance-comparison-btn enhanced"
              onClick={handleUseEnhanced}
            >
              Use Enhanced
            </button>
          </div>
        </div>
      )}

      {sessionSkills.length > 0 && (
        <div className="skill-pills-row">
          {sessionSkills.map((skill) => (
            <span key={skill} className="skill-pill" data-tooltip={`Skill: ${skill}`}>
              <span className="skill-pill-dot" />
              {skill}
            </span>
          ))}
        </div>
      )}

      {isUsageLimitMode && (
        <div className="usage-limit-helper">
          <div>
            Usage limit reached. You can send now; your prompt will be queued and sent automatically one minute after your limit resets.
          </div>
          {usageQueuedPrompt.queued && (
            <div className="usage-limit-queued-chip">
              {usageQueuedPrompt.summary || (
                usageQueuedPrompt.scheduledSendAtMs
                  ? `Prompt queued for ${new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date(usageQueuedPrompt.scheduledSendAtMs))}.`
                  : 'Prompt queued.'
              )}
            </div>
          )}
        </div>
      )}

      {scheduledMessage.scheduled && (
        <div className="scheduled-message-banner">
          <div className="scheduled-message-chip">
            {scheduledMessage.summary || (
              scheduledMessage.scheduledAtMs
                ? `Message scheduled for ${new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date(scheduledMessage.scheduledAtMs))}.`
                : 'Message scheduled.'
            )}
            <button
              className="scheduled-message-cancel-btn"
              onClick={() => postToExtension({ type: 'cancelScheduledMessage' } as any)}
              data-tooltip="Cancel scheduled message"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {goalActive && (
        <div className="goal-active-banner">
          <span className="goal-active-label">Goal:</span>
          <span className="goal-active-text" data-tooltip={goalObjective}>
            {goalObjective.length > 80 ? goalObjective.slice(0, 77) + '...' : goalObjective}
          </span>
          <button
            className="goal-clear-btn"
            onClick={handleClearGoal}
            disabled={!isConnected}
            data-tooltip="Clear goal (/goal clear)"
          >
            x
          </button>
        </div>
      )}

      {/*
        Shift tip bar. Turns into an enlarged alert when a drag arrived without Shift
        (shown even if the tip was closed). It sits above the input on purpose: during a
        drag VS Code paints its own centered "Hold Shift to drop into editor" label over
        the whole panel, and a centered reminder would collide with it.
      */}
      {blockedDragHintVisible ? (
        <div className="shift-drag-hint shift-drag-hint-alert" role="alert">
          <kbd className="shift-drag-key">Shift</kbd>
          <span className="shift-drag-hint-text">
            Hold Shift while dragging to attach files to the chat
            <span className="shift-drag-hint-note">Without Shift, VS Code opens the file in an editor instead.</span>
          </span>
          <button className="shift-drag-hint-dismiss" onClick={dismissBlockedDragHint} data-tooltip="Close">x</button>
        </div>
      ) : !shiftDragHintDismissed && (
        <div className="shift-drag-hint">
          <kbd className="shift-drag-key">Shift</kbd>
          <span className="shift-drag-hint-text">
            + drag files into the chat to attach them
            <span className="shift-drag-hint-note"> (without Shift, VS Code opens the file)</span>
          </span>
          <button className="shift-drag-hint-dismiss" onClick={dismissShiftDragHint} data-tooltip="Hide this tip">x</button>
        </div>
      )}

      <div className="input-wrapper">
        {fileMention.isOpen && (
          <FileMentionPopup
            results={fileMention.results}
            selectedIndex={fileMention.selectedIndex}
            onSelect={(path) => {
              const inserted = fileMention.selectPath(path);
              if (inserted) {
                applyMentionInsert(inserted);
                textareaRef.current?.focus();
              }
            }}
            isLoading={fileMention.isLoading}
          />
        )}
        {slash.isOpen && (
          <SlashCommandPopup
            mode={slash.mode}
            results={slash.results}
            argResults={slash.argResults}
            argCommand={slash.argCommand}
            selectedIndex={slash.selectedIndex}
            onSelect={(cmd) => {
              if (cmd.unavailable) return; // greyed, not runnable in the headless environment
              const inserted = slash.selectCommand(cmd);
              if (!inserted) return;
              // Run on pick (like the CLI) when the command is the whole input
              // and needs no value; otherwise insert it so the user can add its
              // argument, preserving any other text already in the box.
              const isWholeInput = inserted.text.trim() === `/${cmd.name}`;
              if (!slashCommandNeedsArg(cmd) && isWholeInput) {
                runSlashCommand(cmd.name);
              } else {
                applyMentionInsert(inserted);
                textareaRef.current?.focus();
                // If the command takes selectable values, open the argument stage.
                if (resolveArgOptions(cmd)?.length) {
                  slash.handleTextChange(inserted.text, inserted.cursor);
                }
              }
            }}
            onSelectArg={(opt) => {
              const picked = slash.selectArg(opt);
              if (!picked) return;
              const wholeInput = picked.text.trim() === `/${picked.name} ${picked.value}`;
              if (wholeInput) {
                runSlashCommand(picked.name, picked.value);
              } else {
                applyMentionInsert({ text: picked.text, cursor: picked.cursor });
                textareaRef.current?.focus();
              }
            }}
          />
        )}
        <div className="clear-stack">
          <button
            className="search-chat-button"
            onClick={() => {
              const store = useAppStore.getState();
              store.setChatSearchOpen(!store.chatSearchOpen);
            }}
            data-tooltip="Search chat (Ctrl+Shift+F)"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
          </button>
          <button
            className={`compact-session-button${compactingSession ? ' compacting' : ''}`}
            onClick={handleCompactSession}
            disabled={!isConnected || inputLockedByHandoff || compactingSession}
            data-tooltip={
              compactingSession
                ? 'Compacting session… summarizing into a new-session prompt'
                : 'Compact session: summarize into a prompt, copy it, and open a fresh tab with it pre-filled (saves tokens)'
            }
            aria-busy={compactingSession}
          >
            {compactingSession ? (
              <svg className="compact-spin" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 12a9 9 0 1 1-6.219-8.56" />
              </svg>
            ) : (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="4 14 10 14 10 20" />
                <polyline points="20 10 14 10 14 4" />
                <line x1="14" y1="10" x2="21" y2="3" />
                <line x1="3" y1="21" x2="10" y2="14" />
              </svg>
            )}
          </button>
          <button
            className="clear-session-button"
            onClick={handleClearSession}
            disabled={!isConnected || inputLockedByHandoff}
            data-tooltip="Clear session and start fresh"
          >
            Clear
          </button>
        </div>
        <div className="browse-stack">
          <div className="ultrathink-wrapper">
            <button
              className={`ut-lock-toggle${ultrathinkMode === 'locked' ? ' active' : ''}`}
              onClick={handleUltrathinkLockToggle}
              disabled={!isConnected || !!ultrathinkAnim || inputLockedByHandoff}
              data-tooltip={ultrathinkMode === 'locked' ? 'Ultrathink lock is ON (click to turn off)' : 'Lock ultrathink on every prompt'}
              aria-pressed={ultrathinkMode === 'locked'}
            >
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                {ultrathinkMode === 'locked' ? (
                  <><rect x="3" y="11" width="18" height="11" rx="2" ry="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></>
                ) : (
                  <><rect x="3" y="11" width="18" height="11" rx="2" ry="2" /><path d="M7 11V7a5 5 0 0 1 9.9-1" /></>
                )}
              </svg>
            </button>
            <button
              className={`ultrathink-button${ultrathinkAnim ? ' animating' : ''}${ultrathinkMode === 'single' ? ' mode-single' : ''}${ultrathinkMode === 'locked' ? ' mode-locked' : ''}`}
              onClick={handleUltrathink}
              disabled={!isConnected || !!ultrathinkAnim || inputLockedByHandoff}
              data-tooltip={
                ultrathinkMode === 'locked' ? "Ultrathink ALWAYS ON (brain cycles off, lock button above is active)"
                : ultrathinkMode === 'single' ? "Ultrathink ON for this prompt (click again to lock)"
                : "Ultrathink - boost reasoning power"
              }
            >
              <span className="ut-default-icon">&#x26A1;</span>
              {ultrathinkAnim && (
                <div className={`ultrathink-anim ultrathink-anim-${ultrathinkAnim}`}>
                  {ultrathinkAnim === 'rocket' && <span className="ut-emoji">&#x1F680;</span>}
                  {ultrathinkAnim === 'brain' && <span className="ut-emoji">&#x1F9E0;</span>}
                  {ultrathinkAnim === 'wizard' && <span className="ut-emoji">&#x1FA84;</span>}
                  {ultrathinkAnim === 'turbo' && <span className="ut-emoji">&#x26A1;</span>}
                </div>
              )}
            </button>
          </div>
          <button
            className="browse-button"
            onClick={handleBrowseFiles}
            disabled={!isConnected || inputLockedByHandoff}
            data-tooltip="Browse files to paste their paths (or hold Shift and drag files into the chat)"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
            </svg>
          </button>
          <button
            className={`browse-button slash-commands-button${slashBrowserOpen ? ' active' : ''}`}
            onClick={() => setSlashBrowserOpen(!slashBrowserOpen)}
            data-tooltip="Slash commands (or type / in the input)"
            aria-pressed={slashBrowserOpen}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="16" y1="4" x2="8" y2="20" />
            </svg>
          </button>
        </div>
        <div className={`textarea-container${isEnhancing ? ' enhancing' : ''}${isTranslatingPrompt ? ' translating' : ''}`}>
          <textarea
            ref={textareaRef}
            className="input-textarea"
            dir={direction}
            value={text}
            onChange={handleInput}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            onContextMenu={handleContextMenu}
            placeholder={
              inputLockedByHandoff
                ? `Switching provider${handoffTargetProvider ? ` -> ${handoffTargetProvider}` : ''}...`
                : pendingApproval
                ? (pendingApproval.toolName === 'AskUserQuestion'
                  ? 'Type your answer... (Ctrl+Enter to send)'
                  : 'Type feedback or approve/reject above... (Ctrl+Enter to send)')
                : isUsageLimitMode
                  ? 'Usage limit reached - queue your prompt now (Ctrl+Enter)'
                : isBusy
                  ? (isCodexBusy
                      ? (codexSteerArmed ? 'Press Ctrl+Enter again to confirm steer...' : 'Type to steer Codex... (Ctrl+Enter to confirm)')
                      : 'Type to interrupt... (Ctrl+Enter to send)')
                  : 'Type a message... (Ctrl+Enter to send, Shift+drag files to attach)'
            }
            disabled={!isConnected || inputLockedByHandoff}
            rows={1}
          />
          {isEnhancing && (
            <div className="enhance-overlay">
              <span className="enhance-overlay-text">
                {enhancePromptLenRef.current > 1000
                  ? `Enhancing long prompt... ${enhanceElapsed}s`
                  : enhanceElapsed > 5
                    ? `Enhancing... ${enhanceElapsed}s`
                    : 'Enhancing...'}
              </span>
            </div>
          )}
          {isTranslatingPrompt && (
            <div className="enhance-overlay">
              <span className="enhance-overlay-text">Translating...</span>
            </div>
          )}
        </div>
        <div className="input-buttons">
          {/* Column: session connection card ("!") above the prompt enhancer */}
          <div className="enhance-column">
          <SessionConnectionInfoButton />
          {providerCapabilities.supportsPromptEnhancer && (
            <div className="enhance-button-group" ref={enhanceGroupRef}>
              <button
                className={`enhance-button${isEnhancing ? ' enhancing' : ''}${autoEnhanceEnabled ? ' auto-active' : ''}`}
                onClick={handleEnhancePrompt}
                disabled={!text.trim() || isEnhancing || !isConnected || inputLockedByHandoff}
                data-tooltip={autoEnhanceEnabled ? 'Auto-enhance is ON (Ctrl+Shift+E)' : 'Enhance prompt (Ctrl+Shift+E)'}
              >
                {isEnhancing ? '\u21BB' : '\u2728'}
              </button>
              <button
                className="enhance-gear-button"
                onClick={handleToggleEnhancerPopover}
                data-tooltip="Enhancer settings"
              >
                {'\u2699'}
              </button>
              {enhancerPopoverOpen && (
                <div className="enhance-popover">
                  <div className="enhance-popover-row">
                    <span className="enhance-popover-label">Auto-enhance</span>
                    <button
                      className={`enhance-toggle-btn ${autoEnhanceEnabled ? 'on' : 'off'}`}
                      onClick={handleAutoEnhanceToggle}
                      data-tooltip={autoEnhanceEnabled ? 'Disable auto-enhance' : 'Enable auto-enhance'}
                    >
                      <span className="enhance-toggle-knob" />
                    </button>
                  </div>
                  <div className="enhance-popover-row">
                    <span className="enhance-popover-label">Model</span>
                    <select
                      className="enhance-model-select"
                      value={enhancerModel}
                      onChange={(e) => handleEnhancerModelChange(e.target.value)}
                    >
                      <option value="claude-haiku-4-5-20251001">Haiku 4.5</option>
                      <option value="claude-haiku-5-5">Haiku 5.5</option>
                      <option value="claude-sonnet-5-6">Sonnet 5.6</option>
                      <option value="claude-sonnet-5-5">Sonnet 5.5</option>
                      <option value="claude-sonnet-5">Sonnet 5</option>
                      <option value="claude-sonnet-4-6">Sonnet 4.6</option>
                      <option value="claude-sonnet-4-5-20250929">Sonnet 4.5</option>
                      <option value="claude-opus-4-6">Opus 4.6</option>
                    </select>
                  </div>
                </div>
              )}
            </div>
          )}
          </div>
          {isBusy && (
            <button
              className="cancel-button"
              onClick={cancelRequest}
              data-tooltip={isCodexBusy ? 'Stop current Codex turn (Esc)' : 'Cancel current response (Esc)'}
            >
              {isCodexBusy ? 'Stop' : 'Cancel'}
            </button>
          )}
          <div className="send-column">
          <div className="prompt-nav-buttons">
            <button
              className="prompt-nav-btn prompt-nav-btn-edge"
              onClick={jumpToConversationStart}
              disabled={messages.length === 0}
              data-tooltip="Jump to start of conversation"
            >
              <span>{'\u25B2'}</span>
              <span>{'\u25B2'}</span>
            </button>
            <button
              className="prompt-nav-btn"
              onClick={navigatePromptUp}
              disabled={userMessages.length === 0}
              data-tooltip="Previous user prompt"
            >
              {'\u25B2'}
            </button>
            <button
              className="prompt-nav-btn"
              onClick={navigatePromptDown}
              disabled={userMessages.length === 0}
              data-tooltip="Next user prompt"
            >
              {'\u25BC'}
            </button>
            <button
              className="prompt-nav-btn prompt-nav-btn-edge"
              onClick={jumpToConversationEnd}
              disabled={messages.length === 0}
              data-tooltip="Jump to end of conversation"
            >
              <span>{'\u25BC'}</span>
              <span>{'\u25BC'}</span>
            </button>
          </div>
          <div className="send-button-group" ref={sendGroupRef}>
            <button
              className="send-button"
              onClick={sendMessage}
              disabled={(!text.trim() && pendingImages.length === 0) || !isConnected || isEnhancing || isTranslatingPrompt || !!enhanceComparisonData || inputLockedByHandoff}
              data-tooltip={
                scheduleMessageEnabled
                  ? 'Schedule message for later sending (Ctrl+Enter)'
                  : isCodexBusy
                    ? (codexSteerArmed
                        ? 'Confirm Steer: stop current turn and send this prompt (Ctrl+Enter)'
                        : 'Steer Codex: click once to arm, click again to confirm (Ctrl+Enter)')
                    : isUsageLimitMode
                      ? 'Queue prompt for auto-send one minute after usage reset (Ctrl+Enter)'
                    : (promptTranslateEnabled && !autoTranslateEnabled ? 'Translate to English (Ctrl+Enter)' : 'Send message (Ctrl+Enter)')
              }
            >
              {scheduleMessageEnabled
                ? 'Schedule'
                : isCodexBusy
                  ? (codexSteerArmed ? 'Confirm Steer' : 'Steer')
                  : isUsageLimitMode
                    ? 'Send When Available'
                  : (promptTranslateEnabled && !autoTranslateEnabled ? 'Translate' : 'Send')}
            </button>
            <button
              className="send-gear-button"
              onClick={handleToggleSendSettings}
              disabled={inputLockedByHandoff}
              data-tooltip="Send settings"
            >
              {'\u2699'}
            </button>
            {sendSettingsPopoverOpen && (
              <div className="send-settings-popover">
                <div className="enhance-popover-row">
                  <span className="enhance-popover-label">Translate to English</span>
                  <button
                    className={`enhance-toggle-btn ${promptTranslateEnabled ? 'on' : 'off'}`}
                    onClick={handleTranslateToggle}
                    data-tooltip={promptTranslateEnabled ? 'Disable translation' : 'Enable translation'}
                  >
                    <span className="enhance-toggle-knob" />
                  </button>
                </div>
                <div className="enhance-popover-row">
                  <span className="enhance-popover-label">Auto-send translated</span>
                  <button
                    className={`enhance-toggle-btn ${autoTranslateEnabled ? 'on' : 'off'}`}
                    onClick={handleAutoTranslateToggle}
                    disabled={!promptTranslateEnabled}
                    data-tooltip={!promptTranslateEnabled ? 'Enable translation first' : autoTranslateEnabled ? 'Disable auto-send' : 'Enable auto-send'}
                  >
                    <span className="enhance-toggle-knob" />
                  </button>
                </div>
                <div className="enhance-popover-row">
                  <span className="enhance-popover-label">Schedule message</span>
                  <button
                    className={`enhance-toggle-btn ${scheduleMessageEnabled ? 'on' : 'off'}`}
                    onClick={handleScheduleToggle}
                    data-tooltip={scheduleMessageEnabled ? 'Disable scheduling' : 'Enable scheduling'}
                  >
                    <span className="enhance-toggle-knob" />
                  </button>
                </div>
                {scheduleMessageEnabled && (
                  <div className="schedule-datetime-row">
                    <input
                      type="date"
                      className="schedule-date-input"
                      value={scheduleMessageAtMs ? new Date(scheduleMessageAtMs).toISOString().slice(0, 10) : ''}
                      onChange={handleScheduleDateChange}
                      min={new Date().toISOString().slice(0, 10)}
                    />
                    <input
                      type="time"
                      className="schedule-time-input"
                      value={scheduleMessageAtMs ? `${String(new Date(scheduleMessageAtMs).getHours()).padStart(2, '0')}:${String(new Date(scheduleMessageAtMs).getMinutes()).padStart(2, '0')}` : ''}
                      onChange={handleScheduleTimeChange}
                    />
                  </div>
                )}
              </div>
            )}
          </div>
          </div>
        </div>
      </div>
    </div>
  );
};
