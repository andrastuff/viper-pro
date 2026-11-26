/**
 * Dependency-free semantic similarity for Hybrid (BM25 + Semantic) retrieval.
 * Combines bilingual Indonesian/English engineering concept clusters, stemmed tokens,
 * and character trigrams into an L2-normalized sparse vector for fast cosine similarity.
 * Also supports dense float embedding cosine when external vectors are provided.
 */
const CONCEPT_GROUPS: readonly [string, readonly string[]][] = [
  ["__c_auth", ["auth", "autentikasi", "otentikasi", "login", "masuk", "token", "bearer", "jwt", "oauth", "session", "sesi", "password", "sandi", "credential", "kredensial", "otorisasi"]],
  ["__c_db", ["postgres", "postgresql", "psql", "sqlite", "sql", "database", "basisdata", "migration", "migrasi", "schema", "skema", "table", "tabel", "query", "pgvector", "index"]],
  ["__c_shell", ["powershell", "bash", "shell", "cmd", "terminal", "cli", "command", "perintah", "stdout", "stderr", "exitcode"]],
  ["__c_test", ["test", "tes", "testing", "pytest", "vitest", "eslint", "lint", "tap", "assert", "spec", "check", "cek", "verify", "verifikasi", "uji"]],
  ["__c_err", ["error", "galat", "bug", "fail", "gagal", "crash", "exception", "traceback", "fix", "perbaiki", "perbaikan", "patch", "rusak"]],
  ["__c_mem", ["memory", "memori", "recall", "ingat", "context", "konteks", "compaction", "window", "token", "prompt", "cache", "hemat"]],
  ["__c_net", ["http", "https", "url", "fetch", "proxy", "port", "socket", "dns", "ssrf", "network", "jaringan", "web", "browser"]],
  ["__c_chart", ["chart", "grafik", "plot", "graph", "diagram", "visual", "visualisasi", "matplotlib", "plotly", "heatmap", "scatter"]],
  // Visual media and documents are separate concepts: "laporan pdf" must not pull in a video skill.
  ["__c_media", ["image", "gambar", "foto", "photo", "video", "mp4", "audio", "animasi", "animation"]],
  ["__c_doc", ["pdf", "docx", "slide", "presentasi", "dokumen", "document", "laporan", "lapor", "report", "markdown"]],
  ["__c_backup", ["backup", "cadangan", "cadang", "restore", "pulihkan", "snapshot", "dump", "arsip", "archive"]],
  ["__c_agent", ["agent", "agen", "subagent", "delegate", "delegasi", "worker", "swarm", "parallel", "paralel"]],
  ["__c_deploy", ["build", "compile", "restart", "service", "layanan", "docker", "container", "kontainer", "daemon", "supervisor", "env", "config", "konfigurasi"]],
];

const CONCEPT_MAP = new Map<string, string>();
for (const [concept, words] of CONCEPT_GROUPS) {
  for (const w of words) CONCEPT_MAP.set(w, concept);
}

export interface SparseVector {
  readonly weights: Map<string, number>;
  readonly norm: number;
}

function addWeight(weights: Map<string, number>, key: string, delta: number) {
  weights.set(key, (weights.get(key) ?? 0) + delta);
}

function addTrigrams(weights: Map<string, number>, word: string) {
  if (word.length < 4) return;
  for (let i = 0; i <= word.length - 3; i++) {
    addWeight(weights, `#${word.slice(i, i + 3)}`, 0.35);
  }
}

export function buildSemanticVector(rawWords: readonly string[], stemmedWords: readonly string[]): SparseVector {
  const weights = new Map<string, number>();
  for (let i = 0; i < rawWords.length; i++) {
    const raw = rawWords[i]!;
    const stemmed = stemmedWords[i] ?? raw;
    addWeight(weights, `w:${stemmed}`, 1.0);
    const concept = CONCEPT_MAP.get(raw) ?? CONCEPT_MAP.get(stemmed);
    if (concept) addWeight(weights, concept, 1.8);
    addTrigrams(weights, raw);
  }
  let sq = 0;
  for (const v of weights.values()) sq += v * v;
  return { weights, norm: Math.sqrt(sq) };
}

export function sparseCosine(a: SparseVector, b: SparseVector): number {
  if (a.norm === 0 || b.norm === 0) return 0;
  const [small, large] = a.weights.size <= b.weights.size ? [a.weights, b.weights] : [b.weights, a.weights];
  let dot = 0;
  for (const [k, v] of small) {
    const other = large.get(k);
    if (other !== undefined) dot += v * other;
  }
  return dot / (a.norm * b.norm);
}

export function denseCosine(a?: readonly number[], b?: readonly number[]): number {
  if (!a?.length || a.length !== b?.length) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!, y = b![i]!;
    dot += x * y; na += x * x; nb += y * y;
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 0 ? Math.max(0, dot / denom) : 0;
}
