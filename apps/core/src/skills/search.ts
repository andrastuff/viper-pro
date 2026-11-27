import { rank, type MemoryCandidate } from "../memory/search.js";
import type { SkillSummary } from "./types.js";

const RELATIVE_FLOOR = 0.35;

function skillCandidates(skills: readonly SkillSummary[]): MemoryCandidate[] {
  return skills.map(skill => ({
    id: skill.name,
    project: "skills",
    kind: "skill",
    title: skill.name.replace(/[-_]+/g, " "),
    // Runtimes go in the body: as 3x-weighted tags, "python" made every Python skill match any query naming it.
    body: `${skill.description} ${skill.runtimes.join(" ")}`,
    tags: [...(skill.tags ?? [])],
    updatedAt: "",
  }));
}

/** Rank installed skills using Hybrid BM25F + bilingual semantic similarity. */
export function searchSkills(skills: readonly SkillSummary[], query: string, limit: number): { items: SkillSummary[]; total: number } {
  const trimmed = query.trim();
  if (!trimmed) return { items: skills.slice(0, limit), total: skills.length };
  const byName = new Map(skills.map(skill => [skill.name, skill]));
  // Keep hits within reach of the best one: weak tail matches (one shared common word) are noise for a skill pick.
  const ranked = rank(skillCandidates(skills), trimmed, skills.length);
  const hits = ranked.filter(hit => hit.score >= (ranked[0]?.score ?? 0) * RELATIVE_FLOOR);
  const items = hits.slice(0, limit).map(hit => byName.get(hit.id)!).filter(Boolean);
  return { items, total: hits.length };
}

/** Strict-threshold skill lookup for proactive context injection so weak word overlaps stay silent. */
export function searchRelevantSkills(skills: readonly SkillSummary[], query: string, limit = 2, minScore = 0.35): SkillSummary[] {
  const trimmed = query.trim();
  if (!trimmed || !skills.length) return [];
  const byName = new Map(skills.map(skill => [skill.name, skill]));
  const ranked = rank(skillCandidates(skills), trimmed, limit);
  const top = ranked[0]?.score ?? 0;
  return ranked
    .filter(hit => hit.score >= minScore && hit.score >= top * RELATIVE_FLOOR)
    .map(hit => byName.get(hit.id)!)
    .filter(Boolean);
}
