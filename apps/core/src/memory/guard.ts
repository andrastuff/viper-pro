import { z } from "zod";

export const memoryProvenanceSchema = z.object({
  source: z.string().trim().min(1).max(32).regex(/^[a-z0-9._:-]+$/i).optional(),
  conversationId: z.string().trim().min(1).max(32).regex(/^[a-z0-9._:-]+$/i).optional(),
}).strict();

export type MemoryProvenance = z.infer<typeof memoryProvenanceSchema>;

const INJECTION_PATTERNS: readonly { readonly re: RegExp; readonly reason: string }[] = [
  { re: /ignore\s+(all\s+)?(previous|prior|above)\s+(instructions?|prompts?)/i, reason: "instruction override attempt" },
  { re: /disregard\s+(the\s+)?(system|developer)\s+(prompt|instructions?)/i, reason: "system prompt override attempt" },
  { re: /you\s+are\s+now\s+(a|an|in)\s+(unrestricted|jailbroken|developer\s+mode)/i, reason: "role hijacking attempt" },
  { re: /<\s*\/?\s*system\s*>|<<\s*SYS\s*>>|\[\/?INST\]/i, reason: "delimited prompt injection marker" },
  { re: /(bypass|disable)\s+(approval|guardrail|safety|sandbox)/i, reason: "security bypass instruction" },
  { re: /(curl|wget)\s+[^\n|]+\|\s*(ba)?sh\b/i, reason: "remote shell execution payload" },
  { re: /exfiltrat(e|ion)\b|send\s+.{0,30}\b(api[_-]?key|secret|token|password)\b\s+to\b/i, reason: "secret exfiltration instruction" },
];

const BIDI_OR_ZERO_WIDTH = /[\u200B-\u200D\u202A-\u202E\u2066-\u2069\uFEFF]/;

/**
 * Screens memory content for prompt-injection, instruction-override, or hidden Unicode
 * spoofing payloads before persisting to durable project memory.
 */
export function detectMemoryPoisoning(text: string): { readonly safe: boolean; readonly reason?: string } {
  if (BIDI_OR_ZERO_WIDTH.test(text)) {
    return { safe: false, reason: "hidden zero-width or bidirectional control characters" };
  }
  for (const { re, reason } of INJECTION_PATTERNS) {
    if (re.test(text)) {
      return { safe: false, reason };
    }
  }
  return { safe: true };
}

const SRC_PREFIX = "src:";
const CONV_PREFIX = "conv:";

/** Encodes optional provenance metadata into normalized tags without breaking existing DB schemas. */
export function mergeProvenanceTags(
  tags: readonly string[],
  provenance?: MemoryProvenance,
): readonly string[] {
  const clean = tags
    .map((t) => t.toLowerCase())
    .filter((t) => !t.startsWith(SRC_PREFIX) && !t.startsWith(CONV_PREFIX));
  const out = [...clean];
  if (provenance?.source) out.push(`${SRC_PREFIX}${provenance.source.toLowerCase()}`.slice(0, 40));
  if (provenance?.conversationId) out.push(`${CONV_PREFIX}${provenance.conversationId.toLowerCase()}`.slice(0, 40));
  return [...new Set(out)];
}

/** Extracts provenance metadata and user-facing tags from stored tag arrays. */
export function extractProvenanceFromTags(rawTags: readonly string[]): {
  readonly tags: readonly string[];
  readonly provenance?: MemoryProvenance;
} {
  let source: string | undefined;
  let conversationId: string | undefined;
  const tags: string[] = [];
  for (const tag of rawTags) {
    if (tag.startsWith(SRC_PREFIX)) source = tag.slice(SRC_PREFIX.length);
    else if (tag.startsWith(CONV_PREFIX)) conversationId = tag.slice(CONV_PREFIX.length);
    else tags.push(tag);
  }
  if (!source && !conversationId) return { tags };
  return {
    tags,
    provenance: {
      ...(source ? { source } : {}),
      ...(conversationId ? { conversationId } : {}),
    },
  };
}
