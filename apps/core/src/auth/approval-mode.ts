import type { AuthStore } from "./store.js";

/** `ask_risky`: calls are accepted automatically unless recognised as risky (runtime/risky-approval.ts). */
export type ApprovalMode = "ask" | "ask_risky" | "always_allow";
export const APPROVAL_MODE_ROUTE = "/api/pro/account/approval-mode";

export const approvalModeKey = (accountId: string) => `approval.mode.${accountId}`;

export const parseApprovalMode = (value: unknown): ApprovalMode =>
  value === "always_allow" || value === "ask_risky" ? value : "ask";

export async function accountApprovalMode(store: Pick<AuthStore, "setting">, accountId: string) {
  const value = await store.setting(approvalModeKey(accountId));
  const mode = parseApprovalMode(value);
  return { mode, configured: value !== null };
}
