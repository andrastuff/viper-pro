import { afterEdit, beforeEdit } from "./importer-diagnostics.js";
import { diagnoseEdited, navigateCode } from "./language-service.js";
import { buildRepoMap } from "./repo-graph.js";

/** Child process that owns the TypeScript projects. It ends when code-client.ts stops it or its parent goes away. */
const METHODS = { navigateCode, buildRepoMap, diagnoseEdited, beforeEdit, afterEdit };
export type CodeWorkerMethods = typeof METHODS;
export interface CodeWorkerRequest { readonly id: number; readonly method: keyof CodeWorkerMethods; readonly args: readonly unknown[] }
export interface CodeWorkerReply { readonly id: number; readonly value?: unknown; readonly error?: string }

async function answer({ id, method, args }: CodeWorkerRequest): Promise<CodeWorkerReply> {
  try { return { id, value: await (METHODS[method] as (...values: readonly unknown[]) => Promise<unknown>)(...args) }; }
  catch (error) { return { id, error: error instanceof Error ? error.message : String(error) }; }
}

process.on("disconnect", () => process.exit());
process.on("message", (request: CodeWorkerRequest) => {
  void answer(request).then(reply => { if (process.connected) process.send?.(reply); });
});
