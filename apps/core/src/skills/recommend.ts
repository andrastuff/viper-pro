import type { SkillCatalog } from "./discovery.js";

// Skill yang dihapus dari katalog (duplikat lemah dari versi lokal yang lebih lengkap).
// Nama lama tetap dipetakan agar prompt/alias lama tidak berhenti bekerja.
const PREFERRED = new Map([
  ["superpowers-systematic-debugging", "systematic-debugging"],
  ["superpowers-test-driven-development", "test-driven-development"],
  ["superpowers-verification-before-completion", "verification-before-completion"],
]);

const SLUG = /(?<![\w-])[a-z0-9]+(?:[-_][a-z0-9]+)+(?![\w-])/gi;
const NAMED_SKILL = /\bskill\s+[`"']?([a-z0-9][a-z0-9_-]{0,63})(?![\w-])/gi;
const OMIT = /(?:tidak perlu|jangan (?:pakai|gunakan)|tanpa|without)\s+(?:skill\s+)?[`"']?$/i;
const QUESTION = /^(?:apa\s+(?:itu|arti|beda|perbedaan|manfaat|format)|jelaskan\b|(?:kapan|berapa)\b|terjemahkan\b|terima\s+kasih\b)/i;
const CONTINUATION = /^(?:(?:gunakan|pakai|ubah|ganti)\s+warna|(?:lanjut(?:kan)?|teruskan)(?:[.!?]|$))/i;

function separateNames(catalog: SkillCatalog, prompt: string) {
  const names = new Set<string>();
  const omitted = new Set<string>();
  function extract(raw: string, offset: number, original: string) {
    // Nama skill yang sudah dihapus dipetakan ke penggantinya SEBELUM cek katalog,
    // supaya prompt/alias lama yang masih memakai nama superpowers tetap bekerja.
    const name = PREFERRED.get(raw.toLowerCase()) ?? raw.toLowerCase();
    if (!catalog.get(name)) return false;
    const target = OMIT.test(original.slice(Math.max(0, offset - 48), offset)) ? omitted : names;
    target.add(name);
    return true;
  }
  const rest = prompt.replace(NAMED_SKILL, (match: string, name: string, offset: number) =>
    extract(name, offset, prompt) ? " ".repeat(match.length) : match);
  const query = rest.replace(SLUG, (match: string, offset: number) => extract(match, offset, prompt) ? " " : match);
  return { names: [...names].filter(name => !omitted.has(name)), omitted, query };
}

export function recommendSkills(catalog: SkillCatalog, prompt: string, previous = "") {
  if (QUESTION.test(prompt.trim())) return [];
  const { names, omitted, query } = separateNames(catalog, prompt);
  const current = query.replace(/\s+/g, " ").trim();
  const text = (CONTINUATION.test(prompt) ? `${current} ${previous}` : current).slice(0, 240);
  const hits = text.trim() ? catalog.rank(text, 4) : [];
  const floor = Math.min(5, Math.log2(catalog.size + 1));
  const cutoff = Math.max(floor, (hits[0]?.score ?? 0) * .65);
  const ranked = hits.filter(hit => hit.score >= cutoff).map(hit => {
    const preferred = PREFERRED.get(hit.id);
    return preferred && catalog.get(preferred) ? preferred : hit.id;
  });
  return [...new Set([...names, ...ranked])].filter(name => !omitted.has(name)).slice(0, 4)
    .flatMap(name => catalog.get(name)?.metadata ?? []);
}

export function findSkills(catalog: SkillCatalog, query: string) {
  const trimmed = query.trim();
  if (!trimmed) return catalog.list();
  const exact = catalog.get(trimmed.toLowerCase())?.metadata;
  if (exact) return [exact];
  const hits = catalog.rank(trimmed, catalog.size);
  const cutoff = (hits[0]?.score ?? 0) * .35;
  return hits.filter(hit => hit.score >= cutoff).flatMap(hit => catalog.get(hit.id)?.metadata ?? []);
}
