export interface ClaudeModelOption {
  label: string;
  value: string;
  /**
   * Older and limited-availability models. The model picker lists them under
   * its collapsible "More models" section instead of the main list; everything
   * else (labels, Remote Control list_models, the /model slash list) still
   * treats them as regular options.
   */
  underMoreModels?: boolean;
}

/**
 * Every selectable Claude model, grouped by family, newest first.
 * The main picker list is the options WITHOUT `underMoreModels`:
 * Default, Fable 5.2, Opus 5.6, Opus 5.5, Sonnet 5.6, Sonnet 5.5, Haiku 5.5.
 */
export const CLAUDE_MODEL_OPTIONS: ClaudeModelOption[] = [
  // Mythos models are limited-availability: only organizations Anthropic has
  // verified can run them; for everyone else the CLI reports the model as unavailable.
  { label: 'Mythos 5.2', value: 'claude-mythos-5-2', underMoreModels: true },
  { label: 'Mythos 5.1', value: 'claude-mythos-5-1', underMoreModels: true },
  { label: 'Mythos 5 (Blocked)', value: 'claude-mythos-5', underMoreModels: true },
  { label: 'Default', value: '' },
  { label: 'Fable 5.2', value: 'claude-fable-5-2' },
  { label: 'Fable 5.1', value: 'claude-fable-5-1', underMoreModels: true },
  { label: 'Fable 5', value: 'claude-fable-5', underMoreModels: true },
  { label: 'Opus 5.6', value: 'claude-opus-5-6' },
  { label: 'Opus 5.5', value: 'claude-opus-5-5' },
  { label: 'Opus 5', value: 'claude-opus-5', underMoreModels: true },
  { label: 'Opus 4.8', value: 'claude-opus-4-8', underMoreModels: true },
  { label: 'Opus 4.7', value: 'claude-opus-4-7', underMoreModels: true },
  { label: 'Opus 4.6', value: 'claude-opus-4-6', underMoreModels: true },
  { label: 'Sonnet 5.6', value: 'claude-sonnet-5-6' },
  { label: 'Sonnet 5.5', value: 'claude-sonnet-5-5' },
  { label: 'Sonnet 5', value: 'claude-sonnet-5', underMoreModels: true },
  { label: 'Sonnet 4.6', value: 'claude-sonnet-4-6', underMoreModels: true },
  { label: 'Sonnet 4.5', value: 'claude-sonnet-4-5-20250929', underMoreModels: true },
  { label: 'Haiku 5.5', value: 'claude-haiku-5-5' },
  { label: 'Haiku 4.5', value: 'claude-haiku-4-5-20251001', underMoreModels: true },
];

/** Options shown directly in the model picker (Default first). */
export const MAIN_CLAUDE_MODEL_OPTIONS: ClaudeModelOption[] =
  CLAUDE_MODEL_OPTIONS.filter((option) => !option.underMoreModels);

/** Options the model picker hides behind its "More models" section. */
export const MORE_CLAUDE_MODEL_OPTIONS: ClaudeModelOption[] =
  CLAUDE_MODEL_OPTIONS.filter((option) => option.underMoreModels);

const STATUS_VALUES = new Set(['connected', 'unknown']);
const CLAUDE_FAMILIES = new Set(['opus', 'sonnet', 'haiku', 'fable', 'mythos']);

function inferClaudeModelLabel(model: string): string | null {
  const lower = model.toLowerCase();
  if (!lower.startsWith('claude-')) {
    return null;
  }

  const parts = lower
    .replace(/^claude-/, '')
    .replace(/-\d{8}$/, '')
    .split('-')
    .filter(Boolean);
  const familyIndex = parts.findIndex((part) => CLAUDE_FAMILIES.has(part));
  if (familyIndex < 0) {
    return null;
  }

  const family = parts[familyIndex][0].toUpperCase() + parts[familyIndex].slice(1);
  const versionAfterFamily = parts
    .slice(familyIndex + 1)
    .filter((part) => /^\d+$/.test(part));
  const versionBeforeFamily = parts
    .slice(0, familyIndex)
    .filter((part) => /^\d+$/.test(part));
  const versionParts = versionAfterFamily.length >= 2
    ? versionAfterFamily
    : versionBeforeFamily;

  if (versionParts.length >= 2) {
    return `${family} ${versionParts[0]}.${versionParts[1]}`;
  }
  if (versionParts.length === 1) {
    return `${family} ${versionParts[0]}`;
  }
  return family;
}

export function getClaudeModelLabel(model: string | null | undefined): string {
  const value = (model ?? '').trim();
  if (!value) {
    return '';
  }

  const lower = value.toLowerCase();
  if (STATUS_VALUES.has(lower)) {
    return value;
  }

  // Exact id wins outright. Otherwise fall back to the LONGEST option id that is
  // a prefix of the model id, so a dated variant still resolves and a shorter
  // sibling never shadows a longer one (e.g. "claude-fable-5-1" must not match
  // the "claude-fable-5" option and render as "Fable 5").
  const exact = CLAUDE_MODEL_OPTIONS.find(
    (option) => option.value && lower === option.value.toLowerCase(),
  );
  if (exact) {
    return exact.label;
  }

  let longestPrefixMatch: ClaudeModelOption | null = null;
  for (const option of CLAUDE_MODEL_OPTIONS) {
    if (!option.value) {
      continue;
    }
    const optionValue = option.value.toLowerCase();
    if (!lower.startsWith(`${optionValue}-`)) {
      continue;
    }
    if (!longestPrefixMatch || optionValue.length > longestPrefixMatch.value.length) {
      longestPrefixMatch = option;
    }
  }
  if (longestPrefixMatch) {
    return longestPrefixMatch.label;
  }

  return inferClaudeModelLabel(value) ?? value;
}

export function getClaudeModelCompactLabel(model: string | null | undefined): string {
  const label = getClaudeModelLabel(model);
  if (!label) {
    return '';
  }
  const raw = (model ?? '').trim();
  if (label !== raw) {
    return label;
  }
  return label
    .replace(/^claude-/i, '')
    .replace(/-\d{8}$/, '');
}
