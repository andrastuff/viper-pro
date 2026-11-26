import { rank, type MemoryCandidate } from "../memory/search.js";
import type { SkillSummary } from "./types.js";

const RELATIVE_FLOOR = 0.35;

/** Rank installed skills using Hybrid BM25F + bilingual semantic similarity. */
export function searchSkills(skills: readonly SkillSummary[], query: string, limit: number): { items: SkillSummary[]; total: number } {
  const trimmed = query.trim();
  if (!trimmed) return { items: skills.slice(0, limit), total: skills.length };
  const byName = new Map(skills.map(skill => [skill.name, skill]));
  const candidates: MemoryCandidate[] = skills.map(skill => ({
    id: skill.name,
    project: "skills",
    kind: "skill",
    title: skill.name.replace(/[-_]+/g, " "),
    // Runtimes go in the body: as 3x-weighted tags, "python" made every Python skill match any query naming it.
    body: `${skill.description} ${skill.runtimes.join(" ")}`,
    tags: [...(skill.tags ?? [])],
    updatedAt: "",
  }));
  // Keep hits within reach of the best one: weak tail matches (one shared common word) are noise for a skill pick.
  const ranked = rank(candidates, trimmed, skills.length);
  const hits = ranked.filter(hit => hit.score >= (ranked[0]?.score ?? 0) * RELATIVE_FLOOR);
  const items = hits.slice(0, limit).map(hit => byName.get(hit.id)!).filter(Boolean);
  return { items, total: hits.length };
}
