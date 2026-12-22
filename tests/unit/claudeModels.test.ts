import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import {
  CLAUDE_MODEL_OPTIONS,
  MAIN_CLAUDE_MODEL_OPTIONS,
  MORE_CLAUDE_MODEL_OPTIONS,
  getClaudeModelLabel,
} from '../../src/webview/utils/claudeModelDisplay';
import { getModelMaxContext } from '../../src/webview/utils/modelContextLimits';
import { DEFAULT_PRICES } from '../../server/src/usage/PriceDefaults';
import { resolvePriceKey } from '../../server/src/usage/CostCalculator';
import { UsageStore } from '../../server/src/usage/UsageStore';
import { pricedUsageModelKey } from '../../src/extension/usage/promptLengthPriceTiers';
import { DeveloperUsageReporter } from '../../src/extension/usage/DeveloperUsageReporter';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

test('CLAUDE_MODEL_OPTIONS: Haiku 5.5 is listed directly above Haiku 4.5', () => {
  const values = CLAUDE_MODEL_OPTIONS.map((option) => option.value);
  const haiku55Index = values.indexOf('claude-haiku-5-5');
  assert.ok(haiku55Index >= 0, 'Haiku 5.5 must be selectable');
  assert.equal(values[haiku55Index + 1], 'claude-haiku-4-5-20251001');
});

test('getClaudeModelLabel: Haiku 5.5 ids, including its over-100k price key, show as Haiku 5.5', () => {
  assert.equal(getClaudeModelLabel('claude-haiku-5-5'), 'Haiku 5.5');
  assert.equal(getClaudeModelLabel('claude-haiku-5-5-20261007'), 'Haiku 5.5');
  assert.equal(getClaudeModelLabel('claude-haiku-5-5-over-100k'), 'Haiku 5.5');
  assert.equal(getClaudeModelLabel('claude-haiku-4-5-20251001'), 'Haiku 4.5');
});

test('getModelMaxContext: Haiku 5.5 has a 1M-token window, Haiku 4.5 keeps 200K', () => {
  assert.equal(getModelMaxContext('claude-haiku-5-5'), 1_000_000);
  assert.equal(getModelMaxContext('claude-haiku-4-5-20251001'), 200_000);
});

test('DEFAULT_PRICES: Haiku 5.5 has a base row and a 5x over-100k row', () => {
  assert.deepEqual(DEFAULT_PRICES['claude-haiku-5-5'], { input: 0.1, output: 0.5, cacheCreation: 0.125, cacheRead: 0.01 });
  assert.deepEqual(DEFAULT_PRICES['claude-haiku-5-5-over-100k'], { input: 0.5, output: 2.5, cacheCreation: 0.625, cacheRead: 0.05 });
  assert.equal(resolvePriceKey('claude-haiku-5-5', DEFAULT_PRICES), 'claude-haiku-5-5');
  assert.equal(resolvePriceKey('claude-haiku-5-5-over-100k', DEFAULT_PRICES), 'claude-haiku-5-5-over-100k');
  assert.equal(resolvePriceKey('claude-haiku-4-5-20251001', DEFAULT_PRICES), 'claude-haiku-4-5');
});

test('pricedUsageModelKey: Haiku 5.5 turns over 100K prompt tokens get the over-100k key', () => {
  assert.equal(pricedUsageModelKey('claude-haiku-5-5', 100_000), 'claude-haiku-5-5', 'exactly 100K is the base tier');
  assert.equal(pricedUsageModelKey('claude-haiku-5-5', 100_001), 'claude-haiku-5-5-over-100k');
  assert.equal(pricedUsageModelKey('claude-haiku-5-5', undefined), 'claude-haiku-5-5');
  assert.equal(pricedUsageModelKey('Claude-Haiku-5-5-20261007', 250_000), 'claude-haiku-5-5-over-100k', 'dated ids use the canonical key');
  assert.equal(pricedUsageModelKey('claude-haiku-5-5-20261007', 5_000), 'claude-haiku-5-5-20261007');
  // Models with flat pricing are never re-keyed, however large the prompt.
  assert.equal(pricedUsageModelKey('claude-opus-5-5', 900_000), 'claude-opus-5-5');
  assert.equal(pricedUsageModelKey('claude-haiku-4-5-20251001', 150_000), 'claude-haiku-4-5-20251001');
});

test('DeveloperUsageReporter: Haiku 5.5 turns are priced per prompt-length tier', () => {
  const storedState = new Map<string, unknown>();
  const fakeGlobalState = {
    get: (key: string) => storedState.get(key),
    update: async (key: string, value: unknown) => { storedState.set(key, value); },
    keys: () => [...storedState.keys()],
  };
  const fakeSecrets = { get: async () => undefined, store: async () => undefined, delete: async () => undefined, onDidChange: () => ({ dispose() {} }) };
  const fakeConfig = { get: (_key: string, defaultValue?: unknown) => defaultValue };
  const reporter = new DeveloperUsageReporter(
    fakeGlobalState as never, fakeSecrets as never, () => fakeConfig as never, 'test-machine', () => undefined,
  );
  const turnCounts = { inputTokens: 1_000, outputTokens: 2_000, cacheCreationTokens: 10_000, cacheReadTokens: 50_000, model: 'claude-haiku-5-5' };

  reporter.recordTurn({ ...turnCounts, maxRequestPromptTokens: 61_000 });
  // Base tier: 1K x $0.10 + 2K x $0.50 + 10K x $0.125 + 50K x $0.01 (per 1M) = $0.00285
  assert.ok(Math.abs(reporter.getMyUsageSnapshot().estimatedCostUsd - 0.00285) < 1e-12);

  reporter.recordTurn({ ...turnCounts, maxRequestPromptTokens: 150_000 });
  // The same counts over 100K cost 5x: $0.01425, for a total of $0.0171.
  assert.ok(Math.abs(reporter.getMyUsageSnapshot().estimatedCostUsd - 0.0171) < 1e-12);
  reporter.dispose();
});

test('UsageStore: a prices.json saved before Fable 5.2 gains its row, admin edits kept', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'claui-prices-'));
  try {
    // An older saved price list: no claude-fable-5-2 row, and an admin-edited Fable 5 row.
    const editedFable5Row = { input: 9, output: 45, cacheCreation: 11.25, cacheRead: 0.9 };
    const savedConfig = {
      currency: 'USD',
      exchangeRate: 1,
      monthlyBudgetUsd: 500,
      spikePercent: 150,
      inactiveDays: 14,
      prices: { 'claude-fable-5': editedFable5Row, unknown: { input: 0, output: 0, cacheCreation: 0, cacheRead: 0 } },
      updatedAt: '2026-10-01T00:00:00.000Z',
    };
    fs.writeFileSync(path.join(dataDir, 'prices.json'), JSON.stringify(savedConfig), 'utf-8');

    // Run only the price-loading step: load() also opens async JSONL append
    // streams, which would outlive this synchronous test and its temp dir.
    const store = new UsageStore(dataDir, () => undefined);
    (store as unknown as { loadConfig(): void }).loadConfig();
    const prices = store.getConfig().prices;

    assert.deepEqual(prices['claude-fable-5-2'], DEFAULT_PRICES['claude-fable-5-2']);
    assert.equal(resolvePriceKey('claude-fable-5-2', prices), 'claude-fable-5-2');
    assert.deepEqual(prices['claude-fable-5'], editedFable5Row, 'saved rows are never overwritten');
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('CLAUDE_MODEL_OPTIONS: Fable 5.2 is listed directly above Fable 5.1', () => {
  const values = CLAUDE_MODEL_OPTIONS.map((option) => option.value);
  const fable52Index = values.indexOf('claude-fable-5-2');
  assert.ok(fable52Index >= 0, 'Fable 5.2 must be selectable');
  assert.equal(values[fable52Index - 1], '', 'Fable 5.2 follows Default');
  assert.equal(values[fable52Index + 1], 'claude-fable-5-1');
});

test('getClaudeModelLabel: Fable 5.2 is not shadowed by the shorter Fable 5 id', () => {
  assert.equal(getClaudeModelLabel('claude-fable-5-2'), 'Fable 5.2');
  // A dated variant must still resolve through the longest-prefix rule.
  assert.equal(getClaudeModelLabel('claude-fable-5-2-20261109'), 'Fable 5.2');
  assert.equal(getClaudeModelLabel('claude-fable-5-1'), 'Fable 5.1');
  assert.equal(getClaudeModelLabel('claude-fable-5'), 'Fable 5');
});

test('getModelMaxContext: Fable 5.2 has a 1M-token window', () => {
  assert.equal(getModelMaxContext('claude-fable-5-2'), 1_000_000);
});

test('DEFAULT_PRICES: Fable 5.2 resolves to its own $8/$40 row', () => {
  assert.equal(resolvePriceKey('claude-fable-5-2', DEFAULT_PRICES), 'claude-fable-5-2');
  assert.equal(resolvePriceKey('claude-fable-5-2-20261109', DEFAULT_PRICES), 'claude-fable-5-2');
  assert.equal(resolvePriceKey('claude-fable-5-1', DEFAULT_PRICES), 'claude-fable-5-1');
  // Cache write is input x 1.25; cache read is 2.5% of input.
  assert.deepEqual(DEFAULT_PRICES['claude-fable-5-2'], { input: 8, output: 40, cacheCreation: 10, cacheRead: 0.2 });
});

test('CLAUDE_MODEL_OPTIONS: Mythos 5.2 and 5.1 are selectable above the blocked Mythos 5', () => {
  const values = CLAUDE_MODEL_OPTIONS.map((option) => option.value);
  assert.deepEqual(values.slice(0, 4), ['claude-mythos-5-2', 'claude-mythos-5-1', 'claude-mythos-5', '']);
  const labels = CLAUDE_MODEL_OPTIONS.slice(0, 3).map((option) => option.label);
  assert.deepEqual(labels, ['Mythos 5.2', 'Mythos 5.1', 'Mythos 5 (Blocked)']);
});

test('getClaudeModelLabel: Mythos 5.2 and 5.1 are not shadowed by the shorter Mythos 5 id', () => {
  assert.equal(getClaudeModelLabel('claude-mythos-5-2'), 'Mythos 5.2');
  assert.equal(getClaudeModelLabel('claude-mythos-5-2-20261109'), 'Mythos 5.2');
  assert.equal(getClaudeModelLabel('claude-mythos-5-1'), 'Mythos 5.1');
  assert.equal(getClaudeModelLabel('claude-mythos-5'), 'Mythos 5 (Blocked)');
});

test('getModelMaxContext: every Mythos model has a 1M-token window', () => {
  assert.equal(getModelMaxContext('claude-mythos-5-2'), 1_000_000);
  assert.equal(getModelMaxContext('claude-mythos-5-1'), 1_000_000);
  assert.equal(getModelMaxContext('claude-mythos-5'), 1_000_000);
});

test('DEFAULT_PRICES: each Mythos model resolves to its own row, priced like the same-version Fable', () => {
  assert.equal(resolvePriceKey('claude-mythos-5-2', DEFAULT_PRICES), 'claude-mythos-5-2');
  assert.equal(resolvePriceKey('claude-mythos-5-2-20261109', DEFAULT_PRICES), 'claude-mythos-5-2');
  assert.equal(resolvePriceKey('claude-mythos-5-1', DEFAULT_PRICES), 'claude-mythos-5-1');
  assert.equal(resolvePriceKey('claude-mythos-5', DEFAULT_PRICES), 'claude-mythos-5');
  assert.deepEqual(DEFAULT_PRICES['claude-mythos-5-2'], DEFAULT_PRICES['claude-fable-5-2']);
  assert.deepEqual(DEFAULT_PRICES['claude-mythos-5-1'], DEFAULT_PRICES['claude-fable-5-1']);
  assert.deepEqual(DEFAULT_PRICES['claude-mythos-5'], DEFAULT_PRICES['claude-fable-5']);
  assert.deepEqual(DEFAULT_PRICES['claude-mythos-5-2'], { input: 8, output: 40, cacheCreation: 10, cacheRead: 0.2 });
});

test('DeveloperUsageReporter: a Mythos 5.2 turn is priced at the Mythos 5.2 rates', () => {
  const storedState = new Map<string, unknown>();
  const fakeGlobalState = {
    get: (key: string) => storedState.get(key),
    update: async (key: string, value: unknown) => { storedState.set(key, value); },
    keys: () => [...storedState.keys()],
  };
  const fakeSecrets = { get: async () => undefined, store: async () => undefined, delete: async () => undefined, onDidChange: () => ({ dispose() {} }) };
  const fakeConfig = { get: (_key: string, defaultValue?: unknown) => defaultValue };
  const reporter = new DeveloperUsageReporter(
    fakeGlobalState as never, fakeSecrets as never, () => fakeConfig as never, 'test-machine', () => undefined,
  );
  reporter.recordTurn({ inputTokens: 1_000, outputTokens: 2_000, cacheCreationTokens: 10_000, cacheReadTokens: 50_000, model: 'claude-mythos-5-2' });
  // 1K x $8 + 2K x $40 + 10K x $10 + 50K x $0.20 (per 1M) = $0.198
  assert.ok(Math.abs(reporter.getMyUsageSnapshot().estimatedCostUsd - 0.198) < 1e-12);
  reporter.dispose();
});

test('CLAUDE_MODEL_OPTIONS: Sonnet 5.5 is listed directly above Sonnet 5', () => {
  const values = CLAUDE_MODEL_OPTIONS.map((option) => option.value);
  const sonnet55Index = values.indexOf('claude-sonnet-5-5');
  assert.ok(sonnet55Index >= 0, 'Sonnet 5.5 must be selectable');
  assert.equal(values[sonnet55Index + 1], 'claude-sonnet-5');
});

test('getClaudeModelLabel: Sonnet 5.5 is not shadowed by the shorter Sonnet 5 id', () => {
  assert.equal(getClaudeModelLabel('claude-sonnet-5-5'), 'Sonnet 5.5');
  // A dated variant must still resolve through the longest-prefix rule.
  assert.equal(getClaudeModelLabel('claude-sonnet-5-5-20260928'), 'Sonnet 5.5');
  assert.equal(getClaudeModelLabel('claude-sonnet-5'), 'Sonnet 5');
  assert.equal(getClaudeModelLabel('claude-sonnet-5-20260630'), 'Sonnet 5');
});

test('getModelMaxContext: Sonnet 5.5 has a 1M-token window', () => {
  assert.equal(getModelMaxContext('claude-sonnet-5-5'), 1_000_000);
  assert.equal(getModelMaxContext('claude-sonnet-5'), 1_000_000);
});

test('DEFAULT_PRICES: Sonnet 5.5 resolves to its own $2/$10 row', () => {
  assert.equal(resolvePriceKey('claude-sonnet-5-5', DEFAULT_PRICES), 'claude-sonnet-5-5');
  assert.equal(resolvePriceKey('claude-sonnet-5-5-20260928', DEFAULT_PRICES), 'claude-sonnet-5-5');
  assert.equal(resolvePriceKey('claude-sonnet-5', DEFAULT_PRICES), 'claude-sonnet-5');
  // Same input/output/cache-write price; Sonnet 5.5 reads cache at 5% of input, Sonnet 5 at 10%.
  assert.deepEqual(DEFAULT_PRICES['claude-sonnet-5-5'], { input: 2, output: 10, cacheCreation: 2.5, cacheRead: 0.1 });
  assert.deepEqual(DEFAULT_PRICES['claude-sonnet-5'], { input: 2, output: 10, cacheCreation: 2.5, cacheRead: 0.2 });
});

test('Model picker: the main list holds only the current models; every other model sits under More models', () => {
  const mainValues = MAIN_CLAUDE_MODEL_OPTIONS.map((option) => option.value);
  assert.deepEqual(mainValues, [
    '',
    'claude-fable-5-2',
    'claude-opus-5-6',
    'claude-opus-5-5',
    'claude-sonnet-5-6',
    'claude-sonnet-5-5',
    'claude-haiku-5-5',
  ]);
  const moreValues = MORE_CLAUDE_MODEL_OPTIONS.map((option) => option.value);
  assert.deepEqual(moreValues, [
    'claude-mythos-5-2',
    'claude-mythos-5-1',
    'claude-mythos-5',
    'claude-fable-5-1',
    'claude-fable-5',
    'claude-opus-5',
    'claude-opus-4-8',
    'claude-opus-4-7',
    'claude-opus-4-6',
    'claude-sonnet-5',
    'claude-sonnet-4-6',
    'claude-sonnet-4-5-20250929',
    'claude-haiku-4-5-20251001',
  ]);
  // The two lists split CLAUDE_MODEL_OPTIONS exactly: nothing lost, nothing listed twice.
  assert.equal(mainValues.length + moreValues.length, CLAUDE_MODEL_OPTIONS.length);
  assert.equal(new Set([...mainValues, ...moreValues]).size, CLAUDE_MODEL_OPTIONS.length);
});

test('CLAUDE_MODEL_OPTIONS: Opus 5.6 and Sonnet 5.6 lead their families', () => {
  const values = CLAUDE_MODEL_OPTIONS.map((option) => option.value);
  assert.equal(values[values.indexOf('claude-opus-5-6') + 1], 'claude-opus-5-5');
  assert.equal(values[values.indexOf('claude-sonnet-5-6') + 1], 'claude-sonnet-5-5');
});

test('getClaudeModelLabel: Opus 5.6 and Sonnet 5.6 are not shadowed by the shorter 5 ids', () => {
  assert.equal(getClaudeModelLabel('claude-opus-5-6'), 'Opus 5.6');
  assert.equal(getClaudeModelLabel('claude-opus-5-6-20261221'), 'Opus 5.6');
  assert.equal(getClaudeModelLabel('claude-sonnet-5-6'), 'Sonnet 5.6');
  assert.equal(getClaudeModelLabel('claude-sonnet-5-6-20261221'), 'Sonnet 5.6');
  assert.equal(getClaudeModelLabel('claude-opus-5'), 'Opus 5');
  assert.equal(getClaudeModelLabel('claude-sonnet-5'), 'Sonnet 5');
});

test('getModelMaxContext: Opus 5.6 and Sonnet 5.6 have a 1M-token window', () => {
  assert.equal(getModelMaxContext('claude-opus-5-6'), 1_000_000);
  assert.equal(getModelMaxContext('claude-sonnet-5-6'), 1_000_000);
});

test('DEFAULT_PRICES: Opus 5.6 and Sonnet 5.6 resolve to their own rows, priced like 5.5', () => {
  assert.equal(resolvePriceKey('claude-opus-5-6', DEFAULT_PRICES), 'claude-opus-5-6');
  assert.equal(resolvePriceKey('claude-opus-5-6-20261221', DEFAULT_PRICES), 'claude-opus-5-6');
  assert.equal(resolvePriceKey('claude-sonnet-5-6', DEFAULT_PRICES), 'claude-sonnet-5-6');
  assert.equal(resolvePriceKey('claude-sonnet-5-6-20261221', DEFAULT_PRICES), 'claude-sonnet-5-6');
  // Official prices: Opus $4/$20, cache write $5, cache read $0.20; Sonnet $2/$10, $2.50, $0.10.
  assert.deepEqual(DEFAULT_PRICES['claude-opus-5-6'], { input: 4, output: 20, cacheCreation: 5, cacheRead: 0.2 });
  assert.deepEqual(DEFAULT_PRICES['claude-sonnet-5-6'], { input: 2, output: 10, cacheCreation: 2.5, cacheRead: 0.1 });
});

test('DeveloperUsageReporter: Opus 5.6 and Sonnet 5.6 turns are priced at their own rates', () => {
  const makeReporter = () => {
    const storedState = new Map<string, unknown>();
    const fakeGlobalState = {
      get: (key: string) => storedState.get(key),
      update: async (key: string, value: unknown) => { storedState.set(key, value); },
      keys: () => [...storedState.keys()],
    };
    const fakeSecrets = { get: async () => undefined, store: async () => undefined, delete: async () => undefined, onDidChange: () => ({ dispose() {} }) };
    const fakeConfig = { get: (_key: string, defaultValue?: unknown) => defaultValue };
    return new DeveloperUsageReporter(
      fakeGlobalState as never, fakeSecrets as never, () => fakeConfig as never, 'test-machine', () => undefined,
    );
  };
  const turnCounts = { inputTokens: 1_000, outputTokens: 2_000, cacheCreationTokens: 10_000, cacheReadTokens: 50_000 };

  const opusReporter = makeReporter();
  opusReporter.recordTurn({ ...turnCounts, model: 'claude-opus-5-6' });
  // 1K x $4 + 2K x $20 + 10K x $5 + 50K x $0.20 (per 1M) = $0.104 (Opus 5 would give $0.1425)
  assert.ok(Math.abs(opusReporter.getMyUsageSnapshot().estimatedCostUsd - 0.104) < 1e-12);
  opusReporter.dispose();

  const sonnetReporter = makeReporter();
  sonnetReporter.recordTurn({ ...turnCounts, model: 'claude-sonnet-5-6' });
  // 1K x $2 + 2K x $10 + 10K x $2.50 + 50K x $0.10 (per 1M) = $0.052 (Sonnet 5 would give $0.057)
  assert.ok(Math.abs(sonnetReporter.getMyUsageSnapshot().estimatedCostUsd - 0.052) < 1e-12);
  sonnetReporter.dispose();
});
