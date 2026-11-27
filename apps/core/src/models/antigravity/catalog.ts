import type { ModelInfo } from "../catalog.js";

/**
 * Curated Antigravity IDE models verified end-to-end (text + signed tool calling) against AntigravityGateway.
 * Legacy/internal entries (gemini-2.5-*, 3-flash, 3.1-*, 3.5-*, tab_*) and models whose Vertex responses lack
 * thoughtSignature / finishReason=STOP on tool calls (Claude 4.6, GPT-OSS 120B) are excluded so the dropdown stays clean and reliable.
 */
export const ANTIGRAVITY_VERIFIED_MODELS: readonly ModelInfo[] = [
  {
    id: "gemini-4-hydrogen-sonar",
    name: "Gemini 4 Hydrogen",
    description: "Model flagship terbaru Antigravity (High) — teruji dengan tool calling",
    badge: "New",
  },
  {
    id: "gemini-3.8-flash-tiered",
    name: "Gemini 3.8 Flash",
    description: "Model cepat & seimbang Antigravity (Medium) — teruji dengan tool calling",
    badge: "Leaving Soon",
  },
];

/** Filter raw fetchAvailableModels IDs to the curated Antigravity IDE list (falls back only when a synthetic test catalog has none of them). */
export function curateAntigravityModels(available: readonly string[]): readonly ModelInfo[] {
  if (!available.length) return [];
  const availableSet = new Set(available);
  const curated = ANTIGRAVITY_VERIFIED_MODELS.filter(model => availableSet.has(model.id));
  if (curated.length > 0) return curated;
  return available.map(id => ({ id, name: id, description: "Model tersedia di akun Antigravity" }));
}
