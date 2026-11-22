/** A different cwd is not OS isolation. Normal/shared code cannot inherit the host account's access. */
export function assertWorkspaceExecution(context: { operator: boolean; workspace: { kind: string }; requireDocker: boolean }) {
  if ((!context.operator || context.workspace.kind === "shared") && !context.requireDocker) throw new Error("Workspace isolation policy requires containers for normal and shared workspaces");
}
