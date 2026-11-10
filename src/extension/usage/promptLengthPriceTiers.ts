/**
 * Models whose API price depends on the prompt length of each request.
 *
 * Claude Haiku 5.5 bills a request whose prompt (input + cache write + cache read
 * tokens) is over 100,000 tokens at 5x its base rates, for every token type.
 *
 * Usage is recorded per turn, and within a turn the prompt only grows from one
 * request to the next, so the turn's largest request decides its tier. A turn over
 * the threshold is recorded under the model's `overThresholdKey`, which both price
 * tables (LOCAL_PRICES in DeveloperUsageReporter.ts, DEFAULT_PRICES on the server)
 * price at the higher rates. Only a turn that crosses the threshold midway is
 * approximated: all of its requests are priced at the higher rates.
 */
export interface PromptLengthPriceTier {
  /** Price-table key of the model; a dated id that starts with `<modelKey>-` matches too. */
  modelKey: string;
  /** A request whose prompt is over this many tokens pays the higher rates. */
  thresholdTokens: number;
  /** Price-table key under which turns over the threshold are recorded. */
  overThresholdKey: string;
}

export const PROMPT_LENGTH_PRICE_TIERS: readonly PromptLengthPriceTier[] = [
  { modelKey: 'claude-haiku-5-5', thresholdTokens: 100_000, overThresholdKey: 'claude-haiku-5-5-over-100k' },
];

/**
 * Usage key for one turn: the lower-cased model id, or the model's over-threshold
 * key when the turn's largest request prompt is over the model's threshold.
 */
export function pricedUsageModelKey(modelId: string, maxRequestPromptTokens: number | undefined): string {
  const lowerModelId = modelId.trim().toLowerCase();
  const promptTokens = maxRequestPromptTokens ?? 0;
  for (const tier of PROMPT_LENGTH_PRICE_TIERS) {
    const isTierModel = lowerModelId === tier.modelKey || lowerModelId.startsWith(`${tier.modelKey}-`);
    if (isTierModel && promptTokens > tier.thresholdTokens) {
      return tier.overThresholdKey;
    }
  }
  return lowerModelId;
}
