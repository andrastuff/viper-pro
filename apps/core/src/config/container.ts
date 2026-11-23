import fs from "node:fs";

/**
 * Deployment tier for code execution.
 * - Tier 1 (single user, Viper itself runs in its own container, e.g. `docker compose up`): that container IS the
 *   isolation boundary, so Python, sandbox_exec and jobs run directly inside it. No Docker-in-Docker, no docker.sock.
 * - Tier 2 / multiuser (VIPER_PRO_ACCESS_MODE=multiuser): every user's code runs in its own Docker container as before.
 * - Not in a container (host install): VIPER_SANDBOX_MODE decides, unchanged.
 * Detection: /.dockerenv (Docker) or /run/.containerenv (Podman); VIPER_CONTAINER=true|false overrides it.
 */
export interface ContainerTier {
  readonly inContainer: boolean;
  /** True only for tier 1: the Viper container isolates execution, per-user Docker is not used. */
  readonly isolates: boolean;
  readonly tier: 1 | 2 | null;
}

type Env = Readonly<Record<string, string | undefined>>;

export function detectContainer(env: Env, accessMode: string, exists: (file: string) => boolean = fs.existsSync): ContainerTier {
  const flag = env.VIPER_CONTAINER?.trim();
  if (flag && flag !== "true" && flag !== "false") throw new Error("Invalid VIPER_CONTAINER");
  const inContainer = flag ? flag === "true" : exists("/.dockerenv") || exists("/run/.containerenv");
  if (!inContainer) return { inContainer, isolates: false, tier: null };
  const single = accessMode === "local";
  return { inContainer, isolates: single, tier: single ? 1 : 2 };
}
