/**
 * Review decisions for memory suggestion cards.
 *
 * Chat history is derived from the tool result, so a proposal re-appears on every reload. The card's own state
 * cannot survive a page refresh, therefore the decision is stored per browser keyed by the stable suggestion id
 * (the tool-result message id). A reviewed proposal is never shown in review state twice.
 */
export type MemoryReviewDecision = "saved" | "dismissed";

const STORAGE_KEY = "viper:memory-reviews:v1";
/** Oldest entries are dropped first; a normal user has far fewer pending proposals than this. */
const MAX_ENTRIES = 300;

type ReviewEntry = { readonly decision: MemoryReviewDecision; readonly at: number };
type ReviewMap = Record<string, ReviewEntry>;

function parseReviewEntry(value: unknown): ReviewEntry | null {
  if (value === null || typeof value !== "object") return null;
  const decision = Reflect.get(value, "decision");
  if (decision !== "saved" && decision !== "dismissed") return null;
  const at = Reflect.get(value, "at");
  return { decision, at: typeof at === "number" ? at : 0 };
}

function read(): ReviewMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: ReviewMap = {};
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      const entry = parseReviewEntry(value);
      if (entry) out[id] = entry;
    }
    return out;
  } catch {
    return {};
  }
}

function write(map: ReviewMap): void {
  if (typeof window === "undefined") return;
  try {
    const entries = Object.entries(map).sort((a, b) => b[1].at - a[1].at).slice(0, MAX_ENTRIES);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Storage blocked or over quota: the card still hides for this page view, it just will not persist.
  }
}

export function memoryReviewDecision(suggestionId: string): MemoryReviewDecision | undefined {
  return read()[suggestionId]?.decision;
}

let lastAt = 0;
function nextAt(map: ReviewMap): number {
  let max = Date.now();
  for (const entry of Object.values(map)) if (entry.at >= max) max = entry.at + 1;
  lastAt = Math.max(max, lastAt + 1);
  return lastAt;
}

export function rememberMemoryReview(suggestionId: string, decision: MemoryReviewDecision): void {
  const map = read();
  map[suggestionId] = { decision, at: nextAt(map) };
  write(map);
}

/** Test/teardown helper: forget every stored decision. */
export function clearMemoryReviews(): void {
  if (typeof window === "undefined") return;
  try { window.localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
}