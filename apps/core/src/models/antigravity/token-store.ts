import { createHash } from "node:crypto";
import type { TrustedScope } from "viper-engine";
import type { AuthStore } from "../../auth/store.js";
import type { SecretBox } from "../../auth/crypto.js";

type Settings = Pick<AuthStore, "setting" | "saveSetting" | "deleteSetting">;

function scopeDigest(scope: TrustedScope): string {
  return createHash("sha256").update(JSON.stringify(["antigravity-credential-v1", scope.actorId, scope.appId, scope.tenantId ?? null])).digest("hex");
}

function validRefreshToken(value: unknown): value is string {
  return typeof value === "string" && /^1\/\/[A-Za-z0-9._-]{20,512}$/.test(value);
}

/** Each sealed value includes its scope so copying ciphertext between accounts fails closed. */
export class AntigravityTokenStore {
  constructor(private readonly settings: Settings, private readonly box: SecretBox) {}

  async save(scope: TrustedScope, refreshToken: string): Promise<void> {
    if (!validRefreshToken(refreshToken)) throw new Error("Invalid Antigravity credential");
    const scopeId = scopeDigest(scope);
    await this.settings.saveSetting(`agy.t.${scopeId}`, this.box.seal(JSON.stringify({ version: 1, scopeId, refreshToken })));
  }

  async load(scope: TrustedScope): Promise<string | null> {
    const scopeId = scopeDigest(scope);
    const sealed = await this.settings.setting(`agy.t.${scopeId}`);
    if (sealed === null) return null;
    try {
      const record: unknown = JSON.parse(this.box.open(sealed));
      if (!record || typeof record !== "object") throw new Error();
      const value = record as Record<string, unknown>;
      if (value.version !== 1 || value.scopeId !== scopeId || !validRefreshToken(value.refreshToken)) throw new Error();
      return value.refreshToken;
    } catch { throw new Error("Antigravity credential unavailable or invalid"); }
  }

  async remove(scope: TrustedScope): Promise<boolean> {
    return this.settings.deleteSetting(`agy.t.${scopeDigest(scope)}`);
  }
}
