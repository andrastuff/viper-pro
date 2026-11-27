import { createHash } from "node:crypto";
import type { TrustedScope } from "viper-engine";
import type { SecretBox } from "../../auth/crypto.js";
import type { ProPool } from "../../runtime/database.js";

const MAX_SIGNATURE = 32768;
const CACHE_LIMIT = 2000;
const BATCH_KEYS = 200;
type QueryPool = Pick<ProPool, "query">;

/** A later run can replay older conversation messages, so scope by conversation and tool-call identity. */
function key(scope: TrustedScope, conversationId: string, callId: string): string {
  if (!conversationId || conversationId.length > 256 || !callId || callId.length > 256) throw new Error("Invalid Antigravity tool identity");
  const identity = JSON.stringify(["antigravity-signature-v1", scope.actorId, scope.appId, scope.tenantId ?? null, conversationId, callId]);
  return `agy.s.${createHash("sha256").update(identity).digest("hex")}`;
}

export class AntigravitySignatureStore {
  private readonly cache = new Map<string, string>();

  constructor(private readonly pool: QueryPool, private readonly box: SecretBox) {}

  private remember(id: string, signature: string): void {
    if (this.cache.size >= CACHE_LIMIT && !this.cache.has(id)) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(id, signature);
  }

  private openRecord(id: string, rawValue: unknown): string {
    try {
      const record = JSON.parse(this.box.open(String(rawValue))) as Record<string, unknown>;
      if (record.version !== 1 || record.id !== id || typeof record.signature !== "string" || !record.signature
        || Buffer.byteLength(record.signature) > MAX_SIGNATURE) throw new Error();
      return record.signature;
    } catch {
      throw new Error("Antigravity signature unavailable or invalid");
    }
  }

  async save(scope: TrustedScope, conversationId: string, callId: string, signature: string): Promise<void> {
    if (typeof signature !== "string" || !signature || Buffer.byteLength(signature) > MAX_SIGNATURE) throw new Error("Invalid Antigravity signature");
    const id = key(scope, conversationId, callId);
    const sealed = this.box.seal(JSON.stringify({ version: 1, id, signature }));
    await this.pool.query(`INSERT INTO viper_pro.settings(key,value,updated_at) VALUES($1,$2,$3)
      ON CONFLICT (key) DO NOTHING`, [id, sealed, new Date().toISOString()]);
    if (await this.load(scope, conversationId, callId) !== signature) throw new Error("Antigravity signature conflict");
    this.remember(id, signature);
  }

  async load(scope: TrustedScope, conversationId: string, callId: string): Promise<string | null> {
    const id = key(scope, conversationId, callId);
    const hit = this.cache.get(id);
    if (hit !== undefined) return hit;
    const result = await this.pool.query("SELECT value FROM viper_pro.settings WHERE key=$1", [id]);
    if (!result.rows[0]) return null;
    const signature = this.openRecord(id, (result.rows[0] as { value: unknown }).value);
    this.remember(id, signature);
    return signature;
  }

  /** Batch-loads signatures for many tool calls in one query per chunk instead of N+1 round trips. */
  async loadMany(scope: TrustedScope, conversationId: string, callIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const out = new Map<string, string>();
    const missing: { callId: string; id: string }[] = [];
    for (const callId of new Set(callIds)) {
      const id = key(scope, conversationId, callId);
      const hit = this.cache.get(id);
      if (hit !== undefined) out.set(callId, hit);
      else missing.push({ callId, id });
    }
    for (let i = 0; i < missing.length; i += BATCH_KEYS) {
      const chunk = missing.slice(i, i + BATCH_KEYS);
      const placeholders = chunk.map((_, idx) => `$${idx + 1}`).join(",");
      const result = await this.pool.query(`SELECT key, value FROM viper_pro.settings WHERE key IN (${placeholders})`, chunk.map(item => item.id));
      const byKey = new Map(chunk.map(item => [item.id, item.callId]));
      for (const row of result.rows as readonly { key: unknown; value: unknown }[]) {
        const id = String(row.key), callId = byKey.get(id);
        if (!callId) continue;
        const sig = this.openRecord(id, row.value);
        this.remember(id, sig);
        out.set(callId, sig);
      }
    }
    return out;
  }

  async remove(scope: TrustedScope, conversationId: string, callId: string): Promise<void> {
    const id = key(scope, conversationId, callId);
    this.cache.delete(id);
    await this.pool.query("DELETE FROM viper_pro.settings WHERE key=$1", [id]);
  }
}
