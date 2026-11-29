export const MAX_DELEGATION_DEPTH = 3;
export const MIN_CHILD_BUDGET_TOKENS = 4096;
export const DEFAULT_CHILD_BUDGET_FRACTION = 0.5;

export interface NestedDelegationInput {
  readonly parentDepth: number;
  readonly maxDepth?: number | undefined;
  readonly canDelegate?: boolean | undefined;
  readonly parentBudgetTokens: number;
  readonly requestedFraction?: number | undefined;
}

export interface NestedDelegationDecision {
  readonly allowed: boolean;
  readonly nextDepth: number;
  readonly remainingDepth: number;
  readonly childBudgetTokens: number;
  readonly reason?: string;
}

/**
 * Enforces bounded recursive sub-agent delegation depth and computes a derived
 * token budget for child agents so parallel nested fan-out cannot exhaust parent limits.
 */
export function resolveNestedDelegation(input: NestedDelegationInput): NestedDelegationDecision {
  const effectiveMax = Math.max(0, Math.min(MAX_DELEGATION_DEPTH, input.maxDepth ?? MAX_DELEGATION_DEPTH));
  if (input.canDelegate === false) {
    return {
      allowed: false,
      nextDepth: input.parentDepth,
      remainingDepth: 0,
      childBudgetTokens: 0,
      reason: "Agent profile is configured as non-delegating leaf",
    };
  }
  const nextDepth = input.parentDepth + 1;
  if (nextDepth > effectiveMax) {
    return {
      allowed: false,
      nextDepth,
      remainingDepth: 0,
      childBudgetTokens: 0,
      reason: `Delegation depth limit reached (${input.parentDepth}/${effectiveMax})`,
    };
  }
  const fraction = Math.max(0.1, Math.min(0.8, input.requestedFraction ?? DEFAULT_CHILD_BUDGET_FRACTION));
  const rawBudget = Math.floor(input.parentBudgetTokens * fraction);
  if (rawBudget < MIN_CHILD_BUDGET_TOKENS) {
    return {
      allowed: false,
      nextDepth,
      remainingDepth: Math.max(0, effectiveMax - nextDepth),
      childBudgetTokens: 0,
      reason: `Remaining child token budget (${rawBudget}) below minimum (${MIN_CHILD_BUDGET_TOKENS})`,
    };
  }
  return {
    allowed: true,
    nextDepth,
    remainingDepth: Math.max(0, effectiveMax - nextDepth),
    childBudgetTokens: rawBudget,
  };
}
