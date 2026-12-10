// Input-token cost of a long agent run as a function of the real-token level L at which compaction fires.
// A MODEL, not a measurement: assumptions are printed with the result. It shows the shape of the trade-off
// (cheaper reads after compaction vs. one full cache rewrite per compaction) and ignores summary quality.
// Run: node scripts/sim-compaction-cost.mjs [steps=120]
const steps = Number(process.argv[2] ?? 120);
const FIXED = 13_000;            // system + tool definitions (real tokens), as observed in viper_context_composition
const KEEP_AFTER = 0.45;         // share of L that remains after a compaction (assumption; the engine cuts to ~28% of room + fixed prefix)
const PRICE = { read: 0.1, write: 1.25, plain: 1.0 }; // Anthropic-style cache multipliers; plain = no prompt cache

function run(L, growth, cached) {
  let size = FIXED + 20_000, cost = 0, compactions = 0;
  let cachedPrefix = 0; // tokens the provider could serve from cache for the next call
  for (let step = 0; step < steps; step++) {
    if (size >= L) { size = Math.max(FIXED + 10_000, Math.floor(L * KEEP_AFTER)); cachedPrefix = 0; compactions++; }
    cost += cached
      ? cachedPrefix * PRICE.read + (size - cachedPrefix) * PRICE.write
      : size * PRICE.plain;
    cachedPrefix = size; // everything sent is cached for the next call
    size += growth;
  }
  return { cost, compactions, avgInput: 0 };
}

const levels = [100_000, 120_000, 140_000, 175_000, 207_000, 250_000];
const out = { assumptions: { steps, fixedTokens: FIXED, keepAfterCompaction: KEEP_AFTER, price: PRICE, summaryQualityModelled: false }, results: [] };
for (const growth of [3_000, 8_000, 17_000]) {
  for (const cached of [true, false]) {
    const base = run(207_000, growth, cached).cost;
    out.results.push({ growthPerStep: growth, promptCache: cached,
      relativeCostVs207k: Object.fromEntries(levels.map(L => { const r = run(L, growth, cached); return [`${L / 1000}k`, `${(r.cost / base).toFixed(2)} (${r.compactions}x)`]; })) });
  }
}
console.log(JSON.stringify(out, null, 1));
