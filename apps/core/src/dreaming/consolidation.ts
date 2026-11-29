import { detectMemoryPoisoning } from "../memory/guard.js";

export interface DreamCandidate {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly frequency: number;
  readonly recallCount: number;
  readonly multiContextCount: number;
}

export interface ScoredDreamCandidate extends DreamCandidate {
  readonly score: number;
}

export interface ThreePhaseDreamReport {
  readonly ingestedCount: number;
  readonly deduplicatedCount: number;
  readonly promoted: readonly ScoredDreamCandidate[];
  readonly deferred: readonly ScoredDreamCandidate[];
  readonly rejected: readonly { readonly id: string; readonly reason: string }[];
}

function normalizedTitleKey(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function computeDreamScore(item: DreamCandidate): number {
  const freqNorm = Math.min(1, item.frequency / 5);
  const recallNorm = Math.min(1, item.recallCount / 5);
  const contextNorm = Math.min(1, item.multiContextCount / 3);
  return Math.round((freqNorm * 0.4 + recallNorm * 0.35 + contextNorm * 0.25) * 1000) / 1000;
}

/**
 * 3-Phase Dreaming Consolidation (inspired by OpenClaw):
 * 1. Light Sleep: ingest and merge duplicate candidates by normalized title.
 * 2. REM Sleep: score recurring patterns by frequency, recall utility, and cross-context spread.
 * 3. Deep Sleep: promote high-scoring safe insights and reject poisoned payloads.
 */
/** Phase 1 (light sleep): ingest and deduplicate candidates by normalized title. */
function mergeCandidates(candidates: readonly DreamCandidate[]): Map<string, DreamCandidate> {
  const merged = new Map<string, DreamCandidate>();
  for (const c of candidates) {
    const key = normalizedTitleKey(c.title);
    if (!key) continue;
    const prev = merged.get(key);
    merged.set(key, prev ? combine(prev, c) : c);
  }
  return merged;
}

function combine(prev: DreamCandidate, c: DreamCandidate): DreamCandidate {
  return {
    id: prev.id,
    title: prev.title,
    body: c.body.length > prev.body.length ? c.body : prev.body,
    frequency: prev.frequency + c.frequency,
    recallCount: prev.recallCount + c.recallCount,
    multiContextCount: Math.max(prev.multiContextCount, c.multiContextCount) + 1,
  };
}

export function runThreePhaseDreaming(
  candidates: readonly DreamCandidate[],
  options?: { readonly promotionThreshold?: number },
): ThreePhaseDreamReport {
  const threshold = options?.promotionThreshold ?? 0.6;
  const merged = mergeCandidates(candidates);

  // Phase 2 & 3: REM Sleep (Score) & Deep Sleep (Promote / Defer / Reject)
  const promoted: ScoredDreamCandidate[] = [];
  const deferred: ScoredDreamCandidate[] = [];
  const rejected: { readonly id: string; readonly reason: string }[] = [];

  for (const item of merged.values()) {
    const guard = detectMemoryPoisoning(`${item.title}\n${item.body}`);
    if (!guard.safe) {
      rejected.push({ id: item.id, reason: guard.reason ?? "unsafe content" });
      continue;
    }
    const scored: ScoredDreamCandidate = { ...item, score: computeDreamScore(item) };
    (scored.score >= threshold ? promoted : deferred).push(scored);
  }

  promoted.sort((a, b) => b.score - a.score);
  deferred.sort((a, b) => b.score - a.score);

  return { ingestedCount: candidates.length, deduplicatedCount: merged.size, promoted, deferred, rejected };
}
