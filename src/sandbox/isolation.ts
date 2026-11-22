import type { SandboxMode } from "../config/sandbox.js";
export interface WorkspaceIsolation {
  readonly mode: SandboxMode; readonly role: "operator" | "user"; readonly requireDocker: boolean;
  readonly engine: "docker" | "native-workspace" | "viper-container" | "unavailable"; readonly dockerRunning: boolean;
  readonly reason: string; readonly fix?: string;
}
const ENABLE = "Start Docker Desktop (or the Docker daemon), then retry in a new conversation.";
export function workspaceIsolation(input: { readonly mode: SandboxMode; readonly operator: boolean; readonly dockerRunning: boolean; readonly containerized?: boolean }): WorkspaceIsolation {
  const role = input.operator ? "operator" : "user", mode = input.operator ? input.mode : "docker-required";
  if (input.containerized) return { mode, role, requireDocker: false, engine: "viper-container", dockerRunning: input.dockerRunning,
    reason: "Tier 1: Viper runs in its own container, which is the isolation boundary; code runs directly inside it. Per-user Docker containers are used in multiuser mode (tier 2)." };
  if (mode === "docker-required") return required(role, input.dockerRunning);
  return { mode, role, requireDocker: false, engine: "native-workspace", dockerRunning: input.dockerRunning,
    reason: "Verified operator native execution requires approval. Workspace cwd/path checks do not remove the host account's OS access; this is not OS isolation." };
}
function required(role: "operator" | "user", dockerRunning: boolean): WorkspaceIsolation {
  return { mode: "docker-required", role, requireDocker: true, dockerRunning, engine: dockerRunning ? "docker" : "unavailable",
    reason: dockerRunning ? "Execution requires containers mounted only to this workspace." : "Docker is unavailable; execution is refused. File, progress and public HTTP tools remain available.",
    ...(dockerRunning ? {} : { fix: role === "operator" ? ENABLE + " An operator may explicitly configure docker-preferred for native operator execution." : ENABLE }) };
}
