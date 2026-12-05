import type { AuditFinding } from "./audit.js";

/** A finding is an observation, not proof of a defect or permission to modify code. */
export function triageAudit(findings: readonly AuditFinding[]) {
  return findings.filter(finding => finding.count > 0).map(finding => ({
    fingerprint: finding.fingerprint, kind: finding.kind, count: finding.count, total: finding.total,
    evidence: finding.evidence, status: "needs_reproduction" as const,
    goal: `Investigate ${finding.kind} failures and reproduce the observed issue.`,
    acceptance: ["Reproduce the issue with a deterministic test before proposing a change.",
      "Evaluate the candidate and baseline in the authorized evolution workflow."],
  }));
}
