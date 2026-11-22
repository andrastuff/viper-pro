const registeredSecrets = new Set<string>();

export function registerRedactedSecret(secret: string): void {
  const trimmed = secret.trim();
  if (trimmed.length >= 3) {
    registeredSecrets.add(trimmed);
  }
}

export function maskPassword(password: string): string {
  if (!password) return "******";
  if (password.length <= 2) return "**";
  return password[0] + "*".repeat(Math.min(password.length - 1, 8));
}

export function redactSecrets(text: string): string {
  if (!text || registeredSecrets.size === 0) return text;
  let result = text;
  for (const secret of registeredSecrets) {
    if (result.includes(secret)) {
      result = result.replaceAll(secret, "«secret:redacted»");
    }
  }
  return result;
}

export function redactObject<T>(obj: T): T {
  if (obj === null || obj === undefined) return obj;
  if (typeof obj === "string") return redactSecrets(obj) as unknown as T;
  if (Array.isArray(obj)) return obj.map((item) => redactObject(item)) as unknown as T;
  if (typeof obj === "object") {
    const sanitized: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(obj)) {
      if (/password|secret|token|credential/i.test(key) && typeof val === "string") {
        sanitized[key] = "«secret:redacted»";
      } else {
        sanitized[key] = redactObject(val);
      }
    }
    return sanitized as unknown as T;
  }
  return obj;
}
