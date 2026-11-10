import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { CLAUDE_MODEL_OPTIONS, getClaudeModelLabel } from '../../src/webview/utils/claudeModelDisplay';
import { getModelMaxContext } from '../../src/webview/utils/modelContextLimits';
import { DEFAULT_PRICES } from '../../server/src/usage/PriceDefaults';
import { resolvePriceKey } from '../../server/src/usage/CostCalculator';
import { UsageStore } from '../../server/src/usage/UsageStore';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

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
