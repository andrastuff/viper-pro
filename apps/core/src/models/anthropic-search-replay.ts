import type { AnthropicToolSearchOptions, AnthropicToolSearchReplay } from "viper-engine";
import { SecretBox } from "../auth/crypto.js";
import type { ProQuery } from "../runtime/database.js";

const PREFIX = "ants.v1.";
const RETAIN_MS = 72 * 60 * 60 * 1_000;
const CLEANUP_MS = 15 * 60 * 1_000;
const LIMIT = 65_536;
const validKey = (key: string) => /^[a-f0-9]{64}$/.test(key);

export class AnthropicSearchReplayStore implements AnthropicToolSearchReplay {
  private nextCleanup = 0;

  constructor(private readonly db: ProQuery, private readonly box: SecretBox, private readonly now = Date.now) {}

  async loadMany(keys: readonly string[]): Promise<ReadonlyMap<string, unknown>> {
    const ids = [...new Set(keys)].filter(validKey).slice(0, 32).map(key => PREFIX + key);
    const output = new Map<string, unknown>();
    if (ids.length === 0) return output;
    const cutoff = new Date(this.now() - RETAIN_MS).toISOString();
    const slots = ids.map((_, index) => `$${index + 2}`).join(",");
    const { rows } = await this.db.query(`SELECT key, value FROM viper_pro.settings WHERE updated_at >= $1 AND key IN (${slots})`, [cutoff, ...ids]);
    const expected = new Set(ids);
    for (const row of rows as { key: string; value: string }[]) {
      if (!expected.has(row.key)) continue;
      const blocks = this.open(row.key, row.value);
      if (blocks !== undefined) output.set(row.key.slice(PREFIX.length), blocks);
    }
    return output;
  }

  private open(id: string, value: string): unknown {
    if (value.length > LIMIT * 2) return undefined;
    try {
      const raw = this.box.open(value);
      if (Buffer.byteLength(raw) > LIMIT + 160) return undefined;
      const record = JSON.parse(raw) as { key?: unknown; blocks?: unknown };
      return record.key === id && Array.isArray(record.blocks) ? record.blocks : undefined;
    } catch { return undefined; }
  }

  async save(key: string, blocks: Parameters<AnthropicToolSearchReplay["save"]>[1]): Promise<void> {
    if (!validKey(key) || Buffer.byteLength(JSON.stringify(blocks)) > LIMIT) return;
    const id = PREFIX + key, now = this.now();
    const sealed = this.box.seal(JSON.stringify({ key: id, blocks }));
    await this.db.query(`INSERT INTO viper_pro.settings(key,value,updated_at) VALUES($1,$2,$3)
      ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=EXCLUDED.updated_at`,
    [id, sealed, new Date(now).toISOString()]);
    if (now < this.nextCleanup) return;
    this.nextCleanup = now + CLEANUP_MS;
    await this.db.query("DELETE FROM viper_pro.settings WHERE key LIKE $1 AND updated_at < $2",
      [PREFIX + "%", new Date(now - RETAIN_MS).toISOString()]);
  }
}

/** Sent in full on every call; every other tool is deferred and loaded by native search without breaking the prompt cache.
 * The tools real runs use most (tool_calls, 1435 runs / 30 days: nearly all >= 10% of runs) plus what they need to work. */
export const ANTHROPIC_EAGER_TOOLS: readonly string[] = Object.freeze([
  "os__os_file_read", "os__os_grep", "os__os_directory_list", "os__viper_status", "viper_ask_user",
  "os__os_shell_exec", "os__os_file_write", "os__os_file_edit", "os__os_project_check",
  "os__progress_update", "os__progress_read", "os__python_environment_info", "os__python_execute",
  "os__job_start", "os__job_status",
]);

export function anthropicToolSearch(db: ProQuery, secret: Uint8Array | string): AnthropicToolSearchOptions {
  return { replay: new AnthropicSearchReplayStore(db, new SecretBox(secret)),
    eagerNames: ANTHROPIC_EAGER_TOOLS };
}
