import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export interface StoredSecret {
  readonly id: string;
  readonly name: string;
  readonly encryptedValue: string;
  readonly iv: string;
  readonly tag: string;
  readonly allowedOrigins: readonly string[];
  readonly createdAt: number;
}

export interface SecretMetadata {
  readonly id: string;
  readonly name: string;
  readonly allowedOrigins: readonly string[];
  readonly createdAt: number;
}

const ALGORITHM = "aes-256-gcm";
const secretsMap = new Map<string, StoredSecret>();

function getEncryptionKey(): Buffer {
  const raw = process.env.VIPER_SECRET_KEY || process.env.VIPER_CURSOR_SECRET || "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  return Buffer.from(raw.slice(0, 64), "hex");
}

function encrypt(text: string): { encrypted: string; iv: string; tag: string } {
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, getEncryptionKey(), iv);
  let encrypted = cipher.update(text, "utf8", "hex");
  encrypted += cipher.final("hex");
  const tag = cipher.getAuthTag().toString("hex");
  return { encrypted, iv: iv.toString("hex"), tag };
}

function decrypt(encrypted: string, ivHex: string, tagHex: string): string {
  const decipher = createDecipheriv(ALGORITHM, getEncryptionKey(), Buffer.from(ivHex, "hex"));
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  let decrypted = decipher.update(encrypted, "hex", "utf8");
  decrypted += decipher.final("utf8");
  return decrypted;
}

export function normalizeOrigin(urlOrOrigin: string): string {
  try {
    const parsed = new URL(urlOrOrigin);
    return parsed.origin.toLowerCase();
  } catch {
    return urlOrOrigin.toLowerCase().replace(/\/$/, "");
  }
}

export function storeSecret(name: string, value: string, allowedOrigins: readonly string[]): SecretMetadata {
  const id = `sec-${Date.now().toString(36)}-${randomBytes(4).toString("hex")}`;
  const normalizedOrigins = allowedOrigins.map(normalizeOrigin);
  const { encrypted, iv, tag } = encrypt(value);
  const record: StoredSecret = {
    id,
    name,
    encryptedValue: encrypted,
    iv,
    tag,
    allowedOrigins: normalizedOrigins,
    createdAt: Date.now(),
  };
  secretsMap.set(id, record);
  secretsMap.set(name, record);
  return { id, name, allowedOrigins: normalizedOrigins, createdAt: record.createdAt };
}

export function getSecretValue(idOrName: string, requestingOrigin: string): string | null {
  const secret = secretsMap.get(idOrName);
  if (!secret) return null;
  const origin = normalizeOrigin(requestingOrigin);
  const isAllowed = secret.allowedOrigins.length === 0 || secret.allowedOrigins.includes(origin);
  if (!isAllowed) {
    throw new Error(`Secret '${secret.name}' is not allowed on origin '${origin}'`);
  }
  return decrypt(secret.encryptedValue, secret.iv, secret.tag);
}

export function listSecrets(): readonly SecretMetadata[] {
  const seen = new Set<string>();
  const list: SecretMetadata[] = [];
  for (const s of secretsMap.values()) {
    if (!seen.has(s.id)) {
      seen.add(s.id);
      list.push({ id: s.id, name: s.name, allowedOrigins: s.allowedOrigins, createdAt: s.createdAt });
    }
  }
  return list;
}

export function deleteSecret(idOrName: string): boolean {
  const secret = secretsMap.get(idOrName);
  if (!secret) return false;
  secretsMap.delete(secret.id);
  secretsMap.delete(secret.name);
  return true;
}
