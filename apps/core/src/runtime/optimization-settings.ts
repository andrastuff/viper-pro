import type { FastifyInstance, FastifyRequest } from "fastify";
import type { EngineHttpOptions } from "viper-engine";
import { z } from "zod";
import { bearer } from "../auth/http.js";
import type { AuthStore } from "../auth/store.js";
import { registerSelfCheckRoutes } from "./self-check/routes.js";

export interface OptimizationSettings {
  readonly compactShellOutput: boolean;
  readonly observationMasking: boolean;
  readonly autoPitfallMemory: boolean;
}

const SETTINGS_KEY = "runtime:optimization";
const DEFAULT_SETTINGS: OptimizationSettings = {
  compactShellOutput: true,
  observationMasking: false,
  autoPitfallMemory: true,
};

let current: OptimizationSettings = { ...DEFAULT_SETTINGS };

const patchSchema = z.object({
  compactShellOutput: z.boolean().optional(),
  observationMasking: z.boolean().optional(),
  autoPitfallMemory: z.boolean().optional(),
  /** Removed 2026-11-30 (self-check never writes to prompts); still accepted so a stored value does not reset the others. */
  selfCheckNotify: z.boolean().optional(),
}).strict();

export function getOptimizationSettings(): OptimizationSettings {
  return current;
}

export function isCompactShellOutputEnabled(): boolean {
  return current.compactShellOutput;
}

export function isObservationMaskingEnabled(): boolean {
  return current.observationMasking;
}

export function isAutoPitfallMemoryEnabled(): boolean {
  return current.autoPitfallMemory;
}

export function setOptimizationSettings(patch: {
  readonly compactShellOutput?: boolean | undefined;
  readonly observationMasking?: boolean | undefined;
  readonly autoPitfallMemory?: boolean | undefined;
}): OptimizationSettings {
  current = {
    compactShellOutput: typeof patch.compactShellOutput === "boolean" ? patch.compactShellOutput : current.compactShellOutput,
    observationMasking: typeof patch.observationMasking === "boolean" ? patch.observationMasking : current.observationMasking,
    autoPitfallMemory: typeof patch.autoPitfallMemory === "boolean" ? patch.autoPitfallMemory : current.autoPitfallMemory,
  };
  return current;
}

export async function loadOptimizationSettings(store: Pick<AuthStore, "setting">): Promise<OptimizationSettings> {
  try {
    const raw = await store.setting(SETTINGS_KEY);
    if (!raw) return current;
    const parsed = patchSchema.safeParse(JSON.parse(raw));
    if (parsed.success) setOptimizationSettings(parsed.data);
  } catch {
    // Keep defaults if stored JSON is unreadable.
  }
  return current;
}

export function registerOptimizationRoutes(
  app: FastifyInstance,
  deps: {
    readonly authenticate: EngineHttpOptions["authenticate"];
    readonly store?: Pick<AuthStore, "setting" | "saveSetting">;
  },
): void {
  registerSelfCheckRoutes(app, deps);
  const isAuthed = async (request: FastifyRequest) => {
    const token = bearer(request);
    return token ? await deps.authenticate(token).catch(() => undefined) : undefined;
  };

  app.get("/api/pro/runtime/optimization", async (request, reply) => {
    if (!(await isAuthed(request))) return reply.code(401).send({ error: { code: "AUTHENTICATION_REQUIRED" } });
    return getOptimizationSettings();
  });

  app.put("/api/pro/runtime/optimization", async (request, reply) => {
    if (!(await isAuthed(request))) return reply.code(401).send({ error: { code: "AUTHENTICATION_REQUIRED" } });
    const parsed = patchSchema.safeParse(request.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: { code: "INVALID_OPTIMIZATION_SETTINGS" } });
    const next = setOptimizationSettings(parsed.data);
    if (deps.store) {
      await deps.store.saveSetting(SETTINGS_KEY, JSON.stringify(next));
    }
    return next;
  });
}
