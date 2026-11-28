import { createHash, randomUUID } from "node:crypto";
import type { TrustedScope } from "viper-engine";
import type { AuthStore } from "../../auth/store.js";
import type { SecretBox } from "../../auth/crypto.js";

type Settings = Pick<AuthStore, "setting" | "saveSetting">;
type Value = Record<string, unknown>;
const MAX_BYTES = 1024 * 1024;
const ownId = (id: string) => id.startsWith("cgpt-");

function key(scope: TrustedScope, conversation: string, id: string) {
  const raw = JSON.stringify([scope.appId, scope.tenantId ?? null, scope.actorId, conversation, id]);
  return `cgr.${createHash("sha256").update(raw).digest("hex")}`;
}

function object(value: unknown): Value {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid ChatGPT replay data");
  return value as Value;
}

export class ChatGptReplayStore {
  constructor(private readonly settings: Settings, private readonly box: SecretBox) {}

  async capture(scope: TrustedScope, conversation: string, value: unknown): Promise<unknown> {
    const response = object(value);
    if (response.status !== "completed" || !Array.isArray(response.output)) throw new Error("Response did not complete");
    const calls = response.output.map(object).filter(item => item.type === "function_call");
    if (!calls.length) return value;
    if (calls.length > 32 || response.output.some(item => !["reasoning", "message", "function_call"].includes(String(object(item).type))))
      throw new Error("Unsupported ChatGPT output");
    if (calls.some(item => typeof item.call_id !== "string" || !item.call_id || item.call_id.length > 256))
      throw new Error("Invalid ChatGPT call identity");
    const mapping = calls.map(item => ({ original: item.call_id as string, local: `cgpt-${randomUUID()}` }));
    if (new Set(mapping.map(item => item.original)).size !== mapping.length) throw new Error("Invalid ChatGPT call identity");
    const record = JSON.stringify({ output: response.output, mapping });
    if (Buffer.byteLength(record) > MAX_BYTES) throw new Error("ChatGPT replay too large");
    for (const item of mapping) {
      const id = key(scope, conversation, item.local);
      await this.settings.saveSetting(id, this.box.seal(JSON.stringify({ id, record })));
    }
    let index = 0;
    return { ...response, output: response.output.map(raw => {
      const item = object(raw);
      return item.type === "function_call" ? { ...item, call_id: mapping[index++]!.local } : item;
    }) };
  }

  async load(scope: TrustedScope, conversation: string, id: string): Promise<{ output: unknown[]; mapping: { original: string; local: string }[] } | null> {
    if (!ownId(id)) return null;
    const storageKey = key(scope, conversation, id), sealed = await this.settings.setting(storageKey);
    if (!sealed) throw new Error("ChatGPT replay unavailable");
    try {
      const wrapped = object(JSON.parse(this.box.open(sealed)));
      if (wrapped.id !== storageKey || typeof wrapped.record !== "string" || Buffer.byteLength(wrapped.record) > MAX_BYTES) throw new Error();
      const result = object(JSON.parse(wrapped.record));
      if (!Array.isArray(result.output) || !Array.isArray(result.mapping)) throw new Error();
      return result as { output: unknown[]; mapping: { original: string; local: string }[] };
    } catch { throw new Error("ChatGPT replay unavailable or invalid"); }
  }
}
