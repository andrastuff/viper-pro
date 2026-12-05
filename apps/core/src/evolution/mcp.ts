import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { TrustedScope } from "viper-engine";
import type { EvolutionService } from "./service.js";
import { toolFailure } from "../server/tool-errors.js";
const id = z.string().uuid(), revision = z.number().int().positive();
export function registerEvolutionTools(server: McpServer, service: EvolutionService, scope: TrustedScope) {
  server.registerTool("evolution_triage", { description: "Operator-only read-only Dreaming audit observations. Findings are not proven defects: reproduce them before using evolution_propose. Requires the installation audit to be explicitly enabled; no code is changed.",
    inputSchema: z.object({}).strict(), annotations: { readOnlyHint: true } }, () => result(() => service.triage(scope)));
  server.registerTool("evolution_list", { description: "Operator-only list of your system evolution proposals. User project progress is separate. No live code modification.",
    inputSchema: z.object({}).strict(), annotations: { readOnlyHint: true } }, () => result(() => service.list(scope)));
  server.registerTool("evolution_read", { description: "Operator-only inspect a system improvement proposal, its workspace, revision, evaluation and release state. Approved does not mean deployed.",
    inputSchema: z.object({ id }).strict(), annotations: { readOnlyHint: true } }, args => result(() => service.read(scope, args.id)));
  server.registerTool("evolution_propose", { description: "Operator-only create a reviewable improvement goal with acceptance criteria. Requires approval; cannot change production code, permissions or credentials.",
    inputSchema: z.object({ goal: z.string().min(1).max(2000), acceptance: z.array(z.string().min(1).max(500)).min(1).max(12) }).strict(), annotations: { readOnlyHint: false } }, args => result(() => service.propose(scope, args.goal, args.acceptance)));
  server.registerTool("evolution_propose_from_audit", { description: "Create an operator-approved investigation proposal for a current Dreaming audit fingerprint. The observation is not yet reproduced; no code is changed. Requires approval.",
    inputSchema: z.object({ fingerprint: z.string().regex(/^[a-f0-9]{64}$/) }).strict(), annotations: { readOnlyHint: false } }, args => result(() => service.proposeFromAudit(scope, args.fingerprint)));
  server.registerTool("evolution_prepare", { description: "Prepare an owned isolated Git worktree for a proposal at expectedRevision. Experiment using workspace_tool with the returned workspace_id; do not edit the live source. No automatic merge.",
    inputSchema: z.object({ id, expectedRevision: revision }).strict(), annotations: { readOnlyHint: false } }, args => result(() => service.prepare(scope, args.id, args.expectedRevision)));
  server.registerTool("evolution_evaluate", { description: "Run evaluation checks against the exact candidate tree (Docker harness when configured, or local worktree safety, syntax, typecheck and targeted tests on non-Docker hosts). Changed code, failures or boundary violations cannot produce approval.",
    inputSchema: z.object({ id, expectedRevision: revision }).strict(), annotations: { readOnlyHint: false } }, (args, extra) => result(() => service.evaluate(scope, args.id, args.expectedRevision, extra.signal)));
  server.registerTool("evolution_review", { description: "Operator-only review of the exact evaluated tree and revision. Accept creates an immutable release reference after rechecking source/candidate; it never hot-patches, deploys or restarts the service. Approval is always required.",
    inputSchema: z.object({ id, expectedRevision: revision, candidateTree: z.string().regex(/^[a-f0-9]{40,64}$/), decision: z.enum(["accept", "reject"]) }).strict(), annotations: { readOnlyHint: false } }, args => result(() => service.review(scope, args.id, args.expectedRevision, args.candidateTree, args.decision)));
}
async function result(work: () => Promise<unknown>) {
  try { return { structuredContent: { kind: "viper_evolution_v1", data: await work() }, content: [{ type: "text" as const, text: "Evolution state attached. No production deployment was performed." }] }; }
  catch (error) { return toolFailure(error); }
}
