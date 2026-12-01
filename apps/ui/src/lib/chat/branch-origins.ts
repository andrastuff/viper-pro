/**
 * Where a branched conversation came from, for the "Dicabangkan dari …" banner. Kept in this browser only (a per-viewer
 * convenience): another device simply shows no banner. Every storage access is guarded (private mode, blocked storage).
 */
export interface BranchOrigin { readonly from: string; readonly title: string }

const KEY = "viper.branchOrigins";
const MAX = 200;

function readAll(): Record<string, BranchOrigin> {
  try {
    const raw = window.localStorage.getItem(KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : {};
    return parsed && typeof parsed === "object" ? (parsed as Record<string, BranchOrigin>) : {};
  } catch { return {}; }
}

export function rememberBranchOrigin(conversationId: string, origin: BranchOrigin): void {
  try {
    const entries = Object.entries({ ...readAll(), [conversationId]: origin }).slice(-MAX);
    window.localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch { /* the banner is optional */ }
}

export function branchOriginOf(conversationId: string | null): BranchOrigin | undefined {
  if (conversationId === null) return undefined;
  const origin = readAll()[conversationId];
  return origin && typeof origin.from === "string" ? origin : undefined;
}
