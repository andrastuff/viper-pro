import { z } from "zod";
import { define, location } from "./definition.js";
import { checkDockerStatus, listDockerContainers, getDockerLogs, executeInsideContainer, manageDockerCompose } from "../docker.js";
const container = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/);
export const dockerTools = [
  define("os_docker_status", "Check Docker CLI and daemon availability.", {}, true, () => checkDockerStatus()),
  define("os_docker_ps", "List Docker container metadata.", { all: z.boolean().optional() }, true, args => listDockerContainers(args.all)),
  define("os_docker_logs", "Read bounded logs from one container.", { container, tail: z.number().int().min(1).max(500).optional() }, true, getDockerLogs),
  define("os_docker_exec", "Run a command in an existing container with approval; this does not create an isolated workspace.",
    { container, command: z.string().min(1).max(8192), user: z.string().regex(/^[a-zA-Z0-9_:-]{1,64}$/).optional(), workingDir: location.optional() }, false, executeInsideContainer),
  define("os_docker_compose", "Operate Docker Compose in the workspace. Requires approval, including when switching action.",
    { action: z.enum(["up", "down", "restart", "ps", "logs", "build"]), composeFile: location.optional(), cwd: location.optional(), detached: z.boolean().optional() },
    false, manageDockerCompose),
];
