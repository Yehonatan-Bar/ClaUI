/**
 * Repair of git's environment-based config (GIT_CONFIG_COUNT / KEY_<i> / VALUE_<i>).
 *
 * Git reads extra config entries from GIT_CONFIG_COUNT plus one
 * GIT_CONFIG_KEY_<i> / GIT_CONFIG_VALUE_<i> pair for every i < COUNT. If one of
 * those values is absent, git aborts EVERY command before doing anything:
 *
 *   error: missing config value GIT_CONFIG_VALUE_0
 *   fatal: unable to parse command-line config        (exit 128)
 *
 * That happens when VS Code is started by a program that sets some of these
 * values to the empty string. The Codex desktop app does this on purpose (an
 * empty `credential.<url>.helper` resets the helper list before it adds its
 * own). VS Code drops empty-valued variables when it starts the extension host,
 * so the count and the keys arrive but the empty values do not. Every git call
 * from the extension host and its children then fails: ClaUi's git push
 * button, Claude / Codex sessions, and VS Code's own Source Control.
 *
 * The repair restores each missing value as '' - the only value that can
 * disappear this way, and the one the launching program set.
 */

/**
 * Fill in every GIT_CONFIG_VALUE_<i> (i < GIT_CONFIG_COUNT) that is missing
 * while its GIT_CONFIG_KEY_<i> is present. Mutates `env` in place.
 *
 * Leaves the environment untouched when GIT_CONFIG_COUNT is unset or not a
 * plain non-negative integer (git reports a bogus count by itself), and when a
 * KEY is missing (an empty key is invalid to git anyway, so nothing sensible
 * can be restored for it).
 *
 * @returns The names of the variables that were filled in (empty = no change).
 */
export function repairGitConfigEnv(env: NodeJS.ProcessEnv): string[] {
  const rawCount = env.GIT_CONFIG_COUNT;
  if (rawCount === undefined || !/^\d+$/.test(rawCount.trim())) {
    return [];
  }

  const entryCount = Number.parseInt(rawCount.trim(), 10);
  const filledValueNames: string[] = [];
  for (let entryIndex = 0; entryIndex < entryCount; entryIndex++) {
    const keyName = `GIT_CONFIG_KEY_${entryIndex}`;
    const valueName = `GIT_CONFIG_VALUE_${entryIndex}`;
    if (env[keyName] !== undefined && env[valueName] === undefined) {
      env[valueName] = '';
      filledValueNames.push(valueName);
    }
  }
  return filledValueNames;
}
