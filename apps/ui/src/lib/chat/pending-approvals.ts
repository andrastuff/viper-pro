import type { ApprovalView, RunSnapshot } from "@/lib/viper/types";
export function mergePending(existing: readonly ApprovalView[], incoming: readonly ApprovalView[] = []) {
  const queue = [...existing];
  for (const item of incoming) if (!queue.some(previous => previous.approvalId === item.approvalId)) queue.push(item);
  return queue;
}
export function applyPendingSnapshot(snapshot: RunSnapshot, existing: readonly ApprovalView[],
  onApproval: (approval: ApprovalView) => void, onInput: (question: string) => void) {
  const queue = snapshot.status === "waiting_for_approval" ? mergePending(existing, snapshot.pendingApprovals) : [...existing];
  if (snapshot.status === "waiting_for_approval" && queue[0]) onApproval(queue[0]);
  if (snapshot.status === "waiting_for_input") onInput(snapshot.inputQuestion ?? "");
  return queue;
}
