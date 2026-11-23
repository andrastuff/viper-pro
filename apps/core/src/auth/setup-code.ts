import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomInt, timingSafeEqual } from "node:crypto";

/**
 * One-time setup code for the first-run wizard (PLAN-AUTH-ONBOARDING P2). Exists only while there is no owner.
 * Proves that whoever creates the owner can read this machine's terminal or files: the code is printed and written
 * to <root>/.viper/state/setup-code.json, where the launcher picks it up to open /setup#code=… directly.
 */
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I
export const SETUP_CODE_TTL_MS = 30 * 60_000;

export class SetupCodes {
  private current: { digest: Buffer; expiresAt: number } | undefined;
  constructor(private readonly file: string, private readonly now: () => number = Date.now) {}

  static fileFor(root: string) { return path.join(root, ".viper", "state", "setup-code.json"); }

  /** Current code, renewed when missing or expired. Returns the plain code only to the caller (log + file). */
  async issue(): Promise<{ code: string; expiresAt: number } | undefined> {
    if (this.current && this.current.expiresAt > this.now() + 60_000) return undefined;
    const raw = Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
    const code = `${raw.slice(0, 4)}-${raw.slice(4)}`;
    const expiresAt = this.now() + SETUP_CODE_TTL_MS;
    this.current = { digest: digest(code), expiresAt };
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    await fs.writeFile(this.file, JSON.stringify({ code, expiresAt: new Date(expiresAt).toISOString() }), { mode: 0o600 });
    return { code, expiresAt };
  }

  valid(code: unknown): boolean {
    if (typeof code !== "string" || !this.current || this.current.expiresAt <= this.now()) return false;
    const given = digest(code.trim().toUpperCase());
    return timingSafeEqual(given, this.current.digest);
  }

  /** Single use: after the owner exists the code and its file are gone for good. */
  async consume(): Promise<void> {
    this.current = undefined;
    await fs.rm(this.file, { force: true });
  }
}

function digest(code: string) { return createHash("sha256").update(code.replace(/[^A-Z0-9]/g, "")).digest(); }
