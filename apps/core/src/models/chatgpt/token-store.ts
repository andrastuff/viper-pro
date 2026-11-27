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

function registrationKey(scope: TrustedScope) { return `cgpt.r.${key(scope).slice(5)}`; }
function welcomeKey(scope: TrustedScope) { return `cgpt.w.${key(scope).slice(5)}`; }

function valid(value: unknown): value is PlanCredential {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return ["clientId", "subject", "hostId", "accessToken", "refreshToken", "idToken", "scope"]
    .every(field => typeof record[field] === "string" && Boolean(record[field]))
    && typeof record.expiresAt === "number" && Number.isFinite(record.expiresAt);
}

export class ChatGptCredentialStore {
  constructor(private readonly settings: Settings, private readonly box: SecretBox) {}

  async save(scope: TrustedScope, credential: PlanCredential) {
    if (!valid(credential) || !credential.scope.split(/\s+/).includes("chatgpt.tokens.use.direct")) throw new Error("Invalid ChatGPT credential");
    const id = key(scope);
    const registration = registrationKey(scope);
    await this.settings.saveSetting(registration, this.box.seal(JSON.stringify({ id: registration, clientId: credential.clientId, subject: credential.subject })));
    await this.settings.saveSetting(id, this.box.seal(JSON.stringify({ id, credential })));
  }

  async registration(scope: TrustedScope): Promise<{ clientId: string; subject: string } | null> {
    const id = registrationKey(scope), sealed = await this.settings.setting(id);
    if (!sealed) return null;
    try {
      const value: unknown = JSON.parse(this.box.open(sealed));
      if (!value || typeof value !== "object" || Reflect.get(value, "id") !== id) throw new Error();
      const clientId = Reflect.get(value, "clientId"), subject = Reflect.get(value, "subject");
      if (typeof clientId !== "string" || !clientId || typeof subject !== "string" || !subject) throw new Error();
      return { clientId, subject };
    } catch { throw new Error("ChatGPT registration unavailable or invalid"); }
  }

  async load(scope: TrustedScope): Promise<PlanCredential | null> {
    const id = key(scope), sealed = await this.settings.setting(id);
    if (sealed === null) return null;
    try {
      const record: unknown = JSON.parse(this.box.open(sealed));
      if (!record || typeof record !== "object" || Reflect.get(record, "id") !== id || !valid(Reflect.get(record, "credential"))) throw new Error();
      return Reflect.get(record, "credential") as PlanCredential;
    } catch { throw new Error("ChatGPT credential unavailable or invalid"); }
  }

  async remove(scope: TrustedScope) { return this.settings.deleteSetting(key(scope)); }

  async needsWelcome(scope: TrustedScope) { return (await this.settings.setting(welcomeKey(scope))) !== "seen"; }
  async acknowledgeWelcome(scope: TrustedScope) { await this.settings.saveSetting(welcomeKey(scope), "seen"); }
}
