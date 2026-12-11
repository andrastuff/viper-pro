import { loadModelsConfig, saveModelsConfig, type CustomModelItem } from "./config-store.js";
import STANDARD_MODELS from "./standard-models.json" with { type: "json" };
import { listOllamaModels } from "./ollama.js";
import { type Provider, PROVIDERS } from "./providers.js";
import { detectProviderModels } from "./remote.js";

const STANDARD_QWEN: readonly CustomModelItem[] = STANDARD_MODELS.qwen;

function toCustomItems(models: readonly {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly badge?: string | undefined;
  readonly contextWindow?: number | undefined;
}[]): CustomModelItem[] {
  return models.map(({ id, name, description, badge, contextWindow }) => ({
    id,
    name,
    description,
    ...(badge === undefined ? {} : { badge }),
    ...(contextWindow === undefined ? {} : { contextWindow }),
  }));
}

async function fetchModelsForProvider(provider: Provider, apiKey?: string): Promise<CustomModelItem[]> {
  if (provider === "ollama") {
    const local = await listOllamaModels();
    return (local ?? []).map((id) => ({ id, name: id, badge: "Local", description: "Model lokal Ollama" }));
  }
  const keyEnv = PROVIDERS[provider].keyEnv;
  if (!keyEnv) throw new Error(`Auto-sync tidak didukung untuk provider ${provider}`);
  if (!apiKey) {
    if (provider === "qwen") return toCustomItems(STANDARD_QWEN);
    throw new Error(`API key tidak tersedia (${keyEnv}).`);
  }
  const detected = await detectProviderModels(provider, { ...process.env, [keyEnv]: apiKey });
  if (detected.ok && detected.models.length > 0) return toCustomItems(detected.models);
  if (provider === "qwen") return toCustomItems(STANDARD_QWEN);
  throw new Error(detected.ok ? "Daftar model kosong." : detected.reason);
}

function mergeSyncedModels(existing: readonly CustomModelItem[], fetched: readonly CustomModelItem[]): CustomModelItem[] {
  const existingIds = new Set(existing.map((m) => m.id));
  const combined = [...existing];
  for (const item of fetched) {
    if (!existingIds.has(item.id)) {
      combined.push(item);
      existingIds.add(item.id);
    }
  }
  return combined.length > 0 ? combined : [...fetched];
}

export async function syncProviderModels(
  provider: Provider,
  key?: string,
  options?: { readonly replace?: boolean },
): Promise<{ ok: boolean; count: number; models: CustomModelItem[] }> {
  const envKey = PROVIDERS[provider].keyEnv;
  const apiKey = key?.trim() || (envKey ? process.env[envKey]?.trim() : undefined);
  const fetched = await fetchModelsForProvider(provider, apiKey);
  const currentConfig = loadModelsConfig();
  // Replace only on explicit request (API key change / onboarding); a manual sync keeps user-added custom models.
  const replace = options?.replace ?? false;
  const existing = replace ? [] : (currentConfig.providers?.[provider] ?? []);
  const finalModels = mergeSyncedModels(existing, fetched);

  await saveModelsConfig({
    ...currentConfig,
    providers: { ...currentConfig.providers, [provider]: finalModels },
  });
  return { ok: true, count: finalModels.length, models: finalModels };
}
