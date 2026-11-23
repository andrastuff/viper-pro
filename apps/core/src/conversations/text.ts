/** Pure helpers for conversation history: text extraction, secret redaction, query terms and snippets. */

const SECRET_PATTERNS: readonly RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b(?:sk|rk|pk)-(?:ant-|proj-|live-|test-)?[A-Za-z0-9_-]{16,}/g,
  /\b(?:ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{20,}/g,
  /\bvpt_[A-Za-z0-9_-]{12,}/g,
  /\bxox[abposr]-[A-Za-z0-9-]{10,}/g,
  /\bAIza[0-9A-Za-z_-]{30,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\b\d{8,10}:[A-Za-z0-9_-]{30,}\b/g, // Telegram bot token
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, // JWT
  /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/gi,
  /\b(password|passwd|pwd|secret|token|api[_-]?key|kata ?sandi)(\s*[:=]\s*)("[^"]*"|'[^']*'|\S+)/gi,
  /\b(postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^\s:@/]+:[^\s@/]+@/gi,
];

export function redactSecrets(text: string): string {
  let out = text;
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, (match, ...groups) => {
      if (/^(password|passwd|pwd|secret|token|api|kata)/i.test(match) && typeof groups[1] === "string") return `${groups[0]}${groups[1]}[REDACTED]`;
      if (/:\/\//.test(match)) return match.replace(/:\/\/[^\s:@/]+:[^\s@/]+@/, "://[REDACTED]@");
      return "[REDACTED]";
    });
  }
  return out;
}

/** Text blocks only: images, reasoning, tool payloads and unknown block types are never exposed. */
export function extractText(content: unknown): string {
  const blocks = typeof content === "string" ? safeParse(content) : content;
  if (!Array.isArray(blocks)) return "";
  const parts: string[] = [];
  for (const block of blocks) {
    if (block && typeof block === "object" && Reflect.get(block, "type") === "text") {
      const value = Reflect.get(block, "text");
      if (typeof value === "string") parts.push(value);
    }
  }
  return parts.join("\n").trim();
}

function safeParse(value: string): unknown {
  try { return JSON.parse(value) as unknown; } catch { return undefined; }
}

const STOP = new Set(("yang dan di ke dari untuk ini itu atau dengan pada adalah apa apakah saya anda kita kami kamu " +
  "jadi juga sudah akan bisa tidak ada tadi soal tentang kemarin dulu the a an of to in is are be and or for on it what").split(" "));

export function normalize(text: string): string {
  return text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

/** Distinct search terms (max 8). Short or stop words are dropped unless nothing else remains. */
export function queryTerms(query: string): string[] {
  const words = normalize(query).match(/[\p{L}\p{N}_.-]+/gu) ?? [];
  const cleaned = words.map(word => word.replace(/^[.-]+|[.-]+$/g, "")).filter(word => word.length > 0);
  const useful = cleaned.filter(word => word.length >= 2 && !STOP.has(word));
  return [...new Set(useful.length ? useful : cleaned)].slice(0, 8);
}

/** Terms with Indonesian affixes stripped, used for tolerant matching (mengganti -> ganti). */
export function stem(word: string): string {
  let out = word;
  for (const prefix of ["meng", "meny", "mem", "men", "me", "peng", "pem", "pen", "pe", "di", "ber", "ter", "ke"]) {
    if (out.startsWith(prefix) && out.length - prefix.length >= 4) { out = out.slice(prefix.length); break; }
  }
  for (const suffix of ["nya", "kan", "an", "lah", "kah"]) {
    if (out.endsWith(suffix) && out.length - suffix.length >= 4) { out = out.slice(0, -suffix.length); break; }
  }
  return out;
}

export interface TermScore { readonly matched: number; readonly hits: number; readonly firstIndex: number }

function flatten(text: string): string { return text.replace(/\s+/g, " ").trim(); }

/** Indexes refer to the whitespace-flattened text, so snippet() can cut around the first hit. */
export function scoreText(text: string, terms: readonly string[]): TermScore {
  const haystack = normalize(flatten(text));
  let matched = 0, hits = 0, firstIndex = -1;
  for (const term of terms) {
    const probe = haystack.includes(term) ? term : stem(term);
    const index = haystack.indexOf(probe);
    if (index < 0) continue;
    matched += 1;
    hits += Math.min(haystack.split(probe).length - 1, 5);
    if (firstIndex < 0 || index < firstIndex) firstIndex = index;
  }
  return { matched, hits, firstIndex };
}

export function snippet(text: string, around: number, size = 300): string {
  const flat = flatten(text);
  if (flat.length <= size) return flat;
  const start = Math.max(0, Math.min(Math.max(0, around - Math.floor(size / 3)), flat.length - size));
  return `${start > 0 ? "…" : ""}${flat.slice(start, start + size).trim()}${start + size < flat.length ? "…" : ""}`;
}

export function clip(text: string, max: number): { text: string; truncated: boolean } {
  return text.length <= max ? { text, truncated: false } : { text: `${text.slice(0, max)}…`, truncated: true };
}

/** LIKE pattern escaping for both PostgreSQL and SQLite (ESCAPE '\'). */
export function likePattern(term: string): string {
  return `%${term.replace(/[\\%_]/g, char => `\\${char}`)}%`;
}
