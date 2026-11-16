/**
 * Per-tab Claude model resolution for CLI spawns.
 *
 * Model selection in ClaUi is per-tab: each tab's picker shows that tab's own
 * `selectedModel`. The global `claudeMirror.model` setting is only the default
 * for NEW tabs and changes whenever the user picks a model in ANY tab or window.
 * A spawn that passes no model makes ClaudeProcessManager fall back to that
 * global setting, so a tab could run a model other than the one its picker
 * shows (e.g. a tab set to Sonnet woke from hibernation on Fable because Fable
 * was picked in another window meanwhile). These helpers keep the invariant
 * "the model the picker shows is the model that runs".
 *
 * Pure (no vscode import) so it can be unit-tested.
 */

export interface TabSpawnModelInput {
  /** Model the caller passed explicitly ('' or undefined = none). Always wins. */
  explicitModel?: string;
  /** This tab's picker selection ('' = CLI Default). */
  selectedModel: string;
  /** Model the CLI reported for this tab's running/last session ('' = unknown). */
  currentModel: string;
  /** True when the spawn resumes an existing session. */
  isResume: boolean;
}

/**
 * Model to spawn with, or undefined to let ClaudeProcessManager apply the
 * configured default.
 *
 * - An explicit model always wins.
 * - Otherwise the tab's picker selection.
 * - On resume only, a Default ('') tab falls back to the model the session was
 *   already running (`currentModel`), so waking it does not jump to whatever the
 *   global default became meanwhile. A fresh start never uses `currentModel`:
 *   that value belongs to the previous session, and Default should stay Default.
 */
export function resolveTabSpawnModel(input: TabSpawnModelInput): string | undefined {
  if (input.explicitModel) {
    return input.explicitModel;
  }
  if (input.selectedModel) {
    return input.selectedModel;
  }
  if (input.isResume && input.currentModel) {
    return input.currentModel;
  }
  return undefined;
}

/**
 * Picker selection to restore from an open-tabs snapshot entry, or undefined to
 * keep the tab's constructor seed (the configured default).
 *
 * Only an explicit model id is restored. A saved Default ('') or a missing value
 * (legacy snapshot) keeps the seed: a restored tab has no running session yet,
 * so a Default selection would spawn on the configured default anyway, and
 * showing that default keeps the picker equal to what runs. Bridge (`bridge:*`)
 * values are excluded; they are restored by the bridge-specific path.
 */
export function restorableTabModel(
  savedModel: string | undefined,
  isBridgeModel: (value: string) => boolean,
): string | undefined {
  if (!savedModel || isBridgeModel(savedModel)) {
    return undefined;
  }
  return savedModel;
}
