import { createHash } from "node:crypto";
import type { TrustedScope } from "viper-engine";
import type { AuthStore } from "../../auth/store.js";
import type { SecretBox } from "../../auth/crypto.js";

type Settings = Pick<AuthStore, "setting" | "saveSetting" | "deleteSetting">;
export interface PlanCredential {
  readonly clientId: string; readonly subject: string; readonly hostId: string;
  readonly accessToken: string; readonly refreshToken: string; readonly idToken: string;
  readonly expiresAt: number; readonly scope: string;
  readonly email?: string;
}

function key(scope: TrustedScope) {
  return "cgpt." + createHash("sha256").update(JSON.stringify([scope.appId, scope.tenantId ?? null, scope.actorId])).digest("hex");
}

function slotKey(scope: TrustedScope, slot: string) {
  return slot === "legacy" ? key(scope) : "cgpt." + createHash("sha256").update(JSON.stringify([scope.appId, scope.tenantId ?? null, scope.actorId, slot])).digest("hex");
}
function registrationKey(scope: TrustedScope, slot = "legacy") { return `cgpt.r.${slotKey(scope, slot).slice(5)}`; }
function welcomeKey(scope: TrustedScope) { return `cgpt.w.${key(scope).slice(5)}`; }
function indexKey(scope: TrustedScope) { return `cgpt.i.${key(scope).slice(5)}`; }
export interface ConnectionIndex { readonly active: string; readonly entries: readonly { readonly id: string; readonly label: string }[] }

function valid(value: unknown): value is PlanCredential {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return ["clientId", "subject", "hostId", "accessToken", "refreshToken", "idToken", "scope"]
    .every(field => typeof record[field] === "string" && Boolean(record[field]))
    && typeof record.expiresAt === "number" && Number.isFinite(record.expiresAt);
}

function readRegistration(value: unknown, id: string) {
  if (!value || typeof value !== "object" || Reflect.get(value, "id") !== id) throw new Error();
  const clientId = Reflect.get(value, "clientId"), subject = Reflect.get(value, "subject");
  if (typeof clientId !== "string" || !clientId || typeof subject !== "string" || !subject) throw new Error();
  return { clientId, subject };
}

function readIndex(value: unknown, id: string): ConnectionIndex {
  if (!value || typeof value !== "object" || Reflect.get(value, "id") !== id) throw new Error();
  const active = Reflect.get(value, "active"), entries = Reflect.get(value, "entries");
  if (typeof active !== "string" || !Array.isArray(entries) || entries.length > 50 || !entries.every(validEntry)) throw new Error();
  if (!entries.some(item => item.id === active)) throw new Error();
  return { active, entries };
}

function validEntry(item: unknown): item is { id: string; label: string } {
  if (!item || typeof item !== "object") return false;
  const id = Reflect.get(item, "id"), label = Reflect.get(item, "label");
  return typeof id === "string" && /^(legacy|[a-f0-9-]{36})$/.test(id)
    && typeof label === "string" && label.length <= 80;
}

export class ChatGptCredentialStore {
  constructor(private readonly settings: Settings, private readonly box: SecretBox) {}

  async save(scope: TrustedScope, credential: PlanCredential, slot?: string) {
    if (!valid(credential) || !credential.scope.split(/\s+/).includes("chatgpt.tokens.use.direct")) throw new Error("Invalid ChatGPT credential");
    const selected = slot ?? (await this.index(scope)).active;
    const id = slotKey(scope, selected);
    const registration = registrationKey(scope, selected);
    await this.settings.saveSetting(registration, this.box.seal(JSON.stringify({ id: registration, clientId: credential.clientId, subject: credential.subject })));
    await this.settings.saveSetting(id, this.box.seal(JSON.stringify({ id, credential })));
  }

  async registration(scope: TrustedScope, slot = "legacy"): Promise<{ clientId: string; subject: string } | null> {
    const id = registrationKey(scope, slot), sealed = await this.settings.setting(id);
    if (!sealed) return null;
    try {
      return readRegistration(JSON.parse(this.box.open(sealed)), id);
    } catch { throw new Error("ChatGPT registration unavailable or invalid"); }
  }

  async load(scope: TrustedScope, slot?: string): Promise<PlanCredential | null> {
    const id = slotKey(scope, slot ?? (await this.index(scope)).active), sealed = await this.settings.setting(id);
    if (sealed === null) return null;
    try {
      const record: unknown = JSON.parse(this.box.open(sealed));
      if (!record || typeof record !== "object" || Reflect.get(record, "id") !== id || !valid(Reflect.get(record, "credential"))) throw new Error();
      return Reflect.get(record, "credential") as PlanCredential;
    } catch { throw new Error("ChatGPT credential unavailable or invalid"); }
  }

  async remove(scope: TrustedScope) { return this.settings.deleteSetting(slotKey(scope, (await this.index(scope)).active)); }

  async index(scope: TrustedScope): Promise<ConnectionIndex> {
    const id = indexKey(scope), sealed = await this.settings.setting(id);
    if (!sealed) {
      const legacy = await this.registration(scope);
      return { active: "legacy", entries: legacy ? [{ id: "legacy", label: "Workspace 1" }] : [] };
    }
    try {
      return readIndex(JSON.parse(this.box.open(sealed)), id);
    } catch { throw new Error("ChatGPT connections unavailable or invalid"); }
  }

  async setIndex(scope: TrustedScope, index: ConnectionIndex) {
    const id = indexKey(scope);
    await this.settings.saveSetting(id, this.box.seal(JSON.stringify({ id, ...index })));
  }

  async needsWelcome(scope: TrustedScope) { return (await this.settings.setting(welcomeKey(scope))) !== "seen"; }
  async acknowledgeWelcome(scope: TrustedScope) { await this.settings.saveSetting(welcomeKey(scope), "seen"); }
}
