import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { appPath } from "../config/app-root.js";
import type { ModelInfo } from "./catalog.js";
import {
  DEFAULT_ENDPOINTS,
  fillDefaultEndpoints,
  isAllowedEndpointUrl,
  type EndpointKey,
} from "./endpoints.js";

export const modelItemSchema = z.object({
  id: z.string().trim().min(1).max(128),
  name: z.string().trim().min(1).max(128),
  badge: z.string().trim().max(40).optional(),
  description: z.string().trim().max(256).default(""),
  contextWindow: z.number().int().min(4096).max(10_000_000).optional(),
});

const endpointUrlSchema = z.string().trim().min(1).max(300).refine(isAllowedEndpointUrl, {
  message: "Endpoint harus berupa URL HTTPS atau HTTP loopback yang valid",
});

export const providerEndpointsSchema = z.object({
  anthropic: endpointUrlSchema.optional(),
  gemini: endpointUrlSchema.optional(),
  openai: endpointUrlSchema.optional(),
  qwen: endpointUrlSchema.optional(),
  qwenTokenPlan: endpointUrlSchema.optional(),
  ollama: endpointUrlSchema.optional(),
}).strict();

export const modelsConfigFileSchema = z.object({
  endpoints: providerEndpointsSchema.optional().default({ ...DEFAULT_ENDPOINTS }),
  providers: z.record(z.string(), z.array(modelItemSchema)).optional().default({}),
});

export type CustomModelItem = z.infer<typeof modelItemSchema>;
export type ModelsConfigFile = z.infer<typeof modelsConfigFileSchema>;

export function getModelsConfigPath(): string {
  return appPath(".viper", "config", "models.json");
}

export function loadModelsConfig(): ModelsConfigFile {
  const filePath = getModelsConfigPath();
  try {
    if (!fs.existsSync(filePath)) return { endpoints: { ...DEFAULT_ENDPOINTS }, providers: {} };
    const content = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(content);
    const result = modelsConfigFileSchema.safeParse(parsed);
    return result.success
      ? { ...result.data, endpoints: fillDefaultEndpoints(result.data.endpoints) }
      : { endpoints: { ...DEFAULT_ENDPOINTS }, providers: {} };
  } catch {
    return { endpoints: { ...DEFAULT_ENDPOINTS }, providers: {} };
  }
}

export async function saveModelsConfig(config: ModelsConfigFile): Promise<void> {
  const filePath = getModelsConfigPath();
  const dir = path.dirname(filePath);
  const normalized: ModelsConfigFile = {
    endpoints: fillDefaultEndpoints(config.endpoints),
    providers: config.providers ?? {},
  };
  await fs.promises.mkdir(dir, { recursive: true });
  await fs.promises.writeFile(filePath, JSON.stringify(normalized, null, 2) + "\n", "utf8");
}

export async function ensureDefaultEndpointsConfig(): Promise<ModelsConfigFile> {
  const current = loadModelsConfig();
  const filePath = getModelsConfigPath();
  const filled = fillDefaultEndpoints(current.endpoints);
  const needsWrite = !fs.existsSync(filePath)
    || Object.keys(filled).some((k) => current.endpoints?.[k as EndpointKey]?.trim() !== filled[k as EndpointKey]);
  const next: ModelsConfigFile = { ...current, endpoints: filled };
  if (needsWrite) await saveModelsConfig(next);
  return next;
}

export async function setEndpointInConfig(key: EndpointKey, url: string): Promise<ModelsConfigFile> {
  const current = loadModelsConfig();
  const next: ModelsConfigFile = {
    ...current,
    endpoints: { ...fillDefaultEndpoints(current.endpoints), [key]: url },
  };
  await saveModelsConfig(next);
  return next;
}

export function getRawModelsConfig(): string {
  const filePath = getModelsConfigPath();
  if (fs.existsSync(filePath)) {
    try {
      return fs.readFileSync(filePath, "utf8");
    } catch {
      // fallback to template below
    }
  }
  return JSON.stringify(loadModelsConfig(), null, 2);
}

export async function saveRawModelsConfig(raw: string): Promise<ModelsConfigFile> {
  const parsed = JSON.parse(raw);
  const result = modelsConfigFileSchema.safeParse(parsed);
  if (!result.success) {
    throw new Error(`Format konfigurasi model tidak valid: ${result.error.issues.map(i => i.message).join(", ")}`);
  }
  await saveModelsConfig(result.data);
  return result.data;
}

export function mergeProviderModels(baseModels: readonly ModelInfo[], customModels?: readonly CustomModelItem[]): ModelInfo[] {
  if (!customModels || customModels.length === 0) return [...baseModels];
  const baseMap = new Map(baseModels.map(item => [item.id, item]));
  const mergedMap = new Map<string, ModelInfo>();
  for (const item of customModels) {
    const contextWindow = item.contextWindow ?? baseMap.get(item.id)?.contextWindow;
    mergedMap.set(item.id, {
      id: item.id,
      name: item.name,
      ...(item.badge === undefined ? {} : { badge: item.badge }),
      ...(contextWindow === undefined ? {} : { contextWindow }),
      description: item.description,
    });
  }
  for (const base of baseModels) {
    if (!mergedMap.has(base.id)) mergedMap.set(base.id, base);
  }
  return [...mergedMap.values()];
}
