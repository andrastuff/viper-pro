/**
 * Model tiers for sub-agents (PLAN-SUBAGENTS §8). The model never names a model id: a profile asks for a tier and this
 * resolves it to a model the account can actually call. Rules: prefer the parent's provider; if that provider has no
 * model of the tier, go UP a tier, never down; other providers only when the account allows it; last resort is the
 * parent's own model (one-model accounts, §"Keputusan implementasi").
 */
export type AgentTier = "fast" | "balanced" | "deep";
const ORDER: readonly AgentTier[] = ["fast", "balanced", "deep"];

/** Name patterns per tier; a catalog entry belongs to the first tier whose pattern matches. */
const PATTERNS: Readonly<Record<AgentTier, RegExp>> = {
  // Whole name segments only: "mini" must not match "gemini".
  fast: /haiku|flash|(^|[-_.])(mini|nano|lite|small)([-_.]|$)/i,
  balanced: /sonnet|(^|[-_.])(pro|plus|medium|turbo)([-_.]|$)/i,
  deep: /opus|hydrogen|ultra|reason|(^|[-_.])(o\d|max|large)([-_.]|$)/i,
};

export interface TierProvider {
  readonly id: string;
  readonly enabled: boolean;
  readonly models: readonly { readonly id: string }[];
}

export interface TierChoice {
  readonly provider: string;
  readonly model: string;
  readonly tier: AgentTier | "parent";
  readonly via: "tier" | "higher_tier" | "parent";
}

export function modelTier(model: string): AgentTier | undefined {
  return ORDER.find(tier => PATTERNS[tier].test(model));
}

export function pickTierModel(input: {
  readonly tier: AgentTier | "parent";
  readonly parent: { readonly provider: string; readonly model: string };
  readonly providers: readonly TierProvider[];
  readonly allowOtherProviders?: boolean;
}): TierChoice {
  const parent: TierChoice = { ...input.parent, tier: "parent", via: "parent" };
  if (input.tier === "parent") return parent;
  const usable = input.providers.filter(provider => provider.enabled);
  const own = usable.filter(provider => provider.id === input.parent.provider);
  const others = input.allowOtherProviders ? usable.filter(provider => provider.id !== input.parent.provider) : [];
  for (const tier of ORDER.slice(ORDER.indexOf(input.tier))) {
    for (const provider of [...own, ...others]) {
      const model = provider.models.find(item => modelTier(item.id) === tier);
      if (model) return { provider: provider.id, model: model.id, tier, via: tier === input.tier ? "tier" : "higher_tier" };
    }
  }
  return parent;
}
