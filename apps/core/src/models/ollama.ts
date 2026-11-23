import { compatibleBaseUrl, validModelId, type ModelEnvironment } from "./providers.js";

export const matchesOllamaModel = (installed: string, requested: string) => installed === requested || installed === `${requested}:latest`;

export async function listOllamaModels(env: ModelEnvironment = process.env, fetcher: typeof fetch = fetch): Promise<readonly string[] | null> {
  try {
    const response = await fetcher(`${compatibleBaseUrl("ollama", env)}/models`, {
      redirect: "error", signal: AbortSignal.timeout(1500),
    });
    if (!response.ok) return null;
    const value = await response.json() as { data?: { id?: unknown }[] };
    if (!Array.isArray(value.data)) return null;
    const ids = value.data.flatMap(item => typeof item?.id === "string" && validModelId(item.id) ? [item.id] : []);
    return [...new Set(ids)].sort().slice(0, 200);
  } catch { return null; }
}
