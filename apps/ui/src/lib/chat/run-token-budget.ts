export const RUN_TOKEN_BUDGETS = [2_500_000, 5_000_000, 10_000_000, "auto"] as const;
export const AUTO_RUN_TOKEN_CEILING = 15_000_000;
export type RunTokenBudget = (typeof RUN_TOKEN_BUDGETS)[number];
