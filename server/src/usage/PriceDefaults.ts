import { CostConfig, PriceRow } from './types';

/**
 * Seed API price list (USD per 1M tokens), taken from Anthropic's official
 * pricing page (platform.claude.com/docs/en/about-claude/pricing).
 *
 * cacheCreation models the 5-minute cache-write tier (input x 1.25, the Claude
 * Code default). cacheRead is input x 0.1 unless a row says otherwise. The
 * 1-hour cache-write tier (input x 2.0) and fast-mode premiums are out of MVP
 * scope. The admin can edit any of these in the dashboard; rows added here are
 * also merged into an existing saved prices.json on startup (UsageStore.loadConfig).
 */
export const DEFAULT_PRICES: Record<string, PriceRow> = {
  // Opus 5.6 (released 2026-12-21) and Opus 5.5 (released 2026-09-22) are priced
  // ~20% below Opus 5: $4/$20 input/output, cache write $5 (input x 1.25), cache read
  // $0.20 (5% of input, not the 10% other rows use). Each needs its own row so the
  // longest-prefix price resolver does not fall back to the pricier 'claude-opus-5' key.
  'claude-opus-5-6':   { input: 4.0,  output: 20.0, cacheCreation: 5.0,   cacheRead: 0.2 },
  'claude-opus-5-5':   { input: 4.0,  output: 20.0, cacheCreation: 5.0,   cacheRead: 0.2 },
  'claude-opus-5':     { input: 5.0,  output: 25.0, cacheCreation: 6.25,  cacheRead: 0.5 },
  'claude-opus-4-8':   { input: 5.0,  output: 25.0, cacheCreation: 6.25,  cacheRead: 0.5 },
  'claude-opus-4-7':   { input: 5.0,  output: 25.0, cacheCreation: 6.25,  cacheRead: 0.5 },
  'claude-opus-4-6':   { input: 5.0,  output: 25.0, cacheCreation: 6.25,  cacheRead: 0.5 },
  'claude-opus-4-5':   { input: 5.0,  output: 25.0, cacheCreation: 6.25,  cacheRead: 0.5 },
  // Sonnet 5.6 (released 2026-12-21) and Sonnet 5.5 (released 2026-09-28) keep Sonnet
  // 5's input/output/cache-write prices but read cache at $0.10 (5% of input, Sonnet 5
  // pays $0.20). Their own rows keep the longest-prefix resolver from pricing them
  // through the 'claude-sonnet-5' key.
  'claude-sonnet-5-6': { input: 2.0,  output: 10.0, cacheCreation: 2.5,   cacheRead: 0.1 },
  'claude-sonnet-5-5': { input: 2.0,  output: 10.0, cacheCreation: 2.5,   cacheRead: 0.1 },
  // Sonnet 5's $2/$10 launch price became its standard price (the planned rise to
  // $3/$15 on 2026-09-01 was cancelled).
  'claude-sonnet-5':   { input: 2.0,  output: 10.0, cacheCreation: 2.5,   cacheRead: 0.2 },
  'claude-sonnet-4-6': { input: 3.0,  output: 15.0, cacheCreation: 3.75,  cacheRead: 0.3 },
  'claude-sonnet-4-5': { input: 3.0,  output: 15.0, cacheCreation: 3.75,  cacheRead: 0.3 },
  // Haiku 5.5 (released 2026-10-07) is priced by prompt length per request: base
  // rates up to 100K prompt tokens, 5x above. The client records turns over 100K
  // under the '-over-100k' key (src/extension/usage/promptLengthPriceTiers.ts).
  'claude-haiku-5-5':  { input: 0.1,  output: 0.5,  cacheCreation: 0.125, cacheRead: 0.01 },
  'claude-haiku-5-5-over-100k': { input: 0.5, output: 2.5, cacheCreation: 0.625, cacheRead: 0.05 },
  'claude-haiku-4-5':  { input: 1.0,  output: 5.0,  cacheCreation: 1.25,  cacheRead: 0.1 },
  // Fable 5.2 (released 2026-11-09) is 20% cheaper than Fable 5.1: $8/$40 input/output,
  // cache write $10 (input x 1.25), cache read $0.20 (2.5% of input). Its own row keeps
  // the longest-prefix resolver from falling back to the pricier 'claude-fable-5' key.
  'claude-fable-5-2':  { input: 8.0,  output: 40.0, cacheCreation: 10.0,  cacheRead: 0.2 },
  // Fable 5.1 shares Fable 5's input/output rates but reads cache at $0.25/MTok.
  'claude-fable-5-1':  { input: 10.0, output: 50.0, cacheCreation: 12.5,  cacheRead: 0.25 },
  'claude-fable-5':    { input: 10.0, output: 50.0, cacheCreation: 12.5,  cacheRead: 1.0 },
  // Mythos models (limited availability) are priced exactly like the Fable model of
  // the same version; each needs its own row so the longest-prefix resolver never
  // prices 'claude-mythos-5-2' through the pricier 'claude-mythos-5' key.
  'claude-mythos-5-2': { input: 8.0,  output: 40.0, cacheCreation: 10.0,  cacheRead: 0.2 },
  'claude-mythos-5-1': { input: 10.0, output: 50.0, cacheCreation: 12.5,  cacheRead: 0.25 },
  'claude-mythos-5':   { input: 10.0, output: 50.0, cacheCreation: 12.5,  cacheRead: 1.0 },
  // Fallback row for any model id we have no price for. Kept at zero so unknown
  // tokens are never silently mispriced; their volume is surfaced separately as
  // "unpriced tokens" so an admin knows to add a real row.
  'unknown':           { input: 0,    output: 0,    cacheCreation: 0,     cacheRead: 0 },
};

/** A fresh, fully-populated cost config seeded with the defaults above. */
export function defaultCostConfig(nowIso: string): CostConfig {
  return {
    currency: 'USD',
    exchangeRate: 1,
    monthlyBudgetUsd: 500,
    spikePercent: 150,
    inactiveDays: 14,
    // Clone so callers can mutate without touching the module-level defaults.
    prices: JSON.parse(JSON.stringify(DEFAULT_PRICES)),
    updatedAt: nowIso,
  };
}
