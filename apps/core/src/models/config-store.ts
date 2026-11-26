import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { appPath } from "../config/app-root.js";
import type { ModelInfo, ProviderInfo } from "./catalog.js";
import type { Provider } from "./providers.js";

export const modelItemSchema = z.object({
  id: z.string().trim().min(1).max(128),
  name: z.string().trim().min(1).max(128),
  badge: z.string().trim().max(40).optional(),
  description: z.string().trim().max(256).default(""),
  contextWindow: z.number().int().min(4096).max(10_000_000).optional(),
});

export const modelsConfigFileSchema = z.object({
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
    if (!fs.existsSync(filePath)) return { providers: {} };
    const content = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(content);
    const result = modelsConfigFileSchema.safeParse(parsed);
    return result.success ? result.data : { providers: {} };
  } catch {
    return { providers: {} };
  }
}

export async function saveModelsConfig(config: ModelsConfigFile): Promise<void> {
  const filePath = getModelsConfigPath();
  const dir = path.dirname(filePath);
  await fs.promises.mkdir(dir, { recursive: true });
  await fs.promises.writeFile(filePath, JSON.stringify(config, null, 2) + "\n", "utf8");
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
