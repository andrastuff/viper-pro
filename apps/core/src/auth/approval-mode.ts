import type { AuthStore } from "./store.js";

export type ApprovalMode = "ask" | "always_allow";
export const APPROVAL_MODE_ROUTE = "/api/pro/account/approval-mode";

export const approvalModeKey = (accountId: string) => `approval.mode.${accountId}`;

export async function accountApprovalMode(store: Pick<AuthStore, "setting">, accountId: string) {
  const value = await store.setting(approvalModeKey(accountId));
  const mode: ApprovalMode = value === "always_allow" ? value : "ask";
  return { mode, configured: value !== null };
}
