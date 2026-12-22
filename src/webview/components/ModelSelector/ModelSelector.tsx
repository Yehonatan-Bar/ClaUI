import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useAppStore } from '../../state/store';
import { postToExtension } from '../../hooks/useClaudeStream';
import { useOutsideClick } from '../../hooks/useOutsideClick';
import {
  CLAUDE_MODEL_OPTIONS,
  MAIN_CLAUDE_MODEL_OPTIONS,
  MORE_CLAUDE_MODEL_OPTIONS,
  getClaudeModelLabel,
  type ClaudeModelOption,
} from '../../utils/claudeModelDisplay';

/** Gap (px) between the trigger and the menu, and between the menu and the window edge. */
const MENU_EDGE_GAP_PX = 4;
/** The menu never gets shorter than this, even in a very small window (it scrolls instead). */
const MENU_MIN_HEIGHT_PX = 120;

/** Selector for every focusable row in the open menu (model rows and the "More models" toggle). */
const MENU_ITEM_SELECTOR = '[data-model-menu-item]';

interface MenuPlacement {
  top: number;
  left: number;
  maxHeight: number;
  minWidth: number;
}

/**
 * Model selector for choosing which Claude model to use.
 * Changing the model live-switches the current session (stop + resume with new model).
 *
 * The menu shows the current models directly (Default, Fable 5.2, Opus 5.6/5.5,
 * Sonnet 5.6/5.5, Haiku 5.5). Older and limited-availability models sit in a
 * collapsible "More models" section inside the same menu. A native <select>
 * cannot nest a collapsible group, so this is a custom listbox.
 */
export const ModelSelector: React.FC = () => {
  const {
    selectedModel,
    model,
    isConnected,
    lastResolvedDefaultModel,
    bridgeModelOptions,
    setSelectedModel,
  } = useAppStore();

  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isMoreExpanded, setIsMoreExpanded] = useState(false);
  const [menuPlacement, setMenuPlacement] = useState<MenuPlacement | null>(null);

  const pickerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  // Top edge chosen when the menu opened; kept while it stays open so expanding
  // "More models" grows the list downward instead of moving the row under the cursor.
  const anchoredMenuTopRef = useRef<number | null>(null);
  // Set on open; the first placed render then moves keyboard focus to the selected row.
  const focusSelectedOnPlacementRef = useRef(false);

  // "Default" (empty value) means no --model flag is passed and the Claude CLI
  // picks the model itself. Only when Default is the active selection does the
  // CLI-reported `model` reflect that default resolution (with a specific model
  // selected it would just echo the explicit choice).
  const isDefaultSelected = !selectedModel;

  // Resolve display label for active model (from CLI, shown as hint)
  const activeModelLabel = model && model !== 'connected' && model !== 'unknown'
    ? getClaudeModelLabel(model)
    : null;

  // Live: this Default session's own resolved model, as reported by the CLI. The
  // CLI only emits its system/init (with the model) after the FIRST message is
  // sent, so this stays null on a freshly opened session until the first turn.
  const liveDefaultLabel = isDefaultSelected && isConnected ? activeModelLabel : null;

  // Remembered: the model the CLI resolved Default to last time, pushed from the
  // extension's globalState. Used as a fallback so the user can see "the model
  // that will run" on hover BEFORE this session's first turn reports it.
  const rememberedDefaultLabel = isDefaultSelected && !liveDefaultLabel && lastResolvedDefaultModel
    ? getClaudeModelLabel(lastResolvedDefaultModel)
    : null;

  // Prefer the live value (this session) over the remembered one (last session).
  const resolvedDefaultLabel = liveDefaultLabel ?? rememberedDefaultLabel;

  // Rows shown directly in the menu: the main Claude models, plus a synthetic
  // "Custom (...)" row when the selection is an id the picker does not know
  // (e.g. typed into settings.json), so the current choice is always visible.
  const mainOptions = useMemo<ClaudeModelOption[]>(() => {
    const isKnownSelection =
      !selectedModel ||
      CLAUDE_MODEL_OPTIONS.some((opt) => opt.value === selectedModel) ||
      bridgeModelOptions.some((opt) => opt.value === selectedModel);
    const withCustomRow = isKnownSelection
      ? MAIN_CLAUDE_MODEL_OPTIONS
      : [
          ...MAIN_CLAUDE_MODEL_OPTIONS,
          { label: `Custom (${getClaudeModelLabel(selectedModel)})`, value: selectedModel },
        ];

    // Surface the resolved model inline on the Default row so it is visible
    // in the open menu, e.g. "Default (Opus 5.6)".
    if (!resolvedDefaultLabel) {
      return withCustomRow;
    }
    return withCustomRow.map((opt) =>
      opt.value === '' ? { ...opt, label: `Default (${resolvedDefaultLabel})` } : opt,
    );
  }, [selectedModel, resolvedDefaultLabel, bridgeModelOptions]);

  const isSelectionUnderMore = MORE_CLAUDE_MODEL_OPTIONS.some((opt) => opt.value === selectedModel);

  // Text on the closed trigger: the selected row's label wherever it lives.
  const selectedLabel = useMemo(() => {
    const everyRow = [...mainOptions, ...MORE_CLAUDE_MODEL_OPTIONS, ...bridgeModelOptions];
    const selectedRow = everyRow.find((opt) => opt.value === selectedModel);
    if (selectedRow) {
      return selectedRow.label;
    }
    return getClaudeModelLabel(selectedModel) || 'Default';
  }, [mainOptions, bridgeModelOptions, selectedModel]);

  const closeMenu = useCallback((restoreFocusToTrigger = false) => {
    setIsMenuOpen(false);
    if (restoreFocusToTrigger) {
      triggerRef.current?.focus();
    }
  }, []);

  const openMenu = useCallback(() => {
    // Start expanded when the current model lives under "More models", so its
    // checked row is visible without an extra click.
    setIsMoreExpanded(isSelectionUnderMore);
    anchoredMenuTopRef.current = null;
    focusSelectedOnPlacementRef.current = true;
    setMenuPlacement(null);
    setIsMenuOpen(true);
  }, [isSelectionUnderMore]);

  // Clicks elsewhere (including the other AI-chip controls) close only this menu;
  // the AI chip registers its own outside-click entry and stays open.
  const handleOutsideClose = useCallback(() => closeMenu(false), [closeMenu]);
  useOutsideClick('model-selector-menu', pickerRef, isMenuOpen, handleOutsideClose);

  // Position the menu with `position: fixed` so the AI-chip popup's bounds never
  // clip it. Runs again when the content height changes (More models toggled,
  // bridge options arrive) and on window resize.
  useLayoutEffect(() => {
    if (!isMenuOpen) {
      return undefined;
    }
    const placeMenu = () => {
      const triggerElement = triggerRef.current;
      const menuElement = menuRef.current;
      if (!triggerElement || !menuElement) {
        return;
      }
      const triggerRect = triggerElement.getBoundingClientRect();
      const windowHeight = window.innerHeight;
      // scrollHeight is the full content height even while max-height clips it.
      const contentHeight = menuElement.scrollHeight;

      let menuTop = anchoredMenuTopRef.current;
      if (menuTop === null) {
        // First placement: open below when the list fits there or below has
        // more room; otherwise open above, ending just over the trigger.
        const spaceBelow = windowHeight - triggerRect.bottom - MENU_EDGE_GAP_PX * 2;
        const spaceAbove = triggerRect.top - MENU_EDGE_GAP_PX * 2;
        menuTop = contentHeight <= spaceBelow || spaceBelow >= spaceAbove
          ? triggerRect.bottom + MENU_EDGE_GAP_PX
          : triggerRect.top - MENU_EDGE_GAP_PX - Math.min(contentHeight, spaceAbove);
      }
      // Keep the anchored top, but lift the menu just enough to keep its bottom
      // inside the window; when even the whole window is too short, it scrolls.
      const overflowBelow = menuTop + contentHeight - (windowHeight - MENU_EDGE_GAP_PX);
      if (overflowBelow > 0) {
        menuTop = Math.max(MENU_EDGE_GAP_PX, menuTop - overflowBelow);
      }
      anchoredMenuTopRef.current = menuTop;

      const maxHeight = Math.max(MENU_MIN_HEIGHT_PX, windowHeight - MENU_EDGE_GAP_PX - menuTop);
      const menuWidth = Math.max(menuElement.offsetWidth, triggerRect.width);
      const menuLeft = Math.max(
        MENU_EDGE_GAP_PX,
        Math.min(triggerRect.left, window.innerWidth - menuWidth - MENU_EDGE_GAP_PX),
      );
      setMenuPlacement({ top: menuTop, left: menuLeft, maxHeight, minWidth: triggerRect.width });
    };
    placeMenu();
    window.addEventListener('resize', placeMenu);
    return () => window.removeEventListener('resize', placeMenu);
  }, [isMenuOpen, isMoreExpanded, mainOptions.length, bridgeModelOptions.length]);

  // Once the menu is placed (visible), move focus to the selected row so the
  // arrow keys continue from the current model, like a native select.
  useEffect(() => {
    if (!isMenuOpen || !menuPlacement || !focusSelectedOnPlacementRef.current) {
      return;
    }
    focusSelectedOnPlacementRef.current = false;
    const menuElement = menuRef.current;
    const selectedRow =
      menuElement?.querySelector<HTMLButtonElement>(`${MENU_ITEM_SELECTOR}[aria-selected="true"]`) ??
      menuElement?.querySelector<HTMLButtonElement>(MENU_ITEM_SELECTOR);
    selectedRow?.focus({ preventScroll: true });
    selectedRow?.scrollIntoView({ block: 'nearest' });
  }, [isMenuOpen, menuPlacement]);

  const handleSelectModel = useCallback((newModel: string) => {
    closeMenu(true);
    if (newModel === selectedModel) {
      return;
    }
    setSelectedModel(newModel);
    postToExtension({ type: 'setModel', model: newModel });
  }, [closeMenu, selectedModel, setSelectedModel]);

  const handleTriggerKeyDown = useCallback((event: React.KeyboardEvent<HTMLButtonElement>) => {
    // Enter and Space already click the button; the arrow keys open it like a select.
    if (!isMenuOpen && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      openMenu();
    }
  }, [isMenuOpen, openMenu]);

  // Arrow keys move between rows (wrapping), Home/End jump, Escape closes and
  // returns focus to the trigger, Tab closes and lets focus move on.
  const handleMenuKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    const menuRows = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>(MENU_ITEM_SELECTOR) ?? [],
    );
    if (menuRows.length === 0) {
      return;
    }
    const focusedIndex = menuRows.indexOf(document.activeElement as HTMLButtonElement);
    let nextIndex: number | null = null;
    switch (event.key) {
      case 'ArrowDown':
        nextIndex = focusedIndex < 0 ? 0 : (focusedIndex + 1) % menuRows.length;
        break;
      case 'ArrowUp':
        nextIndex = focusedIndex <= 0 ? menuRows.length - 1 : focusedIndex - 1;
        break;
      case 'Home':
        nextIndex = 0;
        break;
      case 'End':
        nextIndex = menuRows.length - 1;
        break;
      case 'Escape':
        event.preventDefault();
        // Keep the Escape from also closing the surrounding AI-chip popup.
        event.stopPropagation();
        closeMenu(true);
        return;
      case 'Tab':
        closeMenu(false);
        return;
      default:
        return;
    }
    event.preventDefault();
    menuRows[nextIndex]?.focus();
  }, [closeMenu]);

  // Tooltip: for Default, explain that the CLI chooses and reveal the resolved
  // model once known; for an explicit model, keep the active-model hint.
  const triggerTooltip = isDefaultSelected
    ? (liveDefaultLabel
        ? `Default: Claude CLI is running ${liveDefaultLabel}`
        : rememberedDefaultLabel
          ? `Default: Claude CLI will run ${rememberedDefaultLabel} (confirmed once the session starts)`
          : 'Default: Claude CLI picks the model (resolved once the session starts)')
    : (isConnected && activeModelLabel
        ? `Active: ${activeModelLabel}`
        : 'Select model');

  const renderModelRow = (option: ClaudeModelOption, extraClassName = '') => {
    const isSelected = option.value === selectedModel;
    return (
      <button
        key={option.value || 'default'}
        type="button"
        role="option"
        aria-selected={isSelected}
        data-model-menu-item=""
        className={`model-picker-option${isSelected ? ' selected' : ''}${extraClassName ? ` ${extraClassName}` : ''}`}
        onClick={() => handleSelectModel(option.value)}
      >
        <span className="model-picker-check" aria-hidden="true">{isSelected ? '\u2713' : ''}</span>
        <span className="model-picker-option-label">{option.label}</span>
      </button>
    );
  };

  const hasBridgeOptions = bridgeModelOptions.length > 0;
  const menuStyle: React.CSSProperties = menuPlacement
    ? {
        top: menuPlacement.top,
        left: menuPlacement.left,
        maxHeight: menuPlacement.maxHeight,
        minWidth: menuPlacement.minWidth,
      }
    // Measured off-screen on the first render, before the real position is known.
    : { top: 0, left: 0, visibility: 'hidden' };

  return (
    <div className="model-selector" ref={pickerRef}>
      <span className="model-selector-label">Model</span>
      <button
        ref={triggerRef}
        type="button"
        className={`model-selector-select model-picker-trigger${isMenuOpen ? ' open' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={isMenuOpen}
        onClick={() => (isMenuOpen ? closeMenu(false) : openMenu())}
        onKeyDown={handleTriggerKeyDown}
        data-tooltip={isMenuOpen ? undefined : triggerTooltip}
      >
        <span className="model-picker-trigger-label">{selectedLabel}</span>
        <span className="model-picker-caret" aria-hidden="true">{'\u25BE'}</span>
      </button>
      {isMenuOpen && (
        <div
          ref={menuRef}
          className="model-picker-menu"
          role="listbox"
          aria-label="Claude model"
          style={menuStyle}
          onKeyDown={handleMenuKeyDown}
        >
          {hasBridgeOptions && <div className="model-picker-group-label">Claude</div>}
          {mainOptions.map((option) => renderModelRow(option))}
          <button
            type="button"
            data-model-menu-item=""
            className={`model-picker-more-toggle${isMoreExpanded ? ' expanded' : ''}`}
            aria-expanded={isMoreExpanded}
            onClick={() => setIsMoreExpanded((wasExpanded) => !wasExpanded)}
            data-tooltip="Older and limited-availability Claude models"
          >
            <span className="model-picker-more-chevron" aria-hidden="true">
              {isMoreExpanded ? '\u25BE' : '\u25B8'}
            </span>
            <span className="model-picker-option-label">
              {`More models (${MORE_CLAUDE_MODEL_OPTIONS.length})`}
            </span>
          </button>
          {isMoreExpanded && MORE_CLAUDE_MODEL_OPTIONS.map((option) => renderModelRow(option, 'more'))}
          {hasBridgeOptions && (
            <>
              <div className="model-picker-group-label">Bridge Providers</div>
              {bridgeModelOptions.map((option) => renderModelRow(option))}
            </>
          )}
        </div>
      )}
      {isConnected && activeModelLabel && (
        <span className="model-selector-active" data-tooltip="Currently active model">
          {activeModelLabel}
        </span>
      )}
    </div>
  );
};
