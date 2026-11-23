/**
 * Display-only masking of secrets in tool arguments (e.g. browser_login's password sent by the user in the chat).
 * The values still reach the tool; the chat, the approval card and the step details just never show them.
 * Approvals stay valid: the decision is bound to the proposal digest, not to these display arguments.
 */
const SECRET_KEY = /^(pass(word|wd|phrase)?|secret|client_?secret|otp|totp|pin|api_?key|access_?token|refresh_?token|token|credentials?)$|password$/i;
export const MASK = "••••••••";

export function maskSecrets<T extends Readonly<Record<string, unknown>> | undefined>(args: T): T {
  if (!args) return args;
  let changed = false;
  const masked: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    const secret = SECRET_KEY.test(key) && typeof value === "string" && value.length > 0;
    masked[key] = secret ? MASK : value;
    changed ||= secret;
  }
  return (changed ? masked : args) as T;
}
