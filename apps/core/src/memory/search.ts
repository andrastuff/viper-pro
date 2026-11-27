import { buildSemanticVector, denseCosine, sparseCosine, type SparseVector } from "./semantic.js";

/**
 * Dependency-free Hybrid (BM25F + Semantic) ranking for project memory and skills.
 * Works identically on PostgreSQL and SQLite because scoring runs in process over bounded candidates.
 */
export interface MemoryCandidate {
  readonly id: string; readonly project: string; readonly kind: string; readonly title: string;
  readonly body: string; readonly tags: readonly string[]; readonly updatedAt: string;
  readonly revision?: number; readonly expiresAt?: string | null; readonly updatedBy?: string;
  readonly embedding?: readonly number[] | undefined;
}
export interface MemoryHit extends Omit<MemoryCandidate, "body" | "embedding"> { readonly score: number; readonly snippet: string }

export interface FieldDoc { readonly counts: Map<string, number>; readonly length: number }
export interface IndexedDoc {
  readonly item: MemoryCandidate; readonly title: FieldDoc; readonly tags: FieldDoc;
  readonly body: FieldDoc; readonly vector: SparseVector;
}

// Particles first (-nya/-lah/-kah), then one derivational suffix: "pentingnya" and "penting" reach the same stem.
const PARTICLES = ["nya", "lah", "kah"];
const SUFFIXES = ["kan", "ing", "ed", "es", "an", "s", "i"];
const PREFIXES = ["meng", "meny", "mem", "men", "me", "di", "ber", "ter", "ke", "pe"];
const BM25_K1 = 1.2;
const SEMANTIC_ONLY_FLOOR = 0.22;

export function normalize(text: string) {
  return text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

/**
 * Indonesian meN-/peN- melt the root's first consonant: pasang -> memasang/pemasangan, tulis -> menulis/penulis,
 * kirim -> mengirim/pengirim, sapu -> menyapu. Restoring it makes both forms meet at the same root.
 */
const NASAL: readonly [RegExp, string][] = [
  [/^(?:meny|peny)(?=[aiueo])/, "s"], [/^(?:meng|peng)(?=[aiueo])/, "k"],
  [/^(?:mem|pem)(?=[aiueo])/, "p"], [/^(?:men|pen)(?=[aiueo])/, "t"],
];

function stripPrefix(value: string): string {
  for (const [pattern, root] of NASAL) {
    const restored = value.replace(pattern, root);
    if (restored !== value && restored.length >= 4) return restored;
  }
  for (const prefix of PREFIXES) if (value.length - prefix.length >= 4 && value.startsWith(prefix)) return value.slice(prefix.length);
  return value;
}

function stripSuffix(value: string, suffixes: readonly string[]): string {
  const suffix = suffixes.find(item => value.length - item.length >= 4 && value.endsWith(item));
  return suffix === undefined ? value : value.slice(0, -suffix.length);
}

export function stem(word: string) {
  return stripPrefix(stripSuffix(stripSuffix(word, PARTICLES), SUFFIXES));
}

function splitWords(text: string): string[] {
  const words = normalize(text).split(/[^a-z0-9$_.-]+/).flatMap(word => word.split(/[._-]+/).concat(word));
  return words.filter(word => word.length >= 2);
}

export function tokens(text: string): string[] {
  return [...new Set(splitWords(text).map(stem))];
}

function countField(text: string): FieldDoc {
  const list = splitWords(text).map(stem);
  const counts = new Map<string, number>();
  for (const word of list) counts.set(word, (counts.get(word) ?? 0) + 1);
  return { counts, length: list.length };
}

function termTf(query: string, field: FieldDoc): number {
  const exact = field.counts.get(query);
  if (exact) return exact;
  if (query.length < 3) return 0;
  let partial = 0;
  for (const [candidate, count] of field.counts) {
    if (candidate.length >= 3 && (candidate.startsWith(query) || query.startsWith(candidate))) partial += count * 0.5;
  }
  return partial;
}

function normField(tf: number, len: number, avgLen: number, weight: number, b: number): number {
  if (tf <= 0 || avgLen <= 0) return 0;
  return (weight * tf) / (1 - b + b * (len / avgLen));
}

function docFreq(docs: readonly IndexedDoc[], term: string): number {
  let df = 0;
  for (const doc of docs) {
    if (termTf(term, doc.title) > 0 || termTf(term, doc.tags) > 0 || termTf(term, doc.body) > 0) df++;
  }
  return df;
}

export function snippet(body: string, query: readonly string[], size = 240) {
  const lower = normalize(body);
  const index = query.map(word => lower.indexOf(word)).filter(position => position >= 0).sort((a, b) => a - b)[0] ?? 0;
  const start = Math.max(0, index - 60);
  const text = body.slice(start, start + size).replace(/\s+/g, " ").trim();
  return (start > 0 ? "…" : "") + text + (start + size < body.length ? "…" : "");
}

function bm25Score(doc: IndexedDoc, queryTerms: readonly string[], idfs: readonly number[], avg: { title: number; tags: number; body: number }): number {
  let total = 0;
  for (let i = 0; i < queryTerms.length; i++) {
    const q = queryTerms[i]!;
    const pseudoTf = normField(termTf(q, doc.title), doc.title.length, avg.title, 3, 0.5)
      + normField(termTf(q, doc.tags), doc.tags.length, avg.tags, 3, 0.3)
      + normField(termTf(q, doc.body), doc.body.length, avg.body, 1, 0.75);
    if (pseudoTf > 0) total += idfs[i]! * ((pseudoTf * (BM25_K1 + 1)) / (pseudoTf + BM25_K1));
  }
  return total;
}

function hybridScore(bm25: number, semantic: number): number {
  if (bm25 <= 0 && semantic < SEMANTIC_ONLY_FLOOR) return 0;
  return Math.round((bm25 + semantic * 2.0) * 100) / 100;
}

export function buildDocs(candidates: readonly MemoryCandidate[]): IndexedDoc[] {
  return candidates.map(item => {
    const raw = splitWords(`${item.title} ${item.tags.join(" ")} ${item.body}`);
    return {
      item, title: countField(item.title), tags: countField(item.tags.join(" ")), body: countField(item.body),
      vector: buildSemanticVector(raw, raw.map(stem)),
    };
  });
}

export function rankIndexed(docs: readonly IndexedDoc[], query: string, limit: number, queryEmbedding?: readonly number[]): MemoryHit[] {
  const rawQuery = splitWords(query);
  const words = [...new Set(rawQuery.map(stem))];
  if (!words.length) {
    return [...docs].map(d => d.item).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, limit)
      .map(item => ({ id: item.id, project: item.project, kind: item.kind, title: item.title,
        tags: item.tags, updatedAt: item.updatedAt, ...provenance(item), score: 0, snippet: snippet(item.body, words) }));
  }
  const qVec = buildSemanticVector(rawQuery, rawQuery.map(stem));
  const count = Math.max(1, docs.length);
  const avg = { title: docs.reduce((s, d) => s + d.title.length, 0) / count || 1,
    tags: docs.reduce((s, d) => s + d.tags.length, 0) / count || 1, body: docs.reduce((s, d) => s + d.body.length, 0) / count || 1 };
  const idfs = words.map(term => { const df = docFreq(docs, term); return Math.log(1 + (count - df + 0.5) / (df + 0.5)); });
  const scored = docs.map(doc => {
    const bm25 = bm25Score(doc, words, idfs, avg);
    const semantic = Math.max(sparseCosine(qVec, doc.vector), denseCosine(queryEmbedding, doc.item.embedding));
    return { item: doc.item, score: hybridScore(bm25, semantic) };
  }).filter(entry => entry.score > 0);
  scored.sort((a, b) => b.score - a.score || b.item.updatedAt.localeCompare(a.item.updatedAt));
  return scored.slice(0, limit).map(({ item, score }) => ({
    id: item.id, project: item.project, kind: item.kind, title: item.title,
    tags: item.tags, updatedAt: item.updatedAt, ...provenance(item), score, snippet: snippet(item.body, words),
  }));
}

export function rank(candidates: readonly MemoryCandidate[], query: string, limit: number, queryEmbedding?: readonly number[]): MemoryHit[] {
  return rankIndexed(buildDocs(candidates), query, limit, queryEmbedding);
}

function provenance(item: MemoryCandidate) {
  return { ...(item.revision === undefined ? {} : { revision: item.revision }),
    ...(item.expiresAt === undefined ? {} : { expiresAt: item.expiresAt }),
    ...(item.updatedBy === undefined ? {} : { updatedBy: item.updatedBy }) };
}
