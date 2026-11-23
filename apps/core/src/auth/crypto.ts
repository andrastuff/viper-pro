import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, scrypt, timingSafeEqual } from "node:crypto";

/**
 * Password hashing with scrypt (memory-hard, built into Node: no native module to compile, unlike argon2 on Windows
 * ARM64). Format: scrypt$N$r$p$salt$hash (base64url), so parameters can be raised later without breaking old hashes.
 */
const SCRYPT = { N: 1 << 15, r: 8, p: 1, keylen: 32, maxmem: 64 * 1024 * 1024 };

function derive(password: string, salt: Buffer, N: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resolve, reject) => scrypt(password.normalize("NFKC"), salt, SCRYPT.keylen,
    { N, r, p, maxmem: SCRYPT.maxmem }, (error, key) => (error ? reject(error) : resolve(key))));
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, SCRYPT.N, SCRYPT.r, SCRYPT.p);
  return ["scrypt", SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString("base64url"), key.toString("base64url")].join("$");
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, n, r, p, salt, hash] = stored.split("$");
  if (scheme !== "scrypt" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64url");
  const actual = await derive(password, Buffer.from(salt, "base64url"), Number(n), Number(r), Number(p));
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** Bearer credentials: prefix says what it is (vps_ = browser session, vpt_ = API token for agents/scripts). */
export type CredentialKind = "session" | "api";
export const TOKEN_PREFIX: Readonly<Record<CredentialKind, string>> = { session: "vps_", api: "vpt_" };

export function newToken(kind: CredentialKind): string { return TOKEN_PREFIX[kind] + randomBytes(32).toString("base64url"); }
export function tokenDigest(token: string): string { return createHash("sha256").update(token).digest("hex"); }

/**
 * AES-256-GCM for secrets at rest (model API keys entered in the setup wizard). The key is derived from the
 * deployment secret (VIPER_SECRET_KEY, else VIPER_CURSOR_SECRET), never stored. Format: v1.iv.tag.ciphertext.
 */
export class SecretBox {
  private readonly key: Buffer;
  constructor(secret: Uint8Array | string) {
    this.key = Buffer.from(hkdfSync("sha256", typeof secret === "string" ? Buffer.from(secret, "utf8") : secret, "viper-pro", "settings/v1", 32));
  }
  seal(plain: string): string {
    const iv = randomBytes(12); const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
  }
  open(sealed: string): string {
    const [version, iv, tag, data] = sealed.split(".");
    if (version !== "v1" || !iv || !tag || data === undefined) throw new Error("Unsupported secret format");
    const decipher = createDecipheriv("aes-256-gcm", this.key, Buffer.from(iv, "base64url"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
  }
}
