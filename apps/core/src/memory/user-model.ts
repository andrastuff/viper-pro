export interface UserPreferenceProfile {
  readonly language?: "id" | "en";
  readonly responseStyle?: "concise" | "detailed";
  readonly uiPreferences: readonly string[];
  readonly workflowRules: readonly string[];
}

const PREF_RULES: readonly { readonly re: RegExp; readonly tag: string; readonly kind: "ui" | "workflow" }[] = [
  { re: /\b(ringkas|singkat|concise|to the point)\b/i, tag: "Preferensi jawaban ringkas & langsung ke inti", kind: "workflow" },
  { re: /\b(\d+\s*kolom|compact|rapi|minimalis)\b/i, tag: "Preferensi UI compact/grid rapi", kind: "ui" },
  { re: /\b(langsung kerjakan|kerjakan semua|lanjut)\b/i, tag: "Eksekusi proaktif tanpa konfirmasi berulang untuk langkah aman", kind: "workflow" },
  { re: /\b(bahasa indonesia|pakai indo)\b/i, tag: "Gunakan Bahasa Indonesia", kind: "workflow" },
];

/**
 * Lightweight Honcho-style user preference extractor: distills recurring user style,
 * language, and workflow signals from recent messages into a compact prompt block.
 */
export function extractUserPreferences(userMessages: readonly string[]): UserPreferenceProfile {
  const joined = userMessages.join("\n");
  const idHints = /\b(yang|untuk|buat|cek|kenapa|tolong|bagaimana|tampilkan|hapus)\b/i.test(joined);
  const enHints = /\b(please|check|why|create|update|remove|show)\b/i.test(joined);
  const language: "id" | "en" | undefined = idHints ? "id" : enHints ? "en" : undefined;

  const uiPreferences: string[] = [];
  const workflowRules: string[] = [];
  for (const rule of PREF_RULES) {
    if (!rule.re.test(joined)) continue;
    if (rule.kind === "ui") uiPreferences.push(rule.tag);
    else workflowRules.push(rule.tag);
  }

  return {
    ...(language ? { language } : {}),
    ...(workflowRules.some((r) => r.includes("ringkas")) ? { responseStyle: "concise" as const } : {}),
    uiPreferences: [...new Set(uiPreferences)],
    workflowRules: [...new Set(workflowRules)],
  };
}

/** Formats extracted user preferences into a compact dynamic system note. */
export function formatUserModelPrompt(profile: UserPreferenceProfile): string {
  const lines: string[] = [];
  if (profile.language) lines.push(`Bahasa utama: ${profile.language === "id" ? "Indonesia" : "English"}`);
  if (profile.responseStyle) lines.push(`Gaya jawaban: ${profile.responseStyle}`);
  for (const p of profile.uiPreferences) lines.push(`UI: ${p}`);
  for (const w of profile.workflowRules) lines.push(`Workflow: ${w}`);
  if (lines.length === 0) return "";
  return `USER_MODEL:\n- ${lines.join("\n- ")}`;
}
